// ── Ce qu'on a le droit de jouer, et qui ramasse ─────────────────────────────
// Le tarot a la contrainte de jeu la plus stricte des jeux de ce salon. On ne
// choisit pas seulement de suivre : quand on coupe, il faut MONTER, et si l'on
// ne peut pas monter on doit couper quand même. Un joueur ne garde donc ses
// atouts que tant qu'il a la couleur.
//
// Trois cas, dans cet ordre, et c'est l'ordre qui fait la règle :
//
//   1. On a la couleur demandée → on la fournit.
//   2. On ne l'a pas → on coupe, en montant sur le plus fort atout déjà posé si
//      on le peut. Si on ne peut pas monter, on « pisse » : n'importe quel
//      atout, mais un atout.
//   3. On n'a ni la couleur ni d'atout → tout est permis.
//
// L'EXCUSE échappe à tout : elle se joue quand on veut, ne prend jamais le pli,
// et rentre dans le tas de celui qui l'a jouée. Elle ne dispense pas de la règle
// pour le reste du pli — l'avoir dans sa main n'autorise pas à ne pas couper.

import { TarotCard, strength } from './cards';

/** La couleur demandée par un pli, ou 'atout'. L'excuse d'entame ne demande rien. */
export type Demand = TarotCard['suit'] | 'A' | null;

export function demandOf(trick: readonly TarotCard[]): Demand {
  for (const card of trick) {
    if (card.kind === 'excuse') continue;
    return card.kind === 'atout' ? 'A' : card.suit;
  }
  return null;
}

/** Le plus fort atout déjà posé sur ce pli, ou 0 s'il n'y en a pas. */
export function highestAtout(trick: readonly TarotCard[]): number {
  let best = 0;
  for (const card of trick) if (card.kind === 'atout') best = Math.max(best, card.atout!);
  return best;
}

/**
 * Les cartes jouables d'une main, sur un pli donné.
 *
 * L'excuse est TOUJOURS dans le résultat quand on l'a. Ce n'est pas une
 * exception généreuse : c'est la seule carte du jeu qu'on peut jeter sans
 * fournir, et c'est ce qui permet de la garder au chaud jusqu'à la fin.
 */
export function legalCards(hand: readonly TarotCard[], trick: readonly TarotCard[]): TarotCard[] {
  const excuse = hand.filter((c) => c.kind === 'excuse');
  const demand = demandOf(trick);
  if (demand === null) return hand.slice();

  const rest = hand.filter((c) => c.kind !== 'excuse');
  const atouts = rest.filter((c) => c.kind === 'atout');

  if (demand === 'A') {
    if (atouts.length === 0) return hand.slice();
    // Monter si l'on peut ; sinon n'importe quel atout.
    const over = atouts.filter((c) => c.atout! > highestAtout(trick));
    return [...(over.length > 0 ? over : atouts), ...excuse];
  }

  const followers = rest.filter((c) => c.kind === 'suit' && c.suit === demand);
  if (followers.length > 0) return [...followers, ...excuse];

  if (atouts.length === 0) return hand.slice();
  const over = atouts.filter((c) => c.atout! > highestAtout(trick));
  return [...(over.length > 0 ? over : atouts), ...excuse];
}

export function isLegal(
  hand: readonly TarotCard[], trick: readonly TarotCard[], card: TarotCard,
): boolean {
  return legalCards(hand, trick).some((c) => c.id === card.id);
}

/**
 * Qui ramasse. L'index est celui de la carte DANS le pli, pas un siège : c'est
 * l'appelant qui sait qui a entamé.
 *
 * L'excuse ne gagne jamais, même seule au monde — un pli de trois excuses
 * n'existe pas, mais un pli entamé à l'excuse et coupé par personne, si : c'est
 * alors la première carte non-excuse qui l'emporte.
 */
export function trickWinner(trick: readonly TarotCard[]): number {
  const demand = demandOf(trick);
  if (demand === null) return 0;                        // que des excuses : impossible à 3+

  let best = -1;
  let bestScore = -1;
  const atoutPlayed = trick.some((c) => c.kind === 'atout');

  trick.forEach((card, i) => {
    if (card.kind === 'excuse') return;
    if (atoutPlayed ? card.kind !== 'atout' : card.suit !== demand) return;
    const score = strength(card);
    if (score > bestScore) { bestScore = score; best = i; }
  });

  return best;
}
