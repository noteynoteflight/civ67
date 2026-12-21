import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { NationId } from '@veka/content';
import { ClientWsMessageSchema, DEFAULT_GAME_MODIFIERS, GameModifiersSchema, type GameModifiers, type MapPreviewResponse } from '@veka/protocol';
import { generateMap, summarizeGeneratedMap } from '@veka/rules';
import { VekaDatabase } from './persistence/db.js';
import { RoomManager } from './rooms/roomManager.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface ServerConfig {
  port: number;
  host: string;
  dbPath: string;
  clientDistPath?: string;
}

export async function buildServer(cfg: ServerConfig) {
  const app = Fastify({ logger: false });
  const db = new VekaDatabase(cfg.dbPath);
  const rooms = new RoomManager(db);

  await app.register(fastifyWebsocket, {
    options: { maxPayload: 64 * 1024 },
  });

  app.get('/healthz', async (_req, reply) => {
    const ok = db.ping();
    return reply.code(ok ? 200 : 503).send({ ok, rooms: rooms.getStats().rooms });
  });

  const mergeMods = (base: GameModifiers, patch?: Partial<{ [K in keyof GameModifiers]: GameModifiers[K] | undefined }>): GameModifiers => {
    const out: GameModifiers = { ...base };
    if (!patch) return out;
    (Object.keys(patch) as (keyof GameModifiers)[]).forEach((k) => {
      const v = patch[k];
      if (v !== undefined) (out as Record<string, unknown>)[k] = v;
    });
    return out;
  };

  app.post('/api/preview-map', async (req, reply) => {
    const body = (req.body ?? {}) as {
      seed?: string;
      playerCount?: number;
      modifiers?: Partial<GameModifiers>;
    };
    const seed = (body.seed ?? 'ATLAS').toString().trim().slice(0, 64) || 'ATLAS';
    const playerCount = Math.max(2, Math.min(8, Math.floor(Number(body.playerCount) || 4)));
    const parsedMods = GameModifiersSchema.partial().safeParse(body.modifiers ?? {});
    const mods: GameModifiers = mergeMods(DEFAULT_GAME_MODIFIERS, parsedMods.success ? parsedMods.data : undefined);
    const map = generateMap(playerCount, seed, undefined, undefined, {
      mapType: mods.mapType,
      mapSize: mods.mapSize,
      waterLevel: mods.waterLevel,
      resourceDensity: mods.resourceDensity,
      naturalWonders: mods.naturalWonders,
      ruinsEnabled: mods.ruinsEnabled,
    });
    const stats = summarizeGeneratedMap(map);
    const resp: MapPreviewResponse = {
      width: map.width,
      height: map.height,
      seed,
      mapType: mods.mapType,
      tiles: Object.values(map.tiles).map((t) => ({
        q: t.q,
        r: t.r,
        t: t.terrain,
        ...(t.rivers.length > 0 ? { rv: true } : {}),
        ...(t.resource ? { rs: true } : {}),
        ...(t.naturalWonder ? { nw: t.naturalWonder } : {}),
        ...(t.ruins ? { ru: true } : {}),
      })),
      starts: map.starts,
      stats,
    };
    return reply.send(resp);
  });

  app.post('/api/rooms', async (req, reply) => {
    const body = (req.body ?? {}) as {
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
    };
    const parsedMods = GameModifiersSchema.partial().safeParse(body.modifiers ?? {});
    const mergedMods = parsedMods.success ? mergeMods(DEFAULT_GAME_MODIFIERS, parsedMods.data) : undefined;
    const created = rooms.createRoom({
      ...body,
      ...(mergedMods ? { modifiers: mergedMods } : {}),
    });
    return reply.code(201).send(created);
  });

  app.get('/api/rooms/:id', async (req, reply) => {
    const params = req.params as { id: string };
    const info = rooms.getRoomInfo(params.id);
    if (!info) return reply.code(404).send({ error: 'Комната не найдена' });
    return reply.send({ lobby: info.lobby });
  });

  app.post('/api/rooms/:id/join', async (req, reply) => {
    const params = req.params as { id: string };
    const body = (req.body ?? {}) as {
      displayName?: string;
      nation?: NationId;
      inviteCode?: string;
    };
    const joined = rooms.joinRoom(params.id, body);
    if (!joined.ok) {
      return reply.code(400).send({ error: joined.error });
    }
    return reply.send(joined);
  });

  app.post('/api/session/check', async (req, reply) => {
    const body = (req.body ?? {}) as { token?: string };
    if (!body.token) return reply.code(400).send({ ok: false });
    const ses = rooms.resolveSession(body.token);
    if (!ses) return reply.code(404).send({ ok: false });
    return reply.send({ ok: true, roomId: ses.roomId, seatId: ses.seatId });
  });

  app.get('/ws', { websocket: true }, (socket, req) => {
    const url = new URL(req.url, `http://${req.headers.host ?? '127.0.0.1'}`);
    const token = url.searchParams.get('token') ?? '';
    const session = rooms.resolveSession(token);
    if (!session) {
      socket.send(JSON.stringify({ kind: 'ERROR', code: 'UNAUTHORIZED', message: 'Недействительная сессия' }));
      socket.close(4003, 'Unauthorized');
      return;
    }

    const attached = rooms.attachSocket(session.roomId, session.seatId, socket);
    if (!attached) {
      socket.close(4004, 'Room not found');
      return;
    }

    socket.on('message', (raw: Buffer) => {
      try {
        const text = raw.toString('utf8');
        if (text.length > 64 * 1024) return;
        const parsed = ClientWsMessageSchema.safeParse(JSON.parse(text));
        if (!parsed.success) {
          socket.send(
            JSON.stringify({ kind: 'ERROR', code: 'INVALID_COMMAND', message: 'Неверный формат сообщения' }),
          );
          return;
        }
        rooms.handleMessage(session.roomId, session.seatId, parsed.data);
      } catch {
        socket.send(
          JSON.stringify({ kind: 'ERROR', code: 'INVALID_COMMAND', message: 'Ошибка разбора JSON' }),
        );
      }
    });

    socket.on('close', () => {
      rooms.detachSocket(session.roomId, session.seatId, socket);
    });
  });

  // Serve built client static files if present
  const distDir = cfg.clientDistPath ?? resolve(__dirname, '../../client/dist');
  if (existsSync(distDir)) {
    await app.register(fastifyStatic, {
      root: distDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    rooms.close();
    db.close();
  });

  return { app, db, rooms };
}

// Entrypoint when executed directly
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 3180);
  // On Railway (PORT env provided by platform), bind to 0.0.0.0 so Railway proxy reaches container.
  // For local dev without HOST/PORT override, bind to 127.0.0.1 per AGENTS.md.
  const host = process.env.HOST ?? (process.env.RAILWAY_ENVIRONMENT || process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const dbPath =
    process.env.VEKA_DB_PATH ??
    (existsSync('/data') ? '/data/veka.sqlite' : resolve(process.cwd(), 'veka.sqlite'));

  const { app } = await buildServer({ port, host, dbPath });
  await app.listen({ port, host });
  console.log(`Veka server listening on http://${host}:${port} (db: ${dbPath})`);

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, async () => {
      await app.close();
      process.exit(0);
    });
  }
}
