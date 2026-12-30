// ── Le paquet de 32 ──────────────────────────────────────────────────────────
// Ce que la belote et la coinche partagent VRAIMENT : l'identité d'une carte,
// un mélange honnête, et « le siège suivant ».
//
// RÈGLE DE CE FICHIER : ne rien partager qui encode une règle.
//
// Une carte s'appelle 'JS' dans les deux jeux, Fisher-Yates est Fisher-Yates, et
// (siège + 1) % n ne décide de rien. Tout le reste — la force d'une carte, sa
// valeur, ce qu'on a le droit de jouer — diffère, et ce qui diffère est copié
// dans chaque jeu plutôt que paramétré ici.
//
// Ce n'est pas de la duplication par paresse. legalMoves() de la belote EST, en
// surface, celui de la coinche pour les contrats à atout ; mais la coinche a le
// sans-atout et le tout-atout, qui ne sont pas des couleurs, et le modèle de
// croyance du bot de belote (game/knowledge.ts) déduit de la frontière EXACTE de
// cette fonction. Le README raconte que confondre deux cas y coûtait 155 cartes
// exclues à tort sur 3 000 donnes. Partager la fonction, c'est accepter qu'une
// modification de la coinche fasse un jour déduire un faux au bot de belote.
//
// Note pour le lecteur suivant : game/cards.ts et ce fichier sont des quasi-
// jumeaux. C'est délibéré — la belote ne devait pas être touchée. Ne les
// déduplique pas « utilement ».

import { randomInt } from 'crypto';

export type Suit = 'S' | 'H' | 'D' | 'C';                          // pique cœur carreau trèfle
export type Rank = '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';  // T = 10
export type CardId = `${Rank}${Suit}`;                             // 'JS' — stable, sert d'identité d'animation

export interface Card {
  id:   CardId;
  suit: Suit;
  rank: Rank;
}

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
export const RANKS: readonly Rank[] = ['7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

export function makeCard(rank: Rank, suit: Suit): Card {
  return { id: `${rank}${suit}` as CardId, rank, suit };
}

export function parseCard(id: CardId): Card {
  return makeCard(id.slice(0, -1) as Rank, id.slice(-1) as Suit);
}

export function buildDeck32(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push(makeCard(rank, suit));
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
