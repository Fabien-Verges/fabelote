// ── Rooms ────────────────────────────────────────────────────────────────────
// Active rooms live in RAM. Every mutation returns a plain result object rather
// than throwing, so the socket layer can turn it into an ack without a try/catch
// around each handler.
//
// Authorisation is enforced here, never in the UI: hiding a button is not a
// permission check.

import { randomInt, randomUUID } from 'crypto';
import {
  EVICT_AFTER_MS, MAX_ACTIVE_ROOMS,
  RETAIN_PAUSED_DAYS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, T_GRACE_LOBBY, T_GRACE_VOICE,
  T_HOST_ABSENT, VOICE_MAX, VOICE_MIC_LIMIT, VOICE_SIGNAL_LIMIT,
} from './config';
import { expiredCodes, nameKey, pausedCodeExists } from './db';
import { forgetRoom, reviveRoom, saveRoom } from './persist';
import { PlayerSession, getPlayer, isConnected, seenWithin } from './players';
import { Seat } from './game/cards';
import { DEFAULT_GAME, moduleById, moduleOf } from './games';
import { Clock, Settings, SettingValue, emptyClock } from './games/types';

export type RoomPhase = 'lobby' | 'playing' | 'finished';

export interface SeatOccupant {
  playerId: string;
  name:     string;
  avatar:   string;
  isBot:    boolean;
  /** A bot standing in for a real player: plays slowly, and hands the seat back. */
  standIn?: boolean;
}


/**
 * One voice in the room's voice channel. `voiceId` is what travels on the wire:
 * playerIds are deliberately absent from every payload, and a seat index is not
 * stable while the lobby's drag-and-drop is in use.
 */
export interface VoiceMember {
  voiceId:  string;
  /** The one tab holding the mic. Two tabs answering the same offer is a loop. */
  socketId: string;
  micMuted: boolean;
  /** The owning socket dropped and we are inside T_GRACE_VOICE. */
  offline:  boolean;
  /** Monotonic counter, not a clock: it only has to order the roster. */
  since:    number;
}

export interface Room {
  /** Seat currently reviewing the last trick, shown to everyone else. */
  peeking:     Seat | null;
  /** Players who have asked to move on. Everyone present must agree. */
  ready:       Set<string>;
  /**
   * Who has stepped back to the waiting screen while the final score is still
   * up. This is purely which screen a player is looking at: the room stays
   * `finished`, the scoreboard stays, and the rematch is still one press away
   * for everyone — some are simply looking at the table's settings instead of
   * the result.
   *
   * RAM only, like `ready`. Losing it on a reload puts a player back in front of
   * the score they had just left, which is the harmless direction to fail in.
   */
  atLobby:     Set<string>;
  /**
   * Ceux qui sont DANS le salon sans avoir de place à la table.
   *
   * Être dans un salon et être assis sont deux choses différentes : on peut
   * venir pour parler, pour regarder, ou parce qu'on est arrivé cinquième à une
   * table de quatre. Ils reçoivent tout ce que reçoit la table — l'état du
   * salon, celui de la partie, le salon vocal — et il ne leur manque qu'une
   * chaise, qu'ils prennent d'un clic dès qu'il s'en libère une.
   *
   * En RAM seulement, comme `ready` et `atLobby` : un spectateur n'a rien à
   * reprendre. La seule chose qu'il perd en rechargeant est sa place dans la
   * pièce, et il y revient par le même lien.
   */
  watchers:    Set<string>;
  id:          string;             // display key only — never used to join
  code:        string;             // identifier AND password for private rooms
  name:        string;
  isPrivate:   boolean;
  hostId:      string;
  phase:       RoomPhase;
  paused:      boolean;
  /** When the game was put on hold. Drives the thirty-day retention. */
  pausedAt:    number | null;
  /** As long as the chosen game wants. Four for belote, three to five for tarot. */
  seats:       (SeatOccupant | null)[];
  seq:         number;
  createdAt:   number;
  lastActivity: number;

  /** Which game this table is playing. Chosen in the waiting room. */
  gameId:   string;
  /** That game's settings, including whatever it calls a score target. */
  settings: Settings;
  /**
   * The module's own state. Opaque here on purpose: the room knows there is a
   * game going on and nothing whatever about how it works.
   */
  game:     unknown | null;
  /**
   * The countdowns. They used to live inside the belote deal, which meant every
   * game would have had to reimplement the same four fields.
   */
  clock:    Clock;

  // Timer handles never leave this object, and are cleared on every transition.
  // An orphan timer resurrects a room that has already been destroyed, or makes
  // a bot play in a game that no longer exists.
  turnTimer:   NodeJS.Timeout | null;
  phaseTimer:  NodeJS.Timeout | null;
  graceTimers: Map<string, NodeJS.Timeout>;

  /** playerId -> voice membership. RAM only: nothing vocal ever reaches SQLite. */
  voice:    Map<string, VoiceMember>;
  /** key -> recent timestamps. One map, one budget per key: see overRate. */
  rateLog:  Map<string, number[]>;
}

export type RoomResult<T = void> =
  | ({ ok: true } & (T extends void ? Record<string, never> : T))
  | { ok: false; error: string };

const rooms = new Map<string, Room>();
const createLog = new Map<string, number[]>();   // playerId -> recent create timestamps

// ── Helpers ──────────────────────────────────────────────────────────────────

function generateCode(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
    }
    // Checked against stored games too: a paused room still owns its code, and
    // handing it out again would collide the moment that game came back.
    if (!rooms.has(code) && !pausedCodeExists(code)) return code;
  }
  throw new Error('rooms: impossible de générer un code libre');
}

export function findRoom(code: unknown): Room | undefined {
  if (typeof code !== 'string') return undefined;
  return rooms.get(code.trim().toUpperCase());
}

export function roomOfPlayer(session: PlayerSession): Room | undefined {
  return session.roomCode ? rooms.get(session.roomCode) : undefined;
}

export function seatOf(room: Room, playerId: string): Seat | null {
  const index = room.seats.findIndex((s) => s !== null && s.playerId === playerId);
  return index === -1 ? null : (index as Seat);
}

export function occupiedSeats(room: Room): number {
  return room.seats.filter((s) => s !== null).length;
}

/** Is this a chair at this table? Table sizes vary by game now. */
function onTable(room: Room, seat: number): boolean {
  return Number.isInteger(seat) && seat >= 0 && seat < room.seats.length;
}

export function humansIn(room: Room): SeatOccupant[] {
  return room.seats.filter((s): s is SeatOccupant => s !== null && !s.isBot);
}

/**
 * Combien d'humains sont réellement là, à cette table OU dans la pièce.
 *
 * Les spectateurs comptent : c'est ce nombre qui décide si un salon est vivant
 * — s'il paraît dans la liste, s'il survit au balayage. Ne compter que les assis
 * aurait fait disparaître sous leurs yeux un salon où trois personnes
 * discutaient en attendant qu'une place se libère.
 */
export function connectedHumans(room: Room): number {
  const seated = humansIn(room).filter((s) => isConnected(s.playerId)).length;
  let watching = 0;
  for (const id of room.watchers) if (isConnected(id)) watching++;
  return seated + watching;
}

export function isHost(room: Room, playerId: string): boolean {
  return room.hostId === playerId;
}

export function touch(room: Room): void {
  room.lastActivity = Date.now();
  room.seq++;
}

export function allRooms(): Room[] {
  return [...rooms.values()];
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

export function createRoom(
  session: PlayerSession,
  name: string,
  isPrivate: boolean,
): RoomResult<{ room: Room }> {
  if (rooms.size >= MAX_ACTIVE_ROOMS) {
    return { ok: false, error: 'Le serveur héberge déjà trop de salons, réessaie dans un instant.' };
  }

  // Rate limit: three rooms a minute is generous for a human and stops a loop.
  const now = Date.now();
  const recent = (createLog.get(session.playerId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 3) {
    return { ok: false, error: 'Tu crées des salons trop vite, patiente une minute.' };
  }
  createLog.set(session.playerId, [...recent, now]);

  leaveRoom(session);

  // A new table opens on the default game with that game's own defaults. The
  // choice, and the settings that come with it, belong to the waiting room —
  // which is where everyone can see them and the host can change their mind.
  const opening = moduleById(DEFAULT_GAME);

  const room: Room = {
    peeking: null,
    ready: new Set(),
    atLobby: new Set(),
    watchers: new Set(),
    id: randomUUID(),
    code: generateCode(),
    name,
    isPrivate,
    hostId: session.playerId,
    phase: 'lobby',
    paused: false,
    pausedAt: null,
    seats: Array.from({ length: opening.seats.preferred }, () => null),
    seq: 0,
    createdAt: now,
    lastActivity: now,
    gameId: opening.id,
    settings: opening.defaultSettings(opening.seats.preferred),
    game: null,
    clock: emptyClock(),
    turnTimer: null,
    phaseTimer: null,
    graceTimers: new Map(),
    voice: new Map(),
    rateLog: new Map(),
  };

  room.seats[0] = {
    playerId: session.playerId, name: session.name, avatar: session.avatar, isBot: false,
  };
  session.roomCode = room.code;
  rooms.set(room.code, room);

  return { ok: true, room };
}

export function joinRoom(
  session: PlayerSession,
  code: unknown,
): RoomResult<{ room: Room; claim?: Seat[] }> {
  const room = findRoom(code) ?? wakeRoom(code);
  // Same message whether the room is missing or the code is wrong: a private
  // room's code is its password, and distinguishing the two cases would let
  // someone probe for valid codes.
  if (!room) return { ok: false, error: 'Aucun salon ne correspond à ce code.' };

  const existing = seatOf(room, session.playerId);
  if (existing !== null) {
    // Already seated — a reconnect or a second tab. Cancel any pending eviction.
    clearGrace(room, session.playerId);
    session.roomCode = room.code;
    return { ok: true, room };
  }

  // A paused game is not a lobby: its chairs already belong to people. The code
  // proves you were invited; which chair is yours is a separate question.
  if (room.paused) {
    const mine = claimableSeats(room).filter(
      (seat) => nameKey(room.seats[seat]!.name) === nameKey(session.name),
    );
    if (mine.length === 1) {
      takeSeat(room, session, mine[0]);
      return { ok: true, room };
    }
    const free = claimableSeats(room);
    if (free.length === 0) return { ok: false, error: 'Tous les joueurs sont déjà revenus.' };
    // Ambiguous or unknown nickname: they say who they were.
    return { ok: true, room, claim: free };
  }

  leaveRoom(session);
  session.roomCode = room.code;

  /**
   * Une place s'il y en a une, et sinon la pièce quand même.
   *
   * Un salon refusait du monde : « complet », « la partie a déjà commencé ».
   * Mais un salon n'est pas seulement une table — c'est aussi l'endroit où l'on
   * se retrouve, où l'on parle, où l'on regarde jouer en attendant son tour.
   * Ces deux refus renvoyaient chez eux des gens qui venaient pour ça.
   */
  const free = room.phase === 'lobby' ? room.seats.findIndex((s) => s === null) : -1;
  if (free === -1) {
    room.watchers.add(session.playerId);
    touch(room);
    return { ok: true, room };
  }

  room.seats[free] = {
    playerId: session.playerId, name: session.name, avatar: session.avatar, isBot: false,
  };
  touch(room);

  return { ok: true, room };
}

/**
 * S'asseoir à une place libre, quand on est dans la pièce sans en avoir.
 *
 * `moveSeat` ne sait pas faire ça : il déplace quelqu'un d'une chaise à une
 * autre, et un spectateur n'en a aucune. C'est le geste inverse de `leaveSeat`,
 * et il est ouvert à tous — personne ne décide à la place de qui s'assied.
 */
export function sitDown(room: Room, session: PlayerSession, seat: number): RoomResult {
  if (!room.watchers.has(session.playerId)) {
    return { ok: false, error: 'Tu es déjà à cette table.' };
  }
  if (room.phase !== 'lobby' && room.phase !== 'finished') {
    return { ok: false, error: 'La partie a déjà commencé.' };
  }
  if (!onTable(room, seat)) return { ok: false, error: 'Siège inconnu.' };
  if (room.seats[seat] !== null) return { ok: false, error: 'Cette place est prise.' };

  room.watchers.delete(session.playerId);
  room.seats[seat] = {
    playerId: session.playerId, name: session.name, avatar: session.avatar, isBot: false,
  };
  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

/** Removes the player from whatever room they are in. Returns that room, if any. */
export function leaveRoom(session: PlayerSession): Room | null {
  const room = roomOfPlayer(session);
  session.roomCode = null;
  if (!room) return null;

  clearGrace(room, session.playerId);
  leaveVoice(room, session.playerId);
  room.watchers.delete(session.playerId);

  const seat = seatOf(room, session.playerId);
  if (seat !== null) room.seats[seat] = null;

  reassignHost(room);
  touch(room);

  if (humansIn(room).length === 0) destroyRoom(room);
  return room;
}

/**
 * Stepping away from a paused game. Nothing is given up: the chair keeps the
 * player's name and avatar so the table still reads as itself, and the code is
 * enough to sit back down later. Emptying it would make a four-handed game
 * unresumable.
 */
export function departPaused(session: PlayerSession, room: Room): void {
  clearGrace(room, session.playerId);
  leaveVoice(room, session.playerId);
  session.roomCode = null;
  room.ready.delete(session.playerId);
  touch(room);
}

/**
 * Walking out of a game in progress. The seat cannot simply be emptied — three
 * players cannot finish a hand — so it is handed to a bot with the leaver's
 * name. Unlike a stand-in this is final: the bot gets its own identity, so
 * reconnecting does not silently put the deserter back at the table.
 */
export function leaveGame(session: PlayerSession, room: Room): Room {
  const seat = seatOf(room, session.playerId);
  clearGrace(room, session.playerId);
  leaveVoice(room, session.playerId);
  session.roomCode = null;

  if (seat !== null) {
    const occupant = room.seats[seat]!;
    room.seats[seat] = {
      playerId: `bot:${randomUUID()}`,
      name:     occupant.name,
      avatar:   occupant.avatar,
      isBot:    true,
    };
  }

  room.ready.delete(session.playerId);
  reassignHost(room);
  touch(room);

  // A table of nothing but bots has nobody left to play for.
  if (humansIn(room).length === 0) destroyRoom(room);
  return room;
}

// ── Pause, storage and coming back ───────────────────────────────────────────

/**
 * N'IMPORTE QUEL JOUEUR met la table en attente. Tous les compteurs s'arrêtent —
 * une partie en pause ne doit jamais voir un bot la jouer tout seul dans la
 * nuit — et l'ensemble est écrit sur disque sur-le-champ, ce qui lui fait
 * survivre à un redéploiement comme à un navigateur qu'on ferme.
 *
 * Réservée à l'hôte, la pause disait à trois joueurs sur quatre « attends que
 * quelqu'un d'autre remarque que tu dois partir ». Une table de salon s'arrête
 * quand l'un des siens le demande ; c'est la reprise qui exige tout le monde.
 */
export function pauseRoom(room: Room, actorId: string): RoomResult {
  if (seatOf(room, actorId) === null) return { ok: false, error: 'Tu n’es pas à cette table.' };
  if (room.phase !== 'playing') return { ok: false, error: 'Il n’y a pas de partie en cours.' };
  if (room.paused) return { ok: true } as RoomResult;

  clearRoomTimers(room);
  for (const timer of room.graceTimers.values()) clearTimeout(timer);
  room.graceTimers.clear();

  // Consent is per-transition and does not survive the interruption.
  room.ready.clear();
  // Tout le monde retourne au salon : la pause est l'affaire de la table, pas
  // d'un écran. Un joueur qui s'était mis de côté n'y reste pas.
  room.atLobby.clear();
  room.paused   = true;
  room.pausedAt = Date.now();
  room.clock = emptyClock();

  touch(room);
  saveRoom(room);
  return { ok: true } as RoomResult;
}

/**
 * Est-ce quelqu'un dont la table attend le retour ? Un siège tenu par un
 * REMPLAÇANT compte pour son propriétaire : le bot n'est là que le temps d'une
 * absence, et reprendre sans lui reviendrait à jouer la partie de quelqu'un
 * d'autre. Un vrai bot, lui, n'attend personne.
 */
function awaitedSeat(occupant: SeatOccupant | null): boolean {
  if (!occupant) return false;
  return !occupant.isBot || occupant.standIn === true;
}

/**
 * « Présent » veut dire assis ICI, pas simplement connecté quelque part : celui
 * qui a quitté une partie en pause garde sa chaise et son nom, mais son onglet
 * est sur l'accueil. Tant qu'il n'est pas revenu, la table n'est pas au complet.
 */
export function presentAt(room: Room, playerId: string): boolean {
  const session = getPlayer(playerId);
  return session !== undefined && session.roomCode === room.code && isConnected(playerId);
}

/** Combien d'humains la table attend, et combien sont là. */
export function awaited(room: Room): { here: number; total: number } {
  let here = 0, total = 0;
  for (const occupant of room.seats) {
    if (!awaitedSeat(occupant)) continue;
    total++;
    if (presentAt(room, occupant!.playerId)) here++;
  }
  return { here, total };
}

/**
 * Ce qui empêche de reprendre, en une ligne, ou null quand plus rien n'empêche.
 *
 * La règle tient en une phrase : ON NE REPREND PAS SANS TOUT LE MONDE. Une donne
 * gelée contient la main de chacun ; la reprendre à trois, c'est la donner à un
 * bot — et c'est précisément ce que la pause était censée éviter.
 */
export function resumeBlocker(room: Room): string | null {
  if (!room.paused) return null;
  const { here, total } = awaited(room);
  return here < total ? `${here}/${total} joueurs de retour` : null;
}

/**
 * Les sièges qu'un remplaçant tenait retournent à leurs propriétaires présents.
 * Partagé par la reprise, la revanche et le retour au salon : dans les trois cas
 * la table repart, et personne ne doit en sortir en ayant perdu sa chaise au
 * profit du bot qui le couvrait. Les trois en avaient chacun leur copie.
 */
export function reclaimStandIns(room: Room): void {
  room.seats.forEach((occupant, seat) => {
    if (!occupant?.standIn || !isConnected(occupant.playerId)) return;
    const owner = getPlayer(occupant.playerId);
    if (!owner) return;
    room.seats[seat] = {
      playerId: owner.playerId, name: owner.name, avatar: owner.avatar, isBot: false,
    };
  });
}

/**
 * The host ends the match and hands the table back to its own waiting room.
 * Everybody keeps their seat and the voice channel — the point of it
 * is to change the target score, swap a bot for a latecomer or just take a
 * breath without anyone having to recreate a room and hand the code round again.
 *
 * The match is dropped rather than set aside: a room holds exactly one, so a
 * stored game would be overwritten by the next one started at this table. The
 * host who wants to keep it pauses instead, which is the other half of the
 * same modal on the client.
 */
export function backToLobby(room: Room, actorId: string): RoomResult {
  if (!isHost(room, actorId)) {
    return { ok: false, error: 'Seul l’hôte peut ramener la table au salon.' };
  }
  if (room.phase === 'lobby') return { ok: true } as RoomResult;
  returnToLobby(room);
  return { ok: true } as RoomResult;
}

/**
 * Turns a finished or abandoned match back into a plain waiting room. Two very
 * different callers, one behaviour: the host asking for it, and any change to
 * the table's settings while the final score is still up — new teams or a new
 * target are a NEW game, not a rematch, so the result they would be a rematch
 * of has to go.
 *
 * Everyone still looking at the scoreboard lands on the waiting screen, which
 * is the point: there is nothing left to look at.
 */
export function returnToLobby(room: Room): void {
  clearRoomTimers(room);
  for (const timer of room.graceTimers.values()) clearTimeout(timer);
  room.graceTimers.clear();

  // A seat a stand-in was holding goes back to its owner, provided they are
  // still here — exactly as a rematch does it. Nobody should come out of a
  // match having lost their chair to a bot that was covering for them.
  reclaimStandIns(room);

  room.ready.clear();
  room.atLobby.clear();
  room.game     = null;
  room.clock    = emptyClock();
  room.phase    = 'lobby';
  room.paused   = false;
  room.pausedAt = null;
  // Any stored copy of the abandoned game goes with it, or it would surface on
  // the home screen as a game to resume that no longer exists.
  forgetRoom(room.code);
  touch(room);
}

/**
 * One player steps between the final score and the waiting screen. Nobody else
 * moves: the match stays finished, the scoreboard stays up for whoever is still
 * reading it, and this player's rematch vote — given or not — is untouched. It
 * is a change of screen, not a decision about the table.
 */
export function viewLobby(room: Room, playerId: string, on: boolean): RoomResult {
  if (room.phase !== 'finished') {
    return { ok: false, error: 'La partie n’est pas terminée.' };
  }
  if (seatOf(room, playerId) === null) {
    return { ok: false, error: 'Tu n’es pas à cette table.' };
  }
  // It goes both ways on purpose. A one-way door out of the final score would
  // make a misplaced tap cost you the result of the match you just played.
  if (on) room.atLobby.add(playerId);
  else room.atLobby.delete(playerId);
  touch(room);
  return { ok: true } as RoomResult;
}

/**
 * QUITTER LA PARTIE sans quitter le salon. Un remplaçant prend la main, et le
 * joueur se retrouve sur l'écran d'attente avec les autres — sa place, son
 * salon vocal et la discussion lui restent.
 *
 * C'est délibérément réversible : `sitBackAtTable` le remet dans la donne en
 * cours. Quitter POUR DE BON, c'est quitter le salon, et cela se demande depuis
 * le salon — deux gestes différents, deux boutons différents, à deux endroits
 * différents.
 *
 * Le siège ne peut pas être vidé : les autres ont une donne à finir, et une
 * donne à trois n'existe pas.
 *
 * SAUF quand il n'y a plus d'autres. « Les autres continuent » n'a de sens que
 * s'il reste quelqu'un pour continuer : le dernier humain qui s'en va laissait
 * quatre ordinateurs jouer une partie que personne ne regarde, et le salon lui
 * proposait de « revenir à la table » d'une donne qui n'attendait personne. La
 * donne s'arrête donc avec lui.
 *
 * Ce n'est pas la pause, et c'est voulu : la pause arrête tout le monde ET garde
 * la donne trente jours parce que quelqu'un veut la reprendre. Ici personne ne
 * la reprendra — il n'y a personne.
 */
export function stepAwayFromGame(room: Room, playerId: string): RoomResult {
  if (room.phase !== 'playing') return { ok: false, error: 'Il n’y a pas de partie en cours.' };
  if (room.paused) return { ok: false, error: 'La partie est en pause.' };
  if (seatOf(room, playerId) === null) return { ok: false, error: 'Tu n’es pas à cette table.' };

  // Les remplaçants comptent pour des bots ici : leur propriétaire est déjà
  // parti, et une table où plus personne n'est assis n'a personne à faire jouer.
  const someoneStays = humansIn(room).some((o) => o.playerId !== playerId);
  if (!someoneStays) {
    returnToLobby(room);
    return { ok: true } as RoomResult;
  }

  botTakeOver(room, playerId);
  room.atLobby.add(playerId);
  room.ready.delete(playerId);
  touch(room);
  return { ok: true } as RoomResult;
}

/** Se rasseoir : le remplaçant rend la main, la donne est là où on l'a laissée. */
export function sitBackAtTable(room: Room, session: PlayerSession): RoomResult {
  if (room.phase !== 'playing') return { ok: false, error: 'Il n’y a pas de partie en cours.' };
  if (seatOf(room, session.playerId) === null) {
    return { ok: false, error: 'Ta place n’est plus à cette table.' };
  }

  reclaimSeat(room, session.playerId, session.name, session.avatar);
  room.atLobby.delete(session.playerId);
  touch(room);
  return { ok: true } as RoomResult;
}

/**
 * The settings guard shared by every mutator the waiting screen offers. In the
 * lobby it is a no-op; with a finished match still on screen it is the moment
 * a rematch turns into a new game.
 */
function settingsChanged(room: Room): void {
  if (room.phase === 'finished') returnToLobby(room);
}

/**
 * Back to play. The host alone decides — waiting for a table to agree would mean
 * a game nobody can restart the day one player never comes back.
 */
export function resumeRoom(room: Room, actorId: string): RoomResult {
  if (seatOf(room, actorId) === null) return { ok: false, error: 'Tu n’es pas à cette table.' };
  if (!room.paused) return { ok: true } as RoomResult;

  const blocker = resumeBlocker(room);
  if (blocker) return { ok: false, error: `Il manque du monde — ${blocker}.` };

  // Chacun est là : les remplaçants rendent les chaises qu'ils gardaient, et
  // personne ne se retrouve à regarder sa propre main jouée par un bot.
  reclaimStandIns(room);
  room.atLobby.clear();
  room.paused   = false;
  room.pausedAt = null;
  touch(room);
  // The stored copy exists to survive the pause; a running game lives in RAM.
  forgetRoom(room.code);
  return { ok: true } as RoomResult;
}

/**
 * Chairs a returning player may sit in: a human's, or one a stand-in is holding
 * for a human. A chair somebody is sitting in right now is never up for grabs —
 * the code is a shared secret, and it must not be a way to take somebody's hand
 * out from under them.
 *
 * "Sitting in it" means connected AND still at this table: a player who walked
 * back to the home screen keeps a seat that carries their name, but they are no
 * longer holding it, so testing the socket alone would lock the game shut.
 */
export function claimableSeats(room: Room): Seat[] {
  const seats: Seat[] = [];
  room.seats.forEach((occupant, i) => {
    if (!occupant) return;
    if (occupant.isBot && !occupant.standIn) return;   // a bot is not somebody's chair
    const session = getPlayer(occupant.playerId);
    if (session && session.roomCode === room.code && isConnected(occupant.playerId)) return;
    seats.push(i as Seat);
  });
  return seats;
}

function takeSeat(room: Room, session: PlayerSession, seat: Seat): void {
  const previous = room.seats[seat]!;

  room.seats[seat] = {
    playerId: session.playerId,
    name:     session.name,
    avatar:   session.avatar,
    isBot:    false,
  };

  // The host role follows the chair, not the identity: after a restart nobody
  // holds their old playerId any more, and a game whose host can never be
  // reconstituted could never be resumed.
  if (room.hostId === previous.playerId) room.hostId = session.playerId;

  session.roomCode = room.code;
  clearGrace(room, session.playerId);
  touch(room);
  saveRoom(room);
}

export function claimSeat(room: Room, session: PlayerSession, seat: unknown): RoomResult {
  if (!room.paused) return { ok: false, error: 'Cette partie n’est pas en pause.' };
  if (typeof seat !== 'number' || !claimableSeats(room).includes(seat as Seat)) {
    return { ok: false, error: 'Ce joueur est déjà revenu.' };
  }
  if (seatOf(room, session.playerId) !== null) {
    return { ok: false, error: 'Tu es déjà à cette table.' };
  }
  takeSeat(room, session, seat as Seat);
  return { ok: true } as RoomResult;
}

/** Pulls a stored game back into RAM. Returns undefined if there is nothing to load. */
export function wakeRoom(code: unknown): Room | undefined {
  if (typeof code !== 'string') return undefined;
  const key = code.trim().toUpperCase();
  if (rooms.has(key)) return rooms.get(key);
  if (rooms.size >= MAX_ACTIVE_ROOMS) return undefined;

  const room = reviveRoom(key);
  if (!room) return undefined;
  rooms.set(room.code, room);
  return room;
}

/**
 * Sends a paused room back to disk and out of memory. It is not destroyed: the
 * row stays, and any of the four players can wake it again with the code.
 */
export function evictRoom(room: Room): void {
  saveRoom(room);
  clearRoomTimers(room);
  for (const timer of room.graceTimers.values()) clearTimeout(timer);
  room.graceTimers.clear();
  room.voice.clear();
  room.rateLog.clear();
  for (const occupant of room.seats) {
    if (!occupant) continue;
    const session = getPlayer(occupant.playerId);
    if (session && session.roomCode === room.code) session.roomCode = null;
  }
  rooms.delete(room.code);
}

export function kickPlayer(room: Room, actorId: string, seat: number): RoomResult {
  if (!isHost(room, actorId)) return { ok: false, error: 'Seul l’hôte peut expulser un joueur.' };
  if (!onTable(room, seat)) return { ok: false, error: 'Siège inconnu.' };

  const occupant = room.seats[seat];
  if (!occupant) return { ok: false, error: 'Ce siège est déjà vide.' };
  if (occupant.playerId === actorId) return { ok: false, error: 'Tu ne peux pas t’expulser toi-même.' };

  room.seats[seat] = null;
  clearGrace(room, occupant.playerId);
  leaveVoice(room, occupant.playerId);

  const session = getPlayer(occupant.playerId);
  if (session) session.roomCode = null;

  touch(room);
  return { ok: true } as RoomResult;
}

/**
 * Move a seat. A player may only move themselves; the host may move anyone.
 * A destination that is taken swaps the two occupants, which is what makes the
 * drag-and-drop team picker feel right.
 */
export function moveSeat(room: Room, actorId: string, from: number, to: number): RoomResult {
  if (room.phase !== 'lobby' && room.phase !== 'finished') {
    return { ok: false, error: 'La partie a déjà commencé.' };
  }
  if (!onTable(room, from) || !onTable(room, to)) return { ok: false, error: 'Siège inconnu.' };
  if (from === to) return { ok: true } as RoomResult;

  const source = room.seats[from];
  if (!source) return { ok: false, error: 'Ce siège est vide.' };
  if (source.playerId !== actorId && !isHost(room, actorId)) {
    return { ok: false, error: 'Tu ne peux déplacer que ton propre avatar.' };
  }

  room.seats[from] = room.seats[to];
  room.seats[to]   = source;
  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

/** The three mutators the waiting room offers share one gate. */
function hostMayConfigure(room: Room, actorId: string): string | null {
  if (!isHost(room, actorId)) return 'Seul l’hôte peut régler la partie.';
  if (room.phase !== 'lobby' && room.phase !== 'finished') return 'La partie a déjà commencé.';
  return null;
}

/**
 * A patch, not a replacement: the client sends the one setting the host just
 * touched. The module validates the merged result, because only it knows what
 * its own settings mean.
 */
export function setOptions(room: Room, actorId: string, patch: unknown): RoomResult {
  const denied = hostMayConfigure(room, actorId);
  if (denied) return { ok: false, error: denied };
  if (patch === null || typeof patch !== 'object') {
    return { ok: false, error: 'Réglages invalides.' };
  }

  const mod = moduleById(room.gameId);
  const merged: Record<string, SettingValue> = { ...room.settings };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    // Never copy a key the game has not declared: a settings bag is echoed back
    // to every client, and free-form keys are how one player writes into
    // another player's state.
    if (!mod.settings.some((spec) => spec.id === key)) {
      return { ok: false, error: 'Réglage inconnu.' };
    }
    if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') {
      return { ok: false, error: 'Réglage invalide.' };
    }
    merged[key] = value;
  }

  const verdict = mod.validateSettings(merged, room.seats.length);
  if (!verdict.ok) return { ok: false, error: verdict.error };

  room.settings = verdict.settings;
  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

/**
 * Swap the game. The table is resized to whatever the new game prefers and its
 * settings are replaced wholesale — carrying a belote score target into a poker
 * tournament would mean nothing.
 */
export function setGame(room: Room, actorId: string, gameId: unknown): RoomResult {
  const denied = hostMayConfigure(room, actorId);
  if (denied) return { ok: false, error: denied };

  const mod = moduleOf(gameId);
  if (!mod) return { ok: false, error: 'Jeu inconnu.' };
  if (mod.id === room.gameId) return { ok: true } as RoomResult;

  const wanted = bestSeatCount(mod.seats.allowed, mod.seats.preferred, occupiedSeats(room));
  const refusal = resize(room, wanted);
  if (refusal) return { ok: false, error: refusal };

  room.gameId   = mod.id;
  room.settings = mod.defaultSettings(room.seats.length);
  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

/** Resize the table, for a game that plays at several counts (tarot 3, 4 or 5). */
export function setSeatCount(room: Room, actorId: string, count: unknown): RoomResult {
  const denied = hostMayConfigure(room, actorId);
  if (denied) return { ok: false, error: denied };

  const mod = moduleById(room.gameId);
  if (typeof count !== 'number' || !mod.seats.allowed.includes(count)) {
    return { ok: false, error: 'Ce jeu ne se joue pas à ce nombre.' };
  }
  if (count === room.seats.length) return { ok: true } as RoomResult;

  const refusal = resize(room, count);
  if (refusal) return { ok: false, error: refusal };

  // The settings are revalidated rather than kept: some of them only exist at
  // some table sizes.
  const verdict = mod.validateSettings(room.settings, room.seats.length);
  room.settings = verdict.ok ? verdict.settings : mod.defaultSettings(room.seats.length);

  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

/** The count closest to how many are already sitting, so nobody is thrown out. */
function bestSeatCount(allowed: readonly number[], preferred: number, seated: number): number {
  if (allowed.includes(preferred) && preferred >= seated) return preferred;
  const fits = allowed.filter((n) => n >= seated).sort((a, b) => a - b);
  return fits[0] ?? Math.max(...allowed);
}

/**
 * Grow or shrink the table. Growing is free. Shrinking drops empty chairs and
 * bots silently, and REFUSES outright if it would drop a human: losing your seat
 * because somebody changed a dropdown is not something to do quietly.
 */
function resize(room: Room, count: number): string | null {
  if (count === room.seats.length) return null;

  if (count > room.seats.length) {
    while (room.seats.length < count) room.seats.push(null);
    return null;
  }

  const doomed = room.seats.slice(count);
  if (doomed.some((o) => o !== null && !o.isBot)) {
    return 'Libère d’abord les places en trop.';
  }
  for (const occupant of doomed) {
    if (occupant) clearGrace(room, occupant.playerId);
  }
  room.seats.length = count;
  reassignHost(room);
  return null;
}

// Bots are named after card-table regulars rather than "Bot 1": the table reads
// better, and the UI tags them explicitly anyway.
const BOT_NAMES = ['Ordi Gaston', 'Ordi Lucette', 'Ordi Marcel', 'Ordi Odette', 'Ordi Fernand', 'Ordi Simone'];

export function addBot(room: Room, actorId: string, seat: number): RoomResult {
  if (!isHost(room, actorId)) return { ok: false, error: 'Seul l’hôte peut ajouter un bot.' };
  if (room.phase !== 'lobby' && room.phase !== 'finished') {
    return { ok: false, error: 'La partie a déjà commencé.' };
  }
  if (!onTable(room, seat))    return { ok: false, error: 'Siège inconnu.' };
  if (room.seats[seat])        return { ok: false, error: 'Ce siège est déjà occupé.' };

  const taken = new Set(room.seats.filter((s) => s?.isBot).map((s) => s!.name));
  const name  = BOT_NAMES.find((n) => !taken.has(n)) ?? `Ordi ${seat + 1}`;

  // Avatars are picked from the far end of the roster so bots rarely collide
  // with whatever the humans chose.
  const avatar = `av-${String(35 - seat).padStart(2, '0')}`;

  room.seats[seat] = { playerId: `bot:${randomUUID()}`, name, avatar, isBot: true };
  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

export function removeBot(room: Room, actorId: string, seat: number): RoomResult {
  if (!isHost(room, actorId)) return { ok: false, error: 'Seul l’hôte peut retirer un bot.' };
  if (room.phase !== 'lobby' && room.phase !== 'finished') {
    return { ok: false, error: 'La partie a déjà commencé.' };
  }
  if (!onTable(room, seat))    return { ok: false, error: 'Siège inconnu.' };

  const occupant = room.seats[seat];
  if (!occupant)       return { ok: false, error: 'Ce siège est déjà vide.' };
  if (!occupant.isBot) return { ok: false, error: 'Ce siège n’est pas tenu par un bot.' };

  room.seats[seat] = null;
  settingsChanged(room);
  touch(room);
  return { ok: true } as RoomResult;
}

/**
 * Hands a seat to a bot after its player has been gone too long. The name is
 * kept so the table still reads as the same game; the suffix makes it plain.
 */
export function botTakeOver(room: Room, playerId: string): Seat | null {
  const seat = seatOf(room, playerId);
  if (seat === null) return null;
  const occupant = room.seats[seat]!;
  if (occupant.isBot) return null;

  room.seats[seat] = {
    playerId: occupant.playerId,          // kept, so the human can reclaim the seat
    name:     occupant.name,
    avatar:   occupant.avatar,
    isBot:    true,
    standIn:  true,
  };
  touch(room);
  return seat;
}

/** Gives the seat back when the player returns. */
export function reclaimSeat(room: Room, playerId: string, name: string, avatar: string): Seat | null {
  const seat = seatOf(room, playerId);
  if (seat === null) return null;
  const occupant = room.seats[seat]!;
  if (!occupant.isBot) return null;

  room.seats[seat] = { playerId, name, avatar, isBot: false };
  touch(room);
  return seat;
}

/**
 * In a running game a disconnected player keeps their seat for a while, then a
 * bot takes over so the table is not held up. They get it back on return.
 */
export function startGameGrace(
  room: Room,
  playerId: string,
  delay: number,
  onExpire: (room: Room, seat: Seat) => void,
): void {
  clearGrace(room, playerId);
  const timer = setTimeout(() => {
    room.graceTimers.delete(playerId);
    if (isConnected(playerId)) return;
    if (room.phase !== 'playing' || room.paused) return;
    const seat = botTakeOver(room, playerId);
    if (seat !== null) onExpire(room, seat);
  }, delay);
  room.graceTimers.set(playerId, timer);
}

/**
 * Can this table start? Lives here alone — view.ts used to answer the same
 * question with its own copy of the rule, which is one edit away from a lobby
 * whose button and whose server disagree.
 */
export function canStart(room: Room): boolean {
  if (room.phase !== 'lobby') return false;
  if (occupiedSeats(room) !== room.seats.length) return false;
  return moduleById(room.gameId).canStart(room.seats.length, room.settings).ok;
}

/** Why the button is greyed out, for the client to show. Null when it is not. */
export function startBlocker(room: Room): string | null {
  if (room.phase !== 'lobby') return 'La partie a déjà commencé.';
  if (occupiedSeats(room) !== room.seats.length) {
    return `En attente de joueurs (${occupiedSeats(room)}/${room.seats.length}).`;
  }
  const verdict = moduleById(room.gameId).canStart(room.seats.length, room.settings);
  return verdict.ok ? null : verdict.error;
}

/** Cancels every pending timer on a room. Called before each transition. */
export function clearRoomTimers(room: Room): void {
  if (room.turnTimer)  clearTimeout(room.turnTimer);
  if (room.phaseTimer) clearTimeout(room.phaseTimer);
  room.turnTimer = null;
  room.phaseTimer = null;
}

export function destroyRoom(room: Room): void {
  clearRoomTimers(room);
  for (const timer of room.graceTimers.values()) clearTimeout(timer);
  room.graceTimers.clear();
  room.voice.clear();
  room.rateLog.clear();

  for (const occupant of room.seats) {
    if (!occupant) continue;
    const session = getPlayer(occupant.playerId);
    if (session && session.roomCode === room.code) session.roomCode = null;
  }
  rooms.delete(room.code);
}

/** The host role only means anything in the lobby; hand it to the first human left. */
function reassignHost(room: Room): void {
  if (room.seats.some((s) => s !== null && s.playerId === room.hostId)) return;
  const heir = humansIn(room)[0];
  if (heir) { room.hostId = heir.playerId; return; }
  // Plus personne à table, mais quelqu'un dans la pièce : le salon lui revient
  // plutôt que de rester sans maître — c'est lui qui pourra s'asseoir, choisir
  // le jeu et relancer.
  const watcher = [...room.watchers].find((id) => isConnected(id)) ?? [...room.watchers][0];
  if (watcher) room.hostId = watcher;
}

/**
 * A lobby whose host has gone quiet. Either somebody still at the table takes
 * it over — and can then start it, empty it or close it — or there is nobody
 * and it goes.
 *
 * This exists because a room can otherwise outlive everyone in it. Its expiry
 * runs on `lastActivity`, which anybody merely looking in resets: a player
 * clicking into a dead room to get rid of it was giving it another half hour,
 * every time. Whether the host still holds a socket is not the question —
 * whether they have said anything is.
 */
function adoptOrClose(room: Room): boolean {
  if (seenWithin(room.hostId, T_HOST_ABSENT)) return false;

  const heir = humansIn(room).find(
    (occupant) => occupant.playerId !== room.hostId && seenWithin(occupant.playerId, T_HOST_ABSENT),
  );
  if (heir) {
    room.hostId = heir.playerId;
    return false;
  }

  destroyRoom(room);
  return true;
}

/**
 * Seats that must still press the button. Bots never do, and neither does a
 * player whose connection has dropped — otherwise one absentee would freeze the
 * table until the timer ran out.
 */
export function pendingSeats(room: Room): Seat[] {
  const seats: Seat[] = [];
  room.seats.forEach((occupant, i) => {
    if (!occupant || occupant.isBot) return;
    if (!isConnected(occupant.playerId)) return;
    if (room.ready.has(occupant.playerId)) return;
    seats.push(i as Seat);
  });
  return seats;
}

export function readySeats(room: Room): Seat[] {
  const seats: Seat[] = [];
  room.seats.forEach((occupant, i) => {
    if (occupant && room.ready.has(occupant.playerId)) seats.push(i as Seat);
  });
  return seats;
}

// ── Salon vocal ──────────────────────────────────────────────────────────────
// The voice channel is a strict subset of the table: holding a seat is the only
// way in, and every relayed signal is resolved against *this* room's map. That
// resolution is the whole privacy guarantee — the media never touches the
// server, so two browsers can only hear each other if we introduced them.

let voiceSeq = 0;

/** Voice grace timers share room.graceTimers; the prefix keeps clearGrace intact. */
function voiceGraceKey(playerId: string): string {
  return `voice:${playerId}`;
}

/**
 * One sliding window per key, ten seconds unless the caller asks for another.
 * Mic toggles, voice signals, table reactions and the bots' own banter each get
 * their own budget out of the same map — which is why it is called `rateLog`
 * and not `voiceLog` any more: with the chat gone this is the only throttle
 * left in the project, and it is no longer about voice alone.
 *
 * Nothing is recorded when the answer is "over": a caller that asked and was
 * turned away has not spent anything, and its next attempt starts level.
 */
export function overRate(room: Room, key: string, limit: number, windowMs = 10_000): boolean {
  const now = Date.now();
  const recent = (room.rateLog.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return true;
  room.rateLog.set(key, [...recent, now]);
  return false;
}

export function voiceByVoiceId(
  room: Room,
  voiceId: unknown,
): { playerId: string; member: VoiceMember } | null {
  if (typeof voiceId !== 'string' || voiceId.length === 0) return null;
  for (const [playerId, member] of room.voice) {
    if (member.voiceId === voiceId) return { playerId, member };
  }
  return null;
}

/**
 * Enter the voice channel. A second tab of the same player does not get a second
 * voice — it takes the mic over — and the caller is handed the orphaned socket
 * to revoke.
 *
 * A taken-over mic gets a BRAND NEW voiceId, and that is load-bearing. Keeping
 * the old one spared the others' rosters a flicker, but it also meant an offer
 * from the new tab could land on the peer connection they had not closed yet:
 * they would answer from a socket about to die, and both ends would sit on a
 * perfectly negotiated session that never connects. A new voice session is a new
 * identity — the old one vanishes from the roster and takes its peer with it.
 */
export function joinVoice(
  room: Room,
  session: PlayerSession,
  socketId: string,
): RoomResult<{ member: VoiceMember; stole: string | null }> {
  // Être dans la pièce suffit : le vocal est ce pour quoi on y entre sans jouer.
  // L'exiger assis fermait la porte au sixième arrivé d'une table de cinq —
  // c'est-à-dire précisément à celui qui n'a que la parole.
  if (seatOf(room, session.playerId) === null && !room.watchers.has(session.playerId)) {
    return { ok: false, error: 'Tu n’es pas dans ce salon.' };
  }

  clearVoiceGrace(room, session.playerId);

  const existing = room.voice.get(session.playerId);
  if (existing) {
    if (existing.socketId === socketId && !existing.offline) {
      touch(room);
      return { ok: true, member: existing, stole: null };
    }
    const stole = existing.socketId === socketId ? null : existing.socketId;
    existing.socketId = socketId;
    existing.offline  = false;
    existing.voiceId  = randomUUID();
    existing.since    = ++voiceSeq;
    touch(room);
    return { ok: true, member: existing, stole };
  }

  if (room.voice.size >= VOICE_MAX) {
    return { ok: false, error: 'Le salon vocal est complet.' };
  }

  const member: VoiceMember = {
    voiceId:  randomUUID(),
    socketId,
    micMuted: false,
    offline:  false,
    since:    ++voiceSeq,
  };
  room.voice.set(session.playerId, member);
  touch(room);
  return { ok: true, member, stole: null };
}

export function leaveVoice(room: Room, playerId: string): boolean {
  clearVoiceGrace(room, playerId);
  if (!room.voice.delete(playerId)) return false;
  room.rateLog.delete(playerId);
  room.rateLog.delete(`mic:${playerId}`);
  touch(room);
  return true;
}

/**
 * Purely cosmetic: the mic is actually cut in the browser, this only drives the
 * badge the others see. Never treat it as proof that nothing is being sent.
 */
export function setVoiceMic(room: Room, playerId: string, muted: unknown): RoomResult {
  const member = room.voice.get(playerId);
  if (!member) return { ok: false, error: 'Tu n’es pas dans le salon vocal.' };
  if (typeof muted !== 'boolean') return { ok: false, error: 'État de micro invalide.' };
  if (overRate(room, `mic:${playerId}`, VOICE_MIC_LIMIT)) {
    return { ok: false, error: 'Doucement sur le micro.' };
  }

  member.micMuted = muted;
  touch(room);
  return { ok: true } as RoomResult;
}

/**
 * The security check for every relayed signal. A voiceId that is not in *this*
 * room's map resolves to nothing, so a code harvested from another room — or
 * from a roster by someone who never joined the voice channel — relays nowhere.
 */
export function signalTarget(
  room: Room,
  fromPlayerId: string,
  toVoiceId: unknown,
): RoomResult<{ from: VoiceMember; target: VoiceMember }> {
  const from = room.voice.get(fromPlayerId);
  if (!from) return { ok: false, error: 'Tu n’es pas dans le salon vocal.' };
  if (from.offline) return { ok: false, error: 'Ta place dans le salon vocal a expiré.' };

  const found = voiceByVoiceId(room, toVoiceId);
  if (!found || found.member.voiceId === from.voiceId || found.member.offline) {
    return { ok: false, error: 'Ce joueur n’est plus dans le salon vocal.' };
  }

  if (overRate(room, fromPlayerId, VOICE_SIGNAL_LIMIT)) {
    return { ok: false, error: 'Trop de signalisation, ralentis.' };
  }

  return { ok: true, from, target: found.member };
}

export function clearVoiceGrace(room: Room, playerId: string): void {
  const key = voiceGraceKey(playerId);
  const timer = room.graceTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    room.graceTimers.delete(key);
  }
}

/**
 * The mic-holding socket dropped. The member is greyed rather than removed, so a
 * reload or a tunnel change does not empty the voice room for everyone else —
 * the client re-joins by itself as soon as a room:state proves it is back.
 */
export function startVoiceGrace(
  room: Room,
  playerId: string,
  onExpire: (room: Room) => void,
): void {
  clearVoiceGrace(room, playerId);
  const member = room.voice.get(playerId);
  if (!member) return;
  member.offline = true;

  const key = voiceGraceKey(playerId);
  const timer = setTimeout(() => {
    room.graceTimers.delete(key);
    const current = room.voice.get(playerId);
    if (!current || !current.offline) return;
    leaveVoice(room, playerId);
    onExpire(room);
  }, T_GRACE_VOICE);

  room.graceTimers.set(key, timer);
}

// ── Disconnection grace ──────────────────────────────────────────────────────

export function clearGrace(room: Room, playerId: string): void {
  const timer = room.graceTimers.get(playerId);
  if (timer) {
    clearTimeout(timer);
    room.graceTimers.delete(playerId);
  }
}

/**
 * In the lobby a disconnected player loses their seat after a short grace, so a
 * closed tab does not hold a room hostage. In a running game the seat is kept
 * and handed to a bot instead — that path lands with the game loop.
 */
export function startLobbyGrace(room: Room, playerId: string, onExpire: (room: Room) => void): void {
  clearGrace(room, playerId);
  const timer = setTimeout(() => {
    room.graceTimers.delete(playerId);
    const session = getPlayer(playerId);
    if (!session || isConnected(playerId)) return;
    if (room.phase !== 'lobby') return;

    leaveRoom(session);
    onExpire(room);
  }, T_GRACE_LOBBY);

  room.graceTimers.set(playerId, timer);
}

// ── Sweeper ──────────────────────────────────────────────────────────────────

/**
 * Keeps memory bounded. Two very different fates: an abandoned live room is
 * destroyed, a paused one is only sent back to disk — it belongs to four people
 * who were told they could come back to it.
 */
export function sweepRooms(): { destroyed: Room[]; evicted: number; expired: number } {
  const now = Date.now();
  const destroyed: Room[] = [];
  let evicted = 0;

  for (const room of rooms.values()) {
    const idle  = now - room.lastActivity;
    const empty = connectedHumans(room) === 0;

    if (room.paused) {
      if (empty && idle > EVICT_AFTER_MS) { evictRoom(room); evicted++; }
      continue;
    }

    if ((empty && idle > 10 * 60_000) || (room.phase === 'lobby' && idle > 30 * 60_000)) {
      // destroyRoom drops the room from the registry but leaves `seats` intact,
      // so callers can still reach the occupants to notify them.
      destroyRoom(room);
      destroyed.push(room);
      continue;
    }

    // Nobody has started this room and its host has gone silent: give it to
    // somebody real, or close it.
    if (room.phase === 'lobby' && adoptOrClose(room)) destroyed.push(room);
  }

  // Retention: a game nobody has come back to in thirty days is gone for good.
  const cutoff = now - RETAIN_PAUSED_DAYS * 24 * 60 * 60_000;
  const stale  = expiredCodes(cutoff);
  for (const code of stale) {
    const live = rooms.get(code);
    if (live) destroyRoom(live);
    forgetRoom(code);
  }

  return { destroyed, evicted, expired: stale.length };
}

export function roomCount(): number {
  return rooms.size;
}
