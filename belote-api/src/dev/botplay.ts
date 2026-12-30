// ── Bot self-play ────────────────────────────────────────────────────────────
// Plays whole deals bot-against-bot through the pure modules, then checks two
// things: that contracts succeed at a believable rate, and that no bot ever
// makes a move a human would call absurd.
//
//     npx ts-node src/dev/botplay.ts

import { Card, Seat, Suit, buildDeck, nextSeat, shuffle, strength, team, value } from '../game/cards';
import { Trick, currentWinner, legalMoves, beloteHolder, trickPoints } from '../game/rules';
import { scoreDeal } from '../game/scoring';
import { chooseBid, chooseCard, deriveKnowledge, isMaster, readSignals } from '../game/bot';

const PLAIN_ORDER = ['A', 'T', 'K', 'Q', 'J', '9', '8', '7'];
const TRUMP_ORDER = ['J', '9', 'A', 'T', 'K', 'Q', '8', '7'];
/** The highest card of a suit nobody has played yet — the master of that suit. */
const topOut = (played: Set<string>, suit: Suit, trump: Suit) =>
  (suit === trump ? TRUMP_ORDER : PLAIN_ORDER).find((r) => !played.has(`${r}${suit}`));

const DEALS = 5000;

let taken = 0, redealt = 0, made = 0, down = 0, capots = 0, litiges = 0;
let takerPoints = 0;
let absurdDiscards = 0;   // an ace or ten thrown away on a trick an opponent has locked up
let wastedJacks = 0;      // the twenty of trump spent on a trick worth almost nothing
let wastedTrumps = 0;     // a trump spent on a trick the partner already holds
let riskyTrumpLeads = 0;  // leading a trump that is not the master while others remain
let looseTricks = 0;      // a beatable trump trick of the partner's left unprotected
let squandered = 0;       // a soon-to-be-master card thrown on the partner's trick
let bigLeads = 0;         // opening with a ten or an ace that is not master
let unsafeLoads = 0;      // loading a trick more likely to be taken from us than kept
let deafCalls = 0;        // leading elsewhere while the partner has called a suit we hold

for (let d = 0; d < DEALS; d++) {
  const deck = shuffle(buildDeck());
  const hands: Card[][] = [[], [], [], []];
  const dealer = (d % 4) as Seat;

  let index = 0;
  for (const size of [3, 2]) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4; i++) {
      hands[seat].push(...deck.slice(index, index + size));
      index += size;
      seat = nextSeat(seat);
    }
  }
  const turned = deck[index];
  const stock  = deck.slice(index + 1);

  // ── Bidding ───────────────────────────────────────────────────────────────
  let trump: Suit | null = null;
  let taker: Seat | null = null;

  for (let round = 1 as 1 | 2; round <= 2 && taker === null; round++) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4 && taker === null; i++) {
      const choice = chooseBid(hands[seat], turned, round as 1 | 2, seat === dealer);
      if (choice.action === 'take') { taker = seat; trump = choice.suit!; }
      seat = nextSeat(seat);
    }
  }

  if (taker === null) { redealt++; continue; }
  taken++;

  // ── Rest of the deal ──────────────────────────────────────────────────────
  let k = 0;
  let seat = nextSeat(dealer);
  for (let i = 0; i < 4; i++) {
    if (seat === taker) { hands[seat].push(turned, ...stock.slice(k, k + 2)); k += 2; }
    else { hands[seat].push(...stock.slice(k, k + 3)); k += 3; }
    seat = nextSeat(seat);
  }

  const original = hands.map((h) => h.slice());
  const beloteSeat = beloteHolder(original, trump!);

  // ── Play ──────────────────────────────────────────────────────────────────
  const tricks: Trick[] = [];
  let lead = nextSeat(dealer);

  for (let t = 0; t < 8; t++) {
    const trick: Trick = { lead, cards: [] };
    let s = lead;
    for (let i = 0; i < 4; i++) {
      const legal = legalMoves(hands[s], trick, trump!, s);
      const card = chooseCard({
        hand: hands[s], legal, trick, trump: trump!, seat: s,
        taker, trickNumber: t, beloteSeat,
        knowledge: deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned }),
        signals: readSignals(tricks, trick, s, trump!),
      });

      // ── Absurdity detectors ────────────────────────────────────────────────
      if (trick.cards.length === 0 && card.suit === trump) {
        const k = deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned });
        const highestOut = ['J', '9', 'A', 'T', 'K', 'Q', '8', '7']
          .find((r) => !k.played.has(`${r}${trump}` as any));
        // Only avoidable leads count: with nothing but trumps left there is no
        // choice to criticise.
        const hadAlternative = legal.some((c) => c.suit !== trump);
        // Sauf quand c'est délibéré : le partenaire a pris et tient très
        // probablement le maître d'atout, on entame petit pour faire tomber un
        // gros atout adverse dessous.
        const partner = ((s + 2) & 3) as Seat;
        const fedToPartner = taker === partner && highestOut !== undefined &&
          k.holds(partner, { id: `${highestOut}${trump}`, rank: highestOut, suit: trump } as any) >= 0.6;
        if (highestOut && highestOut !== card.rank && k.trumpsOut > 0
            && hadAlternative && !fedToPartner) {
          riskyTrumpLeads++;
        }
      }
      // Opening with a ten or an ace that is not master, while a modest card was
      // available. lead() forbids exactly this, so anything here is a leak — and
      // both of these counters sat declared-but-never-incremented for a while,
      // printing a reassuring 0.00 that meant nothing.
      if (trick.cards.length === 0 && card.suit !== trump) {
        const k = deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned });
        if (!isMaster(card, k, trump!) && value(card, trump!) >= 10) {
          const plain = legal.filter((c) => c.suit !== trump);
          const pool  = plain.length > 0 ? plain : legal;
          if (pool.some((c) => isMaster(c, k, trump!) || value(c, trump!) < 4)) bigLeads++;
        }

        // Leading elsewhere while holding the master of a suit the partner asked
        // for. Deliberately not a mirror of lead()'s guards — a detector that
        // restates the code it watches can never catch it out. Only a proven
        // void excuses it: an opponent out of the suit can ruff the master.
        const wanted = readSignals(tricks, trick, s, trump!).wanted;
        const opponents = ([0, 1, 2, 3] as Seat[]).filter((o) => team(o) !== team(s));
        for (const suit of wanted) {
          if (suit === trump || suit === card.suit) continue;
          const held = hands[s].filter((c) => c.suit === suit);
          if (!held.some((c) => isMaster(c, k, trump!))) continue;
          if (opponents.some((o) => k.voids[o][suit])) continue;
          deafCalls++;
          break;
        }
      }

      if (trick.cards.length > 0) {
        const master = currentWinner(trick, trump!);
        const opponentMaster = team(master.seat) !== team(s);
        const canBeat = legal.some((c) =>
          (c.suit === trump && master.card.suit !== trump) ||
          (c.suit === master.card.suit && strength(c, trump!) > strength(master.card, trump!)));

        // Dumping an ace or a ten on a trick an opponent holds, while a cheaper
        // legal card existed, is the move that makes a bot look broken.
        if (opponentMaster && !canBeat && value(card, trump!) >= 10) {
          const cheaper = legal.some((c) => value(c, trump!) < value(card, trump!));
          if (cheaper) absurdDiscards++;
        }
      }
      if (trick.cards.length > 0 && card.suit === trump) {
        const master = currentWinner(trick, trump!);
        const partnerHolds = team(master.seat) === team(s) && master.seat !== s;
        // Paying with a trump is only waste when a discard cost no more: with
        // nothing but aces and tens outside trump, the trump is the cheap card.
        const couldDiscard = legal.some((c) =>
          c.suit !== trump && value(c, trump!) <= value(card, trump!));
        if (partnerHolds && couldDiscard) wastedTrumps++;
      }
      if (trick.cards.length > 0 && trick.cards.length < 3) {
        const master = currentWinner(trick, trump!);
        const partnerHolds = team(master.seat) === team(s) && master.seat !== s;
        if (partnerHolds && master.card.suit === trump && trickPoints(trick, trump!) >= 10) {
          const k = deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned });
          const couldSecure = legal.some((c) =>
            c.suit === trump &&
            strength(c, trump!) > strength(master.card, trump!) &&
            ['J', '9', 'A', 'T', 'K', 'Q', '8', '7']
              .find((r) => !k.played.has(`${r}${trump}` as any)) === c.rank);
          const didSecure = card.suit === trump &&
            strength(card, trump!) > strength(master.card, trump!);
          if (couldSecure && !didSecure) looseTricks++;
        }
      }
      if (trick.cards.length > 0) {
        const master = currentWinner(trick, trump!);
        const partnerHolds = team(master.seat) === team(s) && master.seat !== s;
        if (partnerHolds) {
          const k = deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned });
          const gone = new Set(k.played);
          for (const p of trick.cards) gone.add(p.card.id);
          const order = card.suit === trump
            ? ['J', '9', 'A', 'T', 'K', 'Q', '8', '7']
            : ['A', 'T', 'K', 'Q', 'J', '9', '8', '7'];
          let becomes = false;
          for (const r of order) {
            if (r === card.rank) { becomes = true; break; }
            if (!gone.has(`${r}${card.suit}` as any)) break;
          }
          // Taking the trick over from the partner is deliberate — securing a
          // beatable trick is a good move, not a squandered card.
          const takesOver = card.suit === trump && master.card.suit === trump
            ? strength(card, trump!) > strength(master.card, trump!)
            : card.suit === trump && master.card.suit !== trump;
          // Le cas signalé : un atout qui devient maître, lâché sur le pli du
          // partenaire alors qu'un atout moins fort faisait l'affaire.
          const cheaperTrump = legal.some((c) =>
            c.suit === trump && c.id !== card.id &&
            strength(c, trump!) < strength(card, trump!));
          if (becomes && card.suit === trump && cheaperTrump && !takesOver) squandered++;
        }
      }
      if (trick.cards.length > 0 && trick.cards.length < 3) {
        const k = deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned });
        const master = currentWinner(trick, trump!);
        const partnerHolds = team(master.seat) === team(s) && master.seat !== s;
        const led = trick.cards[0].card.suit;
        const behind: Seat[] = [];
        for (let i = trick.cards.length + 1; i < 4; i++) behind.push(((trick.lead + i) & 3) as Seat);
        // Ten dropped on a trick more likely to be taken from us than kept.
        // Not "an opponent behind showed a void" — that alone is no reason to
        // hold back — but the odds that one of them actually takes it.
        const safety = behind
          .filter((o) => team(o) !== team(s))
          .reduce((odds: number, o) => odds * (1 - k.beatChance(o, master.card, led)), 1);
        // Reprendre le pli de son partenaire est délibéré (voir « pli d'atout
        // laissé filer ») : ce n'est pas une charge.
        const takesOver = card.suit === trump && master.card.suit !== trump
          || (card.suit === trump && master.card.suit === trump
              && strength(card, trump!) > strength(master.card, trump!));
        if (partnerHolds && !takesOver && safety < 0.5 &&
            value(card, trump!) >= 10 &&
            legal.some((c) => value(c, trump!) <= 4)) {
          unsafeLoads++;
        }
      }
      if (card.suit === trump && card.rank === 'J') {
        const potSoFar = trickPoints(trick, trump!);
        const alternatives = legal.filter((c) => !(c.suit === trump && c.rank === 'J'));
        const wouldStillWin = alternatives.some((c) =>
          trick.cards.length > 0 &&
          c.suit === trump &&
          strength(c, trump!) > strength(currentWinner(trick, trump!).card, trump!));
        if (potSoFar < 5 && wouldStillWin && t < 7) wastedJacks++;
      }

      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });
      s = nextSeat(s);
    }

    const winner = currentWinner(trick, trump!);
    trick.winner = winner.seat;
    trick.points = trickPoints(trick, trump!);
    tricks.push(trick);
    lead = winner.seat;
  }

  const score = scoreDeal({ taker, trump: trump!, tricks, beloteSeat, litigePot: 0 });
  takerPoints += score.takerTotal;
  if (score.outcome === 'made') made++;
  else if (score.outcome === 'down') down++;
  else if (score.outcome === 'capot') capots++;
  else litiges++;
}

const pct = (n: number, of: number) => `${((n / of) * 100).toFixed(1)} %`;

console.log(`\n── Auto-affrontement des bots (${DEALS} donnes) ─────────────────\n`);
console.log(`  redonnes            ${pct(redealt, DEALS)}`);
console.log(`  contrats joués      ${taken}`);
console.log(`    remplis           ${pct(made, taken)}`);
console.log(`    chutés            ${pct(down, taken)}`);
console.log(`    capots            ${pct(capots, taken)}`);
console.log(`    litiges           ${pct(litiges, taken)}`);
console.log(`  points moyens du preneur : ${(takerPoints / taken).toFixed(1)} / 162`);
console.log(`\n  Coups absurdes :`);
console.log(`    as ou 10 jeté sous un adversaire maître : ${absurdDiscards} (${(absurdDiscards / taken).toFixed(2)} par donne)`);
console.log(`    valet d'atout gaspillé sur un pli vide  : ${wastedJacks} (${(wastedJacks / taken).toFixed(2)} par donne)`);
console.log(`    atout posé alors que le partenaire tient : ${wastedTrumps} (${(wastedTrumps / taken).toFixed(2)} par donne)`);
console.log(`    entame d'un atout non maître            : ${riskyTrumpLeads} (${(riskyTrumpLeads / taken).toFixed(2)} par donne)`);
console.log(`    pli d'atout du partenaire laissé filer   : ${looseTricks} (${(looseTricks / taken).toFixed(2)} par donne)`);
console.log(`    atout bientôt maître lâché au partenaire : ${squandered} (${(squandered / taken).toFixed(2)} par donne)`);
console.log(`    entame d'un 10 ou d'un as non maître     : ${bigLeads} (${(bigLeads / taken).toFixed(2)} par donne)`);
console.log(`    10 chargé sur un pli mal engagé          : ${unsafeLoads} (${(unsafeLoads / taken).toFixed(2)} par donne)`);
console.log(`    appel du partenaire ignoré               : ${deafCalls} (${(deafCalls / taken).toFixed(2)} par donne)\n`);
