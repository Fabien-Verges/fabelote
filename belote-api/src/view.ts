// ── Wire projections ─────────────────────────────────────────────────────────
// The ONLY module allowed to turn server state into something that goes over the
// socket. Nothing else may emit a Room or a Deal, directly or derived — that
// single rule is what keeps opponents' cards, room passwords and session tokens
// off the wire.

import {
  Room, RoomPhase, canStart, connectedHumans, isHost, occupiedSeats, presentAt, readySeats,
  resumeBlocker, seatOf, startBlocker,
} from './rooms';
import { getPlayer, isConnected } from './players';
import { gameCtx } from './engine';
import { moduleById } from './games';
import { GameStateView, MatchSummary, SettingValue, TeamLayout } from './games/types';

export interface SeatView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  isHost:    boolean;
  isYou:     boolean;
  /**
   * La chaise d'un humain, tenue par un bot le temps de son absence. `isBot` est
   * vrai — c'est bien un bot qui joue — mais la table attend quelqu'un, et c'est
   * ce que le salon doit pouvoir dire.
   */
  standIn:   boolean;
}

/**
 * A voice-channel member as the table sees them. No playerId and no socketId:
 * `voiceId` is the only handle, and it is only ever meaningful inside this room.
 */
export interface VoiceMemberView {
  voiceId:  string;
  seat:     number;
  name:     string;
  avatar:   string;
  micMuted: boolean;
  offline:  boolean;
  /** Changes when another tab takes the mic over — the peers' cue to rebuild. */
  since:    number;
}

/**
 * Quelqu'un du salon qui n'est pas à la table.
 *
 * Volontairement plus maigre qu'un siège : pas d'hôte, pas de bot, pas de
 * remplaçant, pas de tour. Il est là, il s'appelle comme ça, il a cette tête —
 * et il attend une chaise.
 */
export interface WatcherView {
  name:      string;
  avatar:    string;
  connected: boolean;
  isYou:     boolean;
}

export interface RoomView {
  code:        string;
  name:        string;
  isPrivate:   boolean;
  phase:       RoomPhase;
  paused:      boolean;

  /** Which game this table is playing, and how it is set up. */
  gameId:      string;
  gameLabel:   string;
  settings:    Record<string, SettingValue>;
  /**
   * Pre-rendered « partie en 500 pts ». The waiting room renders no game logic
   * of its own — that is the invariant which keeps a new game from needing a
   * branch in a shared screen.
   */
  settingsLine: string;
  /** Resolved for THIS table size, so the seat picker never works teams out itself. */
  teams:       TeamLayout;
  seatCount:   number;
  /** Table sizes this game accepts, so the salon can offer three, four or five. */
  seatChoices: readonly number[];
  /** The match in progress, for the paused panel. Null in a lobby. */
  summary:     MatchSummary | null;
  /**
   * TRANSITIONAL, and only for belote. A deploy is not atomic: somebody has the
   * previous bundle open, and it reads this field to write « partie en 500 pts »
   * and to light up the right button. Drop it once no browser can still be
   * holding a build from before the game picker.
   */
  targetScore: number;

  seats:       (SeatView | null)[];
  /** Ceux qui sont dans la pièce sans avoir de place à la table. */
  watchers:    WatcherView[];
  yourSeat:    number | null;
  youAreHost:  boolean;
  canStart:    boolean;
  /** Why not, when it cannot. Null when it can. */
  startBlocker: string | null;
  /**
   * Une partie en pause peut-elle repartir ? Elle ne le peut que TABLE COMPLÈTE :
   * une donne gelée contient la main de chacun, et la reprendre sans quelqu'un
   * revient à la lui faire jouer par un bot.
   */
  canResume:    boolean;
  /** Qui manque, en une ligne. Null quand la table est au complet. */
  resumeBlocker: string | null;
  /**
   * This player has stepped back from the final score to the waiting screen.
   * Per player on purpose: the room is still `finished` for everybody else, who
   * may well still be reading the result.
   */
  youAreAtLobby: boolean;
  /** Seats that have pressed for a rematch. Empty unless the match is over. */
  rematchVotes: number[];
  /**
   * Who is in the voice channel. It rides inside RoomView on purpose: emitRoom
   * already fans out only to players holding a seat in this very room, so that
   * existing filter is the privacy boundary — no second one to keep in step.
   */
  voice:       VoiceMemberView[];
  seq:         number;
}

export interface RoomSummary {
  id:          string;
  name:        string;
  isPrivate:   boolean;
  /** Null for private rooms: the code is the password, so it never gets listed. */
  code:        string | null;
  hostName:    string;
  players:     number;
  /** How many chairs this table has, which is no longer always four. */
  seats:       number;
  gameId:      string;
  gameLabel:   string;
  settingsLine: string;
  /** TRANSITIONAL — see RoomView.targetScore. */
  targetScore: number;
  phase:       RoomPhase;
  paused:      boolean;
}

// ── Game ─────────────────────────────────────────────────────────────────────
// The projection itself belongs to the game module: only it knows what a hand
// is, and only it can say which parts of its own state are private. This module
// keeps the rule that matters — one projection per player, built from that
// player's seat — and delegates what goes inside.

/**
 * What the table looks like from one chair, or null when no game is running.
 * The shape past `kind` is the module's; see games/belote/view.ts for belote's.
 */
export function gameViewFor(room: Room, playerId: string): GameStateView | null {
  if (!room.game) return null;
  return moduleById(room.gameId).viewFor(gameCtx(room), seatOf(room, playerId));
}

/**
 * Ceux qui sont dans la pièce sans y avoir de chaise.
 *
 * Le nom et le visage viennent de leur SESSION et non du salon : un spectateur
 * n'a pas d'occupant de siège où les ranger. Une session disparue est un
 * spectateur parti — on ne l'affiche pas.
 */
function watcherList(room: Room, playerId: string): WatcherView[] {
  const list: WatcherView[] = [];
  for (const id of room.watchers) {
    const session = getPlayer(id);
    if (!session) continue;
    list.push({
      name:      session.name,
      avatar:    session.avatar,
      connected: isConnected(id),
      isYou:     id === playerId,
    });
  }
  return list;
}

/** Voice members that still hold a seat, oldest first. */
function voiceRoster(room: Room): VoiceMemberView[] {
  const roster: VoiceMemberView[] = [];

  for (const [memberId, member] of room.voice) {
    const seat = seatOf(room, memberId);
    const occupant = seat === null ? null : room.seats[seat]!;
    // Un membre du vocal sans chaise est un SPECTATEUR — c'est légitime, il est
    // dans la pièce. Ce qui ne l'est pas, c'est une voix qui a quitté le salon :
    // le rôle ne doit jamais survivre à la table qu'il décrit.
    const session = occupant ? null : getPlayer(memberId);
    if (!occupant && (!session || !room.watchers.has(memberId))) continue;

    roster.push({
      voiceId:  member.voiceId,
      // -1 : dans la pièce, à aucune chaise. Les badges du tapis ne cherchent
      // donc personne à décorer, et le salon l'affiche parmi ceux qui attendent.
      seat:     seat ?? -1,
      name:     occupant ? occupant.name : session!.name,
      avatar:   occupant ? occupant.avatar : session!.avatar,
      micMuted: member.micMuted,
      offline:  member.offline,
      since:    member.since,
    });
  }

  return roster.sort((a, b) => a.since - b.since);
}

export function roomViewFor(room: Room, playerId: string): RoomView {
  const yourSeat = seatOf(room, playerId);
  const mod = moduleById(room.gameId);

  return {
    code:        room.code,
    name:        room.name,
    isPrivate:   room.isPrivate,
    phase:       room.phase,
    paused:      room.paused,

    gameId:      mod.id,
    gameLabel:   mod.label,
    settings:    { ...room.settings },
    settingsLine: mod.settingsLine(room.settings, room.seats.length),
    teams:       mod.seats.teams(room.seats.length),
    seatCount:   room.seats.length,
    seatChoices: mod.seats.allowed,
    summary:     room.game ? mod.summary(gameCtx(room)) : null,
    targetScore: Number(room.settings.target ?? 0),

    seats: room.seats.map((occupant, seat) =>
      occupant === null
        ? null
        : {
            seat,
            name:      occupant.name,
            avatar:    occupant.avatar,
            isBot:     occupant.isBot,
            // Un vrai bot est toujours là. Pour tout le reste — un humain, ou
            // le remplaçant qui tient sa chaise — « là » veut dire ASSIS ICI,
            // pas seulement connecté quelque part : celui qui a quitté une
            // partie en pause garde son nom sur sa chaise et son onglet sur
            // l'accueil, et le salon doit dire qu'on l'attend encore.
            connected: occupant.isBot && occupant.standIn !== true
              ? true
              : presentAt(room, occupant.playerId),
            isHost:    occupant.playerId === room.hostId,
            isYou:     occupant.playerId === playerId,
            standIn:   occupant.standIn === true,
          }
    ),
    watchers:   watcherList(room, playerId),
    yourSeat,
    youAreHost: isHost(room, playerId),
    canStart:   canStart(room),
    startBlocker: startBlocker(room),
    canResume:     room.paused && resumeBlocker(room) === null,
    resumeBlocker: resumeBlocker(room),
    // Vrai aussi PENDANT une partie : c'est l'état de celui qui a quitté la
    // donne sans quitter le salon, et qui regarde l'écran d'attente pendant que
    // les autres jouent.
    youAreAtLobby: (room.phase === 'finished' || room.phase === 'playing')
      && room.atLobby.has(playerId),
    rematchVotes:  room.phase === 'finished' ? readySeats(room) : [],
    voice:      voiceRoster(room),
    seq:        room.seq,
  };
}

export function roomSummary(room: Room): RoomSummary {
  const host = room.seats.find((s) => s !== null && s.playerId === room.hostId);
  const mod = moduleById(room.gameId);

  return {
    id:          room.id,
    name:        room.name,
    isPrivate:   room.isPrivate,
    code:        room.isPrivate ? null : room.code,
    hostName:    host?.name ?? '—',
    players:     occupiedSeats(room),
    seats:       room.seats.length,
    gameId:      mod.id,
    gameLabel:   mod.label,
    settingsLine: mod.settingsLine(room.settings, room.seats.length),
    targetScore: Number(room.settings.target ?? 0),
    phase:       room.phase,
    paused:      room.paused,
  };
}

/** Rooms worth showing on the home screen: still joinable, and not deserted. */
export function lobbyList(rooms: Room[]): RoomSummary[] {
  return rooms
    .filter((room) => room.phase === 'lobby' && connectedHumans(room) > 0)
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .map(roomSummary);
}
