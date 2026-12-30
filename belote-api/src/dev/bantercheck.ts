// ── Bot banter frequency ─────────────────────────────────────────────────────
// The bots' own reactions are meant to be a garnish. This plays whole deals
// bot-against-bot and counts how many faces actually come out, so "de temps en
// temps" is a measured claim and not a hope.
//
//     npx ts-node src/dev/bantercheck.ts
//
// The clock is simulated: four bots deliberating (T_BOT_MIN..T_BOT_MAX each),
// the pause on the finished trick, and the recap at the end of the deal. That
// is what the per-seat cooldown is actually competing against.

import { Card, Seat, buildDeck, nextSeat, shuffle, Suit } from '../game/cards';
import { Trick, beloteHolder, currentWinner, legalMoves, trickPoints } from '../game/rules';
import { chooseBid, chooseCard, deriveKnowledge, readSignals } from '../game/bot';
import { cuesFor } from '../game/banter';
import { BANTER_MAX, T_BANTER_COOLDOWN, T_BOT_MAX, T_BOT_MIN, T_TRICK_END, REACTIONS } from '../config';
import type { GameEvent } from '../game/deal';
import { randomInt } from 'crypto';

const DEALS = Number(process.env.DEALS ?? 4000);
const AVG_THINK = (T_BOT_MIN + T_BOT_MAX) / 2;
/**
 * Le temps qu'une table passe sur un récapitulatif. Le serveur n'en garde plus
 * de minuterie — on n'y passe à la donne suivante que quand tout le monde a
 * cliqué — mais l'horloge simulée d'ici a besoin d'un ordre de grandeur : sans
 * lui, deux donnes se suivraient sans intervalle et le refroidissement des
 * mimiques ne voudrait plus rien dire.
 */
const T_RECAP = 30_000;

let faces = 0;
let dealsWithNone = 0;
const perKind: Record<string, number> = Object.fromEntries(REACTIONS.map((r) => [r, 0]));
let tricks = 0, cued = 0;

// One long evening rather than 4000 unrelated tables: the cooldown only means
// something if the clock carries over from one deal to the next.
let now = 0;
const lastSpoke: number[] = [-Infinity, -Infinity, -Infinity, -Infinity];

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
  now += 12_000;                            // deal, turned card, bidding
  if (taker === null) continue;

  let k = 0;
  let seat = nextSeat(dealer);
  for (let i = 0; i < 4; i++) {
    if (seat === taker) { hands[seat].push(turned, ...stock.slice(k, k + 2)); k += 2; }
    else { hands[seat].push(...stock.slice(k, k + 3)); k += 3; }
    seat = nextSeat(seat);
  }

  const beloteSeat = beloteHolder(hands.map((h) => h.slice()), trump!);
  const played: Trick[] = [];
  let lead = nextSeat(dealer);
  let spokeThisDeal = 0;

  for (let t = 0; t < 8; t++) {
    const trick: Trick = { lead, cards: [] };
    let s = lead;
    for (let i = 0; i < 4; i++) {
      const legal = legalMoves(hands[s], trick, trump!, s);
      const card = chooseCard({
        hand: hands[s], legal, trick, trump: trump!, seat: s,
        taker, trickNumber: t, beloteSeat,
        knowledge: deriveKnowledge({ tricks: played, trick, trump: trump!, hand: hands[s], seat: s, taker, turned }),
        signals: readSignals(played, trick, s, trump!),
      });
      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });
      s = nextSeat(s);
      now += AVG_THINK;
    }

    const winner = currentWinner(trick, trump!);
    trick.winner = winner.seat;
    trick.points = trickPoints(trick, trump!);
    played.push(trick);
    tricks++;

    const event: GameEvent = {
      t: 'trickEnd',
      winner: winner.seat,
      points: trick.points,
      cards: trick.cards.map((c) => ({ seat: c.seat, card: c.card })),
    };

    // Exactly what engine.ts does with the cues, on the simulated clock.
    const cues = cuesFor([event], trump, () => true);
    if (cues.length > 0) cued++;
    let out = 0;
    for (const cue of cues) {
      if (out >= BANTER_MAX) break;
      if (randomInt(10_000) >= Math.round(cue.chance * 10_000)) continue;
      if (now - lastSpoke[cue.seat] < T_BANTER_COOLDOWN) continue;
      lastSpoke[cue.seat] = now;
      out++;
      faces++;
      spokeThisDeal++;
      perKind[cue.kind]++;
    }

    lead = winner.seat;
    now += T_TRICK_END;
  }

  if (spokeThisDeal === 0) dealsWithNone++;
  now += T_RECAP;
}

const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}%`;
console.log(`donnes jouées      ${DEALS}`);
console.log(`plis               ${tricks}, dont ${pct(cued, tricks)} avec au moins un motif`);
console.log(`faces envoyées     ${faces}  (${(faces / DEALS).toFixed(2)} par donne)`);
console.log(`donnes silencieuses ${pct(dealsWithNone, DEALS)}`);
console.log(`répartition        ${REACTIONS.map((r) => `${r} ${perKind[r]}`).join('   ')}`);
