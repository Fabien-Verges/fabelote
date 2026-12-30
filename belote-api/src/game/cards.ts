// ── Cards, orders and values ─────────────────────────────────────────────────
// Pure module: no imports from rooms, sockets or Date.now(). Reused as-is by the
// bot, and exercised on its own by dev/selfcheck.ts.

import { randomInt } from 'crypto';

export type Suit = 'S' | 'H' | 'D' | 'C';                          // pique cœur carreau trèfle
export type Rank = '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';  // T = 10
export type CardId = `${Rank}${Suit}`;                             // 'JS' — stable, doubles as layoutId

export type Seat = 0 | 1 | 2 | 3;                                  // teams are (0,2) and (1,3)
export type Team = 0 | 1;

export interface Card {
  id:   CardId;
  suit: Suit;
  rank: Rank;
}

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
export const RANKS: readonly Rank[] = ['7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

// Ascending strength. The trump order promoting J then 9 above the ace is the
// whole personality of the game.
const ORDER_PLAIN: readonly Rank[] = ['7', '8', '9', 'J', 'Q', 'K', 'T', 'A'];
const ORDER_TRUMP: readonly Rank[] = ['7', '8', 'Q', 'K', 'T', 'A', '9', 'J'];

const STRENGTH_PLAIN = Object.fromEntries(ORDER_PLAIN.map((r, i) => [r, i])) as Record<Rank, number>;
const STRENGTH_TRUMP = Object.fromEntries(ORDER_TRUMP.map((r, i) => [r, i])) as Record<Rank, number>;

const VALUE_PLAIN: Record<Rank, number> = { A: 11, T: 10, K: 4, Q: 3, J:  2, '9':  0, '8': 0, '7': 0 };
const VALUE_TRUMP: Record<Rank, number> = { J: 20, '9': 14, A: 11, T: 10, K: 4, Q: 3, '8': 0, '7': 0 };

/** Total card points in a deal, before the ten of the last trick. */
export const CARD_POINTS_TOTAL = 152;
/** Card points plus dix de der. */
export const DEAL_POINTS_TOTAL = 162;

export function makeCard(rank: Rank, suit: Suit): Card {
  return { id: `${rank}${suit}` as CardId, rank, suit };
}

export function parseCard(id: CardId): Card {
  return makeCard(id.slice(0, -1) as Rank, id.slice(-1) as Suit);
}

export function buildDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push(makeCard(rank, suit));
  return deck;
}

export function strength(card: Card, trump: Suit | null): number {
  return card.suit === trump ? STRENGTH_TRUMP[card.rank] : STRENGTH_PLAIN[card.rank];
}

export function value(card: Card, trump: Suit | null): number {
  return card.suit === trump ? VALUE_TRUMP[card.rank] : VALUE_PLAIN[card.rank];
}

export function team(seat: Seat): Team {
  return (seat % 2) as Team;
}

export function nextSeat(seat: Seat): Seat {
  return ((seat + 1) & 3) as Seat;
}

/**
 * Fisher–Yates with crypto.randomInt. `sort(() => Math.random() - .5)` is both
 * biased and predictable, which for a card game means cheatable.
 */
export function shuffle<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Trump first, then by suit, strongest first inside each suit. */
export function sortForDisplay(hand: Card[], trump: Suit | null): Card[] {
  const order: Record<Suit, number> = { S: 0, H: 1, D: 2, C: 3 };
  return hand.slice().sort((a, b) => {
    if (trump) {
      if (a.suit === trump && b.suit !== trump) return -1;
      if (b.suit === trump && a.suit !== trump) return 1;
    }
    if (a.suit !== b.suit) return order[a.suit] - order[b.suit];
    return strength(b, trump) - strength(a, trump);
  });
}
