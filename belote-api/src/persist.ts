// ── Pausing a game onto disk ─────────────────────────────────────────────────
// Serialisation is written out by hand rather than JSON.stringify(room): the
// room holds timer handles, which do not serialise, and Maps, which stringify to
// `{}`. An explicit shape also means a field added to Room later cannot leak
// into the file by accident.
//
// `schema_version` exists so a snapshot whose shape no longer matches can be
// dropped cleanly instead of crashing a deploy.

import {
  PausedRow, SeatRow, deletePausedRow, loadPausedRow, nameKey, pausedByName, pausedByPlayer,
  pausedSeats, savePausedRow,
} from './db';
import { Room, RoomPhase, SeatOccupant } from './rooms';
import { moduleOf } from './games';
import { Json, SettingValue, emptyClock } from './games/types';

/**
 * The room envelope's version — not the game's. A module carries its own
 * `stateVersion` INSIDE the blob, so coinche can change its state shape without
 * anything global moving, and without belote's snapshots being touched.
 *
 * 1 → 2: a room stopped being a belote table. `targetScore` became
 * `settings.target`, and the `{ match, deal }` pair became an opaque `state`.
 */
export const SCHEMA_VERSION = 2;

interface PersistedRoom {
  code:      string;
  name:      string;
  isPrivate: boolean;
  hostId:    string;
  phase:     RoomPhase;
  createdAt: number;
  pausedAt:  number;
  seats:     (SeatOccupant | null)[];
  gameId:    string;
  settings:  Record<string, SettingValue>;
  stateVersion: number;
  /**
   * Whatever the module handed over — for belote, the match and the deal, hands
   * included. `Deal.hands` is marked server-only because it must never reach the
   * wire; this is our own disk, on our own volume, and a game cannot be restored
   * without them.
   */
  state:     Json;
}

/** What the home screen shows for a game waiting to be picked up again. */
export interface PausedSummary {
  /** Present only when the caller has already proved they know it. */
  code:       string | null;
  name:       string;
  gameId:     string;
  gameLabel:  string;
  /** « partie en 500 pts », rendered by the module. */
  line:       string;
  /** Per team for a team game, per seat otherwise. */
  scores:     number[];
  /** Hands played so far. */
  round:      number;
  /** TRANSITIONAL, for a browser still holding the pre-picker bundle. */
  target:     number;
  dealNumber: number;
  pausedAt:   number;
  expiresAt:  number;
  players:    { seat: number; name: string; avatar: string; isBot: boolean }[];
  /** How this game was found, which decides whether the code must be typed. */
  via:        'code' | 'seat' | 'name';
}

// ── Writing ──────────────────────────────────────────────────────────────────

export function saveRoom(room: Room, pausedAt = Date.now()): void {
  const mod = moduleOf(room.gameId);
  const snapshot: PersistedRoom = {
    code:      room.code,
    name:      room.name,
    isPrivate: room.isPrivate,
    hostId:    room.hostId,
    phase:     room.phase,
    createdAt: room.createdAt,
    pausedAt:  room.pausedAt ?? pausedAt,
    seats:     room.seats,
    gameId:    room.gameId,
    settings:  { ...room.settings },
    stateVersion: mod?.stateVersion ?? 0,
    state:     room.game === null ? null : (mod?.serialise(room.game as never) ?? null),
  };

  const now = Date.now();
  const row: PausedRow = {
    code:           room.code,
    name:           room.name,
    is_private:     room.isPrivate ? 1 : 0,
    host_id:        room.hostId,
    // Written for the old column's sake and never read back. Zero when the game
    // has no such notion, which is most of them.
    target:         Number(room.settings.target ?? 0),
    game_id:        room.gameId,
    settings:       JSON.stringify(snapshot.settings),
    seat_count:     room.seats.length,
    schema_version: SCHEMA_VERSION,
    state:          JSON.stringify(snapshot),
    paused_at:      snapshot.pausedAt,
    updated_at:     now,
  };

  const seats: SeatRow[] = [];
  room.seats.forEach((occupant, seat) => {
    if (!occupant) return;
    seats.push({
      code:      room.code,
      seat,
      player_id: occupant.playerId,
      name:      occupant.name,
      name_key:  nameKey(occupant.name),
      avatar:    occupant.avatar,
      // A stand-in is a bot holding a live player's chair: it must stay
      // findable by that player's nickname.
      is_bot:    occupant.isBot && !occupant.standIn ? 1 : 0,
    });
  });

  savePausedRow(row, seats);
}

export function forgetRoom(code: string): void {
  deletePausedRow(code);
}

// ── Reading ──────────────────────────────────────────────────────────────────

/**
 * A ladder, not a wall. The old code rejected any version but the current one
 * and its caller then DELETED the row — bumping the version would have wiped
 * every paused game in production the first time somebody tried to wake one.
 *
 * That the v1 → v2 step is a pure rename is not luck. It is why the belote
 * module's state is the `{ match, deal }` pair the room used to hold in two
 * fields: chosen so this migration could be shown to lose nothing.
 */
function migrate(raw: Record<string, unknown>, from: number): PersistedRoom | null {
  let data = raw;
  let version = from;

  if (version === 1) {
    data = {
      code:      data.code,
      name:      data.name,
      isPrivate: data.isPrivate,
      hostId:    data.hostId,
      phase:     data.phase,
      createdAt: data.createdAt,
      pausedAt:  data.pausedAt,
      seats:     data.seats,
      // v1 was ALWAYS belote — there was no other game to be.
      gameId:    'belote',
      settings:  { target: data.targetScore },
      stateVersion: 1,
      state:     { match: data.match, deal: data.deal },
    };
    version = 2;
  }

  return version === SCHEMA_VERSION ? (data as unknown as PersistedRoom) : null;
}

function parse(row: PausedRow): PersistedRoom | null {
  try {
    const raw = JSON.parse(row.state) as Record<string, unknown>;
    const data = migrate(raw, row.schema_version);
    if (!data) return null;
    if (!Array.isArray(data.seats) || data.seats.length === 0) return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * Rebuilds a live Room from a snapshot. Everything volatile starts empty: no
 * timers, nobody marked ready, nobody connected. A restored game always comes
 * back PAUSED — rearming the clock is a deliberate act by the host, never a side
 * effect of the server starting up.
 */
export function reviveRoom(code: string): Room | null {
  const row = loadPausedRow(code);
  if (!row) return null;

  const data = parse(row);
  if (!data) {
    // An envelope we can no longer read is worse than none: drop it rather than
    // leave a game that can be listed but never resumed.
    deletePausedRow(code);
    return null;
  }

  const mod = moduleOf(data.gameId);
  if (!mod) {
    // A game THIS BUILD does not have. Almost certainly a rollback, and the row
    // will make sense again the moment the newer build is back. Keeping it costs
    // nothing; deleting it would let one bad deploy erase a month of games.
    console.warn(`[persist] ${code} : jeu inconnu « ${data.gameId} », réveil refusé`);
    return null;
  }
  if (!mod.seats.allowed.includes(data.seats.length)) {
    deletePausedRow(code);
    return null;
  }

  const state = data.state === null
    ? null
    : mod.deserialise(data.state, data.settings, data.seats.length);
  if (data.state !== null && state === null) {
    // The module itself says it cannot read this. Nobody else can either.
    deletePausedRow(code);
    return null;
  }

  return {
    peeking:     null,
    ready:       new Set(),
    atLobby:     new Set(),
    // Une partie qui se réveille n'a personne dans la pièce : les spectateurs
    // reviennent par le lien, comme les joueurs.
    watchers:    new Set(),
    id:          code,
    code:        data.code,
    name:        data.name,
    isPrivate:   data.isPrivate,
    hostId:      data.hostId,
    phase:       data.phase,
    paused:      true,
    pausedAt:    data.pausedAt,
    seats:       data.seats,
    seq:         0,
    createdAt:   data.createdAt,
    lastActivity: Date.now(),
    gameId:      data.gameId,
    settings:    data.settings,
    game:        state,
    // A restored game comes back with a stopped clock. Rearming it is a
    // deliberate act by the host, never a side effect of a server starting up.
    clock:       emptyClock(),
    turnTimer:   null,
    phaseTimer:  null,
    graceTimers: new Map(),
    // Voice is never persisted: it is a live conversation, not game state.
    voice:       new Map(),
    rateLog:     new Map(),
  };
}

// ── Lookup for the home screen ───────────────────────────────────────────────

function summarise(row: PausedRow, via: PausedSummary['via'], retentionMs: number): PausedSummary {
  const data = parse(row);
  const seats = pausedSeats(row.code);
  const mod = data ? moduleOf(data.gameId) : undefined;

  // A game this build does not know still gets listed, as a table waiting rather
  // than a table lost: dropping it from the home screen would look, to the
  // player, exactly like their game having been deleted.
  const state = mod && data && data.state !== null
    ? mod.deserialise(data.state, data.settings, data.seats.length)
    : null;

  const summary = mod && state
    ? mod.summary({
        state: state as never,
        settings: data!.settings,
        seats: data!.seats.map((o) =>
          o ? { name: o.name, avatar: o.avatar, isBot: o.isBot, standIn: o.standIn === true, connected: false } : null),
        clock: emptyClock(),
        ready: [],
        peeking: null,
        now: row.paused_at,
      })
    : null;

  return {
    // The code is a password: handed back only to somebody who already had it,
    // or who holds a seat in the game. A nickname match must be confirmed by
    // typing it.
    code:       via === 'name' ? null : row.code,
    name:       row.name,
    gameId:     data?.gameId ?? row.game_id,
    gameLabel:  mod?.label ?? (data?.gameId ?? row.game_id),
    line:       summary?.line ?? '',
    scores:     summary?.scores ?? [],
    round:      summary?.round ?? 0,
    target:     row.target,
    dealNumber: summary?.round ?? 0,
    pausedAt:   row.paused_at,
    expiresAt:  row.paused_at + retentionMs,
    players: seats.map((s) => ({
      seat: s.seat, name: s.name, avatar: s.avatar, isBot: s.is_bot === 1,
    })),
    via,
  };
}

/**
 * Games this player could pick up again, from three angles: codes their browser
 * remembered, a seat still carrying their playerId, and their nickname. The
 * first two are proof enough to hand the code back; the third is only a hint.
 */
export function findPausedFor(
  playerId: string,
  name: string,
  codes: string[],
  retentionMs: number,
): { list: PausedSummary[]; codes: Set<string> } {
  const found = new Map<string, PausedSummary>();

  const add = (row: PausedRow | undefined, via: PausedSummary['via']) => {
    if (!row) return;
    const already = found.get(row.code);
    // A stronger claim wins: holding the code beats holding a seat, which beats
    // merely sharing a nickname.
    const rank = { code: 3, seat: 2, name: 1 } as const;
    if (already && rank[already.via] >= rank[via]) return;
    found.set(row.code, summarise(row, via, retentionMs));
  };

  // Capped: without a bound this is a code-guessing oracle.
  for (const code of codes.slice(0, 10)) add(loadPausedRow(code), 'code');
  for (const row of pausedByPlayer(playerId)) add(row, 'seat');
  for (const row of pausedByName(nameKey(name))) add(row, 'name');

  // The codes come back alongside the summaries because a nickname match hides
  // its own code, and the caller still has to recognise the same game when it
  // meets it again in memory.
  return {
    list:  [...found.values()].sort((a, b) => b.pausedAt - a.pausedAt),
    codes: new Set(found.keys()),
  };
}

/** The one game a code points at, for a player who has just typed it in. */
export function pausedByCode(code: string, retentionMs: number): PausedSummary | null {
  const row = loadPausedRow(code);
  return row ? summarise(row, 'code', retentionMs) : null;
}
