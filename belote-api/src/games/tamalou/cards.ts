// ── Les cartes, vues par le tamalou ──────────────────────────────────────────
// Un jeu où l'on cherche le TOTAL LE PLUS BAS. Les valeurs n'ont donc rien à
// voir avec celles d'un jeu de plis : ici une carte forte est une mauvaise
// carte, et le roi rouge — qui ne vaut rien — est la meilleure du paquet.

import { Card52, Rank, Suit } from '../shared/deck52';

/**
 * Ce que coûte une carte à la fin.
 *
 *   as à 10        leur valeur nominale
 *   valet, dame    10
 *   roi noir       15 — la pire carte du jeu
 *   roi rouge      0  — la meilleure
 */
export function value(card: Card52): number {
  if (card.rank === 'K') return card.suit === 'H' || card.suit === 'D' ? 0 : 15;
  if (card.rank === 'Q' || card.rank === 'J') return 10;
  if (card.rank === 'A') return 1;
  if (card.rank === 'T') return 10;
  return Number(card.rank);
}

/** Le total d'une main. C'est le seul score qui compte. */
export function total(cards: Card52[]): number {
  return cards.reduce((sum, c) => sum + value(c), 0);
}

/**
 * Le pouvoir d'une carte, quand on la jette après l'avoir piochée au talon.
 *
 *   7            regarder une de SES cartes
 *   valet        regarder une carte d'un adversaire
 *   dame         échanger à l'aveugle avec un adversaire
 *   roi noir     regarder une carte adverse PUIS décider de l'échanger
 *
 * Une carte prise à la défausse n'a pas de pouvoir : on l'a vue, c'est déjà
 * l'avantage.
 */
export type Power = 'peekOwn' | 'peekOther' | 'blindSwap' | 'peekAndSwap';

export function powerOf(card: Card52): Power | null {
  if (card.rank === '7') return 'peekOwn';
  if (card.rank === 'J') return 'peekOther';
  if (card.rank === 'Q') return 'blindSwap';
  if (card.rank === 'K' && (card.suit === 'S' || card.suit === 'C')) return 'peekAndSwap';
  return null;
}

/** Ce que le pouvoir demande au joueur, en une phrase. */
export function powerLabel(power: Power): string {
  return {
    peekOwn:     'Regarde une de tes cartes',
    peekOther:   'Regarde une carte d’un adversaire',
    blindSwap:   'Échange une carte à l’aveugle',
    peekAndSwap: 'Regarde une carte adverse, puis échange si tu veux',
  }[power];
}

/** Le pouvoir vise-t-il une carte à soi, ou une carte d'en face ? */
export function powerTargetsOwn(power: Power): boolean {
  return power === 'peekOwn';
}

export type { Card52, Rank, Suit };
