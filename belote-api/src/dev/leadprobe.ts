// ── Why does a bot ever open with a ten? ─────────────────────────────────────
// lead() refuses to open with a big card that is not master, so every such lead
// comes out of one of the branches that run BEFORE that guard. This replays
// deals bot-against-bot, catches each one and attributes it to a branch.
//
//     npx ts-node src/dev/leadprobe.ts

import { Card, Seat, Suit, buildDeck, nextSeat, shuffle, team, value } from '../game/cards';
import { Trick, beloteHolder, currentWinner, legalMoves, trickPoints } from '../game/rules';
import { chooseBid, chooseCard, deriveKnowledge, isMaster, readSignals } from '../game/bot';

const DEALS = Number(process.env.DEALS ?? 20000);

let leads = 0, bigLeads = 0;
let viaCall = 0, viaForced = 0, viaOther = 0;
const samples: string[] = [];
/** Per branch: how the trick it opened actually finished. */
const tally = {
  call:   { n: 0, lost: 0, given: 0, byTrick: new Array(8).fill(0), hadTrump: 0, bare: 0 },
  forced: { n: 0, lost: 0, given: 0, byTrick: new Array(8).fill(0), hadTrump: 0, bare: 0 },
};
/** Marks the trick currently being opened, so the outcome can be attributed. */
let pending: { branch: 'call' | 'forced'; card: Card; seat: Seat; trick: number } | null = null;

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
      const signals = readSignals(played, trick, s, trump!);
      const card = chooseCard({
        hand: hands[s], legal, trick, trump: trump!, seat: s,
        taker, trickNumber: t, beloteSeat, knowledge, signals,
      });

      if (trick.cards.length === 0) {
        leads++;
        const big = card.suit !== trump && !isMaster(card, knowledge, trump!)
          && value(card, trump!) >= 4;
        if (big) {
          bigLeads++;
          // The guard at the bottom of lead() only lets a big card through when
          // there was no modest one to prefer.
          const plain = legal.filter((c) => c.suit !== trump);
          const pool  = plain.length > 0 ? plain : legal;
          const forced = !pool.some((c) => isMaster(c, knowledge, trump!) || value(c, trump!) < 4);

          const branch = signals.wanted.includes(card.suit) ? 'call'
            : forced ? 'forced' : null;
          if (branch) {
            if (branch === 'call') viaCall++; else viaForced++;
            const row = tally[branch];
            row.n++;
            row.byTrick[t]++;
            // Was a small trump available instead of feeding the opponents?
            if (legal.some((c) => c.suit === trump && value(c, trump!) < 4)) row.hadTrump++;
            // Was the card led the bot's only one in that suit?
            if (hands[s].filter((c) => c.suit === card.suit).length === 1) row.bare++;
            pending = { branch, card, seat: s, trick: t };
          } else {
            viaOther++;
            if (samples.length < 6) {
              samples.push(`  donne ${d} pli ${t + 1} · siège ${s}${s === taker ? ' (preneur)' : ''}` +
                ` · ${card.id} atout ${trump} · main ${hands[s].map((c) => c.id).join(' ')}`);
            }
          }
        }
      }

      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });
      s = nextSeat(s);
    }

    const winner = currentWinner(trick, trump!);
    if (pending) {
      const row = tally[pending.branch];
      if (team(winner.seat) !== team(pending.seat)) {
        row.lost++;
        row.given += trickPoints(trick, trump!);
      }
      pending = null;
    }

    trick.winner = winner.seat;
    trick.points = trickPoints(trick, trump!);
    played.push(trick);
    lead = winner.seat;
  }
}

const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(2)}%`;
console.log(`entames                 ${leads}`);
console.log(`dont grosse non-maître  ${bigLeads}  (${pct(bigLeads, leads)})`);
console.log(`  · appel du partenaire ${viaCall}  (${pct(viaCall, bigLeads)})`);
console.log(`  · main forcée         ${viaForced}  (${pct(viaForced, bigLeads)})`);
console.log(`  · autre               ${viaOther}  (${pct(viaOther, bigLeads)})`);
if (samples.length) console.log(samples.join('\n'));

console.log('');
for (const [name, row] of Object.entries(tally)) {
  const label = name === 'call' ? 'appel du partenaire' : 'main forcée      ';
  console.log(`${label}  pli perdu ${pct(row.lost, row.n)}` +
    ` · ${(row.given / row.n).toFixed(1)} pts offerts par entame` +
    ` · un petit atout était jouable ${pct(row.hadTrump, row.n)}` +
    ` · carte seule dans la couleur ${pct(row.bare, row.n)}`);
  console.log(`                     par pli  ${row.byTrick.map((n: number, i: number) => `${i + 1}:${pct(n, row.n)}`).join('  ')}`);
}
