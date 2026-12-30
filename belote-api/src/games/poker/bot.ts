// ── Le bot de poker ──────────────────────────────────────────────────────────
// Correct sans être fort, et remplaçable — même dispositif que les autres jeux.
//
// Il ne bluffe pas et ne lit personne. Il estime la force de sa main, la compare
// à ce qu'on lui demande de payer, et décide. C'est assez pour une table qui
// tourne, et honnête : un bot qui bluffe au hasard n'est pas un bot qui bluffe,
// c'est un bot qui se trompe.
//
// L'estimation d'avant-flop vient d'une table de départs classée ; après le
// flop, elle vient de la force réelle des sept cartes.

import { Card52 } from '../shared/deck52';
import { Category, best, rankValue } from './hand';
import { Options } from './deal';

export interface PokerBot {
  decide(ctx: BotContext): { kind: 'fold' | 'check' | 'call' | 'raise' | 'allin'; to?: number };
}

export interface BotContext {
  hole:    Card52[];
  board:   Card52[];
  options: Options;
  /** Ce qui est déjà au pot, pour juger la cote. */
  pot:     number;
  stack:   number;
  /** Combien de joueurs sont encore dans le coup. */
  live:    number;
  bigBlind: number;
  /** 0 → 1, le hasard du bot. Injecté pour rester rejouable. */
  roll:    () => number;
}

/**
 * La force d'une main d'avant-flop, de 0 à 1.
 *
 * Une paire d'as vaut 1, deux cartes dépareillées et basses valent presque 0.
 * Les cartes assorties et les cartes voisines valent plus que la somme de leurs
 * hauteurs, parce qu'elles peuvent devenir une couleur ou une quinte.
 */
export function preflopStrength(hole: Card52[]): number {
  const [a, b] = hole;
  const hi = Math.max(rankValue(a.rank), rankValue(b.rank));
  const lo = Math.min(rankValue(a.rank), rankValue(b.rank));
  const pair    = a.rank === b.rank;
  const suited  = a.suit === b.suit;
  const gap     = hi - lo;

  if (pair) return Math.min(1, 0.5 + (hi - 2) / 24);

  let score = (hi - 2) / 24 + (lo - 2) / 40;
  if (suited) score += 0.10;
  if (gap === 1) score += 0.07;
  else if (gap === 2) score += 0.04;
  else if (gap > 4) score -= 0.05;
  return Math.max(0, Math.min(0.95, score));
}

/** La force après le flop : la catégorie réellement tenue, ramenée sur 0 → 1. */
export function madeStrength(hole: Card52[], board: Card52[]): number {
  const hand = best([...hole, ...board]);
  const byCategory: Record<Category, number> = {
    [Category.HighCard]:      0.15,
    [Category.Pair]:          0.40,
    [Category.TwoPair]:       0.62,
    [Category.ThreeOfAKind]:  0.75,
    [Category.Straight]:      0.84,
    [Category.Flush]:         0.89,
    [Category.FullHouse]:     0.94,
    [Category.FourOfAKind]:   0.98,
    [Category.StraightFlush]: 1,
  };
  // La hauteur départage à l'intérieur d'une catégorie : une paire d'as n'est
  // pas une paire de deux.
  const kicker = ((hand.kickers[0] ?? 2) - 2) / 12;
  return Math.min(1, byCategory[hand.category] + kicker * 0.06);
}

const v1: PokerBot = {
  decide(ctx) {
    const { options: o, pot, stack, bigBlind, roll } = ctx;
    const strength = ctx.board.length === 0
      ? preflopStrength(ctx.hole)
      : madeStrength(ctx.hole, ctx.board);

    // Plus il y a de monde dans le coup, plus il faut de main pour y rester.
    //
    // Le seuil est plus haut AVANT le flop qu'après, et c'est ce qui fait la
    // différence entre un joueur et un suiveur : deux cartes quelconques valent
    // toujours quelque chose, mais rarement assez. Sans cette distinction les
    // bots allaient à l'abattage 96 fois sur 100 — une table où personne ne se
    // couche n'est pas une table de poker.
    const crowd = 1 + Math.max(0, ctx.live - 2) * 0.06;
    const floor = ctx.board.length === 0 ? 0.46 : 0.34;
    const need  = Math.min(0.92, floor * crowd);

    // La cote : ce qu'on paie rapporté à ce qu'on peut gagner.
    const odds = o.toCall > 0 ? o.toCall / (pot + o.toCall) : 0;

    if (o.toCall === 0) {
      // Rien à payer. On mise avec une main correcte, on checke sinon.
      //
      // Le seuil est bas exprès : à 0,72 le bot ne misait jamais après le flop —
      // une paire vaut 0,40, deux paires 0,62 — et toute la table checkait
      // jusqu'à l'abattage. Ne jamais miser n'est pas de la prudence, c'est
      // renoncer à gagner quoi que ce soit avec une main qui tient.
      if (strength > 0.52 && o.canRaise && roll() < 0.62) {
        const target = Math.min(o.allInTo, Math.max(o.minRaiseTo, Math.round(pot * 0.6)));
        return target >= o.allInTo ? { kind: 'allin' } : { kind: 'raise', to: target };
      }
      return { kind: 'check' };
    }

    // Payer coûte plus que ce que la main vaut : on se couche.
    if (strength < Math.max(need, odds * 1.15)) {
      // Sauf si c'est vraiment donné — une grosse blinde sur un gros pot.
      if (o.toCall <= bigBlind && strength > 0.38 && o.canCall) return { kind: 'call' };
      return { kind: 'fold' };
    }

    // Très forte : on relance.
    if (strength > 0.80 && o.canRaise && roll() < 0.75) {
      const target = Math.min(o.allInTo, Math.max(o.minRaiseTo, Math.round((pot + o.toCall) * 0.7)));
      return target >= o.allInTo ? { kind: 'allin' } : { kind: 'raise', to: target };
    }

    if (o.canCall) return { kind: 'call' };
    // Plus assez pour suivre : c'est le tapis ou rien.
    return stack > 0 ? { kind: 'allin' } : { kind: 'fold' };
  },
};

export const BOTS: Record<string, PokerBot> = { v1 };

export function pokerBot(): PokerBot {
  return BOTS[process.env.POKER_BOT ?? 'v1'] ?? v1;
}
