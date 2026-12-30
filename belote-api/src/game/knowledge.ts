// ── Public knowledge ─────────────────────────────────────────────────────────
// What a player at the table can work out about the three hands they cannot
// see, and nothing more. Two layers:
//
//   1. proofs — what the rules of the game make certain. Failing to follow a
//      suit proves a void; failing to rise over a trump proves a ceiling;
//      discarding rather than ruffing an opponent's trick proves no trump at
//      all. The turned-up card is publicly in the taker's hand until it is
//      played.
//   2. probabilities — for every card nobody has seen, how likely each seat is
//      to hold it, given those proofs and the number of cards left in each
//      hand.
//
// The anti-cheat rule lives in the signature: deriveKnowledge is handed the
// asking seat's OWN cards and the public record, and nothing else. Every number
// it returns is one an attentive human could compute from the same table.

import {
  Card, CardId, Rank, Seat, Suit, SUITS, RANKS, makeCard, strength, team,
} from './cards';
import { Trick, currentWinner } from './rules';

export interface KnowledgeInput {
  /** Completed tricks, oldest first. */
  tricks: Trick[];
  /** The trick in progress, possibly empty. */
  trick:  Trick;
  trump:  Suit;
  /** The asking seat's own hand — the only private thing in here. */
  hand:   Card[];
  seat:   Seat;
  /** Who took the contract, and the card they turned up: both public. */
  taker:  Seat | null;
  turned: Card | null;
}

export interface PublicKnowledge {
  /** Every card anyone has seen played. */
  played: Set<CardId>;
  /** voids[seat][suit] — proven, never guessed. */
  voids: Record<Suit, boolean>[];
  /** Trumps still unaccounted for, excluding the ones in my own hand. */
  trumpsOut: number;
  /** Probability that `seat` holds `card`. Exactly 0 or 1 when it is proven. */
  holds(seat: Seat, card: Card): number;
  /** Probability that `seat` still holds at least one trump. */
  hasTrump(seat: Seat): number;
  /**
   * Probability that `seat` holds something that would beat `master` on a trick
   * led in `led` — a higher card of the suit, or a ruff if they are out of it.
   */
  beatChance(seat: Seat, master: Card, led: Suit): number;
}

const emptyVoids = (): Record<Suit, boolean> => ({ S: false, H: false, D: false, C: false });

interface SeatFacts {
  voids: Record<Suit, boolean>;
  /** Highest trump strength this seat can still hold. -1 means no trump left. */
  trumpCeiling: number;
}

/**
 * Proportional fitting stops when every hand's probabilities sum to within this
 * much of the number of cards it actually holds. Convergence is fast when the
 * deductions are loose and slow when they nearly pin the hands down, so the
 * loop is driven by the residual rather than by a fixed count — a fixed six
 * passes leaves errors of up to half a card in exactly the tight positions
 * where the bot is about to bet on the answer.
 */
/**
 * Taking the contract is public information about a hand, and a strong one: a
 * taker holds the jack of trump three times out of four where anybody else
 * holds it one time in four. These are the odds ratios measured over 57 000
 * bids by src/dev/priorcheck.ts — they describe this bot's own bidding, which
 * is close enough to how a person bids for the same reasons (nobody takes
 * without the jack or the nine).
 *
 * The figures below are the measured ratios squared, not the ratios themselves:
 * they go in as weights, and the constraint that a hand holds a fixed number of
 * cards pulls the result back towards the middle. Squaring is what makes the
 * posterior land on the measured frequency — knowcheck prints both, so the two
 * can be compared after any change to the bidding.
 *
 * They enter the fitting as prior weights, so they bend the guess without ever
 * overriding a proof: a card the rules have ruled out stays at zero whatever
 * the bidding suggested.
 */
const TAKER_TRUMP_ODDS: Record<Rank, number> = {
  J: 9.0, '9': 4.8, A: 2.6, T: 2.0, K: 1.7, Q: 1.7, '8': 1.3, '7': 1.3,
};

const FITTING_TOLERANCE = 0.005;
const FITTING_MAX_PASSES = 60;

export function deriveKnowledge(input: KnowledgeInput): PublicKnowledge {
  const { tricks, trick, trump, hand, seat: mySeat, taker, turned } = input;

  const played = new Set<CardId>();
  const facts: SeatFacts[] = [0, 1, 2, 3].map(() => ({ voids: emptyVoids(), trumpCeiling: Infinity }));
  const cardsLeft = [8, 8, 8, 8];

  // ── Layer 1: what the rules prove ──────────────────────────────────────────
  for (const t of [...tricks, trick]) {
    if (t.cards.length === 0) continue;
    const led = t.cards[0].card.suit;

    for (let j = 0; j < t.cards.length; j++) {
      const { seat, card } = t.cards[j];
      played.add(card.id);
      cardsLeft[seat]--;

      const before = { lead: t.lead, cards: t.cards.slice(0, j) };
      const master = j === 0 ? null : currentWinner(before, trump);

      if (card.suit === led) {
        // Following. Only trump forces rising over the master, so only trump
        // teaches us anything: a card played under it proves nothing higher.
        if (led === trump && master && strength(card, trump) < strength(master.card, trump)) {
          facts[seat].trumpCeiling = Math.min(facts[seat].trumpCeiling, strength(master.card, trump));
        }
        continue;
      }

      facts[seat].voids[led] = true;

      if (card.suit === trump) {
        // Ruffing under an existing ruff is only legal with nothing higher —
        // but only when that ruff belongs to an OPPONENT. Over one's own
        // partner there is no obligation to rise at all, so a small trump
        // there proves nothing. (Trump *led* is the other way round: the house
        // rule makes everyone rise, partner included, and that case is handled
        // above with the cards that follow suit.)
        if (master && master.card.suit === trump
          && team(master.seat) !== team(seat)
          && strength(card, trump) < strength(master.card, trump)) {
          facts[seat].trumpCeiling = Math.min(facts[seat].trumpCeiling, strength(master.card, trump));
        }
        continue;
      }

      // Discarding in a third suit. Whether it proves an empty trump holding
      // depends on who held the trick: one is never obliged to ruff one's own
      // partner, so only a discard under an OPPONENT is proof.
      if (master && team(master.seat) !== team(seat)) {
        facts[seat].voids[trump] = true;
        facts[seat].trumpCeiling = -1;
      }
    }
  }

  // ── Layer 2: who probably holds what ───────────────────────────────────────
  const mine = new Set(hand.map((c) => c.id));
  const others = ([0, 1, 2, 3] as Seat[]).filter((s) => s !== mySeat);

  // The turned card went into the taker's hand in front of everybody.
  const proven = new Map<Seat, CardId>();
  if (taker !== null && taker !== mySeat && turned && !played.has(turned.id)) {
    proven.set(taker, turned.id);
  }
  const provenIds = new Set(proven.values());

  const unknown: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      const id = `${rank}${suit}` as CardId;
      if (played.has(id) || mine.has(id) || provenIds.has(id)) continue;
      unknown.push(makeCard(rank, suit));
    }
  }

  const rows = others.map((s) => Math.max(0, cardsLeft[s] - (proven.has(s) ? 1 : 0)));
  const allowed = (s: Seat, c: Card) =>
    !facts[s].voids[c.suit] && !(c.suit === trump && strength(c, trump) > facts[s].trumpCeiling);

  const prior = (s: Seat, c: Card) =>
    s === taker && c.suit === trump ? TAKER_TRUMP_ODDS[c.rank] : 1;

  const p = others.map((s, i) =>
    unknown.map((c) => (rows[i] > 0 && allowed(s, c) ? prior(s, c) : 0)));

  // Proportional fitting: alternately make every card belong to exactly one
  // hand, and every hand hold exactly as many cards as it has left.
  const fitColumns = () => {
    for (let j = 0; j < unknown.length; j++) {
      let sum = 0;
      for (let i = 0; i < others.length; i++) sum += p[i][j];
      if (sum > 0) for (let i = 0; i < others.length; i++) p[i][j] /= sum;
    }
  };
  for (let pass = 0; pass < FITTING_MAX_PASSES; pass++) {
    // Always finish on the constraint that cannot be bent: a card is in exactly
    // one hand. The hand sizes are then only as exact as the residual.
    fitColumns();

    let worst = 0;
    const sums = others.map((_, i) => {
      let sum = 0;
      for (let j = 0; j < unknown.length; j++) sum += p[i][j];
      worst = Math.max(worst, Math.abs(sum - rows[i]));
      return sum;
    });
    if (worst < FITTING_TOLERANCE) break;

    for (let i = 0; i < others.length; i++) {
      if (sums[i] > 0) {
        const scale = rows[i] / sums[i];
        for (let j = 0; j < unknown.length; j++) p[i][j] *= scale;
      }
    }
  }
  fitColumns();   // a hand that never quite settles must not cost us the invariant

  const column = new Map<CardId, number>(unknown.map((c, j) => [c.id, j]));
  const line   = new Map<Seat, number>(others.map((s, i) => [s, i]));

  const holds = (seat: Seat, card: Card): number => {
    if (played.has(card.id)) return 0;
    if (seat === mySeat) return mine.has(card.id) ? 1 : 0;
    if (mine.has(card.id)) return 0;
    if (provenIds.has(card.id)) return proven.get(seat) === card.id ? 1 : 0;
    const i = line.get(seat);
    const j = column.get(card.id);
    return i === undefined || j === undefined ? 0 : p[i][j];
  };

  /** The cards of a suit that could still be in somebody else's hand. */
  const liveIn = (suit: Suit): Card[] => {
    const live: Card[] = [];
    for (const rank of RANKS) {
      const id = `${rank}${suit}` as CardId;
      if (!played.has(id) && !mine.has(id)) live.push(makeCard(rank, suit));
    }
    return live;
  };

  const noneOf = (seat: Seat, cards: Card[]) =>
    cards.reduce((prob, c) => prob * (1 - holds(seat, c)), 1);

  const voidChance = (seat: Seat, suit: Suit) =>
    facts[seat].voids[suit] ? 1 : noneOf(seat, liveIn(suit));

  const hasTrump = (seat: Seat) =>
    facts[seat].voids[trump] ? 0 : 1 - noneOf(seat, liveIn(trump));

  const ruffChance = (seat: Seat, suit: Suit) =>
    suit === trump ? 0 : voidChance(seat, suit) * hasTrump(seat);

  const beatChance = (seat: Seat, master: Card, led: Suit) => {
    if (master.suit === trump) {
      const higher = liveIn(trump).filter((c) => strength(c, trump) > strength(master, trump));
      return 1 - noneOf(seat, higher);
    }
    const higher = liveIn(master.suit)
      .filter((c) => master.suit === led && strength(c, trump) > strength(master, trump));
    const inSuit = 1 - noneOf(seat, higher);
    const ruff   = ruffChance(seat, led);
    return 1 - (1 - inSuit) * (1 - ruff);
  };

  const seenTrumps = [...played].filter((id) => id.endsWith(trump)).length;
  const myTrumps   = hand.filter((c) => c.suit === trump).length;

  return {
    played,
    voids: facts.map((f) => f.voids),
    trumpsOut: Math.max(0, 8 - myTrumps - seenTrumps),
    holds, hasTrump, beatChance,
  };
}

// ── Masters ──────────────────────────────────────────────────────────────────

/** The highest card of a suit that nobody has played yet. */
export function masterRank(knowledge: PublicKnowledge, suit: Suit, trump: Suit): Rank | null {
  const order = RANKS.slice().sort(
    (a, b) => strength(makeCard(b, suit), trump) - strength(makeCard(a, suit), trump)
  );
  for (const rank of order) {
    if (!knowledge.played.has(`${rank}${suit}` as CardId)) return rank;
  }
  return null;
}

export function isMaster(card: Card, knowledge: PublicKnowledge, trump: Suit): boolean {
  return masterRank(knowledge, card.suit, trump) === card.rank;
}

/**
 * Would this card be the best of its suit once the current trick is over?
 *
 * This is what stops a bot dropping the nine of trump on its partner's jack:
 * the fourteen points look tempting, but the moment the jack is gone the nine
 * is master and wins a whole trick later. A card that is about to become master
 * is worth far more than its face value.
 */
export function becomesMaster(
  card: Card,
  knowledge: PublicKnowledge,
  trick: Trick,
  trump: Suit,
): boolean {
  const order = card.suit === trump
    ? ['J', '9', 'A', 'T', 'K', 'Q', '8', '7']
    : ['A', 'T', 'K', 'Q', 'J', '9', '8', '7'];

  const gone = new Set(knowledge.played);
  for (const played of trick.cards) gone.add(played.card.id);

  for (const rank of order) {
    if (rank === card.rank) return true;
    if (!gone.has(`${rank}${card.suit}` as CardId)) return false;
  }
  return false;
}
