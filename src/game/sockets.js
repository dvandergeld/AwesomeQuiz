import { Server } from 'socket.io';
import { parseCookies, SESSION_COOKIE, userFromToken } from '../auth.js';
import { bindIo, getGame, getGameByPin, hostRoomName, removeGame } from './manager.js';
import { isSameOrigin } from '../security.js';
import { config } from '../config.js';

function clientIp(socket) {
  const fwd = socket.handshake.headers['x-forwarded-for'];
  if (config.trustProxy && fwd) return String(fwd).split(',')[0].trim();
  return socket.handshake.address;
}

/** Simple fixed-window limiter keyed by string. */
function makeLimiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const t = Date.now();
    for (const [k, v] of hits) if (v.reset < t) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const t = Date.now();
    let e = hits.get(key);
    if (!e || e.reset < t) { e = { count: 0, reset: t + windowMs }; hits.set(key, e); }
    e.count += 1;
    return e.count <= max;
  };
}

// Many players often share one public IP (venue Wi-Fi), so joins are generous;
// wrong PIN guesses are tight to make brute-forcing the 6-digit PIN impractical.
const pinAttemptLimiter = makeLimiter(20, 60 * 1000); // per IP: wrong PIN guesses
const joinLimiter = makeLimiter(400, 60 * 1000); // per IP: join attempts
const eventLimiter = makeLimiter(40, 10 * 1000); // per socket: any event

const isPin = (v) => typeof v === 'string' && /^\d{6}$/.test(v);

export function attachSockets(httpServer) {
  const io = new Server(httpServer, {
    serveClient: true,
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 20000,
    pingTimeout: 20000,
    // Reject cross-site WebSocket / polling connections.
    allowRequest: (req, cb) => cb(null, isSameOrigin(req)),
  });
  bindIo(io);

  io.on('connection', (socket) => {
    const ip = clientIp(socket);
    const cookies = parseCookies(socket.handshake.headers.cookie);
    socket.data.sessionToken = cookies[SESSION_COOKIE];
    socket.data.user = userFromToken(socket.data.sessionToken);

    // Wrap handlers with rate limiting and exception safety.
    const on = (event, handler) => {
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        if (!eventLimiter(socket.id)) return reply({ error: 'rate_limited' });
        try {
          handler(payload && typeof payload === 'object' ? payload : {}, reply);
        } catch (err) {
          console.error(`[socket] ${event} failed`, err);
          reply({ error: 'server_error' });
        }
      });
    };

    // ---------------- host ----------------
    const hostGame = (gameId) => {
      // Re-check the session on every host action: logging out, a password change or deleting
      // the user immediately revokes control over a running presentation.
      socket.data.user = userFromToken(socket.data.sessionToken);
      if (!socket.data.user) return null;
      const g = getGame(String(gameId || ''));
      if (!g) return null;
      if (g.hostUserId !== socket.data.user.id && socket.data.user.role !== 'admin') return null;
      return g;
    };

    on('host:join', ({ gameId }, reply) => {
      socket.data.user = userFromToken(socket.data.sessionToken);
      if (!socket.data.user) return reply({ error: 'unauthorized' });
      const g = hostGame(gameId);
      if (!g) return reply({ error: 'game_not_found' });
      socket.join(hostRoomName(g.id));
      socket.data.hostGameId = g.id;
      reply({ ok: true });
      socket.emit('host:state', g.hostView());
    });

    const hostAction = (event, fn) => on(event, (payload, reply) => {
      const g = hostGame(socket.data.hostGameId);
      if (!g) return reply({ error: 'game_not_found' });
      reply(fn(g, payload) || { ok: true });
    });

    hostAction('host:next', (g) => g.next());
    hostAction('host:kick', (g, { playerId }) => g.kick(String(playerId || '')));
    hostAction('host:lock', (g, { locked }) => { g.locked = !!locked; g.sendToHost(); });
    hostAction('host:end', (g) => { g.end(); removeGame(g); });

    // ---------------- player ----------------
    on('player:checkPin', ({ pin }, reply) => {
      if (!isPin(pin) || !getGameByPin(pin)) {
        if (!pinAttemptLimiter(ip)) return reply({ error: 'rate_limited' });
        return reply({ error: 'pin_not_found' });
      }
      const g = getGameByPin(pin);
      if (g.locked) return reply({ error: 'game_locked' });
      if (g.state === 'podium' || g.state === 'ended') return reply({ error: 'game_over' });
      reply({ ok: true, quizTitle: g.quiz.title, theme: g.quiz.theme || g.settings.theme, language: g.language });
    });

    on('player:join', ({ pin, nickname }, reply) => {
      if (!joinLimiter(ip)) return reply({ error: 'rate_limited' });
      if (socket.data.playerId) return reply({ error: 'already_joined' });
      const g = isPin(pin) ? getGameByPin(pin) : null;
      if (!g) {
        if (!pinAttemptLimiter(ip)) return reply({ error: 'rate_limited' });
        return reply({ error: 'pin_not_found' });
      }
      const r = g.addPlayer(nickname, socket.id);
      if (r.error) return reply(r);
      socket.data.gameId = g.id;
      socket.data.playerId = r.player.id;
      reply({ ok: true, token: r.player.token });
      g.sendToPlayer(r.player);
    });

    on('player:rejoin', ({ pin, token }, reply) => {
      if (!joinLimiter(ip)) return reply({ error: 'rate_limited' });
      const g = isPin(pin) ? getGameByPin(pin) : null;
      const p = g?.findByToken(token);
      if (!p) return reply({ error: 'session_expired' });
      socket.data.gameId = g.id;
      socket.data.playerId = p.id;
      g.reconnect(p, socket.id);
      reply({ ok: true });
    });

    const currentPlayer = () => {
      const g = getGame(socket.data.gameId);
      const p = g?.players.get(socket.data.playerId);
      return p && p.socketId === socket.id ? { g, p } : null;
    };

    on('player:answer', ({ index }, reply) => {
      const c = currentPlayer();
      if (!c) return reply({ error: 'not_in_game' });
      reply(c.g.answer(c.p, index));
    });

    on('player:avatar', (_p, reply) => {
      const c = currentPlayer();
      if (!c) return reply({ error: 'not_in_game' });
      c.g.shuffleAvatar(c.p);
      reply({ ok: true });
    });

    on('player:leave', (_p, reply) => {
      const c = currentPlayer();
      if (c) c.g.kick(c.p.id);
      reply({ ok: true });
    });

    socket.on('disconnect', () => {
      const g = getGame(socket.data.gameId);
      if (g) g.markDisconnected(socket.id);
    });
  });

  return io;
}
