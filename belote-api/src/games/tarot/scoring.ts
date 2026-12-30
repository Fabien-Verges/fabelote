// ── Le décompte d'une donne ──────────────────────────────────────────────────
// Le tarot ne compte pas des points mais un ÉCART À UN CONTRAT, et le contrat
// dépend de ce que le preneur a ramassé.
//
//   bouts    0     1     2     3
//   il faut  56    51    41    36
//
// C'est la règle centrale du jeu : un preneur à 42 points fait chuter s'il n'a
// qu'un bout et réussit largement s'il en a deux. Tout le reste — le multiple du
// contrat, le petit au bout, la répartition entre les joueurs — s'applique à cet
// écart, jamais aux points bruts.
//
// Ce qui n'est PAS ici, et qui est un choix assumé : la poignée et le chelem.
// Ce sont deux annonces facultatives que l'on fait avant de jouer, et qui ne
// changent rien à qui gagne la donne — seulement de combien. Les ajouter demande
// une phase d'annonce de plus dans le tapis ; elles viendront quand le reste
// aura tourné. La coinche a la même dette, pour la même raison.

import { TarotCard, countBouts, halfTotal } from './cards';

/** Le palier de contrat, EN DEMI-POINTS, selon le nombre de bouts du preneur. */
const TARGET_HALF = [112, 102, 82, 72] as const;   // 56 · 51 · 41 · 36

export function targetHalf(bouts: number): number {
  return TARGET_HALF[Math.min(3, Math.max(0, bouts))];
}

export type Contract = 'petite' | 'garde' | 'gardeSans' | 'gardeContre';

export const CONTRACTS: readonly Contract[] = ['petite', 'garde', 'gardeSans', 'gardeContre'];

export const CONTRACT_LABEL: Record<Contract, string> = {
  petite: 'Petite',
  garde: 'Garde',
  gardeSans: 'Garde sans le chien',
  gardeContre: 'Garde contre le chien',
};

/** Le multiple appliqué à l'écart. C'est tout ce qui distingue les contrats. */
export const CONTRACT_MULTIPLIER: Record<Contract, number> = {
  petite: 1, garde: 2, gardeSans: 4, gardeContre: 6,
};

/** Le rang d'une enchère. Une annonce doit dépasser la précédente. */
export function contractRank(contract: Contract): number {
  return CONTRACTS.indexOf(contract);
}

/** La prime pour avoir mené le petit au dernier pli, avant multiplication. */
export const PETIT_AU_BOUT = 10;
/** Le socle de tout contrat, gagné ou perdu. */
export const BASE = 25;

export interface DealScore {
  /** Les demi-points ramassés par le preneur, chien compris s'il lui revient. */
  takerHalf: number;
  bouts:     number;
  targetHalf: number;
  /** Positif si le contrat passe. En demi-points, comme le reste. */
  diffHalf:  number;
  contract:  Contract;
  multiplier: number;
  /** Qui a mené le petit au dernier pli : 'taker', 'defense', ou null. */
  petitAuBout: 'taker' | 'defense' | null;
  /** La valeur d'une part, signée : positive si le preneur réussit. */
  unit:      number;
  /** Ce que chaque siège gagne ou perd. La somme est nulle. */
  delta:     number[];
}

/**
 * Le décompte complet d'une donne.
 *
 * `partner` est le siège appelé au roi à cinq, ou null : à trois et à quatre le
 * preneur est seul, et à cinq il peut s'appeler lui-même — auquel cas il joue
 * seul contre quatre et prend quatre parts au lieu de deux.
 */
export function scoreDeal(input: {
  seatCount: number;
  taker: number;
  partner: number | null;
  contract: Contract;
  takerCards: readonly TarotCard[];
  petitAuBout: 'taker' | 'defense' | null;
}): DealScore {
  const { seatCount, taker, partner, contract } = input;

  const takerHalf = halfTotal(input.takerCards);
  const bouts = countBouts(input.takerCards);
  const target = targetHalf(bouts);
  const diffHalf = takerHalf - target;

  const multiplier = CONTRACT_MULTIPLIER[contract];
  const won = diffHalf >= 0;

  // Le petit au bout se compte du côté qui l'a mené, et NON du côté qui gagne :
  // une défense qui fait chuter et qui a mené le petit encaisse les deux.
  const bonusSign = input.petitAuBout === null ? 0 : (input.petitAuBout === 'taker' ? 1 : -1);

  // `Math.abs` sur un écart en demi-points arrondi vers le haut : le tarot se
  // joue au demi-point mais se compte au point, et l'écart est toujours arrondi
  // en faveur de celui qui l'a créé.
  const gap = Math.ceil(Math.abs(diffHalf) / 2);
  const unit = ((won ? 1 : -1) * (BASE + gap) + bonusSign * PETIT_AU_BOUT) * multiplier;

  const delta = Array.from({ length: seatCount }, () => 0);

  if (partner !== null && partner !== taker) {
    // À cinq avec un partenaire : deux parts pour le preneur, une pour l'appelé,
    // et une de moins pour chacun des trois défenseurs.
    delta[taker]   = unit * 2;
    delta[partner] = unit;
    for (let s = 0; s < seatCount; s++) if (s !== taker && s !== partner) delta[s] = -unit;
  } else {
    // Seul contre tous : autant de parts que d'adversaires.
    const others = seatCount - 1;
    delta[taker] = unit * others;
    for (let s = 0; s < seatCount; s++) if (s !== taker) delta[s] = -unit;
  }

  return {
    takerHalf, bouts, targetHalf: target, diffHalf, contract, multiplier,
    petitAuBout: input.petitAuBout, unit, delta,
  };
}
