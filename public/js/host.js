import {
  h, mount, icon, t, errorText, applyTheme, preloadImage, setLang, getLang, loadPublicSettings, toast, brand, confetti, formatNumber,
  countUp, countdown, ANSWER_STYLES, decorateBackground, confirmDialog,
} from './lib.js';
import { sounds } from './sounds.js';

const app = document.getElementById('app');
const controls = document.getElementById('controls');
const gameId = location.pathname.split('/').pop();

let socket;
let settings;
let view = null;
let renderedKey = '';
let stopTimer = null;
let soundOn = true;
let audioUnlocked = false;
let busy = false;

const emit = (event, payload = {}) => new Promise((resolve) => {
  socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { error: 'timeout' } : res));
});

async function next() {
  if (busy) return;
  busy = true;
  const r = await emit('host:next');
  busy = false;
  if (r?.error) toast(errorText(r.error), 'error');
}

function clearTimer() { if (stopTimer) { stopTimer(); stopTimer = null; } }

// ---------------------------------------------------------------- controls
function renderControls() {
  if (!view) return;
  controls.hidden = false;
  const fsBtn = h('button.ctrl', { title: `${t('host.fullscreen')} (F)`, 'aria-label': t('host.fullscreen'), onclick: toggleFullscreen }, icon('fullscreen'));
  const sndBtn = h('button.ctrl', { title: `${t('host.sound')} (M)`, 'aria-label': t('host.sound'), onclick: toggleSound }, icon(soundOn ? 'volume' : 'mute'));
  const lockBtn = view.state === 'lobby' ? h('button.ctrl', {
    title: view.locked ? t('host.unlock') : t('host.lock'), 'aria-label': view.locked ? t('host.unlock') : t('host.lock'),
    class: view.locked ? 'active' : '',
    onclick: () => emit('host:lock', { locked: !view.locked }),
  }, icon(view.locked ? 'lock' : 'unlock')) : null;
  const endBtn = h('button.ctrl', {
    title: t('host.endGame'), 'aria-label': t('host.endGame'),
    onclick: async () => {
      if (view.state !== 'podium') {
        const ok = await confirmDialog({ title: t('host.endGame'), message: t('host.endConfirm'), confirmLabel: t('host.endGame'), danger: true });
        if (!ok) return;
      }
      await emit('host:end');
      location.href = '/admin';
    },
  }, icon('x'));
  mount(controls, lockBtn, sndBtn, fsBtn, endBtn);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

function toggleSound() {
  soundOn = !soundOn;
  sounds.setEnabled(soundOn);
  sounds.unlock();
  if (soundOn && view?.state === 'lobby') sounds.startMusic();
  renderControls();
}

// ---------------------------------------------------------------- top bar
function topBar(extra) {
  return h('header.host-top',
    brand(settings.appName),
    h('div.host-top-mid', extra),
    h('div.host-pin-small', view.state !== 'lobby' ? [h('span', t('host.pin')), h('strong', formatPin(view.pin))] : null));
}
const formatPin = (p) => `${p.slice(0, 3)} ${p.slice(3)}`;

// ---------------------------------------------------------------- render switch
function render(v) {
  const prev = view;
  view = v;
  applyTheme(v.theme);
  const key = `${v.state}:${v.question?.index ?? v.slide?.pos ?? ''}`;
  const sameScreen = key === renderedKey;
  if (!sameScreen && v.state !== 'lobby') sounds.stopMusic();
  renderControls();
  switch (v.state) {
    case 'lobby': return sameScreen ? updateLobby(v, prev) : renderLobby(v);
    case 'intro': return sameScreen ? null : renderIntro(v, key);
    case 'question': return sameScreen ? updateQuestion(v) : renderQuestion(v, key);
    case 'reveal': return sameScreen ? null : renderReveal(v, key);
    case 'leaderboard': return sameScreen ? null : renderLeaderboard(v, key);
    case 'slide': return sameScreen ? null : renderSlide(v, key);
    case 'podium': return sameScreen ? null : renderPodium(v, key);
    case 'ended': return renderEnded();
    default: return null;
  }
}

// ---------------------------------------------------------------- lobby
function playerChip(p) {
  return h('button.player-chip', {
    type: 'button', dataset: { id: p.id }, class: p.connected ? '' : 'offline',
    title: t('host.kickHint'),
    onclick: async () => {
      const ok = await confirmDialog({ title: t('host.kickTitle'), message: t('host.kickConfirm', { name: p.nickname }), confirmLabel: t('host.kick'), danger: true });
      if (ok) emit('host:kick', { playerId: p.id });
    },
  }, h('span.chip-avatar', p.avatar), h('span.chip-name', p.nickname));
}

function renderLobby(v) {
  clearTimer();
  renderedKey = 'lobby:';
  const url = new URL(v.joinUrl);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const startBtn = h('button.btn.btn-white.btn-xl.start-btn', { onclick: next, disabled: v.players.length === 0 }, icon('play'), t('host.start'));
  mount(app,
    h('div.lobby',
      h('section.join-banner.anim-up',
        h('div.join-steps',
          h('div.join-step', h('span.step-num', '1'), h('div', h('span.step-label', t('host.joinAt')), h('strong.step-url', url.host))),
          h('div.join-step', h('span.step-num', '2'), h('div', h('span.step-label', t('host.gamePin')), h('strong.big-pin', formatPin(v.pin))))),
        h('div.qr-wrap', h('img.qr', { src: v.qr, alt: t('host.qrAlt'), width: 220, height: 220 }), h('span', t('host.scan')))),
      isLocal ? h('p.local-warning', icon('warning'), t('host.localWarning')) : null,
      h('section.lobby-mid',
        h('div.lobby-bar',
          h('div.player-count', h('span.count-num', String(v.players.length)), h('span', t('host.players'))),
          h('div.lobby-center',
            v.quizmaster ? h('div.quizmaster.anim-pop',
              h('span.qm-photo', v.quizmaster.avatar ? h('img', { src: v.quizmaster.avatar, alt: '' }) : v.quizmaster.name.slice(0, 1).toUpperCase()),
              h('div.qm-text', h('span', t('host.yourQuizmaster')), h('strong', v.quizmaster.name))) : null,
            h('h1.lobby-title', v.quizTitle)),
          startBtn),
        h('div.player-cloud#players', v.players.length ? v.players.map(playerChip) : h('p.waiting', h('span.spinner'), t('host.waitingPlayers'))),
        v.locked ? h('p.locked-note', icon('lock'), t('host.lockedNote')) : null),
    ));
  if (soundOn && audioUnlocked) sounds.startMusic();
}

function updateLobby(v, prev) {
  const cloud = document.getElementById('players');
  if (!cloud) return renderLobby(v);
  const prevIds = new Set((prev?.players || []).map((p) => p.id));
  if (v.players.length === 0) mount(cloud, h('p.waiting', h('span.spinner'), t('host.waitingPlayers')));
  else {
    if (cloud.querySelector('.waiting')) cloud.replaceChildren();
    const ids = new Set(v.players.map((p) => p.id));
    cloud.querySelectorAll('.player-chip').forEach((c) => { if (!ids.has(c.dataset.id)) c.remove(); });
    for (const p of v.players) {
      const existing = cloud.querySelector(`[data-id="${p.id}"]`);
      if (existing) {
        existing.classList.toggle('offline', !p.connected);
        existing.querySelector('.chip-avatar').textContent = p.avatar;
      } else {
        cloud.appendChild(playerChip(p));
        if (!prevIds.has(p.id)) sounds.join();
      }
    }
  }
  app.querySelector('.count-num').textContent = String(v.players.length);
  app.querySelector('.start-btn').disabled = v.players.length === 0;
  const note = app.querySelector('.locked-note');
  if (v.locked && !note) app.querySelector('.lobby-mid').appendChild(h('p.locked-note', icon('lock'), t('host.lockedNote')));
  if (!v.locked && note) note.remove();
}

// ---------------------------------------------------------------- question intro
function renderIntro(v, key) {
  clearTimer();
  renderedKey = key;
  sounds.whoosh();
  const q = v.question;
  preloadImage(q.image); // ready by the time the answers open
  const bar = h('div.intro-bar', h('i'));
  mount(app, h('div.intro',
    topBar(),
    h('div.intro-center',
      h('p.intro-count.anim-up', t('host.questionOf', { n: q.index + 1, total: q.total })),
      q.points === 'double' ? h('span.pill.pill-gold.anim-pop', icon('sparkle'), t('points.double')) : null,
      h('h1.intro-question.anim-pop', q.text || '…'),
      bar),
    h('div.host-hint', t('host.hintNext'))));
  const ms = v.remainingMs;
  stopTimer = countdown(ms, (_s, frac) => { bar.firstChild.style.transform = `scaleX(${frac})`; });
}

// ---------------------------------------------------------------- question
function answerTiles(q, reveal) {
  return h(`div.host-answers${q.type === 'truefalse' ? '.tf' : ''}`, q.answers.map((a, i) => {
    if (a.empty) return null;
    const st = ANSWER_STYLES[i];
    const correct = reveal?.correct[i];
    const label = q.type === 'truefalse' ? t(i === 0 ? 'q.true' : 'q.false') : a.text;
    return h(`div.host-answer.ans-${st.key}`, { class: reveal ? (correct ? 'is-correct' : 'is-wrong') : '' },
      icon(st.icon, 'answer-icon'), h('span.answer-text', label), reveal && correct ? icon('check', 'answer-check') : null);
  }));
}

function renderQuestion(v, key) {
  clearTimer();
  renderedKey = key;
  const q = v.question;
  const timerNum = h('span.timer-num', String(Math.ceil(v.remainingMs / 1000)));
  const timer = h('div.big-timer', timerNum);
  const answered = h('div.answered-box', h('strong#answered', String(v.answeredCount)), h('span', t('host.answers')));
  mount(app, h('div.question-screen',
    topBar(h('span.q-progress', t('host.questionOf', { n: q.index + 1, total: q.total }))),
    h('div.q-card.anim-up', h('h1', q.text)),
    h('div.q-middle',
      timer,
      h('div.q-media', q.image ? h('img', { src: q.image, alt: '' }) : h('div.q-media-empty', brand(''))),
      h('div.q-side', answered, h('button.btn.btn-glass', { onclick: next }, t('host.skip')))),
    answerTiles(q)));
  const limit = q.timeLimit * 1000;
  const startedAt = performance.now();
  stopTimer = countdown(v.remainingMs, (sec, _f, changed) => {
    timerNum.textContent = sec;
    const left = Math.max(0, v.remainingMs - (performance.now() - startedAt));
    timer.style.setProperty('--p', String(left / limit));
    timer.classList.toggle('urgent', sec <= 5);
    if (changed && sec <= 5 && sec > 0) sounds.tick(true);
  });
}

function updateQuestion(v) {
  const el = document.getElementById('answered');
  if (el && el.textContent !== String(v.answeredCount)) {
    el.textContent = String(v.answeredCount);
    el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
  }
}

// ---------------------------------------------------------------- reveal
function renderReveal(v, key) {
  clearTimer();
  renderedKey = key;
  sounds.reveal();
  const q = v.question;
  const max = Math.max(1, ...v.reveal.counts);
  const chart = h('div.chart', q.answers.map((a, i) => {
    if (a.empty) return null;
    const st = ANSWER_STYLES[i];
    const bar = h('div.chart-bar', h('span.chart-count', String(v.reveal.counts[i])));
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.height = `${Math.max(6, (v.reveal.counts[i] / max) * 100)}%`; }));
    return h(`div.chart-col.ans-${st.key}`, { class: v.reveal.correct[i] ? 'is-correct' : 'is-wrong' },
      bar, h('div.chart-label', icon(st.icon), v.reveal.correct[i] ? icon('check', 'chart-check') : null));
  }));
  const nextLabel = v.reveal.isLast ? t('host.toPodium') : t('host.next');
  mount(app, h('div.question-screen.revealed',
    topBar(h('span.q-progress', t('host.questionOf', { n: q.index + 1, total: q.total }))),
    h('div.q-card', h('h1', q.text)),
    h('div.q-middle',
      h('div.reveal-stat', h('strong', `${v.reveal.counts.reduce((s, c, i) => s + (v.reveal.correct[i] ? c : 0), 0)}/${v.players.length}`), h('span', t('host.correctCount'))),
      h('div.q-media.chart-wrap', chart),
      h('div.q-side', h('button.btn.btn-white.btn-lg.next-btn', { onclick: next }, nextLabel, icon('next')))),
    answerTiles(q, v.reveal)));
}

// ---------------------------------------------------------------- leaderboard
function renderLeaderboard(v, key) {
  clearTimer();
  renderedKey = key;
  sounds.whoosh();
  const rows = v.ranking.map((p, i) => {
    const moved = p.prevRank ? p.prevRank - p.rank : 0;
    const score = h('span.lb-score', formatNumber(p.score - p.lastPoints));
    const row = h('li.lb-row', { style: { animationDelay: `${i * 0.08}s` } },
      h('span.lb-rank', String(p.rank)),
      h('span.lb-avatar', p.avatar),
      h('span.lb-name', p.nickname, p.streak >= 3 ? h('span.lb-streak', icon('flame'), String(p.streak)) : null),
      moved > 0 ? h('span.lb-move.up', '▲', String(moved)) : moved < 0 ? h('span.lb-move.down', '▼', String(-moved)) : h('span.lb-move'),
      score);
    setTimeout(() => countUp(score, p.score, p.score - p.lastPoints, 1000), 500 + i * 80);
    return row;
  });
  mount(app, h('div.leaderboard',
    topBar(),
    h('h1.lb-title.anim-pop', t('host.scoreboard')),
    h('ol.lb-list', rows),
    h('div.lb-actions', h('button.btn.btn-white.btn-lg.next-btn', { onclick: next }, t('host.next'), icon('next')))));
}

// ---------------------------------------------------------------- intermission slide
function renderSlide(v, key) {
  clearTimer();
  renderedKey = key;
  sounds.whoosh();
  const s = v.slide;
  mount(app, h('div.slide-screen',
    topBar(),
    h('div.slide-stage', { class: s.image ? 'with-image' : '' },
      s.image ? h('div.slide-media.anim-pop', h('img', { src: s.image, alt: '' })) : null,
      (s.title || s.body) ? h('div.slide-text',
        s.title ? h('h1.slide-title.anim-pop', s.title) : null,
        s.body ? h('p.slide-text-body.anim-up', s.body) : null) : null),
    h('div.lb-actions', h('button.btn.btn-white.btn-lg.next-btn', { onclick: next }, s.isLast ? t('host.toPodium') : t('host.next'), icon('next')))));
}

// ---------------------------------------------------------------- podium
function renderPodium(v, key) {
  clearTimer();
  renderedKey = key;
  const top = v.ranking.slice(0, 3);
  const order = [1, 0, 2]; // 2nd, 1st, 3rd
  const places = order.map((idx) => {
    const p = top[idx];
    return h(`div.podium-place.place-${idx + 1}`, { class: p ? '' : 'empty' },
      p ? h('div.podium-player', h('span.podium-avatar', p.avatar), h('span.podium-name', p.nickname), h('span.podium-score', formatNumber(p.score))) : null,
      h('div.podium-block', h('span.podium-rank', String(idx + 1))));
  });
  const rest = v.ranking.slice(3, 10);
  const listBtn = h('button.btn.btn-glass', {
    onclick: () => { document.querySelector('.final-list')?.toggleAttribute('hidden'); },
  }, t('host.fullResults'));
  mount(app, h('div.podium',
    topBar(),
    h('h1.podium-title.anim-pop', v.quizTitle),
    h('div.podium-stage', places),
    rest.length ? h('ol.final-list', { hidden: true, start: 4 }, rest.map((p) => h('li', h('span', p.avatar), h('span.fl-name', p.nickname), h('strong', formatNumber(p.score))))) : null,
    h('div.podium-actions',
      rest.length ? listBtn : null,
      h('a.btn.btn-white.btn-lg', { href: '/admin' }, t('host.backToDashboard')))));
  // Staggered reveal: 3rd, 2nd, then 1st with a drum roll.
  const els = app.querySelectorAll('.podium-place');
  sounds.drumroll(2200);
  setTimeout(() => els[2].classList.add('show'), 300);
  setTimeout(() => els[0].classList.add('show'), 1200);
  setTimeout(() => { els[1].classList.add('show'); sounds.fanfare(); confetti(180); }, 2400);
}

function renderEnded() {
  clearTimer();
  renderedKey = 'ended';
  sounds.stopMusic();
  controls.hidden = true;
  mount(app, h('div.ended', h('div.big-emoji', '🏁'), h('h1', t('host.ended')), h('a.btn.btn-white.btn-lg', { href: '/admin' }, t('host.backToDashboard'))));
}

function renderError(code) {
  controls.hidden = true;
  mount(app, h('div.ended', h('div.big-emoji', '🙈'), h('h1', errorText(code)), h('a.btn.btn-white.btn-lg', { href: '/admin' }, t('host.backToDashboard'))));
}

// ---------------------------------------------------------------- boot
async function boot() {
  decorateBackground();
  settings = await loadPublicSettings();
  document.title = `${t('host.title')} · ${settings.appName}`;
  mount(app, h('div.ended', h('div.spinner')));

  // eslint-disable-next-line no-undef
  // Default transports: HTTP long-polling first (works through any proxy), upgraded to
  // WebSocket automatically when the network allows it.
  socket = io();
  socket.on('connect', async () => {
    const r = await emit('host:join', { gameId });
    if (r.error === 'unauthorized') { location.href = `/admin#/login?next=${encodeURIComponent(location.pathname)}`; return; }
    if (r.error) renderError(r.error);
  });
  socket.on('disconnect', () => toast(t('host.disconnected'), 'error'));
  let failures = 0;
  socket.on('connect_error', () => {
    failures += 1;
    if (view || failures !== 2) return; // only before the first successful connection
    renderedKey = '';
    controls.hidden = true;
    mount(app, h('div.ended',
      h('div.big-emoji', '🔌'),
      h('h1', t('host.cantConnect')),
      h('p.conn-hint', t('host.cantConnectHint')),
      h('div.spinner')));
  });
  socket.on('host:state', (v) => {
    // The presentation follows the quiz language (falls back to the app language).
    if (v.appName) settings.appName = v.appName;
    if (v.language && v.language !== getLang()) {
      setLang(v.language);
      renderedKey = ''; // force a full re-render in the new language
    }
    document.title = `${t('host.title')} · ${settings.appName}`;
    if (soundOn !== false && v.sounds === false && !view) { soundOn = false; sounds.setEnabled(false); }
    render(v);
  });

  // Browsers only allow audio after a user gesture.
  const unlock = () => {
    if (audioUnlocked) return;
    audioUnlocked = true;
    sounds.unlock();
    if (soundOn && view?.state === 'lobby') sounds.startMusic();
  };
  document.addEventListener('pointerdown', unlock);
  document.addEventListener('keydown', unlock);

  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, .modal')) return;
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
      if (e.target.closest('button') && e.key !== 'ArrowRight') return; // let focused buttons handle themselves
      e.preventDefault();
      if (view && ['lobby', 'intro', 'question', 'reveal', 'leaderboard', 'slide'].includes(view.state)) next();
    } else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 'm' || e.key === 'M') toggleSound();
  });
}

boot();
