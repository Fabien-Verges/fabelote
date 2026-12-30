// ── SQLite ───────────────────────────────────────────────────────────────────
// Only PAUSED games live on disk. A running game is pure RAM: it changes several
// times a second and nothing outside the process needs to see it. A paused one
// changes almost never — at the pause itself, and when somebody claims a seat —
// so a plain synchronous write at those two moments is enough, with no debounce
// machinery to get wrong.
//
// WAL on the NFS volume works — fabenclos already does it — strictly on the
// condition of a single writer. `belote-api` must never run two replicas.

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { DATA_PATH } from './config';

const file = path.join(DATA_PATH, 'belote.db');
fs.mkdirSync(DATA_PATH, { recursive: true });

export const db = new Database(file);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS paused_rooms (
    code           TEXT PRIMARY KEY,
    name           TEXT    NOT NULL,
    is_private     INTEGER NOT NULL,
    host_id        TEXT    NOT NULL,
    target         INTEGER NOT NULL,
    schema_version INTEGER NOT NULL,
    state          TEXT    NOT NULL,
    paused_at      INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );

  -- Denormalised on purpose: the home screen looks a game up by nickname, and
  -- that must not mean parsing every stored blob.
  CREATE TABLE IF NOT EXISTS paused_seats (
    code      TEXT    NOT NULL,
    seat      INTEGER NOT NULL,
    player_id TEXT    NOT NULL,
    name      TEXT    NOT NULL,
    name_key  TEXT    NOT NULL,
    avatar    TEXT    NOT NULL,
    is_bot    INTEGER NOT NULL,
    PRIMARY KEY (code, seat),
    FOREIGN KEY (code) REFERENCES paused_rooms(code) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_paused_name   ON paused_seats(name_key);
  CREATE INDEX IF NOT EXISTS idx_paused_player ON paused_seats(player_id);
  CREATE INDEX IF NOT EXISTS idx_paused_age    ON paused_rooms(paused_at);
`);

// ── Growing the table without losing what is on it ───────────────────────────
// A room used to be a belote table, so `target` was a column. It now holds a
// game id, a settings bag and a chair count. SQLite has no
// ADD COLUMN IF NOT EXISTS, so the columns are added one by one after asking
// what is already there.
//
// DEFAULT 'belote' is what makes this safe on a live volume: every row that
// exists today WAS belote, so the default is not a guess, it is the truth.
//
// `target` is deliberately kept. It is NOT NULL with no default, so dropping it
// would mean rebuilding the table on an NFS volume with real paused games on it,
// to save one integer. It is written and never read again.
{
  const present = new Set(
    (db.pragma('table_info(paused_rooms)') as { name: string }[]).map((c) => c.name),
  );
  if (!present.has('game_id')) {
    db.exec("ALTER TABLE paused_rooms ADD COLUMN game_id TEXT NOT NULL DEFAULT 'belote'");
  }
  if (!present.has('settings')) {
    db.exec("ALTER TABLE paused_rooms ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'");
  }
  if (!present.has('seat_count')) {
    db.exec('ALTER TABLE paused_rooms ADD COLUMN seat_count INTEGER NOT NULL DEFAULT 4');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_paused_game ON paused_rooms(game_id)');
}

export interface PausedRow {
  code:           string;
  name:           string;
  is_private:     number;
  host_id:        string;
  /** Belote's score target, kept only so the pre-multi-game column stays valid. */
  target:         number;
  game_id:        string;
  /** The module's settings, as JSON. */
  settings:       string;
  seat_count:     number;
  schema_version: number;
  state:          string;
  paused_at:      number;
  updated_at:     number;
}

export interface SeatRow {
  code:      string;
  seat:      number;
  player_id: string;
  name:      string;
  name_key:  string;
  avatar:    string;
  is_bot:    number;
}

/**
 * Nicknames are matched on this, never raw: "Fabinou", "fabinou" and "FABINOU"
 * are the same person coming back, and an accent typed differently should not
 * lock somebody out of their own game.
 */
export function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const stmt = {
  upsertRoom: db.prepare(`
    INSERT INTO paused_rooms (code, name, is_private, host_id, target, game_id, settings,
                              seat_count, schema_version, state, paused_at, updated_at)
    VALUES (@code, @name, @is_private, @host_id, @target, @game_id, @settings,
            @seat_count, @schema_version, @state, @paused_at, @updated_at)
    ON CONFLICT(code) DO UPDATE SET
      name = @name, is_private = @is_private, host_id = @host_id, target = @target,
      game_id = @game_id, settings = @settings, seat_count = @seat_count,
      schema_version = @schema_version, state = @state, updated_at = @updated_at
  `),
  clearSeats: db.prepare('DELETE FROM paused_seats WHERE code = ?'),
  insertSeat: db.prepare(`
    INSERT INTO paused_seats (code, seat, player_id, name, name_key, avatar, is_bot)
    VALUES (@code, @seat, @player_id, @name, @name_key, @avatar, @is_bot)
  `),
  getRoom:    db.prepare('SELECT * FROM paused_rooms WHERE code = ?'),
  deleteRoom: db.prepare('DELETE FROM paused_rooms WHERE code = ?'),
  codeTaken:  db.prepare('SELECT 1 FROM paused_rooms WHERE code = ?'),
  byName:     db.prepare(`
    SELECT r.* FROM paused_rooms r
    JOIN paused_seats s ON s.code = r.code
    WHERE s.name_key = ? AND s.is_bot = 0
    ORDER BY r.paused_at DESC LIMIT 20
  `),
  byPlayer:   db.prepare(`
    SELECT r.* FROM paused_rooms r
    JOIN paused_seats s ON s.code = r.code
    WHERE s.player_id = ?
    ORDER BY r.paused_at DESC LIMIT 20
  `),
  seatsOf:    db.prepare('SELECT * FROM paused_seats WHERE code = ? ORDER BY seat'),
  expired:    db.prepare('SELECT code FROM paused_rooms WHERE paused_at < ?'),
  count:      db.prepare('SELECT COUNT(*) AS n FROM paused_rooms'),
};

export function savePausedRow(row: PausedRow, seats: SeatRow[]): void {
  const write = db.transaction(() => {
    stmt.upsertRoom.run(row as unknown as Record<string, unknown>);
    stmt.clearSeats.run(row.code);
    for (const seat of seats) stmt.insertSeat.run(seat as unknown as Record<string, unknown>);
  });
  write();
}

export function loadPausedRow(code: string): PausedRow | undefined {
  return stmt.getRoom.get(code) as PausedRow | undefined;
}

export function deletePausedRow(code: string): void {
  stmt.deleteRoom.run(code);
}

/** A code must be unique across live rooms AND stored ones, or a pause would collide. */
export function pausedCodeExists(code: string): boolean {
  return stmt.codeTaken.get(code) !== undefined;
}

export function pausedByName(key: string): PausedRow[] {
  return stmt.byName.all(key) as PausedRow[];
}

export function pausedByPlayer(playerId: string): PausedRow[] {
  return stmt.byPlayer.all(playerId) as PausedRow[];
}

export function pausedSeats(code: string): SeatRow[] {
  return stmt.seatsOf.all(code) as SeatRow[];
}

/** Codes whose games have sat untouched past the retention window. */
export function expiredCodes(cutoff: number): string[] {
  return (stmt.expired.all(cutoff) as { code: string }[]).map((r) => r.code);
}

export function pausedCount(): number {
  return (stmt.count.get() as { n: number }).n;
}

export function closeDb(): void {
  try { db.close(); } catch { /* already closed */ }
}
