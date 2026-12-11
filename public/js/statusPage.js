// Admin "Server status" page: live health tiles, 15-minute charts, running games and stored load tests.
import { h, mount, icon, t, api, getLang, formatDate, relativeTime, confirmDialog, toast } from './lib.js';

const POLL_MS = 2000;
const WINDOW_MS = 15 * 60 * 1000;
const SERIES = '#257de0'; // categorical slot 1 of the reference data-viz palette (one series per chart)

const nf = (v, digits = 1) => new Intl.NumberFormat(getLang() === 'nl' ? 'nl-NL' : 'en-GB', { maximumFractionDigits: digits }).format(v);
const timeFmt = (ts, seconds = false) => new Intl.DateTimeFormat(getLang() === 'nl' ? 'nl-NL' : 'en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) }).format(new Date(ts));
const niceMax = (v, floor) => {
  const m = Math.max(v, floor);
  const p = 10 ** Math.floor(Math.log10(m));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= m);
};

// ---------------------------------------------------------------- status (icon + label, never colour alone)
function level(value, warn, crit) {
  if (value == null) return null;
  return value >= crit ? 'critical' : value >= warn ? 'warning' : 'good';
}
function statusChip(lvl, kind = 'level') {
  if (!lvl) return null;
  const ic = { good: 'check', warning: 'warning', critical: 'x' }[lvl];
  return h(`span.status-chip.status-${lvl}`, icon(ic), t(`status.${kind}.${lvl}`));
}

// ---------------------------------------------------------------- line chart (single series, hover crosshair, table view)
function lineChart({ title, unit, format, domain, reference }) {
  let W = 600; // drawn at the real width, so axis labels never shrink on small screens
  const H = 190;
  const M = { l: 44, r: 14, t: 12, b: 26 };
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': title });
  const grid = svgEl('g', { class: 'chart-grid' });
  const area = svgEl('path', { class: 'chart-area', fill: SERIES });
  const line = svgEl('path', { class: 'chart-line', stroke: SERIES });
  const refLine = svgEl('line', { class: 'chart-ref' });
  const refText = svgEl('text', { class: 'chart-ref-label', 'text-anchor': 'end' });
  const hair = svgEl('line', { class: 'chart-hair', y1: M.t, y2: H - M.b, visibility: 'hidden' });
  const dot = svgEl('circle', { class: 'chart-dot', r: 5, fill: SERIES, visibility: 'hidden' });
  const hit = svgEl('rect', { x: M.l, y: 0, width: W - M.l - M.r, height: H, fill: 'transparent' });
  svg.append(grid, area, line, refLine, refText, hair, dot, hit);
  const tip = h('div.chart-tip', { hidden: true, role: 'status' });
  const empty = h('p.chart-empty.muted', t('status.collecting'));
  const tableBody = h('tbody');
  const wrap = h('div.chart-wrap', { tabindex: '0', 'aria-label': `${title}. ${t('status.chartKeys')}` }, svg, tip, empty);
  const card = h('section.card.chart-card',
    h('h3.chart-title', title),
    wrap,
    h('details.chart-table',
      h('summary', t('status.showTable')),
      h('table.table', h('thead', h('tr', h('th', t('status.time')), h('th.num', `${t('status.avgPerMinute')} (${unit})`))), tableBody)));

  let data = [];
  let hover = null; // timestamp being inspected
  let sx = () => 0;
  let sy = () => 0;

  function draw() {
    empty.hidden = data.length >= 2;
    svg.style.visibility = data.length >= 2 ? 'visible' : 'hidden';
    if (data.length < 2) return;
    W = Math.max(280, Math.round(wrap.clientWidth || 600));
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    hit.setAttribute('width', W - M.l - M.r);
    const t0 = data[0].t;
    const t1 = data[data.length - 1].t;
    const [, dmax] = domain(data);
    sx = (tt) => M.l + ((tt - t0) / Math.max(1, t1 - t0)) * (W - M.l - M.r);
    sy = (v) => H - M.b - (Math.min(v, dmax) / dmax) * (H - M.t - M.b);
    // grid + labels (recessive)
    grid.replaceChildren();
    for (const v of [0, dmax / 2, dmax]) {
      grid.append(svgEl('line', { x1: M.l, x2: W - M.r, y1: sy(v), y2: sy(v), class: 'chart-gridline' }));
      const lbl = svgEl('text', { x: M.l - 6, y: sy(v) + 4, 'text-anchor': 'end', class: 'chart-axis' });
      lbl.textContent = format(v);
      grid.append(lbl);
    }
    [[t0, 'start'], [(t0 + t1) / 2, 'middle'], [t1, 'end']].forEach(([tt, anchor]) => {
      const lbl = svgEl('text', { x: sx(tt), y: H - 6, 'text-anchor': anchor, class: 'chart-axis' });
      lbl.textContent = timeFmt(tt, t1 - t0 < 3 * 60 * 1000); // show seconds while the history is short
      grid.append(lbl);
    });
    // line + area; break the line where samples are missing (e.g. a restart)
    let d = '';
    let a = '';
    let segStart = null;
    data.forEach((p, i) => {
      const gap = i > 0 && p.t - data[i - 1].t > POLL_MS * 3;
      const x = sx(p.t).toFixed(1);
      const y = sy(p.v).toFixed(1);
      if (i === 0 || gap) {
        if (segStart != null) a += `L${sx(data[i - 1].t).toFixed(1)},${sy(0)}L${segStart},${sy(0)}Z`;
        d += `M${x},${y}`; a += `M${x},${y}`; segStart = x;
      } else { d += `L${x},${y}`; a += `L${x},${y}`; }
    });
    a += `L${sx(t1).toFixed(1)},${sy(0)}L${segStart},${sy(0)}Z`;
    line.setAttribute('d', d);
    area.setAttribute('d', a);
    // optional reference line (e.g. the memory limit)
    const ref = reference?.(dmax);
    refLine.setAttribute('visibility', ref ? 'visible' : 'hidden');
    refText.setAttribute('visibility', ref ? 'visible' : 'hidden');
    if (ref) {
      for (const [k, v] of Object.entries({ x1: M.l, x2: W - M.r, y1: sy(ref.value), y2: sy(ref.value) })) refLine.setAttribute(k, v);
      refText.setAttribute('x', W - M.r - 4);
      refText.setAttribute('y', sy(ref.value) - 5);
      refText.textContent = ref.label;
    }
    showHover();
    // table view: averages per minute
    const perMin = new Map();
    for (const p of data) {
      const k = Math.floor(p.t / 60000) * 60000;
      const e = perMin.get(k) || { s: 0, n: 0 };
      e.s += p.v; e.n += 1; perMin.set(k, e);
    }
    mount(tableBody, [...perMin.entries()].reverse().map(([k, e]) => h('tr', h('td', timeFmt(k)), h('td.num', format(e.s / e.n)))));
  }

  function nearest(tt) {
    let best = data[0];
    for (const p of data) if (Math.abs(p.t - tt) < Math.abs(best.t - tt)) best = p;
    return best;
  }
  function showHover() {
    if (hover == null || data.length < 2) { hair.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hidden = true; return; }
    const p = nearest(hover);
    const x = sx(p.t);
    hair.setAttribute('x1', x); hair.setAttribute('x2', x); hair.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x); dot.setAttribute('cy', sy(p.v)); dot.setAttribute('visibility', 'visible');
    mount(tip, h('strong', format(p.v)), h('span', timeFmt(p.t, true)));
    tip.hidden = false;
    const rect = svg.getBoundingClientRect();
    const px = (x / W) * rect.width;
    tip.style.left = `${Math.min(Math.max(px, 60), rect.width - 60)}px`;
  }
  hit.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const t0 = data[0]?.t ?? 0;
    const t1 = data[data.length - 1]?.t ?? 0;
    hover = t0 + ((x - M.l) / (W - M.l - M.r)) * (t1 - t0);
    showHover();
  });
  hit.addEventListener('pointerleave', () => { hover = null; showHover(); });
  wrap.addEventListener('keydown', (e) => {
    if (!data.length) return;
    const idx = hover == null ? data.length - 1 : data.indexOf(nearest(hover));
    if (e.key === 'ArrowLeft') { e.preventDefault(); hover = data[Math.max(0, idx - 1)].t; showHover(); }
    if (e.key === 'ArrowRight') { e.preventDefault(); hover = data[Math.min(data.length - 1, idx + 1)].t; showHover(); }
    if (e.key === 'Escape') { hover = null; showHover(); }
  });
  wrap.addEventListener('blur', () => { hover = null; showHover(); });

  const onResize = () => { if (!card.isConnected) window.removeEventListener('resize', onResize); else draw(); };
  window.addEventListener('resize', onResize);
  return { el: card, update(points) { data = points; draw(); } };
}

// ---------------------------------------------------------------- load tests
const LAT_KEYS = ['result shown (all answered)', 'scoreboard (after Next)', 'question announced (after Next)', 'answers opened (timer)', 'podium (after Next)', 'answer accepted', 'join'];

/**
 * Criteria behind a load test verdict. Network time between the test computer and the server is
 * subtracted where it applies, so the verdict is about the server, not about where the test ran.
 * The verdict is the worst level of all criteria. Joining is shown but not judged: it includes
 * setting up the connection (about three network round trips).
 */
export const NORMS = {
  delivery: [250, 1000], // ms, p95 after Next minus one network round trip
  spread: [250, 1000], // ms, p95 difference between phones for automatic steps
  loop: [50, 100], // ms, event loop delay p99 (peak)
  cpu: [70, 90], // % of one core (peak)
};
const levelOf = (v, [good, warn]) => (v <= good ? 'good' : v <= warn ? 'warning' : 'critical');
const worstP95 = (lt, keys) => {
  const vals = keys.map((k) => lt.latencies?.[k]?.p95).filter((v) => v != null);
  return vals.length ? Math.max(...vals) : null;
};

function evaluateTest(lt) {
  // Older results have no measured round trip; "answer accepted" is one round trip, a good estimate.
  const rtt = lt.rttMs ?? lt.latencies?.['answer accepted']?.p50 ?? 0;
  const realErrors = Object.entries(lt.errors || {}).filter(([k]) => !k.includes('retried'));
  const criteria = [];
  const allIn = lt.playersJoined === lt.playersRequested && realErrors.length === 0 && lt.passed !== false;
  criteria.push({ key: 'players', level: allIn ? 'good' : 'critical', value: `${lt.playersJoined}/${lt.playersRequested} · ${realErrors.length ? realErrors.map(([k, v]) => `${k} ×${v}`).join(', ') : t('status.noErrors')}` });
  const dc = lt.disconnects ?? 0;
  criteria.push({ key: 'disconnects', level: dc === 0 ? 'good' : dc <= lt.playersRequested * 0.01 ? 'warning' : 'critical', value: String(dc) });
  const next = worstP95(lt, ['question announced (after Next)', 'scoreboard (after Next)', 'podium (after Next)']);
  if (next != null) {
    const server = Math.max(0, next - rtt);
    criteria.push({ key: 'delivery', level: levelOf(server, NORMS.delivery), value: t('status.crit.deliveryValue', { server: nf(server, 0), total: nf(next, 0), rtt: nf(rtt, 0) }), norm: NORMS.delivery });
  }
  const spread = worstP95(lt, ['result shown (all answered)', 'answers opened (timer)']);
  if (spread != null) criteria.push({ key: 'spread', level: levelOf(spread, NORMS.spread), value: `${nf(spread, 0)} ms`, norm: NORMS.spread });
  if (lt.server?.loopP99Peak != null) criteria.push({ key: 'loop', level: levelOf(lt.server.loopP99Peak, NORMS.loop), value: `${nf(lt.server.loopP99Peak)} ms`, norm: NORMS.loop });
  if (lt.server?.cpuPeak != null) criteria.push({ key: 'cpu', level: levelOf(lt.server.cpuPeak, NORMS.cpu), value: `${nf(lt.server.cpuPeak)} %`, norm: NORMS.cpu, unit: '%' });
  const order = ['good', 'warning', 'critical'];
  const verdict = criteria.reduce((w, c) => (order.indexOf(c.level) > order.indexOf(w) ? c.level : w), 'good');
  return { verdict, criteria, rtt };
}

function criteriaList(ev) {
  return h('ul.crit-list', ev.criteria.map((c) => h(`li.crit.crit-${c.level}`,
    h('span.crit-icon', icon({ good: 'check', warning: 'warning', critical: 'x' }[c.level])),
    h('span.crit-text',
      h('strong', t(`status.crit.${c.key}`)),
      h('span', c.value),
      c.norm ? h('span.crit-norm', t('status.crit.norm', { good: `${nf(c.norm[0], 0)} ${c.unit || 'ms'}`, warn: `${nf(c.norm[1], 0)} ${c.unit || 'ms'}` })) : h('span.crit-norm', t(`status.crit.${c.key}Norm`))))));
}

/** Explanation of how verdicts are made, shown above the list. */
export function verdictHelp() {
  const rows = [
    ['players', t('status.crit.playersNorm')],
    ['disconnects', t('status.crit.disconnectsNorm')],
    ['delivery', t('status.crit.norm', { good: `${nf(NORMS.delivery[0], 0)} ms`, warn: `${nf(NORMS.delivery[1], 0)} ms` })],
    ['spread', t('status.crit.norm', { good: `${nf(NORMS.spread[0], 0)} ms`, warn: `${nf(NORMS.spread[1], 0)} ms` })],
    ['loop', t('status.crit.norm', { good: `${nf(NORMS.loop[0], 0)} ms`, warn: `${nf(NORMS.loop[1], 0)} ms` })],
    ['cpu', t('status.crit.norm', { good: `${nf(NORMS.cpu[0], 0)} %`, warn: `${nf(NORMS.cpu[1], 0)} %` })],
  ];
  return h('details.verdict-help',
    h('summary', t('status.helpTitle')),
    h('p', t('status.helpIntro')),
    h('table.table.compact',
      h('thead', h('tr', h('th', t('status.helpCriterion')), h('th', t('status.helpNorm')))),
      h('tbody', rows.map(([k, norm]) => h('tr', h('td', h('strong', t(`status.crit.${k}`)), h('br'), h('span.muted', t(`status.crit.${k}Help`))), h('td', norm))))),
    h('p', t('status.helpNetwork')));
}

function loadtestRows(list, reload) {
  if (!list.length) {
    const cmd = 'docker run --rm -it --entrypoint node dvandergeld/awesomequiz tools/loadtest.mjs --url ' + location.origin + " --username admin --password '…' --players 200";
    return h('div.lt-empty',
      h('p.muted', t('status.ltEmpty')),
      h('div.cmd-row', h('code.cmd', cmd), h('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        onclick: async () => { try { await navigator.clipboard.writeText(cmd); toast(t('status.copied'), 'success', 1500); } catch { /* ignore */ } },
      }, icon('copy'), t('status.copy'))));
  }
  return h('div.table-card.lt-table', h('table.table',
    h('thead', h('tr',
      h('th', t('status.ltWhen')), h('th.num', t('status.ltPlayers')), h('th.num', t('status.ltNetwork')),
      h('th.num', t('status.ltCpu')), h('th.num', t('status.ltMemory')), h('th', t('status.ltVerdict')), h('th'))),
    h('tbody', list.map((lt) => {
      const ev = evaluateTest(lt);
      const details = h('tr.lt-details', { hidden: true }, h('td', { colspan: '7' },
        h('div.lt-verdict',
          h('h4', t('status.whyVerdict', { verdict: t(`status.verdict.${ev.verdict}`) })),
          criteriaList(ev),
          h('p.muted.small', t('status.rttNote', { rtt: nf(ev.rtt, 0) }))),
        h('div.lt-detail-grid',
        h('div',
          h('h4', t('status.ltTimes')),
          h('table.table.compact',
            h('thead', h('tr', h('th'), h('th.num', 'p50'), h('th.num', 'p95'), h('th.num', 'p99'), h('th.num', 'max'))),
            h('tbody', LAT_KEYS.filter((k) => lt.latencies?.[k]).map((k) => {
              const l = lt.latencies[k];
              return h('tr', h('td', t(`status.lat.${LAT_KEYS.indexOf(k)}`)), ...['p50', 'p95', 'p99', 'max'].map((f) => h('td.num', l[f] == null ? '–' : `${nf(l[f], 0)} ms`)));
            })))),
        h('div',
          h('h4', t('status.ltServer')),
          h('dl.kv',
            h('dt', t('status.ltCpuPeak')), h('dd', lt.server?.cpuPeak == null ? '–' : `${nf(lt.server.cpuPeak)} %`),
            h('dt', t('status.ltMemPeak')), h('dd', lt.server?.rssPeakMB == null ? '–' : `${nf(lt.server.rssPeakMB, 0)} MB (${t('status.ltFrom')} ${nf(lt.server.rssStartMB ?? 0, 0)} MB)`),
            h('dt', t('status.ltLoop')), h('dd', lt.server?.loopP99Peak == null ? '–' : `${nf(lt.server.loopP99Peak)} ms (max ${nf(lt.server.loopMaxPeak ?? 0, 0)} ms)`),
            h('dt', t('status.ltDuration')), h('dd', `${nf(lt.durationS ?? 0, 0)} s · ${lt.questions} ${t('status.ltQuestions')} · ${lt.transport}`),
            h('dt', t('status.ltDisconnects')), h('dd', String(lt.disconnects ?? 0)),
            h('dt', t('status.ltErrors')), h('dd', Object.keys(lt.errors || {}).length ? Object.entries(lt.errors).map(([k, v]) => `${k} ×${v}`).join(', ') : t('status.none')),
            lt.by ? [h('dt', t('status.ltBy')), h('dd', lt.by)] : null)))));
      const row = h('tr.lt-row', {
        tabindex: '0', 'aria-expanded': 'false',
        onclick: (e) => {
          if (e.target.closest('button')) return;
          details.hidden = !details.hidden;
          row.setAttribute('aria-expanded', String(!details.hidden));
        },
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); } },
      },
      h('td', h('strong', formatDate(lt.createdAt))),
      h('td.num', `${lt.playersJoined}/${lt.playersRequested}`),
      h('td.num', `${lt.rttMs == null ? '~' : ''}${nf(ev.rtt, 0)} ms`),
      h('td.num', lt.server?.cpuPeak == null ? '–' : `${nf(lt.server.cpuPeak)} %`),
      h('td.num', lt.server?.rssPeakMB == null ? '–' : `${nf(lt.server.rssPeakMB, 0)} MB`),
      h('td', statusChip(ev.verdict, 'verdict')),
      h('td.num', h('button.icon-btn.danger', {
        type: 'button', title: t('common.delete'), 'aria-label': t('common.delete'),
        onclick: async () => {
          if (!(await confirmDialog({ title: t('status.ltDeleteTitle'), message: t('status.ltDeleteConfirm'), confirmLabel: t('common.delete'), danger: true }))) return;
          await api('DELETE', `/admin/loadtests/${lt.id}`);
          reload();
        },
      }, icon('trash'))));
      return [row, details];
    }))));
}

// ---------------------------------------------------------------- page
export async function renderStatusPage({ layout, pageHead, handleError, onLeave }) {
  let samples = [];
  let meta = {};
  let lastT = 0;
  let latestLoadtest = null;
  let timer = null;
  let stopped = false;

  const tiles = h('div.status-tiles');
  const fmtPct = (v) => `${nf(v, v < 10 ? 1 : 0)} %`;
  const fmtMB = (v) => `${nf(v, 0)} MB`;
  const fmtMs = (v) => `${nf(v, v < 10 ? 1 : 0)} ms`;
  const charts = {
    cpu: lineChart({ title: t('status.chartCpu'), unit: '%', format: fmtPct, domain: () => [0, 100] }),
    mem: lineChart({
      title: t('status.chartMemory'), unit: 'MB', format: fmtMB,
      domain: (d) => [0, meta.memoryLimitMB || niceMax(Math.max(...d.map((p) => p.v)) * 1.25, 128)],
      reference: () => (meta.memoryLimitMB ? { value: meta.memoryLimitMB * 0.999, label: t('status.limit') } : null),
    }),
    loop: lineChart({
      title: t('status.chartLoop'), unit: 'ms', format: fmtMs,
      domain: (d) => [0, niceMax(Math.max(...d.map((p) => p.v)) * 1.2, 120)],
      reference: () => ({ value: 100, label: t('status.limitLoop') }),
    }),
    players: lineChart({ title: t('status.chartPlayers'), unit: '', format: (v) => nf(v, 0), domain: (d) => [0, niceMax(Math.max(...d.map((p) => p.v)), 10)] }),
  };
  const gamesBox = h('div');
  const testsBox = h('div');
  const live = h('span.live-badge', h('span.live-dot'), t('status.live'));

  function drawTiles() {
    const s = samples[samples.length - 1];
    if (!s) return;
    const memPct = meta.memoryLimitMB ? (s.memory.rssMB / meta.memoryLimitMB) * 100 : null;
    const tile = (label, value, sub, lvl) => h('div.card.stat-tile', h('span.stat-label', label), h('strong.stat-value', value), h('span.stat-sub', sub), statusChip(lvl));
    const up = meta.uptimeS >= 86400 ? `${nf(meta.uptimeS / 86400, 1)} ${t('status.days')}` : meta.uptimeS >= 3600 ? `${nf(meta.uptimeS / 3600, 1)} ${t('status.hours')}` : `${nf(meta.uptimeS / 60, 0)} min`;
    mount(tiles,
      tile(t('status.cpu'), fmtPct(s.cpuPercent), t('status.cpuSub'), level(s.cpuPercent, 50, 80)),
      tile(t('status.memory'), fmtMB(s.memory.rssMB), meta.memoryLimitMB ? t('status.memSubLimit', { limit: fmtMB(meta.memoryLimitMB), pct: nf(memPct, 0) }) : t('status.memSubNoLimit'), memPct == null ? null : level(memPct, 70, 90)),
      tile(t('status.loop'), fmtMs(s.eventLoopDelayMs.p99), t('status.loopSub'), level(s.eventLoopDelayMs.p99, 50, 100)),
      tile(t('status.players'), nf(s.connectedPlayers, 0), t('status.playersSub', { games: s.games }), null),
      tile(t('status.version'), `v${meta.version}`, `${t('status.uptime')} ${up} · Node ${meta.node}`, null));
  }

  function drawCharts() {
    const pick = (f) => samples.map((s) => ({ t: s.t, v: f(s) }));
    charts.cpu.update(pick((s) => s.cpuPercent));
    charts.mem.update(pick((s) => s.memory.rssMB));
    charts.loop.update(pick((s) => s.eventLoopDelayMs.p99));
    charts.players.update(pick((s) => s.connectedPlayers));
  }

  function drawGames(games) {
    mount(gamesBox, games.length
      ? h('div.card.table-card', h('table.table',
        h('thead', h('tr', h('th', t('status.gQuiz')), h('th', t('status.gHost')), h('th', t('status.gState')), h('th.num', t('status.gPlayers')), h('th', t('status.gStarted')))),
        h('tbody', games.map((g) => h('tr',
          h('td', h('strong', g.quizTitle)),
          h('td', g.hostName || '—'),
          h('td', g.state === 'lobby' ? t('status.gLobby') : g.state === 'podium' ? t('status.gPodium') : t('status.gQuestion', { n: g.question, total: g.total })),
          h('td.num', `${g.connected}/${g.players}`),
          h('td.muted', relativeTime(g.createdAt)))))))
      : h('p.muted.empty-line', t('status.noGames')));
  }

  async function loadTests() {
    const { loadtests } = await api('GET', '/admin/loadtests');
    mount(testsBox, loadtestRows(loadtests, () => loadTests().catch(handleError)));
  }

  async function poll() {
    if (stopped) return;
    if (!document.hidden) {
      try {
        const r = await api('GET', `/admin/status?since=${lastT}`);
        meta = { version: r.version, node: r.node, uptimeS: r.uptimeS, memoryLimitMB: r.memoryLimitMB };
        samples.push(...r.samples);
        if (samples.length) lastT = samples[samples.length - 1].t;
        const cutoff = Date.now() - WINDOW_MS;
        samples = samples.filter((s) => s.t >= cutoff);
        drawTiles();
        drawCharts();
        drawGames(r.games);
        if (latestLoadtest !== null && r.latestLoadtest !== latestLoadtest) loadTests().catch(() => {});
        latestLoadtest = r.latestLoadtest;
        live.classList.remove('stale');
      } catch (e) {
        live.classList.add('stale');
        if (e?.status === 401) { handleError(e); return; }
      }
    }
    timer = setTimeout(poll, POLL_MS);
  }

  layout('/status',
    pageHead(t('status.title'), t('status.subtitle'), live),
    tiles,
    h('h2.section-title', t('status.history')),
    h('div.chart-grid', charts.cpu.el, charts.mem.el, charts.loop.el, charts.players.el),
    h('h2.section-title', t('status.games')),
    gamesBox,
    h('h2.section-title', t('status.loadtests')),
    h('p.muted.section-sub', t('status.loadtestsSub')),
    verdictHelp(),
    testsBox);

  onLeave(() => { stopped = true; clearTimeout(timer); });
  await Promise.all([poll(), loadTests()]);
}
