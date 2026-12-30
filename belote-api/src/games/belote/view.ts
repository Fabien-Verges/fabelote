// ── What a belote table looks like from one chair ────────────────────────────
// Moved out of view.ts unchanged, field for field. The only differences are
// structural: the clock is read from the room rather than from the deal, the
// seats come from the context rather than from a Room, and the projection now
// carries `kind` so a client can tell which board to open.
//
// The rule it inherits is the important one: a hand is only ever written into
// `you`, and `you` is only ever filled for the seat asking.

import { Card, Suit, sortForDisplay, team } from '../../game/cards';
import { Trick } from '../../game/rules';
import { Bid, DealPhase, legalFor } from '../../game/deal';
import { DealScore } from '../../game/scoring';
import { DealRecord } from '../../game/match';
import type { GameCtx } from '../types';
import type { BeloteState } from './module';

export interface BelotePlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  /** A count, never the cards. This is the whole point of this module. */
  cardCount: number;
  /** How many of those cards the dealer has just handed over, second round. */
  justDealt: number;
  tricksWon: number;
  isYou:     boolean;
  /** A bot standing in for this seat's real player. */
  standIn:   boolean;
}

export interface BeloteView {
  kind:   'belote';
  phase:  DealPhase;
  dealer: number;
  taker:  number | null;
  trump:  Suit | null;
  /** Hidden once the taker has picked it up. */
  turned: Card | null;
  bids:     Bid[];
  bidRound: 1 | 2;

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  /** Absolute epoch ms, so the client can correct for a wrong device clock. */
  serverNow:    number;

  trick:     Trick;
  lastTrick: Trick | null;
  trickNumber: number;
  peekingSeat: number | null;
  readySeats:  number[];

  players:   (BelotePlayerView | null)[];
  scores:    [number, number];
  target:    number;
  litigePot: number;
  dealNumber: number;

  score:      DealScore | null;
  history:    DealRecord[];
  finished:   boolean;
  winnerTeam: number | null;

  you: {
    seat:  number;
    team:  number;
    hand:  Card[];
    /** Ids the server will accept right now. The client holds no rules at all. */
    legal: string[];
    justDealt: string[];
  } | null;
}

export function beloteViewFor(ctx: GameCtx<BeloteState>, seat: number | null): BeloteView {
  const deal  = ctx.state.deal!;
  const match = ctx.state.match;

  const tricksWon = [0, 0, 0, 0];
  for (const trick of deal.tricks) {
    if (trick.winner !== undefined) tricksWon[trick.winner]++;
  }

  return {
    kind:   'belote',
    phase:  deal.phase,
    dealer: deal.dealer,
    taker:  deal.taker,
    trump:  deal.trump,
    turned: deal.turnedTaken ? null : deal.turned,
    bids:     deal.bids,
    bidRound: deal.bidRound,

    turn:         deal.turn,
    turnId:       deal.turnId,
    turnDeadline: ctx.clock.turnDeadline,
    turnTotal:    ctx.clock.turnTotal,
    phaseDeadline: ctx.clock.phaseDeadline,
    phaseTotal:    ctx.clock.phaseTotal,
    serverNow:    ctx.now,

    trick:       deal.trick,
    lastTrick:   deal.tricks.length > 0 ? deal.tricks[deal.tricks.length - 1] : null,
    trickNumber: deal.tricks.length,
    peekingSeat: ctx.peeking,
    readySeats:  [...ctx.ready],

    players: ctx.seats.map((occupant, i) =>
      occupant === null
        ? null
        : {
            seat:      i,
            name:      occupant.name,
            avatar:    occupant.avatar,
            isBot:     occupant.isBot,
            connected: occupant.connected,
            cardCount: deal.hands[i].length,
            justDealt: deal.dealtNow[i].length,
            tricksWon: tricksWon[i],
            isYou:     i === seat,
            standIn:   occupant.standIn,
          }
    ),

    scores:     match.scores,
    target:     match.target,
    litigePot:  match.litigePot,
    dealNumber: match.dealNumber,

    score:      deal.score,
    history:    match.history,
    finished:   match.finished,
    winnerTeam: match.winnerTeam,

    you: seat === null ? null : {
      seat,
      team: team(seat as Parameters<typeof team>[0]),
      hand: sortForDisplay(deal.hands[seat], deal.trump),
      legal: legalFor(deal, seat as Parameters<typeof legalFor>[1]).map((c) => c.id),
      justDealt: deal.dealtNow[seat].map((c) => c.id),
    },
  };
}
