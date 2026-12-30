// ── Une table de tamalou, vue d'une chaise ───────────────────────────────────
// La projection la plus stricte du salon. Ici le serveur ne cache pas seulement
// les cartes des autres : il cache aussi LES VÔTRES.
//
// Une grille n'est donc qu'un compte d'emplacements. Ce qui s'y trouve arrive
// séparément, par un révélé adressé à un seul siège, une fois, au moment où ce
// joueur regarde. Se souvenir est son travail — c'est le jeu.

import { Card52 } from '../shared/deck52';
import { Deal, DealPhase, DealScore, GRID_SIZE, TAMALOU_MAX, topDiscard } from './deal';
import { Match, RoundRecord } from './match';
import { Power, powerLabel, powerTargetsOwn } from './cards';
import type { GameCtx } from '../types';
import type { TamalouState } from './module';

export interface TamalouPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  /** Combien d'emplacements il a devant lui. Jamais ce qu'ils contiennent. */
  slots:     number;
  isYou:     boolean;
  standIn:   boolean;
  score:     number;
  /** A-t-il crié « Tamalou » ? */
  called:    boolean;
}

export interface TamalouView {
  kind:   'tamalou';
  phase:  DealPhase;
  seatCount: number;

  /** Le dessus de la défausse. Public, et c'est tout l'intérêt du jeu. */
  discardTop: Card52 | null;
  discardCount: number;
  stockCount:   number;

  /** Le joueur en cours tient-il une carte ? Ce qu'elle est ne regarde que lui. */
  holding:   boolean;
  heldFrom:  'stock' | 'discard' | null;

  /** Le pouvoir en attente, et ce qu'il demande. */
  power:      Power | null;
  powerText:  string | null;
  powerOwn:   boolean;
  /** Pour le roi noir : la carte déjà regardée, qu'on peut échanger. */
  powerSeen:  { seat: number; index: number } | null;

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

  tamalouBy: number | null;
  turnsLeft: number | null;
  /** Au-dessous de ce total, on a le droit de crier. */
  tamalouMax: number;

  score:    DealScore | null;
  history:  RoundRecord[];
  finished: boolean;
  winner:   number | null;

  you: {
    seat: number;
    /** Le nombre d'emplacements. Leur contenu arrive par révélé. */
    slots: number;
    /** Ce qu'on a le droit de faire, préparé par le serveur. */
    canDraw:    boolean;
    canPlace:   boolean;
    canDiscard: boolean;
    canSnap:    boolean;
    canCall:    boolean;
    canUsePower: boolean;
  } | null;
}

export function tamalouViewFor(ctx: GameCtx<TamalouState>, seat: number | null): TamalouView {
  const deal  = ctx.state.deal!;
  const match = ctx.state.match;
  const count = ctx.seats.length;
  const myTurn = seat !== null && deal.turn === seat;

  return {
    kind:   'tamalou',
    phase:  deal.phase,
    seatCount: count,

    discardTop:   topDiscard(deal),
    discardCount: deal.discard.length,
    stockCount:   deal.stock.length,

    holding:  deal.drawn !== null,
    heldFrom: deal.drawnFrom,

    power:     deal.power,
    powerText: deal.power ? powerLabel(deal.power) : null,
    powerOwn:  deal.power ? powerTargetsOwn(deal.power) : false,
    powerSeen: deal.powerSeen,

    turn:         deal.turn,
    turnId:       deal.turnId,
    turnDeadline: ctx.clock.turnDeadline,
    turnTotal:    ctx.clock.turnTotal,
    phaseDeadline: ctx.clock.phaseDeadline,
    phaseTotal:    ctx.clock.phaseTotal,
    serverNow:    ctx.now,

    readySeats: [...ctx.ready],

    players: ctx.seats.map((occupant, i) =>
      occupant === null
        ? null
        : {
            seat:      i,
            name:      occupant.name,
            avatar:    occupant.avatar,
            isBot:     occupant.isBot,
            connected: occupant.connected,
            slots:     deal.grids[i].length,
            isYou:     i === seat,
            standIn:   occupant.standIn,
            score:     match.scores[i] ?? 0,
            called:    deal.tamalouBy === i,
          }
    ),

    target: match.target,
    round:  match.round,

    tamalouBy:  deal.tamalouBy,
    turnsLeft:  deal.turnsLeft,
    tamalouMax: TAMALOU_MAX,

    // Le récap montre TOUT : c'est le moment où la table vérifie.
    score:    deal.score,
    history:  match.history,
    finished: match.finished,
    winner:   match.winner,

    you: seat === null ? null : {
      seat,
      // La vraie longueur, et non la taille de départ : un tir réussi enlève
      // une case, un tir manqué en ajoute une.
      slots: deal.grids[seat]?.length ?? GRID_SIZE,
      canDraw:    myTurn && deal.phase === 'playing' && deal.drawn === null,
      canPlace:   myTurn && deal.phase === 'playing' && deal.drawn !== null,
      canDiscard: myTurn && deal.phase === 'playing' && deal.drawnFrom === 'stock',
      canCall:    myTurn && deal.phase === 'playing' && deal.drawn === null
                  && deal.tamalouBy === null,
      canUsePower: myTurn && deal.phase === 'power',
      /**
       * Tirer se fait à son tour, avant de piocher : c'est une décision du
       * début de tour, pas une course entre les joueurs.
       */
      canSnap: myTurn
               && deal.phase === 'playing'
               && deal.drawn === null
               && deal.discard.length > 0
               && (deal.grids[seat]?.length ?? 0) > 0,
    },
  };
}
