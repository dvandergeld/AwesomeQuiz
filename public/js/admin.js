import {
  h, mount, icon, t, errorText, api, ApiError, applyTheme, setLang, loadPublicSettings, toast, modal,
  confirmDialog, debounce, brand, tIn, setBranding, formatBytes, formatDate, relativeTime, formatNumber, ANSWER_STYLES, decorateBackground,
} from './lib.js';

const app = document.getElementById('app');
const LANG_NAMES = { nl: 'Nederlands', en: 'English' };

// ---------- images: crop / optimise in the browser before uploading ----------
const IMAGE_PRESETS = {
  question: { aspects: ['16:9', '4:3', '1:1', 'original'], aspect: '16:9', maxWidth: 1600, maxHeight: 1200 },
  cover: { aspects: ['16:9'], maxWidth: 1280, maxHeight: 720 },
  logo: { aspects: ['original', '1:1', '16:9'], aspect: 'original', maxWidth: 1024, maxHeight: 320, transparent: true },
  avatar: { aspects: ['1:1'], maxWidth: 512, maxHeight: 512 },
};
const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024; // originals are processed locally; uploads stay small

async function uploadBlob(blob, name) {
  const fd = new FormData();
  fd.append('image', blob, name);
  return (await api('POST', '/uploads', fd)).url;
}

/**
 * Open the image editor for a picked file (or an already uploaded image URL), then upload the result.
 * Returns the new image URL, or null when cancelled.
 */
async function editAndUpload(source, preset, { onBusy } = {}) {
  const keepGif = preset === 'question' || preset === 'cover';
  if (source instanceof Blob) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(source.type)) { toast(errorText('unsupported_image'), 'error'); return null; }
    if (source.type === 'image/gif' && keepGif) {
      // Re-encoding would lose the animation, so GIFs are uploaded as they are.
      if (source.size > 5 * 1024 * 1024) { toast(errorText('file_too_large'), 'error'); return null; }
      onBusy?.(true);
      try { toast(t('img.gifAsIs'), 'info'); return await uploadBlob(source, 'image.gif'); } finally { onBusy?.(false); }
    }
    if (source.size > MAX_ORIGINAL_BYTES) { toast(t('img.tooLarge'), 'error'); return null; }
  }
  const { editImage } = await import('./imageEditor.js');
  let result;
  try {
    result = await editImage(source, { ...IMAGE_PRESETS[preset], title: t(source instanceof Blob ? 'img.title' : 'img.titleEdit') });
  } catch {
    toast(errorText('unsupported_image'), 'error');
    return null;
  }
  if (!result) return null;
  onBusy?.(true);
  try {
    const ext = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[result.blob.type] || 'img';
    const url = await uploadBlob(result.blob, `image.${ext}`);
    if (result.originalBytes && result.originalBytes > result.bytes * 1.1) {
      toast(t('img.optimized', { from: formatBytes(result.originalBytes), to: formatBytes(result.bytes) }), 'success');
    }
    return url;
  } finally {
    onBusy?.(false);
  }
}

/** Round profile picture, or the first letter of the name when there is no photo. */
function userAvatar(user, cls = '') {
  const name = user.displayName || user.username || '?';
  return h(`span.user-avatar${cls ? `.${cls}` : ''}`, { 'aria-hidden': 'true' },
    user.avatar ? h('img', { src: user.avatar, alt: '' }) : name.slice(0, 1).toUpperCase());
}

function refreshSidebarUser() {
  const old = document.querySelector('.me-card .user-avatar');
  if (old) old.replaceWith(userAvatar(state.user, 'me-avatar'));
  const name = document.querySelector('.me-text strong');
  if (name) name.textContent = state.user.displayName || state.user.username;
}

const state = { user: null, settings: null, publicSettings: null, meta: null };
let cleanup = null; // called when leaving a route

// ================================================================ router
const routes = [
  [/^\/login$/, renderLogin, { public: true }],
  [/^\/?$/, renderQuizzes],
  [/^\/quiz\/(\d+)$/, renderEditor, { bare: true }],
  [/^\/history$/, renderHistory],
  [/^\/settings$/, renderSettings],
  [/^\/users$/, renderUsers, { admin: true }],
  [/^\/status$/, renderStatus, { admin: true }],
];

async function renderStatus() {
  const { renderStatusPage } = await import('./statusPage.js');
  await renderStatusPage({ layout, pageHead, handleError, onLeave: (fn) => { cleanup = fn; } });
}

function currentPath() {
  const raw = location.hash.replace(/^#/, '') || '/';
  return raw.split('?')[0];
}
function query() { return new URLSearchParams(location.hash.split('?')[1] || ''); }
export function go(path) { location.hash = `#${path}`; }

async function route() {
  if (cleanup) { const c = cleanup; cleanup = null; if ((await c()) === false) return; }
  const path = currentPath();
  for (const [re, fn, opts = {}] of routes) {
    const m = path.match(re);
    if (!m) continue;
    if (!opts.public && !state.user) return go(`/login?next=${encodeURIComponent(path)}`);
    if (opts.admin && state.user.role !== 'admin') return go('/');
    document.body.classList.toggle('is-bare', !!opts.bare || !!opts.public);
    try {
      await fn(...m.slice(1));
    } catch (e) {
      handleError(e);
    }
    window.scrollTo(0, 0);
    return;
  }
  go('/');
}

function handleError(e) {
  if (e instanceof ApiError && e.status === 401) {
    state.user = null;
    go(`/login?next=${encodeURIComponent(currentPath())}`);
    return;
  }
  console.error(e);
  toast(e instanceof ApiError ? errorText(e.code) : t('err.generic'), 'error');
}

// ================================================================ layout
function layout(active, ...content) {
  const nav = [
    ['/', 'grid', t('nav.quizzes')],
    ['/history', 'history', t('nav.history')],
    ['/settings', 'settings', t('nav.settings')],
    state.user.role === 'admin' ? ['/users', 'users', t('nav.users')] : null,
    state.user.role === 'admin' ? ['/status', 'activity', t('nav.status')] : null,
  ].filter(Boolean);
  mount(app,
    h('div.shell',
      h('aside.sidebar',
        h('a.sidebar-brand', { href: '#/' }, brand(state.publicSettings.appName)),
        h('nav.nav', { 'aria-label': t('nav.main') }, nav.map(([href, ic, label]) => h('a.nav-item', {
          href: `#${href}`, class: active === href ? 'active' : '', 'aria-current': active === href ? 'page' : null,
        }, icon(ic), h('span', label)))),
        h('div.sidebar-foot',
          h('div.me-card',
            userAvatar(state.user, 'me-avatar'),
            h('div.me-text', h('strong', state.user.displayName || state.user.username), h('span', state.user.role === 'admin' ? t('role.admin') : t('role.host')))),
          h('button.icon-btn', { title: t('nav.logout'), 'aria-label': t('nav.logout'), onclick: logout }, icon('logout')))),
      h('main.main', content)));
}

async function logout() {
  try { await api('POST', '/auth/logout'); } catch { /* ignore */ }
  state.user = null;
  go('/login');
}

function pageHead(title, sub, ...actions) {
  return h('header.page-head', h('div', h('h1', title), sub ? h('p.muted', sub) : null), h('div.page-actions', actions));
}

// ================================================================ login
async function renderLogin() {
  const next = query().get('next') || '/';
  if (state.user) {
    if (next.startsWith('/host/')) { location.href = next; return; }
    return go(next);
  }
  const user = h('input.input#username', { autocomplete: 'username', required: true, autofocus: true, maxlength: 64 });
  const pass = h('input.input#password', { type: 'password', autocomplete: 'current-password', required: true, maxlength: 200 });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.btn-primary.btn-lg.btn-block', { type: 'submit' }, t('login.submit'));
  const toggle = h('button.pw-toggle', { type: 'button', 'aria-label': t('login.showPassword'), onclick: () => { pass.type = pass.type === 'password' ? 'text' : 'password'; } }, '👁');
  mount(app, h('div.login-page.stage',
    h('form.login-card.card.anim-pop', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.textContent = '';
        btn.disabled = true;
        try {
          const r = await api('POST', '/auth/login', { username: user.value, password: pass.value });
          state.user = r.user;
          await loadAppData();
          if (next.startsWith('/host/')) { location.href = next; return; }
          go(next);
        } catch (ex) {
          err.textContent = ex instanceof ApiError ? errorText(ex.code) : t('err.generic');
          pass.select();
          e.target.classList.remove('shake'); void e.target.offsetWidth; e.target.classList.add('shake');
        } finally {
          btn.disabled = false;
        }
      },
    },
    h('div.login-brand', brand(state.publicSettings.appName)),
    h('h1', t('login.title')),
    h('p.muted', t('login.subtitle')),
    h('div.field', h('label', { for: 'username' }, t('login.username')), user),
    h('div.field', h('label', { for: 'password' }, t('login.password')), h('div.pw-wrap', pass, toggle)),
    err, btn),
    h('a.login-back', { href: '/' }, icon('arrowLeft'), t('login.toPlayer'))));
  decorateBackground();
}

// ================================================================ quizzes overview
async function renderQuizzes() {
  const [{ quizzes }, { games }] = await Promise.all([api('GET', '/quizzes'), api('GET', '/games/active')]);
  const search = h('input.input.search', { type: 'search', placeholder: t('quizzes.search'), 'aria-label': t('quizzes.search') });
  const grid = h('div.quiz-grid');

  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const list = quizzes.filter((x) => !q || x.title.toLowerCase().includes(q));
    if (!quizzes.length) {
      mount(grid, h('div.empty-state',
        h('div.empty-art', ANSWER_STYLES.map((s) => h(`span.ans-${s.key}`, icon(s.icon)))),
        h('h2', t('quizzes.emptyTitle')), h('p.muted', t('quizzes.emptyText')),
        h('button.btn.btn-primary.btn-lg', { onclick: newQuiz }, icon('plus'), t('quizzes.new'))));
      return;
    }
    if (!list.length) { mount(grid, h('p.muted.no-results', t('quizzes.noResults'))); return; }
    mount(grid,
      h('button.quiz-card.new-card', { onclick: newQuiz }, h('span.new-plus', icon('plus')), h('strong', t('quizzes.new'))),
      list.map(quizCard));
  };
  search.addEventListener('input', draw);

  function quizCard(q) {
    const hue = (q.id * 67) % 360;
    const cover = q.coverImage
      ? h('img.quiz-cover-img', { src: q.coverImage, alt: '', loading: 'lazy' })
      : h('div.quiz-cover-ph', { style: { background: `linear-gradient(135deg, hsl(${hue} 75% 55%), hsl(${(hue + 50) % 360} 80% 60%))` } },
        h('span', q.title.slice(0, 1).toUpperCase() || '?'));
    return h('article.quiz-card',
      h('a.quiz-cover', { href: `#/quiz/${q.id}`, 'aria-label': `${t('common.edit')}: ${q.title}` }, cover, h('span.quiz-qcount', t('quizzes.questions', { n: q.questionCount })),
        h('span.quiz-lang', { title: t('editor.language') }, (q.language || state.settings.language).toUpperCase())),
      h('div.quiz-info',
        h('h3', h('a', { href: `#/quiz/${q.id}` }, q.title)),
        h('p.muted.small', t('quizzes.updated', { when: relativeTime(q.updatedAt) }), q.playCount ? ` · ${t('quizzes.played', { n: q.playCount })}` : '', !q.mine ? ` · ${q.ownerName}` : '')),
      h('div.quiz-actions',
        h('button.btn.btn-success.btn-sm', { onclick: () => startGame(q.id) }, icon('play'), t('quizzes.play')),
        h('a.btn.btn-ghost.btn-sm', { href: `#/quiz/${q.id}` }, icon('edit'), t('common.edit')),
        h('button.icon-btn', {
          title: t('common.duplicate'), 'aria-label': t('common.duplicate'),
          onclick: async () => {
            try { await api('POST', `/quizzes/${q.id}/duplicate`); toast(t('quizzes.duplicated'), 'success'); route(); } catch (e) { handleError(e); }
          },
        }, icon('copy')),
        h('button.icon-btn.danger', {
          title: t('common.delete'), 'aria-label': t('common.delete'),
          onclick: async () => {
            const ok = await confirmDialog({ title: t('quizzes.deleteTitle'), message: t('quizzes.deleteConfirm', { title: q.title }), confirmLabel: t('common.delete'), danger: true });
            if (!ok) return;
            try { await api('DELETE', `/quizzes/${q.id}`); toast(t('quizzes.deleted'), 'success'); route(); } catch (e) { handleError(e); }
          },
        }, icon('trash'))));
  }

  layout('/',
    pageHead(t('quizzes.title'), t('quizzes.subtitle', { name: state.user.displayName || state.user.username }),
      quizzes.length ? search : null,
      h('button.btn.btn-primary', { onclick: newQuiz }, icon('plus'), t('quizzes.new'))),
    games.length ? h('div.active-games', games.map((g) => h('div.active-game',
      h('span.live-dot'), h('div', h('strong', g.quizTitle), h('span.muted', ` · PIN ${g.pin} · ${t('host.playersN', { n: g.players })}`)),
      h('a.btn.btn-primary.btn-sm', { href: `/host/${g.id}` }, t('quizzes.resume'))))) : null,
    grid);
  draw();
}

async function newQuiz() {
  try {
    const { quiz } = await api('POST', '/quizzes', { title: t('editor.untitled') });
    go(`/quiz/${quiz.id}`);
  } catch (e) { handleError(e); }
}

async function startGame(quizId) {
  try {
    const r = await api('POST', '/games', { quizId });
    location.href = `/host/${r.gameId}`;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'quiz_incomplete') return showIssues(quizId, e.body.issues);
    handleError(e);
  }
}

function issueText(i) {
  return t(`issue.${i.code}`, { n: i.n ?? i.question });
}

function showIssues(quizId, issues, onPick) {
  modal({
    title: t('issues.title'),
    body: h('div', h('p.muted', t('issues.text')), h('ul.issue-list', issues.map((i) => h('li',
      h('button.issue-link', {
        type: 'button',
        onclick: () => {
          document.querySelector('.overlay')?.click();
          if (onPick) onPick(i); else go(`/quiz/${quizId}?q=${i.question || 1}`);
        },
      }, icon('warning'), issueText(i)))))),
    actions: [{ label: t('common.ok'), variant: 'btn-primary' }],
  });
}

// ================================================================ quiz editor
const uid = () => Math.random().toString(36).slice(2, 10);
const blankQuestion = (type = 'choice') => ({
  _id: uid(), type, text: '', body: '', image: null, timeLimit: state.settings.defaultTimeLimit || 20,
  points: type === 'slide' ? 'none' : 'standard',
  answers: type === 'slide' ? []
    : type === 'truefalse' ? [{ text: '', correct: true }, { text: '', correct: false }] : [0, 1, 2, 3].map(() => ({ text: '', correct: false })),
});

async function renderEditor(id) {
  const { quiz: loaded, issues: initialIssues } = await api('GET', `/quizzes/${id}`);
  const quiz = { ...loaded, questions: loaded.questions.map((q) => ({ ...q, _id: uid() })) };
  if (!quiz.questions.length) quiz.questions.push(blankQuestion());
  let issues = initialIssues;
  let current = Math.min(Math.max(Number(query().get('q') || 1) - 1, 0), quiz.questions.length - 1);
  let saving = false;
  let dirty = false;
  let saveQueued = false;

  const status = h('span.save-status', { role: 'status' });
  const setStatus = (s) => {
    status.dataset.state = s;
    mount(status, s === 'saving' ? [h('span.spinner.spinner-dark.spinner-xs'), t('editor.saving')]
      : s === 'error' ? [icon('warning'), t('editor.saveFailed')]
        : s === 'dirty' ? t('editor.unsaved') : [icon('check'), t('editor.saved')]);
  };
  setStatus('saved');

  const payload = () => ({
    title: quiz.title, description: quiz.description, theme: quiz.theme, language: quiz.language, showHost: quiz.showHost, coverImage: quiz.coverImage,
    questions: quiz.questions.map(({ type, text, body, image, timeLimit, points, answers }) => ({ type, text, body, image, timeLimit, points, answers })),
  });

  async function save() {
    if (saving) { saveQueued = true; return; }
    saving = true;
    dirty = false;
    setStatus('saving');
    try {
      const r = await api('PUT', `/quizzes/${quiz.id}`, payload());
      issues = r.issues;
      setStatus(dirty ? 'dirty' : 'saved');
      drawList();
      drawIssuesBadge();
    } catch (e) {
      dirty = true;
      setStatus('error');
      handleError(e);
    } finally {
      saving = false;
      if (saveQueued) { saveQueued = false; save(); }
    }
  }
  const scheduleSave = debounce(save, 700);
  const changed = () => { dirty = true; setStatus('dirty'); scheduleSave(); };

  const beforeUnload = (e) => { if (dirty || saving) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  cleanup = async () => {
    window.removeEventListener('beforeunload', beforeUnload);
    document.removeEventListener('paste', onPaste);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('click', closeMenu);
    if (dirty) await scheduleSave.flush();
    applyTheme(state.publicSettings.theme);
  };

  // ---- top bar ----
  const titleInput = h('input.title-input', {
    value: quiz.title, maxlength: state.meta.limits.title, 'aria-label': t('editor.quizTitle'), placeholder: t('editor.untitled'),
    oninput: (e) => { quiz.title = e.target.value; changed(); },
  });
  const issuesBadge = h('button.issues-badge', { type: 'button', onclick: () => showIssues(quiz.id, issues, (i) => select((i.question || 1) - 1)) });
  const drawIssuesBadge = () => {
    issuesBadge.hidden = !issues.length;
    mount(issuesBadge, icon('warning'), t('editor.issuesN', { n: issues.length }));
  };

  const topbar = h('header.editor-top',
    h('a.icon-btn', { href: '#/', title: t('common.back'), 'aria-label': t('common.back') }, icon('arrowLeft')),
    h('span.editor-brand', brand('')),
    titleInput,
    status,
    h('div.editor-top-actions',
      issuesBadge,
      h('button.btn.btn-ghost', { onclick: openQuizSettings }, icon('settings'), h('span.hide-sm', t('editor.quizSettings'))),
      h('button.btn.btn-success', {
        onclick: async () => {
          if (dirty || saving) await scheduleSave.flush();
          startGame(quiz.id);
        },
      }, icon('play'), t('quizzes.play'))));

  // ---- question list ----
  const list = h('ol.q-list', { 'aria-label': t('editor.questions') });
  let dragFrom = null;
  function drawList() {
    const problems = new Set(issues.filter((i) => i.question).map((i) => i.question - 1));
    let number = 0; // question numbers as players see them; slides are not counted
    mount(list, quiz.questions.map((q, i) => h('li.q-item', {
      class: [i === current ? 'active' : '', problems.has(i) ? 'has-issue' : ''].join(' '),
      draggable: 'true',
      dataset: { index: String(i) },
      ondragstart: (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('dragging'); },
      ondragend: (e) => { e.currentTarget.classList.remove('dragging'); },
      ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('drop-target'); },
      ondragleave: (e) => e.currentTarget.classList.remove('drop-target'),
      ondrop: (e) => {
        e.preventDefault();
        e.currentTarget.classList.remove('drop-target');
        if (dragFrom == null || dragFrom === i) return;
        const [moved] = quiz.questions.splice(dragFrom, 1);
        quiz.questions.splice(i, 0, moved);
        current = i;
        dragFrom = null;
        changed();
        drawAll();
      },
    },
    q.type === 'slide'
      ? h('button.q-thumb.is-slide', { type: 'button', onclick: () => select(i), 'aria-label': `${t('type.slide')}: ${q.text}` },
        h('span.q-num.slide', icon('flag')),
        h('span.q-thumb-body',
          h('span.q-thumb-type', t('type.slide')),
          h('span.q-thumb-text', q.text || t('editor.emptySlide'))),
        problems.has(i) ? h('span.q-warn', { title: t('editor.hasIssues') }, icon('warning')) : null)
      : h('button.q-thumb', { type: 'button', onclick: () => select(i), 'aria-label': t('editor.questionN', { n: ++number }) },
      h('span.q-num', String(number)),
      h('span.q-thumb-body',
        h('span.q-thumb-type', q.type === 'truefalse' ? t('type.truefalse') : t('type.choice'), ' · ', `${q.timeLimit}s`),
        h('span.q-thumb-text', q.text || t('editor.emptyQuestion')),
        h('span.q-thumb-answers', q.answers.map((a, ai) => h(`i.ans-${ANSWER_STYLES[ai].key}`, { class: a.correct ? 'c' : '' })))),
      problems.has(i) ? h('span.q-warn', { title: t('editor.hasIssues') }, icon('warning')) : null),
    h('span.q-drag', { 'aria-hidden': 'true' }, icon('drag')))));
  }

  const addMenu = h('div.add-menu', { hidden: true },
    h('button', { type: 'button', onclick: () => addQuestion('choice') }, h('span.add-ic.choice', ANSWER_STYLES.map((s) => h(`i.ans-${s.key}`))), h('span', h('strong', t('type.choice')), h('small', t('type.choiceDesc')))),
    h('button', { type: 'button', onclick: () => addQuestion('truefalse') }, h('span.add-ic.tf', h('i.ans-a'), h('i.ans-b')), h('span', h('strong', t('type.truefalse')), h('small', t('type.truefalseDesc')))),
    h('button', { type: 'button', onclick: () => addQuestion('slide') }, h('span.add-ic.slide', icon('flag')), h('span', h('strong', t('type.slide')), h('small', t('type.slideDesc')))));
  const addBtn = h('button.btn.btn-primary.btn-block', {
    type: 'button',
    onclick: (e) => { e.stopPropagation(); addMenu.hidden = !addMenu.hidden; },
  }, icon('plus'), t('editor.addQuestion'));
  const closeMenu = () => { addMenu.hidden = true; };
  document.addEventListener('click', closeMenu);

  function addQuestion(type) {
    addMenu.hidden = true;
    quiz.questions.splice(current + 1, 0, blankQuestion(type));
    current += 1;
    changed();
    drawAll();
    setTimeout(() => canvas.querySelector('.q-input')?.focus(), 30);
    list.children[current]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---- canvas & props ----
  const canvas = h('section.canvas');
  const props = h('aside.props');

  function select(i) {
    current = Math.max(0, Math.min(i, quiz.questions.length - 1));
    drawAll();
  }

  function drawAll() {
    drawList();
    drawCanvas();
    drawProps();
    drawIssuesBadge();
  }

  function drawCanvas() {
    const q = quiz.questions[current];
    const text = h('textarea.q-input', {
      rows: 1, maxlength: state.meta.limits.question,
      placeholder: t(q.type === 'slide' ? 'editor.slideTitlePlaceholder' : 'editor.questionPlaceholder'),
      'aria-label': t(q.type === 'slide' ? 'editor.slideTitle' : 'editor.questionText'),
      oninput: (e) => { q.text = e.target.value; autoGrow(e.target); changed(); updateThumbText(); },
    });
    text.value = q.text;
    requestAnimationFrame(() => autoGrow(text));

    const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); } });
    const media = h('div.media-drop', {
      class: q.image ? 'has-image' : '',
      tabindex: '0', role: 'button', 'aria-label': t('editor.addImage'),
      onclick: (e) => { if (!e.target.closest('.media-tools')) fileInput.click(); },
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } },
      ondragover: (e) => { e.preventDefault(); media.classList.add('over'); },
      ondragleave: () => media.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); media.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) upload(f); },
    },
    q.image
      ? [h('img', { src: q.image, alt: '', decoding: 'async' }), h('div.media-tools',
        h('button.btn.btn-white.btn-sm', { type: 'button', onclick: () => upload(q.image) }, icon('crop'), t('img.crop')),
        h('button.media-remove.btn.btn-white.btn-sm', { type: 'button', onclick: () => { q.image = null; changed(); drawCanvas(); drawList(); } }, icon('trash'), t('editor.removeImage')))]
      : h('div.media-empty', h('span.media-ic', icon('image')), h('strong', t('editor.addImage')), h('span', t('editor.imageHint'))),
    fileInput);

    /** `source` is a picked File, or the URL of the current image to re-crop it. */
    async function upload(source) {
      try {
        const url = await editAndUpload(source, 'question', { onBusy: (b) => media.classList.toggle('uploading', b) });
        if (!url) return;
        q.image = url;
        changed();
        drawCanvas();
        drawList();
      } catch (e) { handleError(e); }
    }
    canvas._upload = upload;

    if (q.type === 'slide') {
      const body = h('textarea.slide-body', {
        rows: 3, maxlength: state.meta.limits.body, placeholder: t('editor.slideBodyPlaceholder'), 'aria-label': t('editor.slideBody'),
        oninput: (e) => { q.body = e.target.value; autoGrow(e.target); changed(); },
      });
      body.value = q.body || '';
      requestAnimationFrame(() => autoGrow(body));
      applyTheme(quiz.theme || state.settings.theme);
      mount(canvas,
        h('div.canvas-inner.slide-canvas',
          h('span.slide-badge', icon('flag'), t('type.slide')),
          h('div.q-input-wrap', text, h('span.char-hint', `${q.text.length}/${state.meta.limits.question}`)),
          body,
          media,
          h('p.canvas-hint', icon('sparkle'), t('editor.slideHint'))));
      text.addEventListener('input', () => { canvas.querySelector('.char-hint').textContent = `${q.text.length}/${state.meta.limits.question}`; });
      return;
    }

    const answers = h(`div.edit-answers${q.type === 'truefalse' ? '.tf' : ''}`, q.answers.map((a, i) => {
      const st = ANSWER_STYLES[i];
      const toggle = h('button.correct-toggle', {
        type: 'button', 'aria-pressed': a.correct ? 'true' : 'false',
        title: a.correct ? t('editor.markedCorrect') : t('editor.markCorrect'),
        'aria-label': a.correct ? t('editor.markedCorrect') : t('editor.markCorrect'),
        onclick: () => {
          if (q.type === 'truefalse') q.answers.forEach((x, xi) => { x.correct = xi === i; });
          else a.correct = !a.correct;
          changed();
          drawCanvas();
          drawList();
        },
      }, icon('check'));
      const content = q.type === 'truefalse'
        ? h('span.tf-label', tIn(quiz.language || state.settings.language, i === 0 ? 'q.true' : 'q.false'))
        : h('input.answer-input', {
          value: a.text, maxlength: state.meta.limits.answer, placeholder: t(i < 2 ? 'editor.answerN' : 'editor.answerOptional', { n: i + 1 }),
          'aria-label': t('editor.answerN', { n: i + 1 }),
          oninput: (e) => { a.text = e.target.value; tile.classList.toggle('filled', !!a.text.trim()); changed(); },
        });
      const tile = h(`div.edit-answer.ans-${st.key}`, { class: [a.correct ? 'correct' : '', a.text.trim() || q.type === 'truefalse' ? 'filled' : ''].join(' ') },
        h('span.edit-answer-ic', icon(st.icon)), content, toggle);
      return tile;
    }));

    applyTheme(quiz.theme || state.settings.theme);
    mount(canvas,
      h('div.canvas-inner',
        h('div.q-input-wrap', text, h('span.char-hint', `${q.text.length}/${state.meta.limits.question}`)),
        media,
        answers,
        q.type === 'choice' && !q.answers.some((a) => a.correct) ? h('p.canvas-hint', icon('sparkle'), t('editor.correctHint')) : null));
    text.addEventListener('input', () => { canvas.querySelector('.char-hint').textContent = `${q.text.length}/${state.meta.limits.question}`; });
  }

  function updateThumbText() {
    const el = list.children[current]?.querySelector('.q-thumb-text');
    const q = quiz.questions[current];
    if (el) el.textContent = q.text || t(q.type === 'slide' ? 'editor.emptySlide' : 'editor.emptyQuestion');
  }

  function drawProps() {
    const q = quiz.questions[current];
    const isSlide = q.type === 'slide';
    const seg = (options, value, onPick) => h('div.segmented', options.map(([v, label]) => h('button', {
      type: 'button', 'aria-pressed': String(v === value), onclick: () => onPick(v),
    }, label)));
    const typeSeg = (options, value, onPick) => h('div.type-list', options.map(([v, label, ic]) => h('button', {
      type: 'button', 'aria-pressed': String(v === value), onclick: () => onPick(v),
    }, icon(ic), label)));
    mount(props,
      h('div.prop',
        h('span.label', t('editor.type')),
        typeSeg([['choice', t('type.choice'), 'grid'], ['truefalse', t('type.truefalse'), 'check'], ['slide', t('type.slideShort'), 'flag']], q.type, (v) => {
          if (v === q.type) return;
          const fresh = blankQuestion(v);
          const wasSlide = q.type === 'slide';
          q.type = v;
          q.answers = v !== 'choice' ? fresh.answers : q.answers.length === 4 ? q.answers : fresh.answers;
          if (v === 'slide' || wasSlide) q.points = fresh.points;
          changed();
          drawAll();
        })),
      isSlide ? h('div.prop', h('p.hint', t('editor.slideHint'))) : null,
      isSlide ? null : h('div.prop',
        h('span.label', icon('clock'), t('editor.timeLimit')),
        h('div.time-grid', state.meta.timeLimits.map((s) => h('button', {
          type: 'button', 'aria-pressed': String(s === q.timeLimit),
          onclick: () => { q.timeLimit = s; changed(); drawProps(); drawList(); },
        }, s >= 60 ? `${s / 60}m` : `${s}s`)))),
      isSlide ? null : h('div.prop',
        h('span.label', icon('trophy'), t('editor.points')),
        seg([['standard', t('points.standard')], ['double', t('points.double')], ['none', t('points.none')]], q.points, (v) => { q.points = v; changed(); drawProps(); }),
        h('p.hint', t(`points.${q.points}Hint`))),
      h('div.prop.prop-actions',
        h('button.btn.btn-ghost.btn-block', {
          type: 'button',
          onclick: () => {
            const copy = JSON.parse(JSON.stringify(q));
            copy._id = uid();
            quiz.questions.splice(current + 1, 0, copy);
            current += 1;
            changed();
            drawAll();
          },
        }, icon('copy'), t(isSlide ? 'editor.duplicateSlide' : 'editor.duplicateQuestion')),
        h('button.btn.btn-ghost.btn-block.danger-text', {
          type: 'button',
          disabled: quiz.questions.length <= 1,
          onclick: async () => {
            if (q.text || q.body || q.image || q.answers.some((a) => a.text)) {
              const ok = await confirmDialog({
                title: t(isSlide ? 'editor.deleteSlide' : 'editor.deleteQuestion'),
                message: isSlide ? t('editor.deleteSlideConfirm') : t('editor.deleteQuestionConfirm', { n: current + 1 }),
                confirmLabel: t('common.delete'), danger: true,
              });
              if (!ok) return;
            }
            quiz.questions.splice(current, 1);
            current = Math.min(current, quiz.questions.length - 1);
            changed();
            drawAll();
          },
        }, icon('trash'), t(isSlide ? 'editor.deleteSlide' : 'editor.deleteQuestion'))),
      h('div.prop.kbd-help', h('p.hint', t('editor.kbdHelp'))));
  }

  function openQuizSettings() {
    const desc = h('textarea.textarea', { maxlength: state.meta.limits.description, placeholder: t('editor.descriptionPlaceholder') });
    desc.value = quiz.description || '';
    let theme = quiz.theme;
    const themes = h('div.theme-picker', [['', t('editor.themeDefault')], ...state.meta.themes.map((x) => [x, t(`theme.${x}`)])].map(([val, label]) => h('button.theme-opt', {
      type: 'button', 'aria-pressed': String((theme || '') === val), dataset: { themeSwatch: val || state.settings.theme },
      onclick: (e) => { theme = val || null; themes.querySelectorAll('.theme-opt').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); },
    }, h('span.swatch'), h('span', label))));
    let language = quiz.language;
    let showHost = !!quiz.showHost;
    const hostPreview = h('div.host-preview', { hidden: !showHost },
      userAvatar(state.user, 'md'),
      h('div', h('span.muted.small', t('host.yourQuizmaster')), h('strong', state.user.displayName || state.user.username)),
      !state.user.avatar ? h('p.hint', t('editor.showHostNoPhoto'), ' ', h('a', { href: '#/settings', onclick: () => document.querySelector('.overlay')?.click() }, t('nav.settings'))) : null);
    const showHostSwitch = h('label.switch', h('input', {
      type: 'checkbox', checked: showHost,
      onchange: (e) => { showHost = e.target.checked; hostPreview.hidden = !showHost; },
    }), h('span', t('editor.showHost')));
    const defaultLang = LANG_NAMES[state.settings.language];
    const langSeg = h('div.segmented', [['', t('editor.languageDefault', { lang: defaultLang })], ['nl', LANG_NAMES.nl], ['en', LANG_NAMES.en]].map(([val, label]) => h('button', {
      type: 'button', 'aria-pressed': String((language || '') === val),
      onclick: (e) => { language = val || null; langSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); },
    }, label)));
    let cover = quiz.coverImage;
    const coverPrev = h('div.cover-preview');
    const pickCover = async (source) => {
      try {
        const url = await editAndUpload(source, 'cover', { onBusy: (b) => coverPrev.classList.toggle('busy', b) });
        if (url) { cover = url; drawCover(); }
      } catch (ex) { handleError(ex); }
    };
    const coverActions = h('div.cover-actions');
    const drawCover = () => {
      mount(coverPrev, cover ? [h('img', { src: cover, alt: '' }), h('button.btn.btn-white.btn-sm', { type: 'button', title: t('editor.removeImage'), 'aria-label': t('editor.removeImage'), onclick: () => { cover = null; drawCover(); } }, icon('trash'))] : h('span.muted', t('editor.noCover')));
      mount(coverActions,
        h('button.btn.btn-ghost', { type: 'button', onclick: () => coverInput.click() }, icon('image'), t('editor.chooseImage')),
        cover ? h('button.btn.btn-ghost', { type: 'button', onclick: () => pickCover(cover) }, icon('crop'), t('img.crop')) : null);
    };
    const coverInput = h('input', {
      type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true,
      onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pickCover(f); },
    });
    drawCover();
    modal({
      title: t('editor.quizSettings'),
      wide: true,
      body: h('div',
        h('div.field', h('label', t('editor.description')), desc),
        h('div.field', h('span.label', icon('globe'), t('editor.language')), langSeg, h('span.hint', t('editor.languageHint'))),
        h('div.field', h('span.label', icon('users'), t('editor.welcomeScreen')), showHostSwitch, h('span.hint', t('editor.showHostHint')), hostPreview),
        h('div.field', h('span.label', t('editor.cover')), h('div.cover-row', coverPrev, coverActions, coverInput)),
        h('div.field', h('span.label', t('editor.theme')), themes)),
      actions: [
        { label: t('common.cancel') },
        {
          label: t('common.save'), variant: 'btn-primary',
          onClick: () => { quiz.description = desc.value; quiz.theme = theme; quiz.language = language; quiz.showHost = showHost; quiz.coverImage = cover; changed(); drawCanvas(); },
        },
      ],
    });
  }

  // paste image from clipboard into the current question
  const onPaste = (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file && canvas._upload) { e.preventDefault(); canvas._upload(file); }
  };
  document.addEventListener('paste', onPaste);
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); scheduleSave.flush(); return; }
    if (e.target.closest('input, textarea, [contenteditable]')) return;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); select(current + 1); }
    if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); select(current - 1); }
  };
  document.addEventListener('keydown', onKey);

  mount(app, h('div.editor',
    topbar,
    h('div.editor-body',
      h('aside.q-sidebar', list, h('div.add-wrap', addMenu, addBtn)),
      canvas,
      props)));
  drawAll();
}

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

// ================================================================ history
async function renderHistory() {
  const { games } = await api('GET', '/games/history');
  layout('/history',
    pageHead(t('history.title'), t('history.subtitle')),
    games.length ? h('div.history-list', games.map((g) => {
      const details = h('div.history-details', { hidden: true },
        g.results.length ? h('table.table',
          h('thead', h('tr', h('th', '#'), h('th', t('history.player')), h('th.num', t('history.correct')), h('th.num', t('history.score')))),
          h('tbody', g.results.map((r) => h('tr', h('td', String(r.rank)), h('td', `${r.avatar} ${r.nickname}`), h('td.num', String(r.correct)), h('td.num', formatNumber(r.score))))))
          : h('p.muted', t('history.noPlayers')));
      const winner = g.results[0];
      return h('article.history-item.card',
        h('button.history-head', {
          type: 'button', 'aria-expanded': 'false',
          onclick: (e) => { details.hidden = !details.hidden; e.currentTarget.setAttribute('aria-expanded', String(!details.hidden)); },
        },
        h('div', h('strong', g.quizTitle), h('span.muted.small', `${formatDate(g.startedAt)}${state.user.role === 'admin' && g.hostName ? ` · ${g.hostName}` : ''}`)),
        h('div.history-meta',
          h('span.pill', icon('users'), String(g.playerCount)),
          winner ? h('span.pill.pill-gold', icon('trophy'), `${winner.avatar} ${winner.nickname}`) : null)),
        details);
    })) : h('div.empty-state', h('div.big-emoji', '📜'), h('h2', t('history.emptyTitle')), h('p.muted', t('history.emptyText'))));
}

// ================================================================ settings
async function renderSettings() {
  const { settings } = await api('GET', '/settings');
  state.settings = settings;
  const isAdmin = state.user.role === 'admin';
  const s = { ...settings };

  const saveGlobal = debounce(async () => {
    try {
      const r = await api('PUT', '/settings', s);
      state.settings = r.settings;
      state.publicSettings = { ...state.publicSettings, appName: r.settings.appName, language: r.settings.language, theme: r.settings.theme };
      const brandName = document.querySelector('.sidebar-brand .brand-name');
      if (brandName) brandName.textContent = r.settings.appName;
      document.title = `${t('nav.admin')} · ${r.settings.appName}`;
      toast(t('settings.saved'), 'success', 1600);
    } catch (e) { handleError(e); }
  }, 500);

  const set = (k, v, rerender = false) => {
    s[k] = v;
    if (k === 'language') { setLang(v); rerender = true; }
    saveGlobal();
    if (rerender) { saveGlobal.flush(); setTimeout(() => renderSettings(), 200); }
  };

  const dis = !isAdmin;
  const row = (label, hint, control) => h('div.setting-row', h('div', h('strong', label), hint ? h('p.hint', hint) : null), control);
  const sw = (k) => h('label.switch', h('input', { type: 'checkbox', checked: s[k], disabled: dis, onchange: (e) => set(k, e.target.checked) }));
  const seg = (k, opts) => h('div.segmented', opts.map(([v, label]) => h('button', {
    type: 'button', 'aria-pressed': String(s[k] === v), disabled: dis,
    onclick: (e) => { set(k, v); e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); },
  }, label)));

  const themes = h('div.theme-picker.big', state.meta.themes.map((x) => h('button.theme-opt', {
    type: 'button', 'aria-pressed': String(s.theme === x), disabled: dis, dataset: { themeSwatch: x },
    onclick: (e) => {
      set('theme', x);
      applyTheme(x);
      themes.querySelectorAll('.theme-opt').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      e.currentTarget.setAttribute('aria-pressed', 'true');
    },
  }, h('span.swatch', ANSWER_STYLES.map((st) => h(`i.ans-${st.key}`))), h('span', t(`theme.${x}`)))));

  // account
  const dn = h('input.input', { value: state.user.displayName || '', maxlength: 40 });
  const cur = h('input.input', { type: 'password', autocomplete: 'current-password' });
  const nw = h('input.input', { type: 'password', autocomplete: 'new-password', minlength: 10 });
  const nw2 = h('input.input', { type: 'password', autocomplete: 'new-password' });

  layout('/settings',
    pageHead(t('settings.title'), isAdmin ? t('settings.subtitle') : t('settings.subtitleHost')),
    h('div.settings-grid',
      h('section.card.settings-card',
        h('h2', icon('globe'), t('settings.general')),
        row(t('settings.appName'), t('settings.appNameHint'), h('input.input.narrow', {
          value: s.appName, maxlength: 40, disabled: dis, placeholder: 'AwesomeQuiz', oninput: (e) => set('appName', e.target.value),
        })),
        row(t('settings.language'), t('settings.languageHint'), seg('language', [['nl', 'Nederlands'], ['en', 'English']]))),
      h('section.card.settings-card',
        h('h2', icon('palette'), t('settings.appearance')),
        logoBlock(s, dis),
        h('h3', t('settings.theme')),
        h('p.hint', t('settings.themeHint')),
        themes),
      h('section.card.settings-card',
        h('h2', icon('trophy'), t('settings.gameplay')),
        row(t('settings.defaultTime'), t('settings.defaultTimeHint'), h('select.select.narrow', {
          disabled: dis, onchange: (e) => set('defaultTimeLimit', Number(e.target.value)),
        }, state.meta.timeLimits.map((x) => h('option', { value: x, selected: x === s.defaultTimeLimit }, t('settings.seconds', { n: x }))))),
        row(t('settings.leaderboard'), t('settings.leaderboardHint'), h('select.select.narrow', {
          disabled: dis, onchange: (e) => set('showLeaderboardEvery', Number(e.target.value)),
        }, [[1, t('settings.lbEvery')], [2, t('settings.lbEveryN', { n: 2 })], [3, t('settings.lbEveryN', { n: 3 })], [5, t('settings.lbEveryN', { n: 5 })], [0, t('settings.lbNever')]]
          .map(([v, l]) => h('option', { value: v, selected: v === s.showLeaderboardEvery }, l)))),
        row(t('settings.streak'), t('settings.streakHint'), sw('streakBonus')),
        row(t('settings.autoAdvance'), t('settings.autoAdvanceHint'), sw('autoAdvanceWhenAllAnswered')),
        row(t('settings.sounds'), t('settings.soundsHint'), sw('sounds'))),
      h('section.card.settings-card',
        h('h2', icon('users'), t('settings.account')),
        profilePhotoRow(),
        h('form', {
          onsubmit: async (e) => {
            e.preventDefault();
            try {
              const r = await api('PUT', '/auth/profile', { displayName: dn.value });
              state.user = { ...state.user, ...r.user };
              refreshSidebarUser();
              toast(t('settings.saved'), 'success');
            } catch (ex) { handleError(ex); }
          },
        }, row(t('settings.displayName'), null, h('div.inline', dn, h('button.btn.btn-ghost', { type: 'submit' }, t('common.save'))))),
        h('form.pw-form', {
          onsubmit: async (e) => {
            e.preventDefault();
            if (nw.value !== nw2.value) return toast(t('settings.pwMismatch'), 'error');
            try {
              await api('POST', '/auth/password', { currentPassword: cur.value, newPassword: nw.value });
              toast(t('settings.pwChanged'), 'success');
              e.target.reset();
            } catch (ex) { handleError(ex); }
          },
        },
        h('h3', t('settings.changePassword')),
        h('div.field', h('label', t('settings.currentPw')), cur),
        h('div.field', h('label', t('settings.newPw')), nw, h('span.hint', t('settings.pwHint'))),
        h('div.field', h('label', t('settings.repeatPw')), nw2),
        h('button.btn.btn-primary', { type: 'submit' }, t('settings.changePassword')))),
      h('section.card.settings-card.about-card',
        h('h2', icon('sparkle'), t('settings.about')),
        row(t('settings.version'), t('settings.versionHint'),
          h('span.version-pill', `v${state.meta.version}`, state.meta.revision ? h('span.version-rev', state.meta.revision) : null)))));
}

/** Custom logo: upload, restore the built-in logo, and whether the app name stays next to it. */
function logoBlock(s, disabled) {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); } });
  const wrap = h('div.logo-block');

  async function save(patch) {
    const r = await api('PUT', '/settings', patch);
    Object.assign(s, patch);
    state.settings = r.settings;
    state.publicSettings = { ...state.publicSettings, logo: r.settings.logo, showAppName: r.settings.showAppName };
    setBranding(r.settings);
    renderSettings(); // re-renders the sidebar with the new logo
  }
  async function upload(file) {
    try {
      const url = await editAndUpload(file, 'logo', { onBusy: (b) => wrap.classList.toggle('busy', b) });
      if (!url) return;
      wrap.classList.add('busy');
      await save({ logo: url });
      toast(t('settings.logoSaved'), 'success');
    } catch (e) { handleError(e); wrap.classList.remove('busy'); }
  }

  mount(wrap,
    h('div.logo-preview', { 'aria-label': t('settings.logoPreview') },
      h('div.logo-preview-stage', brand(s.appName)),
      h('div.logo-preview-light', brand(s.appName))),
    h('div.logo-side',
      h('strong', t('settings.logo')),
      h('p.hint', t('settings.logoHint')),
      h('div.inline',
        h('button.btn.btn-ghost.btn-sm', { type: 'button', disabled, onclick: () => input.click() }, icon('image'), s.logo ? t('settings.photoChange') : t('settings.logoUpload')),
        s.logo ? h('button.btn.btn-ghost.btn-sm', {
          type: 'button', disabled,
          onclick: async () => { try { await save({ logo: null }); toast(t('settings.logoReset'), 'success'); } catch (e) { handleError(e); } },
        }, t('settings.logoDefault')) : null),
      s.logo ? h('label.switch.small-switch', h('input', {
        type: 'checkbox', checked: s.showAppName !== false, disabled,
        onchange: async (e) => { try { await save({ showAppName: e.target.checked }); } catch (ex) { handleError(ex); } },
      }), h('span', t('settings.showAppName'))) : null),
    input);
  return wrap;
}

function profilePhotoRow() {
  const wrap = h('div.photo-row');
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); } });

  async function save(avatar) {
    const r = await api('PUT', '/auth/profile', { avatar });
    state.user = { ...state.user, ...r.user };
    refreshSidebarUser();
    draw();
  }
  async function upload(file) {
    try {
      const url = await editAndUpload(file, 'avatar', { onBusy: (b) => wrap.classList.toggle('busy', b) });
      if (!url) return;
      await save(url);
      toast(t('settings.photoSaved'), 'success');
    } catch (e) { handleError(e); } finally { wrap.classList.remove('busy'); }
  }
  function draw() {
    const has = !!state.user.avatar;
    mount(wrap,
      h('button.photo-drop', {
        type: 'button', title: t('settings.photoChoose'), 'aria-label': t('settings.photoChoose'),
        onclick: () => input.click(),
        ondragover: (e) => { e.preventDefault(); wrap.classList.add('over'); },
        ondragleave: () => wrap.classList.remove('over'),
        ondrop: (e) => { e.preventDefault(); wrap.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) upload(f); },
      }, userAvatar(state.user, 'xl'), h('span.photo-edit', icon(has ? 'edit' : 'image'))),
      h('div.photo-text',
        h('strong', t('settings.photo')),
        h('p.hint', t('settings.photoHint')),
        h('div.inline',
          h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => input.click() }, icon('image'), has ? t('settings.photoChange') : t('settings.photoChoose')),
          has ? h('button.btn.btn-ghost.btn-sm.danger-text', {
            type: 'button',
            onclick: async () => { try { await save(null); toast(t('settings.photoRemoved'), 'success'); } catch (e) { handleError(e); } },
          }, icon('trash'), t('editor.removeImage')) : null)),
      input);
  }
  draw();
  return wrap;
}

// ================================================================ users
async function renderUsers() {
  const { users } = await api('GET', '/users');
  layout('/users',
    pageHead(t('users.title'), t('users.subtitle'), h('button.btn.btn-primary', { onclick: addUser }, icon('plus'), t('users.add'))),
    h('div.card.table-card', h('table.table',
      h('thead', h('tr', h('th', t('users.name')), h('th', t('users.username')), h('th', t('users.role')), h('th', t('users.created')), h('th'))),
      h('tbody', users.map((u) => h('tr',
        h('td', h('span.user-cell', userAvatar(u, 'sm'), h('strong', u.displayName || '—'))),
        h('td', u.username),
        h('td', h('span.pill', u.role === 'admin' ? t('role.admin') : t('role.host'))),
        h('td.muted', formatDate(u.createdAt)),
        h('td.num', u.id === state.user.id ? h('span.muted', t('users.you')) : h('button.icon-btn.danger', {
          title: t('common.delete'), 'aria-label': t('common.delete'),
          onclick: async () => {
            const ok = await confirmDialog({ title: t('users.deleteTitle'), message: t('users.deleteConfirm', { name: u.username }), confirmLabel: t('common.delete'), danger: true });
            if (!ok) return;
            try { await api('DELETE', `/users/${u.id}`); route(); } catch (e) { handleError(e); }
          },
        }, icon('trash')))))))));
}

function addUser() {
  const username = h('input.input', { autocomplete: 'off', maxlength: 32, placeholder: 'jan.jansen' });
  const displayName = h('input.input', { maxlength: 40 });
  const password = h('input.input', { type: 'text', autocomplete: 'off', minlength: 10 });
  const role = h('select.select', h('option', { value: 'host' }, t('role.host')), h('option', { value: 'admin' }, t('role.admin')));
  const err = h('p.form-error');
  const gen = () => {
    const a = new Uint8Array(12);
    crypto.getRandomValues(a);
    password.value = btoa(String.fromCharCode(...a)).replace(/[+/=]/g, '').slice(0, 14);
  };
  modal({
    title: t('users.add'),
    body: h('div',
      h('div.field', h('label', t('users.username')), username, h('span.hint', t('users.usernameHint'))),
      h('div.field', h('label', t('users.name')), displayName),
      h('div.field', h('label', t('users.password')), h('div.inline', password, h('button.btn.btn-ghost', { type: 'button', onclick: gen }, t('users.generate'))), h('span.hint', t('settings.pwHint'))),
      h('div.field', h('label', t('users.role')), role, h('span.hint', t('users.roleHint'))),
      err),
    actions: [
      { label: t('common.cancel') },
      {
        label: t('users.add'), variant: 'btn-primary',
        onClick: async () => {
          try {
            await api('POST', '/users', { username: username.value.trim(), displayName: displayName.value, password: password.value, role: role.value });
            toast(t('users.added'), 'success');
            route();
            return true;
          } catch (e) {
            err.textContent = e instanceof ApiError ? errorText(e.code) : t('err.generic');
            return false;
          }
        },
      },
    ],
  });
}

// ================================================================ boot
async function loadAppData() {
  const [{ settings }, meta] = await Promise.all([api('GET', '/settings'), api('GET', '/meta')]);
  state.settings = settings;
  state.meta = meta;
  setLang(settings.language);
}

async function boot() {
  state.publicSettings = await loadPublicSettings();
  document.title = `${t('nav.admin')} · ${state.publicSettings.appName}`;
  try {
    const { user } = await api('GET', '/auth/me');
    state.user = user;
    await loadAppData();
  } catch { state.user = null; }
  window.addEventListener('hashchange', route);
  route();
}

boot();
