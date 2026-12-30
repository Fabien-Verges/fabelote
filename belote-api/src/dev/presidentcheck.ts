// ── Le président, vérifié isolément ──────────────────────────────────────────
// Sur le modèle de selfcheck : des cas dirigés sur chaque règle, puis beaucoup
// de manches jouées jusqu'au bout.
//
// Ce jeu a une forme que les jeux de plis n'ont pas — les joueurs sortent à des
// moments différents — et c'est là que sont les pièges : un tour qui ne saute
// pas un joueur sorti, une table qui ne se vide jamais, une manche qui ne finit
// pas.
//
//     npm run presidentcheck

import { Card52, buildDeck52, parseCard, shuffle } from '../games/shared/deck52';
import {
  ORDER, combinations, exchangeSize, legalPlays, roleName, strength,
} from '../games/president/rules';
import {
  Deal, applyExchange, applyPass, applyPlay, createDeal, legalFor, placesOf,
} from '../games/president/deal';
import { applyRound, createMatch, freshDeck } from '../games/president/match';
import { presidentBot } from '../games/president/bot';
import { randomInt } from 'crypto';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

const hand = (...ids: string[]): Card52[] => ids.map((id) => parseCard(id));
const ids  = (cards: Card52[]) => cards.map((c) => c.id).sort().join(' ');

console.log('\n── Président ───────────────────────────────────────────────────\n');

// ── L'ordre des hauteurs ─────────────────────────────────────────────────────
ok(ORDER.length === 13, 'les treize hauteurs sont ordonnées');
ok(ORDER[0] === '3', 'le trois est la plus faible');
ok(ORDER[ORDER.length - 1] === '2', 'le deux est la plus forte, au-dessus de l’as');
ok(strength('2') > strength('A'), 'le deux bat l’as');
ok(strength('A') > strength('K'), 'l’as bat le roi');
ok(new Set(ORDER.map(strength)).size === 13, 'deux hauteurs ne partagent jamais une force');

// ── Les combinaisons ─────────────────────────────────────────────────────────
{
  const h = hand('7S', '7H', '7D', 'KC');
  const combos = combinations(h);
  const sizes = combos.filter((c) => c[0].rank === '7').map((c) => c.length).sort();
  ok(JSON.stringify(sizes) === '[1,2,3]',
    'un brelan offre aussi la paire et la carte seule');
  ok(combos.some((c) => c.length === 1 && c[0].rank === 'K'), 'et le roi seul');
}

// ── Ce qu'on a le droit de poser ─────────────────────────────────────────────
{
  const h = hand('7S', '7H', '9D', '9C', 'AS');

  ok(legalPlays(h, null, false).length === combinations(h).length,
    'table vide : toutes les combinaisons sont jouables');

  const onPair7 = legalPlays(h, { rank: '7', count: 2 }, false);
  ok(onPair7.every((c) => c.length === 2), 'sur une paire, on répond par une paire');
  ok(onPair7.every((c) => strength(c[0].rank) >= strength('7')), 'et au moins aussi fort');
  ok(onPair7.some((c) => c[0].rank === '9'), 'la paire de 9 passe sur la paire de 7');
  // LE DAM : l'égalité est permise, et c'est elle qui saute le suivant.
  ok(onPair7.some((c) => c[0].rank === '7'), 'la paire de 7 passe aussi sur la paire de 7 : on dame');

  const onPairA = legalPlays(h, { rank: 'A', count: 2 }, false);
  ok(onPairA.length === 0, 'rien ne passe sur une paire d’as quand on n’a ni 2 ni paire d’as');

  const onSingle = legalPlays(h, { rank: 'K', count: 1 }, false);
  ok(onSingle.every((c) => c.length === 1), 'sur une carte seule, une carte seule');
  ok(ids(onSingle.flat()) === ids(hand('AS')), 'et seul l’as bat le roi ici');

  const onSingle9 = legalPlays(h, { rank: '9', count: 1 }, false);
  ok(onSingle9.some((c) => c[0].rank === '9'), 'un 9 se pose sur un 9');
  ok(!onSingle9.some((c) => c[0].rank === '7'), 'mais un 7 ne passe toujours pas sous un 9');
}

// ── « On ne finit pas sur un 2 » ─────────────────────────────────────────────
{
  const two = hand('2S');
  ok(legalPlays(two, null, false).length === 1, 'sans la règle, le 2 seul se pose');
  ok(legalPlays(two, null, true).length === 1,
    'avec la règle mais sans autre coup, la soupape s’ouvre plutôt que de bloquer');

  const mixed = hand('2S', '5H');
  const allowed = legalPlays(mixed, null, true);
  ok(!allowed.some((c) => c.length === mixed.length && c[0].rank === '2'),
    'avec un autre coup possible, on ne termine pas sur un 2');
  ok(allowed.some((c) => c[0].rank === '5'), 'et le 5 reste jouable');
}

// ── LE DAM ───────────────────────────────────────────────────────────────────
// Poser exactement la même hauteur que le précédent : ça passe, ça ne monte
// rien, et ça saute le tour du joueur suivant. C'est la seule façon de reprendre
// la main sans avoir de quoi surenchérir.
{
  const count = 4;
  const { deal } = createDeal(count, freshDeck(), null);
  deal.phase = 'playing';
  deal.hands = [
    hand('9S', '4H'),
    hand('9D', '5H'),
    hand('TC', '6H'),
    hand('JD', '7H'),
  ];
  deal.pile = [];
  deal.passed = [false, false, false, false];
  deal.out = [];
  deal.turn = 0;

  ok(applyPlay(deal, 0, ['9S'], count, false).ok, 'le siège 0 pose un 9');
  ok(deal.turn === 1, 'la main passe au siège 1');

  const r = applyPlay(deal, 1, ['9D'], count, false);
  ok(r.ok, 'le siège 1 pose le MÊME 9 : c’est permis');
  ok(r.ok && r.events.some((e) => (e as { t: string }).t === 'skipped'),
     'et la table l’annonce');
  ok(deal.turn === 3, 'le siège 2 saute son tour : la main va directement au 3');
}

{
  // Damer quand on est le dernier à pouvoir jouer ne doit sauter personne
  // d'impossible : le saut se calcule sur ceux qui sont encore en lice.
  const count = 3;
  const { deal } = createDeal(count, freshDeck(), null);
  deal.phase = 'playing';
  deal.hands = [hand('9S', '4H'), hand('9D', '5H'), hand('3C')];
  deal.pile = [];
  deal.passed = [false, false, false];
  deal.out = [];
  deal.turn = 0;
  applyPlay(deal, 0, ['9S'], count, false);
  applyPlay(deal, 1, ['9D'], count, false);
  ok(deal.turn === 0, 'à trois, damer saute le troisième et rend la main au premier');
}

// ── Les rôles ────────────────────────────────────────────────────────────────
ok(roleName(0, 4) === 'Président', 'le premier sorti est président');
ok(roleName(3, 4) === 'Trou du cul', 'le dernier est trou du cul');
ok(roleName(1, 4) === 'Vice-président', 'à quatre, il y a un vice-président');
ok(roleName(1, 3) === 'Neutre', 'à trois, il n’y a pas de vice quoi que ce soit');
ok(roleName(3, 8) === 'Neutre', 'à huit, la traîne du milieu est neutre');
ok(exchangeSize(0, 4) === 2 && exchangeSize(3, 4) === 2, 'le président échange deux cartes');
ok(exchangeSize(1, 4) === 1, 'le vice-président une seule');
ok(exchangeSize(1, 3) === 0, 'à trois, personne d’autre n’échange');

// ── La distribution ──────────────────────────────────────────────────────────
for (const count of [3, 4, 5, 6, 7, 8]) {
  const { deal } = createDeal(count, freshDeck(), null);
  const total = deal.hands.reduce((s, h) => s + h.length, 0);
  ok(total === 52, `à ${count} : les 52 cartes sont distribuées (${total})`);
  const unique = new Set(deal.hands.flat().map((c) => c.id));
  ok(unique.size === 52, `à ${count} : aucune carte en double`);
  const sizes = deal.hands.map((h) => h.length);
  ok(Math.max(...sizes) - Math.min(...sizes) <= 1,
    `à ${count} : les mains ne diffèrent que d'une carte (${sizes.join(',')})`);
}

// ── L'échange des rôles ──────────────────────────────────────────────────────
{
  const count = 4;
  // places[siège] = place : le siège 0 était président, le siège 3 trou du cul.
  const { deal } = createDeal(count, freshDeck(), [0, 1, 2, 3]);
  const before = deal.hands.map((h) => h.length);
  const bestOfLoser = [...deal.hands[3]].sort((a, b) => strength(b.rank) - strength(a.rank))[0];

  applyExchange(deal, count);

  ok(deal.hands.every((h, i) => h.length === before[i]),
    'l’échange ne change pas le nombre de cartes');
  ok(deal.hands[0].some((c) => c.id === bestOfLoser.id),
    'le président reçoit la meilleure carte du trou du cul');
  ok(!deal.hands[3].some((c) => c.id === bestOfLoser.id),
    'qui ne l’a plus');
  ok(deal.phase === 'playing', 'et la manche peut commencer');
}

// ── Des manches entières, jouées par le bot ──────────────────────────────────
{
  const bot = presidentBot();
  let rounds = 0, stuck = 0, plays = 0, badOrder = 0, badCards = 0;

  for (const count of [3, 4, 5, 6, 7, 8]) {
    for (let n = 0; n < 250; n++) {
      const { deal } = createDeal(count, freshDeck(), n % 2 ? null : shuffled(count));
      if (deal.phase === 'dealing') applyExchange(deal, count);
      deal.phase = 'playing';

      let guard = 0;
      while ((deal.phase as string) === 'playing' && guard++ < 4000) {
        const seat = deal.turn;
        const legal = legalFor(deal, seat, true);
        const last = deal.pile[deal.pile.length - 1];
        const best = last ? { rank: last.rank as string, count: last.cards.length } : null;
        const pick = bot.choose(legal, deal.hands[seat], best);

        if (pick === null) {
          if (deal.pile.length === 0) {
            // Obligé d'entamer : le bot n'a pas le droit de passer.
            if (legal.length === 0) { stuck++; break; }
            const r = applyPlay(deal, seat, legal[0].map((c) => c.id), count, true);
            if (!r.ok) { stuck++; break; }
            plays++;
            continue;
          }
          const r = applyPass(deal, seat, count);
          if (!r.ok) { stuck++; break; }
          continue;
        }

        const r = applyPlay(deal, seat, pick.map((c) => c.id), count, true);
        if (!r.ok) { stuck++; break; }
        plays++;
      }

      if ((deal.phase as string) !== 'scored') { stuck++; continue; }
      rounds++;

      // Tout le monde a une place, une seule, et dans un ordre.
      if (deal.out.length !== count || new Set(deal.out).size !== count) badOrder++;
      // Tout le monde s'est débarrassé de ses cartes SAUF le dernier : la manche
      // s'arrête dès qu'il ne reste qu'un joueur, et ce qui lui reste en main
      // est exactement ce qui fait de lui le trou du cul. Le faire jouer seul
      // n'apprendrait rien à personne.
      const last = deal.out[deal.out.length - 1];
      if (deal.hands.some((h, seat) => seat !== last && h.length > 0)) badCards++;
    }
  }

  console.log(`  ${rounds} manches menées à terme · ${plays} poses`);
  ok(stuck === 0, `aucune manche bloquée (${stuck})`);
  ok(rounds === 1500, `toutes les manches se terminent (${rounds}/1500)`);
  ok(badOrder === 0, `chaque joueur sort exactement une fois (${badOrder})`);
  ok(badCards === 0, `seul le dernier garde des cartes (${badCards})`);
}

function shuffled(count: number): number[] {
  const places = Array.from({ length: count }, (_, i) => i);
  for (let i = places.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [places[i], places[j]] = [places[j], places[i]];
  }
  return places;
}

// ── Le match ─────────────────────────────────────────────────────────────────
{
  const match = createMatch(10, 4);
  ok(match.scores.length === 4, 'un score par siège, pas par équipe');

  // Le siège 0 gagne trois manches d'affilée : 3 + 3 + 3 = 9, pas encore la ligne.
  for (let i = 0; i < 3; i++) applyRound(match, [0, 1, 2, 3], [3, 2, 1, 0]);
  ok(match.scores[0] === 9 && !match.finished, 'sous la ligne, la partie continue');
  ok(match.places?.[0] === 0, 'et les places de la manche sont retenues');

  applyRound(match, [0, 1, 2, 3], [3, 2, 1, 0]);
  ok(match.finished && match.winner === 0, 'passée la ligne, le meneur gagne');

  // Égalité en tête : on rejoue.
  const tie = createMatch(3, 4);
  applyRound(tie, [0, 1, 2, 3], [3, 3, 0, 0]);
  ok(!tie.finished, 'deux joueurs à égalité en tête ne départagent rien');
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
