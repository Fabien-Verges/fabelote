// ── Le poker, vérifié isolément ──────────────────────────────────────────────
// Deux choses se vérifient ici, et ce sont celles que les implémentations
// ratent : l'ÉVALUATION d'une main, et les POTS ANNEXES.
//
// L'évaluation est balayée exhaustivement sur les cinq cartes, parce qu'une
// erreur y est invisible à l'œil et décide de qui ramasse. Les pots sont testés
// sur les cas qui font les disputes : un tapis court face à deux gros, un joueur
// couché après avoir misé, un partage qui ne tombe pas juste.
//
//     npm run pokercheck

import { Card52, buildDeck52, parseCard, shuffle } from '../games/shared/deck52';
import { Category, best, describe, score5 } from '../games/poker/hand';
import { buildPots, splitPot } from '../games/poker/pot';
import {
  Deal, applyAction, createDeal, isBetting, openPreflop, optionsFor, potTotal,
} from '../games/poker/deal';
import { LEVELS, applyHand, blinds, createMatch } from '../games/poker/match';
import { pokerBot, preflopStrength } from '../games/poker/bot';
import { randomInt } from 'crypto';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};
const h = (...ids: string[]): Card52[] => ids.map((id) => parseCard(id));

console.log('\n── Poker ───────────────────────────────────────────────────────\n');

// ── Les catégories ───────────────────────────────────────────────────────────
const cat = (...ids: string[]) => score5(h(...ids)).category;

ok(cat('AS', 'KS', 'QS', 'JS', 'TS') === Category.StraightFlush, 'quinte flush royale');
ok(cat('9H', '8H', '7H', '6H', '5H') === Category.StraightFlush, 'quinte flush');
ok(cat('7S', '7H', '7D', '7C', 'KS') === Category.FourOfAKind, 'carré');
ok(cat('7S', '7H', '7D', 'KC', 'KS') === Category.FullHouse, 'full');
ok(cat('AS', 'JS', '8S', '5S', '2S') === Category.Flush, 'couleur');
ok(cat('9H', '8S', '7D', '6C', '5H') === Category.Straight, 'quinte');
ok(cat('7S', '7H', '7D', 'KC', '2S') === Category.ThreeOfAKind, 'brelan');
ok(cat('7S', '7H', 'KD', 'KC', '2S') === Category.TwoPair, 'deux paires');
ok(cat('7S', '7H', 'KD', '9C', '2S') === Category.Pair, 'paire');
ok(cat('AS', 'JH', '8D', '5C', '2S') === Category.HighCard, 'hauteur');

// ── La roue : l'as vaut un, et seulement là ──────────────────────────────────
ok(cat('AS', '2H', '3D', '4C', '5S') === Category.Straight, 'A-2-3-4-5 est une quinte');
ok(score5(h('AS', '2H', '3D', '4C', '5S')).kickers[0] === 5,
  'et sa hauteur est le cinq, pas l’as');
ok(score5(h('6S', '5H', '4D', '3C', '2S')).score > score5(h('AS', '2H', '3D', '4C', '5S')).score,
  'la quinte au six bat la roue');
ok(cat('AS', '2S', '3S', '4S', '5S') === Category.StraightFlush, 'la roue en couleur est une quinte flush');
ok(cat('AS', 'KH', 'QD', 'JC', '9S') === Category.HighCard, 'A-K-D-V-9 n’est pas une quinte');
ok(cat('2S', '3H', '4D', '5C', '7S') === Category.HighCard, 'ni 2-3-4-5-7');

// ── Les comparaisons qui font les disputes ───────────────────────────────────
const beats = (a: string[], b: string[]) => score5(h(...a)).score > score5(h(...b)).score;

ok(beats(['AS','AH','AD','AC','2S'], ['KS','KH','KD','KC','AS']), 'carré d’as > carré de rois');
ok(beats(['7S','7H','7D','2C','2S'], ['6S','6H','6D','AC','AS']), 'full aux 7 > full aux 6');
ok(beats(['AS','KS','5S','4S','2S'], ['QH','JH','9H','5H','3H']), 'couleur à l’as > couleur à la dame');
ok(beats(['AS','AH','KD','KC','QS'], ['AS','AH','KD','KC','JS']), 'à deux paires égales, le kicker départage');
ok(score5(h('AS','AH','KD','KC','QS')).score === score5(h('AD','AC','KH','KS','QD')).score,
  'les couleurs ne départagent rien : deux mains identiques sont égales');

// ── Sept cartes : la meilleure des vingt et une combinaisons ─────────────────
{
  const hand = best(h('AS', 'AH', 'KD', 'KC', 'KS', '2C', '7D'));
  ok(hand.category === Category.FullHouse, 'sept cartes : le full est trouvé');
  ok(hand.kickers[0] === 13 && hand.kickers[1] === 14, 'full aux rois par les as');

  const flush = best(h('2S', '5S', '9S', 'JS', 'KS', 'AH', 'AD'));
  ok(flush.category === Category.Flush, 'la couleur est préférée à la paire d’as');

  const wheel = best(h('AS', '2H', '3D', '4C', '5S', 'KH', 'QD'));
  ok(wheel.category === Category.Straight, 'la roue est trouvée parmi sept cartes');
}

// ── Balayage : toute main de cinq cartes se classe, et sans exception ────────
{
  const deck = buildDeck52();
  let seen = 0;
  const counts = new Map<Category, number>();
  for (let a = 0; a < 52; a++)
    for (let b = a + 1; b < 52; b++)
      for (let c = b + 1; c < 52; c++)
        for (let d = c + 1; d < 52; d++)
          for (let e = d + 1; e < 52; e++) {
            const s = score5([deck[a], deck[b], deck[c], deck[d], deck[e]]);
            counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
            seen++;
          }

  ok(seen === 2598960, `les 2 598 960 mains de cinq cartes sont classées (${seen})`);
  // Les effectifs exacts du poker. S'ils tombent juste, l'évaluateur est juste :
  // une seule main mal classée déplacerait deux compteurs.
  ok(counts.get(Category.StraightFlush) === 40,    `quintes flush : ${counts.get(Category.StraightFlush)}`);
  ok(counts.get(Category.FourOfAKind) === 624,     `carrés : ${counts.get(Category.FourOfAKind)}`);
  ok(counts.get(Category.FullHouse) === 3744,      `fulls : ${counts.get(Category.FullHouse)}`);
  ok(counts.get(Category.Flush) === 5108,          `couleurs : ${counts.get(Category.Flush)}`);
  ok(counts.get(Category.Straight) === 10200,      `quintes : ${counts.get(Category.Straight)}`);
  ok(counts.get(Category.ThreeOfAKind) === 54912,  `brelans : ${counts.get(Category.ThreeOfAKind)}`);
  ok(counts.get(Category.TwoPair) === 123552,      `deux paires : ${counts.get(Category.TwoPair)}`);
  ok(counts.get(Category.Pair) === 1098240,        `paires : ${counts.get(Category.Pair)}`);
  ok(counts.get(Category.HighCard) === 1302540,    `hauteurs : ${counts.get(Category.HighCard)}`);
}

// ── Les pots annexes ─────────────────────────────────────────────────────────
{
  // Trois joueurs à 50, 200 et 200 : un pot principal de 150, un annexe de 300.
  const pots = buildPots([
    { seat: 0, amount: 50,  folded: false },
    { seat: 1, amount: 200, folded: false },
    { seat: 2, amount: 200, folded: false },
  ]);
  ok(pots.length === 2, `deux pots (${pots.length})`);
  ok(pots[0].amount === 150 && pots[0].eligible.length === 3, 'le pot principal fait 150, pour trois');
  ok(pots[1].amount === 300 && pots[1].eligible.length === 2, 'l’annexe fait 300, pour deux');
  ok(!pots[1].eligible.includes(0), 'le tapis court ne touche pas l’annexe');
  ok(pots[0].amount + pots[1].amount === 450, 'et rien ne se perd en route');
}

{
  // Un joueur couché après avoir misé : ses jetons restent, lui non.
  const pots = buildPots([
    { seat: 0, amount: 100, folded: true  },
    { seat: 1, amount: 100, folded: false },
    { seat: 2, amount: 100, folded: false },
  ]);
  ok(pots.length === 1 && pots[0].amount === 300, 'les jetons du couché restent au pot');
  ok(!pots[0].eligible.includes(0), 'mais il ne peut pas le gagner');
  ok(pots[0].eligible.length === 2, 'seuls les deux autres y prétendent');
}

{
  // Tout le monde à la même hauteur : un seul pot.
  const pots = buildPots([
    { seat: 0, amount: 80, folded: false },
    { seat: 1, amount: 80, folded: false },
  ]);
  ok(pots.length === 1 && pots[0].amount === 160, 'mises égales, un seul pot');
}

{
  // Un partage qui ne tombe pas juste : le reste va au premier à gauche du bouton.
  const shares = splitPot(101, [2, 3], 2, 4);
  ok(shares.get(2)! + shares.get(3)! === 101, 'le pot est entièrement distribué');
  ok(shares.get(2) === 51 && shares.get(3) === 50, 'et le jeton en trop va au premier à gauche du bouton');

  const three = splitPot(100, [0, 1, 2], 0, 4);
  ok([...three.values()].reduce((a, b) => a + b, 0) === 100, 'à trois aussi, rien ne se perd');
}

// ── Une main, de bout en bout ────────────────────────────────────────────────
{
  const { deal } = createDeal(3, [1000, 1000, 1000], 0, 10, 20);
  ok(deal.hole.every((c) => c.length === 2), 'deux cartes fermées à chacun');
  ok(deal.deck.length === 52 - 6, 'et le reste au talon');

  openPreflop(deal);
  ok(deal.bet[1] === 10 && deal.bet[2] === 20, 'les blindes sont posées');
  ok(deal.toCall === 20, 'la mise à suivre est la grosse blinde');
  ok(deal.turn === 0, 'la parole va à gauche de la grosse blinde');

  const o = optionsFor(deal, 0);
  ok(o.toCall === 20 && !o.canCheck, 'on ne checke pas devant une blinde');
  ok(o.minRaiseTo === 40, 'la relance minimum est le double');
  ok(!applyAction(deal, 1, 'call').ok, 'on ne parle pas hors de son tour');
  ok(!applyAction(deal, 0, 'check').ok, 'ni ne checke quand il y a à suivre');
  ok(!applyAction(deal, 0, 'raise', 30).ok, 'ni ne relance en dessous du minimum');
  ok(applyAction(deal, 0, 'raise', 60).ok, 'une relance à 60 passe');
  ok(deal.toCall === 60 && deal.minRaise === 40, 'la mise et le pas de relance suivent');
}

{
  // Tête-à-tête : le bouton est petite blinde et parle en premier.
  const { deal } = createDeal(2, [500, 500], 0, 10, 20);
  openPreflop(deal);
  ok(deal.bet[0] === 10 && deal.bet[1] === 20, 'le bouton est petite blinde');
  ok(deal.turn === 0, 'et il parle le premier avant le flop');
}

{
  // Tout le monde se couche sauf un : la main est finie, sans montrer.
  const { deal } = createDeal(3, [1000, 1000, 1000], 0, 10, 20);
  openPreflop(deal);
  applyAction(deal, 0, 'fold');
  applyAction(deal, 1, 'fold');
  ok((deal.phase as string) === 'scored', 'la main s’arrête quand il ne reste qu’un joueur');
  ok(deal.score!.showdown.length === 0, 'et personne ne montre son jeu');
  ok(deal.score!.delta[2] > 0, 'celui qui reste ramasse');
  ok(deal.score!.delta.reduce((a, b) => a + b, 0) === 0, 'et la somme des gains est nulle');
}

// ── Beaucoup de mains, jouées par les bots ───────────────────────────────────
{
  const bot = pokerBot();
  let hands = 0, stuck = 0, chipsLost = 0, showdowns = 0;

  for (const count of [2, 3, 4, 6, 8]) {
    for (let n = 0; n < 300; n++) {
      const stacks = Array.from({ length: count }, () => 1000);
      const total = stacks.reduce((a, b) => a + b, 0);
      const { deal } = createDeal(count, stacks, randomInt(count), 10, 20);
      openPreflop(deal);

      let guard = 0;
      while (isBetting(deal) && guard++ < 500) {
        const seat = deal.turn;
        if (deal.folded[seat] || deal.allIn[seat] || deal.out[seat]) { stuck++; break; }
        const o = optionsFor(deal, seat);
        const d = bot.decide({
          hole: deal.hole[seat], board: deal.board, options: o,
          pot: potTotal(deal), stack: deal.stacks[seat],
          live: deal.folded.filter((f) => !f).length, bigBlind: 20,
          roll: () => randomInt(10_000) / 10_000,
        });
        const r = applyAction(deal, seat, d.kind, d.to);
        if (!r.ok) { stuck++; break; }
      }

      if ((deal.phase as string) !== 'scored') { stuck++; continue; }
      hands++;
      if (deal.score!.showdown.length > 0) showdowns++;

      // Les jetons ne se créent ni ne se perdent : c'est l'invariant qui
      // attrape une erreur de pot annexe, et il n'y en a pas d'autre.
      const after = deal.stacks.reduce((a, b) => a + b, 0);
      if (after !== total) chipsLost++;
      if (deal.score!.delta.reduce((a, b) => a + b, 0) !== 0) chipsLost++;
    }
  }

  console.log(`  ${hands} mains jouées · ${showdowns} abattages`);
  ok(stuck === 0, `aucune main bloquée (${stuck})`);
  ok(hands === 1500, `toutes les mains se terminent (${hands}/1500)`);
  // Une fourchette large, et assumée comme telle.
  //
  // Une table qui abat TOUJOURS est une table où personne ne se couche ; une
  // qui n'abat jamais est une table où personne ne suit. Les deux extrêmes sont
  // des bugs, et c'est ce que ce seuil attrape.
  //
  // Entre les deux, le chiffre est une affaire de goût de jeu, pas de justesse :
  // il tourne ici autour de 85 %, là où une vraie table serrée est plutôt vers
  // 25 %. Avec mille jetons de tapis et vingt de grosse blinde, suivre coûte
  // 2 % de son tapis — un bot qui ne bluffe pas et ne lit personne n'a aucune
  // raison de se coucher plus souvent. Resserrer cela demande un bot qui mise
  // pour faire coucher, c'est-à-dire une v2 : la table BOTS est là pour ça.
  const rate = showdowns / hands;
  ok(rate > 0.05 && rate < 0.98,
    `la table n'abat ni toujours ni jamais (${Math.round(rate * 100)} %)`);
  ok(chipsLost === 0, `aucun jeton créé ni perdu (${chipsLost})`);
}

// ── La durée d'un tournoi ────────────────────────────────────────────────────
// Une main juste ne fait pas un tournoi jouable. Ce qu'on mesure ici, c'est la
// seule chose que les mains prises une par une ne disent pas : combien de temps
// une table met à désigner un vainqueur.
//
// Les deux bornes sont des bugs, pas des goûts. Un tournoi qui finit en trois
// mains veut dire que tout le monde fait tapis à chaque coup — c'est arrivé,
// et le premier tapis de vérification s'est vidé avant d'avoir vu un flop. Un
// tournoi qui ne finit jamais veut dire que les blindes ne montent pas.
{
  const bot = pokerBot();
  const lengths: number[] = [];

  for (const count of [2, 4, 6, 8]) {
    for (let n = 0; n < 40; n++) {
      const match = createMatch(count, 1000, 10, randomInt(count));
      let played = 0;
      while (!match.finished && played < 400) {
        const b = blinds(match);
        const { deal } = createDeal(count, match.stacks.slice(), match.button, b.small, b.big);
        openPreflop(deal);
        let guard = 0;
        while (isBetting(deal) && guard++ < 500) {
          const seat = deal.turn;
          if (deal.folded[seat] || deal.allIn[seat] || deal.out[seat]) break;
          const d = bot.decide({
            hole: deal.hole[seat], board: deal.board, options: optionsFor(deal, seat),
            pot: potTotal(deal), stack: deal.stacks[seat],
            live: deal.folded.filter((f) => !f).length, bigBlind: b.big,
            roll: () => randomInt(10_000) / 10_000,
          });
          if (!applyAction(deal, seat, d.kind, d.to).ok) break;
        }
        if ((deal.phase as string) !== 'scored') break;
        applyHand(match, deal.stacks, deal.score!.delta);
        played++;
      }
      if (match.finished) lengths.push(played);
    }
  }

  lengths.sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)];
  console.log(`  ${lengths.length} tournois · médiane ${median} mains`);
  ok(lengths.length === 160, `tous les tournois désignent un vainqueur (${lengths.length}/160)`);
  ok(median >= 15 && median <= 150, `un tournoi dure une soirée, pas trois mains (${median})`);
}

// ── Le tournoi ───────────────────────────────────────────────────────────────
{
  const match = createMatch(3, 1000, 5, 0);
  ok(match.stacks.every((s) => s === 1000), 'tapis identiques au départ');

  for (let i = 0; i < 4; i++) applyHand(match, match.stacks, [0, 0, 0]);
  ok(match.level === 0, 'les blindes ne montent pas avant l’heure');
  applyHand(match, match.stacks, [0, 0, 0]);
  ok(match.level === 1, 'au bout de cinq mains, elles montent');

  applyHand(match, [3000, 0, 0], [2000, -1000, -1000]);
  ok(match.finished && match.winner === 0, 'quand il ne reste qu’un tapis, c’est fini');
  ok(LEVELS.length >= 6, 'et il y a de quoi monter longtemps');
}

// ── Le bot évalue ses départs dans le bon ordre ──────────────────────────────
{
  const s = (a: string, b: string) => preflopStrength(h(a, b));
  ok(s('AS', 'AH') > s('KS', 'KH'), 'une paire d’as vaut mieux qu’une paire de rois');
  ok(s('KS', 'KH') > s('AS', 'KH'), 'une paire de rois vaut mieux qu’as-roi dépareillé');
  ok(s('AS', 'KS') > s('AS', 'KH'), 'assorti vaut mieux que dépareillé');
  ok(s('AS', 'AH') > s('7S', '2H'), 'et tout vaut mieux que 7-2');
}

ok(describe(best(h('AS','AH','AD','AC','KS','2H','3D'))).startsWith('Carré'), 'les mains se nomment');

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
