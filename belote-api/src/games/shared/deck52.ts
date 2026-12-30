// ── Le paquet de 52 ──────────────────────────────────────────────────────────
// Ce que le président, le tamalou et le poker se distribuent. Les treize
// hauteurs sont ici ; ce qu'elles VALENT et laquelle bat laquelle appartient à
// chaque jeu — le trois est la plus faible au président, l'as la plus forte au
// poker, et le roi rouge vaut zéro au tamalou.

import { Card, buildDeck } from './card';

export type Rank =
  | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';

/** Ordre du paquet, pas ordre de force : personne ne joue dans celui-ci. */
export const RANKS: readonly Rank[] =
  ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

export type Card52 = Card<Rank>;

export function buildDeck52(): Card52[] {
  return buildDeck(RANKS);
}

export { SUITS, makeCard, nextSeatOf, parseCard, shuffle } from './card';
export type { Suit } from './card';
