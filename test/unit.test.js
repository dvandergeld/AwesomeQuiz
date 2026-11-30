import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-unit-'));

const { scoreFor, sanitizeNickname } = await import('../src/game/Game.js');
const { sanitizeQuizInput, quizIssues } = await import('../src/quizzes.js');
const { detectImageType, sanitizeImageRef } = await import('../src/uploads.js');
const { hashPassword, verifyPassword } = await import('../src/auth.js');

test('speed-based scoring', () => {
  const base = { correct: true, limitMs: 20000, pointsMode: 'standard', streak: 1, streakBonus: true };
  assert.equal(scoreFor({ ...base, elapsedMs: 0 }).points, 1000);
  assert.equal(scoreFor({ ...base, elapsedMs: 20000 }).points, 500);
  assert.equal(scoreFor({ ...base, elapsedMs: 10000 }).points, 750);
  assert.equal(scoreFor({ ...base, elapsedMs: 0, pointsMode: 'double' }).points, 2000);
  assert.equal(scoreFor({ ...base, elapsedMs: 0, pointsMode: 'none' }).points, 0);
  assert.equal(scoreFor({ ...base, correct: false, elapsedMs: 0 }).points, 0);
  assert.equal(scoreFor({ ...base, elapsedMs: 0, streak: 3 }).bonus, 200);
  assert.equal(scoreFor({ ...base, elapsedMs: 0, streak: 30 }).bonus, 500);
  assert.equal(scoreFor({ ...base, elapsedMs: 0, streak: 3, streakBonus: false }).bonus, 0);
});

test('nickname sanitising', () => {
  assert.equal(sanitizeNickname('  Lisa  '), 'Lisa');
  assert.equal(sanitizeNickname('a‮b\u0000c'), 'abc');
  assert.equal(sanitizeNickname('x'.repeat(50)).length, 16);
  assert.equal(sanitizeNickname(42), '');
});

test('quiz sanitising and completeness', () => {
  const q = sanitizeQuizInput({
    title: 'T', questions: [
      { type: 'choice', text: 'Q', timeLimit: 999, points: 'evil', image: '../../etc/passwd', answers: [{ text: 'a', correct: true }, { text: 'b' }, {}, {}, {}, {}] },
      { type: 'truefalse', text: 'S', answers: [{ correct: true }, { correct: true }] },
    ],
  });
  assert.equal(q.questions[0].timeLimit, 20);
  assert.equal(q.questions[0].points, 'standard');
  assert.equal(q.questions[0].image, null);
  assert.equal(q.questions[0].answers.length, 4);
  assert.deepEqual(q.questions[1].answers.map((a) => a.correct), [true, false]);
  assert.deepEqual(quizIssues(q), []);
  const broken = sanitizeQuizInput({ title: '', questions: [{ type: 'choice', text: '', answers: [{ text: 'a' }] }] });
  const codes = quizIssues(broken).map((i) => i.code);
  assert.ok(codes.includes('missing_title'));
  assert.ok(codes.includes('missing_question_text'));
  assert.ok(codes.includes('missing_correct_answer'));
  assert.ok(codes.includes('too_few_answers'));
});

test('image detection uses magic bytes', () => {
  assert.equal(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'png');
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'jpg');
  assert.equal(detectImageType(Buffer.from('<svg onload=alert(1)></svg>')), null);
  assert.equal(sanitizeImageRef('https://evil.example/x.png'), null);
  assert.equal(sanitizeImageRef('/uploads/../../secret.png'), null);
});

test('password hashing', () => {
  const h = hashPassword('correct horse battery');
  assert.ok(verifyPassword('correct horse battery', h));
  assert.ok(!verifyPassword('wrong', h));
  assert.ok(!verifyPassword('x', 'garbage'));
});

test('intermission slides', () => {
  const q = sanitizeQuizInput({
    title: 'T', questions: [
      { type: 'slide', text: 'Ronde 1', body: 'Sport', points: 'double', answers: [{ text: 'x', correct: true }] },
      { type: 'truefalse', text: 'S', answers: [{ correct: true }, { correct: false }] },
      { type: 'slide', text: '', image: null },
    ],
  });
  assert.equal(q.questions[0].type, 'slide');
  assert.equal(q.questions[0].body, 'Sport');
  assert.deepEqual(q.questions[0].answers, []);
  assert.equal(q.questions[0].points, 'none');
  // An empty slide is reported with its list position; a quiz needs at least one real question.
  assert.deepEqual(quizIssues(q), [{ code: 'missing_slide_content', question: 3 }]);
  const onlySlides = sanitizeQuizInput({ title: 'T', questions: [{ type: 'slide', text: 'Hallo' }] });
  assert.deepEqual(quizIssues(onlySlides).map((i) => i.code), ['no_questions']);
});

test('default settings: English and the yellow/black theme is available', async () => {
  const { DEFAULT_SETTINGS, THEMES } = await import('../src/db.js');
  assert.equal(DEFAULT_SETTINGS.language, 'en');
  assert.ok(THEMES.includes('bee'));
});
