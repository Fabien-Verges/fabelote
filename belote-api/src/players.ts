// ── Player identity ──────────────────────────────────────────────────────────
// There are no accounts: a player is a nickname plus a pair (playerId, token)
// kept in localStorage. The token matters — playerIds travel in room payloads,
// so without a secret anyone could claim someone else's seat and, once a game is
// running, see their hand.

import { randomBytes, randomUUID } from 'crypto';
import { AVATAR_COUNT, AVATAR_FAMILIES, MAX_NAME_LENGTH, MAX_ROOM_NAME_LENGTH } from './config';

export interface PlayerSession {
  playerId: string;
  token:    string;
  name:     string;
  avatar:   string;
  roomCode: string | null;
  lastSeen: number;
  sockets:  Set<string>;
}

const players  = new Map<string, PlayerSession>();
const bySocket = new Map<string, string>();   // socketId -> playerId

/** Trim, collapse and clamp free text. Returns null when nothing usable is left. */
function sanitizeText(raw: unknown, limit: number): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
  return cleaned.length > 0 ? cleaned : null;
}

export function sanitizeName(raw: unknown): string | null {
  return sanitizeText(raw, MAX_NAME_LENGTH);
}

/** Room names get their own, longer budget: they quote a nickname inside them. */
export function sanitizeRoomName(raw: unknown): string | null {
  return sanitizeText(raw, MAX_ROOM_NAME_LENGTH);
}

/**
 * Validate an avatar id against the catalogue. Ids are echoed to every other
 * player, so a free-form string would let one client inject markup into another
 * client's DOM. Falls back to the first critter rather than failing.
 */
export function sanitizeAvatar(raw: unknown): string {
  if (typeof raw === 'string') {
    const match = /^([a-z]{2})-(\d{2})$/.exec(raw);
    if (match && (AVATAR_FAMILIES as readonly string[]).includes(match[1])) {
      const index = parseInt(match[2], 10);
      if (index >= 0 && index < AVATAR_COUNT) return raw;
    }
  }
  return 'av-00';
}

/**
 * Resolve the caller's identity. An existing pair is honoured only when the
 * token matches; anything else mints a fresh identity rather than failing, so a
 * player whose session expired simply starts over instead of being locked out.
 */
export function identify(
  playerId: unknown,
  token: unknown,
  name: string,
  avatar: string,
): PlayerSession {
  if (typeof playerId === 'string' && typeof token === 'string') {
    const existing = players.get(playerId);
    if (existing && existing.token === token) {
      existing.name = name;
      existing.avatar = avatar;
      existing.lastSeen = Date.now();
      return existing;
    }
  }

  const session: PlayerSession = {
    playerId: randomUUID(),
    token:    randomBytes(32).toString('hex'),
    name,
    avatar,
    roomCode: null,
    lastSeen: Date.now(),
    sockets:  new Set(),
  };
  players.set(session.playerId, session);
  return session;
}

export function getPlayer(playerId: string): PlayerSession | undefined {
  return players.get(playerId);
}

export function playerOfSocket(socketId: string): PlayerSession | undefined {
  const playerId = bySocket.get(socketId);
  return playerId ? players.get(playerId) : undefined;
}

export function attachSocket(session: PlayerSession, socketId: string): void {
  // Two tabs for the same player are allowed; both stay in sync because every
  // emit fans out over the whole socket set.
  session.sockets.add(socketId);
  session.lastSeen = Date.now();
  bySocket.set(socketId, session.playerId);
}

/** Returns the session the socket belonged to, and whether it was the last one. */
export function detachSocket(socketId: string): { session: PlayerSession; wasLast: boolean } | null {
  const playerId = bySocket.get(socketId);
  if (!playerId) return null;
  bySocket.delete(socketId);

  const session = players.get(playerId);
  if (!session) return null;

  session.sockets.delete(socketId);
  session.lastSeen = Date.now();
  return { session, wasLast: session.sockets.size === 0 };
}

export function isConnected(playerId: string): boolean {
  const session = players.get(playerId);
  return !!session && session.sockets.size > 0;
}

/** Marks a player as alive. Called on every message they send. */
export function markSeen(session: PlayerSession): void {
  session.lastSeen = Date.now();
}

/**
 * Has this player actually done anything lately?
 *
 * Not the same question as `isConnected`, and the difference matters: a socket
 * can stay open long after the person behind it has gone — a closed laptop, a
 * browser the process manager suspended, a connection nothing ever tore down —
 * and a room whose host is a ghost socket can otherwise sit in the lobby for
 * ever. This looks at what they have sent, which no dead client can fake.
 */
export function seenWithin(playerId: string, ms: number): boolean {
  const session = players.get(playerId);
  return !!session && Date.now() - session.lastSeen < ms;
}

/** Drops identities that hold no socket, no room and have not been seen for a while. */
export function sweepPlayers(maxIdleMs: number): number {
  const cutoff = Date.now() - maxIdleMs;
  let removed = 0;
  for (const [id, session] of players) {
    if (session.sockets.size === 0 && session.roomCode === null && session.lastSeen < cutoff) {
      players.delete(id);
      removed++;
    }
  }
  return removed;
}

export function playerCount(): number {
  return players.size;
}
