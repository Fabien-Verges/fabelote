// ── Une table de tamalou, vue d'une chaise ───────────────────────────────────
// Reflet à la main de belote-api/src/games/tamalou/view.ts.
//
// Noter ce qui N'EST PAS là : aucune carte de grille, pas même les siennes. Ce
// qu'un joueur a vu arrive par un événement `reveal` adressé à lui seul, une
// fois. Le board le garde en mémoire locale, avec un délai — après quoi il
// oublie, comme le joueur.

import type { Card } from '../../types';

export type TamalouPhase = 'dealing' | 'playing' | 'power' | 'scored';

export type Power = 'peekOwn' | 'peekOther' | 'blindSwap' | 'peekAndSwap';

export interface RoundRecord {
  round:   number;
  totals:  number[];
  awarded: number[];
  tamalouBy: number | null;
  tamalouRight: boolean;
}

export interface DealScore {
  totals:  number[];
  /** Toutes les grilles, retournées. C'est le moment où la table vérifie. */
  grids:   Card[][];
  tamalouBy: number | null;
  tamalouRight: boolean;
  awarded: number[];
}

export interface TamalouPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  slots:     number;
  isYou:     boolean;
  standIn:   boolean;
  score:     number;
  called:    boolean;
}

export interface TamalouView {
  kind:   'tamalou';
  phase:  TamalouPhase;
  seatCount: number;

  discardTop:   Card | null;
  discardCount: number;
  stockCount:   number;

  holding:  boolean;
  heldFrom: 'stock' | 'discard' | null;

  power:     Power | null;
  powerText: string | null;
  powerOwn:  boolean;
  powerSeen: { seat: number; index: number } | null;

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  readySeats: number[];
  players:    (TamalouPlayerView | null)[];
  target:     number;
  round:      number;

  tamalouBy:  number | null;
  turnsLeft:  number | null;
  tamalouMax: number;

  score:    DealScore | null;
  history:  RoundRecord[];
  finished: boolean;
  winner:   number | null;

  you: {
    seat: number;
    slots: number;
    canDraw:     boolean;
    canPlace:    boolean;
    canDiscard:  boolean;
    /** Tirer : poser une des siennes sur une défausse de même rang. Hors tour. */
    canSnap:     boolean;
    canCall:     boolean;
    canUsePower: boolean;
  } | null;
}
