import { roundScore } from '../game/scoring';

console.log('\n── Arrondi à la dizaine ────────────────────────────────────────\n');
for (const [a, b] of [[31, 131], [55, 107], [82, 80], [81, 81], [162, 0], [5, 157], [15, 147]]) {
  console.log(
    `  ${String(a).padStart(3)} / ${String(b).padStart(3)}  →  ` +
    `${String(roundScore(a)).padStart(3)} / ${String(roundScore(b)).padStart(3)}` +
    `   (somme ${roundScore(a) + roundScore(b)})`
  );
}
console.log();
