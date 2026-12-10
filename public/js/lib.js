// Shared helpers for all AwesomeQuiz pages. No dependencies, no innerHTML with user data.
import { dict } from './i18n.js';

// ---------- DOM ----------
/**
 * h('div.card#id', { onclick, class, dataset, ... }, children...)
 * Text children are always inserted as text nodes (XSS-safe).
 */
export function h(tag, attrs, ...children) {
  if (attrs == null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    if (attrs != null) children.unshift(attrs);
    attrs = {};
  }
  const m = tag.match(/^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m?.[1] || 'div');
  for (const part of (m?.[2] || '').match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') String(v).split(/\s+/).filter(Boolean).forEach((c) => el.classList.add(c));
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden' || k === 'autofocus') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(target, ...children) {
  target.replaceChildren();
  append(target, children);
  return target;
}

export const $ = (sel, root = document) => root.querySelector(sel);

// ---------- icons (static, trusted markup only) ----------
const ICONS = {
  star: '<path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.2 1.3-6.6L2.5 9.4l6.6-.8z"/>',
  moon: '<path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.6 8.6 0 1 0 11.1 11.1z"/>',
  bolt: '<path d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.6z"/>',
  heart: '<path d="M12 21s-8.5-5.2-8.5-11.2A4.8 4.8 0 0 1 12 6.6a4.8 4.8 0 0 1 8.5 3.2C20.5 15.8 12 21 12 21z"/>',
  check: '<path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
  x: '<path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
  plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  minus: '<path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  play: '<path d="M7 4.5v15l13-7.5z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" fill="none" stroke="currentColor" stroke-width="2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="10" r="2"/><path d="m4 18 5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  settings: '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  users: '<circle cx="9" cy="8" r="3.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 5 6M22 9l-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2.2"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  drag: '<circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/>',
  clock: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8M9 18h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  flame: '<path d="M12 22c4.4 0 7-2.9 7-6.7 0-3.8-2.7-6.3-4.3-9.3-.6 2.2-1.6 3.4-3 4.1.2-3.1-1.2-5.6-3.7-8.1.3 4.2-3 6.6-3 11.6C5 19.1 7.6 22 12 22z"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  next: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  qr: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3"/>',
  flag: '<path d="M5 21V4M5 4h12l-2.5 4.5L17 13H5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  sparkle: '<path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
  warning: '<path d="M12 3 2 21h20zM12 10v5M12 18v.01" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  globe: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" fill="none" stroke="currentColor" stroke-width="2"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.7-.8 1.7-1.6 0-1.2-1-1.4-1-2.5 0-.9.8-1.6 1.7-1.6H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="7.5" cy="11" r="1.4"/><circle cx="10" cy="7.2" r="1.4"/><circle cx="14.5" cy="7.2" r="1.4"/>',
};

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `icon ${cls}`.trim();
  span.setAttribute('aria-hidden', 'true');
  // Only static, developer-defined markup from ICONS is used here.
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="currentColor">${ICONS[name] || ''}</svg>`;
  return span;
}

/** Answer tile identity: each answer slot has its own colour + icon. */
export const ANSWER_STYLES = [
  { key: 'a', icon: 'star' },
  { key: 'b', icon: 'moon' },
  { key: 'c', icon: 'bolt' },
  { key: 'd', icon: 'heart' },
];

// ---------- i18n ----------
let lang = 'en';
export function setLang(l) {
  lang = dict[l] ? l : 'en';
  document.documentElement.lang = lang;
}
export function getLang() { return lang; }
export function t(key, vars = {}) {
  let s = dict[lang]?.[key] ?? dict.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}
/** Translate into a specific language, regardless of the current UI language. */
export function tIn(language, key, vars = {}) {
  let s = dict[language]?.[key] ?? dict.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

export function errorText(code) {
  return dict[lang]?.[`err.${code}`] ?? dict.en[`err.${code}`] ?? t('err.generic');
}

// ---------- theme ----------
export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme || 'aurora';
}

// ---------- API ----------
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `HTTP ${status}`);
    this.status = status;
    this.code = body?.error || 'generic';
    this.body = body;
  }
}

export async function api(method, url, body) {
  const opts = { method, headers: { 'X-Requested-With': 'AwesomeQuiz' }, credentials: 'same-origin' };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${url}`, opts);
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export async function loadPublicSettings() {
  try {
    const s = await api('GET', '/public/settings');
    setLang(s.language);
    applyTheme(s.theme);
    setBranding(s);
    return s;
  } catch {
    setLang('en');
    applyTheme('aurora');
    return { appName: 'AwesomeQuiz', language: 'en', theme: 'aurora' };
  }
}

// ---------- toast ----------
export function toast(message, type = 'info', ms = 3200) {
  let host = document.getElementById('toasts');
  if (!host) {
    host = h('div#toasts', { role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(host);
  }
  const el = h(`div.toast.toast-${type}`, icon(type === 'error' ? 'warning' : type === 'success' ? 'check' : 'sparkle'), h('span', message));
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, ms);
}

// ---------- modal ----------
export function modal({ title, body, actions = [], onClose, wide = false }) {
  const prevFocus = document.activeElement;
  const close = () => {
    overlay.classList.remove('show');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => overlay.remove(), 200);
    prevFocus?.focus?.();
    onClose?.();
  };
  // Only the topmost dialog reacts to Escape (dialogs can be stacked, e.g. the image editor).
  const onKey = (e) => { if (e.key === 'Escape' && [...document.querySelectorAll('.overlay')].pop() === overlay) close(); };
  const dialog = h(`div.modal${wide ? '.modal-wide' : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div.modal-head', h('h2', title), h('button.icon-btn', { onclick: close, 'aria-label': t('common.close') }, icon('x'))),
    h('div.modal-body', body),
    actions.length ? h('div.modal-actions', actions.map((a) => h(`button.btn.${a.variant || 'btn-ghost'}`, {
      onclick: async (e) => {
        const r = await a.onClick?.(e);
        if (r !== false) close();
      },
    }, a.label))) : null);
  const overlay = h('div.overlay', { onclick: (e) => { if (e.target === overlay) close(); } }, dialog);
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKey);
  requestAnimationFrame(() => {
    overlay.classList.add('show');
    (dialog.querySelector('input, select, textarea') || dialog.querySelector('.modal-actions .btn-primary') || dialog.querySelector('button'))?.focus();
  });
  return { close, dialog };
}

export function confirmDialog({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    modal({
      title,
      body: h('p.muted', message),
      actions: [
        { label: t('common.cancel'), variant: 'btn-ghost' },
        { label: confirmLabel || t('common.confirm'), variant: danger ? 'btn-danger' : 'btn-primary', onClick: () => { result = true; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

// ---------- misc ----------
export function debounce(fn, ms) {
  let tm;
  const d = (...args) => { clearTimeout(tm); tm = setTimeout(() => fn(...args), ms); };
  d.flush = (...args) => { clearTimeout(tm); return fn(...args); };
  return d;
}

/** Start downloading and decoding an image in the background (e.g. during a question's intro). */
const preloaded = new Map();
export function preloadImage(src) {
  if (!src || preloaded.has(src)) return;
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  img.decode?.().catch(() => {});
  preloaded.set(src, img); // keep a reference so the decoded image stays in memory
  if (preloaded.size > 30) preloaded.delete(preloaded.keys().next().value);
}

export function formatBytes(n) {
  const nf = (v, d) => new Intl.NumberFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', { maximumFractionDigits: d }).format(v);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${nf(n / 1024, 0)} kB`;
  return `${nf(n / 1024 / 1024, 1)} MB`;
}

export function formatNumber(n) {
  return new Intl.NumberFormat(lang === 'nl' ? 'nl-NL' : 'en-GB').format(n);
}

export function formatDate(ts) {
  return new Intl.DateTimeFormat(lang === 'nl' ? 'nl-NL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
}

export function relativeTime(ts) {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const diff = (ts - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

/** Animate a number counting up inside an element. */
export function countUp(el, to, from = 0, ms = 900) {
  const start = performance.now();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || to === from) { el.textContent = formatNumber(to); return; }
  const step = (now) => {
    const p = Math.min((now - start) / ms, 1);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = formatNumber(Math.round(from + (to - from) * eased));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Background with gently floating shapes. */
export function decorateBackground() {
  if (document.querySelector('.bg-shapes')) return;
  const shapes = h('div.bg-shapes', { 'aria-hidden': 'true' });
  const names = ['star', 'moon', 'bolt', 'heart'];
  for (let i = 0; i < 10; i++) {
    const s = icon(names[i % 4], 'bg-shape');
    s.style.left = `${(i * 37) % 100}%`;
    s.style.animationDelay = `${-i * 3.1}s`;
    s.style.animationDuration = `${18 + (i % 5) * 4}s`;
    s.style.setProperty('--size', `${40 + (i * 13) % 70}px`);
    shapes.appendChild(s);
  }
  document.body.prepend(shapes);
}

// ---------- branding (custom logo) ----------
const branding = { logo: null, showAppName: true };

/** Apply the configured logo everywhere, including the browser tab icon. */
export function setBranding({ logo = null, showAppName = true } = {}) {
  branding.logo = logo || null;
  branding.showAppName = showAppName !== false;
  const link = document.querySelector('link[rel=icon]');
  if (link) {
    link.href = branding.logo || '/img/favicon.svg';
    link.type = branding.logo ? '' : 'image/svg+xml';
  }
}

/** App logo + name. Pass an empty name for the logo only. */
export function brand(name = 'AwesomeQuiz') {
  const showName = !!name && (!branding.logo || branding.showAppName);
  const mark = branding.logo
    ? h('span.brand-logo', h('img', { src: branding.logo, alt: showName ? '' : name || '' }))
    : h('span.brand-mark', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
  return h('span.brand', { class: branding.logo ? 'has-logo' : '' }, mark, showName ? h('span.brand-name', name) : null);
}

export function confetti(count = 120) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['var(--ans-a)', 'var(--ans-b)', 'var(--ans-c)', 'var(--ans-d)', 'var(--gold)', '#fff'];
  const layer = h('div.confetti', { 'aria-hidden': 'true' });
  for (let i = 0; i < count; i++) {
    const p = document.createElement('i');
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDuration = `${2.5 + Math.random() * 2.5}s`;
    p.style.animationDelay = `${Math.random() * 1.2}s`;
    p.style.transform = `rotate(${Math.random() * 360}deg)`;
    p.style.width = `${6 + Math.random() * 8}px`;
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 6500);
}

export function ordinal(n) {
  if (getLang() === 'nl') return `${n}e`;
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Countdown helper: calls onTick(secondsLeft, fraction) until 0. Returns stop(). */
export function countdown(ms, onTick) {
  const end = performance.now() + ms;
  let raf;
  let lastSec = null;
  const loop = () => {
    const left = Math.max(0, end - performance.now());
    const sec = Math.ceil(left / 1000);
    onTick(sec, ms ? left / ms : 0, sec !== lastSec);
    lastSec = sec;
    if (left > 0) raf = requestAnimationFrame(loop);
  };
  loop();
  return () => cancelAnimationFrame(raf);
}
