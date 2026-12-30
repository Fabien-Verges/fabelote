// Ce que la prise dit publiquement de la main du preneur.
import { Card, Seat, Suit, buildDeck, nextSeat, shuffle } from '../game/cards';
import { chooseBid } from '../game/bot';

const DEALS = 60000;
let taken = 0;
const has: Record<string, number> = { J: 0, '9': 0, A: 0, T: 0, K: 0, Q: 0, '8': 0, '7': 0 };
let trumpCount = 0;

for (let d = 0; d < DEALS; d++) {
  const deck = shuffle(buildDeck());
  const hands: Card[][] = [[], [], [], []];
  const dealer = (d % 4) as Seat;
  let index = 0;
  for (const size of [3, 2]) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4; i++) { hands[seat].push(...deck.slice(index, index + size)); index += size; seat = nextSeat(seat); }
  }
  const turned = deck[index];
  const stock = deck.slice(index + 1);

  let trump: Suit | null = null, taker: Seat | null = null;
  for (let round = 1 as 1 | 2; round <= 2 && taker === null; round++) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4 && taker === null; i++) {
      const choice = chooseBid(hands[seat], turned, round as 1 | 2, seat === dealer);
      if (choice.action === 'take') { taker = seat; trump = choice.suit!; }
      seat = nextSeat(seat);
    }
  }
  if (taker === null) continue;

  let k = 0; let seat = nextSeat(dealer);
  for (let i = 0; i < 4; i++) {
    if (seat === taker) { hands[seat].push(turned, ...stock.slice(k, k + 2)); k += 2; }
    else { hands[seat].push(...stock.slice(k, k + 3)); k += 3; }
    seat = nextSeat(seat);
  }

  taken++;
  const mine = hands[taker].filter((c) => c.suit === trump);
  trumpCount += mine.length;
  for (const rank of Object.keys(has)) if (mine.some((c) => c.rank === rank)) has[rank]++;
}

console.log(`\n── Ce que « il a pris » prouve, sur ${taken} prises ──\n`);
console.log(`  atouts en main, en moyenne : ${(trumpCount / taken).toFixed(2)} sur 8`);
console.log(`  un joueur au hasard en aurait : 2.00\n`);
for (const rank of ['J', '9', 'A', 'T', 'K', 'Q', '8', '7']) {
  const p = has[rank] / taken;
  console.log(`  ${rank.padEnd(2)} d'atout : ${(p * 100).toFixed(1).padStart(5)} %   (hasard : 25.0 %)   rapport ×${(p / 0.25).toFixed(2)}`);
}
console.log();
