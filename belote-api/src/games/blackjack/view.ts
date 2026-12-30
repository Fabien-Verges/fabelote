// ── Une table de blackjack, vue d'une chaise ─────────────────────────────────
// Tout se joue cartes sur table : les mains, les mises et les bourses sont
// publiques, et chaque siège reçoit EXACTEMENT les mêmes cartes. `modulecheck`
// le vérifie (HAND_LESS).
//
// Deux choses ne sortent jamais d'ici : le sabot, et la carte cachée du croupier
// tant qu'il ne l'a pas retournée. Elle voyage alors comme `null` — et son total
// ne porte que sur ce qu'on voit, sans quoi une soustraction la dévoilerait.

import type { GameCtx } from '../types';
import {
  HandOutcome, HandStatus, Options, RoundPhase, insurancePrice, optionsFor, pendingSeats,
} from './deal';
import { Dealt, isNatural, total } from './hand';
import { RoundRecord, minimumFor } from './match';
import type { BlackjackState } from './module';

/**
 * Celui que l'horloge presse. Quand toute la table mise en même temps, le moteur
 * n'en chronomètre qu'un : d'abord les sièges qui jouent tout seuls — les faire
 * attendre derrière un humain qui réfléchit n'apprendrait rien à personne.
 */
export function waitingOn(ctx: GameCtx<BlackjackState>): number | null {
  const { round } = ctx.state;
  if (round.phase === 'playing') return round.turn;
  const pending = pendingSeats(round);
  const alone = pending.find((i) => {
    const s = ctx.seats[i];
    return !s || s.isBot || !s.connected;
  });
  return alone ?? pending[0] ?? null;
}

export interface HandView {
  cards:   Dealt[];
  bet:     number;
  points:  number;
  soft:    boolean;
  status:  HandStatus;
  doubled: boolean;
  outcome: HandOutcome | null;
  payout:  number;
}

export interface BlackjackPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  isYou:     boolean;
  standIn:   boolean;

  bank:  number;
  /** null : n'a pas encore misé. 0 : passe cette main. */
  bet:   number | null;
  hands: HandView[];
  /** La main qu'il joue en ce moment, ou -1. */
  activeHand: number;
  insurance: number | null;
  /** On attend sa mise, ou sa réponse sur l'assurance. */
  pending: boolean;
  /** Ruiné : il ne reçoit plus de cartes. */
  out:   boolean;
  /** Son solde sur cette main, une fois payé. */
  delta: number | null;
}

export interface BlackjackView {
  kind:   'blackjack';
  phase:  RoundPhase;
  seatCount: number;

  round:  number;
  /** Zéro : sans limite. */
  rounds: number;
  minBet: number;
  startingBank: number;

  dealer: {
    /** null : la carte cachée. */
    cards:   (Dealt | null)[];
    points:  number;
    soft:    boolean;
    natural: boolean;
    revealed: boolean;
  };

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  readySeats: number[];
  players:    (BlackjackPlayerView | null)[];
  history:    RoundRecord[];
  finished:   boolean;

  you: {
    seat: number;
    /** De quoi miser, tant qu'on attend votre mise. */
    betting: { min: number; max: number; suggested: number } | null;
    /** Le prix de l'assurance, tant qu'on attend votre réponse. Zéro : trop cher. */
    insurance: number | null;
    options: Options | null;
  } | null;
}

export function blackjackViewFor(ctx: GameCtx<BlackjackState>, seat: number | null): BlackjackView {
  const { match, round } = ctx.state;
  const pending = pendingSeats(round);
  const waiting = pending.length > 0 || round.phase === 'playing';
  const shown   = round.revealed ? round.dealer : round.dealer.slice(0, 1);
  const seen    = total(shown);

  const min = seat === null ? 0 : minimumFor(match, seat);

  return {
    kind:   'blackjack',
    phase:  round.phase,
    seatCount: ctx.seats.length,

    // La main à l'écran : celle qui vient d'être payée est déjà comptée.
    round:  round.phase === 'scored' ? match.round : match.round + 1,
    rounds: match.rounds,
    minBet: match.minBet,
    startingBank: match.startingBank,

    dealer: {
      cards:   round.dealer.map((card, i) => (i === 1 && !round.revealed ? null : card)),
      points:  seen.points,
      soft:    seen.soft,
      natural: round.revealed && isNatural(round.dealer),
      revealed: round.revealed,
    },

    turn:         waitingOn(ctx) ?? -1,
    turnId:       round.turnId,
    // Le moteur laisse l'horloge en l'état quand personne n'a la main : une
    // échéance ne vaut qu'à côté d'un tour.
    turnDeadline: waiting ? ctx.clock.turnDeadline : null,
    turnTotal:    waiting ? ctx.clock.turnTotal : null,
    phaseDeadline: ctx.clock.phaseDeadline,
    phaseTotal:    ctx.clock.phaseTotal,
    serverNow:    ctx.now,

    readySeats: [...ctx.ready],

    players: ctx.seats.map((occupant, i) => {
      if (occupant === null) return null;
      const mine = round.seats[i];
      return {
        seat:      i,
        name:      occupant.name,
        avatar:    occupant.avatar,
        isBot:     occupant.isBot,
        connected: occupant.connected,
        isYou:     i === seat,
        standIn:   occupant.standIn,
        bank:  match.bank[i],
        bet:   mine.bet,
        hands: mine.hands.map((h) => ({ ...h, ...total(h.cards) })),
        activeHand: round.phase === 'playing' && round.turn === i ? round.handIndex : -1,
        insurance: mine.insurance,
        pending: pending.includes(i),
        out:   match.bank[i] === 0 && mine.hands.length === 0,
        delta: round.delta ? round.delta[i] : null,
      };
    }),
    history:  match.history,
    finished: match.finished,

    you: seat === null ? null : {
      seat,
      betting: round.phase === 'betting' && pending.includes(seat)
        ? {
            min,
            max: match.bank[seat],
            suggested: Math.max(min, Math.min(match.lastBet[seat] || match.minBet, match.bank[seat])),
          }
        : null,
      insurance: round.phase === 'insurance' && pending.includes(seat)
        ? insurancePrice(round, match, seat)
        : null,
      options: optionsFor(round, match, seat),
    },
  };
}
