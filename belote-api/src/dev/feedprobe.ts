// ── Que fait vraiment tomber une entame d'atout ? ────────────────────────────
// Le raisonnement à vérifier : entamer la dame plutôt que le 7 force le voisin
// à monter avec un gros atout (10, as, 9, valet), parce qu'il ne peut plus
// mettre le 8. On rejoue donc le même pli deux fois — une fois entamé petit,
// une fois entamé fort — et on regarde ce qui tombe.
//
//     npx ts-node src/dev/feedprobe.ts

import { Card, Seat, Suit, buildDeck, nextSeat, shuffle, strength, team, value } from '../game/cards';
import { Trick, currentWinner, legalMoves, beloteHolder, trickPoints } from '../game/rules';
import { chooseBid, chooseCard, readSignals } from '../game/bot';
import { deriveKnowledge } from '../game/knowledge';

process.env.BOT_TIEBREAK = 'first';
const DEALS = Number(process.env.DEALS ?? 20000);

interface Tally { n: number; bigFell: number; ourTrick: number; points: number; ourTrump: number }
const small: Tally = { n: 0, bigFell: 0, ourTrick: 0, points: 0, ourTrump: 0 };
const strong: Tally = { n: 0, bigFell: 0, ourTrick: 0, points: 0, ourTrump: 0 };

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
  const beloteSeat = beloteHolder(hands.map((h) => h.slice()), trump!);

  const tricks: Trick[] = [];
  let lead = nextSeat(dealer);

  for (let t = 0; t < 8; t++) {
    // ── La sonde : le siège qui entame a-t-il son partenaire comme preneur ? ──
    const me = lead;
    const partner = ((me + 2) & 3) as Seat;
    const myTrumps = hands[me].filter((c) => c.suit === trump).sort(
      (a, b) => strength(b, trump!) - strength(a, trump!));
    const cheap = myTrumps.filter((c) => value(c, trump!) <= 4);

    if (taker === partner && myTrumps.length >= 2 && cheap.length > 0
        && cheap[0].id !== myTrumps[myTrumps.length - 1].id) {
      for (const [card, tally] of [[myTrumps[myTrumps.length - 1], small], [cheap[0], strong]] as [Card, Tally][]) {
        // On rejoue le pli entier sur des copies, avec les mêmes bots.
        const copy = hands.map((h) => h.slice());
        const probe: Trick = { lead: me, cards: [{ seat: me, card }] };
        copy[me] = copy[me].filter((c) => c.id !== card.id);
        let s = nextSeat(me);
        for (let i = 0; i < 3; i++) {
          const legal = legalMoves(copy[s], probe, trump!, s);
          const played = chooseCard({
            hand: copy[s], legal, trick: probe, trump: trump!, seat: s, taker,
            trickNumber: t, beloteSeat,
            knowledge: deriveKnowledge({ tricks, trick: probe, trump: trump!, hand: copy[s], seat: s, taker, turned }),
            signals: readSignals(tricks, probe, s, trump!),
          });
          copy[s] = copy[s].filter((c) => c.id !== played.id);
          probe.cards.push({ seat: s, card: played });
          s = nextSeat(s);
        }
        const winner = currentWinner(probe, trump!);
        tally.n++;
        // Un gros atout lâché par un ADVERSAIRE, c'est ce qu'on cherche à extraire.
        if (probe.cards.some((p) => team(p.seat) !== team(me) && p.card.suit === trump
            && value(p.card, trump!) >= 10)) tally.bigFell++;
        if (team(winner.seat) === team(me)) { tally.ourTrick++; tally.points += trickPoints(probe, trump!); }
        // Atouts que NOTRE camp a dû dépenser sur ce pli.
        tally.ourTrump += probe.cards.filter((p) => team(p.seat) === team(me) && p.card.suit === trump).length;
      }
    }

    const trick: Trick = { lead, cards: [] };
    let s = lead;
    for (let i = 0; i < 4; i++) {
      const legal = legalMoves(hands[s], trick, trump!, s);
      const card = chooseCard({
        hand: hands[s], legal, trick, trump: trump!, seat: s, taker, trickNumber: t, beloteSeat,
        knowledge: deriveKnowledge({ tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned }),
        signals: readSignals(tricks, trick, s, trump!),
      });
      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });
      s = nextSeat(s);
    }
    const winner = currentWinner(trick, trump!);
    trick.winner = winner.seat; trick.points = trickPoints(trick, trump!);
    tricks.push(trick); lead = winner.seat;
  }
}

const show = (name: string, t: Tally) => {
  console.log(`  ${name.padEnd(24)} ${(t.bigFell / t.n * 100).toFixed(1).padStart(5)} %   `
    + `${(t.ourTrick / t.n * 100).toFixed(1).padStart(5)} %   `
    + `${(t.points / t.n).toFixed(2).padStart(6)}   ${(t.ourTrump / t.n).toFixed(2)}`);
};
console.log(`\n── Le même pli, entamé petit ou fort (${small.n} positions) ──\n`);
console.log(`                           gros atout   pli pour    points   atouts`);
console.log(`                           adverse tombé  nous     gagnés   dépensés`);
show('entame du plus petit', small);
show('entame R ou D', strong);
console.log();
