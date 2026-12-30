// ── Couper son partenaire pour reprendre la main ─────────────────────────────
// rules.ts branche (D) : partenaire maître et main qu'on ne peut pas fournir →
// toute la main redevient jouable, couper devient un CHOIX. follow() ne le fait
// jamais de son propre chef. Cette sonde mesure d'abord l'occasion, avant
// d'écrire quoi que ce soit :
//
//   · à quelle fréquence la position se présente ;
//   · ce que deviennent, plus tard dans la donne, les maîtres qu'on aurait pu
//     encaisser en prenant la main tout de suite.
//
// C'est le second chiffre qui décide : si ces cartes gagnent leur pli de toute
// façon, prendre la main n'achète rien.
//
//     npx ts-node src/dev/ruffprobe.ts

import { Card, CardId, RANKS, Seat, Suit, buildDeck, makeCard, nextSeat, shuffle, strength, team, value } from '../game/cards';
import type { PublicKnowledge } from '../game/knowledge';
import { Trick, beloteHolder, currentWinner, legalMoves, trickPoints } from '../game/rules';
import { chooseBid, chooseCard, deriveKnowledge, isMaster, readSignals } from '../game/bot';

const DEALS = Number(process.env.DEALS ?? 20000);

/**
 * La longueur de la séquence encaissable dans une couleur : combien de cartes
 * du sommet, l'une après l'autre, on tient soi-même. As + dix ne sont jamais
 * maîtres en même temps — le dix le devient quand l'as tombe — donc compter les
 * maîtres à l'instant t rate exactement la position qui nous intéresse.
 */
function runLength(hand: Card[], suit: Suit, knowledge: PublicKnowledge, trump: Suit): number {
  const order = RANKS.slice().sort(
    (a, b) => strength(makeCard(b, suit), trump) - strength(makeCard(a, suit), trump));
  const alive = order.filter((r) => !knowledge.played.has(`${r}${suit}` as CardId));
  const mine  = new Set(hand.filter((c) => c.suit === suit).map((c) => c.rank));
  let run = 0;
  for (const rank of alive) { if (!mine.has(rank)) break; run++; }
  return run;
}

let deals = 0, decisions = 0;
let voidWithPartnerMaster = 0;
let withTrump = 0;
const opp = { one: 0, two: 0, three: 0 };
/** Combien de fois l'occasion s'accompagne d'atouts adverses déjà tombés. */
let oppNoTrump = 0;
/** Ce que le partenaire a fait de la main juste après. */
let partnerLedOurSuit = 0, partnerKeptLead = 0;
/** Devenir des maîtres repérés au moment de l'occasion. */
let tracked = 0, wonLater = 0, ruffed = 0, dumped = 0, lostPoints = 0;

interface Watch { seat: Seat; ids: Set<CardId>; suits: Set<Suit> }

for (let d = 0; d < DEALS; d++) {
  const deck = shuffle(buildDeck());
  const hands: Card[][] = [[], [], [], []];
  const dealer = (d % 4) as Seat;

  let index = 0;
  for (const size of [3, 2]) {
    let s = nextSeat(dealer);
    for (let i = 0; i < 4; i++) { hands[s].push(...deck.slice(index, index + size)); index += size; s = nextSeat(s); }
  }
  const turned = deck[index];
  const stock  = deck.slice(index + 1);

  let trump: Suit | null = null, taker: Seat | null = null;
  for (let round = 1 as 1 | 2; round <= 2 && taker === null; round++) {
    let s = nextSeat(dealer);
    for (let i = 0; i < 4 && taker === null; i++) {
      const choice = chooseBid(hands[s], turned, round as 1 | 2, s === dealer);
      if (choice.action === 'take') { taker = s; trump = choice.suit!; }
      s = nextSeat(s);
    }
  }
  if (taker === null) continue;
  deals++;

  let k = 0; let s0 = nextSeat(dealer);
  for (let i = 0; i < 4; i++) {
    if (s0 === taker) { hands[s0].push(turned, ...stock.slice(k, k + 2)); k += 2; }
    else { hands[s0].push(...stock.slice(k, k + 3)); k += 3; }
    s0 = nextSeat(s0);
  }

  const beloteSeat = beloteHolder(hands.map((h) => h.slice()), trump!);
  const played: Trick[] = [];
  let lead = nextSeat(dealer);
  /** Cartes maîtresses repérées, suivies jusqu'à ce qu'elles tombent. */
  const watching: Watch[] = [];
  /** Occasion repérée, en attente de savoir ce que le pli suivant en a fait. */
  let pending: { suits: Set<Suit>; seat: Seat; alive: boolean } | null = null;

  for (let t = 0; t < 8; t++) {
    const trick: Trick = { lead, cards: [] };

    let s = lead;
    for (let i = 0; i < 4; i++) {
      const legal = legalMoves(hands[s], trick, trump!, s);
      const knowledge = deriveKnowledge({ tricks: played, trick, trump: trump!, hand: hands[s], seat: s, taker, turned });
      const card = chooseCard({
        hand: hands[s], legal, trick, trump: trump!, seat: s,
        taker, trickNumber: t, beloteSeat, knowledge,
        signals: readSignals(played, trick, s, trump!),
      });

      if (trick.cards.length > 0) {
        decisions++;
        const led    = trick.cards[0].card.suit;
        const master = currentWinner(trick, trump!);
        const partnerMaster = team(master.seat) === team(s) && master.seat !== s;
        const voidInLed = !hands[s].some((c) => c.suit === led);

        if (partnerMaster && voidInLed && led !== trump) {
          voidWithPartnerMaster++;
          const trumps = hands[s].filter((c) => c.suit === trump);
          if (trumps.length > 0) {
            withTrump++;
            // La plus longue séquence encaissable, toutes couleurs franches.
            let bestSuit: Suit | null = null;
            let bestRun = 0;
            for (const suit of ['S', 'H', 'D', 'C'] as Suit[]) {
              if (suit === trump) continue;
              const run = runLength(hands[s], suit, knowledge, trump!);
              if (run > bestRun) { bestRun = run; bestSuit = suit; }
            }
            if (bestRun >= 1) opp.one++;
            if (bestRun >= 2) opp.two++;
            if (bestRun >= 3) opp.three++;

            if (bestRun >= 2 && bestSuit) {
              const opponents = ([0, 1, 2, 3] as Seat[]).filter((o) => team(o) !== team(s));
              if (opponents.every((o) => knowledge.hasTrump(o) < 0.05)) oppNoTrump++;
              const run = hands[s].filter((c) => c.suit === bestSuit)
                .sort((a, b) => strength(b, trump!) - strength(a, trump!))
                .slice(0, bestRun);
              watching.push({ seat: s, ids: new Set(run.map((c) => c.id)), suits: new Set([bestSuit]) });
              tracked += run.length;
              pending = { suits: new Set([bestSuit]), seat: s, alive: false };
            }
          }
        }
      }

      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });

      // Première carte du pli : c'est l'entame qui répond à l'occasion repérée
      // au pli précédent. Notre camp avait la main — l'a-t-il rendue à la
      // couleur qu'on tenait ?
      if (trick.cards.length === 1 && pending?.alive) {
        partnerKeptLead++;
        if (pending.suits.has(card.suit)) partnerLedOurSuit++;
        pending = null;
      }

      s = nextSeat(s);
    }

    const winner = currentWinner(trick, trump!);
    // L'occasion ne survit que si notre camp garde effectivement la main.
    if (pending) {
      if (team(winner.seat) === team(pending.seat)) pending.alive = true;
      else pending = null;
    }

    // Devenir des cartes suivies : gagnante, coupée, ou jetée sous l'adversaire.
    for (const w of watching) {
      for (const { seat: cs, card } of trick.cards) {
        if (cs !== w.seat || !w.ids.has(card.id)) continue;
        w.ids.delete(card.id);
        if (winner.seat === cs) wonLater++;
        else if (team(winner.seat) !== team(cs)) {
          lostPoints += value(card, trump!);
          if (winner.card.suit === trump && card.suit !== trump) ruffed++; else dumped++;
        } else wonLater++;   // ramassée par le partenaire : le camp l'a gardée
      }
    }

    trick.winner = winner.seat; trick.points = trickPoints(trick, trump!);
    played.push(trick);
    lead = winner.seat;
  }
}

const per = (n: number) => `${(n / deals).toFixed(3)}/donne`;
const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}%`;
console.log(`donnes jouées                        ${deals}`);
console.log(`décisions en cours de pli            ${decisions}`);
console.log(`  partenaire maître, main coupable   ${voidWithPartnerMaster}  (${per(voidWithPartnerMaster)})`);
console.log(`    dont avec au moins un atout      ${withTrump}  (${per(withTrump)})`);

console.log(`      · séquence encaissable de 1    ${opp.one}  (${per(opp.one)})`);
console.log(`      · séquence encaissable de 2    ${opp.two}  (${per(opp.two)})`);
console.log(`      · séquence encaissable de 3+   ${opp.three}  (${per(opp.three)})`);
console.log(`        dont adversaires sans atout  ${oppNoTrump}  (${pct(oppNoTrump, opp.two)} des occasions à 2+)`);
console.log('');
console.log(`la main est-elle revenue à temps ?`);
console.log(`  le camp a gardé la main            ${partnerKeptLead}`);
console.log(`  et a entamé notre couleur          ${partnerLedOurSuit}  (${pct(partnerLedOurSuit, partnerKeptLead)})`);
console.log('');
console.log(`maîtres suivis (occasions à 2+)      ${tracked}`);
console.log(`  gagnés plus tard par le camp       ${wonLater}  (${pct(wonLater, tracked)})`);
console.log(`  coupés par l'adversaire            ${ruffed}  (${pct(ruffed, tracked)})`);
console.log(`  perdus autrement                   ${dumped}  (${pct(dumped, tracked)})`);
console.log(`  points laissés à l'adversaire      ${lostPoints}  (${(lostPoints / deals).toFixed(2)}/donne)`);
