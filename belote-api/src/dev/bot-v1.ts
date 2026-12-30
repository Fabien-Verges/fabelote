// ── Bot v1 — adversaire de référence, figé ───────────────────────────────────
// Copie du bot d'avant la lecture des appels, conservée telle quelle pour servir
// d'étalon à src/dev/botversus.ts. Ne rien y « améliorer » : un étalon qui bouge
// ne mesure plus rien. Il n'importe que des modules purs et stables.
//
// No search tree, just heuristics. The aim is a partner who beats a beginner,
// loses to a good player, and — most importantly — never makes a visibly absurd
// move like throwing an ace under an opponent's trump.
//
// The signatures are the safeguard against cheating: a bot is handed its own
// hand, the legal moves the server computed for it, and knowledge derived purely
// from what everyone at the table has seen. There is no parameter through which
// another player's cards could arrive.

import { randomInt } from 'crypto';
import {
  Card, CardId, Rank, Seat, Suit, SUITS, RANKS, makeCard, strength, team, value,
} from '../game/cards';
import { Trick, currentWinner } from '../game/rules';

// ── Public knowledge ─────────────────────────────────────────────────────────

export interface PublicKnowledge {
  /** Every card anyone has seen played. */
  played: Set<CardId>;
  /** voids[seat][suit] — deduced from a player failing to follow. */
  voids: Record<Suit, boolean>[];
  /** Trumps still unaccounted for, excluding the ones in my own hand. */
  trumpsOut: number;
}

const emptyVoids = (): Record<Suit, boolean> => ({ S: false, H: false, D: false, C: false });

export function deriveKnowledge(
  tricks: Trick[],
  currentTrick: Trick,
  trump: Suit,
  myHand: Card[],
): PublicKnowledge {
  const played = new Set<CardId>();
  const voids  = [emptyVoids(), emptyVoids(), emptyVoids(), emptyVoids()];

  for (const trick of [...tricks, currentTrick]) {
    if (trick.cards.length === 0) continue;
    const led = trick.cards[0].card.suit;

    for (const { seat, card } of trick.cards) {
      played.add(card.id);
      // Not following the suit that was led is public proof of a void.
      if (card.suit !== led) {
        voids[seat][led] = true;
        // Discarding instead of trumping also proves no trump left — unless the
        // partner was master, where discarding is allowed. Too subtle to deduce
        // reliably, so only the plain void is recorded.
      }
    }
  }

  const mine = myHand.filter((c) => c.suit === trump).length;
  const seen = [...played].filter((id) => id.endsWith(trump)).length;
  return { played, voids, trumpsOut: Math.max(0, 8 - mine - seen) };
}

/**
 * The plain suit our partner most recently led. In belote that is a call: they
 * want it returned. Derived from public play only — nothing here needs to see
 * anyone's hand.
 */
export function partnerCallOf(tricks: Trick[], seat: Seat, trump: Suit): Suit | null {
  for (let i = tricks.length - 1; i >= 0; i--) {
    const opener = tricks[i].cards[0];
    if (!opener) continue;
    if (team(opener.seat) !== team(seat) || opener.seat === seat) continue;
    if (opener.card.suit === trump) continue;
    return opener.card.suit;
  }
  return null;
}

/** The highest card of a suit that nobody has played yet. */
function masterRank(knowledge: PublicKnowledge, suit: Suit, trump: Suit): Rank | null {
  const order = RANKS.slice().sort(
    (a, b) => strength(makeCard(b, suit), trump) - strength(makeCard(a, suit), trump)
  );
  for (const rank of order) {
    if (!knowledge.played.has(`${rank}${suit}` as CardId)) return rank;
  }
  return null;
}

function isMaster(card: Card, knowledge: PublicKnowledge, trump: Suit): boolean {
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
function becomesMaster(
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

// ── Bidding ──────────────────────────────────────────────────────────────────

const TRUMP_WORTH: Record<Rank, number> = { J: 20, '9': 14, A: 11, T: 8, K: 5, Q: 5, '8': 3, '7': 3 };

/**
 * How good this hand would be with `suit` as trump. Deliberately not the same as
 * the card points: the jack and nine are worth far more in the hand than on the
 * table, and a void is worth as much as a face card.
 */
export function evaluate(hand: Card[], suit: Suit): number {
  const trumps = hand.filter((c) => c.suit === suit);
  let score = trumps.reduce((sum, c) => sum + TRUMP_WORTH[c.rank], 0);

  for (const plain of SUITS) {
    if (plain === suit) continue;
    const cards = hand.filter((c) => c.suit === plain);

    for (const card of cards) {
      if (card.rank === 'A') score += 7;
      else if (card.rank === 'T') {
        // A bare ten falls to the first ace; escorted, it is worth having.
        score += cards.some((c) => c.rank === 'A' || c.rank === 'K') ? 4 : 2;
      } else if (card.rank === 'K') score += cards.length >= 3 ? 3 : 1;
    }

    if (cards.length === 0) score += 5;        // a void means a ruff
    else if (cards.length === 1) score += 3;
  }

  const hasKing  = trumps.some((c) => c.rank === 'K');
  const hasQueen = trumps.some((c) => c.rank === 'Q');
  if (hasKing && hasQueen) score += 20;        // belote is banked at the take

  if (trumps.length >= 5) score += 8;
  else if (trumps.length >= 4) score += 4;

  return score;
}

/**
 * Thresholds on the `evaluate` scale. Calibrated with src/dev/bidcheck.ts against
 * the measured distribution of five-card hands plus the turn-up: the median sits
 * around 30 and the ninetieth centile around 48, so a threshold in the high
 * forties means almost nobody ever takes and the table redeals endlessly.
 *
 * At these values: ~73 % of deals taken in the first round, ~21 % in the second,
 * ~6 % redealt — close to how a real table behaves.
 */
export const BID_THRESHOLD_R1   = 39;
export const BID_THRESHOLD_R2   = 40;
/** The last to speak has nothing left to hope for: a redeal is half a failure. */
export const BID_THRESHOLD_LAST = 31;

/** Never take without the jack or the nine, and never on a single trump. */
export function viable(hand: Card[], suit: Suit): boolean {
  const trumps = hand.filter((c) => c.suit === suit);
  if (trumps.length < 2) return false;
  return trumps.some((c) => c.rank === 'J' || c.rank === '9');
}

export interface BidChoice {
  action: 'take' | 'pass';
  suit?:  Suit;
}

export function chooseBid(
  hand: Card[],
  turned: Card,
  round: 1 | 2,
  isLastBidder: boolean,
): BidChoice {
  // A little noise so three bots at one table are not eerily identical.
  const jitter = randomInt(-3, 4);

  if (round === 1) {
    // Taking in the first round also hands over the turn-up.
    const withTurned = [...hand, turned];
    const score = evaluate(withTurned, turned.suit) + jitter;
    const bar = isLastBidder ? BID_THRESHOLD_LAST : BID_THRESHOLD_R1;
    if (score >= bar && viable(withTurned, turned.suit)) return { action: 'take', suit: turned.suit };
    return { action: 'pass' };
  }

  const candidates = SUITS
    .filter((s) => s !== turned.suit)
    .map((suit) => ({ suit, score: evaluate([...hand, turned], suit) }))
    .sort((a, b) => b.score - a.score);

  const best = candidates[0];
  const threshold = (isLastBidder ? BID_THRESHOLD_LAST : BID_THRESHOLD_R2) - jitter;

  if (best && best.score >= threshold && viable([...hand, turned], best.suit)) {
    return { action: 'take', suit: best.suit };
  }
  return { action: 'pass' };
}

// ── Playing ──────────────────────────────────────────────────────────────────

const byValueAsc = (trump: Suit) => (a: Card, b: Card) =>
  value(a, trump) - value(b, trump) || strength(a, trump) - strength(b, trump);

/**
 * Among equally rated moves, one at random — three bots at a table should not be
 * eerily identical. BOT_TIEBREAK=first freezes that choice for measurement: two
 * configurations differing in a single decision then play every other trick
 * identically, and the noise floor of an A/B collapses to the deals where the
 * decision actually fires.
 */
const TIEBREAK_FIRST = process.env.BOT_TIEBREAK === 'first';

function pick<T>(list: T[]): T {
  return list[TIEBREAK_FIRST ? 0 : randomInt(list.length)];
}

/**
 * Everything tied for cheapest. Preferences beyond price — keeping the partner's
 * called suit, keeping belote — must choose WITHIN this tier, never by removing
 * options: filtering the whole list is how a bot ends up throwing an ace to
 * protect a seven.
 */
function cheapestTier(cards: Card[], trump: Suit): Card[] {
  const low = Math.min(...cards.map((c) => value(c, trump)));
  const tier = cards.filter((c) => value(c, trump) === low);
  const weakest = Math.min(...tier.map((c) => strength(c, trump)));
  return tier.filter((c) => strength(c, trump) === weakest || tier.length === 1);
}

/**
 * Drop cards that are about to become master, unless that leaves nothing.
 *
 * Price alone is a bad guide here: a seven whose whole suit has gone is worth
 * zero points and yet wins the next trick outright, so the cheapest card is
 * exactly the one to keep.
 */
function sparingMasters(
  cards: Card[],
  knowledge: PublicKnowledge,
  trick: Trick,
  trump: Suit,
): Card[] {
  const plain = cards.filter((c) => !becomesMaster(c, knowledge, trick, trump));
  return plain.length > 0 ? plain : cards;
}

/** Within a set of equally acceptable cards, hold on to the partner's call. */
function sparingTheCall(cards: Card[], call: Suit | null): Card[] {
  if (!call) return cards;
  const other = cards.filter((c) => c.suit !== call);
  return other.length > 0 ? other : cards;
}

/** Among equally rated moves, avoid breaking belote early — but never illegally. */
function preferKeepingBelote(cards: Card[], trump: Suit, beloteSeat: Seat | null, seat: Seat): Card[] {
  if (beloteSeat !== seat) return cards;
  const safe = cards.filter((c) => !(c.suit === trump && (c.rank === 'K' || c.rank === 'Q')));
  return safe.length > 0 ? safe : cards;
}

export interface PlayContext {
  hand:        Card[];
  legal:       Card[];
  trick:       Trick;
  trump:       Suit;
  seat:        Seat;
  isTaker:     boolean;
  trickNumber: number;          // 0-based; 7 is the last trick
  beloteSeat:  Seat | null;
  knowledge:   PublicKnowledge;
  /** The plain suit our partner most recently led — their call, in effect. */
  partnerCall: Suit | null;
}

export function chooseCard(ctx: PlayContext): Card {
  const { legal, trump } = ctx;
  if (legal.length === 1) return legal[0];

  return ctx.trick.cards.length === 0 ? lead(ctx) : follow(ctx);
}

function lead(ctx: PlayContext): Card {
  const { legal, trump, hand, knowledge, isTaker } = ctx;
  const trumps = legal.filter((c) => c.suit === trump);
  const byStrengthDesc = (a: Card, b: Card) => strength(b, trump) - strength(a, trump);

  // As the taker, draw the opponents' trumps — but only from the top of the
  // suit. Leading the nine while the jack is still out hands the opponents the
  // trick and a trump: the very move that looks reckless at the table.
  if (isTaker && knowledge.trumpsOut > 0 && trumps.length >= 2) {
    const top = trumps.slice().sort(byStrengthDesc)[0];
    if (isMaster(top, knowledge, trump)) return top;
  }

  const opponents: Seat[] = ([0, 1, 2, 3] as Seat[]).filter((s) => team(s) !== team(ctx.seat));
  const safeSuit = (suit: Suit) => !opponents.some((s) => knowledge.voids[s][suit]);

  // Cash a master in a plain suit nobody is known to be out of.
  const cashable = legal.filter((c) =>
    c.suit !== trump && isMaster(c, knowledge, trump) && safeSuit(c.suit));
  if (cashable.length > 0) {
    return pick(preferKeepingBelote(
      cashable.sort((a, b) => value(b, trump) - value(a, trump)).slice(0, 1),
      trump, ctx.beloteSeat, ctx.seat
    ));
  }

  // Answer the partner's call: a suit they led is a suit they want back, and
  // returning it is the cheapest form of cooperation there is.
  if (ctx.partnerCall && ctx.partnerCall !== trump) {
    const called = legal.filter((c) => c.suit === ctx.partnerCall);
    if (called.length > 0) {
      // Lead the highest of the called suit — that is what makes it a return
      // rather than a discard.
      return pick(preferKeepingBelote(
        called.sort(byStrengthDesc).slice(0, 1), trump, ctx.beloteSeat, ctx.seat
      ));
    }
  }

  // Anything but a trump, unless trumps are all that is left. Leading a trump
  // that is not the master simply feeds the opponents' higher one.
  const plain = legal.filter((c) => c.suit !== trump);
  const pool  = plain.length > 0 ? plain : legal;
  const lengths = new Map<Suit, number>();
  for (const card of hand) lengths.set(card.suit, (lengths.get(card.suit) ?? 0) + 1);

  const sorted = pool.slice().sort((a, b) => {
    const la = lengths.get(a.suit) ?? 0;
    const lb = lengths.get(b.suit) ?? 0;
    return la - lb || byValueAsc(trump)(a, b);
  });
  return pick(preferKeepingBelote(sorted.slice(0, 1), trump, ctx.beloteSeat, ctx.seat));
}

function follow(ctx: PlayContext): Card {
  const { legal, trick, trump, seat, knowledge, trickNumber } = ctx;

  const master        = currentWinner(trick, trump);
  const partnerMaster = team(master.seat) === team(seat);
  const isLast        = trick.cards.length === 3;
  const trickValue    = trick.cards.reduce((sum, c) => sum + value(c.card, trump), 0);
  const cheapest      = legal.slice().sort(byValueAsc(trump));

  if (partnerMaster) {
    const unbeatable = isMaster(master.card, knowledge, trump)
      || (master.card.suit === trump && master.card.rank === 'J');

    // Being excused from rising over one's partner is not licence to leave a
    // valuable trick hanging. If their card is trump, still beatable, an
    // opponent has yet to play, and we hold a trump that nothing can top, we
    // take it over — a ten of trump left unprotected is ten points offered.
    if (!unbeatable && !isLast && master.card.suit === trump) {
      const securing = legal.filter((c) =>
        c.suit === trump &&
        strength(c, trump) > strength(master.card, trump) &&
        isMaster(c, knowledge, trump));

      if (securing.length > 0 && trickValue >= 10) return pick(securing);
    }

    // Otherwise: spending a trump on a trick the partner already holds throws
    // away a card that wins a later one. Fall back to trumps only when nothing
    // else is legal.
    const sparing = legal.filter((c) => c.suit !== trump);
    const pool    = sparing.length > 0 ? sparing : legal;

    if (isLast || unbeatable) {
      // Load the trick: a ten or an ace is only worth anything when it lands on
      // a trick the partnership is certain to take.
      const plainPool = pool.filter((c) => c.suit !== trump);

      if (plainPool.length > 0) {
        const expendable = sparingMasters(plainPool, knowledge, trick, trump);
        const richest = expendable.slice().sort((a, b) => value(b, trump) - value(a, trump));
        return pick(preferKeepingBelote(richest.slice(0, 1), trump, ctx.beloteSeat, seat));
      }

      // Nothing but trumps in hand — trump was led. Loading here would mean
      // dropping the nine on the partner's jack: fourteen points now, in
      // exchange for the master trump and the trick it was going to win. Give
      // the cheapest instead, and hold on to anything about to become master.
      const spare = sparingMasters(pool, knowledge, trick, trump);
      return pick(preferKeepingBelote(cheapestTier(spare, trump), trump, ctx.beloteSeat, seat));
    }

    // Otherwise give the cheapest thing, keeping the partner's called suit when
    // two cards cost the same.
    const give = sparingTheCall(cheapestTier(pool, trump), ctx.partnerCall);
    return pick(preferKeepingBelote(give, trump, ctx.beloteSeat, seat));
  }

  const winning = legal.filter((c) => beats(c, master.card, trick, trump));

  // The last trick carries the dix de der, so it is always worth contesting.
  const worthTaking = isLast || trickValue >= 10 || trickNumber === 7;

  if (winning.length > 0 && worthTaking) {
    // Cheapest card that still wins: never spend the twenty of trump on a
    // three-point trick when the eight does the job.
    const frugal = winning.slice().sort(byValueAsc(trump));
    return pick(preferKeepingBelote(frugal.slice(0, 1), trump, ctx.beloteSeat, seat));
  }

  // Pissing: shed the cheapest card, keeping the partner's call when two are
  // equally cheap — and never letting that preference raise the price.
  const shed = sparingTheCall(cheapestTier(legal, trump), ctx.partnerCall);
  return pick(preferKeepingBelote(shed, trump, ctx.beloteSeat, seat));
}

function beats(candidate: Card, master: Card, trick: Trick, trump: Suit): boolean {
  const led = trick.cards[0].card.suit;
  if (candidate.suit === trump && master.suit !== trump) return true;
  if (candidate.suit !== trump && master.suit === trump) return false;
  if (candidate.suit !== master.suit) return false;
  if (candidate.suit !== trump && candidate.suit !== led) return false;
  return strength(candidate, trump) > strength(master, trump);
}
