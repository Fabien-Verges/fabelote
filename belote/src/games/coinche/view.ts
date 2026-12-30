// ── Une table de coinche, vue d'une chaise ───────────────────────────────────
// Reflet à la main de belote-api/src/games/coinche/view.ts, comme le reste des
// types du fil : les deux projets restent indépendants, et la dérive se voit au
// board qui ne compile plus plutôt qu'à une version de paquet.

import type { Card, Trick } from '../../types';

export type Atout = 'S' | 'H' | 'D' | 'C' | 'NT' | 'AT';

export type CoinchePhase = 'dealing' | 'bidding' | 'playing' | 'trickEnd' | 'scored';

export type BidAction = 'pass' | 'bid' | 'coinche' | 'surcoinche';

export interface Bid {
  seat:   number;
  action: BidAction;
  value?: number;
  atout?: Atout;
}

export type Multiplier = 1 | 2 | 4;

export interface DealScore {
  takerTeam:     0 | 1;
  atout:         Atout;
  contract:      number;
  multiplier:    Multiplier;
  cardPoints:    [number, number];
  lastTrickTeam: 0 | 1;
  belote:        [number, number];
  tricksWon:     [number, number];
  takerTotal:    number;
  defTotal:      number;
  capot:         boolean;
  outcome:       'made' | 'down';
  awarded:       [number, number];
}

export interface DealRecord extends DealScore {
  deal:      number;
  takerSeat: number;
}

export interface CoinchePlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  cardCount: number;
  tricksWon: number;
  isYou:     boolean;
  standIn:   boolean;
}

export interface CoincheView {
  kind:   'coinche';
  phase:  CoinchePhase;
  dealer: number;
  taker:  number | null;
  atout:  Atout | null;
  contract:   number | null;
  multiplier: Multiplier;
  awaitingSurcoinche: boolean;
  bids:   Bid[];

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  trick:     Trick;
  lastTrick: Trick | null;
  trickNumber: number;
  peekingSeat: number | null;
  readySeats:  number[];

  players:   (CoinchePlayerView | null)[];
  scores:    [number, number];
  target:    number;
  dealNumber: number;

  score:      DealScore | null;
  history:    DealRecord[];
  finished:   boolean;
  winnerTeam: number | null;

  you: {
    seat:  number;
    team:  number;
    hand:  Card[];
    legal: string[];
    /** Les paliers annonçables, déjà filtrés par le serveur. */
    bidValues: number[];
    atouts:    Atout[];
    canCoinche:    boolean;
    canSurcoinche: boolean;
  } | null;
}

/** Le capot, qui n'est pas un palier comme les autres. */
export const CAPOT_VALUE = 250;

export const ATOUT_SYMBOL: Record<Atout, string> = {
  S: '♠', H: '♥', D: '♦', C: '♣', NT: 'SA', AT: 'TA',
};

export const ATOUT_LABEL: Record<Atout, string> = {
  S: 'Pique', H: 'Cœur', D: 'Carreau', C: 'Trèfle',
  NT: 'Sans-atout', AT: 'Tout-atout',
};

/** « 110 à cœur », « capot à pique », pour les bulles et le panneau latéral. */
export function contractLabel(contract: number, atout: Atout): string {
  const what = contract === CAPOT_VALUE ? 'capot' : String(contract);
  return `${what} à ${ATOUT_LABEL[atout].toLowerCase()}`;
}
