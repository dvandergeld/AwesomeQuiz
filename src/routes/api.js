import express from 'express';
import { db, now, getSettings, saveSettings, DEFAULT_SETTINGS, THEMES, LANGUAGES } from '../db.js';
import {
  attemptLogin, createSession, destroySession, destroyUserSessions, hashPassword, verifyPassword,
  requireAuth, requireAdmin, SESSION_COOKIE, sessionCookieOptions, validatePasswordStrength,
} from '../auth.js';
import { loginLimiter, uploadLimiter } from '../security.js';
import { uploadMiddleware, saveImage, sanitizeImageRef } from '../uploads.js';
import {
  sanitizeQuizInput, quizIssues, loadQuiz, listQuizzes, createQuiz, updateQuiz, deleteQuiz, getQuizRow,
  canAccessQuiz, TIME_LIMITS, LIMITS,
} from '../quizzes.js';
import { createGame, activeGamesForHost, allActiveGames } from '../game/manager.js';
import { serverStats, statusSince } from '../stats.js';
import { config } from '../config.js';

export const api = express.Router();
api.use(express.json({ limit: '256kb' }));

const publicUser = (u) => ({ id: u.id, username: u.username, displayName: u.displayName ?? u.display_name, role: u.role, avatar: u.avatar || null });

// ---------- public ----------
api.get('/public/settings', (_req, res) => {
  const s = getSettings();
  res.json({ appName: s.appName, language: s.language, theme: s.theme, logo: s.logo, showAppName: s.showAppName });
});

// ---------- auth ----------
api.post('/auth/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || username.length > 64 || password.length > 200) {
    return res.status(400).json({ error: 'invalid_credentials' });
  }
  const r = attemptLogin(username, password, req.ip);
  if (!r.ok) return res.status(r.error === 'account_locked' ? 429 : 401).json({ error: r.error, retryAfter: r.retryAfter });
  const { token, maxAge } = createSession(r.user.id);
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions(maxAge, req));
  res.json({ user: publicUser(r.user) });
});

api.post('/auth/logout', (req, res) => {
  destroySession(req.sessionToken);
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions(undefined, req));
  res.json({ ok: true });
});

api.get('/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

api.post('/auth/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (typeof currentPassword !== 'string' || !verifyPassword(currentPassword, row.password_hash)) {
    return res.status(400).json({ error: 'wrong_password' });
  }
  const weak = validatePasswordStrength(newPassword);
  if (weak) return res.status(400).json({ error: weak });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.user.id);
  destroyUserSessions(req.user.id, req.sessionToken);
  res.json({ ok: true });
});

api.put('/auth/profile', requireAuth, (req, res) => {
  const b = req.body || {};
  if (typeof b.displayName === 'string') {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(b.displayName.trim().slice(0, 40), req.user.id);
  }
  if ('avatar' in b) {
    // Only references to files uploaded through /api/uploads are accepted; null removes the photo.
    const avatar = b.avatar === null ? null : sanitizeImageRef(b.avatar);
    if (b.avatar !== null && !avatar) return res.status(400).json({ error: 'unsupported_image' });
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatar, req.user.id);
  }
  const u = db.prepare('SELECT id, username, display_name, role, avatar FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(u) });
});

// Everything below requires a logged-in quiz master.
api.use(requireAuth);

// ---------- meta ----------
api.get('/meta', (_req, res) => {
  res.json({
    timeLimits: TIME_LIMITS, limits: LIMITS, themes: THEMES, languages: LANGUAGES, publicUrl: config.publicUrl,
    version: config.version, revision: config.revision,
  });
});

// ---------- quizzes ----------
const loadAccessible = (req, res) => {
  const row = getQuizRow(req.params.id);
  if (!canAccessQuiz(req.user, row)) { res.status(404).json({ error: 'not_found' }); return null; }
  return row;
};

api.get('/quizzes', (req, res) => res.json({ quizzes: listQuizzes(req.user) }));

api.post('/quizzes', (req, res) => {
  const data = sanitizeQuizInput(req.body);
  if (!data.questions.length) {
    data.questions.push({ type: 'choice', text: '', image: null, timeLimit: getSettings().defaultTimeLimit, points: 'standard',
      answers: [0, 1, 2, 3].map(() => ({ text: '', correct: false })) });
  }
  const id = createQuiz(req.user.id, data);
  res.status(201).json({ quiz: loadQuiz(id) });
});

api.get('/quizzes/:id', (req, res) => {
  if (!loadAccessible(req, res)) return;
  const quiz = loadQuiz(req.params.id);
  res.json({ quiz, issues: quizIssues(quiz) });
});

api.put('/quizzes/:id', (req, res) => {
  const row = loadAccessible(req, res);
  if (!row) return;
  const data = sanitizeQuizInput(req.body);
  updateQuiz(row.id, data);
  const quiz = loadQuiz(row.id);
  res.json({ quiz, issues: quizIssues(quiz) });
});

api.post('/quizzes/:id/duplicate', (req, res) => {
  if (!loadAccessible(req, res)) return;
  const q = loadQuiz(req.params.id);
  const id = createQuiz(req.user.id, { ...q, title: `${q.title} (2)`.slice(0, LIMITS.title) });
  res.status(201).json({ quiz: loadQuiz(id) });
});

api.delete('/quizzes/:id', (req, res) => {
  const row = loadAccessible(req, res);
  if (!row) return;
  deleteQuiz(row.id);
  res.json({ ok: true });
});

// ---------- uploads ----------
api.post('/uploads', uploadLimiter, (req, res) => {
  uploadMiddleware(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'upload_failed' });
    if (!req.file) return res.status(400).json({ error: 'no_file' });
    const url = saveImage(req.file.buffer);
    if (!url) return res.status(400).json({ error: 'unsupported_image' });
    res.status(201).json({ url });
  });
});

// ---------- games ----------
function baseUrlFor(req) {
  if (config.publicUrl) return config.publicUrl;
  return `${req.protocol}://${req.get('host')}`;
}

api.post('/games', async (req, res) => {
  const row = getQuizRow(req.body?.quizId);
  if (!canAccessQuiz(req.user, row)) return res.status(404).json({ error: 'not_found' });
  const quiz = loadQuiz(row.id);
  const issues = quizIssues(quiz);
  if (issues.length) return res.status(400).json({ error: 'quiz_incomplete', issues });
  const host = { name: req.user.displayName || req.user.username, avatar: req.user.avatar || null };
  const game = await createGame({ quiz, hostUserId: req.user.id, host, baseUrl: baseUrlFor(req) });
  res.status(201).json({ gameId: game.id, pin: game.pin });
});

api.get('/games/active', (req, res) => res.json({ games: activeGamesForHost(req.user.id) }));

api.get('/games/history', (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const rows = db.prepare(`
    SELECT g.id, g.quiz_title, g.player_count, g.results, g.started_at, g.ended_at, u.display_name AS host_name
    FROM games g LEFT JOIN users u ON u.id = g.host_id
    WHERE g.ended_at IS NOT NULL ${isAdmin ? '' : 'AND g.host_id = ?'}
    ORDER BY g.started_at DESC LIMIT 100`).all(...(isAdmin ? [] : [req.user.id]));
  res.json({
    games: rows.map((r) => ({
      id: r.id, quizTitle: r.quiz_title, playerCount: r.player_count, results: JSON.parse(r.results),
      startedAt: r.started_at, endedAt: r.ended_at, hostName: r.host_name,
    })),
  });
});

// ---------- settings (admin) ----------
api.get('/settings', (_req, res) => res.json({ settings: getSettings() }));

api.put('/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  const out = {};
  if (typeof b.appName === 'string') out.appName = b.appName.trim().slice(0, 40) || DEFAULT_SETTINGS.appName;
  if (LANGUAGES.includes(b.language)) out.language = b.language;
  if (THEMES.includes(b.theme)) out.theme = b.theme;
  if (TIME_LIMITS.includes(Number(b.defaultTimeLimit))) out.defaultTimeLimit = Number(b.defaultTimeLimit);
  if ([0, 1, 2, 3, 5].includes(Number(b.showLeaderboardEvery))) out.showLeaderboardEvery = Number(b.showLeaderboardEvery);
  for (const k of ['streakBonus', 'autoAdvanceWhenAllAnswered', 'sounds', 'showAppName']) if (typeof b[k] === 'boolean') out[k] = b[k];
  if ('logo' in b) {
    // Only images uploaded to this server; null restores the built-in logo.
    const logo = b.logo === null ? null : sanitizeImageRef(b.logo);
    if (b.logo !== null && !logo) return res.status(400).json({ error: 'unsupported_image' });
    out.logo = logo;
  }
  res.json({ settings: saveSettings(out) });
});

// ---------- server health (admin) ----------
api.get('/admin/stats', requireAdmin, (_req, res) => res.json(serverStats({ version: config.version })));

api.get('/admin/status', requireAdmin, (req, res) => {
  const since = Number(req.query.since) || 0;
  const latestTest = db.prepare('SELECT MAX(id) AS id FROM loadtests').get().id || 0;
  res.json({ ...statusSince(since), version: config.version, games: allActiveGames(), latestLoadtest: latestTest });
});

// ---------- load test results (sent by tools/loadtest.mjs) ----------
const num = (v, max = 1e9) => (Number.isFinite(Number(v)) ? Math.min(Math.max(Number(v), 0), max) : null);
const label = (v) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 80);

/** Keep only known fields with sane values: the summary is shown to every administrator. */
function sanitizeLoadtest(b) {
  const lat = {};
  for (const [k, v] of Object.entries(b?.latencies || {}).slice(0, 20)) {
    lat[label(k)] = { p50: num(v?.p50), p95: num(v?.p95), p99: num(v?.p99), max: num(v?.max), count: num(v?.count) };
  }
  const errors = {};
  for (const [k, v] of Object.entries(b?.errors || {}).slice(0, 20)) errors[label(k)] = num(v);
  const s = b?.server || {};
  return {
    playersRequested: num(b?.playersRequested, 100000),
    playersJoined: num(b?.playersJoined, 100000),
    questions: num(b?.questions, 1000),
    transport: ['auto', 'websocket', 'polling'].includes(b?.transport) ? b.transport : 'auto',
    durationS: num(b?.durationS),
    rttMs: num(b?.rttMs, 60000),
    disconnects: num(b?.disconnects),
    passed: b?.passed === true,
    latencies: lat,
    errors,
    server: {
      cpuPeak: num(s.cpuPeak), rssStartMB: num(s.rssStartMB), rssPeakMB: num(s.rssPeakMB),
      loopP99Peak: num(s.loopP99Peak), loopMaxPeak: num(s.loopMaxPeak),
    },
  };
}

api.get('/admin/loadtests', requireAdmin, (_req, res) => {
  const rows = db.prepare(`SELECT l.id, l.summary, l.created_at, u.display_name, u.username FROM loadtests l
    LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 50`).all();
  res.json({ loadtests: rows.map((r) => ({ id: r.id, createdAt: r.created_at, by: r.display_name || r.username || null, ...JSON.parse(r.summary) })) });
});

api.post('/admin/loadtests', requireAdmin, (req, res) => {
  const summary = sanitizeLoadtest(req.body);
  const r = db.prepare('INSERT INTO loadtests(user_id, summary, created_at) VALUES (?, ?, ?)').run(req.user.id, JSON.stringify(summary), now());
  // keep the most recent 100
  db.prepare('DELETE FROM loadtests WHERE id NOT IN (SELECT id FROM loadtests ORDER BY id DESC LIMIT 100)').run();
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

api.delete('/admin/loadtests/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM loadtests WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- users (admin) ----------
api.get('/users', requireAdmin, (_req, res) => {
  const users = db.prepare('SELECT id, username, display_name, role, avatar, created_at FROM users ORDER BY created_at').all();
  res.json({ users: users.map((u) => ({ ...publicUser(u), createdAt: u.created_at })) });
});

api.post('/users', requireAdmin, (req, res) => {
  const { username, displayName, password, role } = req.body || {};
  if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(username)) return res.status(400).json({ error: 'username_invalid' });
  const weak = validatePasswordStrength(password);
  if (weak) return res.status(400).json({ error: weak });
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return res.status(409).json({ error: 'username_taken' });
  const r = db.prepare('INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(username, String(displayName || '').trim().slice(0, 40), hashPassword(password), role === 'admin' ? 'admin' : 'host', now());
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

api.delete('/users/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return res.status(400).json({ error: 'cannot_delete_self' });
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

api.use((_req, res) => res.status(404).json({ error: 'not_found' }));
