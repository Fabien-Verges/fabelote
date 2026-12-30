// ── Le bot du président ──────────────────────────────────────────────────────
// Correct sans être fort, et remplaçable : la stratégie vit dans une table
// indexée par version, comme celle de la coinche.
//
// Ce qu'il sait : se débarrasser du bas en priorité, ne pas casser un carré pour
// poser une carte, garder ses 2 pour reprendre la main, et ne pas gaspiller une
// grosse carte quand une petite suffit. Ce qu'il ne sait pas : compter ce qui
// est tombé, ni deviner qui garde quoi.

import { Card52 } from '../shared/deck52';
import { strength } from './rules';

export interface PresidentBot {
  /** La combinaison à poser, ou null pour passer. */
  choose(legal: Card52[][], hand: Card52[], best: { rank: string; count: number } | null): Card52[] | null;
}

const v1: PresidentBot = {
  choose(legal, hand, best) {
    if (legal.length === 0) return null;

    // Combien d'exemplaires il reste de chaque hauteur dans notre main : poser
    // une carte d'un carré pour rien, c'est perdre le carré.
    const held = new Map<string, number>();
    for (const card of hand) held.set(card.rank, (held.get(card.rank) ?? 0) + 1);

    const cost = (combo: Card52[]) => {
      const rank = combo[0].rank;
      const breaks = (held.get(rank) ?? 0) - combo.length;   // ce qui reste dépareillé
      return strength(rank as never) * 10       // le plus bas d'abord
        + (breaks > 0 ? 25 : 0)                 // ne pas écorner un groupe
        + (rank === '2' ? 90 : 0);              // garder les 2 pour reprendre
    };

    const sorted = [...legal].sort((a, b) => cost(a) - cost(b));

    // Sur table vide, on entame de son plus bas — et de sa plus grosse
    // combinaison à hauteur égale, parce qu'un carré posé d'entrée est un tour
    // que personne ne reprend.
    if (!best) {
      const cheapest = sorted[0][0].rank;
      const sameRank = sorted.filter((c) => c[0].rank === cheapest);
      return sameRank.reduce((a, b) => (b.length > a.length ? b : a));
    }

    // Sinon on monte au moins cher. Passer plutôt que lâcher un 2 quand la
    // table ne vaut rien : garder la reprise vaut mieux qu'un tour gagné.
    const pick = sorted[0];
    if (pick[0].rank === '2' && best.count === 1) {
      const other = sorted.find((c) => c[0].rank !== '2');
      if (!other) return Math.random() < 0.35 ? pick : null;
    }
    return pick;
  },
};

export const BOTS: Record<string, PresidentBot> = { v1 };

export function presidentBot(): PresidentBot {
  return BOTS[process.env.PRESIDENT_BOT ?? 'v1'] ?? v1;
}
