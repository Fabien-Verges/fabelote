// ── Ce que vaut une main de blackjack ────────────────────────────────────────
// Pur : des cartes entrent, un total sort. Partagé par la donne, le bot et le
// banc d'essai.

import { Card52, Rank } from '../shared/deck52';

/**
 * Une carte sortie du sabot. `n` est son rang de sortie dans la main en cours.
 *
 * Le sabot contient six paquets : deux dames de pique peuvent être sur le tapis
 * en même temps, et `id` ne suffit donc plus à dire de quelle carte on parle.
 */
export interface Dealt extends Card52 { n: number }

/** L'as vaut onze ici ; c'est `total` qui le ramène à un quand il le faut. */
export function pointsOf(rank: Rank): number {
  if (rank === 'A') return 11;
  if (rank === 'T' || rank === 'J' || rank === 'Q' || rank === 'K') return 10;
  return Number(rank);
}

export interface Total {
  points: number;
  /** Un as y compte encore pour onze : tirer ne peut pas faire sauter. */
  soft: boolean;
}

export function total(cards: readonly Card52[]): Total {
  let points = 0;
  let aces = 0;
  for (const card of cards) {
    points += pointsOf(card.rank);
    if (card.rank === 'A') aces++;
  }
  while (points > 21 && aces > 0) { points -= 10; aces--; }
  return { points, soft: aces > 0 };
}

/** Vingt et un en deux cartes. Après une séparation, ça n'en est plus un. */
export function isNatural(cards: readonly Card52[]): boolean {
  return cards.length === 2 && total(cards).points === 21;
}
