import { db, now, tx, THEMES, LANGUAGES } from './db.js';
import { sanitizeImageRef } from './uploads.js';

export const TIME_LIMITS = [5, 10, 20, 30, 45, 60, 90, 120, 180, 240];
export const POINTS = ['standard', 'double', 'none'];
export const LIMITS = { title: 120, description: 500, question: 300, answer: 120, questions: 100, answers: 4, body: 600 };
export const TYPES = ['choice', 'truefalse', 'slide'];

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, max) : '');

/** Structural sanitising. Drafts may be incomplete; see quizIssues() for completeness. */
export function sanitizeQuizInput(input) {
  const q = input && typeof input === 'object' ? input : {};
  const questions = Array.isArray(q.questions) ? q.questions.slice(0, LIMITS.questions) : [];
  return {
    title: str(q.title, LIMITS.title).trim(),
    description: str(q.description, LIMITS.description),
    theme: THEMES.includes(q.theme) ? q.theme : null,
    language: LANGUAGES.includes(q.language) ? q.language : null, // null = app default
    showHost: q.showHost === true,
    coverImage: sanitizeImageRef(q.coverImage),
    questions: questions.map(sanitizeQuestion),
  };
}

function sanitizeQuestion(input) {
  const q = input && typeof input === 'object' ? input : {};
  const type = TYPES.includes(q.type) ? q.type : 'choice';
  if (type === 'slide') {
    // Intermission screen (e.g. to announce a round): title, optional text and image, no answers.
    return {
      type, text: str(q.text, LIMITS.question), body: str(q.body, LIMITS.body), image: sanitizeImageRef(q.image),
      timeLimit: 20, points: 'none', answers: [],
    };
  }
  let answers = Array.isArray(q.answers) ? q.answers.slice(0, LIMITS.answers) : [];
  answers = answers.map((a) => ({ text: str(a?.text, LIMITS.answer), correct: a?.correct === true }));
  if (type === 'truefalse') {
    const trueCorrect = answers[0]?.correct === true;
    const falseCorrect = !trueCorrect && answers[1]?.correct === true;
    answers = [{ text: '', correct: trueCorrect }, { text: '', correct: falseCorrect }];
  } else {
    while (answers.length < 2) answers.push({ text: '', correct: false });
  }
  const tl = Number(q.timeLimit);
  return {
    type,
    text: str(q.text, LIMITS.question),
    body: '',
    image: sanitizeImageRef(q.image),
    timeLimit: TIME_LIMITS.includes(tl) ? tl : 20,
    points: POINTS.includes(q.points) ? q.points : 'standard',
    answers,
  };
}

/** Returns a list of problems that prevent a quiz from being played. */
export function quizIssues(quiz) {
  const issues = [];
  if (!quiz.title) issues.push({ code: 'missing_title' });
  if (!quiz.questions.some((q) => q.type !== 'slide')) issues.push({ code: 'no_questions' });
  let number = 0;
  quiz.questions.forEach((q, i) => {
    // `question` = position in the list (for navigation), `n` = question number as players see it.
    const question = i + 1;
    if (q.type === 'slide') {
      if (!q.text.trim() && !q.image) issues.push({ code: 'missing_slide_content', question });
      return;
    }
    number += 1;
    const n = number;
    if (!q.text.trim() && !q.image) issues.push({ code: 'missing_question_text', question, n });
    if (!q.answers.some((a) => a.correct)) issues.push({ code: 'missing_correct_answer', question, n });
    if (q.type === 'choice') {
      const filled = q.answers.filter((a) => a.text.trim());
      if (filled.length < 2) issues.push({ code: 'too_few_answers', question, n });
      if (q.answers.some((a) => a.correct && !a.text.trim())) issues.push({ code: 'empty_correct_answer', question, n });
    }
  });
  return issues;
}

// ---------- persistence ----------
function rowToQuestion(r) {
  return {
    id: r.id, type: r.type, text: r.text, body: r.body, image: r.image, timeLimit: r.time_limit, points: r.points,
    answers: JSON.parse(r.answers),
  };
}

export function canAccessQuiz(user, quizRow) {
  return !!quizRow && (quizRow.owner_id === user.id || user.role === 'admin');
}

export function getQuizRow(id) {
  return db.prepare('SELECT * FROM quizzes WHERE id = ?').get(Number(id));
}

export function loadQuiz(id) {
  const row = getQuizRow(id);
  if (!row) return null;
  const questions = db.prepare('SELECT * FROM questions WHERE quiz_id = ? ORDER BY position').all(row.id).map(rowToQuestion);
  return {
    id: row.id, ownerId: row.owner_id, title: row.title, description: row.description, theme: row.theme, language: row.language, showHost: row.show_host === 1,
    coverImage: row.cover_image, createdAt: row.created_at, updatedAt: row.updated_at, questions,
  };
}

export function listQuizzes(user) {
  const sql = `
    SELECT q.id, q.title, q.description, q.cover_image, q.language, q.updated_at, q.owner_id, u.display_name AS owner_name,
      (SELECT COUNT(*) FROM questions WHERE quiz_id = q.id AND type != 'slide') AS question_count,
      (SELECT image FROM questions WHERE quiz_id = q.id AND image IS NOT NULL ORDER BY position LIMIT 1) AS first_image,
      (SELECT COUNT(*) FROM games WHERE quiz_id = q.id) AS play_count
    FROM quizzes q JOIN users u ON u.id = q.owner_id
    ${user.role === 'admin' ? '' : 'WHERE q.owner_id = ?'}
    ORDER BY q.updated_at DESC`;
  const rows = user.role === 'admin' ? db.prepare(sql).all() : db.prepare(sql).all(user.id);
  return rows.map((r) => ({
    id: r.id, title: r.title, description: r.description, coverImage: r.cover_image || r.first_image,
    updatedAt: r.updated_at, questionCount: r.question_count, playCount: r.play_count,
    ownerName: r.owner_name, mine: r.owner_id === user.id, language: r.language,
  }));
}

function writeQuestions(quizId, questions) {
  db.prepare('DELETE FROM questions WHERE quiz_id = ?').run(quizId);
  const ins = db.prepare('INSERT INTO questions(quiz_id, position, type, text, body, image, time_limit, points, answers) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  questions.forEach((q, i) => ins.run(quizId, i, q.type, q.text, q.body || '', q.image, q.timeLimit, q.points, JSON.stringify(q.answers)));
}

export function createQuiz(ownerId, data) {
  return tx(() => {
    const t = now();
    const r = db.prepare('INSERT INTO quizzes(owner_id, title, description, cover_image, theme, language, show_host, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(ownerId, data.title || 'Untitled quiz', data.description, data.coverImage, data.theme, data.language ?? null, data.showHost ? 1 : 0, t, t);
    const id = Number(r.lastInsertRowid);
    writeQuestions(id, data.questions);
    return id;
  });
}

export function updateQuiz(id, data) {
  tx(() => {
    db.prepare('UPDATE quizzes SET title = ?, description = ?, cover_image = ?, theme = ?, language = ?, show_host = ?, updated_at = ? WHERE id = ?')
      .run(data.title || 'Untitled quiz', data.description, data.coverImage, data.theme, data.language ?? null, data.showHost ? 1 : 0, now(), id);
    writeQuestions(id, data.questions);
  });
}

export function deleteQuiz(id) {
  db.prepare('DELETE FROM quizzes WHERE id = ?').run(id);
}
