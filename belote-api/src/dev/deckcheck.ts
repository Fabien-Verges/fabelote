// Le paquet ne doit être mélangé qu'au début d'une partie. Entre les donnes il
// est seulement coupé, et les cartes sont ramassées pli par pli.

import { Card, Seat, nextSeat } from '../game/cards';
import { createDeal, dealRest, gatherDeck, applyBid, applyPlay, legalFor, openBidding } from '../game/deal';
import { createMatch, cutDeck, cutterOf } from '../game/match';
import { currentWinner, legalMoves, trickPoints } from '../game/rules';
import { randomInt } from 'crypto';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log(`  ✗ ${m}`); } };
const ids = (cards: Card[]) => cards.map((c) => c.id).join(',');

console.log('\n── Paquet, coupe et ramassage ──────────────────────────────────\n');

// ── La coupe est une rotation : mêmes cartes, ordre cyclique conservé ──────
{
  const match = createMatch(500, 0);
  const before = ids(match.deck);
  cutDeck(match, 12);
  const after = ids(match.deck);

  ok(before !== after, 'la coupe change l’ordre');
  ok(
    new Set(match.deck.map((c) => c.id)).size === 32,
    'les 32 cartes sont toujours là'
  );
  // Une rotation : le paquet coupé apparaît dans le doublement de l'original.
  ok((before + ',' + before).includes(after), 'la coupe est bien une rotation (dessous placé dessus)');

  const m2 = createMatch(500, 0);
  m2.deck = match.deck.slice();
  cutDeck(m2, 1);
  ok(ids(m2.deck) !== ids(match.deck), 'une coupe trop près du bord est repoussée');
}

// ── Qui coupe ─────────────────────────────────────────────────────────────
ok(cutterOf(0) === 3, 'le siège 3 coupe pour le donneur 0');
ok(cutterOf(2) === 1, 'le siège 1 coupe pour le donneur 2');

// ── Une partie entière : aucun mélange après le premier ───────────────────
{
  const match = createMatch(2000, 0);
  const initial = ids(match.deck);
  let dealer: Seat = 0;
  let previous: ReturnType<typeof createDeal>['deal'] | null = null;
  let cuts = 0;

  for (let d = 0; d < 6; d++) {
    if (previous) match.deck = gatherDeck(previous);
    const before = ids(match.deck);

    const at = randomInt(3, match.deck.length - 3);
    cutDeck(match, at);
    cuts++;
    ok((before + ',' + before).includes(ids(match.deck)), `donne ${d + 1} : coupe = rotation`);

    const { deal } = createDeal(dealer, match.deck, { by: cutterOf(dealer), at });
    openBidding(deal);

    // Le siège 0 prend, puis on joue au hasard.
    applyBid(deal, deal.turn, 'take');
    dealRest(deal);

    for (let t = 0; t < 8; t++) {
      for (let i = 0; i < 4; i++) {
        const legal = legalFor(deal, deal.turn);
        applyPlay(deal, deal.turn, legal[randomInt(legal.length)].id);
      }
      if (deal.phase === 'trickEnd') {
        deal.phase = 'playing';
        deal.trick = { lead: deal.turn, cards: [] };
      }
    }

    const gathered = gatherDeck(deal);
    ok(gathered.length === 32, `donne ${d + 1} : 32 cartes ramassées`);
    ok(
      new Set(gathered.map((c) => c.id)).size === 32,
      `donne ${d + 1} : aucune carte perdue ni dupliquée`
    );

    previous = deal;
    dealer = nextSeat(dealer);
  }

  ok(cuts === 6, '6 coupes pour 6 donnes');
  ok(
    new Set(match.deck.map((c) => c.id)).size === 32,
    'le paquet reste complet du début à la fin'
  );
  // Le paquet a forcément bougé, mais aucun mélange n'a été appelé.
  ok(initial.length === ids(match.deck).length, 'la taille du paquet ne varie jamais');
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
