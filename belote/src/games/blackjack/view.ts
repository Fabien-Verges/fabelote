// ── Une table de blackjack, vue d'une chaise ─────────────────────────────────
// Reflet à la main de belote-api/src/games/blackjack/view.ts.
//
// Tout est posé face visible : la seule chose que le serveur tait est la carte
// cachée du croupier, qui voyage comme `null` jusqu'à ce qu'il la retourne.

import type { Card } from '../../types';

export type BlackjackPhase =
  | 'betting' | 'dealing' | 'insurance' | 'playing' | 'dealer' | 'scored';

/** `n` : son rang de sortie. Le sabot a six paquets, `id` ne suffit pas. */
export type Dealt = Card & { n: number };

export type HandStatus = 'playing' | 'stood' | 'busted' | 'blackjack' | 'surrendered';
export type HandOutcome = 'win' | 'lose' | 'push' | 'blackjack' | 'surrender';

export interface HandView {
  cards:   Dealt[];
  bet:     number;
  points:  number;
  soft:    boolean;
  status:  HandStatus;
  doubled: boolean;
  outcome: HandOutcome | null;
  payout:  number;
}

export interface BlackjackPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  isYou:     boolean;
  standIn:   boolean;
  bank:  number;
  /** null : n'a pas encore misé. 0 : passe cette main. */
  bet:   number | null;
  hands: HandView[];
  activeHand: number;
  insurance: number | null;
  pending: boolean;
  out:   boolean;
  delta: number | null;
}

export interface Options {
  hit:       boolean;
  stand:     boolean;
  double:    boolean;
  split:     boolean;
  surrender: boolean;
  cost:      number;
}

export interface BlackjackView {
  kind:   'blackjack';
  phase:  BlackjackPhase;
  seatCount: number;
  round:  number;
  /** Zéro : sans limite. */
  rounds: number;
  minBet: number;
  startingBank: number;

  dealer: {
    cards:   (Dealt | null)[];
    points:  number;
    soft:    boolean;
    natural: boolean;
    revealed: boolean;
  };

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  readySeats: number[];
  players:    (BlackjackPlayerView | null)[];
  history:    { round: number; delta: number[] }[];
  finished:   boolean;

  you: {
    seat: number;
    betting: { min: number; max: number; suggested: number } | null;
    insurance: number | null;
    options: Options | null;
  } | null;
}

/** Ce qu'on lit sous une main : « 17 », « 7/17 » tant que l'as hésite, « BJ ». */
export function pointsLabel(hand: HandView): string {
  if (hand.status === 'blackjack') return 'BJ';
  if (hand.soft && hand.status === 'playing') return `${hand.points - 10}/${hand.points}`;
  return String(hand.points);
}

/** Un solde, avec un vrai signe moins. */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
}
