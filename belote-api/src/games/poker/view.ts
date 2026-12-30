// ── Une table de poker, vue d'une chaise ─────────────────────────────────────
// Contrairement au tamalou, on voit ses PROPRES cartes en permanence : c'est la
// règle du jeu, et les cacher serait jouer contre le joueur. Elles vivent donc
// dans `you`, et le contrôle de conformité vérifie qu'elles n'apparaissent chez
// personne d'autre.
//
// Ce qui est public est très large — les tapis, les mises, le pot, le tableau —
// et c'est voulu : au poker, presque toute l'information EST publique. Ce qui
// ne l'est pas tient en deux cartes.

import { Card52 } from '../shared/deck52';
import { Deal, DealPhase, DealScore, Options, isBetting, optionsFor, potTotal } from './deal';
import { HandRecord, Match, alive, blinds } from './match';
import type { GameCtx } from '../types';
import type { PokerState } from './module';

export interface PokerPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  isYou:     boolean;
  standIn:   boolean;

  stack:  number;
  /** Ce qu'il a mis dans le tour en cours, posé devant lui. */
  bet:    number;
  /**
   * Ce qu'il a engagé dans la MAIN entière, tours précédents compris.
   *
   * Public, comme tout l'argent du poker : ce qu'on pousse au milieu, chacun le
   * voit pousser. C'est le chiffre qu'on cherche avant de suivre une grosse
   * relance — « combien j'ai déjà dedans » — et le seul que la table ne disait
   * nulle part, alors que le serveur le tenait déjà pour calculer le pot.
   */
  paid:   number;
  folded: boolean;
  allIn:  boolean;
  /** Éliminé du tournoi : plus de jetons, plus de cartes. */
  out:    boolean;
  /** Combien de cartes fermées il tient. Jamais lesquelles. */
  cards:  number;
  isButton: boolean;
  /** La blinde qu'il a posée cette main, s'il en a posé une. */
  blind:  'small' | 'big' | null;
}

export interface PokerView {
  kind:   'poker';
  phase:  DealPhase;
  seatCount: number;

  board: Card52[];
  pot:   number;
  toCall: number;
  smallBlind: number;
  bigBlind:   number;
  level:  number;
  hand:   number;
  /** Dans combien de mains les blindes montent. */
  untilRaise: number;

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  readySeats: number[];
  players:    (PokerPlayerView | null)[];

  score:    DealScore | null;
  history:  HandRecord[];
  finished: boolean;
  winner:   number | null;

  you: {
    seat: number;
    /** Tes deux cartes. Toujours visibles — de toi seul. */
    hole: Card52[];
    /** Ce que tu peux faire maintenant, préparé par le serveur. */
    options: Options | null;
  } | null;
}

export function pokerViewFor(ctx: GameCtx<PokerState>, seat: number | null): PokerView {
  const deal  = ctx.state.deal!;
  const match = ctx.state.match;
  const level = blinds(match);
  const myTurn = seat !== null && deal.turn === seat && isBetting(deal)
    && !deal.folded[seat] && !deal.allIn[seat] && !deal.out[seat];

  return {
    kind:   'poker',
    phase:  deal.phase,
    seatCount: ctx.seats.length,

    board: deal.board,
    pot:   potTotal(deal),
    toCall: deal.toCall,
    smallBlind: level.small,
    bigBlind:   level.big,
    level:  match.level,
    hand:   match.hand,
    untilRaise: match.handsPerLevel - (match.hand % match.handsPerLevel),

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
            isYou:     i === seat,
            standIn:   occupant.standIn,
            stack:  deal.stacks[i],
            bet:    deal.bet[i],
            paid:   deal.paid[i],
            folded: deal.folded[i],
            allIn:  deal.allIn[i],
            out:    deal.out[i],
            // Le compte, jamais les cartes — sauf au tableau, qui est public.
            cards:  deal.out[i] || deal.folded[i] ? 0 : deal.hole[i].length,
            isButton: i === deal.button,
            // Une partie mise en pause avant que le siège des blindes ne soit
            // retenu revient avec `-1` : personne, plutôt qu'un siège au hasard.
            blind:  i === deal.sbSeat ? 'small' : i === deal.bbSeat ? 'big' : null,
          }
    ),

    // Le récap montre les mains abattues : c'est le moment où la table vérifie.
    score:    deal.score,
    history:  match.history,
    finished: match.finished,
    winner:   match.winner,

    you: seat === null ? null : {
      seat,
      hole: deal.out[seat] ? [] : deal.hole[seat],
      options: myTurn ? optionsFor(deal, seat) : null,
    },
  };
}

export { alive };
