// ── Ce qu'une carte est, avant d'être une règle ──────────────────────────────
// Une couleur, une hauteur, un identifiant stable. Fisher-Yates. « Le siège
// suivant ». Rien d'autre.
//
// La hauteur est une simple chaîne ici : c'est chaque paquet qui déclare les
// siennes — huit pour la belote, treize pour un jeu de 52, dix-huit pour le
// tarot. Ce module ne sait pas combien il y en a, et c'est exactement pourquoi
// il peut être partagé sans rien encoder.
//
// Voir l'en-tête de deck32.ts pour la règle qui gouverne ce dossier : ne rien
// partager qui encode une règle.

import { randomInt } from 'crypto';

export type Suit = 'S' | 'H' | 'D' | 'C';                          // pique cœur carreau trèfle

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];

export interface Card<R extends string = string> {
  /** 'JS' — stable, et sert d'identité d'animation côté client. */
  id:   string;
  suit: Suit;
  rank: R;
}

export function makeCard<R extends string>(rank: R, suit: Suit): Card<R> {
  return { id: `${rank}${suit}`, rank, suit };
}

export function parseCard<R extends string>(id: string): Card<R> {
  return makeCard(id.slice(0, -1) as R, id.slice(-1) as Suit);
}

/** Toutes les cartes d'un jeu de couleurs françaises, dans l'ordre donné. */
export function buildDeck<R extends string>(ranks: readonly R[]): Card<R>[] {
  const deck: Card<R>[] = [];
  for (const suit of SUITS) for (const rank of ranks) deck.push(makeCard(rank, suit));
  return deck;
}

/**
 * Fisher–Yates avec crypto.randomInt. `sort(() => Math.random() - .5)` est à la
 * fois biaisé et prédictible, ce qui pour un jeu de cartes veut dire trichable.
 */
export function shuffle<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Le siège suivant à une table de `count`. Ne décide de rien, donc partageable. */
export function nextSeatOf(seat: number, count: number): number {
  return (seat + 1) % count;
}
