// ── Amener les atouts au bout, puis encaisser sa longue ──────────────────────
// Deux questions, dans cet ordre, parce que la seconde ne sert à rien si la
// première tombe mal :
//
//   1. Quand les adversaires n'ont réellement plus d'atout, le bot le SAIT-il ?
//      Toute la technique repose là-dessus : encaisser une longue n'est sûr que
//      si l'on est certain de ne pas se faire couper. Si la déduction n'arrive
//      pas, aucune politique de jeu ne peut l'exploiter.
//   2. Qui tire les atouts ? lead() ne le fait que pour le PRENEUR
//      (`isTaker && ...`). Un défenseur avec le 45 ne les tire jamais.
//
// La vérité terrain est lue dans les mains réelles — le bot, lui, n'a que sa
// connaissance publique. L'écart entre les deux est la mesure.
//
//     npx ts-node src/dev/drawprobe.ts

import { Card, CardId, RANKS, Seat, Suit, buildDeck, makeCard, nextSeat, shuffle, strength, team } from '../game/cards';
import type { PublicKnowledge } from '../game/knowledge';

/** Cartes tenues depuis le sommet de ce qui reste dans la couleur. */
function cashableRun(hand: Card[], suit: Suit, knowledge: PublicKnowledge, trump: Suit): number {
  const order = RANKS.slice().sort(
    (a, b) => strength(makeCard(b, suit), trump) - strength(makeCard(a, suit), trump));
  const mine = new Set(hand.filter((c) => c.suit === suit).map((c) => c.rank));
  let run = 0;
  for (const rank of order) {
    if (knowledge.played.has(`${rank}${suit}` as CardId)) continue;
    if (!mine.has(rank)) break;
    run++;
  }
  return run;
}
import { Trick, beloteHolder, currentWinner, legalMoves, trickPoints } from '../game/rules';
import { chooseBid, chooseCard, deriveKnowledge, isMaster, readSignals } from '../game/bot';

const DEALS = Number(process.env.DEALS ?? 20000);

let deals = 0, leads = 0;
/** Vérité terrain : les deux adversaires sont sans atout. */
let trulyGone = 0;
/** Ce que la connaissance publique en dit. */
let known05 = 0, known20 = 0, known50 = 0;
/** Fausses alertes : le bot croit les atouts tombés alors qu'il en reste. */
let falseGone = 0;
/** Occasion de tirer : maître d'atout en main, adversaires encore fournis. */
let drawChance = 0, drawChanceTaker = 0, drawChanceDefender = 0;
let defenderLedTrump = 0, takerLedTrump = 0;
/** Occasion complète « 45 + longue » : maître d'atout ET séquence encaissable. */
let fullPattern = 0, fullPatternDefender = 0;
/** Atouts adverses tombés, longue en main : le bot l'entame-t-il ? */
let cashChance = 0, cashLed = 0;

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

      if (trick.cards.length === 0) {
        leads++;
        const opponents = ([0, 1, 2, 3] as Seat[]).filter((o) => team(o) !== team(s));
        const realOppTrumps = opponents.reduce<number>(
          (n, o) => n + hands[o].filter((c) => c.suit === trump).length, 0);
        const belief = Math.max(...opponents.map((o) => knowledge.hasTrump(o)));

        if (realOppTrumps === 0) {
          trulyGone++;
          if (belief < 0.05) known05++;
          if (belief < 0.20) known20++;
          if (belief < 0.50) known50++;
        } else if (belief < 0.05) {
          falseGone++;
        }

        // Atouts adverses tombés et longue en main : est-ce qu'il l'amène ?
        if (realOppTrumps === 0) {
          let bestSuit: Suit | null = null, bestRun = 0;
          for (const suit of ['S', 'H', 'D', 'C'] as Suit[]) {
            if (suit === trump) continue;
            const run = cashableRun(hands[s], suit, knowledge, trump!);
            if (run > bestRun) { bestRun = run; bestSuit = suit; }
          }
          if (bestRun >= 2 && bestSuit) {
            cashChance++;
            if (card.suit === bestSuit) cashLed++;
          }
        }

        // Occasion de tirer : on tient le maître d'atout, il en reste dehors.
        const myTrumps = hands[s].filter((c) => c.suit === trump);
        const top = myTrumps.slice().sort((a, b) => strength(b, trump!) - strength(a, trump!))[0];
        if (top && myTrumps.length >= 2 && realOppTrumps > 0 && isMaster(top, knowledge, trump!)) {
          drawChance++;
          if (s === taker) { drawChanceTaker++; if (card.suit === trump) takerLedTrump++; }
          else { drawChanceDefender++; if (card.suit === trump) defenderLedTrump++; }

          // Le motif complet : le 45 en main ET une longue à encaisser derrière.
          const hasRun = (['S', 'H', 'D', 'C'] as Suit[]).some((suit) => {
            if (suit === trump) return false;
            const mine = hands[s].filter((c) => c.suit === suit);
            return mine.filter((c) => isMaster(c, knowledge, trump!)).length >= 1 && mine.length >= 2;
          });
          if (hasRun) { fullPattern++; if (s !== taker) fullPatternDefender++; }
        }
      }

      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });
      s = nextSeat(s);
    }

    const winner = currentWinner(trick, trump!);
    trick.winner = winner.seat; trick.points = trickPoints(trick, trump!);
    played.push(trick);
    lead = winner.seat;
  }
}

const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}%`;
const per = (n: number) => `${(n / deals).toFixed(3)}/donne`;

console.log(`donnes ${deals} · entames ${leads}\n`);
console.log(`── 1. Le bot sait-il que les atouts adverses sont tombés ? ──`);
console.log(`  entames où c'est réellement le cas   ${trulyGone}  (${per(trulyGone)}, ${pct(trulyGone, leads)} des entames)`);
console.log(`    la connaissance le donne à <5%     ${known05}  (${pct(known05, trulyGone)})`);
console.log(`    ...à <20%                          ${known20}  (${pct(known20, trulyGone)})`);
console.log(`    ...à <50%                          ${known50}  (${pct(known50, trulyGone)})`);
console.log(`  fausses alertes (<5% alors qu'il en reste) ${falseGone}\n`);
console.log(`── 2. Qui tire les atouts ? ──`);
console.log(`  maître d'atout en main, adversaires fournis  ${drawChance}  (${per(drawChance)})`);
console.log(`    preneur                                    ${drawChanceTaker}, entame atout ${pct(takerLedTrump, drawChanceTaker)}`);
console.log(`    défenseur                                  ${drawChanceDefender}, entame atout ${pct(defenderLedTrump, drawChanceDefender)}`);
console.log(`  motif complet « 45 + longue »                ${fullPattern}  (${per(fullPattern)})`);
console.log(`    dont en défense                            ${fullPatternDefender}  (${pct(fullPatternDefender, fullPattern)})`);
console.log('');
console.log(`── 3. Une fois les atouts tombés, amène-t-il sa longue ? ──`);
console.log(`  entames avec séquence ≥ 2 et adversaires sans atout  ${cashChance}  (${per(cashChance)})`);
console.log(`    il entame effectivement cette couleur              ${cashLed}  (${pct(cashLed, cashChance)})`);
