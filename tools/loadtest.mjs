#!/usr/bin/env node
// AwesomeQuiz load test: simulates many players playing a complete game against a running server
// and reports response times plus the server's CPU, memory and event loop delay.
//
//   node tools/loadtest.mjs --url https://quiz.example.com --username admin --password '…' --players 200
//
// With Docker (no Node needed on your computer):
//   docker run --rm -it --entrypoint node dvandergeld/awesomequiz tools/loadtest.mjs --url https://quiz.example.com …
//
// It creates a temporary quiz, plays it with simulated players and deletes the quiz afterwards.
// The finished game remains visible under History as "Load test".
import { io } from 'socket.io-client';

// ---------------------------------------------------------------- options
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) return args[i + 1];
  if (i >= 0) return true;
  return process.env[`AQ_${name.toUpperCase().replace(/-/g, '_')}`] ?? def;
};
if (args.includes('--help') || args.includes('-h')) {
  console.log(`AwesomeQuiz load test

Options (or environment variables AQ_URL, AQ_USERNAME, AQ_PASSWORD, ...):
  --url <url>            server address               (default http://localhost:3000)
  --username <name>      administrator account        (default admin)
  --password <pw>        password of that account     (required)
  --players <n>          number of simulated players  (default 50)
  --questions <n>        questions to play            (default 3)
  --join-rate <n>        players joining per second   (default 5; the server allows 400 joins/min per IP)
  --answer-time <s>      players answer within … s    (default 8)
  --transport <t>        auto | websocket | polling   (default auto, like browsers)
  --keep                 keep the test quiz afterwards`);
  process.exit(0);
}
const URL_ = String(opt('url', 'http://localhost:3000')).replace(/\/+$/, '');
const USERNAME = String(opt('username', 'admin'));
const PASSWORD = opt('password', '');
const PLAYERS = Number(opt('players', 50));
const QUESTIONS = Number(opt('questions', 3));
const JOIN_RATE = Number(opt('join-rate', 5));
const ANSWER_TIME = Number(opt('answer-time', 8));
const TRANSPORT = String(opt('transport', 'auto'));
const KEEP = args.includes('--keep') || process.env.AQ_KEEP === '1';
if (!PASSWORD || PASSWORD === true) { console.error('Missing --password (or AQ_PASSWORD). Use --help for all options.'); process.exit(2); }
if (!(PLAYERS > 0 && QUESTIONS > 0 && JOIN_RATE > 0 && ANSWER_TIME > 0)) { console.error('Invalid numbers. Use --help.'); process.exit(2); }

const transports = TRANSPORT === 'websocket' ? ['websocket'] : TRANSPORT === 'polling' ? ['polling'] : undefined;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const t0Run = now();
const elapsed = () => `${String(Math.round((now() - t0Run) / 1000)).padStart(4)}s`;

// ---------------------------------------------------------------- HTTP API
let cookie = '';
async function api(method, path, body) {
  const res = await fetch(`${URL_}/api${path}`, {
    method,
    headers: { 'X-Requested-With': 'AwesomeQuiz', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (path === '/auth/login' && res.ok) cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${json?.error || ''}`);
  return json;
}

// ---------------------------------------------------------------- statistics helpers
const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const fmt = (v) => (v == null ? '   –' : `${Math.round(v)}`.padStart(4));
const latencyRow = (label, arr) => `  ${label.padEnd(46)} ${fmt(pct(arr, 50))} ${fmt(pct(arr, 95))} ${fmt(pct(arr, 99))} ${fmt(arr.length ? Math.max(...arr) : null)}   (${arr.length})`;

const server = { samples: [], available: true };
async function pollStats() {
  try {
    const s = await api('GET', '/admin/stats');
    server.samples.push(s);
    return s;
  } catch {
    server.available = false;
    return null;
  }
}

// ---------------------------------------------------------------- simulated players
const bots = [];
const errors = {};
const countError = (code) => { errors[code] = (errors[code] || 0) + 1; };
const joinLatency = [];
const answerLatency = [];
const phaseLatency = {}; // label -> ms[]
const waiters = new Set();
let playing = true; // disconnects only count while the game is running

function makeBot(i, pin) {
  const bot = { id: i, name: `Bot-${String(i + 1).padStart(4, '0')}`, joined: false, arrivals: new Map(), disconnects: 0, answered: new Set() };
  const socket = io(URL_, { forceNew: true, reconnection: true, ...(transports ? { transports } : {}) });
  bot.socket = socket;
  socket.on('connect_error', () => countError('connect_error'));
  socket.on('disconnect', () => { if (bot.joined && playing) bot.disconnects += 1; });
  socket.on('player:state', (v) => {
    // The scoreboard and podium carry no question number, so remember the last one seen.
    if (v.question) bot.lastQ = v.question.index;
    const key = `${v.state}:${v.question?.index ?? bot.lastQ ?? ''}`;
    if (!bot.arrivals.has(key)) bot.arrivals.set(key, now());
    for (const w of waiters) w();
    if (v.state === 'question' && v.myAnswer == null && !bot.answered.has(v.question.index)) {
      bot.answered.add(v.question.index);
      const delay = Math.random() * Math.min(ANSWER_TIME, v.question.timeLimit - 1) * 1000;
      setTimeout(() => {
        const t = now();
        socket.timeout(15000).emit('player:answer', { index: Math.floor(Math.random() * v.question.answers.length) }, (err, r) => {
          if (err) return countError('answer_timeout');
          if (r?.error) return countError(`answer_${r.error}`);
          answerLatency.push(now() - t);
        });
      }, delay);
    }
  });
  bot.join = () => new Promise((resolve) => {
    const attempt = () => {
      const t = now();
      socket.timeout(15000).emit('player:join', { pin, nickname: bot.name }, async (err, r) => {
        if (err) { countError('join_timeout'); return resolve(false); }
        if (r?.error === 'rate_limited') { countError('join_rate_limited (retried)'); await sleep(2000); return attempt(); }
        if (r?.error) { countError(`join_${r.error}`); return resolve(false); }
        joinLatency.push(now() - t);
        bot.joined = true;
        resolve(true);
      });
    };
    if (socket.connected) attempt(); else socket.once('connect', attempt);
  });
  return bot;
}

/** Wait until every joined player received `state` (for question `q`), and record the delivery times. */
function waitForPlayers(label, state, q, since, timeoutMs = 30000) {
  const key = `${state}:${q ?? ''}`;
  return new Promise((resolve) => {
    const check = () => {
      const active = bots.filter((b) => b.joined);
      if (active.every((b) => b.arrivals.has(key))) { done(); return true; }
      return false;
    };
    const done = () => {
      waiters.delete(check);
      clearTimeout(timer);
      const lat = bots.filter((b) => b.arrivals.has(key)).map((b) => b.arrivals.get(key) - since);
      (phaseLatency[label] ||= []).push(...lat.map((x) => Math.max(0, x)));
      resolve();
    };
    const timer = setTimeout(() => { countError(`missed_${state}`); done(); }, timeoutMs);
    waiters.add(check);
    check();
  });
}

// ---------------------------------------------------------------- run
async function main() {
  console.log(`AwesomeQuiz load test → ${URL_}`);
  console.log(`${PLAYERS} players · ${QUESTIONS} questions · join rate ${JOIN_RATE}/s · transport ${TRANSPORT}\n`);

  await api('POST', '/auth/login', { username: USERNAME, password: PASSWORD });
  const health = await fetch(`${URL_}/healthz`).then((r) => r.json()).catch(() => ({}));
  // Network round trip between this computer and the server: every response time below includes it.
  const rttSamples = [];
  for (let i = 0; i < 10; i++) {
    const t = now();
    await fetch(`${URL_}/healthz`).then((r) => r.arrayBuffer()).catch(() => {});
    rttSamples.push(now() - t);
  }
  const RTT = Math.round(pct(rttSamples, 50));
  const first = await pollStats();
  console.log(`Server version ${health.version || '?'}${first ? '' : ' · server stats unavailable (log in as an administrator to see CPU and memory)'}`);
  console.log(`Network round trip to the server: ~${RTT} ms (included in every response time below)`);

  const letters = ['A', 'B', 'C', 'D'];
  const quiz = (await api('POST', '/quizzes', {
    title: 'Load test',
    questions: Array.from({ length: QUESTIONS }, (_, i) => ({
      type: 'choice', text: `Load test question ${i + 1}`, timeLimit: 20,
      answers: letters.map((l, j) => ({ text: `Answer ${l}`, correct: j === 0 })),
    })),
  })).quiz;
  let gameId;
  const stopStats = { stop: false };
  const statsLoop = (async () => {
    while (!stopStats.stop) {
      await sleep(2000);
      const s = await pollStats();
      const joined = bots.filter((b) => b.joined).length;
      if (s) console.log(`${elapsed()}  players ${String(joined).padStart(4)}/${PLAYERS}  |  server CPU ${String(s.cpuPercent).padStart(5)}%  RAM ${String(s.memory.rssMB).padStart(6)} MB  event-loop p99 ${String(s.eventLoopDelayMs.p99).padStart(5)} ms  sockets ${s.sockets}`);
      else console.log(`${elapsed()}  players ${joined}/${PLAYERS}`);
    }
  })();

  let host;
  try {
    const game = await api('POST', '/games', { quizId: quiz.id });
    gameId = game.gameId;
    host = io(URL_, { forceNew: true, extraHeaders: { cookie }, ...(transports ? { transports } : {}) });
    let hostState = null;
    const hostWaiters = new Set();
    host.on('host:state', (v) => { hostState = { ...v, at: now() }; for (const w of hostWaiters) w(); });
    const hostWait = (pred, timeoutMs = 30000) => new Promise((resolve, reject) => {
      const check = () => { if (hostState && pred(hostState)) { hostWaiters.delete(check); clearTimeout(t); resolve(hostState); } };
      const t = setTimeout(() => { hostWaiters.delete(check); reject(new Error('timeout waiting for presenter state')); }, timeoutMs);
      hostWaiters.add(check);
      check();
    });
    const hostCall = (event, payload = {}) => new Promise((resolve) => host.timeout(15000).emit(event, payload, (err, r) => resolve(err ? { error: 'timeout' } : r)));
    await new Promise((r) => (host.connected ? r() : host.once('connect', r)));
    const joinedHost = await hostCall('host:join', { gameId });
    if (joinedHost?.error) throw new Error(`presenter could not join: ${joinedHost.error}`);

    // ramp up
    console.log(`\nJoining ${PLAYERS} players…`);
    const joins = [];
    for (let i = 0; i < PLAYERS; i++) {
      const bot = makeBot(i, game.pin);
      bots.push(bot);
      joins.push(bot.join());
      await sleep(1000 / JOIN_RATE);
    }
    await Promise.all(joins);
    const joinedCount = bots.filter((b) => b.joined).length;
    console.log(`${joinedCount} of ${PLAYERS} players joined.\n`);
    if (!joinedCount) throw new Error('no players could join');
    await sleep(1500);

    // play
    for (let q = 0; q < QUESTIONS; q++) {
      console.log(`${elapsed()}  question ${q + 1}/${QUESTIONS}`);
      let t = now();
      await hostCall('host:next'); // lobby/scoreboard -> question intro
      await waitForPlayers('question announced (after Next)', 'intro', q, t);
      const open = await hostWait((s) => s.state === 'question' && s.question?.index === q);
      await waitForPlayers('answers opened (timer)', 'question', q, open.at);
      const rev = await hostWait((s) => s.state === 'reveal' && s.question?.index === q, 40000);
      await waitForPlayers('result shown (all answered)', 'reveal', q, rev.at);
      await sleep(500);
      t = now();
      await hostCall('host:next'); // reveal -> scoreboard / next question / podium
      const nxt = await hostWait((s) => s.state !== 'reveal');
      if (nxt.state === 'leaderboard') await waitForPlayers('scoreboard (after Next)', 'leaderboard', q, t);
      else if (nxt.state === 'podium') await waitForPlayers('podium (after Next)', 'podium', q, t);
      if (nxt.state === 'leaderboard' && q === QUESTIONS - 1) {
        t = now();
        await hostCall('host:next');
        await waitForPlayers('podium (after Next)', 'podium', q, t);
      }
      await sleep(500);
    }
    playing = false;
    await hostCall('host:end');
  } finally {
    playing = false;
    stopStats.stop = true;
    await statsLoop;
    host?.close();
    bots.forEach((b) => b.socket.close());
    if (!KEEP) await api('DELETE', `/quizzes/${quiz.id}`).catch(() => {});
  }

  // ---------------------------------------------------------------- report
  const joined = bots.filter((b) => b.joined).length;
  const disconnects = bots.reduce((s, b) => s + b.disconnects, 0);
  console.log('\n================ RESULTS ================');
  console.log(`Players joined: ${joined}/${PLAYERS}    disconnects during the game: ${disconnects}`);
  console.log(`\n${'Response times in ms'.padEnd(48)} p50  p95  p99  max   (count)`);
  console.log(latencyRow('join', joinLatency));
  console.log(latencyRow('answer accepted', answerLatency));
  for (const [label, arr] of Object.entries(phaseLatency)) console.log(latencyRow(`all phones: ${label}`, arr));
  const peaks = server.samples.slice(1);
  if (peaks.length) {
    const max = (f) => Math.max(...peaks.map(f));
    console.log('\nServer (peak during the test)');
    console.log(`  CPU            ${max((s) => s.cpuPercent)} % of one core`);
    console.log(`  RAM            ${max((s) => s.memory.rssMB)} MB  (at start ${server.samples[0].memory.rssMB} MB)`);
    console.log(`  event loop p99 ${max((s) => s.eventLoopDelayMs.p99)} ms  (max ${max((s) => s.eventLoopDelayMs.max)} ms)`);
  }
  const errList = Object.entries(errors);
  console.log(`\nErrors: ${errList.length ? errList.map(([k, v]) => `${k} ×${v}`).join(', ') : 'none'}`);
  console.log(`\nNetwork round trip to the server: ~${RTT} ms. Times "after Next" and "answer accepted" include one round trip,`);
  console.log('joining also includes setting up the (secure) connection, which takes extra round trips. The verdict on the Server status page subtracts the network.');
  console.log('How to read this: response times under ~250 ms feel instant; under ~1000 ms is fine for a quiz.');
  console.log('Event loop p99 above ~100 ms or CPU near 100 % means the server is at its limit.');
  const passed = joined === PLAYERS && !errList.some(([k]) => !k.includes('retried'));

  // Store the result on the server, so it appears under Admin -> Server status.
  const summarise = (arr) => ({ p50: pct(arr, 50), p95: pct(arr, 95), p99: pct(arr, 99), max: arr.length ? Math.max(...arr) : null, count: arr.length });
  const latencies = { join: summarise(joinLatency), 'answer accepted': summarise(answerLatency) };
  for (const [l, arr] of Object.entries(phaseLatency)) latencies[l] = summarise(arr);
  const peakOf = (f) => (peaks.length ? Math.max(...peaks.map(f)) : null);
  const summary = {
    playersRequested: PLAYERS, playersJoined: joined, questions: QUESTIONS, transport: TRANSPORT, rttMs: RTT,
    durationS: Math.round((now() - t0Run) / 1000), disconnects, passed, latencies, errors,
    server: {
      cpuPeak: peakOf((s) => s.cpuPercent), rssStartMB: server.samples[0]?.memory.rssMB ?? null, rssPeakMB: peakOf((s) => s.memory.rssMB),
      loopP99Peak: peakOf((s) => s.eventLoopDelayMs.p99), loopMaxPeak: peakOf((s) => s.eventLoopDelayMs.max),
    },
  };
  try {
    await api('POST', '/admin/loadtests', summary);
    console.log('\nSaved: see Admin → Server status for this result.');
  } catch {
    console.log('\n(Result not saved on the server: an administrator account is needed for that.)');
  }
  process.exit(passed ? 0 : 1);
}

main().catch((e) => {
  console.error(`\nLoad test failed: ${e.message}`);
  process.exit(1);
});
