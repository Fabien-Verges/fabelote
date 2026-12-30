// ── Les cartes, vues par la coinche ──────────────────────────────────────────
// Copie de game/cards.ts, élargie là où la coinche diffère : un contrat n'est
// pas forcément une couleur. Le sans-atout n'a aucun atout, le tout-atout en a
// quatre, et ni l'un ni l'autre ne s'exprime dans un type `Suit`.
//
// Les quatre barèmes sont normalisés pour que TOUTE donne vaille 162 points,
// dix de der compris. C'est ce qui permet d'annoncer 110 sans avoir à se demander
// « 110 sur quelle échelle ». Vérifié par coinchecheck.

import { Card, Rank, Suit } from '../shared/deck32';

/** Ce sur quoi on peut prendre : une couleur, sans-atout, ou tout-atout. */
export type Atout = Suit | 'NT' | 'AT';

export const ATOUTS: readonly Atout[] = ['S', 'H', 'D', 'C', 'NT', 'AT'];

/** Une carte est-elle atout dans ce contrat ? */
export function isTrump(card: Card, atout: Atout): boolean {
  if (atout === 'NT') return false;
  if (atout === 'AT') return true;
  return card.suit === atout;
}

// Forces croissantes. À l'atout, le valet puis le neuf passent devant l'as —
// c'est toute la personnalité du jeu, et le tout-atout la généralise aux quatre
// couleurs.
const ORDER_PLAIN: readonly Rank[] = ['7', '8', '9', 'J', 'Q', 'K', 'T', 'A'];
const ORDER_TRUMP: readonly Rank[] = ['7', '8', 'Q', 'K', 'T', 'A', '9', 'J'];

const STRENGTH_PLAIN = Object.fromEntries(ORDER_PLAIN.map((r, i) => [r, i])) as Record<Rank, number>;
const STRENGTH_TRUMP = Object.fromEntries(ORDER_TRUMP.map((r, i) => [r, i])) as Record<Rank, number>;

/** Couleur simple d'un contrat à atout. 30 points par couleur. */
const VALUE_PLAIN: Record<Rank, number> = { A: 11, T: 10, K: 4, Q: 3, J:  2, '9':  0, '8': 0, '7': 0 };
/** Couleur d'atout d'un contrat à atout. 62 points. */
const VALUE_TRUMP: Record<Rank, number> = { J: 20, '9': 14, A: 11, T: 10, K: 4, Q: 3, '8': 0, '7': 0 };
/** Sans-atout : l'as prend du poids pour compenser la disparition du valet. 38 par couleur. */
const VALUE_NT:    Record<Rank, number> = { A: 19, T: 10, K: 4, Q: 3, J:  2, '9':  0, '8': 0, '7': 0 };
/** Tout-atout : quatre couleurs d'atout, donc des valeurs rabotées. 38 par couleur. */
const VALUE_AT:    Record<Rank, number> = { J: 14, '9':  9, A: 6, T: 5, K: 3, Q: 1, '8': 0, '7': 0 };

/** Points des cartes d'une donne, avant le dix de der. */
export const CARD_POINTS_TOTAL = 152;
/** Points des cartes plus le dix de der. Identique pour les trois familles. */
export const DEAL_POINTS_TOTAL = 162;
/** Ce que vaut la paire Roi-Dame d'atout, à un contrat à la couleur. */
export const BELOTE_POINTS = 20;

export function strength(card: Card, atout: Atout): number {
  return isTrump(card, atout) ? STRENGTH_TRUMP[card.rank] : STRENGTH_PLAIN[card.rank];
}

export function value(card: Card, atout: Atout): number {
  if (atout === 'NT') return VALUE_NT[card.rank];
  if (atout === 'AT') return VALUE_AT[card.rank];
  return card.suit === atout ? VALUE_TRUMP[card.rank] : VALUE_PLAIN[card.rank];
}

export function team(seat: number): 0 | 1 {
  return (seat % 2) as 0 | 1;
}

/** Atout d'abord, puis par couleur, la plus forte en tête de chaque couleur. */
export function sortForDisplay(hand: Card[], atout: Atout | null): Card[] {
  const order: Record<Suit, number> = { S: 0, H: 1, D: 2, C: 3 };
  const scale: Atout = atout ?? 'NT';
  return hand.slice().sort((a, b) => {
    // Au tout-atout tout est atout et au sans-atout rien ne l'est : dans les deux
    // cas il n'y a pas de couleur à faire remonter, et l'ordre par couleur suffit.
    if (atout && atout !== 'NT' && atout !== 'AT') {
      if (a.suit === atout && b.suit !== atout) return -1;
      if (b.suit === atout && a.suit !== atout) return 1;
    }
    if (a.suit !== b.suit) return order[a.suit] - order[b.suit];
    return strength(b, scale) - strength(a, scale);
  });
}

/** Libellé français d'un contrat, pour les vues et les journaux. */
export function atoutLabel(atout: Atout): string {
  if (atout === 'NT') return 'sans-atout';
  if (atout === 'AT') return 'tout-atout';
  return { S: 'pique', H: 'cœur', D: 'carreau', C: 'trèfle' }[atout];
}
