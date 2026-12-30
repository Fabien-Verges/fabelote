import { io, Socket } from 'socket.io-client';
import type { Ack, Identity } from './types';

// Module-level singleton on purpose: React StrictMode double-mounts effects in
// dev, and creating the socket inside a useEffect would open two connections.
export const socket: Socket = io({
  path: '/socket.io/',
  transports: ['websocket', 'polling'],
});

// ── Stored identity ──────────────────────────────────────────────────────────
// playerId travels in room payloads, so the token is what actually proves a seat
// belongs to us. Losing it just means starting over with a new identity.

const KEY_ID    = 'belote_pid';
const KEY_TOKEN = 'belote_token';
const KEY_NAME  = 'belote_name';
const KEY_AVATAR = 'belote_avatar';

export function storedIdentity(): Partial<Identity> {
  return {
    playerId: localStorage.getItem(KEY_ID)    ?? undefined,
    token:    localStorage.getItem(KEY_TOKEN) ?? undefined,
    name:     localStorage.getItem(KEY_NAME)  ?? undefined,
    avatar:   localStorage.getItem(KEY_AVATAR) ?? undefined,
  };
}

export function rememberIdentity(identity: Identity): void {
  localStorage.setItem(KEY_ID,    identity.playerId);
  localStorage.setItem(KEY_TOKEN, identity.token);
  localStorage.setItem(KEY_NAME,   identity.name);
  localStorage.setItem(KEY_AVATAR, identity.avatar);
}

export function rememberAvatar(avatar: string): void {
  localStorage.setItem(KEY_AVATAR, avatar);
}

export function rememberName(name: string): void {
  localStorage.setItem(KEY_NAME, name);
}

// ── Codes already visited ────────────────────────────────────────────────────
// A paused game is found by its code, and the browser is where that code lives —
// exactly like the nickname and the avatar. Clearing site data does not lose the
// game: the link handed out at the pause still works, and so does the nickname.

const KEY_CODES = 'belote_codes';
const MAX_CODES = 8;

export function storedCodes(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY_CODES) ?? '[]');
    return Array.isArray(raw) ? raw.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberCode(code: string): void {
  const next = [code, ...storedCodes().filter((c) => c !== code)].slice(0, MAX_CODES);
  localStorage.setItem(KEY_CODES, JSON.stringify(next));
}

export function forgetCode(code: string): void {
  localStorage.setItem(KEY_CODES, JSON.stringify(storedCodes().filter((c) => c !== code)));
}

// ── Typed emit ───────────────────────────────────────────────────────────────

/**
 * The server broadcasts before it acks, so once this promise resolves the
 * resulting state has already arrived — no second round trip needed.
 */
export function emit<T = Record<string, never>>(event: string, payload?: unknown): Promise<Ack<T>> {
  return new Promise((resolve) => {
    if (socket.disconnected) {
      resolve({ ok: false, error: 'Pas de connexion au serveur.' });
      return;
    }
    const timeout = setTimeout(
      () => resolve({ ok: false, error: 'Le serveur ne répond pas.' }),
      10_000
    );
    socket.emit(event, payload ?? {}, (response: Ack<T>) => {
      clearTimeout(timeout);
      resolve(response ?? ({ ok: false, error: 'Réponse vide du serveur.' } as Ack<T>));
    });
  });
}

export function transportName(): string {
  return socket.io?.engine?.transport?.name ?? '—';
}

// iOS freezes timers and sockets as soon as the tab goes to the background.
// Reconnect on the spot rather than waiting out the backoff.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && socket.disconnected) socket.connect();
});
