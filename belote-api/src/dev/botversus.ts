// Head-to-head: the current bot against the previous one, on identical deals
// played twice with the seats swapped, so the luck of the cards cancels out.
import { Card, Seat, Suit, Team, buildDeck, nextSeat, team } from '../game/cards';
import { Trick, currentWinner, legalMoves, beloteHolder, trickPoints } from '../game/rules';
import { scoreDeal } from '../game/scoring';
import { chooseBid, chooseCard, deriveKnowledge, readSignals } from '../game/bot';
import * as legacy from './bot-v1';
import { appendFileSync, writeFileSync } from 'fs';

const DEALS = Number(process.env.DEALS ?? 20000);

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dump = process.env.DUMP;
const lines: string[] = [];
let diff = 0, boardDiff = 0, played = 0, madeNew = 0, takenNew = 0, madeOld = 0, takenOld = 0;
const each: number[] = [];

for (let d = 0; d < DEALS; d++) {
  const rand = rng(d + 1);
  const deck = buildDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  const dealer = (d % 4) as Seat;
  const dealt: Card[][] = [[], [], [], []];
  let index = 0;
  for (const size of [3, 2]) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4; i++) { dealt[seat].push(...deck.slice(index, index + size)); index += size; seat = nextSeat(seat); }
  }
  const turned = deck[index];
  const stock = deck.slice(index + 1);

  // Bidding is identical in both bots, so it is settled once and reused.
  let trump: Suit | null = null, taker: Seat | null = null;
  for (let round = 1 as 1 | 2; round <= 2 && taker === null; round++) {
    let seat = nextSeat(dealer);
    for (let i = 0; i < 4 && taker === null; i++) {
      const choice = chooseBid(dealt[seat], turned, round as 1 | 2, seat === dealer);
      if (choice.action === 'take') { taker = seat; trump = choice.suit!; }
      seat = nextSeat(seat);
    }
  }
  if (taker === null) continue;
  played++;

  let pairPoints = 0, pairBoard = 0;
  for (const newTeam of [0, 1] as Team[]) {
    const hands = dealt.map((h) => h.slice());
    let k = 0; let seat = nextSeat(dealer);
    for (let i = 0; i < 4; i++) {
      if (seat === taker) { hands[seat].push(turned, ...stock.slice(k, k + 2)); k += 2; }
      else { hands[seat].push(...stock.slice(k, k + 3)); k += 3; }
      seat = nextSeat(seat);
    }
    const beloteSeat = beloteHolder(hands.map((h) => h.slice()), trump!);

    const tricks: Trick[] = [];
    let lead = nextSeat(dealer);
    for (let t = 0; t < 8; t++) {
      const trick: Trick = { lead, cards: [] };
      let s = lead;
      for (let i = 0; i < 4; i++) {
        const legal = legalMoves(hands[s], trick, trump!, s);
        const base = { hand: hands[s], legal, trick, trump: trump!, seat: s,
          taker, trickNumber: t, beloteSeat };
        const card = team(s) === newTeam
          ? chooseCard({ ...base, signals: readSignals(tricks, trick, s, trump!),
              knowledge: deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s],
                seat: s, taker, turned }) })
          : legacy.chooseCard({ ...base, isTaker: s === taker, knowledge: legacy.deriveKnowledge(tricks, trick, trump!, hands[s]) as any,
              partnerCall: legacy.partnerCallOf(tricks, s, trump!) });
        hands[s] = hands[s].filter((c) => c.id !== card.id);
        trick.cards.push({ seat: s, card });
        s = nextSeat(s);
      }
      const winner = currentWinner(trick, trump!);
      trick.winner = winner.seat; trick.points = trickPoints(trick, trump!);
      tricks.push(trick); lead = winner.seat;
    }

    const score = scoreDeal({ taker, trump: trump!, tricks, beloteSeat, litigePot: 0 });
    pairPoints += score.cardPoints[newTeam] - score.cardPoints[(1 - newTeam) as Team];
    pairBoard  += score.awarded[newTeam] - score.awarded[(1 - newTeam) as Team];
    if (team(taker) === newTeam) { takenNew++; if (score.outcome !== 'down') madeNew++; }
    else { takenOld++; if (score.outcome !== 'down') madeOld++; }
  }
  // The two mirrors of one deal are a single paired observation: the luck of
  // the cards is identical in both, so it cancels instead of adding noise.
  diff += pairPoints; boardDiff += pairBoard; each.push(pairPoints / 2);
  if (dump) lines.push(`${d} ${pairPoints / 2}`);
}

if (dump) writeFileSync(dump, lines.join('\n') + '\n');

const n = each.length;
const mean = diff / (2 * n);
const sd = Math.sqrt(each.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
const se = sd / Math.sqrt(n);

console.log(`\n── Nouveau bot contre l'ancien — ${played} donnes jouées en miroir ──\n`);
console.log(`  écart aux points : ${mean >= 0 ? '+' : ''}${mean.toFixed(2)} pts  (± ${(1.96 * se).toFixed(2)} à 95 %)`);
console.log(`  écart tableau    : ${(boardDiff / (2 * n)).toFixed(2)} pts par donne`);
console.log(`  contrats nouveau : ${takenNew} remplis ${((madeNew / takenNew) * 100).toFixed(1)} %`);
console.log(`  contrats ancien  : ${takenOld} remplis ${((madeOld / takenOld) * 100).toFixed(1)} %\n`);
