// ── Belote rules ─────────────────────────────────────────────────────────────
// Pure module. legalMoves() is the heart of the game: every other component —
// the bot, the view sent to clients, the server-side validation of a play —
// funnels through it.

import { Card, Seat, Suit, strength, team, value } from './cards';

export interface TrickCard {
  seat: Seat;
  card: Card;
}

export interface Trick {
  lead:    Seat;
  cards:   TrickCard[];
  winner?: Seat;
  points?: number;
}

/**
 * Who is currently winning the trick. Recomputed on every call — "my partner
 * played a big card" is not the same thing as "my partner is master".
 *
 * A discard in a third suit can never win: the pool is restricted to trumps if
 * any were played, otherwise to the suit that was led.
 */
export function currentWinner(trick: Trick, trump: Suit): TrickCard {
  const led    = trick.cards[0].card.suit;
  const trumps = trick.cards.filter((t) => t.card.suit === trump);
  const pool   = trumps.length ? trumps : trick.cards.filter((t) => t.card.suit === led);
  return pool.reduce((a, b) => (strength(b.card, trump) > strength(a.card, trump) ? b : a));
}

export function trickPoints(trick: Trick, trump: Suit): number {
  return trick.cards.reduce((sum, t) => sum + value(t.card, trump), 0);
}

/**
 * The cards `seat` is allowed to play.
 *
 * The order of the branches is not negotiable. The classic mistake is to ask
 * "has the trick been trumped?" before "can I follow suit?", which wrongly lets
 * a player discard while holding the suit that was led.
 *
 * House rules in force (see README):
 *   - trump led → rise if you can, over anyone, partner included; the
 *     dispensation applies only to ruffing, not to following trump;
 *   - cannot follow + partner is master → no obligation to ruff;
 *   - cannot follow + opponent has trumped + you only hold smaller trumps
 *     → undertrumping is mandatory.
 *
 * Invariant: never returns an empty array.
 */
export function legalMoves(hand: Card[], trick: Trick, trump: Suit, seat: Seat): Card[] {
  // (A) Leading: anything goes. Belote has no restriction on the opening card.
  if (trick.cards.length === 0) return hand;

  const led           = trick.cards[0].card.suit;
  const master        = currentWinner(trick, trump);
  const partnerMaster = team(master.seat) === team(seat);
  const myTrumps      = hand.filter((c) => c.suit === trump);

  // (B) Trump was led. One always rises — over an opponent AND over one's own
  //     partner. The only escape is holding nothing higher, and then any trump
  //     will do. The partner-is-master dispensation belongs to branch (D): it
  //     excuses ruffing, never following and rising within trump itself.
  if (led === trump) {
    // No trump at all: total freedom, no obligation to feed any other suit.
    if (myTrumps.length === 0) return hand;
    const higher = myTrumps.filter((c) => strength(c, trump) > strength(master.card, trump));
    return higher.length ? higher : myTrumps;
  }

  // (C) A plain suit was led and I hold it → I follow. Absolute priority: it
  //     holds even if an opponent already trumped, even if my partner is master.
  //     There is no obligation to rise within a plain suit.
  const inLed = hand.filter((c) => c.suit === led);
  if (inLed.length > 0) return inLed;

  // (D) I cannot follow.
  //     Partner is master → I am not required to trump: one never overtrumps
  //     one's partner. Applies whether they lead with a plain card or a trump.
  if (partnerMaster) return hand;

  if (myTrumps.length === 0) return hand;

  const trumpsInTrick = trick.cards.filter((t) => t.card.suit === trump);
  // An opponent is master with a plain card → I must trump, with any trump.
  if (trumpsInTrick.length === 0) return myTrumps;

  // An opponent has already trumped → overtrump if I can, otherwise undertrump.
  const higher = myTrumps.filter((c) => strength(c, trump) > strength(master.card, trump));
  return higher.length ? higher : myTrumps;
}

/**
 * The seat holding both king and queen of trump, computed once from the hands as
 * dealt. The 20 points are earned the moment the contract is taken — announcing
 * is only a visual event, so a player can never lose them by forgetting to call.
 */
export function beloteHolder(hands: Card[][], trump: Suit): Seat | null {
  for (let seat = 0; seat < 4; seat++) {
    const hand = hands[seat];
    const hasKing  = hand.some((c) => c.suit === trump && c.rank === 'K');
    const hasQueen = hand.some((c) => c.suit === trump && c.rank === 'Q');
    if (hasKing && hasQueen) return seat as Seat;
  }
  return null;
}

/** True when playing `card` is one of the belote/rebelote announcements. */
export function isBeloteCard(card: Card, trump: Suit): boolean {
  return card.suit === trump && (card.rank === 'K' || card.rank === 'Q');
}
