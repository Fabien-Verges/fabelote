// ── Une table de président, vue d'une chaise ─────────────────────────────────
// Reflet à la main de belote-api/src/games/president/view.ts.

import type { Card } from '../../types';

export type PresidentPhase = 'dealing' | 'exchange' | 'playing' | 'scored';

export interface RoundRecord {
  round:   number;
  order:   number[];
  awarded: number[];
}

export interface DealScore {
  order:   number[];
  awarded: number[];
}

export interface PresidentPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  cardCount: number;
  isYou:     boolean;
  standIn:   boolean;
  score:     number;
  /** Son rôle hérité de la manche précédente. Null à la première. */
  role:      string | null;
  /** Sa place à cette manche, une fois sorti. Null tant qu'il joue. */
  place:     number | null;
}

export interface PresidentView {
  kind:   'president';
  phase:  PresidentPhase;
  seatCount: number;

  pile:   { seat: number; cards: Card[]; rank: string }[];
  count:  number | null;
  passed: number[];

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  readySeats: number[];
  players:    (PresidentPlayerView | null)[];
  target:     number;
  round:      number;

  score:      DealScore | null;
  history:    RoundRecord[];
  finished:   boolean;
  winner:     number | null;

  you: {
    seat: number;
    hand: Card[];
    /**
     * Toutes les combinaisons jouables, chacune comme une liste d'identifiants.
     * Le client n'a AUCUNE règle : il compare des ensembles, il ne les calcule
     * pas. C'est ce qui lui permet de proposer la bonne taille sans savoir
     * pourquoi c'est la bonne.
     */
    legal: string[][];
    canPass: boolean;
  } | null;
}

/** Le rôle, en une ligne courte pour un badge. */
export const ROLE_SHORT: Record<string, string> = {
  'Président':        'prés.',
  'Vice-président':   'vice-p.',
  'Neutre':           'neutre',
  'Vice-trou du cul': 'vice-tdc',
  'Trou du cul':      'tdc',
};
