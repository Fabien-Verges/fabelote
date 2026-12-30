// ── Bidding calibration ──────────────────────────────────────────────────────
// The thresholds in bot.ts decide how often a deal is actually played rather
// than thrown in. Too high and the table redeals for ever; too low and bots take
// hopeless contracts. This measures both, over many random deals.
//
//     npx ts-node src/dev/bidcheck.ts

import { Card, SUITS, Suit, buildDeck, nextSeat, shuffle, Seat } from '../game/cards';
import { chooseBid, evaluate } from '../game/bot';

const DEALS = 20000;

function dealHands(): { hands: Card[][]; turned: Card } {
  const deck = shuffle(buildDeck());
  const hands: Card[][] = [[], [], [], []];
  let index = 0;
  for (const size of [3, 2]) {
    let seat: Seat = 1;
    for (let i = 0; i < 4; i++) {
      hands[seat].push(...deck.slice(index, index + size));
      index += size;
      seat = nextSeat(seat);
    }
  }
  return { hands, turned: deck[index] };
}

const scoresR1: number[] = [];
const scoresR2: number[] = [];
let takenR1 = 0, takenR2 = 0, redeals = 0;
let takenSuit: Record<string, number> = { S: 0, H: 0, D: 0, C: 0 };

for (let d = 0; d < DEALS; d++) {
  const { hands, turned } = dealHands();

  for (const hand of hands) scoresR1.push(evaluate([...hand, turned], turned.suit));
  for (const hand of hands) {
    const best = SUITS.filter((s) => s !== turned.suit)
      .map((s) => evaluate([...hand, turned], s))
      .sort((a, b) => b - a)[0];
    scoresR2.push(best);
  }

  // Simulate the two bidding rounds exactly as the engine drives them.
  let taken = false;
  for (let seat = 0; seat < 4 && !taken; seat++) {
    const choice = chooseBid(hands[seat], turned, 1, seat === 3);
    if (choice.action === 'take') { taken = true; takenR1++; takenSuit[turned.suit]++; }
  }
  if (!taken) {
    for (let seat = 0; seat < 4 && !taken; seat++) {
      const choice = chooseBid(hands[seat], turned, 2, seat === 3);
      if (choice.action === 'take') { taken = true; takenR2++; takenSuit[choice.suit!]++; }
    }
  }
  if (!taken) redeals++;
}

const pct = (n: number) => `${((n / DEALS) * 100).toFixed(1)} %`;
const quantile = (list: number[], q: number) => {
  const sorted = list.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * q)];
};

console.log(`\n── Calibration des enchères (${DEALS} donnes) ───────────────────\n`);
console.log('Évaluation d\'une main de 5 cartes + la retourne :');
for (const [label, list] of [['tour 1 (couleur imposée)', scoresR1], ['tour 2 (meilleure couleur)', scoresR2]] as const) {
  console.log(
    `  ${label.padEnd(28)} médiane ${quantile(list, 0.5).toString().padStart(3)} · ` +
    `p75 ${quantile(list, 0.75).toString().padStart(3)} · ` +
    `p90 ${quantile(list, 0.9).toString().padStart(3)} · ` +
    `p99 ${quantile(list, 0.99).toString().padStart(3)} · max ${Math.max(...list)}`
  );
}

console.log(`\nIssue des enchères :`);
console.log(`  prise au tour 1 : ${pct(takenR1)}`);
console.log(`  prise au tour 2 : ${pct(takenR2)}`);
console.log(`  REDONNE         : ${pct(redeals)}   ← doit rester marginal`);
console.log(`\nCouleurs prises : ${Object.entries(takenSuit).map(([s, n]) => `${s} ${pct(n)}`).join(' · ')}\n`);
