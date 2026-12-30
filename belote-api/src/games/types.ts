// ── The game contract ────────────────────────────────────────────────────────
// A room used to BE a belote table. It now holds a game module and that module's
// opaque state, so adding coinche cannot regress belote: the two share the room,
// the seats, the voice channel and the clock, and nothing else.
//
// Two rules give that separation teeth.
//
// A module never sees the Room. It gets a GameCtx: state, settings, seats,
// clock. No playerId, no socket, no timer handle. view.ts's rule — "the only
// module allowed to turn server state into something that goes over the socket"
// — comes out stronger, because a module physically cannot leak a session token
// it was never handed.
//
// A module never reads the clock. It asks for a phase timer by returning a
// token, and gets that token back in advance(). Closures over a deal are how the
// old engine remembered what to do next; a token is serialisable, testable on
// its own, and leaves the engine with exactly one shape of timer loop.

import type { Reaction } from '../config';

/** Anything that survives JSON. What a module may hand to the persistence layer. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type SettingValue = number | string | boolean;
export type Settings = Readonly<Record<string, SettingValue>>;

/**
 * An event on the feed clients animate from. Modules define their own vocabulary
 * — belote says `trickEnd`, poker will say `showdown` — so this is deliberately
 * structural: a discriminant, and whatever else that event carries.
 */
export interface GameEvent {
  t: string;
  [key: string]: unknown;
}

/**
 * The countdowns. Owned by the engine, not by any game: they used to live inside
 * Deal, which meant every module would have had to reimplement the same four
 * fields and every one of them could have got it subtly wrong.
 */
export interface Clock {
  turnDeadline:  number | null;
  /** Full length of the current turn, so the client can draw a real countdown. */
  turnTotal:     number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
}

export function emptyClock(): Clock {
  return { turnDeadline: null, turnTotal: null, phaseDeadline: null, phaseTotal: null };
}

/** What a module is told about the person in a chair. Never who they are. */
export interface SeatFacts {
  name:      string;
  avatar:    string;
  isBot:     boolean;
  /** A bot holding a live player's chair while they are away. */
  standIn:   boolean;
  connected: boolean;
}

export interface GameCtx<S> {
  state:    S;
  settings: Settings;
  seats:    readonly (SeatFacts | null)[];
  clock:    Readonly<Clock>;
  /** Seats that have asked to move on. Everyone present must agree. */
  ready:    readonly number[];
  /** Seat currently reviewing the last trick, shown to everyone else. */
  peeking:  number | null;
  /** The one reading of the clock a module gets, so it cannot drift from it. */
  now:      number;
}

/**
 * A phase timer the module asks the engine to arm. `token` is opaque here and
 * comes straight back to advance(): it is how a module keeps its own state
 * machine out of the engine.
 */
export interface PhaseTimer {
  delay: number;
  token: string;
  /**
   * Arm the countdown BEFORE the broadcast, so this batch of state carries it.
   * Belote's deal recap wants that: the « Donne suivante » button shows the
   * count, which makes it obvious that waiting will press it for you. The
   * dealing animation and the trick pause do not — they are too short to draw,
   * and shipping a deadline nobody renders is only a promise to keep in step.
   */
  announce?: boolean;
}

/**
 * Des événements adressés à UN siège, et à lui seul.
 *
 * Le tamalou en a besoin pour exister : un joueur y regarde une carte, la sienne
 * ou celle d'un voisin, et personne d'autre ne doit la voir. La mettre dans la
 * vue serait pire que la diffuser — elle y resterait, et se souvenir cesserait
 * d'être le jeu.
 *
 * Envoyé une fois, jamais rejoué, jamais stocké. Un joueur qui recharge son
 * onglet a oublié, comme à une vraie table.
 */
export interface SeatEvents {
  seat:   number;
  events: GameEvent[];
}

export interface Step {
  events: GameEvent[];
  /** Ce que seuls certains sièges doivent voir. */
  reveals?: SeatEvents[];
  /** null clears the phase timer; undefined leaves whatever is armed alone. */
  phase?: PhaseTimer | null;
  /** The module has ended the match. The engine flips the room to `finished`. */
  finished?: boolean;
  /**
   * A new hand starts here. Two things follow, and they are one idea rather
   * than two: consent is per-transition and is never carried across one, and
   * the countdowns start blank.
   *
   * The clock matters because it now lives on the room rather than inside the
   * hand. It used to be reset for free — a fresh deal object came with null
   * deadlines — and without this a new deal would open still showing the last
   * player's countdown from the deal before.
   */
  newHand?: boolean;
}

export type Outcome = ({ ok: true } & Step) | { ok: false; error: string };

export interface TurnInfo {
  seat: number;
  /** Budget for a live, connected human. Bots and absentees get the engine's. */
  budget: number;
  /** Bumped on every change of hand. The guard against double taps and retries. */
  turnId: number;
}

/**
 * How the table pairs up.
 *
 *   none     président, tamalou, poker — every player for themselves
 *   fixed    belote, coinche — seats 0,2 against 1,3
 *   dynamic  tarot — partners emerge from the bidding, so the waiting room can
 *            only name the table, not split it
 */
export type TeamLayout =
  | { kind: 'none' }
  | { kind: 'fixed'; teams: number[][]; labels: string[] }
  | { kind: 'dynamic'; label: string };

export interface SeatLayout {
  /** Exact counts the game accepts. Belote [4]; tarot [3,4,5]. */
  allowed:   readonly number[];
  /** Filled when a room is created, or when the game is swapped. */
  preferred: number;
  teams(count: number): TeamLayout;
}

/**
 * One setting, described well enough for the waiting room to render it without
 * knowing which game it belongs to. Two shapes cover every setting the six games
 * need, and both render through the `.choices` buttons the app already has.
 */
export type SettingSpec =
  | {
      id: string;
      kind: 'choice';
      label: string;
      hint?: string;
      options: { value: SettingValue; label: string; hint?: string }[];
      /** A setting that only applies at some table sizes. */
      when?: (seatCount: number) => boolean;
    }
  | { id: string; kind: 'toggle'; label: string; hint?: string };

/** Everything a client needs to render a salon for a game it has never heard of. */
export interface GameCatalogueEntry {
  id:    string;
  label: string;
  blurb: string;
  icon:  string;
  seats: { allowed: readonly number[]; preferred: number };
  /** `when` is a function and cannot travel; the client re-reads it per seat count. */
  settings: SerialisableSettingSpec[];
  defaults: Record<string, SettingValue>;
}

export type SerialisableSettingSpec =
  | {
      id: string;
      kind: 'choice';
      label: string;
      hint?: string;
      options: { value: SettingValue; label: string; hint?: string }[];
    }
  | { id: string; kind: 'toggle'; label: string; hint?: string };

/**
 * What a module projects for one seat. The discriminant is the module's id, and
 * it is all this layer knows: everything else on the object belongs to that game
 * and travels to the board that understands it. Deliberately NOT an index
 * signature — a module's own view interface has to stay assignable to this, and
 * an index signature would force every one of them to declare one too.
 */
export interface GameStateView {
  kind: string;
}

export interface MatchSummary {
  /** One entry per team for a team game, per seat otherwise. */
  scores: number[];
  /** Hands played so far — the "donne n° 4" of the paused panel. */
  round:  number;
  /** One line a human can read, rendered by the module so the salon stays dumb. */
  line:   string;
}

export type Validation =
  | { ok: true; settings: Settings }
  | { ok: false; error: string };

export type Startable = { ok: true } | { ok: false; error: string };

export interface GameModule<S = unknown> {
  readonly id:    string;
  readonly label: string;
  readonly blurb: string;
  /** One emoji, for the game picker. */
  readonly icon:  string;
  readonly seats: SeatLayout;
  readonly settings: readonly SettingSpec[];
  /**
   * Le temps qu'un ORDINATEUR prend entre deux gestes, quand ce jeu demande
   * qu'on le regarde plus longtemps que les autres.
   *
   * Ce délai n'est pas une réflexion — un bot n'en a pas besoin — c'est le temps
   * laissé aux HUMAINS pour suivre. Il dépend donc de ce qu'il y a à suivre, et
   * cela varie d'un jeu à l'autre : poser une carte sur un pli se lit d'un coup
   * d'œil, tandis qu'un tour de tamalou est une carte tirée, un emplacement
   * choisi parmi quatre dos identiques, et une carte qui part à la défausse.
   * Omis, le rythme commun s'applique (T_BOT_MIN / T_BOT_MAX).
   */
  readonly botPace?: { min: number; max: number };
  /** Bumped when THIS module's serialised shape changes. Stored in the snapshot. */
  readonly stateVersion: number;

  defaultSettings(seatCount: number): Settings;
  /** Normalises AND rejects. Nothing off the wire is trusted; there is no zod here. */
  validateSettings(input: unknown, seatCount: number): Validation;
  /** Conditions beyond a full table. Belote has none; poker will want two players. */
  canStart(seatCount: number, settings: Settings): Startable;

  createMatch(seatCount: number, settings: Settings): { state: S } & Step;

  /** Null when nobody is on the clock — a recap, a dealing animation. */
  turnOf(ctx: GameCtx<S>): TurnInfo | null;

  applyAction(ctx: GameCtx<S>, seat: number, action: unknown): Outcome;

  /** A phase timer fired, carrying the token the module asked for. */
  advance(ctx: GameCtx<S>, token: string): Step;

  /**
   * La minuterie que l'état attend en ce moment, ou null.
   *
   * Une pause éteint tout, minuteries de phase comprises, et la reprise ne sait
   * réarmer que le TOUR : une table interrompue pendant que le croupier jouait ne
   * repartait jamais. Un jeu qui la déduit de son état la retrouve ici. Omis, le
   * comportement d'avant.
   */
  pendingPhase?(ctx: GameCtx<S>): PhaseTimer | null;

  /**
   * Plays for a seat that cannot play for itself. `kind: 'absent'` must be
   * PASSIVE: taking a contract on an absent player's behalf would be
   * presumptuous, and they may well be back next deal.
   */
  autoAction(ctx: GameCtx<S>, seat: number, kind: 'bot' | 'absent'): unknown | null;

  /** Does the table have to agree before this phase is dismissed? */
  awaitsConsent(ctx: GameCtx<S>): boolean;
  /** Everyone present has pressed. Belote deals the next hand. */
  onConsensus(ctx: GameCtx<S>): Step | null;

  /** THE privacy boundary. `seat === null` is a spectator: no private data at all. */
  viewFor(ctx: GameCtx<S>, seat: number | null): GameStateView;

  summary(ctx: GameCtx<S>): MatchSummary;
  /** A one-line settings recap for the room head and the lobby row. */
  settingsLine(settings: Settings, seatCount: number): string;

  isFinished(ctx: GameCtx<S>): boolean;

  serialise(state: S): Json;
  deserialise(data: Json, settings: Settings, seatCount: number): S | null;

  /**
   * Faces the bots throw of their own accord. Only the CUES live here — the
   * dice, the cooldown and the per-table ceiling stay in the engine, because
   * they are the parts that need a room.
   */
  banter?(ctx: GameCtx<S>, events: GameEvent[]): { seat: number; kind: Reaction; chance: number }[];
}
