// ── Vérification du modèle de croyance ───────────────────────────────────────
// Le bot déduit des probabilités sur les mains qu'il ne voit pas. Ce banc les
// confronte aux mains réelles — que lui seul connaît, en tant que juge — et
// vérifie trois choses :
//
//   1. sûreté   : une probabilité de 0 doit être une preuve, jamais une
//                 supposition. Exclure une carte que le joueur détient est le
//                 bug grave : le bot jouerait sur une certitude fausse.
//   2. cohérence: chaque carte inconnue est dans exactement une main, et chaque
//                 main contient exactement le nombre de cartes qui lui reste.
//   3. calibrage: les cartes annoncées à 30 % doivent s'y trouver environ 30 %
//                 du temps. Une probabilité mal calibrée est pire qu'aucune.
//
//     npx ts-node src/dev/knowcheck.ts

import { Card, Seat, Suit, buildDeck, nextSeat, parseCard, shuffle, team } from '../game/cards';
import { Trick, currentWinner, legalMoves, beloteHolder, trickPoints } from '../game/rules';
import { chooseBid, chooseCard, readSignals } from '../game/bot';
import { deriveKnowledge } from '../game/knowledge';

const DEALS = Number(process.env.DEALS ?? 3000);

// ── Cas dirigés sur les déductions ───────────────────────────────────────────
// Chaque règle de preuve est testée dans les deux sens : elle doit se déclencher
// quand la règle du jeu contraint le joueur, et se taire quand elle le laisse
// libre. Le banc aléatoire plus bas ne peut attraper qu'une déduction fausse,
// jamais une déduction absente.

let directedFailures = 0;

function directed(
  title: string,
  cards: [Seat, string][],   // le pli, dans l'ordre
  trump: Suit,
  watcher: Seat,             // qui observe
  about: Seat,               // sur qui porte la déduction
  card: string,              // la carte en question
  expect: 'exclue' | 'possible',
) {
  const trick = {
    lead: cards[0][0],
    cards: cards.map(([seat, id]) => ({ seat, card: parseCard(id as any) })),
  };
  // Une main d'observateur qui ne contient aucune des cartes en jeu.
  const busy = new Set(cards.map(([, id]) => id));
  busy.add(card);
  const hand = buildDeck().filter((c) => !busy.has(c.id)).slice(0, 5);

  const knowledge = deriveKnowledge({
    tricks: [], trick, trump, hand, seat: watcher, taker: null, turned: null,
  });
  const prob = knowledge.holds(about, parseCard(card as any));
  const ok = expect === 'exclue' ? prob === 0 : prob > 0;
  if (!ok) directedFailures++;
  console.log(`  ${ok ? '✓' : '✗'} ${title}`);
  if (!ok) console.log(`      attendu ${expect}, obtenu p = ${prob.toFixed(3)}`);
}

console.log(`\n── Déductions, cas dirigés ─────────────────────────────────────\n`);

// Atout demandé : on monte sur TOUT LE MONDE, partenaire compris. Le siège 2
// pose le 8 d'atout sous l'as de son partenaire le siège 0 : preuve qu'il n'a
// ni valet ni neuf.
directed("atout demandé, sous son partenaire → plafond",
  [[0, 'AS'], [1, '7S'], [2, '8S']], 'S', 3, 2, 'JS', 'exclue');

// Coupe sous la coupe d'un ADVERSAIRE : la surcoupe est obligatoire, donc le 8
// prouve qu'il n'a rien au-dessus du 10.
directed("sous-coupe d'un adversaire → plafond",
  [[0, 'AH'], [1, 'TS'], [2, '8S']], 'S', 3, 2, 'JS', 'exclue');

// Coupe sous la coupe de SON PARTENAIRE : on n'est jamais obligé de monter sur
// lui, donc le petit atout ne prouve rien.
directed("sous-coupe de son partenaire → aucune déduction",
  [[0, 'AH'], [1, 'TS'], [2, '7H'], [3, '8S']], 'S', 0, 3, 'JS', 'possible');

// Défausse alors qu'un ADVERSAIRE tient le pli : couper était obligatoire, donc
// il n'a plus un seul atout.
directed("défausse sous un adversaire → plus d'atout",
  [[1, 'AH'], [2, '7C']], 'S', 0, 2, 'JS', 'exclue');

// Défausse alors que SON PARTENAIRE tient le pli : la défausse est libre.
directed("défausse sur le pli de son partenaire → aucune déduction",
  [[0, 'AH'], [1, '7H'], [2, '7C']], 'S', 3, 2, 'JS', 'possible');

// Ne pas fournir la couleur demandée reste une preuve de coupe dans tous les cas.
directed("ne pas fournir → coupe prouvée",
  [[0, 'AH'], [1, '7H'], [2, '7C']], 'S', 3, 2, 'KH', 'exclue');


let unsound = 0;          // carte exclue alors qu'elle est bien là
let overConfident = 0;    // carte donnée à 100 % au mauvais siège
let badColumns = 0;       // une carte qui n'est pas dans exactement une main
let badRows = 0;          // une main dont les probabilités ne somment pas à sa taille
let checks = 0;
let worstRow = 0, worstColumn = 0;

let takerTrumpPredicted = 0, takerTrumpObserved = 0, takerTrumpCount = 0;

const BUCKETS = 10;
const predicted = new Array(BUCKETS).fill(0);
const observed  = new Array(BUCKETS).fill(0);
const counts    = new Array(BUCKETS).fill(0);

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
  if (taker === null) continue;

  let k = 0;
  let seat = nextSeat(dealer);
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
      const knowledge = deriveKnowledge({
        tricks, trick, trump: trump!, hand: hands[s], seat: s, taker, turned,
      });

      // ── 1 et 3 : sûreté et calibrage, carte par carte ──────────────────────
      for (const other of [0, 1, 2, 3] as Seat[]) {
        if (other === s) continue;
        for (const card of buildDeck()) {
          if (knowledge.played.has(card.id)) continue;
          if (hands[s].some((c) => c.id === card.id)) continue;

          const prob = knowledge.holds(other, card);
          const truth = hands[other].some((c) => c.id === card.id);
          checks++;

          if (prob === 0 && truth) unsound++;
          if (prob === 1 && !truth) overConfident++;

          if (other === taker && card.suit === trump) {
            takerTrumpPredicted += prob;
            takerTrumpObserved  += truth ? 1 : 0;
            takerTrumpCount++;
          }

          const bucket = Math.min(BUCKETS - 1, Math.floor(prob * BUCKETS));
          predicted[bucket] += prob;
          observed[bucket]  += truth ? 1 : 0;
          counts[bucket]++;
        }
      }

      // ── 2 : cohérence des marges ──────────────────────────────────────────
      for (const card of buildDeck()) {
        if (knowledge.played.has(card.id)) continue;
        if (hands[s].some((c) => c.id === card.id)) continue;
        const total = ([0, 1, 2, 3] as Seat[])
          .filter((o) => o !== s)
          .reduce((sum: number, o) => sum + knowledge.holds(o, card), 0);
        const gapC = Math.abs(total - 1);
        if (gapC > 0.02) badColumns++;
        worstColumn = Math.max(worstColumn, gapC);
      }
      for (const other of [0, 1, 2, 3] as Seat[]) {
        if (other === s) continue;
        const total = buildDeck()
          .filter((c) => !knowledge.played.has(c.id) && !hands[s].some((h) => h.id === c.id))
          .reduce((sum, c) => sum + knowledge.holds(other, c), 0);
        const gap = Math.abs(total - hands[other].length);
        if (gap > 0.05) badRows++;
        worstRow = Math.max(worstRow, gap);
      }

      const legal = legalMoves(hands[s], trick, trump!, s);
      const card = chooseCard({
        hand: hands[s], legal, trick, trump: trump!, seat: s,
        taker, trickNumber: t, beloteSeat, knowledge,
        signals: readSignals(tricks, trick, s, trump!),
      });

      hands[s] = hands[s].filter((c) => c.id !== card.id);
      trick.cards.push({ seat: s, card });
      s = nextSeat(s);
    }

    const winner = currentWinner(trick, trump!);
    trick.winner = winner.seat;
    trick.points = trickPoints(trick, trump!);
    tricks.push(trick);
    lead = winner.seat;
  }
}

console.log(`\n  ${directedFailures} échec(s) sur les cas dirigés\n`);

console.log(`\n── Modèle de croyance (${DEALS} donnes, ${checks.toLocaleString('fr-FR')} cartes examinées) ──\n`);
console.log(`  1. sûreté     carte exclue à tort  : ${unsound}   ← doit être 0`);
console.log(`                carte affirmée à tort: ${overConfident}   ← doit être 0`);
console.log(`  2. cohérence  colonnes fausses     : ${badColumns}   ← doit être 0`);
console.log(`                lignes fausses       : ${badRows}  (écart max ${worstRow.toFixed(3)} carte)`);
console.log(`                écart max colonne    : ${worstColumn.toFixed(4)}`);
console.log(`\n  3. calibrage`);
console.log(`     atouts du preneur : annoncé ${(takerTrumpPredicted / takerTrumpCount * 100).toFixed(1)} %`
  + ` · observé ${(takerTrumpObserved / takerTrumpCount * 100).toFixed(1)} %`
  + ` (${takerTrumpCount.toLocaleString('fr-FR')} cartes)\n`);
console.log(`     annoncé   observé   cartes`);
for (let b = 0; b < BUCKETS; b++) {
  if (counts[b] === 0) continue;
  const p = (predicted[b] / counts[b] * 100).toFixed(1).padStart(6);
  const o = (observed[b] / counts[b] * 100).toFixed(1).padStart(7);
  console.log(`     ${p} %  ${o} %   ${counts[b].toLocaleString('fr-FR').padStart(9)}`);
}
console.log();
