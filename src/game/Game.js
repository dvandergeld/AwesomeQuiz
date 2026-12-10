import crypto from 'node:crypto';
import { db, now } from '../db.js';

export const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐧', '🐨', '🐯', '🐵', '🦉', '🐳', '🦖', '🐝', '🦩', '🐢', '🦔', '🐰', '🐻', '🦜', '🐬', '🦦', '🐌', '🦋'];
const INTRO_MS = 5000;
const NICK_MAX = 16;

export function sanitizeNickname(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NICK_MAX)
    .trim();
}

/**
 * Score for a correct answer: between 50% and 100% of the base points, depending on speed.
 * Answering instantly gives the full base; answering at the buzzer gives half.
 */
export function scoreFor({ correct, elapsedMs, limitMs, pointsMode, streak, streakBonus }) {
  if (!correct) return { points: 0, bonus: 0 };
  const base = pointsMode === 'double' ? 2000 : pointsMode === 'none' ? 0 : 1000;
  if (!base) return { points: 0, bonus: 0 };
  const frac = Math.min(Math.max(elapsedMs / limitMs, 0), 1);
  const points = Math.round(base * (1 - frac / 2));
  const bonus = streakBonus ? Math.min(Math.max(streak - 1, 0), 5) * 100 : 0;
  return { points, bonus };
}

export class Game {
  constructor({ id, pin, quiz, hostUserId, host, settings, joinUrl, qrDataUri, emitter }) {
    this.id = id;
    this.pin = pin;
    this.quiz = quiz;
    this.hostUserId = hostUserId;
    this.host = host || null; // { name, avatar } of the quiz master presenting
    this.settings = settings;
    this.joinUrl = joinUrl;
    this.qrDataUri = qrDataUri;
    this.emit = emitter; // { toHost(view), toPlayer(socketId, view), disconnectPlayer(socketId, reason) }
    this.players = new Map();
    this.state = 'lobby';
    this.locked = false;
    this.qIndex = -1;
    this.answers = new Map(); // playerId -> { index, elapsedMs }
    this.phaseEndsAt = 0;
    this.timer = null;
    this.createdAt = now();
    this.lastActivity = now();
    this.prevRanks = new Map();
    this.persisted = false;

    db.prepare('INSERT INTO games(id, quiz_id, quiz_title, host_id, started_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, quiz.id, quiz.title, hostUserId, now());
  }

  /** Language shown on the presenter screen and phones: quiz override, else app default. */
  get language() { return this.quiz.language || this.settings.language; }

  /** Current item: a question or an intermission slide. */
  get question() { return this.quiz.questions[this.qIndex]; }
  /** Number of real questions (intermission slides are not counted). */
  get total() { return this.quiz.questions.filter((q) => q.type !== 'slide').length; }
  /** True when the current item is the last item of the quiz. */
  get isLast() { return this.qIndex >= this.quiz.questions.length - 1; }
  /** 1-based number of the current question as players see it ("question 3 of 10"). */
  get questionNumber() { return this.quiz.questions.slice(0, this.qIndex + 1).filter((q) => q.type !== 'slide').length; }

  touch() { this.lastActivity = now(); }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  schedule(ms, fn) {
    this.clearTimer();
    this.phaseEndsAt = now() + ms;
    this.timer = setTimeout(() => { this.timer = null; fn(); }, ms);
  }

  remaining() { return Math.max(0, this.phaseEndsAt - now()); }

  // ---------- players ----------
  addPlayer(nicknameRaw, socketId) {
    if (this.state === 'podium' || this.state === 'ended') return { error: 'game_over' };
    if (this.locked) return { error: 'game_locked' };
    if (this.players.size >= this.settings.maxPlayers) return { error: 'game_full' };
    const nickname = sanitizeNickname(nicknameRaw);
    if (nickname.length < 1) return { error: 'nickname_invalid' };
    const lower = nickname.toLocaleLowerCase();
    for (const p of this.players.values()) if (p.nickname.toLocaleLowerCase() === lower) return { error: 'nickname_taken' };
    const used = new Set([...this.players.values()].map((p) => p.avatar));
    const free = AVATARS.filter((a) => !used.has(a));
    const avatar = (free.length ? free : AVATARS)[crypto.randomInt((free.length ? free : AVATARS).length)];
    const player = {
      id: crypto.randomBytes(8).toString('hex'),
      token: crypto.randomBytes(24).toString('base64url'),
      nickname, avatar, score: 0, streak: 0, socketId, connected: true,
      last: null, // { correct, points, bonus, index }
      correctCount: 0,
      joinedAt: now(),
    };
    this.players.set(player.id, player);
    this.touch();
    // Only the presenter needs to know; telling every player about every join is O(n²) messages.
    this.queueHostUpdate();
    return { player };
  }

  findByToken(token) {
    if (typeof token !== 'string') return null;
    for (const p of this.players.values()) {
      if (p.token.length === token.length && crypto.timingSafeEqual(Buffer.from(p.token), Buffer.from(token))) return p;
    }
    return null;
  }

  reconnect(player, socketId) {
    if (player.socketId && player.socketId !== socketId) this.emit.disconnectPlayer(player.socketId, 'replaced');
    player.socketId = socketId;
    player.connected = true;
    this.touch();
    this.queueHostUpdate();
    this.sendToPlayer(player);
  }

  markDisconnected(socketId) {
    for (const p of this.players.values()) {
      if (p.socketId === socketId) {
        p.connected = false;
        this.queueHostUpdate();
      }
    }
  }

  shuffleAvatar(player) {
    if (this.state !== 'lobby') return;
    const used = new Set([...this.players.values()].map((p) => p.avatar));
    const free = AVATARS.filter((a) => !used.has(a));
    if (!free.length) return;
    player.avatar = free[crypto.randomInt(free.length)];
    this.sendToPlayer(player);
    this.queueHostUpdate();
  }

  kick(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    this.players.delete(playerId);
    this.answers.delete(playerId);
    if (p.socketId) this.emit.disconnectPlayer(p.socketId, 'kicked');
    this.queueHostUpdate();
  }

  // ---------- flow ----------
  next() {
    this.touch();
    switch (this.state) {
      case 'lobby':
        if (this.players.size === 0) return { error: 'no_players' };
        return this.startItem(0);
      case 'intro':
        return this.openAnswers();
      case 'question':
        return this.reveal();
      case 'reveal': {
        const every = Number(this.settings.showLeaderboardEvery) || 0;
        if (this.isLast) return this.podium();
        if (every > 0 && this.questionNumber % every === 0) return this.leaderboard();
        return this.startItem(this.qIndex + 1);
      }
      case 'leaderboard':
      case 'slide':
        return this.isLast ? this.podium() : this.startItem(this.qIndex + 1);
      default:
        return { error: 'invalid_state' };
    }
  }

  startItem(index) {
    if (this.quiz.questions[index]?.type !== 'slide') return this.startQuestion(index);
    // Intermission slide: stays on screen until the quiz master continues.
    this.clearTimer();
    this.qIndex = index;
    this.phaseEndsAt = 0;
    this.state = 'slide';
    this.broadcast();
    return { ok: true };
  }

  startQuestion(index) {
    this.qIndex = index;
    // Rank movement only makes sense once scores exist.
    this.prevRanks = this.questionNumber === 1 ? new Map() : new Map(this.ranking().map((p, i) => [p.id, i + 1]));
    this.answers.clear();
    for (const p of this.players.values()) p.last = null;
    this.state = 'intro';
    this.schedule(INTRO_MS, () => this.openAnswers());
    this.broadcast();
    return { ok: true };
  }

  openAnswers() {
    if (this.state !== 'intro') return { error: 'invalid_state' };
    this.state = 'question';
    this.questionStartedAt = now();
    this.schedule(this.question.timeLimit * 1000, () => this.reveal());
    this.broadcast();
    return { ok: true };
  }

  answer(player, index) {
    if (this.state !== 'question') return { error: 'not_accepting' };
    if (this.answers.has(player.id)) return { error: 'already_answered' };
    const q = this.question;
    if (!Number.isInteger(index) || index < 0 || index >= q.answers.length) return { error: 'invalid_answer' };
    if (q.type === 'choice' && !q.answers[index].text.trim()) return { error: 'invalid_answer' };
    const elapsedMs = Math.min(now() - this.questionStartedAt, q.timeLimit * 1000);
    this.answers.set(player.id, { index, elapsedMs });
    this.touch();
    this.sendToPlayer(player);
    this.queueHostUpdate();
    if (this.settings.autoAdvanceWhenAllAnswered) {
      const active = [...this.players.values()].filter((p) => p.connected);
      if (active.length > 0 && active.every((p) => this.answers.has(p.id))) {
        // Short pause so the last player sees "answer locked in" before the reveal.
        this.schedule(600, () => this.reveal());
      }
    }
    return { ok: true };
  }

  reveal() {
    if (this.state !== 'question') return { error: 'invalid_state' };
    this.clearTimer();
    const q = this.question;
    const limitMs = q.timeLimit * 1000;
    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      const correct = !!a && q.answers[a.index]?.correct === true;
      if (correct) p.streak += 1; else p.streak = 0;
      const { points, bonus } = scoreFor({
        correct, elapsedMs: a?.elapsedMs ?? limitMs, limitMs, pointsMode: q.points,
        streak: p.streak, streakBonus: this.settings.streakBonus,
      });
      p.score += points + bonus;
      if (correct) p.correctCount += 1;
      p.last = { answered: !!a, index: a?.index ?? null, correct, points, bonus };
    }
    this.state = 'reveal';
    this.phaseEndsAt = 0;
    this.broadcast();
    return { ok: true };
  }

  leaderboard() {
    this.state = 'leaderboard';
    this.broadcast();
    return { ok: true };
  }

  podium() {
    this.clearTimer();
    this.state = 'podium';
    this.persist();
    this.broadcast();
    return { ok: true };
  }

  end() {
    this.clearTimer();
    if (this.hostTimer) { clearTimeout(this.hostTimer); this.hostTimer = null; }
    if (!this.persisted && this.qIndex >= 0) this.persist();
    this.state = 'ended';
    this.broadcast();
    for (const p of this.players.values()) if (p.socketId) this.emit.disconnectPlayer(p.socketId, 'ended');
  }

  persist() {
    const results = this.ranking().map((p, i) => ({
      rank: i + 1, nickname: p.nickname, avatar: p.avatar, score: p.score, correct: p.correctCount,
    }));
    db.prepare('UPDATE games SET player_count = ?, results = ?, ended_at = ? WHERE id = ?')
      .run(this.players.size, JSON.stringify(results), now(), this.id);
    this.persisted = true;
  }

  // ---------- views ----------
  ranking() {
    return [...this.players.values()].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  }

  publicQuestion(includeAnswers) {
    const q = this.question;
    if (!q) return null;
    return {
      index: this.questionNumber - 1,
      total: this.total,
      type: q.type,
      text: q.text,
      image: q.image,
      timeLimit: q.timeLimit,
      points: q.points,
      answerCount: q.answers.length,
      answers: includeAnswers ? q.answers.map((a) => ({ text: a.text, empty: q.type === 'choice' && !a.text.trim() })) : null,
    };
  }

  slideView() {
    const q = this.question;
    return { pos: this.qIndex, title: q.text, body: q.body || '', image: q.image, isLast: this.isLast };
  }

  hostView() {
    const base = {
      gameId: this.id,
      state: this.state,
      pin: this.pin,
      quizTitle: this.quiz.title,
      theme: this.quiz.theme || this.settings.theme,
      language: this.language,
      appName: this.settings.appName,
      locked: this.locked,
      total: this.total,
      players: [...this.players.values()].map((p) => ({ id: p.id, nickname: p.nickname, avatar: p.avatar, connected: p.connected })),
      remainingMs: this.remaining(),
      sounds: this.settings.sounds,
    };
    if (this.state === 'lobby') {
      base.joinUrl = this.joinUrl;
      base.qr = this.qrDataUri;
      // Optional per quiz: introduce the quiz master on the welcome screen.
      base.quizmaster = this.quiz.showHost && this.host ? this.host : null;
    }
    if (this.state === 'slide') base.slide = this.slideView();
    if (['intro', 'question', 'reveal'].includes(this.state)) {
      base.question = this.publicQuestion(this.state !== 'intro');
      base.answeredCount = this.answers.size;
    }
    if (this.state === 'reveal') {
      const q = this.question;
      const counts = q.answers.map(() => 0);
      for (const a of this.answers.values()) counts[a.index] += 1;
      base.reveal = { counts, correct: q.answers.map((a) => a.correct), isLast: this.isLast };
    }
    if (this.state === 'leaderboard' || this.state === 'podium' || this.state === 'ended') {
      base.ranking = this.ranking().slice(0, this.state === 'leaderboard' ? 5 : 50).map((p, i) => ({
        id: p.id, nickname: p.nickname, avatar: p.avatar, score: p.score, rank: i + 1,
        prevRank: this.prevRanks.get(p.id) || null, streak: p.streak, correct: p.correctCount,
        lastPoints: p.last ? p.last.points + p.last.bonus : 0,
      }));
      base.isLast = this.isLast;
    }
    return base;
  }

  /** Ranking + position lookup, computed once per broadcast instead of once per player. */
  rankContext() {
    const ranking = this.ranking();
    return { ranking, index: new Map(ranking.map((p, i) => [p.id, i])) };
  }

  playerView(player, ctx = null) {
    const v = {
      state: this.state,
      quizTitle: this.quiz.title,
      theme: this.quiz.theme || this.settings.theme,
      language: this.language,
      me: { id: player.id, nickname: player.nickname, avatar: player.avatar, score: player.score, streak: player.streak },
      remainingMs: this.remaining(),
    };
    if (this.state === 'slide') v.slide = this.slideView();
    if (this.state === 'intro' || this.state === 'question') {
      v.question = this.publicQuestion(this.state === 'question');
      const a = this.answers.get(player.id);
      v.myAnswer = a ? a.index : null;
    }
    if (this.state === 'reveal') {
      v.question = this.publicQuestion(true);
      v.correctIndices = this.question.answers.map((a, i) => (a.correct ? i : -1)).filter((i) => i >= 0);
      v.result = player.last;
    }
    if (['reveal', 'leaderboard', 'podium', 'ended'].includes(this.state)) {
      const { ranking, index } = ctx || this.rankContext();
      const idx = index.get(player.id) ?? -1;
      v.rank = idx + 1;
      v.playerCount = ranking.length;
      if (idx > 0) v.behind = { nickname: ranking[idx - 1].nickname, gap: ranking[idx - 1].score - player.score };
      v.correctCount = player.correctCount;
      v.total = this.total;
    }
    return v;
  }

  sendToHost() {
    if (this.hostTimer) { clearTimeout(this.hostTimer); this.hostTimer = null; }
    this.emit.toHost(this.hostView());
  }

  /**
   * Coalesce frequent presenter updates (joins, answers, disconnects) into at most one every 150 ms:
   * with hundreds of players each update carries the whole player list.
   */
  queueHostUpdate() {
    if (this.hostTimer) return;
    this.hostTimer = setTimeout(() => { this.hostTimer = null; this.emit.toHost(this.hostView()); }, 150);
  }

  sendToPlayer(p, ctx) { if (p.socketId && p.connected) this.emit.toPlayer(p.socketId, this.playerView(p, ctx)); }

  broadcast() {
    this.sendToHost();
    const ctx = ['reveal', 'leaderboard', 'podium', 'ended'].includes(this.state) ? this.rankContext() : null;
    for (const p of this.players.values()) this.sendToPlayer(p, ctx);
  }
}
