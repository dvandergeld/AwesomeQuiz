import {
  h, mount, icon, t, errorText, applyTheme, preloadImage, setLang, loadPublicSettings, toast, brand, confetti, ordinal,
  formatNumber, countUp, countdown, ANSWER_STYLES, decorateBackground,
} from './lib.js';

const app = document.getElementById('app');
const STORE_KEY = 'aq_player';

const store = {
  get() { try { return JSON.parse(localStorage.getItem(STORE_KEY)); } catch { return null; } },
  set(v) { try { localStorage.setItem(STORE_KEY, JSON.stringify(v)); } catch { /* private mode */ } },
  clear() { try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ } },
};

let socket;
let settings;
let pin = null;
let quizTitle = '';
let lastView = null;
let stopTimer = null;
let lastScore = 0;
let renderedKey = '';

const vibrate = (p) => { try { navigator.vibrate?.(p); } catch { /* ignore */ } };
const emit = (event, payload) => new Promise((resolve) => {
  if (!socket.connected) return resolve({ error: 'offline' });
  socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { error: 'timeout' } : res));
});

// ---------------------------------------------------------------- shell
function shell(content, { footer = true, top = null } = {}) {
  if (stopTimer) { stopTimer(); stopTimer = null; }
  const v = lastView;
  return mount(app,
    top,
    h('div.play-body', content),
    footer && v?.me ? h('footer.play-footer',
      h('span.me', h('span.me-avatar', v.me.avatar), h('span.me-name', v.me.nickname)),
      h('span.me-score', formatNumber(v.me.score))) : null,
  );
}

function connectionBanner() {
  let el = document.getElementById('conn');
  if (!el) {
    el = h('div#conn.conn-banner', { role: 'status' }, h('span.spinner.spinner-sm'), h('span', t('play.reconnecting')));
    document.body.appendChild(el);
  }
  return el;
}

// ---------------------------------------------------------------- join flow
function renderPin(prefill = '', error = '') {
  renderedKey = 'pin';
  const input = h('input.input.input-xl#pin', {
    inputmode: 'numeric', autocomplete: 'off', pattern: '[0-9]*', maxlength: 6, placeholder: t('play.pinPlaceholder'),
    'aria-label': t('play.pinLabel'), value: prefill, autofocus: true,
    oninput: (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); err.textContent = ''; },
  });
  const err = h('p.form-error', { role: 'alert' }, error);
  const btn = h('button.btn.btn-lg.btn-block.btn-dark', { type: 'submit' }, t('play.enter'));
  const form = h('form.join-card.card.anim-pop', {
    onsubmit: async (e) => {
      e.preventDefault();
      const value = input.value.trim();
      if (!/^\d{6}$/.test(value)) { err.textContent = t('play.pinInvalid'); input.classList.add('shake'); setTimeout(() => input.classList.remove('shake'), 500); return; }
      btn.disabled = true;
      const r = await emit('player:checkPin', { pin: value });
      btn.disabled = false;
      if (r.error) { err.textContent = errorText(r.error); input.select(); return; }
      pin = value;
      quizTitle = r.quizTitle;
      applyTheme(r.theme);
      setLang(r.language);
      renderNickname();
    },
  }, input, err, btn);
  mount(app,
    h('div.join-screen',
      h('div.join-brand.anim-up', brand(settings.appName)),
      form,
      h('p.join-foot', t('play.footer'), ' ', h('a', { href: '/admin' }, t('play.hostLink')))));
  setTimeout(() => input.focus(), 50);
}

function renderNickname(error = '') {
  renderedKey = 'nick';
  const input = h('input.input.input-xl#nick', {
    autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', maxlength: 16, enterkeyhint: 'go',
    placeholder: t('play.nickPlaceholder'), 'aria-label': t('play.nickLabel'), autofocus: true,
    oninput: () => { err.textContent = ''; counter.textContent = `${input.value.length}/16`; },
  });
  const counter = h('span.counter', '0/16');
  const err = h('p.form-error', { role: 'alert' }, error);
  const btn = h('button.btn.btn-lg.btn-block.btn-dark', { type: 'submit' }, t('play.letsGo'));
  const form = h('form.join-card.card.anim-pop', {
    onsubmit: async (e) => {
      e.preventDefault();
      const nickname = input.value.trim();
      if (!nickname) { err.textContent = t('play.nickRequired'); return; }
      btn.disabled = true;
      const r = await emit('player:join', { pin, nickname });
      btn.disabled = false;
      if (r.error) {
        if (r.error === 'pin_not_found' || r.error === 'game_over') return renderPin('', errorText(r.error));
        err.textContent = errorText(r.error);
        input.select();
        return;
      }
      store.set({ pin, token: r.token });
      vibrate(30);
    },
  }, h('p.join-quiz', h('span.muted', t('play.joining')), h('strong', quizTitle)), h('div.input-wrap', input, counter), err, btn,
  h('button.link-btn', { type: 'button', onclick: () => { history.replaceState(null, '', '/'); renderPin(); } }, icon('arrowLeft'), t('play.otherPin')));
  mount(app, h('div.join-screen', h('div.join-brand.anim-up', brand(settings.appName)), form));
  setTimeout(() => input.focus(), 50);
}

// ---------------------------------------------------------------- game states
function render(v) {
  const prev = lastView;
  lastView = v;
  applyTheme(v.theme);
  if (v.language) setLang(v.language);
  const key = `${v.state}:${v.question?.index ?? v.slide?.pos ?? ''}:${v.myAnswer ?? ''}`;
  // Avoid re-rendering (and restarting animations) when nothing relevant changed.
  if (key === renderedKey && v.state !== 'lobby') return;
  renderedKey = key;
  if (v.state !== 'reveal') document.body.classList.remove('flash-good', 'flash-bad');
  switch (v.state) {
    case 'lobby': return renderLobby(v, prev);
    case 'intro': return renderIntro(v);
    case 'question': return v.myAnswer == null ? renderQuestion(v) : renderAnswered(v);
    case 'reveal': return renderReveal(v);
    case 'leaderboard': return renderStanding(v);
    case 'slide': return renderSlide(v);
    case 'podium': case 'ended': return renderPodium(v);
    default: return null;
  }
}

function renderLobby(v, prev) {
  if (prev?.state === 'lobby' && document.querySelector('.lobby-avatar')) {
    const av = document.querySelector('.lobby-avatar');
    if (av.textContent !== v.me.avatar) { av.textContent = v.me.avatar; av.classList.remove('wobble'); void av.offsetWidth; av.classList.add('wobble'); }
    return;
  }
  shell(h('div.screen.center',
    h('p.kicker.anim-up', quizTitle || v.quizTitle),
    h('button.lobby-avatar.anim-pop', {
      type: 'button', 'aria-label': t('play.changeAvatar'), title: t('play.changeAvatar'),
      onclick: () => { emit('player:avatar'); vibrate(15); },
    }, v.me.avatar),
    h('p.avatar-hint', t('play.tapAvatar')),
    h('h1.screen-title.anim-up', t('play.youreIn')),
    h('p.screen-sub.anim-up', t('play.seeName')),
    h('div.dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
    h('button.link-btn.light.leave', {
      type: 'button',
      onclick: async () => { await emit('player:leave'); store.clear(); renderPin(); },
    }, t('play.leave'))), { footer: false });
}

function questionHeader(v) {
  return h('header.q-top',
    h('span.q-count', t('play.questionOf', { n: v.question.index + 1, total: v.question.total })),
    v.question.points === 'double' ? h('span.pill.pill-gold', icon('sparkle'), t('points.double')) : null,
    v.question.points === 'none' ? h('span.pill', t('points.none')) : null);
}

function renderIntro(v) {
  preloadImage(v.question.image); // ready by the time the answers open
  const ring = h('div.intro-ring', h('span', '5'));
  shell(h('div.screen.center',
    questionHeader(v),
    h('h1.intro-text.anim-up', v.question.text),
    ring,
    h('p.screen-sub', t('play.getReady'))));
  stopTimer = countdown(v.remainingMs, (sec, frac) => {
    ring.firstChild.textContent = sec;
    ring.style.setProperty('--p', String(1 - frac));
  });
}

function renderQuestion(v) {
  const q = v.question;
  const [bar, num] = [h('div.timer-bar', h('i')), h('span.timer-num', '')];
  const longAnswers = q.answers.some((a) => a.text.length > 28);
  const grid = h(`div.answers${q.type === 'truefalse' ? '.answers-tf' : ''}${longAnswers ? '.answers-long' : ''}`,
    q.answers.map((a, i) => {
      if (a.empty) return null;
      const st = ANSWER_STYLES[i];
      const label = q.type === 'truefalse' ? t(i === 0 ? 'q.true' : 'q.false') : a.text;
      return h(`button.answer.ans-${st.key}`, {
        type: 'button',
        'aria-label': label,
        onclick: async (e) => {
          grid.classList.add('locked');
          e.currentTarget.classList.add('chosen');
          vibrate(25);
          const r = await emit('player:answer', { index: i });
          if (r.error && r.error !== 'already_answered') {
            grid.classList.remove('locked');
            e.currentTarget.classList.remove('chosen');
            toast(errorText(r.error), 'error');
          }
        },
      }, icon(st.icon, 'answer-icon'), h('span.answer-text', label));
    }));
  shell([
    h('div.q-head',
      questionHeader(v),
      h('div.q-timer', num),
      bar,
      q.image ? h('img.q-image', { src: q.image, alt: '' }) : null,
      h('h1.q-text', q.text)),
    grid,
  ]);
  const limit = q.timeLimit * 1000;
  const started = performance.now();
  stopTimer = countdown(v.remainingMs, (sec) => {
    const left = Math.max(0, v.remainingMs - (performance.now() - started));
    bar.firstChild.style.transform = `scaleX(${left / limit})`;
    num.textContent = sec;
    bar.classList.toggle('urgent', sec <= 5);
  });
}

function renderAnswered(v) {
  const st = ANSWER_STYLES[v.myAnswer];
  const msgs = t('play.lockedMsgs').split('|');
  shell(h('div.screen.center',
    h(`div.locked-tile.ans-${st.key}.anim-pop`, icon(st.icon)),
    h('h1.screen-title', t('play.lockedIn')),
    h('p.screen-sub', msgs[Math.floor(Math.random() * msgs.length)]),
    h('div.dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))));
}

function rankLine(v) {
  if (!v.rank) return null;
  return h('div.rank-line',
    h('p.rank-big', t('play.rankPlace', { rank: ordinal(v.rank) })),
    v.behind ? h('p.rank-behind', t(v.behind.gap === 0 ? 'play.tied' : v.behind.gap === 1 ? 'play.behindOne' : 'play.behind', { gap: formatNumber(v.behind.gap), name: v.behind.nickname }))
      : v.rank === 1 ? h('p.rank-behind', t('play.leading')) : null);
}

function renderReveal(v) {
  const r = v.result || { answered: false, correct: false, points: 0, bonus: 0 };
  const cls = r.correct ? 'good' : 'bad';
  document.body.classList.remove('flash-good', 'flash-bad');
  void document.body.offsetWidth;
  document.body.classList.add(`flash-${cls}`);
  vibrate(r.correct ? [30, 40, 30] : 120);
  const pts = h('span', '0');
  shell(h(`div.screen.center.result.result-${cls}`,
    h('div.result-icon.anim-pop', icon(r.correct ? 'check' : 'x')),
    h('h1.screen-title', r.correct ? t('play.correct') : r.answered ? t('play.incorrect') : t('play.timeUp')),
    r.correct && v.me.streak > 1 ? h('p.streak.anim-up', icon('flame'), t('play.streak', { n: v.me.streak })) : null,
    h('div.points-pill.anim-up', r.correct ? ['+', pts] : (r.answered ? t('play.noPointsWrong') : t('play.noPointsSlow'))),
    r.bonus ? h('p.bonus', t('play.streakBonus', { n: formatNumber(r.bonus) })) : null,
    rankLine(v)));
  if (r.correct) countUp(pts, r.points + r.bonus, 0, 800);
  const footerScore = app.querySelector('.me-score');
  if (footerScore) countUp(footerScore, v.me.score, lastScore, 900);
  lastScore = v.me.score;
}

function renderSlide(v) {
  const s = v.slide;
  shell(h('div.screen.center.slide-phone',
    s.image ? h('img.slide-phone-img.anim-pop', { src: s.image, alt: '' }) : null,
    s.title ? h('h1.screen-title.anim-up', s.title) : null,
    s.body ? h('p.slide-phone-body.anim-up', s.body) : null,
    h('p.screen-sub', t('play.lookAtScreen'))));
}

function renderStanding(v) {
  shell(h('div.screen.center',
    h('p.kicker', t('play.standings')),
    h('div.standing-rank.anim-pop', h('span.hash', '#'), String(v.rank)),
    rankLine(v),
    h('p.screen-sub', t('play.lookAtScreen'))));
}

function renderPodium(v) {
  const medal = ['🥇', '🥈', '🥉'][v.rank - 1];
  if (v.rank <= 3) confetti(100);
  store.clear();
  shell(h('div.screen.center',
    h('p.kicker', t('play.gameOver')),
    h('div.final-medal.anim-pop', medal || '🎉'),
    h('h1.screen-title', v.rank <= 3 ? t('play.podium', { rank: ordinal(v.rank) }) : t('play.finished', { rank: ordinal(v.rank), total: v.playerCount })),
    h('div.final-stats.anim-up',
      h('div', h('strong', formatNumber(v.me.score)), h('span', t('play.points'))),
      h('div', h('strong', `${v.correctCount}/${v.total}`), h('span', t('play.correctAnswers')))),
    h('button.btn.btn-white.btn-lg', { type: 'button', onclick: () => { location.href = '/'; } }, t('play.playAgain'))));
}

function renderRemoved(reason) {
  store.clear();
  if (stopTimer) stopTimer();
  renderedKey = 'removed';
  const msg = reason === 'kicked' ? t('play.kicked') : reason === 'replaced' ? t('play.replaced') : t('play.ended');
  mount(app, h('div.play-body', h('div.screen.center',
    h('div.big-emoji.anim-pop', reason === 'kicked' ? '👋' : '🏁'),
    h('h1.screen-title', msg),
    h('button.btn.btn-white.btn-lg', { type: 'button', onclick: () => { location.href = '/'; } }, t('play.backHome')))));
}

// ---------------------------------------------------------------- boot
async function boot() {
  decorateBackground();
  settings = await loadPublicSettings();
  document.title = settings.appName;
  mount(app, h('div.screen.center', h('div.spinner')));

  // eslint-disable-next-line no-undef
  // Default transports: HTTP long-polling first (works through any proxy), upgraded to
  // WebSocket automatically when the network allows it.
  socket = io();
  const banner = connectionBanner();
  banner.hidden = true;

  let first = true;
  socket.on('connect', async () => {
    banner.hidden = true;
    const saved = store.get();
    if (saved?.pin && saved?.token) {
      const r = await emit('player:rejoin', saved);
      if (r.ok) { pin = saved.pin; return; }
      store.clear();
      if (!first) { renderPin('', errorText(r.error)); return; }
    }
    if (first || renderedKey === 'pin' || renderedKey === '') {
      const qpin = new URLSearchParams(location.search).get('pin');
      if (qpin && /^\d{6}$/.test(qpin) && first) {
        const r = await emit('player:checkPin', { pin: qpin });
        if (r.ok) { pin = qpin; quizTitle = r.quizTitle; applyTheme(r.theme); setLang(r.language); renderNickname(); } else renderPin(qpin, errorText(r.error));
      } else if (renderedKey !== 'pin') renderPin();
    }
    first = false;
  });
  socket.on('disconnect', () => { if (lastView || store.get()) banner.hidden = false; });
  // Never connected yet: explain instead of showing an endless spinner. Socket.IO keeps retrying,
  // and the 'connect' handler above renders the normal screen as soon as it works.
  let failures = 0;
  socket.on('connect_error', () => {
    failures += 1;
    if (!first || failures < 2 || renderedKey === 'conn-error') return;
    renderedKey = 'conn-error';
    mount(app, h('div.play-body', h('div.screen.center',
      h('div.big-emoji.anim-pop', '🔌'),
      h('h1.screen-title', t('play.cantConnect')),
      h('p.screen-sub', t('play.cantConnectHint')),
      h('div.dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))));
  });
  socket.on('connect', () => { failures = 0; if (renderedKey === 'conn-error') renderedKey = ''; });
  socket.on('player:state', (v) => { if (v.state === 'lobby' && !lastView) vibrate(30); quizTitle = v.quizTitle; render(v); });
  socket.on('player:removed', ({ reason }) => {
    if (reason === 'ended' && ['podium', 'ended'].includes(lastView?.state)) { store.clear(); return; }
    lastView = null;
    renderRemoved(reason);
  });
}

boot();
