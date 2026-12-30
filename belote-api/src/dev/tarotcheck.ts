// ── Le tarot, vérifié isolément ──────────────────────────────────────────────
// Quatre choses se vérifient ici, et ce sont celles qu'une implémentation de
// tarot rate.
//
// LE BARÈME DES BOUTS. Le contrat n'est pas un nombre fixe : il vaut 56, 51, 41
// ou 36 selon que le preneur ramasse zéro, un, deux ou trois bouts. Une erreur
// d'un cran y transforme une réussite en chute sans que rien d'autre ne bouge.
//
// LA CONTRAINTE DE JEU. Le tarot oblige à monter à l'atout, et à couper quand on
// n'a pas la couleur. C'est la règle la plus stricte de tous les jeux du salon,
// et la plus facile à relâcher d'un cheveu.
//
// L'EXCUSE. Elle ne prend jamais le pli, rentre chez son propriétaire, et lui
// coûte une carte basse — payée plus tard s'il n'en a pas encore. C'est le seul
// endroit du jeu où une carte change de tas après coup.
//
// LA CONSERVATION DES CARTES. Soixante-dix-huit au début, soixante-dix-huit à la
// fin, quel que soit le chemin. C'est l'invariant qui attrape une erreur
// d'écart, de chien ou d'excuse, et il n'y en a pas d'autre.
//
//     npm run tarotcheck

import { randomInt } from 'crypto';
import {
  EXCUSE, TarotCard, atoutCard, buildDeck78, countBouts, halfTotal, halfValue, isBout,
  parseCard, suitCard,
} from '../games/tarot/cards';
import { demandOf, legalCards, trickWinner } from '../games/tarot/rules';
import {
  SHAPES, afterTrick, allCards, applyBid, applyCall, applyEcart, applyPlay, callableFor,
  createDeal, discardableFor, legalFor, openBidding, settleDebts, takeChien, takerCards,
} from '../games/tarot/deal';
import { CONTRACT_MULTIPLIER, scoreDeal, targetHalf } from '../games/tarot/scoring';
import { tarotBot } from '../games/tarot/bot';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};
const c = (id: string): TarotCard => parseCard(id)!;
const h = (...ids: string[]) => ids.map(c);

console.log('\n── Tarot ───────────────────────────────────────────────────────\n');

// ── Le paquet ────────────────────────────────────────────────────────────────
{
  const deck = buildDeck78();
  ok(deck.length === 78, `soixante-dix-huit cartes (${deck.length})`);
  ok(new Set(deck.map((x) => x.id)).size === 78, 'toutes différentes');
  ok(halfTotal(deck) === 182, `quatre-vingt-onze points en tout (${halfTotal(deck) / 2})`);
  ok(countBouts(deck) === 3, 'trois bouts');
  ok(deck.filter((x) => x.kind === 'atout').length === 21, 'vingt-et-un atouts');
  ok(deck.filter((x) => x.rank === 'C').length === 4, 'quatre cavaliers');

  ok(halfValue(c('SR')) === 9 && halfValue(c('SD')) === 7, 'roi 4,5 · dame 3,5');
  ok(halfValue(c('SC')) === 5 && halfValue(c('SV')) === 3, 'cavalier 2,5 · valet 1,5');
  ok(halfValue(c('S10')) === 1 && halfValue(c('A12')) === 1, 'le reste vaut un demi');
  ok(halfValue(c('A1')) === 9 && halfValue(c('A21')) === 9 && halfValue(EXCUSE) === 9,
    'les trois bouts valent 4,5');
  ok(isBout(c('A1')) && isBout(c('A21')) && isBout(EXCUSE) && !isBout(c('A20')),
    'le petit, le 21 et l’excuse, et eux seuls');

  ok(parseCard('S1')?.id === 'S1' && parseCard('A21')?.atout === 21 && parseCard('EX')?.kind === 'excuse',
    'les identifiants se relisent');
  ok(parseCard('A22') === null && parseCard('SZ') === null && parseCard('XX') === null,
    'et les mauvais sont refusés');
}

// ── La contrainte de jeu ─────────────────────────────────────────────────────
{
  const hand = h('SR', 'S3', 'H8', 'A5', 'A12', 'EX');

  ok(legalCards(hand, []).length === 6, 'à l’entame, tout est jouable');

  const onSpade = legalCards(hand, h('S7')).map((x) => x.id).sort();
  ok(onSpade.join() === ['SR', 'S3', 'EX'].sort().join(),
    `on fournit à pique, et l’excuse reste permise (${onSpade})`);

  const onClub = legalCards(hand, h('C7')).map((x) => x.id).sort();
  ok(onClub.join() === ['A5', 'A12', 'EX'].sort().join(),
    `sans trèfle, on COUPE — la main entière n’est pas jouable (${onClub})`);

  const overTen = legalCards(hand, h('C7', 'A10')).map((x) => x.id).sort();
  ok(overTen.join() === ['A12', 'EX'].sort().join(),
    `et l’on doit MONTER sur l’atout posé (${overTen})`);

  const overTwenty = legalCards(hand, h('C7', 'A20')).map((x) => x.id).sort();
  ok(overTwenty.join() === ['A5', 'A12', 'EX'].sort().join(),
    `si l’on ne peut pas monter, on pisse — mais on coupe quand même (${overTwenty})`);

  const noTrump = h('SR', 'H8', 'D2');
  ok(legalCards(noTrump, h('C7')).length === 3,
    'sans la couleur NI atout, tout est permis');

  const onAtout = legalCards(hand, h('A9')).map((x) => x.id).sort();
  ok(onAtout.join() === ['A12', 'EX'].sort().join(),
    `sur un atout entamé, on monte (${onAtout})`);

  // L'excuse d'entame ne demande rien : c'est la carte suivante qui fixe la
  // couleur, et c'est un cas que l'on rencontre vraiment.
  ok(demandOf(h('EX')) === null, 'une excuse seule ne demande rien');
  ok(demandOf(h('EX', 'H4')) === 'H', 'et la carte d’après fixe la couleur');
  ok(legalCards(hand, h('EX')).length === 6, 'sur une excuse d’entame, tout est jouable');
}

// ── Qui ramasse ──────────────────────────────────────────────────────────────
{
  ok(trickWinner(h('S3', 'S10', 'S7')) === 1, 'le plus fort de la couleur');
  ok(trickWinner(h('S3', 'SV', 'SD', 'SR')) === 3, 'le roi bat la dame bat le valet');
  ok(trickWinner(h('SR', 'A2', 'S10')) === 1, 'le plus petit atout bat le roi');
  ok(trickWinner(h('SR', 'A2', 'A15')) === 2, 'et le plus fort atout gagne');
  ok(trickWinner(h('S3', 'H10', 'D8')) === 0, 'une défausse ne prend rien');
  ok(trickWinner(h('EX', 'H4', 'H9')) === 2, 'l’excuse d’entame ne gagne pas');
  ok(trickWinner(h('H4', 'EX', 'H9')) === 2, 'ni jouée en cours de pli');
  ok(trickWinner(h('EX', 'A3')) === 1, 'même seule face à un atout');
}

// ── Le barème des bouts ──────────────────────────────────────────────────────
{
  ok(targetHalf(0) === 112 && targetHalf(1) === 102 && targetHalf(2) === 82 && targetHalf(3) === 72,
    '56 · 51 · 41 · 36 selon les bouts');

  // La même récolte, à un bout près : 42 points passe avec deux bouts et chute
  // avec un seul. C'est LE piège du tarot, et il mérite son test.
  const withTwo = scoreDeal({
    seatCount: 4, taker: 0, partner: null, contract: 'garde',
    takerCards: [...h('A1', 'A21'), ...fill(84 - 18)], petitAuBout: null,
  });
  ok(withTwo.diffHalf === 2, `84 demi-points pour 82 : réussi de 1 (${withTwo.diffHalf})`);

  const withOne = scoreDeal({
    seatCount: 4, taker: 0, partner: null, contract: 'garde',
    takerCards: [...h('A1'), ...fill(84 - 9)], petitAuBout: null,
  });
  ok(withOne.diffHalf === -18, `la même récolte à un bout : chute (${withOne.diffHalf})`);
}

// ── Le décompte ──────────────────────────────────────────────────────────────
{
  const won = scoreDeal({
    seatCount: 4, taker: 1, partner: null, contract: 'garde',
    takerCards: [...h('A1', 'A21'), ...fill(100 - 18)], petitAuBout: null,
  });
  // 100 demi-points pour 82 : +18 demi, soit 9 points d'écart.
  ok(won.unit === (25 + 9) * 2, `garde réussie de 9 : ${(25 + 9) * 2} par joueur (${won.unit})`);
  ok(won.delta[1] === won.unit * 3, 'le preneur encaisse trois parts à quatre');
  ok(won.delta.reduce((a, b) => a + b, 0) === 0, 'et la somme est nulle');

  const lost = scoreDeal({
    seatCount: 4, taker: 1, partner: null, contract: 'petite',
    takerCards: [...h('A1'), ...fill(60 - 9)], petitAuBout: null,
  });
  ok(lost.unit < 0 && lost.delta[1] < 0, 'une chute se paie');
  ok(lost.delta.reduce((a, b) => a + b, 0) === 0, 'et la somme reste nulle');

  for (const [contract, mult] of Object.entries(CONTRACT_MULTIPLIER)) {
    const s = scoreDeal({
      seatCount: 4, taker: 0, partner: null, contract: contract as never,
      takerCards: [...h('A1', 'A21'), ...fill(84 - 18)], petitAuBout: null,
    });
    ok(s.unit === (25 + 1) * mult, `${contract} multiplie par ${mult} (${s.unit})`);
  }

  const bout = scoreDeal({
    seatCount: 4, taker: 0, partner: null, contract: 'petite',
    takerCards: [...h('A1', 'A21'), ...fill(84 - 18)], petitAuBout: 'taker',
  });
  ok(bout.unit === 25 + 1 + 10, `le petit au bout ajoute dix (${bout.unit})`);

  const boutAgainst = scoreDeal({
    seatCount: 4, taker: 0, partner: null, contract: 'petite',
    takerCards: [...h('A1', 'A21'), ...fill(84 - 18)], petitAuBout: 'defense',
  });
  ok(boutAgainst.unit === 25 + 1 - 10,
    `mené par la défense, il se retranche même sur un contrat réussi (${boutAgainst.unit})`);

  // À cinq, le partenaire prend une part et le preneur deux.
  const five = scoreDeal({
    seatCount: 5, taker: 0, partner: 3, contract: 'garde',
    takerCards: [...h('A1', 'A21'), ...fill(84 - 18)], petitAuBout: null,
  });
  ok(five.delta[0] === five.unit * 2 && five.delta[3] === five.unit,
    'à cinq : deux parts pour le preneur, une pour l’appelé');
  ok(five.delta.reduce((a, b) => a + b, 0) === 0, 'et la somme est encore nulle');

  const alone = scoreDeal({
    seatCount: 5, taker: 0, partner: 0, contract: 'garde',
    takerCards: [...h('A1', 'A21'), ...fill(84 - 18)], petitAuBout: null,
  });
  ok(alone.delta[0] === alone.unit * 4,
    'qui s’appelle lui-même joue seul contre quatre, pour quatre parts');
}

// ── La distribution ──────────────────────────────────────────────────────────
for (const count of [3, 4, 5]) {
  const shape = SHAPES[count];
  let bad = 0;
  for (let n = 0; n < 200; n++) {
    const { deal } = createDeal(count, randomInt(count));
    if (deal.chien.length !== shape.chien) bad++;
    if (deal.hands.some((hand) => hand.length !== shape.hand)) bad++;
    const all = allCards(deal);
    if (all.length !== 78) bad++;
    if (new Set(all.map((x) => x.id)).size !== 78) bad++;
  }
  ok(bad === 0, `à ${count} : ${shape.hand} cartes chacun et ${shape.chien} au chien (${bad})`);
}

// ── L'écart ──────────────────────────────────────────────────────────────────
{
  const { deal } = createDeal(4, 0);
  openBidding(deal);
  applyBid(deal, 1, 'petite');
  applyBid(deal, 2, 'pass');
  applyBid(deal, 3, 'pass');
  applyBid(deal, 0, 'pass');
  ok(deal.taker === 1 && deal.phase === 'chien', 'le seul enchérisseur prend');
  takeChien(deal);
  ok(deal.hands[1].length === 24, `le preneur ramasse le chien (${deal.hands[1].length})`);

  const { free, trumps } = discardableFor(deal);
  ok(free.every((x) => x.kind === 'suit' && x.rank !== 'R'), 'ni roi ni excuse à l’écart');
  ok(trumps.every((x) => !isBout(x)), 'ni bout');

  const kings = deal.hands[1].filter((x) => x.rank === 'R');
  if (kings.length > 0) {
    const bad = applyEcart(deal, 1, [kings[0].id, ...free.slice(0, 5).map((x) => x.id)]);
    ok(!bad.ok, 'écarter un roi est refusé');
  } else { pass++; }

  if (free.length > 6) {
    const forced = applyEcart(deal, 1, [
      ...free.slice(0, 5).map((x) => x.id),
      ...(trumps.length > 0 ? [trumps[0].id] : [free[5].id]),
    ]);
    if (trumps.length > 0) {
      ok(!forced.ok, 'un atout ne s’écarte que si l’on ne peut pas faire autrement');
    } else { pass++; }
  } else { pass++; }

  const good = applyEcart(deal, 1, free.slice(0, 6).map((x) => x.id));
  ok(good.ok, 'un écart de six cartes basses passe');
  ok(deal.hands[1].length === 18, `et la main revient à dix-huit (${deal.hands[1].length})`);
  ok(allCards(deal).length === 78, 'sans perdre une carte');
}

// ── L'excuse, et sa dette ────────────────────────────────────────────────────
{
  // Jouée au premier pli : son propriétaire n'a rien à donner, la dette attend.
  const deal = quickDeal(4);
  deal.hands[0] = h('EX', 'S2');
  deal.hands[1] = h('H5', 'H6');
  deal.hands[2] = h('H7', 'H8');
  deal.hands[3] = h('H9', 'HR');
  deal.leader = 1;
  deal.turn = 1;
  deal.phase = 'playing';

  applyPlay(deal, 1, 'H5');
  applyPlay(deal, 2, 'H7');
  applyPlay(deal, 3, 'HR');
  applyPlay(deal, 0, 'EX');
  afterTrick(deal);

  ok(deal.won[0].some((x) => x.kind === 'excuse'), 'l’excuse rentre chez elle');
  ok(deal.won[3].length === 3, `et le pli va au roi (${deal.won[3].length})`);
  ok(deal.debts.length === 1 && deal.debts[0].from === 0 && deal.debts[0].to === 3,
    'la carte due est notée, faute de pouvoir la payer');

  // Deuxième pli : le propriétaire ramasse, et la dette se solde à la fin.
  applyPlay(deal, 3, 'H9');
  applyPlay(deal, 0, 'S2');
  applyPlay(deal, 1, 'H6');
  applyPlay(deal, 2, 'H8');
  afterTrick(deal);
  settleDebts(deal);

  ok(deal.debts.length === 0, 'la dette est soldée');
  const mine = deal.won[0];
  ok(mine.length === 1 && mine[0].kind === 'excuse',
    `il ne reste que l’excuse dans son tas (${mine.map((x) => x.id)})`);
  ok(allCards(deal).length === 8, 'et aucune carte ne s’est perdue');
}

{
  // Payée sur-le-champ quand il a de quoi. Trois plis, pour que l'excuse ne
  // tombe pas au DERNIER — où le règlement la donne au vainqueur du pli.
  const deal = quickDeal(4);
  deal.hands[0] = h('S2', 'EX', 'D2');
  deal.hands[1] = h('H5', 'H6', 'D3');
  deal.hands[2] = h('H7', 'H8', 'D4');
  deal.hands[3] = h('H9', 'HR', 'DR');
  deal.leader = 0;
  deal.turn = 0;
  deal.phase = 'playing';

  applyPlay(deal, 0, 'S2');
  applyPlay(deal, 1, 'H5');
  applyPlay(deal, 2, 'H7');
  applyPlay(deal, 3, 'H9');
  afterTrick(deal);
  ok(deal.won[0].length === 4, 'le premier pli lui revient');

  applyPlay(deal, 0, 'EX');
  applyPlay(deal, 1, 'H6');
  applyPlay(deal, 2, 'H8');
  applyPlay(deal, 3, 'HR');
  afterTrick(deal);

  ok(deal.debts.length === 0, 'la dette est payée tout de suite');
  ok(deal.won[0].some((x) => x.kind === 'excuse'), 'l’excuse est restée chez elle');
  ok(deal.won[0].length === 4, `et une carte basse est partie (${deal.won[0].length})`);
}

{
  // Au DERNIER pli, elle change de camp : elle revient au vainqueur.
  const deal = quickDeal(4);
  deal.hands[0] = h('EX');
  deal.hands[1] = h('H5');
  deal.hands[2] = h('H7');
  deal.hands[3] = h('HR');
  deal.leader = 1;
  deal.turn = 1;
  deal.phase = 'playing';

  applyPlay(deal, 1, 'H5');
  applyPlay(deal, 2, 'H7');
  applyPlay(deal, 3, 'HR');
  applyPlay(deal, 0, 'EX');
  afterTrick(deal);

  ok(deal.won[0].length === 0 && deal.won[3].length === 4,
    'l’excuse jouée au dernier pli va au vainqueur');
  ok(deal.debts.length === 0, 'et il n’y a rien à rendre');
}

// ── Le roi appelé au chien ───────────────────────────────────────────────────
// Trois cartes sur soixante-dix-huit : une donne à cinq sur vingt-cinq environ.
// Le preneur se retrouve seul contre quatre, et selon le contrat la table le
// sait ou l'ignore.
{
  const seen = { petite: 0, gardeSans: 0 };
  for (const contract of ['petite', 'gardeSans'] as const) {
    for (let n = 0; n < 400 && seen[contract] === 0; n++) {
      const { deal } = createDeal(5, 0);
      openBidding(deal);
      applyBid(deal, 1, contract);
      for (const seat of [2, 3, 4, 0]) applyBid(deal, seat, 'pass');

      const inChien = callableFor(deal).filter(
        (id) => deal.chien.some((x) => x.id === id));
      if (inChien.length === 0) continue;

      applyCall(deal, 1, inChien[0]);
      seen[contract]++;
      ok(deal.partner === 1, `${contract} : le roi au chien laisse le preneur seul`);
      ok(deal.partnerRevealed === (contract === 'petite'),
        `${contract} : la table l’apprend seulement si le chien se retourne`);
    }
  }
  ok(seen.petite > 0 && seen.gardeSans > 0, 'le cas du roi au chien a été rencontré');
}

// ── Beaucoup de donnes, jouées par les bots ──────────────────────────────────
{
  const bot = tarotBot();
  let deals = 0, stuck = 0, lost = 0, taken = 0, passed = 0;
  const contracts: Record<string, number> = {};

  for (const count of [3, 4, 5]) {
    for (let n = 0; n < 120; n++) {
      const { deal } = createDeal(count, randomInt(count));
      openBidding(deal);

      let guard = 0;
      while (deal.phase !== 'scored' && guard++ < 400) {
        const seat = deal.turn;

        if (deal.phase === 'bidding') {
          const bid = bot.chooseBid({
            hand: deal.hands[seat], floor: deal.contract, seatCount: count,
            roll: () => randomInt(10_000) / 10_000,
          });
          if (!applyBid(deal, seat, bid).ok) { stuck++; break; }
          continue;
        }
        if (deal.phase === 'calling') {
          const id = bot.chooseCall(deal.hands[seat], callableFor(deal));
          if (!applyCall(deal, seat, id).ok) { stuck++; break; }
          continue;
        }
        if (deal.phase === 'chien') { takeChien(deal); continue; }
        if (deal.phase === 'ecart') {
          const { free, trumps } = discardableFor(deal);
          const picked = bot.chooseEcart({
            hand: deal.hands[seat], free, trumps, count: deal.chien.length,
          });
          if (!applyEcart(deal, seat, picked.map((x) => x.id)).ok) { stuck++; break; }
          continue;
        }
        if (deal.phase === 'playing') {
          const legal = legalFor(deal, seat);
          if (legal.length === 0) { stuck++; break; }
          const card = bot.chooseCard({
            hand: deal.hands[seat], legal, trick: deal.trick, trickSeats: deal.trickSeats,
            seat, friends: [seat], last: deal.hands[seat].length === 1,
          });
          if (!applyPlay(deal, seat, card.id).ok) { stuck++; break; }
          continue;
        }
        if (deal.phase === 'trickEnd') { afterTrick(deal); continue; }
        stuck++; break;
      }

      if (deal.phase !== 'scored') { stuck++; continue; }
      deals++;

      if (deal.taker === null) { passed++; continue; }
      taken++;
      contracts[deal.contract!] = (contracts[deal.contract!] ?? 0) + 1;

      settleDebts(deal);
      const all = allCards(deal);
      if (all.length !== 78 || new Set(all.map((x) => x.id)).size !== 78) lost++;

      const score = scoreDeal({
        seatCount: count, taker: deal.taker, partner: deal.partner,
        contract: deal.contract!, takerCards: takerCards(deal),
        petitAuBout: deal.petitAuBout,
      });
      if (score.delta.reduce((a, b) => a + b, 0) !== 0) lost++;

      // Le camp du preneur plus la défense font toujours quatre-vingt-onze points.
      const defense = [...deal.won.keys()]
        .filter((s) => s !== deal.taker && s !== deal.partner)
        .flatMap((s) => deal.won[s]);
      const chienToDefense = deal.contract === 'gardeContre' ? deal.chien : [];
      const total = halfTotal(takerCards(deal)) + halfTotal(defense) + halfTotal(chienToDefense);
      if (total !== 182) lost++;
    }
  }

  console.log(`  ${deals} donnes · ${taken} prises · ${passed} sans preneur`);
  console.log(`  ${Object.entries(contracts).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  ok(stuck === 0, `aucune donne bloquée (${stuck})`);
  ok(deals === 360, `toutes les donnes se terminent (${deals}/360)`);
  ok(lost === 0, `aucune carte ni aucun point créés ou perdus (${lost})`);

  // Une table qui ne prend jamais ne joue pas, et une table qui prend toujours
  // n'a pas de seuil. Les deux extrêmes sont des bugs de bot.
  const rate = taken / deals;
  ok(rate > 0.25 && rate < 0.99, `on prend souvent, pas toujours (${Math.round(rate * 100)} %)`);
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);

// ─────────────────────────────────────────────────────────────────────────────

/** Un tas de cartes à un demi-point, pour fabriquer une récolte d'un poids donné. */
function fill(halfPoints: number): TarotCard[] {
  return Array.from({ length: halfPoints }, (_, i) => atoutCard(2 + (i % 19)));
}

/** Une donne vide, dont on remplace les mains à la main. */
function quickDeal(count: number) {
  const { deal } = createDeal(count, 0);
  deal.hands = Array.from({ length: count }, () => []);
  deal.chien = [];
  deal.contract = 'petite';
  deal.taker = 0;
  return deal;
}

void suitCard;
