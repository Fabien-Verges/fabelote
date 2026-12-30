// ── A belote table, from one chair ───────────────────────────────────────────
// Hand-mirrored from belote-api/src/games/belote/view.ts, the same way the rest
// of the wire types are: the two projects stay independent, and the drift is
// caught by the board failing to compile rather than by a package version.
//
// Lifted out of src/types.ts unchanged. It lives here now because it is belote's
// shape, not the app's — the app only knows GameStateView, which is `kind` and
// nothing else.

import type { Bid, Card, DealPhase, DealScore, Suit, Trick } from '../../types';

export interface GamePlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  cardCount: number;
  /** How many of those the dealer has just handed over, second round. */
  justDealt: number;
  tricksWon: number;
  isYou:     boolean;
  standIn:   boolean;
}

export interface DealRecord extends DealScore {
  deal:      number;
  takerSeat: number;
  trump:     Suit;
}

export interface BeloteView {
  kind: 'belote';
  phase:  DealPhase;
  dealer: number;
  taker:  number | null;
  trump:  Suit | null;
  turned: Card | null;
  bids:     Bid[];
  bidRound: 1 | 2;

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  trick:       Trick;
  lastTrick:   Trick | null;
  trickNumber: number;
  peekingSeat: number | null;
  readySeats:  number[];

  players:    (GamePlayerView | null)[];
  scores:     [number, number];
  target:     number;
  litigePot:  number;
  dealNumber: number;

  score:      DealScore | null;
  history:    DealRecord[];
  finished:   boolean;
  winnerTeam: number | null;

  you: {
    seat: number; team: number; hand: Card[]; legal: string[];
    /** Ids of the cards just received, so they can be shown flying in. */
    justDealt: string[];
  } | null;
}
