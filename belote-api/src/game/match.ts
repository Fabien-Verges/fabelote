// ── The match ────────────────────────────────────────────────────────────────
// Cumulative scores across deals, the litige pot carried between them, and the
// end condition. Pure: no timers, no sockets.

import { Card, Seat, Suit, Team, buildDeck, nextSeat, shuffle } from './cards';
import { DealScore } from './scoring';

/** A scored deal, plus who took it and in what — enough to replay the story. */
export interface DealRecord extends DealScore {
  deal:      number;
  takerSeat: Seat;
  trump:     Suit;
}

export interface Match {
  /**
   * The pack itself, in order, index 0 being the top. Shuffled once at the
   * start of the match and never again: between deals it is only cut, and the
   * cards are gathered trick by trick — exactly as at a real table.
   */
  deck:       Card[];
  target:     number;
  scores:     [number, number];
  litigePot:  number;
  dealer:     Seat;
  dealNumber: number;
  history:    DealRecord[];
  finished:   boolean;
  winnerTeam: Team | null;
}

export function createMatch(target: number, firstDealer: Seat): Match {
  return {
    deck: shuffle(buildDeck()),
    target,
    scores: [0, 0],
    litigePot: 0,
    dealer: firstDealer,
    dealNumber: 0,
    history: [],
    finished: false,
    winnerTeam: null,
  };
}

/**
 * Folds a scored deal into the match.
 *
 * The target is checked on both sides, because a failed contract hands the
 * defence 162 at once and can carry them past the line in a single deal. When
 * both cross it together — possible with a big litige pot — the higher total
 * wins, and a dead heat simply plays another deal.
 */
export function applyDealScore(
  match: Match,
  score: DealScore,
  meta: { takerSeat: Seat; trump: Suit },
): void {
  match.scores[0] += score.awarded[0];
  match.scores[1] += score.awarded[1];
  match.litigePot = score.litigePotAfter;
  match.dealNumber++;
  match.history.push({ ...score, deal: match.dealNumber, ...meta });

  const reached0 = match.scores[0] >= match.target;
  const reached1 = match.scores[1] >= match.target;

  if (!reached0 && !reached1) return;

  if (reached0 && reached1) {
    if (match.scores[0] === match.scores[1]) return;   // still level: play on
    match.winnerTeam = match.scores[0] > match.scores[1] ? 0 : 1;
  } else {
    match.winnerTeam = reached0 ? 0 : 1;
  }
  match.finished = true;
}

/**
 * The cut, made by the player to the dealer's right. The pack is split at a
 * random point and the bottom half placed on top — a rotation of the array.
 * Never near the ends: cutting off two cards is not a cut.
 */
export function cutDeck(match: Match, at: number): void {
  const k = Math.max(3, Math.min(match.deck.length - 3, at));
  match.deck = [...match.deck.slice(k), ...match.deck.slice(0, k)];
}

/** Who cuts: the player before the dealer in the turn order. */
export function cutterOf(dealer: Seat): Seat {
  return ((dealer + 3) & 3) as Seat;
}

/** The deal moves round the table, redeals included. */
export function advanceDealer(match: Match): Seat {
  match.dealer = nextSeat(match.dealer);
  return match.dealer;
}
