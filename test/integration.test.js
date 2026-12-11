// Boots the real server and plays a game over Socket.IO.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';

const PORT = 39000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'AwesomeQuiz' };
let server;
let cookie = '';

before(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-int-'));
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_PASSWORD: 'integration-pass-1', NODE_ENV: 'test', TRUST_PROXY: '1' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => server?.kill());

const api = async (method, url, body, extra = {}) => {
  const res = await fetch(`${BASE}/api${url}`, {
    method, headers: { ...H, cookie, ...extra }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null), res };
};

test('security headers are present', async () => {
  const res = await fetch(`${BASE}/`);
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('API requires authentication', async () => {
  assert.equal((await api('GET', '/quizzes')).status, 401);
});

test('CSRF: state-changing requests need the custom header and same origin', async () => {
  let r = await api('POST', '/auth/login', { username: 'admin', password: 'x' }, { 'X-Requested-With': '' });
  assert.equal(r.status, 403);
  r = await api('POST', '/auth/login', { username: 'admin', password: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

test('login sets an httpOnly SameSite=Strict cookie', async () => {
  const r = await api('POST', '/auth/login', { username: 'admin', password: 'integration-pass-1' });
  assert.equal(r.status, 200);
  const setCookie = r.res.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  cookie = setCookie.split(';')[0];
});

test('uploads reject non-images', async () => {
  const fd = new FormData();
  fd.append('image', new Blob(['<svg onload="alert(1)"/>'], { type: 'image/png' }), 'x.png');
  const res = await fetch(`${BASE}/api/uploads`, { method: 'POST', headers: { cookie, 'X-Requested-With': 'AwesomeQuiz' }, body: fd });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'unsupported_image');
});

test('app name and per-quiz language are configurable', async () => {
  let r = await api('PUT', '/settings', { appName: 'Pubquiz Pro', language: 'nl' });
  assert.equal(r.body.settings.appName, 'Pubquiz Pro');
  assert.equal((await api('GET', '/public/settings')).body.appName, 'Pubquiz Pro');
  r = await api('PUT', '/settings', { appName: '   ' });
  assert.equal(r.body.settings.appName, 'AwesomeQuiz'); // empty falls back to the default
  const { body } = await api('POST', '/quizzes', { title: 'L', language: 'en' });
  assert.equal(body.quiz.language, 'en');
  const upd = await api('PUT', `/quizzes/${body.quiz.id}`, { ...body.quiz, language: 'klingon' });
  assert.equal(upd.body.quiz.language, null); // unknown language -> app default
});

test('profile photo and optional quiz master on the welcome screen', async () => {
  // Only images uploaded to this server are accepted as avatar.
  let r = await api('PUT', '/auth/profile', { avatar: 'https://evil.example/me.png' });
  assert.equal(r.status, 400);
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const fd = new FormData();
  fd.append('image', new Blob([png], { type: 'image/png' }), 'me.png');
  const up = await fetch(`${BASE}/api/uploads`, { method: 'POST', headers: { cookie, 'X-Requested-With': 'AwesomeQuiz' }, body: fd });
  const { url } = await up.json();
  r = await api('PUT', '/auth/profile', { avatar: url, displayName: 'Dennis' });
  assert.equal(r.body.user.avatar, url);
  assert.equal((await api('GET', '/auth/me')).body.user.avatar, url);

  const question = { type: 'truefalse', text: 'Q', answers: [{ correct: true }, { correct: false }] };
  const lobbyFor = async (showHost) => {
    const { body } = await api('POST', '/quizzes', { title: `Host ${showHost}`, showHost, questions: [question] });
    assert.equal(body.quiz.showHost, showHost);
    const { gameId } = (await api('POST', '/games', { quizId: body.quiz.id })).body;
    const host = connect({ cookie });
    const view = nextState(host, 'host:state', () => true);
    await call(host, 'host:join', { gameId });
    const v = await view;
    await call(host, 'host:end');
    host.close();
    return v;
  };
  assert.deepEqual((await lobbyFor(true)).quizmaster, { name: 'Dennis', avatar: url });
  assert.equal((await lobbyFor(false)).quizmaster, null);

  r = await api('PUT', '/auth/profile', { avatar: null });
  assert.equal(r.body.user.avatar, null);
});

test('custom logo setting only accepts uploaded images', async () => {
  let r = await api('PUT', '/settings', { logo: 'https://evil.example/logo.png' });
  assert.equal(r.status, 400);
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const fd = new FormData();
  fd.append('image', new Blob([png], { type: 'image/png' }), 'logo.png');
  const { url } = await (await fetch(`${BASE}/api/uploads`, { method: 'POST', headers: { cookie, 'X-Requested-With': 'AwesomeQuiz' }, body: fd })).json();
  r = await api('PUT', '/settings', { logo: url, showAppName: false });
  assert.equal(r.body.settings.logo, url);
  const pub = (await api('GET', '/public/settings')).body;
  assert.equal(pub.logo, url);
  assert.equal(pub.showAppName, false);
  r = await api('PUT', '/settings', { logo: null, showAppName: true });
  assert.equal(r.body.settings.logo, null);
});

test('intermission slides in the game flow', async () => {
  await api('PUT', '/settings', { showLeaderboardEvery: 1 });
  const tf = { type: 'truefalse', text: 'Q', timeLimit: 5, answers: [{ correct: true }, { correct: false }] };
  const { body } = await api('POST', '/quizzes', {
    title: 'Rondes',
    questions: [{ type: 'slide', text: 'Ronde 1', body: 'Algemeen' }, tf, { type: 'slide', text: 'Ronde 2' }, tf, { type: 'slide', text: 'Bedankt!' }],
  });
  assert.equal((await api('GET', '/quizzes')).body.quizzes.find((q) => q.id === body.quiz.id).questionCount, 2);
  const { gameId, pin } = (await api('POST', '/games', { quizId: body.quiz.id })).body;
  const host = connect({ cookie });
  await call(host, 'host:join', { gameId });
  const p = connect();
  await call(p, 'player:join', { pin, nickname: 'Eva' });

  const hostState = (pred) => nextState(host, 'host:state', pred);
  const playerState = (pred) => nextState(p, 'player:state', pred);

  let hs = hostState((v) => v.state === 'slide');
  let ps = playerState((v) => v.state === 'slide');
  await call(host, 'host:next');
  const [h1, p1] = await Promise.all([hs, ps]);
  assert.deepEqual([h1.slide.title, h1.slide.body, h1.slide.isLast], ['Ronde 1', 'Algemeen', false]);
  assert.equal(p1.slide.title, 'Ronde 1');
  assert.equal(h1.remainingMs, 0); // no timer on a slide

  hs = hostState((v) => v.state === 'intro');
  await call(host, 'host:next');
  const intro = await hs;
  assert.deepEqual([intro.question.index, intro.question.total], [0, 2]); // "question 1 of 2"
  await call(host, 'host:next'); // open answers
  const rv = playerState((v) => v.state === 'reveal');
  await call(p, 'player:answer', { index: 0 });
  assert.equal((await rv).result.correct, true);
  await call(host, 'host:next'); // -> leaderboard
  hs = hostState((v) => v.state === 'slide');
  await call(host, 'host:next'); // -> slide "Ronde 2"
  assert.equal((await hs).slide.title, 'Ronde 2');
  hs = hostState((v) => v.state === 'intro');
  await call(host, 'host:next');
  assert.equal((await hs).question.index, 1); // "question 2 of 2"
  await call(host, 'host:next');
  const rv2 = playerState((v) => v.state === 'reveal');
  await call(p, 'player:answer', { index: 1 }); // everyone answered -> automatic reveal
  assert.equal((await rv2).result.correct, false);
  await call(host, 'host:next'); // reveal -> leaderboard
  hs = hostState((v) => v.state === 'slide');
  await call(host, 'host:next'); // -> closing slide
  const last = await hs;
  assert.equal(last.slide.isLast, true);
  const podium = playerState((v) => v.state === 'podium');
  await call(host, 'host:next');
  const fin = await podium;
  assert.deepEqual([fin.correctCount, fin.total], [1, 2]);
  await call(host, 'host:end');
  [host, p].forEach((x) => x.close());
});

test('security: failed logins from one IP do not lock the real user out', async () => {
  await api('POST', '/users', { username: 'victim', password: 'victim-password-1', role: 'host' });
  const attacker = { 'X-Forwarded-For': '203.0.113.66' };
  for (let i = 0; i < 5; i++) await api('POST', '/auth/login', { username: 'victim', password: 'guess' }, attacker);
  const blocked = await api('POST', '/auth/login', { username: 'victim', password: 'victim-password-1' }, attacker);
  assert.equal(blocked.body.error, 'account_locked'); // the attacking IP is blocked, even with the right password
  const real = await api('POST', '/auth/login', { username: 'victim', password: 'victim-password-1' }, { 'X-Forwarded-For': '198.51.100.7' });
  assert.equal(real.status, 200); // ...but the real user can still log in
});

test('security: malformed and oversized requests get clean 4xx errors', async () => {
  const bad = await fetch(`${BASE}/api/quizzes`, { method: 'POST', headers: { ...H, cookie }, body: '{bad json' });
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: 'bad_request' });
  const big = await fetch(`${BASE}/api/quizzes`, { method: 'POST', headers: { ...H, cookie }, body: JSON.stringify({ title: 'a'.repeat(400000) }) });
  assert.equal(big.status, 413);
});

test('security: logging out revokes control over a running presentation', async () => {
  const login = await api('POST', '/auth/login', { username: 'admin', password: 'integration-pass-1' }, { 'X-Forwarded-For': '198.51.100.8' });
  const c2 = login.res.headers.get('set-cookie').split(';')[0];
  const { body } = await api('POST', '/quizzes', { title: 'Revoke', questions: [{ type: 'truefalse', text: 'Q', answers: [{ correct: true }, {}] }] }, { cookie: c2 });
  const { gameId } = (await api('POST', '/games', { quizId: body.quiz.id }, { cookie: c2 })).body;
  const host = connect({ cookie: c2 });
  assert.ok((await call(host, 'host:join', { gameId })).ok);
  await api('POST', '/auth/logout', null, { cookie: c2 });
  assert.equal((await call(host, 'host:lock', { locked: true })).error, 'game_not_found');
  host.close();
});

test('version is reported', async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal((await (await fetch(`${BASE}/healthz`)).json()).version, pkg.version);
  assert.equal((await api('GET', '/meta')).body.version, pkg.version);
});

test('players can join over HTTP long-polling (proxies without WebSocket support)', async () => {
  const { body } = await api('POST', '/quizzes', { title: 'Polling', questions: [{ type: 'truefalse', text: 'Q', answers: [{ correct: true }, {}] }] });
  const { pin } = (await api('POST', '/games', { quizId: body.quiz.id })).body;
  const p = ioClient(BASE, { transports: ['polling'], reconnection: false });
  const r = await new Promise((resolve) => p.emit('player:join', { pin, nickname: 'Poll' }, resolve));
  assert.ok(r.ok);
  assert.equal(p.io.engine.transport.name, 'polling');
  p.close();
});

test('pages load scripts from versioned, long-cacheable asset URLs', async () => {
  const html = await (await fetch(`${BASE}/admin`)).text();
  const src = html.match(/src="(\/assets\/[^"]+\/js\/admin\.js)"/)?.[1];
  assert.ok(src, 'admin.js is referenced through /assets/<build>/');
  const res = await fetch(BASE + src);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /immutable/);
  // Relative module imports resolve under the same versioned path.
  assert.equal((await fetch(BASE + src.replace('admin.js', 'imageEditor.js'))).status, 200);
  // HTML itself is never cached, so a new release is picked up immediately.
  assert.equal((await fetch(`${BASE}/admin`)).headers.get('cache-control'), 'no-store');
});

test('server stats are available to administrators only', async () => {
  const r = await api('GET', '/admin/stats');
  assert.equal(r.status, 200);
  assert.equal(typeof r.body.cpuPercent, 'number');
  assert.ok(r.body.memory.rssMB > 0);
  assert.equal(typeof r.body.eventLoopDelayMs.p99, 'number');
  assert.equal(typeof r.body.players, 'number');
  await api('POST', '/users', { username: 'statshost', password: 'stats-host-pass-1', role: 'host' });
  const login = await api('POST', '/auth/login', { username: 'statshost', password: 'stats-host-pass-1' }, { 'X-Forwarded-For': '198.51.100.21' });
  const hostCookie = login.res.headers.get('set-cookie').split(';')[0];
  assert.equal((await api('GET', '/admin/stats', null, { cookie: hostCookie })).status, 403);
  assert.equal((await fetch(`${BASE}/api/admin/stats`)).status, 401);
});

test('server status history and stored load test results (admins only)', async () => {
  await new Promise((r) => setTimeout(r, 2200)); // at least one sample from the server's own sampler
  const st = await api('GET', '/admin/status?since=0');
  assert.equal(st.status, 200);
  assert.ok(st.body.samples.length >= 1);
  assert.equal(typeof st.body.samples[0].t, 'number');
  assert.ok(Array.isArray(st.body.games));
  const newer = await api('GET', `/admin/status?since=${st.body.samples.at(-1).t}`);
  assert.equal(newer.body.samples.length, 0); // only samples after `since`

  // Stored results are sanitised: unknown fields dropped, numbers clamped, labels cleaned.
  const posted = await api('POST', '/admin/loadtests', {
    playersRequested: 10, playersJoined: 10, questions: 2, transport: 'evil', passed: true, injected: '<script>', rttMs: 84,
    latencies: { 'result shown (all answered)': { p50: 5, p95: 9, p99: 12, max: 14, count: 20 }, 'bad\u0000label': { p95: -50 } },
    errors: {}, server: { cpuPeak: 12.5, rssPeakMB: 90, rssStartMB: 70, loopP99Peak: 3, loopMaxPeak: 20 },
  });
  assert.equal(posted.status, 201);
  const list = (await api('GET', '/admin/loadtests')).body.loadtests;
  const lt = list.find((x) => x.id === posted.body.id);
  assert.equal(lt.transport, 'auto');
  assert.equal(lt.rttMs, 84); // network round trip measured by the tool is kept
  assert.equal(lt.injected, undefined);
  assert.equal(lt.latencies['result shown (all answered)'].p95, 9);
  assert.equal(lt.latencies.badlabel.p95, 0);
  assert.equal((await api('GET', '/admin/status')).body.latestLoadtest, posted.body.id);

  // Quiz masters (non-admins) cannot see or change any of it.
  const login = await api('POST', '/auth/login', { username: 'statshost', password: 'stats-host-pass-1' }, { 'X-Forwarded-For': '198.51.100.22' });
  const hostCookie = login.res.headers.get('set-cookie').split(';')[0];
  assert.equal((await api('GET', '/admin/status', null, { cookie: hostCookie })).status, 403);
  assert.equal((await api('GET', '/admin/loadtests', null, { cookie: hostCookie })).status, 403);
  assert.equal((await api('POST', '/admin/loadtests', {}, { cookie: hostCookie })).status, 403);

  assert.equal((await api('DELETE', `/admin/loadtests/${lt.id}`)).status, 200);
  assert.ok(!(await api('GET', '/admin/loadtests')).body.loadtests.some((x) => x.id === lt.id));
});

test('incomplete quiz cannot be started', async () => {
  const { body } = await api('POST', '/quizzes', { title: 'Empty' });
  const r = await api('POST', '/games', { quizId: body.quiz.id });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'quiz_incomplete');
});

const connect = (headers = {}) => ioClient(BASE, { transports: ['websocket'], extraHeaders: headers, reconnection: false });
const call = (s, ev, payload = {}) => new Promise((resolve) => s.emit(ev, payload, resolve));
const nextState = (s, ev, pred) => new Promise((resolve) => {
  const h = (v) => { if (pred(v)) { s.off(ev, h); resolve(v); } };
  s.on(ev, h);
});

test('cross-origin socket connections are refused', async () => {
  const s = connect({ Origin: 'https://evil.example' });
  const err = await new Promise((resolve) => { s.on('connect_error', resolve); s.on('connect', () => resolve(null)); });
  assert.ok(err, 'connection should fail');
  s.close();
});

test('full game over sockets: join, answer, score, podium', async () => {
  const { body } = await api('POST', '/quizzes', {
    title: 'Socket quiz',
    language: 'en',
    questions: [{ type: 'choice', text: '1+1?', timeLimit: 5, answers: [{ text: '2', correct: true }, { text: '3' }] }],
  });
  const game = await api('POST', '/games', { quizId: body.quiz.id });
  assert.equal(game.status, 201);
  const { gameId, pin } = game.body;

  // Anonymous sockets cannot control the game.
  const intruder = connect();
  assert.equal((await call(intruder, 'host:join', { gameId })).error, 'unauthorized');
  intruder.close();

  const host = connect({ cookie });
  assert.ok((await call(host, 'host:join', { gameId })).ok);

  const p1 = connect();
  const p2 = connect();
  assert.equal((await call(p1, 'player:checkPin', { pin: '000000' === pin ? '111111' : '000000' })).error, 'pin_not_found');
  const check = await call(p1, 'player:checkPin', { pin });
  assert.ok(check.ok);
  assert.equal(check.language, 'en'); // quiz language overrides the app default (nl)
  const j1 = await call(p1, 'player:join', { pin, nickname: '<img src=x onerror=alert(1)>' });
  assert.ok(j1.ok && j1.token);
  assert.equal((await call(p2, 'player:join', { pin, nickname: '<IMG SRC=X ONERROR=ALERT(1)>' })).error, 'nickname_taken');
  assert.ok((await call(p2, 'player:join', { pin, nickname: 'Bob' })).ok);

  // Answering before the question opens is refused.
  assert.equal((await call(p1, 'player:answer', { index: 0 })).error, 'not_accepting');

  const q1 = nextState(p1, 'player:state', (v) => v.state === 'question');
  assert.ok((await call(host, 'host:next')).ok); // lobby -> intro
  assert.ok((await call(host, 'host:next')).ok); // skip intro -> question
  const qv = await q1;
  // Players never receive correctness before the reveal.
  assert.equal(JSON.stringify(qv).includes('correct'), false);

  assert.ok((await call(p1, 'player:answer', { index: 0 })).ok);
  assert.equal((await call(p1, 'player:answer', { index: 1 })).error, 'already_answered');
  const reveal1 = nextState(p1, 'player:state', (v) => v.state === 'reveal');
  const reveal2 = nextState(p2, 'player:state', (v) => v.state === 'reveal');
  assert.ok((await call(p2, 'player:answer', { index: 1 })).ok);
  const [r1, r2] = await Promise.all([reveal1, reveal2]);
  assert.equal(r1.result.correct, true);
  assert.ok(r1.result.points > 900 && r1.result.points <= 1000);
  assert.equal(r2.result.correct, false);
  assert.equal(r2.result.points, 0);
  assert.equal(r1.rank, 1);
  assert.equal(r2.behind.gap, r1.me.score);

  // Reconnect with the stored token keeps the score.
  p1.close();
  const p1b = connect();
  const st = nextState(p1b, 'player:state', () => true);
  assert.ok((await call(p1b, 'player:rejoin', { pin, token: j1.token })).ok);
  assert.equal((await st).me.score, r1.me.score);
  assert.equal((await call(p2, 'player:rejoin', { pin, token: 'forged' })).error, 'session_expired');

  const podium = nextState(p1b, 'player:state', (v) => v.state === 'podium');
  assert.ok((await call(host, 'host:next')).ok); // reveal -> podium (last question)
  assert.equal((await podium).rank, 1);

  await call(host, 'host:end');
  // The PIN is single-use: after the game it no longer works.
  assert.equal((await call(p2, 'player:checkPin', { pin })).error, 'pin_not_found');
  const hist = await api('GET', '/games/history');
  assert.equal(hist.body.games[0].results.length, 2);
  [host, p1b, p2].forEach((s) => s.close());
});
