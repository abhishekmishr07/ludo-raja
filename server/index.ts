import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import {
  GameRuleError,
  applyMove,
  createInitialGame,
  getFinishedCount,
  handleTimeout,
  isValidDiceValue,
  resetForRematch,
  rollDice,
  type GameConfig,
  type GameMode,
  type GameState,
  type MatchStats,
  type PlayerColor,
  type TokenId,
} from '../src/game/index.ts';
import { rollSmartServerDice } from './dice.ts';
import {
  SOCIAL_COOLDOWN_MS,
  type AckResult,
  type ChatMessage,
  type DiceRollPayload,
  type EmojiReactionEvent,
  type GotiMovePayload,
  type JoinRoomData,
  type PlayerInfo,
  type RoomSnapshot,
} from '../src/shared/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3001);
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_CHAT_HISTORY = 60;
const MAX_EVENT_IDS = 120;

interface RoomRecord {
  code: string;
  status: 'waiting' | 'playing' | 'finished';
  players: {
    blue: PlayerInfo | null;
    yellow: PlayerInfo | null;
  };
  activeSocketIds: {
    blue: string | null;
    yellow: string | null;
  };
  config: GameConfig;
  game: GameState;
  rollsWithoutSix: Record<PlayerColor, number>;
  consecutiveSixes: Record<PlayerColor, number>;
  stats: MatchStats;
  messages: ChatMessage[];
  lastSocialAt: Record<PlayerColor, number>;
  processedEventIds: string[];
  createdAt: number;
  updatedAt: number;
}

interface SocketMeta {
  roomCode?: string;
  color?: PlayerColor;
  sessionId?: string;
}

const rooms = new Map<string, RoomRecord>();
const socketMeta = new WeakMap<Socket, SocketMeta>();

function isSocialRateLimited(room: RoomRecord, color: PlayerColor, now: number): boolean {
  const lastAt = room.lastSocialAt[color] ?? 0;
  if (now - lastAt < SOCIAL_COOLDOWN_MS) {
    return true;
  }
  room.lastSocialAt[color] = now;
  return false;
}

function createEmptyStats(now: number): MatchStats {
  return {
    startedAt: now,
    endedAt: null,
    blue: { rolls: 0, sixes: 0, captures: 0, completed: 0 },
    yellow: { rolls: 0, sixes: 0, captures: 0, completed: 0 },
  };
}

function syncRoomDiceTracking(room: RoomRecord): void {
  const noSix = room.game.rollsWithoutSix ?? room.game.turnsWithoutSix ?? { blue: 0, yellow: 0 };
  const byPlayer = room.game.consecutiveSixesByPlayer;
  room.rollsWithoutSix = {
    blue: noSix.blue,
    yellow: noSix.yellow,
  };
  room.consecutiveSixes = {
    blue: byPlayer?.blue ?? (room.game.currentTurn === 'blue' ? room.game.consecutiveSixes : 0),
    yellow: byPlayer?.yellow ?? (room.game.currentTurn === 'yellow' ? room.game.consecutiveSixes : 0),
  };
}

function recordEventId(room: RoomRecord, incomingId: unknown): { eventId: string; duplicate: boolean } {
  if (typeof incomingId === 'string' && incomingId.length > 0 && incomingId.length <= 64) {
    if (room.processedEventIds.includes(incomingId)) {
      return { eventId: incomingId, duplicate: true };
    }
    room.processedEventIds.push(incomingId);
    if (room.processedEventIds.length > MAX_EVENT_IDS) {
      room.processedEventIds.shift();
    }
    return { eventId: incomingId, duplicate: false };
  }
  const generated = generateId('evt');
  room.processedEventIds.push(generated);
  if (room.processedEventIds.length > MAX_EVENT_IDS) {
    room.processedEventIds.shift();
  }
  return { eventId: generated, duplicate: false };
}

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

function generateRoomCode(): string {
  for (let i = 0; i < 40; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-6);
}

function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function toSnapshot(room: RoomRecord): RoomSnapshot {
  const pub = (p: PlayerInfo | null) =>
    p ? { color: p.color, name: p.name, connected: p.connected } : null;

  return {
    code: room.code,
    status: room.status,
    players: {
      blue: pub(room.players.blue),
      yellow: pub(room.players.yellow),
    },
    game: room.game,
    stats: room.stats,
    config: room.config,
    messages: room.messages,
  };
}

function getValidatedRoomAndPlayer(
  socket: Socket,
): { room: RoomRecord; color: PlayerColor; player: PlayerInfo } | null {
  const meta = socketMeta.get(socket);
  if (!meta?.roomCode || !meta.color) return null;
  const room = rooms.get(meta.roomCode);
  if (!room) return null;
  const player = room.players[meta.color];
  if (!player || player.sessionId !== meta.sessionId) return null;
  return { room, color: meta.color, player };
}

function detachSocketFromCurrentRoom(socket: Socket, removeIfWaiting: boolean) {
  const meta = socketMeta.get(socket);
  if (!meta?.roomCode || !meta.color) return;

  const room = rooms.get(meta.roomCode);
  if (room) {
    const player = room.players[meta.color];
    const isActiveSocket = room.activeSocketIds[meta.color] === socket.id;
    if (player && player.sessionId === meta.sessionId && isActiveSocket) {
      room.activeSocketIds[meta.color] = null;
      if (removeIfWaiting && room.status === 'waiting') {
        rooms.delete(room.code);
      } else {
        room.players[meta.color] = { ...player, connected: false };
        room.updatedAt = Date.now();
        io.to(room.code).emit('roomState', toSnapshot(room));
      }
    }
  }
  socket.leave(meta.roomCode);
  socketMeta.set(socket, {});
}

function attachSocketToSeat(
  socket: Socket,
  room: RoomRecord,
  color: PlayerColor,
  sessionId: string,
  incomingName?: string,
): RoomSnapshot {
  const existing = room.players[color]!;
  const updatedName =
    typeof incomingName === 'string' && incomingName.trim().length > 0
      ? sanitizeName(incomingName, existing.name)
      : existing.name;

  room.players[color] = {
    ...existing,
    name: updatedName,
    connected: true,
    sessionId,
  };
  room.activeSocketIds[color] = socket.id;
  room.updatedAt = Date.now();

  socket.join(room.code);
  socketMeta.set(socket, { roomCode: room.code, color, sessionId });
  return toSnapshot(room);
}

// Cleanup stale rooms periodically
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const bothOffline = !room.players.blue?.connected && !room.players.yellow?.connected;
    if (now - room.updatedAt > ROOM_TTL_MS && bothOffline) {
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

// Authoritative 15-second turn timer: auto-rolls and auto-moves when time expires
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.status !== 'playing' || room.game.status !== 'playing') continue;
    if (now < room.game.turnExpiresAt) continue;

    const color = room.game.currentTurn;
    try {
      const rolledVal =
        room.game.phase === 'rolling'
          ? rollSmartServerDice(color, room.game, {
              rollsWithoutSix: room.rollsWithoutSix[color],
              consecutiveSixes: room.consecutiveSixes[color],
            })
          : undefined;
      const timeoutRes = handleTimeout(room.game, rolledVal, { now });
      room.game = timeoutRes.state;
      syncRoomDiceTracking(room);
      room.updatedAt = now;

      if (timeoutRes.rollResult && rolledVal !== undefined) {
        const pStats = room.stats[color];
        room.stats = {
          ...room.stats,
          [color]: {
            ...pStats,
            rolls: pStats.rolls + 1,
            sixes: pStats.sixes + (rolledVal === 6 ? 1 : 0),
          },
        };
      }

      if (timeoutRes.moveResult) {
        const mv = timeoutRes.moveResult;
        const pStats = room.stats[color];
        room.stats = {
          ...room.stats,
          endedAt: mv.gameWon ? now : room.stats.endedAt,
          [color]: {
            ...pStats,
            captures: pStats.captures + mv.move.captures.length,
            completed: getFinishedCount(mv.state, color),
          },
        };
        if (mv.gameWon) {
          room.status = 'finished';
        }
      }

      const eventId = generateId('tmo');
      if (timeoutRes.rollResult) {
        const mv = timeoutRes.moveResult;
        const lastMove = mv?.state.lastEvent?.type === 'move' ? mv.state.lastEvent : null;
        const autoMove: GotiMovePayload | null = mv
          ? {
              eventId: generateId('tmv'),
              player: color,
              tokenId: mv.move.tokenId,
              from: mv.move.from,
              to: mv.move.to,
              pathPositions: lastMove ? lastMove.pathPositions : [mv.move.to],
              captured: mv.move.captures,
              reachesHome: mv.move.reachesHome,
              grantsExtraTurn: mv.move.grantsExtraTurn,
              gameWon: mv.gameWon,
              autoPlayed: true,
              nextState: mv.state,
              stats: room.stats,
            }
          : null;

        const payload: DiceRollPayload = {
          eventId,
          player: color,
          diceValue: timeoutRes.rollResult.diceValue,
          validMoves: timeoutRes.rollResult.validMoves,
          captureOpportunities: timeoutRes.rollResult.captureOpportunities,
          tripleSixCancelled: timeoutRes.rollResult.tripleSixCancelled,
          turnPassed: timeoutRes.rollResult.turnPassed,
          shouldAutoPlayTokenId: timeoutRes.rollResult.shouldAutoPlayTokenId,
          autoMove,
          nextState: mv ? mv.state : timeoutRes.rollResult.state,
          stats: room.stats,
        };
        io.to(room.code).emit('diceRoll', payload);
      } else if (timeoutRes.moveResult) {
        const mv = timeoutRes.moveResult;
        const lastMove = mv.state.lastEvent?.type === 'move' ? mv.state.lastEvent : null;
        const movePayload: GotiMovePayload = {
          eventId,
          player: color,
          tokenId: mv.move.tokenId,
          from: mv.move.from,
          to: mv.move.to,
          pathPositions: lastMove ? lastMove.pathPositions : [mv.move.to],
          captured: mv.move.captures,
          reachesHome: mv.move.reachesHome,
          grantsExtraTurn: mv.move.grantsExtraTurn,
          gameWon: mv.gameWon,
          autoPlayed: true,
          nextState: mv.state,
          stats: room.stats,
        };
        io.to(room.code).emit('gotiMove', movePayload);
      }
    } catch {
      // Ignore transient state transitions
    }
  }
}, 500).unref();

const app = express();
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) });
});

const distPath = path.resolve(__dirname, '../dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get(/.*/, (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: true,
    methods: ['GET', 'POST'],
  },
  pingInterval: 10000,
  pingTimeout: 20000,
});

io.on('connection', (socket) => {
  socketMeta.set(socket, {});

  socket.on(
    'createRoom',
    (
      payload: { name?: string; sessionId?: string; protectSameColorBlock?: boolean; gameMode?: GameMode },
      ack?: (res: AckResult<JoinRoomData>) => void,
    ) => {
      detachSocketFromCurrentRoom(socket, true);

      const code = generateRoomCode();
      const sessionId =
        typeof payload?.sessionId === 'string' && payload.sessionId.length >= 6
          ? payload.sessionId
          : generateId('sess');
      const name = sanitizeName(payload?.name, 'Player 1');
      const now = Date.now();
      const gameMode: GameMode = payload?.gameMode === 'quick' ? 'quick' : 'classic';
      const config: GameConfig = {
        gameMode,
        protectSameColorBlock: Boolean(payload?.protectSameColorBlock),
      };

      const room: RoomRecord = {
        code,
        status: 'waiting',
        players: {
          blue: { color: 'blue', name, connected: true, sessionId },
          yellow: null,
        },
        activeSocketIds: {
          blue: socket.id,
          yellow: null,
        },
        config,
        game: createInitialGame({ startingPlayer: 'blue', now, status: 'waiting', config }),
        rollsWithoutSix: { blue: 0, yellow: 0 },
        consecutiveSixes: { blue: 0, yellow: 0 },
        stats: createEmptyStats(now),
        messages: [],
        lastSocialAt: { blue: 0, yellow: 0 },
        processedEventIds: [],
        createdAt: now,
        updatedAt: now,
      };

      rooms.set(code, room);
      socket.join(code);
      socketMeta.set(socket, { roomCode: code, color: 'blue', sessionId });

      const snapshot = toSnapshot(room);
      ack?.({ ok: true, data: { code, color: 'blue', sessionId, snapshot } });
      io.to(code).emit('roomState', snapshot);
    },
  );

  socket.on(
    'joinRoom',
    (
      payload: { code?: string; name?: string; sessionId?: string },
      ack?: (res: AckResult<JoinRoomData>) => void,
    ) => {
      const code = typeof payload?.code === 'string' ? payload.code.replace(/\D/g, '').slice(0, 6) : '';
      if (code.length !== 6) {
        ack?.({ ok: false, error: 'Please enter a valid 6-digit room code.' });
        return;
      }

      const room = rooms.get(code);
      if (!room) {
        ack?.({ ok: false, error: 'Room not found. Check the 6-digit code and try again.' });
        return;
      }

      const incomingSession =
        typeof payload?.sessionId === 'string' && payload.sessionId.length >= 6
          ? payload.sessionId
          : generateId('sess');

      if (room.players.blue?.sessionId === incomingSession) {
        detachSocketFromCurrentRoom(socket, false);
        const snapshot = attachSocketToSeat(socket, room, 'blue', incomingSession, payload?.name);
        ack?.({ ok: true, data: { code, color: 'blue', sessionId: incomingSession, snapshot, rejoined: true } });
        io.to(code).emit('roomState', snapshot);
        return;
      }
      if (room.players.yellow?.sessionId === incomingSession) {
        detachSocketFromCurrentRoom(socket, false);
        const snapshot = attachSocketToSeat(socket, room, 'yellow', incomingSession, payload?.name);
        ack?.({ ok: true, data: { code, color: 'yellow', sessionId: incomingSession, snapshot, rejoined: true } });
        io.to(code).emit('roomState', snapshot);
        return;
      }

      if (room.players.yellow !== null) {
        // Allow mid-game (or finished) rejoin via room code if a seat is currently disconnected,
        // even from a closed/new tab, refreshed browser, or another device.
        const blue = room.players.blue;
        const yellow = room.players.yellow;
        const blueOffline = blue !== null && !blue.connected;
        const yellowOffline = yellow !== null && !yellow.connected;

        if (!blueOffline && !yellowOffline) {
          ack?.({ ok: false, error: 'Room is already full (2/2 players active).' });
          return;
        }

        let targetColor: PlayerColor | null = null;
        if (blueOffline && !yellowOffline) {
          targetColor = 'blue';
        } else if (yellowOffline && !blueOffline) {
          targetColor = 'yellow';
        } else if (blue && yellow) {
          const cleanName = typeof payload?.name === 'string' ? payload.name.trim().toLowerCase() : '';
          const matchBlue = cleanName.length > 0 && blue.name.trim().toLowerCase() === cleanName;
          const matchYellow = cleanName.length > 0 && yellow.name.trim().toLowerCase() === cleanName;
          if (matchBlue && !matchYellow) targetColor = 'blue';
          else if (matchYellow && !matchBlue) targetColor = 'yellow';
          else {
            ack?.({
              ok: false,
              error: `Both players disconnected. Enter your exact name (${blue.name} or ${yellow.name}) to rejoin.`,
            });
            return;
          }
        }

        if (targetColor) {
          detachSocketFromCurrentRoom(socket, false);
          const snapshot = attachSocketToSeat(socket, room, targetColor, incomingSession, payload?.name);
          ack?.({
            ok: true,
            data: { code, color: targetColor, sessionId: incomingSession, snapshot, rejoined: true },
          });
          io.to(code).emit('roomState', snapshot);
          return;
        }
      }

      detachSocketFromCurrentRoom(socket, true);

      const now = Date.now();
      const name = sanitizeName(payload?.name, 'Player 2');
      room.players.yellow = { color: 'yellow', name, connected: true, sessionId: incomingSession };
      room.activeSocketIds.yellow = socket.id;
      room.status = 'playing';
      room.game = createInitialGame({
        startingPlayer: 'blue',
        now,
        status: 'playing',
        config: room.config,
      });
      syncRoomDiceTracking(room);
      room.stats = createEmptyStats(now);
      room.updatedAt = now;

      socket.join(code);
      socketMeta.set(socket, { roomCode: code, color: 'yellow', sessionId: incomingSession });

      const snapshot = toSnapshot(room);
      ack?.({ ok: true, data: { code, color: 'yellow', sessionId: incomingSession, snapshot, rejoined: false } });
      io.to(code).emit('roomState', snapshot);
    },
  );

  socket.on(
    'rejoinRoom',
    (
      payload: { code?: string; sessionId?: string },
      ack?: (res: AckResult<JoinRoomData>) => void,
    ) => {
      const code = typeof payload?.code === 'string' ? payload.code.trim() : '';
      const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
      const room = rooms.get(code);

      if (!room || !sessionId) {
        ack?.({ ok: false, error: 'Room expired or not found.' });
        return;
      }

      let matchedColor: PlayerColor | null = null;
      if (room.players.blue?.sessionId === sessionId) matchedColor = 'blue';
      else if (room.players.yellow?.sessionId === sessionId) matchedColor = 'yellow';

      if (!matchedColor) {
        ack?.({ ok: false, error: 'Session does not match this room.' });
        return;
      }

      detachSocketFromCurrentRoom(socket, false);
      const snapshot = attachSocketToSeat(socket, room, matchedColor, sessionId);
      ack?.({ ok: true, data: { code, color: matchedColor, sessionId, snapshot, rejoined: true } });
      io.to(code).emit('roomState', snapshot);
    },
  );

  socket.on(
    'diceRoll',
    (
      reqOrAck?: { eventId?: string } | ((res: AckResult<DiceRollPayload>) => void),
      maybeAck?: (res: AckResult<DiceRollPayload>) => void,
    ) => {
      const ack = typeof reqOrAck === 'function' ? reqOrAck : maybeAck;
      const incomingReq = typeof reqOrAck === 'object' && reqOrAck !== null ? reqOrAck : {};

      const ctx = getValidatedRoomAndPlayer(socket);
      if (!ctx) {
        ack?.({ ok: false, error: 'Not in an active room.' });
        return;
      }

      const { room, color } = ctx;
      if (room.status !== 'playing' || room.game.status !== 'playing') {
        ack?.({ ok: false, error: 'Game is not active yet.' });
        return;
      }
      if (room.game.currentTurn !== color) {
        ack?.({ ok: false, error: 'Not your turn.' });
        return;
      }
      if (room.game.phase !== 'rolling') {
        ack?.({ ok: false, error: `Cannot roll dice during phase "${room.game.phase}".` });
        return;
      }

      const { eventId, duplicate } = recordEventId(room, incomingReq.eventId);
      if (duplicate) {
        ack?.({ ok: false, error: 'Duplicate roll ignored.' });
        return;
      }

      try {
        const now = Date.now();
        const diceValue = rollSmartServerDice(color, room.game, {
          rollsWithoutSix: room.rollsWithoutSix[color],
          consecutiveSixes: room.consecutiveSixes[color],
        });
        const result = rollDice(room.game, diceValue, { now, autoPlaySingleMove: true });

        if (!isValidDiceValue(result.diceValue) || result.diceValue !== diceValue || result.state.diceValue !== diceValue) {
          throw new GameRuleError('INVALID_DICE_VALUE', 'Server dice result validation failed.');
        }

        room.game = result.state;
        syncRoomDiceTracking(room);
        room.updatedAt = now;

        // Update authoritative roll stats
        const pStats = room.stats[color];
        room.stats = {
          ...room.stats,
          [color]: {
            ...pStats,
            rolls: pStats.rolls + 1,
            sixes: pStats.sixes + (diceValue === 6 ? 1 : 0),
          },
        };

        let autoMove: GotiMovePayload | null = null;
        if (result.autoMoveResult) {
          const moveRes = result.autoMoveResult;
          const lastMove = moveRes.state.lastEvent?.type === 'move' ? moveRes.state.lastEvent : null;

          const updatedPlayerStats = room.stats[color];
          room.stats = {
            ...room.stats,
            endedAt: moveRes.gameWon ? now : room.stats.endedAt,
            [color]: {
              ...updatedPlayerStats,
              captures: updatedPlayerStats.captures + moveRes.move.captures.length,
              completed: getFinishedCount(moveRes.state, color),
            },
          };

          if (moveRes.gameWon) {
            room.status = 'finished';
          }
          autoMove = {
            eventId: generateId('amv'),
            player: color,
            tokenId: moveRes.move.tokenId,
            from: moveRes.move.from,
            to: moveRes.move.to,
            pathPositions: lastMove ? lastMove.pathPositions : [moveRes.move.to],
            captured: moveRes.move.captures,
            reachesHome: moveRes.move.reachesHome,
            grantsExtraTurn: moveRes.move.grantsExtraTurn,
            gameWon: moveRes.gameWon,
            autoPlayed: true,
            nextState: moveRes.state,
            stats: room.stats,
          };
        }

        const payload: DiceRollPayload = {
          eventId,
          player: color,
          diceValue: result.diceValue,
          validMoves: result.validMoves,
          captureOpportunities: result.captureOpportunities,
          tripleSixCancelled: result.tripleSixCancelled,
          turnPassed: result.turnPassed,
          shouldAutoPlayTokenId: result.shouldAutoPlayTokenId,
          autoMove,
          nextState: result.state,
          stats: room.stats,
        };

        io.to(room.code).emit('diceRoll', payload);
        ack?.({ ok: true, data: payload });
      } catch (err) {
        const message = err instanceof GameRuleError ? err.message : 'Unable to roll dice.';
        ack?.({ ok: false, error: message });
      }
    },
  );

  socket.on(
    'gotiMove',
    (
      payload: { tokenId?: number; eventId?: string },
      ack?: (res: AckResult<GotiMovePayload>) => void,
    ) => {
      const ctx = getValidatedRoomAndPlayer(socket);
      if (!ctx) {
        ack?.({ ok: false, error: 'Not in an active room.' });
        return;
      }

      const { room, color } = ctx;
      if (room.status !== 'playing' || room.game.status !== 'playing') {
        ack?.({ ok: false, error: 'Game is not active yet.' });
        return;
      }
      if (room.game.currentTurn !== color) {
        ack?.({ ok: false, error: 'Not your turn.' });
        return;
      }

      const { eventId, duplicate } = recordEventId(room, payload?.eventId);
      if (duplicate) {
        ack?.({ ok: false, error: 'Duplicate move ignored.' });
        return;
      }

      const tokenId = Number(payload?.tokenId) as TokenId;
      try {
        const now = Date.now();
        const result = applyMove(room.game, tokenId, {
          now,
          player: color,
        });
        room.game = result.state;
        syncRoomDiceTracking(room);
        room.updatedAt = now;

        const pStats = room.stats[color];
        room.stats = {
          ...room.stats,
          endedAt: result.gameWon ? now : room.stats.endedAt,
          [color]: {
            ...pStats,
            captures: pStats.captures + result.move.captures.length,
            completed: getFinishedCount(result.state, color),
          },
        };

        if (result.gameWon) {
          room.status = 'finished';
        }

        const lastMove = result.state.lastEvent?.type === 'move' ? result.state.lastEvent : null;
        const movePayload: GotiMovePayload = {
          eventId,
          player: color,
          tokenId,
          from: result.move.from,
          to: result.move.to,
          pathPositions: lastMove ? lastMove.pathPositions : [result.move.to],
          captured: result.move.captures,
          reachesHome: result.move.reachesHome,
          grantsExtraTurn: result.move.grantsExtraTurn,
          gameWon: result.gameWon,
          nextState: result.state,
          stats: room.stats,
        };

        io.to(room.code).emit('gotiMove', movePayload);
        ack?.({ ok: true, data: movePayload });
      } catch (err) {
        const message = err instanceof GameRuleError ? err.message : 'Invalid move.';
        ack?.({ ok: false, error: message });
      }
    },
  );

  socket.on('chatMessage', (payload: { text?: string }, ack?: (res: AckResult) => void) => {
    const ctx = getValidatedRoomAndPlayer(socket);
    if (!ctx) {
      ack?.({ ok: false, error: 'Not in a room.' });
      return;
    }

    const text = typeof payload?.text === 'string' ? payload.text.trim().slice(0, 140) : '';
    if (!text) {
      ack?.({ ok: false, error: 'Empty message.' });
      return;
    }

    const now = Date.now();
    if (isSocialRateLimited(ctx.room, ctx.color, now)) {
      ack?.({ ok: false, error: 'Slow down! Please wait a moment.' });
      return;
    }

    const message: ChatMessage = {
      id: generateId('msg'),
      senderColor: ctx.color,
      senderName: ctx.player.name,
      text,
      timestamp: now,
    };

    ctx.room.messages = [...ctx.room.messages.slice(-(MAX_CHAT_HISTORY - 1)), message];
    ctx.room.updatedAt = message.timestamp;
    io.to(ctx.room.code).emit('chatMessage', message);
    ack?.({ ok: true });
  });

  socket.on('emojiReaction', (payload: { emoji?: string }, ack?: (res: AckResult) => void) => {
    const ctx = getValidatedRoomAndPlayer(socket);
    if (!ctx) {
      ack?.({ ok: false, error: 'Not in a room.' });
      return;
    }

    const emoji = typeof payload?.emoji === 'string' ? payload.emoji.slice(0, 8) : '';
    if (!emoji) {
      ack?.({ ok: false, error: 'Empty emoji.' });
      return;
    }

    const now = Date.now();
    if (isSocialRateLimited(ctx.room, ctx.color, now)) {
      ack?.({ ok: false, error: 'Slow down! Please wait a moment.' });
      return;
    }

    const evt: EmojiReactionEvent = {
      id: generateId('emj'),
      senderColor: ctx.color,
      senderName: ctx.player.name,
      emoji,
      timestamp: now,
    };

    ctx.room.updatedAt = evt.timestamp;
    io.to(ctx.room.code).emit('emojiReaction', evt);
    ack?.({ ok: true });
  });

  socket.on('rematch', (ack?: (res: AckResult<RoomSnapshot>) => void) => {
    const ctx = getValidatedRoomAndPlayer(socket);
    if (!ctx) {
      ack?.({ ok: false, error: 'Not in a room.' });
      return;
    }

    const { room } = ctx;
    if (!room.players.blue || !room.players.yellow) {
      ack?.({ ok: false, error: 'Waiting for both players.' });
      return;
    }

    const now = Date.now();
    room.status = 'playing';
    room.game = resetForRematch(room.game.winner, { now, config: room.config });
    syncRoomDiceTracking(room);
    room.stats = createEmptyStats(now);
    room.processedEventIds = [];
    room.updatedAt = now;
    const snapshot = toSnapshot(room);
    io.to(room.code).emit('rematch', snapshot);
    ack?.({ ok: true, data: snapshot });
  });

  socket.on('leaveRoom', () => {
    detachSocketFromCurrentRoom(socket, true);
  });

  socket.on('disconnect', () => {
    detachSocketFromCurrentRoom(socket, false);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Ludo Raja Socket.io server listening on http://127.0.0.1:${PORT}`);
});
