// ── Wire types ───────────────────────────────────────────────────────────────
// Hand-mirrored from the server rather than shared through a package: the two
// projects stay independent, which is the house convention (see fabenclos'
// api.ts). Keep in sync with belote-api/src/view.ts.

export type RoomPhase = 'lobby' | 'playing' | 'finished';

/**
 * What a table looks like from one chair. `kind` is the game's id and is all
 * this module knows: everything past it belongs to that game and is typed beside
 * its board — see games/belote/view.ts. A screen that is not a board must never
 * reach past `kind`, which is what keeps a new game from needing a branch in a
 * shared screen.
 */
export interface GameStateView {
  kind: string;
}

/**
 * Ce qu'un composant partagé a besoin de savoir d'un joueur assis. Chaque jeu
 * décrit ses sièges plus richement — la belote compte les cartes qui viennent
 * d'arriver, la coinche les plis gagnés — mais un badge autour d'un tapis n'a
 * besoin que de ça, et le typer ici évite qu'un composant commun aille chercher
 * la forme d'un jeu en particulier.
 */
export interface SeatedPlayer {
  name:      string;
  avatar:    string;
  connected: boolean;
}

export type SettingValue = number | string | boolean;

/**
 * How a table pairs up, resolved by the server for THIS number of seats. The
 * seat picker renders it rather than working teams out from the game — which is
 * what stops a new game needing a branch in a shared screen.
 */
export type TeamLayout =
  | { kind: 'none' }
  | { kind: 'fixed'; teams: number[][]; labels: string[] }
  | { kind: 'dynamic'; label: string };

/** One setting, described well enough to render without knowing the game. */
export type SettingSpec =
  | {
      id: string;
      kind: 'choice';
      label: string;
      hint?: string;
      options: { value: SettingValue; label: string; hint?: string }[];
    }
  | { id: string; kind: 'toggle'; label: string; hint?: string };

/** What this server can play. Arrives in the hello ack. */
export interface GameCatalogueEntry {
  id:       string;
  label:    string;
  blurb:    string;
  icon:     string;
  seats:    { allowed: number[]; preferred: number };
  settings: SettingSpec[];
  defaults: Record<string, SettingValue>;
}

export interface MatchSummary {
  /** Per team for a team game, per seat otherwise. */
  scores: number[];
  round:  number;
  line:   string;
}

export interface SeatView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  isHost:    boolean;
  isYou:     boolean;
  /** La chaise d'un humain, tenue par un bot le temps de son absence. */
  standIn:   boolean;
}

/**
 * A voice-channel member. `voiceId` is the only handle that travels — no
 * playerId, no socketId — and it only means anything inside this room.
 */
export interface VoiceMemberView {
  voiceId:  string;
  /** -1 : dans la pièce, à aucune chaise. */
  seat:     number;
  name:     string;
  avatar:   string;
  micMuted: boolean;
  offline:  boolean;
  /** Changes when another tab takes the mic over: our cue to rebuild the peer. */
  since:    number;
}

/**
 * Quelqu'un du salon qui n'est pas à la table : venu pour parler, pour regarder,
 * ou parce qu'il est arrivé cinquième à une table de quatre.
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

  gameId:      string;
  gameLabel:   string;
  settings:    Record<string, SettingValue>;
  /** « partie en 500 pts », rendered by the server so this app renders no rules. */
  settingsLine: string;
  teams:       TeamLayout;
  seatCount:   number;
  seatChoices: number[];
  /** The match in progress, for the paused panel. Null in a lobby. */
  summary:     MatchSummary | null;
  /** TRANSITIONAL — belote only, kept while old bundles are still in browsers. */
  targetScore: number;

  seats:       (SeatView | null)[];
  /**
   * Ceux qui sont dans la pièce sans avoir de place à la table.
   *
   * Optionnel à dessein : pendant la fenêtre d'un déploiement, ce client peut
   * parler à une API qui ne connaît pas encore ce champ, et un salon qui plante
   * pour une liste absente serait un salon perdu pour tout le monde.
   */
  watchers?:   WatcherView[];
  yourSeat:    number | null;
  youAreHost:  boolean;
  canStart:    boolean;
  /** Why not, when it cannot. Null when it can. */
  startBlocker: string | null;
  /** Une partie en pause ne repart que table complète. */
  canResume:    boolean;
  /** Qui manque, en une ligne. Null quand la table est au complet. */
  resumeBlocker: string | null;
  /**
   * This player has stepped back from the final score to the waiting screen —
   * ou d'une partie EN COURS, qu'il a quittée sans quitter le salon. Par joueur :
   * les autres sont restés où ils étaient.
   */
  youAreAtLobby: boolean;
  /** Seats that have pressed for a rematch. Empty unless the match is over. */
  rematchVotes: number[];
  /** Who is in the voice channel. Only players holding a seat ever receive this. */
  voice:       VoiceMemberView[];
  seq:         number;
}

export interface RoomSummary {
  id:          string;
  name:        string;
  isPrivate:   boolean;
  /** Null for private rooms — the code is the password and never gets listed. */
  code:        string | null;
  hostName:    string;
  players:     number;
  /** How many chairs this table has, which is no longer always four. */
  seats:       number;
  gameId:      string;
  gameLabel:   string;
  settingsLine: string;
  targetScore: number;
  phase:       RoomPhase;
  paused:      boolean;
}

// ── Game ─────────────────────────────────────────────────────────────────────

export type Suit = 'S' | 'H' | 'D' | 'C';
export type Rank = '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';

export interface Card {
  id:   string;
  suit: Suit;
  rank: Rank;
}

export type DealPhase =
  | 'dealing' | 'bidding1' | 'bidding2' | 'dealingRest' | 'playing' | 'trickEnd' | 'scored';

export interface TrickCard { seat: number; card: Card }
export interface Trick {
  lead:    number;
  cards:   TrickCard[];
  winner?: number;
  points?: number;
}

export interface Bid {
  seat:   number;
  action: 'take' | 'pass';
  suit?:  Suit;
}

export interface DealScore {
  takerTeam:       number;
  cardPoints:      [number, number];
  lastTrickTeam:   number;
  belote:          [number, number];
  tricksWon:       [number, number];
  takerTotal:      number;
  defTotal:        number;
  capotBy:         number | null;
  outcome:         'made' | 'down' | 'capot' | 'litige';
  awarded:         [number, number];
  litigePotBefore: number;
  litigePotAfter:  number;
  potWonBy:        number | null;
}


/** A game waiting on disk to be picked up again. */
export interface PausedSummary {
  /** Null when the game was only matched on a nickname: the code must be typed. */
  code:       string | null;
  name:       string;
  gameId:     string;
  gameLabel:  string;
  /** « partie en 500 pts ». */
  line:       string;
  scores:     number[];
  round:      number;
  pausedAt:   number;
  expiresAt:  number;
  players:    { seat: number; name: string; avatar: string; isBot: boolean }[];
  via:        'code' | 'seat' | 'name';
}

/** Shown when the table does not recognise who has just walked back in. */
export interface ClaimOffer {
  code:  string;
  name:  string;
  seats: { seat: number; name: string; avatar: string }[];
}

export type GameEvent =
  | { t: 'cut';      by: number; at: number }
  | { t: 'dealt';    packets: number[] }
  | { t: 'dealtRest'; taker: number }
  | { t: 'turned';   card: Card }
  | { t: 'bid';      seat: number; action: 'take' | 'pass'; suit?: Suit }
  | { t: 'taken';    seat: number; trump: Suit; gotTurned: boolean }
  | { t: 'redeal' }
  | { t: 'played';   seat: number; card: Card }
  | { t: 'belote';   seat: number; step: 1 | 2 }
  | { t: 'trickEnd'; winner: number; points: number; cards: TrickCard[] }
  | { t: 'dealEnd';  score: DealScore }
  | { t: 'matchEnd'; winnerTeam: number; totals: [number, number] }
  | { t: 'paused';   by: string }
  | { t: 'resumed';  by: string }
  | { t: 'react';    seat: number; kind: Reaction };

/**
 * The four faces a player may throw across the table. Mirrors REACTIONS in the
 * server's config.ts — the two lists are kept in step by hand, like the event
 * union above them.
 */
export const REACTIONS = ['laugh', 'cry', 'angry', 'tada'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** Codepoint of the Noto animation each one is drawn with, and its label. */
export const REACTION_ART: Record<Reaction, { file: string; label: string }> = {
  laugh: { file: '1f602', label: 'Rire' },
  cry:   { file: '1f62d', label: 'Pleurer' },
  angry: { file: '1f621', label: 'Râler' },
  tada:  { file: '1f389', label: 'Bravo' },
};

export interface GameMessage {
  view:   GameStateView;
  events: GameEvent[];
  seq:    number;
  full:   boolean;
}

export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_LABEL:  Record<Suit, string> = { S: 'Pique', H: 'Cœur', D: 'Carreau', C: 'Trèfle' };
export const RANK_LABEL:  Record<Rank, string> = {
  '7': '7', '8': '8', '9': '9', T: '10', J: 'V', Q: 'D', K: 'R', A: 'A',
};

/** Spoken form, article included — "la Dame", "l’As", and no "le As". */
export const RANK_SPOKEN: Record<Rank, string> = {
  '7': 'le 7', '8': 'le 8', '9': 'le 9', T: 'le 10',
  J: 'le Valet', Q: 'la Dame', K: 'le Roi', A: 'l’As',
};

export interface Identity {
  playerId: string;
  token:    string;
  name:     string;
  avatar:   string;
}

export interface Toast {
  id:      number;
  level:   'info' | 'warn' | 'error';
  message: string;
}

/** Every client → server event answers with this shape. */
export type Ack<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

/**
 * Belote and coinche teams. Kept for the board, which is a four-handed table and
 * says so; the WAITING ROOM must not use these — it reads `room.teams`, which the
 * server resolves for whatever game and table size is in play.
 */
export const TEAM_A_SEATS = [0, 2] as const;
export const TEAM_B_SEATS = [1, 3] as const;
