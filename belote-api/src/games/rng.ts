// ── Chance ───────────────────────────────────────────────────────────────────
// One door for every roll a game module makes, so a replay harness has one
// thing to hold still. It wraps crypto.randomInt rather than Math.random: a
// shuffle is the one place in a card game where a weak generator is felt.

import { randomInt } from 'crypto';

/** random(n) → [0,n) ; random(lo,hi) → [lo,hi) */
export function random(a: number, b?: number): number {
  return b === undefined ? randomInt(a) : randomInt(a, b);
}
