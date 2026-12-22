import { createHash, randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import { botActionKey, getBotPersona, planBotAction, type BotPersona } from '@veka/bots';
import { MAX_TURNS, NATIONS, RULES_VERSION, type NationId } from '@veka/content';
import {
  DEFAULT_GAME_MODIFIERS,
  type ClientWsMessage,
  type Command,
  type ErrorCode,
  type FeedEntryView,
  type GameModifiers,
  type RoomLobbyInfo,
  type ServerWsMessage,
} from '@veka/protocol';
import {
  applyCommand,
  closeTurn,
  createMatch,
  filterEventsForSeat,
  projectView,
  type FeedRecord,
  type MatchState,
} from '@veka/rules';
import type { VekaDatabase } from '../persistence/db.js';

export interface LobbySeat {
  id: string;
  displayName: string;
  nation: NationId;
  controller: 'human' | 'bot';
  ready: boolean;
  connected: boolean;
}

interface RoomInternal {
  id: string;
  inviteCode: string;
  hostSeatId: string;
  seed: string;
  maxSeats: number;
  maxTurns: number;
  desiredBots: number;
  firstHalfSec: number;
  secondHalfSec: number;
  modifiers: GameModifiers;
  phase: 'lobby' | 'loading' | 'active' | 'paused' | 'ended';
  lobbySeats: LobbySeat[];
  state: MatchState | null;
  sockets: Map<string, WebSocket>;
  disconnectTimers: Map<string, NodeJS.Timeout>;
  botPersonas: Map<string, BotPersona>;
  botCounter: number;
  lastBotActAt: Map<string, number>;
  /** Приказы, в которых сервер отказал боту на этом ходу. */
  botRejected: Map<string, { turn: number; keys: Set<string> }>;
  commandRate: Map<string, { windowStart: number; count: number }>;
  queue: Promise<void>;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function makeCode(len = 6): string {
  return randomBytes(len).toString('base64url').slice(0, len).toUpperCase();
}

function makeToken(): string {
  return randomBytes(24).toString('base64url');
}

function sendJson(ws: WebSocket | undefined, msg: ServerWsMessage): void {
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify(msg));
}

/** Сколько миллисекунд за тик боты могут занимать сервер, когда люди уже готовы. */
const BOT_BURST_BUDGET_MS = 120;

export class RoomManager {
  private rooms = new Map<string, RoomInternal>();
  private db: VekaDatabase;
  private tickHandle: NodeJS.Timeout;

  constructor(db: VekaDatabase) {
    this.db = db;
    this.restoreFromDb();
    this.tickHandle = setInterval(() => this.onTick(), 500);
    this.tickHandle.unref?.();
  }

  private restoreFromDb(): void {
    const saved = this.db.loadActiveRooms();
    for (const row of saved) {
      if (row.rulesVersion !== RULES_VERSION) continue;
      try {
        const lobby = JSON.parse(row.lobbyJson) as RoomLobbyInfo;
        const state = row.stateJson ? (JSON.parse(row.stateJson) as MatchState) : null;
        if (state && state.phase === 'active') {
          // Per spec: restart raises active rooms paused so host resumes after reconnect
          state.pausedRemainingMs = Math.max(10000, state.deadlineMs - Date.now());
          state.phase = 'paused';
          for (const s of Object.values(state.seats)) {
            if (s.controller === 'human') s.connected = false;
          }
        }
        const room: RoomInternal = {
          id: row.roomId,
          inviteCode: row.inviteCode,
          hostSeatId: lobby.hostSeatId,
          seed: lobby.seed,
          maxSeats: lobby.maxSeats,
          maxTurns: lobby.maxTurns ?? MAX_TURNS,
          desiredBots: lobby.seats.filter((s) => s.controller === 'bot').length,
          firstHalfSec: lobby.firstHalfSec,
          secondHalfSec: lobby.secondHalfSec,
          modifiers: { ...DEFAULT_GAME_MODIFIERS, ...(lobby.modifiers ?? {}) },
          phase: state ? state.phase : lobby.phase,
          lobbySeats: lobby.seats.map((s) => ({
            ...s,
            nation: s.nation as NationId,
            connected: false,
          })),
          state,
          sockets: new Map(),
          disconnectTimers: new Map(),
          botPersonas: new Map(),
          botCounter: 1,
          lastBotActAt: new Map(),
          botRejected: new Map(),
          commandRate: new Map(),
          queue: Promise.resolve(),
        };
        if (state) {
          for (const sid of state.seatOrder) {
            room.botPersonas.set(sid, getBotPersona(state.seed, sid));
          }
        }
        this.rooms.set(room.id, room);
      } catch {
        // Skip corrupt saved room
      }
    }
  }

  private toLobbyInfo(room: RoomInternal): RoomLobbyInfo {
    return {
      roomId: room.id,
      phase: room.state ? room.state.phase : room.phase,
      hostSeatId: room.hostSeatId,
      seed: room.seed,
      maxSeats: room.maxSeats,
      maxTurns: room.maxTurns,
      firstHalfSec: room.firstHalfSec,
      secondHalfSec: room.secondHalfSec,
      modifiers: { ...room.modifiers },
      seats: room.lobbySeats.map((s) => ({ ...s })),
    };
  }

  private persist(room: RoomInternal): void {
    this.db.saveRoom(
      room.id,
      room.inviteCode,
      room.state ? room.state.phase : room.phase,
      RULES_VERSION,
      this.toLobbyInfo(room),
      room.state,
    );
  }

  private enqueue(room: RoomInternal, fn: () => void | Promise<void>): Promise<void> {
    const next = room.queue.then(fn, fn);
    room.queue = next.catch(() => {});
    return next;
  }

  createRoom(opts: {
    displayName?: string;
    nation?: NationId;
    maxSeats?: number;
    maxTurns?: number;
    botCount?: number;
    firstHalfSec?: number;
    secondHalfSec?: number;
    seed?: string;
    quickStart?: boolean;
    modifiers?: Partial<GameModifiers>;
  }): { roomId: string; inviteCode: string; seatId: string; resumeToken: string; lobby: RoomLobbyInfo } {
    const roomId = makeCode(6);
    const inviteCode = makeCode(8);
    const seed = opts.seed?.trim() || makeCode(8);
    const firstHalfSec = Math.max(15, Math.min(300, opts.firstHalfSec ?? 45));
    const secondHalfSec = Math.max(15, Math.min(300, opts.secondHalfSec ?? 90));
    const maxSeats = Math.max(2, Math.min(8, opts.maxSeats ?? 4));
    const maxTurns = Math.max(40, Math.min(250, opts.maxTurns ?? MAX_TURNS));
    const modifiers: GameModifiers = { ...DEFAULT_GAME_MODIFIERS, ...(opts.modifiers ?? {}) };
    const chosenNation: NationId =
      opts.nation && NATIONS.some((n) => n.id === opts.nation) ? opts.nation : 'rome';

    const hostSeatId = 's1';
    const lobbySeats: LobbySeat[] = [
      {
        id: hostSeatId,
        displayName: (opts.displayName ?? 'Игрок 1').trim().slice(0, 24) || 'Игрок 1',
        nation: chosenNation,
        controller: 'human',
        ready: Boolean(opts.quickStart),
        connected: false,
      },
    ];

    const desiredBots = Math.max(0, Math.min(7, opts.botCount ?? (opts.quickStart ? 3 : 1)));
    this.syncBots(lobbySeats, desiredBots);

    const room: RoomInternal = {
      id: roomId,
      inviteCode,
      hostSeatId,
      seed,
      maxSeats,
      maxTurns,
      desiredBots,
      firstHalfSec,
      secondHalfSec,
      modifiers,
      phase: 'lobby',
      lobbySeats,
      state: null,
      sockets: new Map(),
      disconnectTimers: new Map(),
      botPersonas: new Map(),
      botCounter: 1,
      lastBotActAt: new Map(),
      botRejected: new Map(),
      commandRate: new Map(),
      queue: Promise.resolve(),
    };

    this.rooms.set(roomId, room);
    if (opts.quickStart) {
      this.startMatchInternal(room);
    } else {
      this.persist(room);
    }

    const resumeToken = makeToken();
    this.db.saveSession(hashToken(resumeToken), roomId, hostSeatId);

    return {
      roomId,
      inviteCode,
      seatId: hostSeatId,
      resumeToken,
      lobby: this.toLobbyInfo(room),
    };
  }

  private syncBots(seats: LobbySeat[], desiredBots: number): void {
    const humans = seats.filter((s) => s.controller === 'human');
    const maxBots = Math.max(0, 8 - humans.length);
    const count = Math.min(maxBots, Math.max(humans.length === 1 ? 1 : 0, desiredBots));
    const currentBots = seats.filter((s) => s.controller === 'bot');

    while (currentBots.length > count) {
      const removed = currentBots.pop()!;
      const idx = seats.indexOf(removed);
      if (idx >= 0) seats.splice(idx, 1);
    }

    const usedNations = new Set<NationId>(seats.map((s) => s.nation));
    let botIdx = 1;
    while (currentBots.length < count) {
      const freeNation = NATIONS.find((n) => !usedNations.has(n.id))?.id ?? 'greece';
      usedNations.add(freeNation);
      let id = `b${botIdx++}`;
      while (seats.some((s) => s.id === id)) id = `b${botIdx++}`;
      const bot: LobbySeat = {
        id,
        displayName: `Бот · ${NATIONS.find((n) => n.id === freeNation)?.name ?? 'ИИ'}`,
        nation: freeNation,
        controller: 'bot',
        ready: true,
        connected: true,
      };
      seats.push(bot);
      currentBots.push(bot);
    }
  }

  joinRoom(
    roomId: string,
    opts: { displayName?: string; nation?: NationId; inviteCode?: string },
  ): { ok: true; roomId: string; seatId: string; resumeToken: string; lobby: RoomLobbyInfo } | { ok: false; error: string } {
    const room = this.rooms.get(roomId.toUpperCase());
    if (!room) return { ok: false, error: 'Комната не найдена' };
    if (opts.inviteCode && opts.inviteCode !== room.inviteCode) {
      return { ok: false, error: 'Неверный код приглашения' };
    }
    if (room.state) {
      return { ok: false, error: 'Матч уже начался. Используйте токен возврата.' };
    }

    const humans = room.lobbySeats.filter((s) => s.controller === 'human');
    if (humans.length >= 8) {
      return { ok: false, error: 'Комната заполнена' };
    }

    const usedNations = new Set(room.lobbySeats.map((s) => s.nation));
    let nation: NationId =
      opts.nation && NATIONS.some((n) => n.id === opts.nation) && !usedNations.has(opts.nation)
        ? opts.nation
        : NATIONS.find((n) => !usedNations.has(n.id))?.id ?? 'greece';

    // If a bot is holding the desired nation, reassign the bot
    if (opts.nation && usedNations.has(opts.nation)) {
      const botHolder = room.lobbySeats.find((s) => s.controller === 'bot' && s.nation === opts.nation);
      const swap = NATIONS.find((n) => !usedNations.has(n.id))?.id;
      if (botHolder && swap) {
        botHolder.nation = swap;
        botHolder.displayName = `Бот · ${NATIONS.find((n) => n.id === swap)?.name ?? 'ИИ'}`;
        nation = opts.nation;
      }
    }

    let idx = humans.length + 1;
    let seatId = `s${idx}`;
    while (room.lobbySeats.some((s) => s.id === seatId)) {
      idx += 1;
      seatId = `s${idx}`;
    }

    room.lobbySeats.push({
      id: seatId,
      displayName: (opts.displayName ?? `Игрок ${idx}`).trim().slice(0, 24) || `Игрок ${idx}`,
      nation,
      controller: 'human',
      ready: false,
      connected: false,
    });
    this.syncBots(room.lobbySeats, room.desiredBots);

    const resumeToken = makeToken();
    this.db.saveSession(hashToken(resumeToken), room.id, seatId);
    this.persist(room);
    this.broadcastLobby(room);

    return {
      ok: true,
      roomId: room.id,
      seatId,
      resumeToken,
      lobby: this.toLobbyInfo(room),
    };
  }

  getRoomInfo(roomId: string): { lobby: RoomLobbyInfo; inviteCode: string } | null {
    const room = this.rooms.get(roomId.toUpperCase());
    if (!room) return null;
    return { lobby: this.toLobbyInfo(room), inviteCode: room.inviteCode };
  }

  resolveSession(token: string): { roomId: string; seatId: string } | null {
    const ses = this.db.getSession(hashToken(token));
    if (!ses) return null;
    if (!this.rooms.has(ses.roomId)) return null;
    return ses;
  }

  attachSocket(roomId: string, seatId: string, ws: WebSocket): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;

    // Close previous control session before replacing
    const prev = room.sockets.get(seatId);
    if (prev && prev !== ws) {
      sendJson(prev, { kind: 'REPLACED', message: 'Открыта новая сессия управления' });
      try {
        prev.close(4001, 'Replaced by new session');
      } catch {
        // ignore
      }
    }
    const timer = room.disconnectTimers.get(seatId);
    if (timer) {
      clearTimeout(timer);
      room.disconnectTimers.delete(seatId);
    }

    room.sockets.set(seatId, ws);
    const lSeat = room.lobbySeats.find((s) => s.id === seatId);
    if (lSeat) lSeat.connected = true;

    if (room.state) {
      const s = room.state.seats[seatId];
      if (s) {
        s.connected = true;
        s.controller = 'human';
      }
      sendJson(ws, { kind: 'SNAPSHOT', view: projectView(room.state, seatId, Date.now()) });
      this.broadcastPatch(room);
    } else {
      this.broadcastLobby(room);
    }
    return true;
  }

  detachSocket(roomId: string, seatId: string, ws: WebSocket): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.sockets.get(seatId) !== ws) return;
    room.sockets.delete(seatId);

    const lSeat = room.lobbySeats.find((s) => s.id === seatId);
    if (lSeat) lSeat.connected = false;

    if (room.state) {
      const s = room.state.seats[seatId];
      if (s) s.connected = false;
      this.broadcastPatch(room);

      // Schedule bot takeover / host migration after 30s per network.md
      const timeout = setTimeout(() => {
        void this.enqueue(room, () => {
          if (!room.state) return;
          const seat = room.state.seats[seatId];
          if (!seat || seat.connected) return;
          seat.controller = 'bot';
          if (room.hostSeatId === seatId) {
            const nextHuman = room.state.seatOrder.find((id) => {
              const other = room.state!.seats[id]!;
              return other.connected && other.controller === 'human';
            });
            if (nextHuman) {
              room.hostSeatId = nextHuman;
              room.state.hostSeatId = nextHuman;
            }
          }
          const anyHuman = room.state.seatOrder.some((id) => room.state!.seats[id]?.connected);
          if (!anyHuman && room.state.phase === 'active') {
            room.state.pausedRemainingMs = Math.max(1000, room.state.deadlineMs - Date.now());
            room.state.phase = 'paused';
          }
          this.persist(room);
          this.broadcastPatch(room);
        });
      }, 30_000);
      timeout.unref?.();
      room.disconnectTimers.set(seatId, timeout);
    } else {
      this.broadcastLobby(room);
    }
  }

  handleMessage(roomId: string, seatId: string, msg: ClientWsMessage): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const ws = room.sockets.get(seatId);

    if (msg.kind === 'PING') {
      sendJson(ws, { kind: 'PONG', ts: msg.ts, serverTimeMs: Date.now() });
      return;
    }

    // Light rate limiting: max 25 msgs / second
    const now = Date.now();
    const rate = room.commandRate.get(seatId);
    if (!rate || now - rate.windowStart > 1000) {
      room.commandRate.set(seatId, { windowStart: now, count: 1 });
    } else {
      rate.count += 1;
      if (rate.count > 25) {
        sendJson(ws, { kind: 'ERROR', code: 'RATE_LIMITED', message: 'Слишком много команд' });
        return;
      }
    }

    void this.enqueue(room, () => {
      if (msg.kind === 'SYNC') {
        if (room.state) {
          sendJson(ws, { kind: 'SNAPSHOT', view: projectView(room.state, seatId, Date.now()) });
        } else {
          sendJson(ws, { kind: 'LOBBY', lobby: this.toLobbyInfo(room), mySeatId: seatId });
        }
        return;
      }

      if (msg.kind === 'LOBBY_SELECT_NATION') {
        if (room.state) return;
        const target = room.lobbySeats.find((s) => s.id === seatId);
        if (!target) return;
        if (!NATIONS.some((n) => n.id === msg.nation)) return;
        const takenByHuman = room.lobbySeats.some(
          (s) => s.id !== seatId && s.controller === 'human' && s.nation === msg.nation,
        );
        if (takenByHuman) {
          sendJson(ws, { kind: 'ERROR', code: 'SEAT_TAKEN', message: 'Держава уже занята' });
          return;
        }
        const botHolder = room.lobbySeats.find((s) => s.controller === 'bot' && s.nation === msg.nation);
        if (botHolder) {
          botHolder.nation = target.nation;
          botHolder.displayName = `Бот · ${NATIONS.find((n) => n.id === botHolder.nation)?.name ?? 'ИИ'}`;
        }
        target.nation = msg.nation as NationId;
        this.persist(room);
        this.broadcastLobby(room);
        return;
      }

      if (msg.kind === 'LOBBY_SET_READY') {
        if (room.state) return;
        const target = room.lobbySeats.find((s) => s.id === seatId);
        if (!target) return;
        target.ready = msg.ready;
        this.persist(room);
        this.broadcastLobby(room);
        return;
      }

      if (msg.kind === 'LOBBY_CONFIG') {
        if (room.state || seatId !== room.hostSeatId) return;
        if (msg.firstHalfSec !== undefined) room.firstHalfSec = msg.firstHalfSec;
        if (msg.secondHalfSec !== undefined) room.secondHalfSec = msg.secondHalfSec;
        if (msg.maxTurns !== undefined) room.maxTurns = msg.maxTurns;
        if (msg.seed !== undefined) room.seed = msg.seed.trim() || room.seed;
        if (msg.modifiers) {
          const next: GameModifiers = { ...room.modifiers };
          (Object.keys(msg.modifiers) as (keyof GameModifiers)[]).forEach((k) => {
            const v = msg.modifiers![k];
            if (v !== undefined) (next as Record<string, unknown>)[k] = v;
          });
          room.modifiers = next;
        }
        if (msg.botCount !== undefined) {
          room.desiredBots = Math.max(0, Math.min(7, msg.botCount));
          this.syncBots(room.lobbySeats, room.desiredBots);
        }
        this.persist(room);
        this.broadcastLobby(room);
        return;
      }

      if (msg.kind === 'LOBBY_START') {
        if (room.state || seatId !== room.hostSeatId) return;
        const humans = room.lobbySeats.filter((s) => s.controller === 'human');
        if (humans.length === 1 && room.lobbySeats.length < 2) {
          this.syncBots(room.lobbySeats, 1);
        }
        this.startMatchInternal(room);
        for (const [sid, sock] of room.sockets.entries()) {
          sendJson(sock, { kind: 'SNAPSHOT', view: projectView(room.state!, sid, Date.now()) });
        }
        return;
      }

      if (msg.kind === 'COMMAND') {
        this.applyCommandInternal(room, seatId, msg.command, Date.now());
        if (msg.command.type === 'READY' && msg.command.value) this.scheduleBotBurst(room);
      }
    });
  }

  private startMatchInternal(room: RoomInternal): void {
    const seats = room.lobbySeats.map((s) => ({
      id: s.id,
      displayName: s.displayName,
      nation: s.nation,
      controller: s.controller,
    }));
    const state = createMatch(
      {
        id: room.id,
        seats,
        maxTurns: room.maxTurns,
        firstHalfSec: room.firstHalfSec,
        secondHalfSec: room.secondHalfSec,
        hostSeatId: room.hostSeatId,
        startTimeMs: Date.now(),
        modifiers: room.modifiers,
      },
      room.seed,
    );
    room.state = state;
    room.phase = state.phase;
    for (const sid of state.seatOrder) {
      room.botPersonas.set(sid, getBotPersona(state.seed, sid));
    }
    this.persist(room);
  }

  /** Следующее действие бота с учётом отказов, полученных им в этом ходу. */
  private planBot(room: RoomInternal, seatId: string, nowMs: number): Command | null {
    const state = room.state!;
    const memory = room.botRejected.get(seatId);
    const rejected = memory?.turn === state.turn ? memory.keys : undefined;
    return planBotAction(projectView(state, seatId, nowMs), room.botPersonas.get(seatId) ?? 'builder', room.botCounter++, rejected);
  }

  private rememberRejection(room: RoomInternal, seatId: string, command: Command): void {
    const turn = room.state!.turn;
    const memory = room.botRejected.get(seatId);
    if (memory?.turn === turn) memory.keys.add(botActionKey(command));
    else room.botRejected.set(seatId, { turn, keys: new Set([botActionKey(command)]) });
  }

  private applyCommandInternal(room: RoomInternal, seatId: string, command: Command, nowMs: number): void {
    if (!room.state) {
      sendJson(room.sockets.get(seatId), { kind: 'ERROR', code: 'WRONG_PHASE', message: 'Матч ещё не начался' });
      return;
    }
    const result = applyCommand(room.state, seatId, command, nowMs);
    room.state = result.state;
    room.phase = result.state.phase;
    if (!result.receipt.ok && result.state.seats[seatId]?.controller === 'bot') this.rememberRejection(room, seatId, command);

    if (result.receipt.ok) {
      this.db.logCommand(room.id, result.state.turn, command.id, seatId, command, nowMs);
      this.persist(room);
    }

    sendJson(room.sockets.get(seatId), { kind: 'RECEIPT', receipt: result.receipt });
    this.broadcastPatch(room, result.events);
  }

  private broadcastLobby(room: RoomInternal): void {
    const lobby = this.toLobbyInfo(room);
    for (const [sid, ws] of room.sockets.entries()) {
      sendJson(ws, { kind: 'LOBBY', lobby, mySeatId: sid });
    }
  }

  private broadcastPatch(room: RoomInternal, events?: FeedRecord[]): void {
    if (!room.state) return;
    const now = Date.now();
    for (const [sid, ws] of room.sockets.entries()) {
      const view = projectView(room.state, sid, now);
      const safeEvents = events && events.length > 0 ? filterEventsForSeat(room.state, sid, events) : [];
      sendJson(ws, { kind: 'PATCH', seq: view.seq, view, ...(safeEvents.length > 0 ? { events: safeEvents } : {}) });
    }
  }

  private onTick(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (!room.state || room.state.phase !== 'active') continue;
      if (room.sockets.size === 0) continue; // pause CPU work when nobody is connected

      void this.enqueue(room, () => {
        if (!room.state || room.state.phase !== 'active') return;

        // 1. Deadline check
        if (now >= room.state.deadlineMs) {
          const closed = closeTurn(room.state, now);
          room.state = closed.state;
          room.phase = closed.state.phase;
          this.persist(room);
          this.broadcastPatch(room, closed.events);
          return;
        }

        // 2. Bot actions: rate-limited while humans play, in one burst once every human is ready
        const humansReady = room.state.seatOrder.every((id) => {
          const s = room.state!.seats[id]!;
          return s.controller === 'bot' || !s.alive || s.ready;
        });
        if (humansReady) {
          this.runBotBurst(room);
          return;
        }
        const minGapMs = 800;

        for (const sid of room.state.seatOrder) {
          const seat = room.state.seats[sid]!;
          if (seat.controller !== 'bot' || !seat.alive || seat.ready) continue;
          const lastAt = room.lastBotActAt.get(sid) ?? 0;
          if (now - lastAt < minGapMs) continue;

          const cmd = this.planBot(room, sid, now);
          if (cmd) {
            room.lastBotActAt.set(sid, now);
            this.applyCommandInternal(room, sid, cmd, now);
            if (!room.state || room.state.phase !== 'active') return;
          }
        }
      });
    }
  }

  /**
   * Люди уже закончили ход и ждут, поэтому боты доигрывают свои команды подряд, без пауз.
   * Бюджет времени не даёт одной комнате задержать остальные: между порциями сервер обслуживает других.
   */
  private runBotBurst(room: RoomInternal): void {
    const now = Date.now();
    const turn = room.state!.turn;
    const events: FeedRecord[] = [];
    let applied = false;
    const active = () => room.state!.phase === 'active' && room.state!.turn === turn;

    let acted = true;
    while (acted && active() && Date.now() - now < BOT_BURST_BUDGET_MS) {
      acted = false;
      for (const sid of room.state!.seatOrder) {
        const seat = room.state!.seats[sid]!;
        if (seat.controller !== 'bot' || !seat.alive || seat.ready) continue;
        const cmd = this.planBot(room, sid, now);
        if (!cmd) continue;
        const result = applyCommand(room.state!, sid, cmd, now);
        room.state = result.state;
        room.lastBotActAt.set(sid, now);
        acted = true;
        if (result.receipt.ok) {
          applied = true;
          this.db.logCommand(room.id, result.state.turn, cmd.id, sid, cmd, now);
        } else {
          this.rememberRejection(room, sid, cmd);
        }
        events.push(...result.events);
        if (!active()) break;
      }
    }
    room.phase = room.state!.phase;
    if (!applied) return;
    this.persist(room);
    this.broadcastPatch(room, events);
    if (acted && active()) this.scheduleBotBurst(room);
  }

  /** Продолжает ход ботов сразу после текущих сообщений, если все люди по-прежнему готовы. */
  private scheduleBotBurst(room: RoomInternal): void {
    setImmediate(() => {
      void this.enqueue(room, () => {
        const state = room.state;
        if (!state || state.phase !== 'active' || room.sockets.size === 0 || Date.now() >= state.deadlineMs) return;
        const seats = state.seatOrder.map((id) => state.seats[id]!);
        if (seats.some((s) => s.controller !== 'bot' && s.alive) && seats.every((s) => s.controller === 'bot' || !s.alive || s.ready)) this.runBotBurst(room);
      });
    });
  }

  getStats(): { rooms: number } {
    return { rooms: this.rooms.size };
  }

  close(): void {
    clearInterval(this.tickHandle);
  }
}

export type { ErrorCode };
