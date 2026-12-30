// ── La coinche, vérifiée isolément ───────────────────────────────────────────
// Sur le modèle de selfcheck.ts : des cas dirigés sur chaque branche de
// legalMoves(), un balayage du décompte, et des donnes aléatoires jouées
// intégralement en coups légaux.
//
//     npm run coinchecheck

import { Card, CardId, buildDeck32, parseCard, shuffle } from '../games/shared/deck32';
import {
  Atout, CARD_POINTS_TOTAL, DEAL_POINTS_TOTAL, isTrump, strength, value,
} from '../games/coinche/cards';
import { Trick, currentWinner, legalMoves, beloteHolder } from '../games/coinche/rules';
import { CAPOT_VALUE, scoreDeal } from '../games/coinche/scoring';
import {
  Deal, afterTrick, applyBid, applyPlay, createDeal, legalFor, openBidding,
} from '../games/coinche/deal';
import { randomInt } from 'crypto';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

const hand = (...ids: string[]): Card[] => ids.map((id) => parseCard(id as CardId));
const ids  = (cards: Card[]) => cards.map((c) => c.id).sort().join(' ');

console.log('\n── Coinche ─────────────────────────────────────────────────────\n');

// ── Les trois barèmes valent tous 162 ────────────────────────────────────────
// C'est ce qui permet d'annoncer « 110 » sans préciser sur quelle échelle.
for (const atout of ['S', 'H', 'D', 'C', 'NT', 'AT'] as Atout[]) {
  const total = buildDeck32().reduce((s, c) => s + value(c, atout), 0);
  ok(total === CARD_POINTS_TOTAL, `${atout} : les cartes valent 152 (${total})`);
}
ok(DEAL_POINTS_TOTAL === CARD_POINTS_TOTAL + 10, 'une donne vaut 162, dix de der compris');

// ── Dans une couleur, deux cartes ne partagent jamais une force ──────────────
// Sans quoi currentWinner départagerait deux cartes au hasard de l'ordre de
// parcours, et le même pli reviendrait à des joueurs différents selon qui a
// posé en premier.
for (const atout of ['S', 'H', 'NT', 'AT'] as Atout[]) {
  for (const suit of ['S', 'H', 'D', 'C'] as const) {
    const inSuit = buildDeck32().filter((c) => c.suit === suit);
    const forces = new Set(inSuit.map((c) => strength(c, atout)));
    ok(forces.size === inSuit.length, `${atout} : les huit ${suit} ont huit forces distinctes`);
  }
}

// ── legalMoves : sans-atout ──────────────────────────────────────────────────
{
  const trick: Trick = { lead: 0, cards: [{ seat: 0, card: parseCard('AH') }] };
  const mine = hand('KH', '7H', 'AS', 'JC');
  ok(
    ids(legalMoves(mine, trick, 'NT', 1)) === ids(hand('KH', '7H')),
    'sans-atout : on fournit la couleur demandée',
  );
  ok(
    legalMoves(mine, trick, 'NT', 1).length === 2,
    'sans-atout : aucune obligation de monter',
  );

  const noHeart = hand('AS', 'JC', '7D');
  ok(
    ids(legalMoves(noHeart, trick, 'NT', 1)) === ids(noHeart),
    'sans-atout : sans la couleur, tout est permis — il n’y a rien pour couper',
  );
}

// ── legalMoves : tout-atout ──────────────────────────────────────────────────
{
  const trick: Trick = { lead: 0, cards: [{ seat: 0, card: parseCard('TH') }] };
  // À l'atout, l'ordre est 7 8 D R 10 A 9 V : seuls l'as, le 9 et le valet
  // passent devant le dix.
  const mine = hand('AH', '9H', '7H', 'KH');
  ok(
    ids(legalMoves(mine, trick, 'AT', 1)) === ids(hand('AH', '9H')),
    'tout-atout : on fournit ET on monte',
  );

  const onlyLow = hand('7H', 'KH', 'AS');
  ok(
    ids(legalMoves(onlyLow, trick, 'AT', 1)) === ids(hand('7H', 'KH')),
    'tout-atout : rien de plus haut, n’importe quelle carte de la couleur convient',
  );

  const void_ = hand('AS', 'JC', '7D');
  ok(
    ids(legalMoves(void_, trick, 'AT', 1)) === ids(void_),
    'tout-atout : sans la couleur on est libre — aucune autre ne prend le pli',
  );
}

// ── legalMoves : contrat à la couleur, les quatre branches de la belote ──────
{
  const led: Trick = { lead: 0, cards: [{ seat: 0, card: parseCard('AH') }] };

  ok(
    ids(legalMoves(hand('KH', '7H', 'AS'), led, 'S', 1)) === ids(hand('KH', '7H')),
    'couleur : fournir prime sur couper',
  );

  // Un adversaire a coupé, mais je détiens la couleur : je fournis quand même.
  const ruffed: Trick = {
    lead: 0,
    cards: [{ seat: 0, card: parseCard('AH') }, { seat: 1, card: parseCard('7S') }],
  };
  ok(
    ids(legalMoves(hand('KH', 'JS'), ruffed, 'S', 2)) === ids(hand('KH')),
    'couleur : on fournit même après une coupe adverse',
  );

  // Partenaire maître : pas d'obligation de couper.
  const partner: Trick = {
    lead: 0,
    cards: [{ seat: 0, card: parseCard('AH') }, { seat: 1, card: parseCard('7H') }],
  };
  const mine = hand('JS', '8D', '9C');
  ok(
    ids(legalMoves(mine, partner, 'S', 2)) === ids(mine),
    'couleur : partenaire maître, la coupe n’est pas obligatoire',
  );

  // Adversaire maître, je ne fournis pas : je coupe.
  const enemy: Trick = { lead: 0, cards: [{ seat: 0, card: parseCard('AH') }] };
  ok(
    ids(legalMoves(hand('JS', '8D'), enemy, 'S', 1)) === ids(hand('JS')),
    'couleur : adversaire maître, il faut couper',
  );

  // Sous-coupe obligatoire.
  const over: Trick = {
    lead: 0,
    cards: [{ seat: 0, card: parseCard('AH') }, { seat: 1, card: parseCard('JS') }],
  };
  ok(
    ids(legalMoves(hand('7S', '8D'), over, 'S', 2)) === ids(hand('7S')),
    'couleur : sous-couper est obligatoire',
  );

  // Atout demandé : on monte, partenaire compris.
  const trumpLed: Trick = {
    lead: 0,
    cards: [{ seat: 0, card: parseCard('TS') }, { seat: 1, card: parseCard('7H') }],
  };
  ok(
    ids(legalMoves(hand('AS', '7S', 'KH'), trumpLed, 'S', 2)) === ids(hand('AS')),
    'couleur : à l’atout demandé on monte, sur son partenaire aussi',
  );
}

// ── currentWinner ────────────────────────────────────────────────────────────
{
  const trick: Trick = {
    lead: 0,
    cards: [
      { seat: 0, card: parseCard('AH') },
      { seat: 1, card: parseCard('7S') },
      { seat: 2, card: parseCard('TH') },
      { seat: 3, card: parseCard('8S') },
    ],
  };
  ok(currentWinner(trick, 'S').seat === 3, 'couleur : la plus forte coupe l’emporte');
  ok(currentWinner(trick, 'NT').seat === 0, 'sans-atout : une autre couleur ne prend pas');
  ok(currentWinner(trick, 'AT').seat === 0, 'tout-atout : idem, l’as de la couleur demandée tient');
}

// ── beloteHolder ─────────────────────────────────────────────────────────────
{
  const hands = [hand('KS', 'QS'), hand('AH'), hand('7D'), hand('8C')];
  ok(beloteHolder(hands, 'S') === 0, 'la belote est repérée sur les mains d’origine');
  ok(beloteHolder(hands, 'H') === null, 'pas de belote dans une autre couleur');
  ok(beloteHolder(hands, 'NT') === null, 'aucune belote au sans-atout');
  ok(beloteHolder(hands, 'AT') === null, 'aucune belote au tout-atout');
}

// ── Le décompte ──────────────────────────────────────────────────────────────

/** Fabrique huit plis dont `takerTricks` reviennent au preneur, pour un total donné. */
function tricksFor(takerSeat: number, atout: Atout, takerTricks: number): Trick[] {
  const deck = buildDeck32();
  const tricks: Trick[] = [];
  for (let i = 0; i < 8; i++) {
    const cards = deck.slice(i * 4, i * 4 + 4).map((card, j) => ({ seat: j, card }));
    const winner = i < takerTricks ? takerSeat : (takerSeat + 1) % 4;
    tricks.push({
      lead: 0,
      cards,
      winner,
      points: cards.reduce((s, t) => s + value(t.card, atout), 0),
    });
  }
  return tricks;
}

{
  // Un contrat rempli marque le contrat, pas les points.
  const tricks = tricksFor(0, 'S', 8);
  const made = scoreDeal({
    taker: 0, atout: 'S', contract: 100, multiplier: 1, tricks, beloteSeat: null,
  });
  ok(made.outcome === 'made', 'huit plis remplissent un contrat de 100');
  ok(made.awarded[0] === 100, 'le preneur marque son contrat, ni plus ni moins');
  ok(made.awarded[1] === 0, 'la défense sans un pli ne marque rien');
  ok(made.capot, 'et le capot est repéré');
  ok(
    made.cardPoints[0] + made.cardPoints[1] === DEAL_POINTS_TOTAL,
    'les points d’une donne font toujours 162',
  );

  // Chuté : la défense encaisse 162 + le contrat.
  const down = scoreDeal({
    taker: 0, atout: 'S', contract: 160, multiplier: 1, tricks: tricksFor(0, 'S', 1),
    beloteSeat: null,
  });
  ok(down.outcome === 'down', 'un contrat de 160 sur un seul pli chute');
  ok(down.awarded[0] === 0, 'le preneur qui chute ne marque rien');
  ok(down.awarded[1] === DEAL_POINTS_TOTAL + 160, 'la défense marque 162 + le contrat');

  // Coinche : ×2 des deux côtés, et plus de lot de consolation.
  const coinched = scoreDeal({
    taker: 0, atout: 'S', contract: 100, multiplier: 2, tricks: tricksFor(0, 'S', 6),
    beloteSeat: null,
  });
  ok(coinched.awarded[0] === 200, 'un contrat coinché et rempli vaut le double');
  ok(coinched.awarded[1] === 0, 'coincher à tort, c’est renoncer à ses plis');

  const surDown = scoreDeal({
    taker: 0, atout: 'S', contract: 120, multiplier: 4, tricks: tricksFor(0, 'S', 0),
    beloteSeat: null,
  });
  ok(surDown.awarded[1] === (162 + 120) * 4, 'un surcoinché qui chute paie quatre fois');

  // Capot annoncé : il se juge en plis, pas en points.
  const capotMissed = scoreDeal({
    taker: 0, atout: 'S', contract: CAPOT_VALUE, multiplier: 1, tricks: tricksFor(0, 'S', 7),
    beloteSeat: null,
  });
  ok(capotMissed.outcome === 'down', 'sept plis sur huit ne font pas un capot annoncé');
  const capotMade = scoreDeal({
    taker: 0, atout: 'S', contract: CAPOT_VALUE, multiplier: 1, tricks: tricksFor(0, 'S', 8),
    beloteSeat: null,
  });
  ok(capotMade.outcome === 'made' && capotMade.awarded[0] === CAPOT_VALUE,
    'les huit plis font le capot annoncé');

  // La belote compte pour juger le contrat, et n'est jamais multipliée.
  const withBelote = scoreDeal({
    taker: 0, atout: 'S', contract: 90, multiplier: 2, tricks: tricksFor(0, 'S', 4),
    beloteSeat: 0,
  });
  ok(withBelote.belote[0] === 20, 'la belote est portée au crédit de son détenteur');
  ok(
    withBelote.awarded[0] % 10 === 0 && withBelote.awarded[0] === 90 * 2 + 20,
    'elle s’ajoute au contrat sans être multipliée',
  );
}

// ── Le décompte, balayé ──────────────────────────────────────────────────────
// Chaque répartition possible des huit plis, sur chaque famille de contrat, à
// chaque palier : les points des deux camps doivent toujours faire 162, et le
// verdict doit toujours suivre le total réel.
{
  let sweep = 0, bad = 0;
  for (const atout of ['S', 'NT', 'AT'] as Atout[]) {
    for (let taken = 0; taken <= 8; taken++) {
      for (const contract of [80, 110, 140, 160]) {
        for (const belote of [null, 0, 1]) {
          const tricks = tricksFor(0, atout, taken);
          const s = scoreDeal({
            taker: 0, atout, contract, multiplier: 1, tricks, beloteSeat: belote,
          });
          sweep++;
          if (s.cardPoints[0] + s.cardPoints[1] !== DEAL_POINTS_TOTAL) bad++;
          if ((s.takerTotal >= contract) !== (s.outcome === 'made')) bad++;
          if (s.outcome === 'made' && s.awarded[0] < contract) bad++;
          if (s.outcome === 'down' && s.awarded[0] !== s.belote[0]) bad++;
        }
      }
    }
  }
  ok(bad === 0, `balayage du décompte : ${sweep} cas, ${bad} incohérence(s)`);
}

// ── Les enchères ─────────────────────────────────────────────────────────────
{
  const deck = buildDeck32();
  const { deal } = createDeal(0, deck, null);
  ok(deal.hands.every((h) => h.length === 8), 'chacun reçoit huit cartes');
  ok(new Set(deal.hands.flat().map((c) => c.id)).size === 32, 'les 32 cartes sont distribuées une fois');

  openBidding(deal);
  ok(deal.turn === 1, 'la parole s’ouvre à gauche du donneur');

  ok(!applyBid(deal, 2, 'bid', 80, 'S').ok, 'on ne parle pas hors de son tour');
  ok(applyBid(deal, 1, 'bid', 80, 'S').ok, 'une première annonce à 80 passe');
  ok(!applyBid(deal, 2, 'bid', 80, 'H').ok, 'annoncer le même palier ne suffit pas');
  ok(applyBid(deal, 2, 'bid', 90, 'H').ok, 'il faut monter');
  ok(!applyBid(deal, 3, 'coinche').ok || deal.multiplier === 2, 'coincher double le contrat');
  ok(deal.awaitingSurcoinche, 'et la parole revient au preneur');
  ok(deal.turn === 2, 'au preneur, et à lui seul');
  ok(!applyBid(deal, 3, 'bid', 100, 'S').ok, 'plus personne n’annonce après une coinche');
  ok(applyBid(deal, 2, 'surcoinche').ok, 'le preneur peut surcoincher');
  ok(deal.multiplier === 4, 'ce qui quadruple la mise');
  ok(deal.phase === 'playing', 'et ferme les enchères');
  ok(deal.atout === 'H' && deal.contract === 90, 'le contrat retenu est le dernier annoncé');
}

{
  // Quatre passes : la main est jetée.
  const { deal } = createDeal(0, buildDeck32(), null);
  openBidding(deal);
  let redeal = false;
  for (const seat of [1, 2, 3, 0]) {
    const r = applyBid(deal, seat, 'pass');
    if (r.ok && r.redeal) redeal = true;
  }
  ok(redeal, 'quatre passes d’entrée rejettent la donne');
}

{
  // Trois passes après une annonce : contrat adjugé.
  const { deal } = createDeal(0, buildDeck32(), null);
  openBidding(deal);
  applyBid(deal, 1, 'bid', 110, 'D');
  applyBid(deal, 2, 'pass');
  applyBid(deal, 3, 'pass');
  applyBid(deal, 0, 'pass');
  ok(deal.phase === 'playing', 'trois passes après une annonce ferment les enchères');
  ok(deal.taker === 1 && deal.contract === 110, 'et le preneur est celui qui a parlé');
  ok(deal.turn === 1, 'l’entame revient à gauche du donneur');
}

{
  // On ne coinche pas son partenaire.
  const { deal } = createDeal(0, buildDeck32(), null);
  openBidding(deal);
  applyBid(deal, 1, 'bid', 100, 'C');
  applyBid(deal, 2, 'pass');
  const own = applyBid(deal, 3, 'coinche');
  ok(!own.ok, 'coincher son propre partenaire est refusé');
}

// ── Des donnes entières, jouées au hasard ────────────────────────────────────
{
  let played = 0, illegal = 0, wrongTotal = 0;
  for (let n = 0; n < 3000; n++) {
    const deck = shuffle(buildDeck32());
    const { deal } = createDeal(randomInt(4), deck, null);
    openBidding(deal);

    // Quelqu'un prend, au hasard, sur un contrat au hasard.
    const atouts: Atout[] = ['S', 'H', 'D', 'C', 'NT', 'AT'];
    const taker = deal.turn;
    applyBid(deal, taker, 'bid', 80, atouts[randomInt(atouts.length)]);
    for (let i = 1; i <= 3; i++) applyBid(deal, (taker + i) % 4, 'pass');
    if (deal.phase !== 'playing') { illegal++; continue; }

    // `phase` est lu à travers une fonction : TypeScript restreint sinon le type
    // depuis la condition de boucle et croit que trickEnd est inatteignable.
    const phaseOf = (d: Deal) => d.phase as string;

    for (let guard = 0; guard < 200; guard++) {
      const phase = phaseOf(deal);
      if (phase === 'trickEnd') { afterTrick(deal); continue; }
      if (phase !== 'playing') break;
      const legal = legalFor(deal, deal.turn);
      if (legal.length === 0) { illegal++; break; }
      const pick = legal[randomInt(legal.length)];
      const r = applyPlay(deal, deal.turn, pick.id);
      if (!r.ok) { illegal++; break; }
      played++;
    }

    if (deal.score) {
      const total = deal.score.cardPoints[0] + deal.score.cardPoints[1];
      if (total !== DEAL_POINTS_TOTAL) wrongTotal++;
    }
  }
  // Un refus à zéro ne prouve rien si rien n'a été joué : 3000 donnes de huit
  // plis à quatre cartes, c'est 96 000 cartes, et le compteur est imprimé pour
  // qu'un rejeu à vide se voie.
  console.log(`  ${played} cartes posées sur 3000 donnes`);
  ok(played > 90_000, `des donnes entières sont réellement jouées (${played} cartes)`);
  ok(illegal === 0, `3000 donnes jouées en coups légaux (${illegal} refus)`);
  ok(wrongTotal === 0, `chaque donne comptée fait 162 (${wrongTotal} écart(s))`);
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
