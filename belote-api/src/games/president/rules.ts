// ── Les règles du président ──────────────────────────────────────────────────
// Module pur. Pas de plis, pas d'atout, pas d'équipes : on se débarrasse de ses
// cartes, et l'ordre dans lequel la table y arrive donne les rôles de la manche
// suivante.
//
// La règle qui fait le jeu tient en une phrase : on pose autant de cartes que le
// précédent, toutes de la même hauteur, et au moins aussi fort — ou on passe.
//
// AU MOINS aussi fort, et non strictement : poser EXACTEMENT la même hauteur est
// permis, et c'est « damer ». Cela ne monte pas la table d'un cran, mais cela
// saute le tour du joueur suivant — la seule façon de reprendre la main sans
// avoir de quoi surenchérir.

import { Card52, Rank } from '../shared/deck52';

/** Du plus faible au plus fort. Le 2 est au sommet, au-dessus de l'as. */
export const ORDER: readonly Rank[] =
  ['3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A', '2'];

const STRENGTH = Object.fromEntries(ORDER.map((r, i) => [r, i])) as Record<Rank, number>;

export function strength(rank: Rank): number {
  return STRENGTH[rank];
}

/** Ce qui est posé sur la table : une hauteur, en un certain nombre d'exemplaires. */
export interface Play {
  seat:  number;
  cards: Card52[];
  rank:  Rank;
}

/** Toutes les combinaisons d'une main : n exemplaires d'une même hauteur. */
export function combinations(hand: Card52[]): Card52[][] {
  const bySuitless = new Map<Rank, Card52[]>();
  for (const card of hand) {
    const list = bySuitless.get(card.rank) ?? [];
    list.push(card);
    bySuitless.set(card.rank, list);
  }

  const out: Card52[][] = [];
  for (const cards of bySuitless.values()) {
    // Un carré contient un brelan, qui contient une paire : on énumère toutes
    // les tailles, parce qu'on a le droit de n'en poser qu'une partie.
    for (let size = 1; size <= cards.length; size++) {
      out.push(cards.slice(0, size));
    }
  }
  return out;
}

/**
 * Ce que `seat` a le droit de poser.
 *
 * Table vide : n'importe quelle combinaison. Sinon : le même nombre de cartes,
 * de la même hauteur ou plus fort. L'égalité, c'est le DAM : elle passe, et elle
 * saute le suivant. Passer est toujours permis et n'est pas listé ici — c'est une
 * action, pas une carte.
 *
 * La règle « on ne finit pas sur un 2 » est appliquée avec une soupape : elle ne
 * s'applique que s'il reste un autre coup jouable. Sans ça, une main de deux 2
 * n'aurait aucun coup légal et la manche se bloquerait.
 */
export function legalPlays(
  hand: Card52[],
  /** La dernière combinaison posée, ou null si la table est vide. */
  best: { rank: Rank; count: number } | null,
  /** Interdit-on de terminer sa main sur un 2 ? */
  noFinishOnTwo: boolean,
): Card52[][] {
  const all = combinations(hand);

  const fitting = best === null
    ? all
    : all.filter((c) => c.length === best.count && strength(c[0].rank) >= strength(best.rank));

  if (!noFinishOnTwo) return fitting;

  const allowed = fitting.filter(
    (c) => !(c.length === hand.length && c[0].rank === '2'),
  );
  // La soupape : plutôt bloquer la règle que bloquer la table.
  return allowed.length > 0 ? allowed : fitting;
}

/** Les cartes qu'un joueur cède lors de l'échange : ses plus fortes. */
export function bestCards(hand: Card52[], count: number): Card52[] {
  return [...hand].sort((a, b) => strength(b.rank) - strength(a.rank)).slice(0, count);
}

/** Et celles qu'il donne quand il doit donner ses pires : ses plus faibles. */
export function worstCards(hand: Card52[], count: number): Card52[] {
  return [...hand].sort((a, b) => strength(a.rank) - strength(b.rank)).slice(0, count);
}

/**
 * Le nom d'une place, à une table de `count`.
 *
 * Trois joueurs n'ont pas de vice quoi que ce soit, et huit ont une longue
 * traîne de neutres — d'où un calcul plutôt qu'une table figée.
 */
export function roleName(place: number, count: number): string {
  if (place === 0) return 'Président';
  if (place === count - 1) return 'Trou du cul';
  if (count >= 4 && place === 1) return 'Vice-président';
  if (count >= 4 && place === count - 2) return 'Vice-trou du cul';
  return 'Neutre';
}

/** Combien de cartes s'échangent entre la place `place` et son symétrique. */
export function exchangeSize(place: number, count: number): number {
  if (place === 0 || place === count - 1) return 2;
  if (count >= 4 && (place === 1 || place === count - 2)) return 1;
  return 0;
}
