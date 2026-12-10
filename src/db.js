import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.uploadDir, { recursive: true });

export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'host' CHECK (role IN ('admin','host')),
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS quizzes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  theme TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('choice','truefalse','slide')),
  text TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  image TEXT,
  time_limit INTEGER NOT NULL DEFAULT 20,
  points TEXT NOT NULL DEFAULT 'standard' CHECK (points IN ('standard','double','none')),
  answers TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_questions_quiz ON questions(quiz_id, position);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS loadtests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  quiz_id INTEGER REFERENCES quizzes(id) ON DELETE SET NULL,
  quiz_title TEXT NOT NULL,
  host_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  player_count INTEGER NOT NULL DEFAULT 0,
  results TEXT NOT NULL DEFAULT '[]',
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);
`);

// ---------- migrations for existing databases ----------
const quizColumns = db.prepare('PRAGMA table_info(quizzes)').all().map((c) => c.name);
if (!quizColumns.includes('language')) db.exec('ALTER TABLE quizzes ADD COLUMN language TEXT');
if (!quizColumns.includes('show_host')) db.exec('ALTER TABLE quizzes ADD COLUMN show_host INTEGER NOT NULL DEFAULT 0');
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColumns.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');

// Intermission slides need a wider type CHECK and a body column. SQLite cannot alter a CHECK
// constraint, so older databases get their questions table rebuilt once.
const questionsSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'questions'").get().sql;
if (!questionsSql.includes("'slide'")) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS questions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('choice','truefalse','slide')),
  text TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  image TEXT,
  time_limit INTEGER NOT NULL DEFAULT 20,
  points TEXT NOT NULL DEFAULT 'standard' CHECK (points IN ('standard','double','none')),
  answers TEXT NOT NULL DEFAULT '[]'
);`);
    db.exec(`INSERT INTO questions_new(id, quiz_id, position, type, text, image, time_limit, points, answers)
             SELECT id, quiz_id, position, type, text, image, time_limit, points, answers FROM questions`);
    db.exec('DROP TABLE questions');
    db.exec('ALTER TABLE questions_new RENAME TO questions');
    db.exec('CREATE INDEX IF NOT EXISTS idx_questions_quiz ON questions(quiz_id, position)');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const now = () => Date.now();

/** Run fn inside a transaction. */
export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---------- settings ----------
export const DEFAULT_SETTINGS = {
  appName: 'AwesomeQuiz',
  language: 'en', // English by default; switch to Dutch under Settings
  theme: 'aurora',
  defaultTimeLimit: 20,
  showLeaderboardEvery: 1, // 0 = never (only at end)
  streakBonus: true,
  autoAdvanceWhenAllAnswered: true,
  sounds: true,
  logo: null, // custom logo (uploaded image), null = built-in logo
  showAppName: true, // show the app name next to a custom logo
};

export const THEMES = ['aurora', 'ocean', 'sunset', 'forest', 'midnight', 'bee'];
export const LANGUAGES = ['nl', 'en'];

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in DEFAULT_SETTINGS) {
      try { s[r.key] = JSON.parse(r.value); } catch { /* ignore */ }
    }
  }
  return s;
}

export function saveSettings(partial) {
  const stmt = db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(() => {
    for (const [k, v] of Object.entries(partial)) stmt.run(k, JSON.stringify(v));
  });
  return getSettings();
}
