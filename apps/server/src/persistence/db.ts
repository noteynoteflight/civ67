import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { MatchState } from '@veka/rules';

export interface SavedRoomRecord {
  roomId: string;
  inviteCode: string;
  phase: string;
  rulesVersion: number;
  stateJson: string;
  lobbyJson: string;
  updatedAt: number;
}

export class VekaDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        room_id TEXT PRIMARY KEY,
        invite_code TEXT NOT NULL,
        phase TEXT NOT NULL,
        rules_version INTEGER NOT NULL,
        state_json TEXT,
        lobby_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        seat_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS command_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL,
        turn INTEGER NOT NULL,
        command_id TEXT NOT NULL,
        seat_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        received_at INTEGER NOT NULL
      );
    `);
  }

  ping(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  saveRoom(
    roomId: string,
    inviteCode: string,
    phase: string,
    rulesVersion: number,
    lobby: unknown,
    state: MatchState | null,
  ): void {
    this.db
      .prepare(`
        INSERT INTO rooms (room_id, invite_code, phase, rules_version, state_json, lobby_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(room_id) DO UPDATE SET
          phase = excluded.phase,
          rules_version = excluded.rules_version,
          state_json = excluded.state_json,
          lobby_json = excluded.lobby_json,
          updated_at = excluded.updated_at
      `)
      .run(
        roomId,
        inviteCode,
        phase,
        rulesVersion,
        state ? JSON.stringify(state) : null,
        JSON.stringify(lobby),
        Date.now(),
      );
  }

  saveSession(tokenHash: string, roomId: string, seatId: string): void {
    this.db
      .prepare(`
        INSERT OR REPLACE INTO sessions (token_hash, room_id, seat_id, created_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(tokenHash, roomId, seatId, Date.now());
  }

  getSession(tokenHash: string): { roomId: string; seatId: string } | null {
    const row = this.db
      .prepare('SELECT room_id, seat_id FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { room_id: string; seat_id: string } | undefined;
    if (!row) return null;
    return { roomId: row.room_id, seatId: row.seat_id };
  }

  logCommand(roomId: string, turn: number, commandId: string, seatId: string, payload: unknown, receivedAt: number): void {
    this.db
      .prepare(`
        INSERT INTO command_events (room_id, turn, command_id, seat_id, payload_json, received_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(roomId, turn, commandId, seatId, JSON.stringify(payload), receivedAt);
  }

  loadActiveRooms(): SavedRoomRecord[] {
    const rows = this.db
      .prepare('SELECT room_id, invite_code, phase, rules_version, state_json, lobby_json, updated_at FROM rooms')
      .all() as {
      room_id: string;
      invite_code: string;
      phase: string;
      rules_version: number;
      state_json: string | null;
      lobby_json: string;
      updated_at: number;
    }[];
    return rows.map((r) => ({
      roomId: r.room_id,
      inviteCode: r.invite_code,
      phase: r.phase,
      rulesVersion: r.rules_version,
      stateJson: r.state_json ?? '',
      lobbyJson: r.lobby_json,
      updatedAt: r.updated_at,
    }));
  }

  close(): void {
    this.db.close();
  }
}
