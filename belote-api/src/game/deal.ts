// ── One deal ─────────────────────────────────────────────────────────────────
// State machine for a single hand: dealing, bidding, playing, scoring. Mutates
// the Deal in place and returns the events the clients need in order to animate.
// Timers live in the socket layer; nothing here reads the clock.

import type { Reaction } from '../config';
import { Card, CardId, Seat, Suit, nextSeat } from './cards';
import { Trick, beloteHolder, currentWinner, isBeloteCard, legalMoves, trickPoints } from './rules';
import { DealScore, scoreDeal } from './scoring';

export type DealPhase =
  | 'dealing'      // 3 + 2 to each player, then the turn-up
  | 'bidding1'     // take the turned suit, or pass
  | 'bidding2'     // name another suit, or pass
  | 'dealingRest'  // taker takes the turn-up + 2, the others get 3
  | 'playing'
  | 'trickEnd'     // the pause while the trick is gathered
  | 'scored';      // deal over, recap on screen

export type BidAction = 'take' | 'pass';

export interface Bid {
  seat:   Seat;
  action: BidAction;
  suit?:  Suit;
}

export type GameEvent =
  | { t: 'cut';      by: Seat; at: number }
  | { t: 'dealt';    packets: number[] }
  | { t: 'dealtRest'; taker: Seat }
  | { t: 'turned';   card: Card }
  | { t: 'bid';      seat: Seat; action: BidAction; suit?: Suit }
  | { t: 'taken';    seat: Seat; trump: Suit; gotTurned: boolean }
  | { t: 'redeal' }
  | { t: 'played';   seat: Seat; card: Card }
  | { t: 'belote';   seat: Seat; step: 1 | 2 }
  | { t: 'trickEnd'; winner: Seat; points: number; cards: { seat: Seat; card: Card }[] }
  | { t: 'dealEnd';  score: DealScore }
  | { t: 'matchEnd'; winnerTeam: 0 | 1; totals: [number, number] }
  | { t: 'paused';   by: string }
  | { t: 'resumed';  by: string }
  // Not part of the game at all — it changes nothing and is never replayed. It
  // rides this feed because the feed is already the channel for "this just
  // happened at the table, show it for a moment and forget it".
  | { t: 'react';    seat: Seat; kind: Reaction };

export interface Deal {
  phase:  DealPhase;
  dealer: Seat;

  /** SERVER-ONLY — never serialize, never place on a *View type. */
  hands: Card[][];

  /**
   * The packet each seat received in the second round. Only ever published to
   * its own owner, and only so the client can show those cards flying in: a
   * sorted hand says nothing about which cards have just arrived.
   */
  dealtNow: Card[][];
  /** SERVER-ONLY — the hands as completed, used for belote detection. */
  originalHands: Card[][];
  /** SERVER-ONLY — what is left to hand out after the bidding. */
  stock: Card[];

  turned:      Card;
  turnedTaken: boolean;
  trump:       Suit | null;
  taker:       Seat | null;

  bids:     Bid[];
  bidRound: 1 | 2;

  turn:         Seat;
  /** Bumped on every change of hand. Guards against double taps and retries. */
  turnId:       number;
  turnDeadline: number | null;
  /** Length of the budget behind `turnDeadline`, in ms. */
  turnTotal:    number | null;
  /** Deadline of the current PHASE (recap, trick pause…), for on-button counts. */
  phaseDeadline: number | null;
  phaseTotal:    number | null;

  trick:  Trick;
  tricks: Trick[];

  beloteSeat:  Seat | null;
  beloteShown: 0 | 1 | 2;

  score: DealScore | null;
}

export type PlayResult =
  | { ok: true; events: GameEvent[] }
  | { ok: false; error: string };

/** Cards are handed out three at a time then two, the French way. */
const PACKETS = [3, 2];

/**
 * Lays out one deal from an already-cut pack. The pack is NOT shuffled here:
 * shuffling happens once per match, and every later deal comes from the cards
 * as they were gathered, cut by the player to the dealer's right.
 */
export function createDeal(
  dealer: Seat,
  deck: Card[],
  /** Null on the opening deal of a match: a freshly shuffled pack is not cut. */
  cut: { by: Seat; at: number } | null,
): { deal: Deal; events: GameEvent[] } {
  const hands: Card[][] = [[], [], [], []];

  let index = 0;
  for (const size of PACKETS) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4; i++) {
      hands[seat].push(...deck.slice(index, index + size));
      index += size;
      seat = nextSeat(seat);
    }
  }

  const turned = deck[index];
  const stock  = deck.slice(index + 1);

  const deal: Deal = {
    phase: 'dealing',
    dealer,
    hands,
    dealtNow: [[], [], [], []],
    originalHands: [[], [], [], []],
    stock,
    turned,
    turnedTaken: false,
    trump: null,
    taker: null,
    bids: [],
    bidRound: 1,
    turn: nextSeat(dealer),
    turnId: 1,
    turnDeadline: null,
    turnTotal: null,
    phaseDeadline: null,
    phaseTotal: null,
    trick: { lead: nextSeat(dealer), cards: [] },
    tricks: [],
    beloteSeat: null,
    beloteShown: 0,
    score: null,
  };

  const events: GameEvent[] = [];
  if (cut) events.push({ t: 'cut', by: cut.by, at: cut.at });
  events.push({ t: 'dealt', packets: PACKETS }, { t: 'turned', card: turned });

  return { deal, events };
}

export function openBidding(deal: Deal): void {
  deal.phase = 'bidding1';
  deal.turn = nextSeat(deal.dealer);
  deal.turnId++;
}

/**
 * Apply a bid. Returns `redeal: true` when all eight passes are in and the hand
 * has to be thrown away.
 */
export function applyBid(
  deal: Deal,
  seat: Seat,
  action: BidAction,
  suit?: Suit,
): PlayResult & { redeal?: boolean } {
  if (deal.phase !== 'bidding1' && deal.phase !== 'bidding2') {
    return { ok: false, error: 'Ce n’est pas le moment d’annoncer.' };
  }
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };

  const events: GameEvent[] = [];

  if (action === 'take') {
    let trump: Suit;
    if (deal.bidRound === 1) {
      trump = deal.turned.suit;
    } else {
      if (!suit) return { ok: false, error: 'Choisis une couleur.' };
      if (suit === deal.turned.suit) {
        return { ok: false, error: 'Cette couleur a déjà été refusée au premier tour.' };
      }
      trump = suit;
    }

    deal.trump = trump;
    deal.taker = seat;
    deal.bids.push({ seat, action, suit: trump });
    events.push({ t: 'bid', seat, action, suit: trump });
    // The taker picks up the turn-up in both rounds.
    events.push({ t: 'taken', seat, trump, gotTurned: true });

    deal.phase = 'dealingRest';
    deal.turnId++;
    return { ok: true, events };
  }

  deal.bids.push({ seat, action });
  events.push({ t: 'bid', seat, action });

  const nextTurn = nextSeat(seat);
  deal.turnId++;

  // A round closes when the pass comes back round to the dealer.
  if (seat === deal.dealer) {
    if (deal.bidRound === 1) {
      deal.bidRound = 2;
      deal.phase = 'bidding2';
      deal.turn = nextSeat(deal.dealer);
      return { ok: true, events };
    }
    // Close the bidding immediately. Leaving the deal in `bidding2` would keep
    // accepting passes while the next deal is scheduled, and each one would push
    // that schedule back — a player holding the pass button could stall the
    // table for ever.
    deal.phase = 'dealing';
    return { ok: true, events: [...events, { t: 'redeal' }], redeal: true };
  }

  deal.turn = nextTurn;
  return { ok: true, events };
}

/**
 * Hands out the rest: turn-up + 2 to the taker, 3 to everyone else. Returns the
 * event, because the table has to *see* the dealer finish the deal — without it
 * five cards silently become eight.
 */
export function dealRest(deal: Deal): GameEvent[] {
  const taker = deal.taker!;
  let index = 0;

  let seat = nextSeat(deal.dealer);
  for (let i = 0; i < 4; i++) {
    if (seat === taker) {
      deal.dealtNow[seat] = [deal.turned, ...deal.stock.slice(index, index + 2)];
      index += 2;
    } else {
      deal.dealtNow[seat] = deal.stock.slice(index, index + 3);
      index += 3;
    }
    deal.hands[seat].push(...deal.dealtNow[seat]);
    seat = nextSeat(seat);
  }

  deal.turnedTaken = true;
  deal.stock = [];
  deal.originalHands = deal.hands.map((hand) => hand.slice());

  // Computed once, from the completed hands: the twenty points are earned at the
  // moment of taking, so nobody can lose them by forgetting to announce.
  deal.beloteSeat = beloteHolder(deal.originalHands, deal.trump!);

  deal.phase = 'playing';
  deal.turn  = nextSeat(deal.dealer);
  deal.trick = { lead: deal.turn, cards: [] };
  deal.turnId++;

  return [{ t: 'dealtRest', taker }];
}

export function legalFor(deal: Deal, seat: Seat): Card[] {
  if (deal.phase !== 'playing' || deal.turn !== seat) return [];
  return legalMoves(deal.hands[seat], deal.trick, deal.trump!, seat);
}

export function applyPlay(deal: Deal, seat: Seat, cardId: CardId): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de jouer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };

  const legal = legalFor(deal, seat);
  const card  = legal.find((c) => c.id === cardId);
  if (!card) {
    const held = deal.hands[seat].some((c) => c.id === cardId);
    return { ok: false, error: held ? 'Cette carte n’est pas jouable ici.' : 'Tu n’as pas cette carte.' };
  }

  // The deal is over as soon as the first card is down: from here on nobody is
  // still receiving cards, and a stale packet would make hands lag as they thin.
  if (deal.dealtNow[0].length > 0) deal.dealtNow = [[], [], [], []];

  deal.hands[seat] = deal.hands[seat].filter((c) => c.id !== cardId);
  deal.trick.cards.push({ seat, card });

  const events: GameEvent[] = [{ t: 'played', seat, card }];

  // Belote/rebelote is purely cosmetic — the points are already banked.
  if (deal.beloteSeat === seat && isBeloteCard(card, deal.trump!) && deal.beloteShown < 2) {
    deal.beloteShown = (deal.beloteShown + 1) as 1 | 2;
    events.push({ t: 'belote', seat, step: deal.beloteShown });
  }

  deal.turnId++;

  if (deal.trick.cards.length < 4) {
    deal.turn = nextSeat(seat);
    return { ok: true, events };
  }

  const winner = currentWinner(deal.trick, deal.trump!);
  deal.trick.winner = winner.seat;
  deal.trick.points = trickPoints(deal.trick, deal.trump!);
  deal.tricks.push(deal.trick);

  events.push({
    t: 'trickEnd',
    winner: winner.seat,
    points: deal.trick.points,
    cards: deal.trick.cards.map((c) => ({ seat: c.seat, card: c.card })),
  });

  deal.phase = 'trickEnd';
  deal.turn  = winner.seat;
  return { ok: true, events };
}

/** Gathers the trick and either opens the next one or closes the deal. */
export function afterTrick(deal: Deal, litigePot: number): GameEvent[] {
  if (deal.tricks.length < 8) {
    deal.phase = 'playing';
    deal.trick = { lead: deal.turn, cards: [] };
    deal.turnId++;
    return [];
  }

  deal.score = scoreDeal({
    taker: deal.taker!,
    trump: deal.trump!,
    tricks: deal.tricks,
    beloteSeat: deal.beloteSeat,
    litigePot,
  });
  deal.phase = 'scored';
  deal.turnId++;

  return [{ t: 'dealEnd', score: deal.score }];
}

/**
 * The pack as it lies once the deal is over: the tricks stacked in the order
 * they were won. This is what the next deal is cut from — no reshuffle.
 * On a redeal nothing was played, so the cards are gathered seat by seat.
 */
export function gatherDeck(deal: Deal): Card[] {
  if (deal.tricks.length > 0) {
    return deal.tricks.flatMap((t) => t.cards.map((c) => c.card));
  }
  const gathered = deal.hands.flat();
  if (!deal.turnedTaken) gathered.push(deal.turned);
  return [...gathered, ...deal.stock];
}

/** The last trick of the hand, kept around so players can look it up. */
export function lastTrick(deal: Deal): Trick | null {
  return deal.tricks.length > 0 ? deal.tricks[deal.tricks.length - 1] : null;
}
