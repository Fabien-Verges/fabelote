// ── Une table de président, vue d'une chaise ─────────────────────────────────
// La règle habituelle : une main ne s'écrit que dans `you`. Le reste — combien
// de cartes chacun tient, ce qui est posé, qui est déjà sorti — est public, et
// c'est justement ce qui se compte à voix haute autour d'une vraie table.

import { Card52 } from '../shared/deck52';
import { Deal, DealPhase, DealScore, legalFor } from './deal';
import { Match, RoundRecord } from './match';
import { roleName } from './rules';
import type { GameCtx } from '../types';
import type { PresidentState } from './module';

export interface PresidentPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  cardCount: number;
  isYou:     boolean;
  standIn:   boolean;
  /** Le score cumulé de ce siège. Chacun pour soi : pas de score d'équipe. */
  score:     number;
  /** Sa place à la manche précédente, et le nom qui va avec. */
  role:      string | null;
  /** Sa place à CETTE manche, une fois sorti. Null tant qu'il joue. */
  place:     number | null;
}

export interface PresidentView {
  kind:   'president';
  phase:  DealPhase;
  seatCount: number;

  /** Ce qui est posé, du plus ancien au plus récent. */
  pile:   { seat: number; cards: Card52[]; rank: string }[];
  /** Combien de cartes fait la combinaison en cours. Null si la table est vide. */
  count:  number | null;
  /** Les sièges qui ont passé sur cette combinaison. */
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
  /** Le siège gagnant. Pas une équipe : ce jeu n'en a pas. */
  winner:     number | null;

  you: {
    seat: number;
    hand: Card52[];
    /**
     * Les combinaisons jouables, chacune comme une liste d'identifiants. Le
     * client n'a aucune règle : il affiche ce qui est là et renvoie un choix.
     */
    legal: string[][];
    canPass: boolean;
  } | null;
}

export function presidentViewFor(
  ctx: GameCtx<PresidentState>,
  seat: number | null,
): PresidentView {
  const deal  = ctx.state.deal!;
  const match = ctx.state.match;
  const count = ctx.seats.length;

  const places = Array.from({ length: count }, () => null as number | null);
  deal.out.forEach((s, place) => { places[s] = place; });

  return {
    kind:   'president',
    phase:  deal.phase,
    seatCount: count,

    pile:   deal.pile.map((p) => ({ seat: p.seat, cards: p.cards, rank: p.rank })),
    count:  deal.count,
    passed: deal.passed.flatMap((p, i) => (p ? [i] : [])),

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
            cardCount: deal.hands[i].length,
            isYou:     i === seat,
            standIn:   occupant.standIn,
            score:     match.scores[i] ?? 0,
            role:      match.places ? roleName(match.places[i], count) : null,
            place:     places[i],
          }
    ),

    target: match.target,
    round:  match.round,

    score:      deal.score,
    history:    match.history,
    finished:   match.finished,
    winner:     match.winner,

    you: seat === null ? null : {
      seat,
      hand: sortHand(deal.hands[seat]),
      legal: legalFor(deal, seat, ctx.settings.noFinishOnTwo === true)
        .map((combo) => combo.map((c) => c.id)),
      // On ne passe pas sur une table vide : il faut bien que quelqu'un entame.
      canPass: deal.phase === 'playing' && deal.turn === seat && deal.pile.length > 0,
    },
  };
}

/** De la plus faible à la plus forte : c'est l'ordre dans lequel on s'en défait. */
function sortHand(hand: Card52[]): Card52[] {
  const { strength } = require('./rules') as typeof import('./rules');
  const order = { S: 0, H: 1, D: 2, C: 3 } as const;
  return [...hand].sort((a, b) =>
    strength(a.rank) - strength(b.rank) || order[a.suit] - order[b.suit]);
}
