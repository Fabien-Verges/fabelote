// Sweeps candidate bidding thresholds and reports the resulting redeal rate.
//     npx ts-node src/dev/bidsweep.ts

import { Card, SUITS, buildDeck, nextSeat, shuffle, Seat } from '../game/cards';
import { evaluate, viable } from '../game/bot';

const DEALS = 8000;

const deals: { hands: Card[][]; turned: Card }[] = [];
for (let d = 0; d < DEALS; d++) {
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
  deals.push({ hands, turned: deck[index] });
}

function simulate(r1: number, r2: number, last: number) {
  let takenR1 = 0, takenR2 = 0, redeals = 0;
  for (const { hands, turned } of deals) {
    let taken = false;
    for (let seat = 0; seat < 4 && !taken; seat++) {
      const hand = [...hands[seat], turned];
      const bar = seat === 3 ? last : r1;
      if (evaluate(hand, turned.suit) >= bar && viable(hand, turned.suit)) { taken = true; takenR1++; }
    }
    for (let seat = 0; seat < 4 && !taken; seat++) {
      const hand = [...hands[seat], turned];
      const best = SUITS.filter((s) => s !== turned.suit)
        .map((suit) => ({ suit, score: evaluate(hand, suit) }))
        .sort((a, b) => b.score - a.score)[0];
      const bar = seat === 3 ? last : r2;
      if (best.score >= bar && viable(hand, best.suit)) { taken = true; takenR2++; }
    }
    if (!taken) redeals++;
  }
  return { r1, r2, last, takenR1, takenR2, redeals };
}

console.log(`\n── Balayage des seuils (${DEALS} donnes) ────────────────────────\n`);
console.log('   R1   R2 dern.   prise T1   prise T2   REDONNE');
for (const r1 of [30, 33, 36, 39, 42]) {
  for (const r2 of [r1 + 1]) {
    for (const last of [r1 - 5, r1 - 8]) {
      const s = simulate(r1, r2, last);
      const p = (n: number) => `${((n / DEALS) * 100).toFixed(1)}%`.padStart(7);
      const flag = s.redeals / DEALS <= 0.08 ? ' ✓' : '';
      console.log(`  ${String(r1).padStart(3)}  ${String(r2).padStart(3)}  ${String(last).padStart(3)}   ${p(s.takenR1)}    ${p(s.takenR2)}   ${p(s.redeals)}${flag}`);
    }
  }
}
console.log();
