// ── Bot ──────────────────────────────────────────────────────────────────────
// No search tree, just heuristics. The aim is a partner who beats a beginner,
// loses to a good player, and — most importantly — never makes a visibly absurd
// move like throwing an ace under an opponent's trump.
//
// The signatures are the safeguard against cheating: a bot is handed its own
// hand, the legal moves the server computed for it, and knowledge derived purely
// from what everyone at the table has seen. There is no parameter through which
// another player's cards could arrive.

import { randomInt } from 'crypto';
import { Card, Rank, Seat, Suit, SUITS, RANKS, makeCard, strength, team, value } from './cards';
import { Trick, currentWinner } from './rules';
import {
  PublicKnowledge, becomesMaster, deriveKnowledge, isMaster, masterRank,
} from './knowledge';

export { deriveKnowledge, isMaster, masterRank };
export type { PublicKnowledge, KnowledgeInput } from './knowledge';

// ── Reading the partner ──────────────────────────────────────────────────────

export interface PartnerSignals {
  /** Suits the partner has asked for, the most insistent first. */
  wanted: Suit[];
}

/**
 * What our partner has been telling us, read from public play alone.
 *
 * Two things count as a call at this table:
 *
 *   - leading a plain suit — the oldest call there is, they want it back;
 *   - throwing a worthless card of a fresh suit on a trick our side already
 *     holds. That throw is free: they could have shed from any suit, and the
 *     one they picked is the one they can do something with. This is the
 *     signal a beginner sends without thinking and a bot used to ignore.
 *
 * A card thrown away while the OPPONENTS hold the trick is NOT the mirror of
 * that. It is tempting to read it as "my rubbish lives here", but a player with
 * the ace and the seven of a suit throws the seven and keeps the ace: the throw
 * says almost nothing, and reading it as a message was measured to cost points.
 * Who holds what in that suit is a question for the belief model, not for a
 * convention.
 *
 * Nothing here needs to see anyone's hand.
 */
export function readSignals(
  tricks: Trick[],
  currentTrick: Trick,
  seat: Seat,
  trump: Suit,
): PartnerSignals {
  const score = new Map<Suit, number>();
  const all   = [...tricks, currentTrick];

  for (let i = 0; i < all.length; i++) {
    const trick = all[i];
    if (trick.cards.length === 0) continue;
    const led    = trick.cards[0].card.suit;
    const recent = 1 + i * 0.25;                 // the last thing said is the loudest

    for (let j = 0; j < trick.cards.length; j++) {
      const { seat: from, card } = trick.cards[j];
      if (from === seat || team(from) !== team(seat)) continue;

      if (j === 0) {
        if (card.suit !== trump) score.set(card.suit, (score.get(card.suit) ?? 0) + 3 * recent);
        continue;
      }

      // Following suit, or ruffing, says nothing about any other suit.
      if (card.suit === led || card.suit === trump) continue;

      const before = { lead: trick.lead, cards: trick.cards.slice(0, j) };
      const ours   = team(currentWinner(before, trump).seat) === team(seat);

      if (ours && value(card, trump) <= 2) {
        score.set(card.suit, (score.get(card.suit) ?? 0) + 4 * recent);
      }
    }
  }

  const wanted = [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([suit]) => suit)
    .filter((suit) => suit !== trump);

  return { wanted };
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
  const jitter = TIEBREAK_FIRST ? 0 : randomInt(-3, 4);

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

/** Everything tied for the best score, so equally good moves stay interchangeable. */
function best<T>(items: T[], rate: (item: T) => number): T[] {
  const top = Math.max(...items.map(rate));
  return items.filter((item) => rate(item) === top);
}

/** The seats that still have to play after us in this trick. */
function yetToPlay(trick: Trick): Seat[] {
  const seats: Seat[] = [];
  for (let i = trick.cards.length + 1; i < 4; i++) seats.push(((trick.lead + i) & 3) as Seat);
  return seats;
}

/**
 * How sure we have to be that the partner's trick is safe before dropping ten
 * points on it. Measured flat between 0,25 and 0,68 and falling away above 0,85:
 * what matters is not the exact figure but that the question is asked of the
 * seats still to play, rather than of the whole deck.
 */
const LOAD_TRUST = 0.6;

/**
 * Could this seat ruff that suit? Proof only — a shown void plus a trump they
 * have never denied. Turning this one into a probability was measured to cost
 * points: a ruff that *might* be there is not a reason to hold back.
 */
function mayRuff(seat: Seat, suit: Suit, knowledge: PublicKnowledge, trump: Suit): boolean {
  return knowledge.trumpsOut > 0 && knowledge.voids[seat][suit] && !knowledge.voids[seat][trump];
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
  /** Who took the contract — public, and not the same question as `seat`. */
  taker:       Seat | null;
  trickNumber: number;          // 0-based; 7 is the last trick
  beloteSeat:  Seat | null;
  knowledge:   PublicKnowledge;
  /** What the partner has been asking for, read from public play. */
  signals:     PartnerSignals;
}

export function chooseCard(ctx: PlayContext): Card {
  const { legal } = ctx;
  if (legal.length === 1) return legal[0];

  return ctx.trick.cards.length === 0 ? lead(ctx) : follow(ctx);
}

/**
 * Which card to throw away, and — just as importantly — which suit to throw it
 * from, because that choice is visible and is therefore a message.
 *
 * `signalling` is true when our side already holds the trick. The throw is then
 * free, so it is spent asking for something: a worthless card in a suit we keep
 * both length and strength in. That is the call this bot also listens for in
 * readSignals, so two bots at one table speak the same language — and so does a
 * human who plays the convention. When the opponents hold the trick there is
 * nothing to say and the throw comes from wherever it costs least later on.
 *
 * The price tier is chosen first and never widened by a preference: filtering
 * the whole hand for a signal is how a bot ends up throwing an ace to protect a
 * seven.
 */
function shed(cards: Card[], ctx: PlayContext, signalling: boolean): Card {
  const { trump, hand, knowledge, trick } = ctx;

  const cheapest = Math.min(...cards.map((c) => value(c, trump)));
  let tier = cards.filter((c) => value(c, trump) === cheapest);

  const alive = tier.filter((c) => !becomesMaster(c, knowledge, trick, trump));
  if (alive.length > 0) {
    tier = alive;
  } else {
    // Everything cheap is about to be master: pay a little rather than throw
    // away a card that wins a whole trick later on.
    const dearer = cards.filter((c) =>
      value(c, trump) <= 4 && !becomesMaster(c, knowledge, trick, trump));
    if (dearer.length > 0) tier = dearer;
  }

  tier = preferKeepingBelote(tier, trump, ctx.beloteSeat, ctx.seat);
  if (tier.length === 1) return tier[0];

  const lengthOf = (suit: Suit) => hand.filter((c) => c.suit === suit).length;
  /** What a suit is still worth to us: its points, plus a bonus for masters. */
  const residual = (suit: Suit) => hand
    .filter((c) => c.suit === suit)
    .reduce((sum, c) => sum + value(c, trump) + (isMaster(c, knowledge, trump) ? 8 : 0), 0);

  const rate = (card: Card) => {
    let score = -strength(card, trump);                 // weakest card of its suit
    if (card.suit === trump) return score - 100;        // a trump is never the right throw

    const length = lengthOf(card.suit);
    if (signalling) {
      // Call the suit we can still cash — but never by unguarding it, and never
      // a suit that is already exhausted.
      const callable = length >= 2 && masterRank(knowledge, card.suit, trump) !== null;
      score += callable ? residual(card.suit) / 2 : -8;
    } else {
      score -= residual(card.suit) / 2;
      if (length >= 3) score += 2;                      // keep the guards on short suits
      if (ctx.signals.wanted.includes(card.suit)) score -= 4;
    }
    return score;
  };

  return pick(best(tier, rate));
}

function lead(ctx: PlayContext): Card {
  const { legal, trump, hand, knowledge, seat } = ctx;
  const isTaker = ctx.taker === seat;
  const trumps = legal.filter((c) => c.suit === trump);
  const byStrengthDesc = (a: Card, b: Card) => strength(b, trump) - strength(a, trump);

  const opponents: Seat[] = ([0, 1, 2, 3] as Seat[]).filter((s) => team(s) !== team(seat));
  const partner  = ((seat + 2) & 3) as Seat;
  const ruffRisk = (suit: Suit) => opponents.some((s) => mayRuff(s, suit, knowledge, trump));

  /**
   * The partner took the contract, so the master trump is very probably theirs:
   * the belief model puts the jack in a taker's hand about four times out of
   * five. Leading trump then drags an opponent's nine or jack out from under it,
   * instead of leaving it to ruff one of our tricks later on.
   *
   * The two guards matter more than the idea. Leading trump merely *because*
   * the partner took was measured at −0,7 point a deal: it empties our own
   * trumps, and under the house rule that everyone rises over the master —
   * partner included — it also forces the partner to spend a big trump on a
   * trick we started for nothing. With the guards it comes out level, and it
   * only ever fires in the position it was meant for.
   *
   * The card led is our smallest trump, which is not the obvious choice: a king
   * forces the opponents to answer with a real trump, but it forces the partner
   * to do the same and costs four points when it loses. Measured at −0,05
   * against leading small.
   */
  /** How sure we must be that the partner holds the master trump. */
  const PARTNER_HOLDS_MASTER = 0.6;
  /** Expected trump points the partner needs to still rule afterwards. */
  const PARTNER_STILL_RULES  = 25;
  /** Expected trump points worth pulling out of an opponent's hand. */
  const WORTH_EXTRACTING     = 8;

  const feedThePartner = (): Card | null => {
    if (ctx.taker !== partner || trumps.length < 2) return null;

    const top = masterRank(knowledge, trump, trump);
    if (!top) return null;
    if (knowledge.holds(partner, makeCard(top, trump)) < PARTNER_HOLDS_MASTER) return null;

    const liveTrumps = RANKS
      .map((rank) => makeCard(rank, trump))
      .filter((c) => !knowledge.played.has(c.id));
    const pointsWith = (s: Seat) =>
      liveTrumps.reduce((sum, c) => sum + knowledge.holds(s, c) * value(c, trump), 0);

    // The partner must still rule trump once this trick is over: the jack eats
    // the nine, and it takes the ace behind it for that to be worth doing.
    // Otherwise we have merely emptied their jack.
    if (pointsWith(partner) < PARTNER_STILL_RULES) return null;
    if (Math.max(...opponents.map(pointsWith)) < WORTH_EXTRACTING) return null;

    // The smallest trump the opponents cannot duck under. A seven invites the
    // eight and pulls nothing out; the queen forbids it, so the card that comes
    // back is a real trump. The king does the same job and is a better card to
    // keep, so the queen goes first.
    const mine = trumps.slice().sort(byStrengthDesc);
    const blockers = mine.filter((c) => value(c, trump) <= 4
      && strength(c, trump) >= strength(makeCard('Q', trump), trump));
    if (blockers.length > 0) return blockers[blockers.length - 1];

    return mine[mine.length - 1];       // parfois on n'a pas le choix
  };

  // As the taker, draw the opponents' trumps — but only from the top of the
  // suit. Leading the nine while the jack is still out hands the opponents the
  // trick and a trump: the very move that looks reckless at the table.
  if (isTaker && knowledge.trumpsOut > 0 && trumps.length >= 2) {
    const top = trumps.slice().sort(byStrengthDesc)[0];
    if (isMaster(top, knowledge, trump)) return top;
  }

  // Cash a master in a plain suit nobody is known to be out of — before
  // answering the partner: their call keeps, our ace does not.
  //
  // Proof here, not odds, and deliberately so. A card that is not master falls
  // sooner or later whatever we do, so opening with it only chooses "sooner";
  // asking the belief model instead of the record costs a measured 1.3 points
  // a deal.
  const cashable = legal.filter((c) =>
    c.suit !== trump && isMaster(c, knowledge, trump) && !ruffRisk(c.suit));
  if (cashable.length > 0) {
    return pick(preferKeepingBelote(
      cashable.sort((a, b) => value(b, trump) - value(a, trump)).slice(0, 1),
      trump, ctx.beloteSeat, seat
    ));
  }

  const feed = feedThePartner();
  if (feed) return feed;

  // Answer the partner's call: a suit they led, or threw a worthless card in
  // while our side held the trick, is a suit they want back.
  const call = ctx.signals.wanted.find((suit) =>
    suit !== trump &&
    legal.some((c) => c.suit === suit) &&
    !ruffRisk(suit) &&
    masterRank(knowledge, suit, trump) !== null);

  if (call) {
    const called = legal.filter((c) => c.suit === call);
    const master = called.find((c) => isMaster(c, knowledge, trump));
    // Return the master if we hold it, otherwise open small: sending the ten
    // under an ace that is still out would only feed the opponents. Leading the
    // highest instead costs a measured 0.15 points a deal.
    const answer = master ?? called.slice().sort(byValueAsc(trump))[0];

    // "Open small" only means something when there is a small card to open with.
    // Nine times out of ten the called suit is down to a single card, and when
    // that card is a ten or a king the answer IS the present we were trying not
    // to make. So the call goes unanswered and the ordinary opening below takes
    // over — it refuses big non-masters outright.
    //
    // Worth +0.03 points a deal over 141 000 mirrored deals, which is nothing;
    // it is in for the other reason, the one at the top of this file. Handing an
    // opponent a bare ten reads as a blunder from across the table, and it fires
    // about once every sixty deals — often enough to be seen.
    if (master || value(answer, trump) < 4) {
      return pick(preferKeepingBelote([answer], trump, ctx.beloteSeat, seat));
    }
  }

  // Nothing to cash and nothing to answer: open from the shortest suit, which is
  // the one that turns into a ruff soonest.
  const plain = legal.filter((c) => c.suit !== trump);
  let pool = plain.length > 0 ? plain : legal;

  // But never with a big card that is not master. A ten falls to the ace, a king
  // to the ace or to a ruff, and either way the opening is a present: we are not
  // master, and nothing says our partner is.
  const modest = pool.filter((c) => isMaster(c, knowledge, trump) || value(c, trump) < 4);
  if (modest.length > 0) pool = modest;

  const lengths = new Map<Suit, number>();
  for (const card of hand) lengths.set(card.suit, (lengths.get(card.suit) ?? 0) + 1);

  const sorted = pool.slice().sort((a, b) => {
    const la = lengths.get(a.suit) ?? 0;
    const lb = lengths.get(b.suit) ?? 0;
    return la - lb || byValueAsc(trump)(a, b);
  });
  return pick(preferKeepingBelote(sorted.slice(0, 1), trump, ctx.beloteSeat, seat));
}

function follow(ctx: PlayContext): Card {
  const { legal, trick, trump, seat, knowledge, trickNumber } = ctx;

  const master        = currentWinner(trick, trump);
  const partnerMaster = team(master.seat) === team(seat);
  const isLast        = trick.cards.length === 3;
  const trickValue    = trick.cards.reduce((sum, c) => sum + value(c.card, trump), 0);
  const led           = trick.cards[0].card.suit;

  // Who is left to play behind us, and can any of them still ruff this trick?
  const behind    = yetToPlay(trick).filter((s) => team(s) !== team(seat));
  const ruffAhead = behind.some((s) => mayRuff(s, led, knowledge, trump));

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

    // Loading the trick with a ten or an ace only pays when it cannot be taken
    // away any more — and master is not the same thing as safe. Behind us may
    // sit an opponent out of the suit led who still holds a trump, and their
    // ruff would collect our ten points along with theirs.
    //
    // So the question is not "does anybody hold a higher card", which counts our
    // own hand and the partner's against us, but "can anyone who still has to
    // play take this trick" — with the odds of each rather than a yes or no.
    // Asking it of the right seats is worth 1.4 points a deal.
    const safety = behind.reduce(
      (odds: number, o) => odds * (1 - knowledge.beatChance(o, master.card, led)), 1);
    const safeToLoad = safety >= LOAD_TRUST;

    if (safeToLoad) {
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
      return shed(pool, ctx, false);
    }

    // The trick is ours for the moment, so the card we give is also a message:
    // throw small in the suit we would like led back to us.
    const give = shed(pool, ctx, true);

    // Unless that message would cost ten points. When the only cheap card left
    // outside trump is an ace or a ten and a worthless trump is sitting in hand,
    // the trump is the cheaper thing to pay with — and it may even save the
    // trick from the ruff waiting behind us.
    if (value(give, trump) >= 10) {
      const spare = legal.filter((c) => c.suit === trump && value(c, trump) <= 4);
      if (spare.length > 0) return shed(spare, ctx, false);
    }

    return give;
  }

  const winning = legal.filter((c) => beats(c, master.card, trick, trump));

  // Winning without spending a trump costs nothing: it denies the opponents a
  // trick and buys the lead, so it is always taken. Ruffing is another matter —
  // that trump would win a trick of its own later, so the pot has to be worth
  // it. The last trick carries the dix de der and is always contested.
  const freeWin     = winning.filter((c) => c.suit !== trump || led === trump);
  const worthTaking = freeWin.length > 0 || isLast || trickValue >= 10 || trickNumber === 7;

  if (winning.length > 0 && worthTaking) {
    const contenders = freeWin.length > 0 ? freeWin : winning;

    // Winning with a big plain card in front of an opponent who can ruff simply
    // adds our points to their trick. Prefer a winner they cannot punish.
    //
    // Only the ruff, though. Rising at trump with a card an opponent behind
    // could still top — the ace while the nine is unaccounted for — reads as
    // reckless and is not: paying with the jack instead spends twenty points to
    // insure eleven. Measured at −0,24 point a deal, and −0,51 when the caution
    // is tightened.
    const safe = contenders.filter((c) =>
      c.suit === trump || !ruffAhead || value(c, trump) < 10);
    const pool = safe.length > 0 ? safe : contenders;

    // Cheapest card that still wins: never spend the twenty of trump on a
    // three-point trick when the eight does the job.
    const frugal = pool.slice().sort(byValueAsc(trump));
    return pick(preferKeepingBelote(frugal.slice(0, 1), trump, ctx.beloteSeat, seat));
  }

  // Pissing: the opponents are taking this one, so shed where it hurts least.
  return shed(legal, ctx, false);
}

function beats(candidate: Card, master: Card, trick: Trick, trump: Suit): boolean {
  const led = trick.cards[0].card.suit;
  if (candidate.suit === trump && master.suit !== trump) return true;
  if (candidate.suit !== trump && master.suit === trump) return false;
  if (candidate.suit !== master.suit) return false;
  if (candidate.suit !== trump && candidate.suit !== led) return false;
  return strength(candidate, trump) > strength(master, trump);
}
