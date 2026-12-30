// ── Une table de poker, vue d'une chaise ─────────────────────────────────────
// Reflet à la main de belote-api/src/games/poker/view.ts.
//
// Presque tout est public ici — les tapis, les mises, le pot, le tableau — et
// c'est le jeu : ce qui ne l'est pas tient en deux cartes.

import type { Card } from '../../types';

export type PokerPhase =
  | 'dealing' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'scored';

export interface Options {
  canFold:  boolean;
  canCheck: boolean;
  toCall:   number;
  canCall:  boolean;
  canRaise: boolean;
  minRaiseTo: number;
  allInTo:  number;
}

export interface ShowdownEntry {
  seat:  number;
  cards: Card[];
  label: string;
}

export interface DealScore {
  delta:    number[];
  pots:     { amount: number; winners: number[] }[];
  showdown: ShowdownEntry[];
  board:    Card[];
}

export interface HandRecord {
  hand:   number;
  delta:  number[];
  busted: number[];
}

export interface PokerPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  isYou:     boolean;
  standIn:   boolean;
  stack:  number;
  /** Ce qu'il a mis dans le TOUR en cours, posé devant lui. */
  bet:    number;
  /** Ce qu'il a engagé dans la MAIN entière, tours précédents compris. */
  paid:   number;
  folded: boolean;
  allIn:  boolean;
  out:    boolean;
  cards:  number;
  isButton: boolean;
  /** La blinde qu'il a posée cette main, s'il en a posé une. */
  blind:  'small' | 'big' | null;
}

export interface PokerView {
  kind:   'poker';
  phase:  PokerPhase;
  seatCount: number;

  board: Card[];
  pot:   number;
  toCall: number;
  smallBlind: number;
  bigBlind:   number;
  level:  number;
  hand:   number;
  untilRaise: number;

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  readySeats: number[];
  players:    (PokerPlayerView | null)[];

  score:    DealScore | null;
  history:  HandRecord[];
  finished: boolean;
  winner:   number | null;

  you: {
    seat: number;
    hole: Card[];
    options: Options | null;
  } | null;
}

/** Le nom d'un tour, pour l'écran. */
export const STREET_LABEL: Record<PokerPhase, string> = {
  dealing:  'Distribution',
  preflop:  'Préflop',
  flop:     'Flop',
  turn:     'Turn',
  river:    'River',
  showdown: 'Abattage',
  scored:   'Main terminée',
};

/** Des jetons, écrits court : 1 250 devient « 1,2k ». */
/**
 * Un nombre de jetons, écrit court.
 *
 * Exact jusqu'à cinq chiffres, et seulement au-delà abrégé. Arrondir plus tôt
 * était plus joli — 980 s'écrivait « 1k » — mais dans un tournoi à 20 de grosse
 * blinde, ces 20 jetons perdus dans l'arrondi valent une main de plus.
 */
export function chips(n: number): string {
  if (n >= 100000) return `${Math.round(n / 1000)}k`;
  if (n >= 10000)  return `${(n / 1000).toFixed(1).replace('.0', '')}k`;
  return String(n);
}
