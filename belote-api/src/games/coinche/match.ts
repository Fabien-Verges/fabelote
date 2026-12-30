// ── La partie ────────────────────────────────────────────────────────────────
// Scores cumulés d'une donne à l'autre et condition de fin. Pur : ni minuterie
// ni socket. Pas de pot de litige, contrairement à la belote — un contrat est
// rempli ou chuté, l'égalité n'existe pas.

import { Card, buildDeck32, nextSeatOf, shuffle } from '../shared/deck32';
import { Atout } from './cards';
import { DealScore } from './scoring';

/** Une donne comptée, plus qui l'a prise et sur quoi — de quoi rejouer l'histoire. */
export interface DealRecord extends DealScore {
  deal:      number;
  takerSeat: number;
}

export interface Match {
  /**
   * Le paquet lui-même, dans l'ordre, l'indice 0 étant le dessus. Mélangé une
   * fois au début et plus jamais : entre les donnes il est seulement coupé, et
   * les cartes sont ramassées pli par pli — exactement comme à une vraie table.
   */
  deck:       Card[];
  target:     number;
  scores:     [number, number];
  dealer:     number;
  dealNumber: number;
  history:    DealRecord[];
  finished:   boolean;
  winnerTeam: 0 | 1 | null;
}

export function createMatch(target: number, firstDealer: number): Match {
  return {
    deck: shuffle(buildDeck32()),
    target,
    scores: [0, 0],
    dealer: firstDealer,
    dealNumber: 0,
    history: [],
    finished: false,
    winnerTeam: null,
  };
}

/**
 * Verse une donne comptée au match.
 *
 * La cible est vérifiée des deux côtés : un contrat chuté offre plus de 240
 * points d'un coup à la défense, ce qui peut la faire passer la ligne en une
 * seule donne. Quand les deux la franchissent ensemble, le plus haut total
 * l'emporte ; à égalité parfaite, on joue une donne de plus.
 */
export function applyDealScore(match: Match, score: DealScore, takerSeat: number): void {
  match.scores[0] += score.awarded[0];
  match.scores[1] += score.awarded[1];

  match.history.push({ ...score, deal: match.dealNumber, takerSeat });
  match.dealNumber++;

  const over0 = match.scores[0] >= match.target;
  const over1 = match.scores[1] >= match.target;
  if (!over0 && !over1) return;

  if (over0 && over1) {
    if (match.scores[0] === match.scores[1]) return;   // on rejoue
    match.finished = true;
    match.winnerTeam = match.scores[0] > match.scores[1] ? 0 : 1;
    return;
  }

  match.finished = true;
  match.winnerTeam = over0 ? 0 : 1;
}

/** Coupe le paquet en `at`, comme on le fait à la table. */
export function cutDeck(match: Match, at: number): void {
  match.deck = [...match.deck.slice(at), ...match.deck.slice(0, at)];
}

/** Le joueur à droite du donneur coupe. */
export function cutterOf(dealer: number): number {
  return (dealer + 3) % 4;
}

export function advanceDealer(match: Match): number {
  match.dealer = nextSeatOf(match.dealer, 4);
  return match.dealer;
}

export type { Atout };
