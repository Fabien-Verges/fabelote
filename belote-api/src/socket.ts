// ── Socket layer ─────────────────────────────────────────────────────────────
// Every handler is thin: validate, delegate to rooms.ts, broadcast. Nothing here
// builds a payload by hand — projections come from view.ts, which is the only
// module allowed to produce wire data.
//
// Ordering contract: handlers broadcast BEFORE acking. A client whose ack has
// resolved is therefore guaranteed to already hold the resulting state, so the
// UI can act on it without waiting for a separate round trip.

import { createHmac } from 'crypto';
import { Server, Socket } from 'socket.io';

import {
  REACTIONS, REACT_RATE_LIMIT, RETAIN_PAUSED_DAYS, STUN_URLS, SWEEP_INTERVAL_MS, TURN_SECRET,
  TURN_TTL_S, TURN_URLS, T_GRACE_GAME, VOICE_ENABLED, VOICE_SIGNAL_BYTES, type Reaction,
} from './config';
import {
  Room, addBot, allRooms, canStart, claimSeat, claimableSeats,
  clearGrace, createRoom, departPaused, joinRoom, joinVoice, kickPlayer, leaveGame, leaveRoom,
  backToLobby, leaveVoice, moveSeat, overRate, pauseRoom, pendingSeats, reclaimSeat,
  reclaimStandIns, removeBot,
  resumeRoom,
  roomOfPlayer, seatOf, sitDown, setGame, setOptions, setSeatCount, setVoiceMic, signalTarget,
  sitBackAtTable, startBlocker, startGameGrace, startLobbyGrace, stepAwayFromGame,
  startVoiceGrace, sweepRooms, touch, viewLobby, wakeRoom,
} from './rooms';
import { PausedSummary, findPausedFor, saveRoom } from './persist';
import {
  applyAction, consensus, consensusIfDeserted, gameCtx, reclaimIfStandIn, resumeTurn,
  setBroadcast, startMatch,
} from './engine';
import { catalogue, moduleById } from './games';
import { GameEvent, SeatEvents } from './games/types';
import { Seat } from './game/cards';
import {
  PlayerSession, attachSocket, detachSocket, getPlayer, identify, isConnected, markSeen,
  playerOfSocket, sanitizeAvatar, sanitizeName, sanitizeRoomName, sweepPlayers,
} from './players';
import { gameViewFor, lobbyList, roomViewFor } from './view';

type Ack = (response: unknown) => void;

const LOBBY_CHANNEL = '@lobby';

let io: Server;

// ── Emission ─────────────────────────────────────────────────────────────────

/**
 * Somebody who walked out of a paused game still owns their chair — that is the
 * point of pausing — but they are no longer AT the table, and must stop
 * receiving its state. Without this they would be dragged back onto the paused
 * screen the moment anyone else claimed a seat.
 */
function inRoom(session: PlayerSession, room: Room): boolean {
  return session.roomCode === room.code;
}

function emitToPlayer(session: PlayerSession, event: string, payload: unknown): void {
  // Fans out to every open tab of that player, so two windows stay in sync.
  for (const socketId of session.sockets) io.to(socketId).emit(event, payload);
}

/**
 * The one exception to emitToPlayer: voice signalling addresses a single tab.
 * Fanning an offer out to every window of a player would have two of them answer
 * it, and a peer connection cannot survive that.
 */
function emitToSocket(socketId: string, event: string, payload: unknown): void {
  io.to(socketId).emit(event, payload);
}

/**
 * The single choke point for room state. Each occupant gets their own projection
 * — that is what will keep hands private once the game loop lands, and it is why
 * no other function is allowed to emit room data.
 */
function emitRoom(room: Room): void {
  for (const occupant of room.seats) {
    if (!occupant) continue;
    // Deliberately NOT filtered on isBot. A stand-in holds the seat of a player
    // who is still sitting there watching, and skipping bot seats would freeze
    // their screen and leave them unable to take their place back. Pure bots
    // carry no session, so getPlayer filters them out on its own.
    const session = getPlayer(occupant.playerId);
    if (session && inRoom(session, room)) {
      emitToPlayer(session, 'room:state', roomViewFor(room, occupant.playerId));
    }
  }

  // Et ceux qui sont dans la pièce sans y avoir de chaise. Ils voient le même
  // salon que tout le monde : c'est justement ce qui leur permet d'attendre
  // qu'une place se libère, et de la prendre.
  for (const playerId of room.watchers) {
    const session = getPlayer(playerId);
    if (session && inRoom(session, room)) {
      emitToPlayer(session, 'room:state', roomViewFor(room, playerId));
    }
  }
}

/**
 * Snapshot plus feed: each player gets their own filtered state AND the events
 * that just happened. The client reconciles on the state and animates from the
 * events, so there is a single code path rather than "initial" vs "incremental".
 */
/**
 * `full` means "this is a resync — snap into place, replay nothing". It is NOT
 * the same as "no events": the server pushes plenty of event-free updates
 * (someone opened the last trick, someone pressed ready), and treating those as
 * resyncs made the client skip every animation, cut included.
 */
/**
 * `reveals` carries what only certain seats may see — a card looked at in
 * tamalou. It rides the same message as everything else, but each seat receives
 * only its own, appended to the shared feed. There is no second channel to keep
 * in step, and nothing to store: a reveal is sent once and never replayed, which
 * is exactly what makes remembering the player's job.
 */
function emitGame(
  room: Room,
  events: GameEvent[] = [],
  arg?: boolean | SeatEvents[],
  full = false,
): void {
  const reveals = Array.isArray(arg) ? arg : undefined;
  const isFull  = typeof arg === 'boolean' ? arg : full;

  room.seats.forEach((occupant, seat) => {
    if (!occupant) return;
    // Same rule as emitRoom: a seat held by a stand-in still belongs to a real
    // player, and they need the state in order to reclaim it.
    const session = getPlayer(occupant.playerId);
    if (!session || !inRoom(session, room)) return;
    const view = gameViewFor(room, occupant.playerId);
    if (!view) return;

    const mine = reveals?.filter((r) => r.seat === seat).flatMap((r) => r.events) ?? [];
    emitToPlayer(session, 'game:state', {
      view,
      events: mine.length > 0 ? [...events, ...mine] : events,
      seq: room.seq,
      full: isFull,
    });
  });

  // Les spectateurs voient la partie SANS AUCUNE MAIN : `viewFor(ctx, null)` est
  // la vue publique que chaque module sait déjà produire, et dont modulecheck
  // vérifie à chaque passe qu'elle ne laisse fuir aucune carte. Ils ne reçoivent
  // évidemment aucun révélé : ceux-là sont adressés à une chaise.
  for (const playerId of room.watchers) {
    const session = getPlayer(playerId);
    if (!session || !inRoom(session, room)) continue;
    const view = gameViewFor(room, playerId);
    if (!view) continue;
    emitToPlayer(session, 'game:state', { view, events, seq: room.seq, full: isFull });
  }
}

/** Tout le monde dans la pièce : les assis, remplaçants compris, et les autres. */
function emitToRoom(room: Room, event: string, payload: unknown): void {
  for (const occupant of room.seats) {
    if (!occupant) continue;
    const session = getPlayer(occupant.playerId);
    if (session && inRoom(session, room)) emitToPlayer(session, event, payload);
  }
  for (const playerId of room.watchers) {
    const session = getPlayer(playerId);
    if (session && inRoom(session, room)) emitToPlayer(session, event, payload);
  }
}

function emitLobby(): void {
  io.to(LOBBY_CHANNEL).emit('lobby:rooms', lobbyList(allRooms()));
}

const RETENTION_MS = RETAIN_PAUSED_DAYS * 24 * 60 * 60_000;

/**
 * Games this player can pick back up. A live paused room shadows its stored copy
 * — the room in RAM is the newer of the two the moment somebody claims a seat.
 */
function pausedFor(session: PlayerSession, codes: unknown): PausedSummary[] {
  const asked = Array.isArray(codes)
    ? codes.filter((c): c is string => typeof c === 'string').map((c) => c.trim().toUpperCase())
    : [];

  const { list, codes: seen } = findPausedFor(session.playerId, session.name, asked, RETENTION_MS);

  // A room woken into RAM has no row until it is evicted again, so listing has
  // to look there as well or a game would vanish from the home screen the
  // moment one player opened it.
  for (const room of allRooms()) {
    if (!room.paused) continue;
    if (seen.has(room.code)) continue;
    const seat = seatOf(room, session.playerId);
    const known = asked.includes(room.code);
    if (seat === null && !known) continue;
    const mod = moduleById(room.gameId);
    const summary = room.game ? mod.summary(gameCtx(room)) : null;
    list.push({
      code:       room.code,
      name:       room.name,
      gameId:     mod.id,
      gameLabel:  mod.label,
      line:       summary?.line ?? mod.settingsLine(room.settings, room.seats.length),
      scores:     summary?.scores ?? [],
      round:      summary?.round ?? 0,
      target:     Number(room.settings.target ?? 0),
      dealNumber: summary?.round ?? 0,
      pausedAt:   room.pausedAt ?? Date.now(),
      expiresAt:  (room.pausedAt ?? Date.now()) + RETENTION_MS,
      players: room.seats.flatMap((o, i) =>
        o ? [{ seat: i, name: o.name, avatar: o.avatar, isBot: o.isBot && !o.standIn }] : []),
      via: seat !== null ? 'seat' : 'code',
    });
  }

  return list.sort((a, b) => b.pausedAt - a.pausedAt);
}

/** The seat picker shown to somebody the game does not recognise by nickname. */
function claimOffer(room: Room) {
  return {
    code:  room.code,
    name:  room.name,
    seats: claimableSeats(room).map((seat) => ({
      seat,
      name:   room.seats[seat]!.name,
      avatar: room.seats[seat]!.avatar,
    })),
  };
}

/**
 * ICE servers travel in the voice:join ack rather than being baked into the
 * bundle, so a TURN relay can be added later with two env vars and a restart.
 * Credentials follow the coturn REST convention: a username that carries its own
 * expiry, signed with the shared secret, so nothing long-lived reaches a client.
 */
function iceServers(playerId: string): unknown[] {
  const servers: unknown[] = STUN_URLS.map((urls) => ({ urls }));
  if (!TURN_SECRET || TURN_URLS.length === 0) return servers;

  const username = `${Math.floor(Date.now() / 1000) + TURN_TTL_S}:${playerId.slice(0, 8)}`;
  servers.push({
    urls: TURN_URLS,
    username,
    credential: createHmac('sha1', TURN_SECRET).update(username).digest('base64'),
  });
  return servers;
}

// ── Handlers ─────────────────────────────────────────────────────────────────

function requireSession(socket: Socket, ack?: Ack): PlayerSession | null {
  const session = playerOfSocket(socket.id);
  if (!session) {
    ack?.({ ok: false, error: 'Session inconnue, recharge la page.' });
    return null;
  }
  // Every handler goes through here, which makes it the one honest record of a
  // player still being there. An open socket is not that record.
  markSeen(session);
  return session;
}

function requireRoom(session: PlayerSession, ack?: Ack): Room | null {
  const room = roomOfPlayer(session);
  if (!room) {
    ack?.({ ok: false, error: 'Tu n’es dans aucun salon.' });
    return null;
  }
  return room;
}

export function attachHandlers(server: Server): void {
  io = server;

  /**
   * Toute diffusion de partie surveille aussi la PHASE DU SALON.
   *
   * Un coup peut terminer la partie — le dernier pli, le dernier point, la
   * dernière carte — et le salon passe alors de « en cours » à « terminé ». Rien
   * ne l'annonçait : les clients gardaient une salle en cours derrière un
   * tableau final, si bien que la porte de sortie du tapis offrait de mettre en
   * pause une partie finie, et que le serveur répondait « Aucune partie en
   * cours » à qui la poussait.
   *
   * Ici plutôt que dans chaque appelant : une partie se termine aussi bien sur
   * le coup d'un humain que sur celui d'un ordinateur ou l'expiration d'un
   * temps, et ces trois chemins passent tous par là.
   */
  const lastPhase = new WeakMap<Room, string>();
  setBroadcast((room, events, reveals) => {
    emitGame(room, events, reveals);
    if (lastPhase.get(room) !== room.phase) {
      lastPhase.set(room, room.phase);
      emitRoom(room);
      emitLobby();
    }
  });

  io.on('connection', (socket) => {
    console.log(`[WS] connect ${socket.id} via ${socket.conn.transport.name}`);

    socket.conn.on('upgrade', (t) => console.log(`[WS] ${socket.id} → ${t.name}`));

    // ── hello ────────────────────────────────────────────────────────────────
    socket.on('hello', (payload: unknown, ack?: Ack) => {
      const data = (payload ?? {}) as {
        playerId?: unknown; token?: unknown; name?: unknown; avatar?: unknown; codes?: unknown;
      };
      const name = sanitizeName(data.name);
      if (!name) {
        ack?.({ ok: false, error: 'Choisis un petit nom.' });
        return;
      }
      const avatar = sanitizeAvatar(data.avatar);

      const session = identify(data.playerId, data.token, name, avatar);
      attachSocket(session, socket.id);

      // Reconnecting into a room they still hold a seat in.
      const room = roomOfPlayer(session);
      if (room) {
        clearGrace(room, session.playerId);
        // A bot may have been holding the fort; hand the seat back.
        reclaimSeat(room, session.playerId, name, avatar);
        // Refresh the seat's display data: the player may have renamed themselves
        // or picked another critter since they last connected.
        const seat = seatOf(room, session.playerId);
        if (seat !== null && !room.seats[seat]!.isBot) {
          room.seats[seat]!.name   = name;
          room.seats[seat]!.avatar = avatar;
        }
      }

      if (room) {
        emitRoom(room);
        emitLobby();
        // Coming back mid-game restarts the clock for this seat, which had been
        // running on the short disconnected budget. This one IS a resync.
        if (room.game) { emitGame(room, [], true); resumeTurn(room); }
      }

      ack?.({
        ok: true,
        playerId: session.playerId,
        token:    session.token,
        name:     session.name,
        avatar:   session.avatar,
        room:     room ? roomViewFor(room, session.playerId) : null,
        game:     room ? gameViewFor(room, session.playerId) : null,
        paused:   pausedFor(session, data.codes),
        // What this build can play, so the salon can offer the choice without a
        // hardcoded list of its own to drift from the server's.
        games:    catalogue(),
        voice:    VOICE_ENABLED,
      });
    });

    // ── paused:list ──────────────────────────────────────────────────────────
    // Refreshed on demand: the home screen asks again after a rename, because
    // the nickname is half of how a stored game is found.
    socket.on('paused:list', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const { codes } = (payload ?? {}) as { codes?: unknown };
      ack?.({ ok: true, paused: pausedFor(session, codes) });
    });

    // ── awake ────────────────────────────────────────────────────────────────
    // A heartbeat, sent by any client holding a room open. It is what separates
    // a player who is there from a socket nobody is behind any more: an
    // abandoned connection can stay open for hours, but it cannot send this.
    socket.on('awake', (_payload: unknown, ack?: Ack) => {
      requireSession(socket, ack);      // marks them seen, which is the point
      ack?.({ ok: true });
    });

    // ── lobby ────────────────────────────────────────────────────────────────
    socket.on('lobby:subscribe', (_payload: unknown, ack?: Ack) => {
      socket.join(LOBBY_CHANNEL);
      socket.emit('lobby:rooms', lobbyList(allRooms()));
      ack?.({ ok: true });
    });

    socket.on('lobby:unsubscribe', (_payload: unknown, ack?: Ack) => {
      socket.leave(LOBBY_CHANNEL);
      ack?.({ ok: true });
    });

    // ── room:create ──────────────────────────────────────────────────────────
    socket.on('room:create', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;

      const data = (payload ?? {}) as { name?: unknown; isPrivate?: unknown };
      const name = sanitizeRoomName(data.name)
        ?? sanitizeRoomName(`Partie de ${session.name}`)
        ?? 'Partie';

      // No game and no settings here on purpose: both are chosen in the waiting
      // room, where the whole table can see them and the host can change course.
      const result = createRoom(session, name, data.isPrivate === true);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(result.room);
      emitLobby();
      ack?.({ ok: true, code: result.room.code, room: roomViewFor(result.room, session.playerId) });
    });

    // ── room:join ────────────────────────────────────────────────────────────
    socket.on('room:join', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;

      const { code } = (payload ?? {}) as { code?: unknown };
      const result = joinRoom(session, code);
      if (!result.ok) { ack?.(result); return; }

      // A paused game whose chairs are ambiguous: nobody is seated yet, so there
      // is nothing to broadcast — they pick who they were first.
      if (result.claim) {
        ack?.({ ok: true, claim: claimOffer(result.room) });
        return;
      }

      emitRoom(result.room);
      if (result.room.game) emitGame(result.room, [], true);
      emitLobby();
      ack?.({ ok: true, room: roomViewFor(result.room, session.playerId) });
    });

    // ── room:claim ───────────────────────────────────────────────────────────
    // Taking back a chair in a paused game. The code was the invitation; this is
    // saying which of the four players you are.
    socket.on('room:claim', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;

      const { code, seat } = (payload ?? {}) as { code?: unknown; seat?: unknown };
      const room = roomOfPlayer(session) ?? wakeRoom(code);
      if (!room) { ack?.({ ok: false, error: 'Aucun salon ne correspond à ce code.' }); return; }

      const result = claimSeat(room, session, seat);
      if (!result.ok) {
        // Somebody beat them to it: send the picker back rather than a dead end.
        ack?.({ ...result, claim: claimOffer(room) });
        return;
      }

      emitRoom(room);
      if (room.game) emitGame(room, [], true);
      emitLobby();
      ack?.({ ok: true, room: roomViewFor(room, session.playerId) });
    });

    // ── room:leave ───────────────────────────────────────────────────────────
    socket.on('room:leave', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;

      // Walking out of a running game hands the seat to a bot rather than
      // emptying it: the other three still have a hand to finish.
      const current = roomOfPlayer(session);
      const paused  = current?.paused === true;
      const inGame  = current?.phase === 'playing' && !paused;

      // Leaving a paused game gives nothing up: the chair keeps its name, and
      // the code brings you back to it. Handing it to a bot would be wrong —
      // there is no hand in progress for a bot to finish.
      let room: Room | null = current ?? null;
      if (paused) departPaused(session, current!);
      else room = inGame ? leaveGame(session, current!) : leaveRoom(session);

      if (room) {
        emitRoom(room);
        // Le récap n'a plus de compte à rebours : si celui qui part était le
        // dernier dont on attendait le clic, c'est ici qu'on enchaîne.
        if (inGame && room.game) { emitGame(room); resumeTurn(room); consensusIfDeserted(room); }
      }

      // The seat is no longer theirs, so emitRoom no longer reaches the person
      // who left — they would sit on a stale screen forever. Tell them
      // explicitly, and tell every tab they have open, not just this socket.
      emitToPlayer(session, 'room:left', {});

      emitLobby();
      ack?.({ ok: true });
    });

    // ── room:kick ────────────────────────────────────────────────────────────
    socket.on('room:kick', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { seat } = (payload ?? {}) as { seat?: unknown };
      const victim = typeof seat === 'number' ? room.seats[seat] : null;

      const result = kickPlayer(room, session.playerId, seat as number);
      if (!result.ok) { ack?.(result); return; }

      if (victim) {
        const kicked = getPlayer(victim.playerId);
        if (kicked) emitToPlayer(kicked, 'room:kicked', { by: session.name });
      }

      emitRoom(room);
      emitLobby();
      ack?.({ ok: true });
    });

    // ── room:seat ────────────────────────────────────────────────────────────
    socket.on('room:seat', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { fromSeat, toSeat } = (payload ?? {}) as { fromSeat?: unknown; toSeat?: unknown };
      const result = moveSeat(room, session.playerId, fromSeat as number, toSeat as number);
      // A move made with a final score still up ends that match, so the room
      // rejoins the public list — emitLobby is no longer optional here.
      if (result.ok) { emitRoom(room); emitLobby(); }
      ack?.(result);
    });

    // ── room:sit ─────────────────────────────────────────────────────────────
    // S'asseoir quand on est dans la pièce sans y avoir de chaise. `room:seat`
    // ne sait pas faire ça : il déplace quelqu'un d'un siège à un autre.
    socket.on('room:sit', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { seat } = (payload ?? {}) as { seat?: unknown };
      const result = sitDown(room, session, seat as number);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      // Une chaise de plus occupée change ce que la liste des salons annonce.
      emitLobby();
      ack?.({ ok: true });
    });

    // ── room:bot ─────────────────────────────────────────────────────────────
    socket.on('room:bot', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { seat, add } = (payload ?? {}) as { seat?: unknown; add?: unknown };
      const result = add === false
        ? removeBot(room, session.playerId, seat as number)
        : addBot(room, session.playerId, seat as number);

      if (result.ok) { emitRoom(room); emitLobby(); }
      ack?.(result);
    });

    // ── room:avatar ──────────────────────────────────────────────────────────
    socket.on('room:avatar', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;

      const { avatar } = (payload ?? {}) as { avatar?: unknown };
      session.avatar = sanitizeAvatar(avatar);

      const room = roomOfPlayer(session);
      if (room) {
        const seat = seatOf(room, session.playerId);
        if (seat !== null) {
          room.seats[seat]!.avatar = session.avatar;
          touch(room);
          emitRoom(room);
        }
      }
      ack?.({ ok: true, avatar: session.avatar });
    });

    // ── room:nickname ────────────────────────────────────────────────────────
    // Le pendant de `room:avatar` pour le petit nom. Il aurait pu passer par un
    // `hello` — qui renomme déjà le siège au retour d'une déconnexion — mais
    // `hello` fait bien plus que renommer : il reprend le siège tenu par un
    // remplaçant et resynchronise la partie. Changer son nom depuis le salon
    // pendant qu'on a quitté la donne aurait donc rassis le joueur à la table,
    // au milieu d'une main qu'un bot jouait pour lui.
    socket.on('room:nickname', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;

      const { name } = (payload ?? {}) as { name?: unknown };
      const clean = sanitizeName(name);
      if (!clean) { ack?.({ ok: false, error: 'Choisis un petit nom.' }); return; }
      session.name = clean;

      const room = roomOfPlayer(session);
      if (room) {
        const seat = seatOf(room, session.playerId);
        // Un siège tenu par un REMPLAÇANT porte le nom de son propriétaire : il
        // le suit, sinon la table verrait « Josette » revenir sous l'ancien nom
        // le jour où elle se rassied.
        if (seat !== null) {
          room.seats[seat]!.name = clean;
          touch(room);
          emitRoom(room);
          // Le nom de l'hôte est ce que la liste des salons affiche.
          emitLobby();
        }
      }
      ack?.({ ok: true, name: clean });
    });

    // ── room:options ─────────────────────────────────────────────────────────
    socket.on('room:options', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const data = (payload ?? {}) as { settings?: unknown; targetScore?: unknown };
      // The deployed client still sends a bare targetScore. Mapped rather than
      // rejected, so a browser that has not reloaded keeps working.
      const patch = data.settings !== undefined
        ? data.settings
        : data.targetScore !== undefined
          ? { target: data.targetScore }
          : {};

      const result = setOptions(room, session.playerId, patch);
      if (result.ok) { emitRoom(room); emitLobby(); }
      ack?.(result);
    });

    // ── room:game ────────────────────────────────────────────────────────────
    socket.on('room:game', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { gameId } = (payload ?? {}) as { gameId?: unknown };
      const result = setGame(room, session.playerId, gameId);
      if (result.ok) { emitRoom(room); emitLobby(); }
      ack?.(result);
    });

    // ── room:seatCount ───────────────────────────────────────────────────────
    socket.on('room:seatCount', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { count } = (payload ?? {}) as { count?: unknown };
      const result = setSeatCount(room, session.playerId, count);
      if (result.ok) { emitRoom(room); emitLobby(); }
      ack?.(result);
    });

    // ── room:start ───────────────────────────────────────────────────────────
    socket.on('room:start', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      if (room.hostId !== session.playerId) {
        ack?.({ ok: false, error: 'Seul l’hôte peut lancer la partie.' });
        return;
      }
      if (!canStart(room)) {
        // The module's own words: "il faut quatre joueurs" is belote's answer,
        // not every game's.
        ack?.({ ok: false, error: startBlocker(room) ?? 'La partie ne peut pas commencer.' });
        return;
      }

      // Launching is the host's call alone — the table-wide agreement applies to
      // moving on mid-match, not to starting.
      startMatch(room);
      touch(room);
      emitRoom(room);
      emitLobby();
      ack?.({ ok: true });
    });

    // ── game:action ──────────────────────────────────────────────────────────
    // One channel for every game. What the payload means is the module's
    // business; everything this handler enforces — who you are, whether you are
    // at this table, whether the table has already moved on — is the same
    // whatever is being played.
    function handleAction(socket: Socket, payload: unknown, ack?: Ack): void {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room || !room.game) { ack?.({ ok: false, error: 'Aucune partie en cours.' }); return; }
      if (room.paused) { ack?.({ ok: false, error: 'La partie est en pause.' }); return; }

      const seat = seatOf(room, session.playerId);
      if (seat === null) { ack?.({ ok: false, error: 'Tu n’es pas à cette table.' }); return; }

      const data = (payload ?? {}) as { turnId?: unknown; action?: unknown };

      // The guard against double taps and network retries: a stale turnId means
      // the table has moved on, and replaying the click would act out of turn.
      const turn = moduleById(room.gameId).turnOf(gameCtx(room));
      if (!turn || data.turnId !== turn.turnId) {
        ack?.({ ok: false, error: 'Trop tard, la table a déjà avancé.' });
        return;
      }

      // Acting on a seat a stand-in was holding takes it straight back.
      const reclaimed = reclaimIfStandIn(room, seat, session.playerId, session.name);
      const result = applyAction(room, seat, data.action);
      touch(room);
      // The seat changed hands but the move was refused: the table still has to
      // be told whose chair it is now.
      if (reclaimed && !result.ok) emitGame(room);
      ack?.(result);
    }

    socket.on('game:action', (payload: unknown, ack?: Ack) => handleAction(socket, payload, ack));

    // ── game:bid / game:play ─────────────────────────────────────────────────
    // Belote's own verbs, kept as thin aliases. Not politeness: the frontend
    // already in people's browsers speaks these, and it has to keep playing
    // through the deploy window — which is also what lets the server side of
    // this change ship on its own.
    socket.on('game:bid', (payload: unknown, ack?: Ack) => {
      const data = (payload ?? {}) as { turnId?: unknown; action?: unknown; suit?: unknown };
      handleAction(socket, {
        turnId: data.turnId,
        action: { k: 'bid', action: data.action, suit: data.suit },
      }, ack);
    });

    socket.on('game:play', (payload: unknown, ack?: Ack) => {
      const data = (payload ?? {}) as { turnId?: unknown; cardId?: unknown };
      handleAction(socket, {
        turnId: data.turnId,
        action: { k: 'play', cardId: data.cardId },
      }, ack);
    });

    // ── voice:join ───────────────────────────────────────────────────────────
    // The voice roster rides inside room:state, so there is no separate voice
    // broadcast to keep in step — and no second place where the "members only"
    // rule could be got wrong.
    socket.on('voice:join', (_payload: unknown, ack?: Ack) => {
      if (!VOICE_ENABLED) {
        ack?.({ ok: false, error: 'Le salon vocal est désactivé sur ce serveur.' });
        return;
      }
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const result = joinVoice(room, session, socket.id);
      if (!result.ok) { ack?.(result); return; }

      // The tab that just lost the mic has to hear about it, or it keeps a live
      // capture running behind a UI that says it is out.
      if (result.stole) emitToSocket(result.stole, 'voice:revoked', { reason: 'other-tab' });

      emitRoom(room);
      ack?.({ ok: true, voiceId: result.member.voiceId, iceServers: iceServers(session.playerId) });
    });

    // ── voice:leave ──────────────────────────────────────────────────────────
    socket.on('voice:leave', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      if (leaveVoice(room, session.playerId)) emitRoom(room);
      ack?.({ ok: true });
    });

    // ── voice:mic ────────────────────────────────────────────────────────────
    // Cosmetic only: the microphone is cut in the browser. This drives the badge
    // the others see, and must never be read as proof that nothing is sent.
    socket.on('voice:mic', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { muted } = (payload ?? {}) as { muted?: unknown };
      const result = setVoiceMic(room, session.playerId, muted);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      ack?.({ ok: true });
    });

    // ── voice:signal ─────────────────────────────────────────────────────────
    // Offer/answer/ICE relay. signalTarget resolves the destination inside THIS
    // room's voice map only, so a voiceId harvested from another room — or by
    // somebody sitting at this table who never joined the voice channel — leads
    // nowhere. The media itself is peer to peer and never passes through here.
    socket.on('voice:signal', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { to, data } = (payload ?? {}) as { to?: unknown; data?: unknown };
      const result = signalTarget(room, session.playerId, to);
      if (!result.ok) { ack?.(result); return; }

      const signal = (data ?? {}) as { kind?: unknown; sdp?: unknown; candidate?: unknown };
      const kind = signal.kind;
      if (kind !== 'offer' && kind !== 'answer' && kind !== 'candidate' && kind !== 'bye') {
        ack?.({ ok: false, error: 'Signal invalide.' });
        return;
      }
      if ((kind === 'offer' || kind === 'answer') && typeof signal.sdp !== 'string') {
        ack?.({ ok: false, error: 'Signal invalide.' });
        return;
      }
      // A relay somebody could stuff arbitrary payloads through is a message bus.
      if (JSON.stringify(signal).length > VOICE_SIGNAL_BYTES) {
        ack?.({ ok: false, error: 'Signal trop volumineux.' });
        return;
      }

      emitToSocket(result.target.socketId, 'voice:signal', {
        from: result.from.voiceId,
        data: signal,
      });
      ack?.({ ok: true });
    });

    // ── game:rematch ─────────────────────────────────────────────────────────
    socket.on('game:rematch', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      if (room.phase !== 'finished') {
        ack?.({ ok: false, error: 'La partie n’est pas terminée.' });
        return;
      }
      if (room.paused) { ack?.({ ok: false, error: 'La partie est en pause.' }); return; }
      if (seatOf(room, session.playerId) === null) {
        ack?.({ ok: false, error: 'Tu n’es pas à cette table.' });
        return;
      }

      // Pressing again takes the agreement back. A player who clicked by reflex
      // and then wants a moment to read the final score should not have to hope
      // somebody else is slower than they are.
      if (room.ready.has(session.playerId)) {
        room.ready.delete(session.playerId);
        touch(room);
        // Both screens carry the tally now: the scoreboard reads it off the game
        // view, the waiting screen off the room view.
        emitGame(room);
        emitRoom(room);
        ack?.({ ok: true });
        return;
      }

      // Anyone whose seat a stand-in was holding gets it back for the new match,
      // provided they are still here to play it.
      reclaimStandIns(room);

      room.ready.add(session.playerId);
      if (pendingSeats(room).length > 0) {
        // Still waiting on someone: show who has agreed and hold.
        emitGame(room);
        emitRoom(room);
        ack?.({ ok: true });
        return;
      }

      startMatch(room);
      touch(room);
      emitRoom(room);
      emitLobby();
      ack?.({ ok: true });
    });

    // ── game:pause ───────────────────────────────────────────────────────────
    socket.on('game:pause', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const result = pauseRoom(room, session.playerId);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      emitGame(room, [{ t: 'paused', by: session.name }]);
      emitLobby();
      ack?.({ ok: true, code: room.code });
    });

    // ── game:stepAway ────────────────────────────────────────────────────────
    // « Quitter la partie », qui n'est pas « quitter le salon » : un remplaçant
    // prend la main et le joueur retrouve l'écran d'attente, sa place et le
    // salon vocal. Les autres continuent leur donne.
    socket.on('game:stepAway', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const result = stepAwayFromGame(room, session.playerId);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      // La main peut être justement la sienne : le remplaçant doit la prendre
      // tout de suite, sinon la table attend un joueur qui est parti. Et sur un
      // récapitulatif, c'est son clic qu'elle attendait peut-être.
      if (room.game) { emitGame(room); resumeTurn(room); consensusIfDeserted(room); }
      emitLobby();
      ack?.({ ok: true });
    });

    // ── game:sitBack ─────────────────────────────────────────────────────────
    socket.on('game:sitBack', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const result = sitBackAtTable(room, session);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      if (room.game) { emitGame(room); resumeTurn(room); }
      emitLobby();
      ack?.({ ok: true });
    });

    // ── room:viewLobby ───────────────────────────────────────────────────────
    // One player steps between the final score and the waiting screen. Nobody
    // else moves and nothing about the match changes — this is the screen they
    // are looking at, not a decision about the table. `{ on: false }` walks it
    // back. Not to be confused with room:toLobby just below, which ends the
    // match for everybody.
    socket.on('room:viewLobby', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const { on } = (_payload ?? {}) as { on?: unknown };
      const result = viewLobby(room, session.playerId, on !== false);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      ack?.({ ok: true });
    });

    // ── room:toLobby ─────────────────────────────────────────────────────────
    // The way out that costs nobody their table: the match ends, the room goes
    // back to its waiting screen with every seat and the voice channel
    // intact. `game:state` cannot carry this — a room with no match produces no
    // game view at all — so the clients read it off room:state's phase.
    socket.on('room:toLobby', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const result = backToLobby(room, session.playerId);
      if (!result.ok) { ack?.(result); return; }

      emitRoom(room);
      // The room is open to the lobby list again now that it is not mid-match.
      emitLobby();
      ack?.({ ok: true });
    });

    // ── game:resume ──────────────────────────────────────────────────────────
    socket.on('game:resume', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      const result = resumeRoom(room, session.playerId);
      if (!result.ok) { ack?.(result); return; }

      // Arm before broadcasting, as everywhere else: the deadline is part of the
      // state the table is about to receive.
      resumeTurn(room);
      emitRoom(room);
      emitGame(room, [{ t: 'resumed', by: session.name }]);
      emitLobby();
      ack?.({ ok: true });
    });

    // ── game:peek ────────────────────────────────────────────────────────────
    // Reviewing the previous trick is public: the others should know why the
    // table has gone quiet rather than wonder whether it has frozen.
    socket.on('game:peek', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room || !room.game) { ack?.({ ok: false, error: 'Aucune partie en cours.' }); return; }
      if (room.paused) { ack?.({ ok: false, error: 'La partie est en pause.' }); return; }

      const seat = seatOf(room, session.playerId);
      if (seat === null) { ack?.({ ok: false, error: 'Tu n’es pas à cette table.' }); return; }

      const { on } = (payload ?? {}) as { on?: unknown };
      room.peeking = on === true ? seat : (room.peeking === seat ? null : room.peeking);
      emitGame(room);
      ack?.({ ok: true });
    });

    // ── game:react ───────────────────────────────────────────────────────────
    // A face thrown across the table. It carries no game state, so it goes out
    // on the event feed and nowhere else: nothing to store, nothing to switch
    // off, and a reconnecting client never replays it.
    socket.on('game:react', (payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room || !room.game) { ack?.({ ok: false, error: 'Aucune partie en cours.' }); return; }
      if (room.paused) { ack?.({ ok: false, error: 'La partie est en pause.' }); return; }

      const seat = seatOf(room, session.playerId);
      if (seat === null) { ack?.({ ok: false, error: 'Tu n’es pas à cette table.' }); return; }

      const { kind } = (payload ?? {}) as { kind?: unknown };
      if (!REACTIONS.includes(kind as Reaction)) {
        ack?.({ ok: false, error: 'Réaction inconnue.' });
        return;
      }
      if (overRate(room, `react:${session.playerId}`, REACT_RATE_LIMIT)) {
        ack?.({ ok: false, error: 'Doucement sur les grimaces.' });
        return;
      }

      touch(room);
      emitGame(room, [{ t: 'react', seat, kind: kind as Reaction }]);
      ack?.({ ok: true });
    });

    // ── game:continue ────────────────────────────────────────────────────────
    socket.on('game:continue', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = requireRoom(session, ack);
      if (!room) return;

      // Everyone still at the table has to agree before the recap is dismissed,
      // so nobody has the score whipped away mid-read. There is no timer behind
      // it any more: this button is the ONLY way to the next deal, and a table
      // that never all clicks stays on its score sheet for as long as it likes.
      if (room.paused) { ack?.({ ok: false, error: 'La partie est en pause.' }); return; }

      // Pressing again withdraws it: the recap is the one screen people want to
      // linger on, and a mistaken tap used to cost them the whole read.
      if (room.ready.has(session.playerId)) {
        room.ready.delete(session.playerId);
        touch(room);
        // Both screens carry the tally now: the scoreboard reads it off the game
        // view, the waiting screen off the room view.
        emitGame(room);
        emitRoom(room);
        ack?.({ ok: true });
        return;
      }

      room.ready.add(session.playerId);
      if (pendingSeats(room).length === 0) consensus(room);
      touch(room);
      emitGame(room);
      ack?.({ ok: true });
    });

    // ── sync ─────────────────────────────────────────────────────────────────
    socket.on('sync', (_payload: unknown, ack?: Ack) => {
      const session = requireSession(socket, ack);
      if (!session) return;
      const room = roomOfPlayer(session);
      ack?.({
        ok: true,
        room: room ? roomViewFor(room, session.playerId) : null,
        game: room ? gameViewFor(room, session.playerId) : null,
      });
    });

    // ── disconnect ───────────────────────────────────────────────────────────
    socket.on('disconnect', (reason) => {
      console.log(`[WS] disconnect ${socket.id}: ${reason}`);

      const detached = detachSocket(socket.id);
      if (!detached) return;

      // The mic belongs to ONE tab. Closing it ends the voice session even when
      // other tabs of the same player stay open — hence above the wasLast check.
      const voiceRoom = roomOfPlayer(detached.session);
      if (voiceRoom?.voice.get(detached.session.playerId)?.socketId === socket.id) {
        startVoiceGrace(voiceRoom, detached.session.playerId, (r) => emitRoom(r));
        emitRoom(voiceRoom);   // greys the member out at once, rather than at expiry
      }

      if (!detached.wasLast) return;

      const room = voiceRoom;
      if (!room) return;

      // The seat is not freed on the spot: closing a tab by accident should not
      // cost it. In the lobby a short grace runs, then the seat opens up.
      touch(room);
      emitRoom(room);
      emitLobby();

      if (room.paused) {
        // Nothing runs while paused: no clock to re-arm, no seat to hand over.
        // Snapshot it, so a browser closed now loses nothing.
        saveRoom(room);
      } else if (room.phase === 'lobby') {
        startLobbyGrace(room, detached.session.playerId, (r) => { emitRoom(r); emitLobby(); });
      } else if (room.game) {
        // The seat is kept, but the clock now runs on the short budget so the
        // table does not stall waiting for someone who has gone. After the grace
        // period a bot takes the seat over — and gives it back on return.
        emitGame(room, [], true);
        resumeTurn(room);
        consensusIfDeserted(room);
        startGameGrace(room, detached.session.playerId, T_GRACE_GAME, (r) => {
          emitRoom(r);
          emitGame(r, [], true);
          resumeTurn(r);
          consensusIfDeserted(r);
        });
      }
    });
  });

  // ── Sweeper ────────────────────────────────────────────────────────────────
  setInterval(() => {
    const { destroyed, evicted, expired } = sweepRooms();

    for (const room of destroyed) {
      // destroyRoom leaves the seats in place, so the occupants are still
      // reachable here — and they need to know the room is gone.
      for (const occupant of room.seats) {
        if (!occupant || occupant.isBot) continue;
        const session = getPlayer(occupant.playerId);
        if (session) emitToPlayer(session, 'room:closed', { reason: 'expired' });
      }
    }

    const players = sweepPlayers(60 * 60_000);
    if (destroyed.length || players || evicted || expired) {
      console.log(
        `[sweep] ${destroyed.length} salon(s), ${players} identité(s), ` +
        `${evicted} pause(s) rangée(s), ${expired} expirée(s)`
      );
      emitLobby();
    }
  }, SWEEP_INTERVAL_MS).unref();
}
