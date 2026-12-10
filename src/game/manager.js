import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { Game } from './Game.js';
import { getSettings } from '../db.js';
import { config } from '../config.js';

const games = new Map(); // id -> Game
const pins = new Map(); // pin -> id

let ioRef = null;
export function bindIo(io) { ioRef = io; }

const hostRoom = (id) => `host:${id}`;

function newPin() {
  for (let i = 0; i < 1000; i++) {
    const pin = String(crypto.randomInt(100000, 1000000));
    if (!pins.has(pin)) return pin;
  }
  throw new Error('pin_space_exhausted');
}

export async function createGame({ quiz, hostUserId, host, baseUrl }) {
  const id = crypto.randomBytes(16).toString('hex');
  const pin = newPin();
  const joinUrl = `${baseUrl}/?pin=${pin}`;
  const svg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1b1035', light: '#ffffff' } });
  const qrDataUri = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  const settings = { ...getSettings(), maxPlayers: config.maxPlayersPerGame };
  const game = new Game({
    id, pin, quiz, hostUserId, host, settings, joinUrl, qrDataUri,
    emitter: {
      toHost: (view) => ioRef?.to(hostRoom(id)).emit('host:state', view),
      toPlayer: (socketId, view) => ioRef?.to(socketId).emit('player:state', view),
      disconnectPlayer: (socketId, reason) => {
        const s = ioRef?.sockets.sockets.get(socketId);
        if (s) {
          s.emit('player:removed', { reason });
          s.data.gameId = null;
          s.data.playerId = null;
        }
      },
    },
  });
  games.set(id, game);
  pins.set(pin, id);
  return game;
}

export const getGame = (id) => games.get(id);
export const getGameByPin = (pin) => {
  const id = pins.get(String(pin));
  return id ? games.get(id) : null;
};
export const hostRoomName = hostRoom;

export function activeGamesForHost(userId) {
  return [...games.values()]
    .filter((g) => g.hostUserId === userId && g.state !== 'ended')
    .map((g) => ({ id: g.id, pin: g.pin, quizTitle: g.quiz.title, state: g.state, players: g.players.size, createdAt: g.createdAt }));
}

/** All running games, for the Server status page (administrators). */
export function allActiveGames() {
  return [...games.values()]
    .filter((g) => g.state !== 'ended')
    .map((g) => ({
      quizTitle: g.quiz.title,
      hostName: g.host?.name || null,
      state: g.state,
      question: g.qIndex >= 0 ? g.questionNumber : 0,
      total: g.total,
      players: g.players.size,
      connected: [...g.players.values()].filter((p) => p.connected).length,
      createdAt: g.createdAt,
    }));
}

/** Live counts for the admin stats endpoint. */
export function liveStats() {
  let players = 0;
  let connected = 0;
  for (const g of games.values()) {
    players += g.players.size;
    for (const p of g.players.values()) if (p.connected) connected += 1;
  }
  return { games: games.size, players, connectedPlayers: connected, sockets: ioRef?.engine?.clientsCount ?? 0 };
}

export function removeGame(game) {
  game.clearTimer();
  games.delete(game.id);
  pins.delete(game.pin);
}

/** Free memory from finished or abandoned games. */
export function sweepGames() {
  const t = Date.now();
  for (const g of games.values()) {
    const idle = t - g.lastActivity;
    if (g.state === 'ended' && idle > 5 * 60 * 1000) removeGame(g);
    else if (g.state === 'podium' && idle > 60 * 60 * 1000) { g.end(); removeGame(g); }
    else if (idle > 4 * 60 * 60 * 1000) { g.end(); removeGame(g); }
  }
}
