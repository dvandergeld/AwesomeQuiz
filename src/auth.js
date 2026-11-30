import crypto from 'node:crypto';
import { db, now } from './db.js';
import { config } from './config.js';

export const SESSION_COOKIE = config.cookieSecure === true ? '__Host-aq_session' : 'aq_session';

// ---------- password hashing (scrypt, built into Node) ----------
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEYLEN = 64;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, saltB64, hashB64] = stored.split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// A dummy hash used to keep timing constant when a username does not exist.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

export function validatePasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'password_too_short';
  if (pw.length > 200) return 'password_too_long';
  return null;
}

// ---------- login with lockout ----------
// Two layers, so an attacker cannot lock the real user out (denial of service):
//  1. per account + IP address: 5 failures -> that IP is blocked for that account for 15 minutes;
//  2. per account (all IPs together): 50 failures -> account locked for 15 minutes, which slows
//     brute force attempts spread over many IP addresses.
const MAX_FAILED_PER_IP = 5;
const MAX_FAILED_GLOBAL = 50;
const LOCK_MS = 15 * 60 * 1000;
const ipFailures = new Map(); // `${userId}|${ip}` -> { count, lockedUntil, last }

setInterval(() => {
  const t = now();
  for (const [k, v] of ipFailures) if (v.lockedUntil < t && t - v.last > LOCK_MS) ipFailures.delete(k);
}, 60 * 1000).unref();

export function attemptLogin(username, password, ip = '') {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());
  if (!user) {
    verifyPassword(String(password || ''), DUMMY_HASH);
    return { ok: false, error: 'invalid_credentials' };
  }
  const key = `${user.id}|${ip}`;
  const entry = ipFailures.get(key);
  const lockedUntil = Math.max(user.locked_until, entry?.lockedUntil || 0);
  if (lockedUntil > now()) {
    return { ok: false, error: 'account_locked', retryAfter: Math.ceil((lockedUntil - now()) / 1000) };
  }
  if (!verifyPassword(String(password || ''), user.password_hash)) {
    const lockExpired = entry && entry.lockedUntil !== 0 && entry.lockedUntil <= now();
    const e = !entry || lockExpired ? { count: 0, lockedUntil: 0 } : entry;
    e.count += 1;
    e.last = now();
    if (e.count >= MAX_FAILED_PER_IP) { e.lockedUntil = now() + LOCK_MS; e.count = 0; }
    ipFailures.set(key, e);
    const failed = user.failed_logins + 1;
    const globalLock = failed >= MAX_FAILED_GLOBAL ? now() + LOCK_MS : 0;
    db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').run(globalLock ? 0 : failed, globalLock, user.id);
    return { ok: false, error: e.lockedUntil || globalLock ? 'account_locked' : 'invalid_credentials' };
  }
  ipFailures.delete(key);
  db.prepare('UPDATE users SET failed_logins = 0, locked_until = 0 WHERE id = ?').run(user.id);
  return { ok: true, user };
}

// ---------- sessions ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ttl = config.sessionTtlHours * 3600 * 1000;
  db.prepare('INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, now() + ttl, now());
  return { token, maxAge: ttl };
}

export function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function destroyUserSessions(userId, exceptToken) {
  if (exceptToken) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(exceptToken));
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function userFromToken(token) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.role, u.avatar, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?`).get(sha256(token));
  if (!row) return null;
  if (row.expires_at < now()) { destroySession(token); return null; }
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role, avatar: row.avatar };
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

export function sessionCookieOptions(maxAge, req) {
  return {
    httpOnly: true,
    secure: config.cookieSecure === true || (config.cookieSecure === 'auto' && !!req?.secure),
    sameSite: 'strict',
    path: '/',
    ...(maxAge ? { maxAge } : {}),
  };
}

// ---------- express middleware ----------
export function loadUser(req, _res, next) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  req.sessionToken = token;
  req.user = userFromToken(token);
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
  next();
}

// ---------- bootstrap ----------
export function ensureInitialAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return;
  let { username, password } = config.initialAdmin;
  let generated = false;
  if (!password || validatePasswordStrength(password)) {
    if (password) console.warn('[awesomequiz] ADMIN_PASSWORD is too short (min 10 chars); generating a random one.');
    password = crypto.randomBytes(12).toString('base64url');
    generated = true;
  }
  db.prepare('INSERT INTO users(username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(username, 'Quizmaster', hashPassword(password), 'admin', now());
  console.log('==============================================================');
  console.log(`[awesomequiz] Initial admin account created: ${username}`);
  if (generated) console.log(`[awesomequiz] Generated password: ${password}`);
  console.log('[awesomequiz] Change this password after your first login.');
  console.log('==============================================================');
}
