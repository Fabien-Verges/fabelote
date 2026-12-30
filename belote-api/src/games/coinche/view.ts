// ── Une table de coinche, vue d'une chaise ───────────────────────────────────
// Même règle que partout ailleurs : une main ne s'écrit que dans `you`, et `you`
// n'est rempli que pour le siège qui demande. Tout le reste est public — les
// annonces le sont par nature, c'est ce qui fait qu'on peut coincher.

import { Card } from '../shared/deck32';
import { Atout, sortForDisplay } from './cards';
import { Bid, Deal, DealPhase, contractLabel, legalFor } from './deal';
import { Trick } from './rules';
import { CAPOT_VALUE, CONTRACT_VALUES, DealScore, Multiplier } from './scoring';
import { DealRecord, Match } from './match';
import type { GameCtx } from '../types';
import type { CoincheState } from './module';

export interface CoinchePlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  /** Un compte, jamais les cartes. C'est toute la raison d'être de ce module. */
  cardCount: number;
  tricksWon: number;
  isYou:     boolean;
  standIn:   boolean;
}

export interface CoincheView {
  kind:   'coinche';
  phase:  DealPhase;
  dealer: number;
  taker:  number | null;
  atout:  Atout | null;
  contract:   number | null;
  multiplier: Multiplier;
  /** Le preneur doit dire s'il surcoinche. Rien d'autre ne peut se produire. */
  awaitingSurcoinche: boolean;
  bids:   Bid[];

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  /** Epoch absolu, pour qu'un client à l'horloge fausse puisse se corriger. */
  serverNow:    number;

  trick:     Trick;
  lastTrick: Trick | null;
  trickNumber: number;
  peekingSeat: number | null;
  readySeats:  number[];

  players:   (CoinchePlayerView | null)[];
  scores:    [number, number];
  target:    number;
  dealNumber: number;

  score:      DealScore | null;
  history:    DealRecord[];
  finished:   boolean;
  winnerTeam: number | null;

  /** Ce que ce siège a le droit de dire, préparé par le serveur. */
  you: {
    seat:  number;
    team:  number;
    hand:  Card[];
    /** Les identifiants que le serveur acceptera maintenant. Le client n'a aucune règle. */
    legal: string[];
    /** Les paliers annonçables, déjà filtrés : le client ne calcule rien. */
    bidValues: number[];
    /** Les contrats possibles, sans-atout et tout-atout compris si la table les autorise. */
    atouts:    Atout[];
    canCoinche:    boolean;
    canSurcoinche: boolean;
  } | null;
}

export function coincheViewFor(ctx: GameCtx<CoincheState>, seat: number | null): CoincheView {
  const deal  = ctx.state.deal!;
  const match = ctx.state.match;

  const tricksWon = [0, 0, 0, 0];
  for (const trick of deal.tricks) {
    if (trick.winner !== undefined) tricksWon[trick.winner]++;
  }

  const bidding = deal.phase === 'bidding';
  const myTurn  = bidding && deal.turn === seat;

  return {
    kind:   'coinche',
    phase:  deal.phase,
    dealer: deal.dealer,
    taker:  deal.taker,
    atout:  deal.atout,
    contract:   deal.contract,
    multiplier: deal.multiplier,
    awaitingSurcoinche: deal.awaitingSurcoinche,
    bids:   deal.bids,

    turn:         deal.turn,
    turnId:       deal.turnId,
    turnDeadline: ctx.clock.turnDeadline,
    turnTotal:    ctx.clock.turnTotal,
    phaseDeadline: ctx.clock.phaseDeadline,
    phaseTotal:    ctx.clock.phaseTotal,
    serverNow:    ctx.now,

    trick:       deal.trick,
    lastTrick:   deal.tricks.length > 0 ? deal.tricks[deal.tricks.length - 1] : null,
    trickNumber: deal.tricks.length,
    peekingSeat: ctx.peeking,
    readySeats:  [...ctx.ready],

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
            tricksWon: tricksWon[i],
            isYou:     i === seat,
            standIn:   occupant.standIn,
          }
    ),

    scores:     match.scores,
    target:     match.target,
    dealNumber: match.dealNumber,

    score:      deal.score,
    history:    match.history,
    finished:   match.finished,
    winnerTeam: match.winnerTeam,

    you: seat === null ? null : {
      seat,
      team: seat % 2,
      hand: sortForDisplay(deal.hands[seat], deal.atout),
      legal: legalFor(deal, seat).map((c) => c.id),
      bidValues: myTurn && !deal.awaitingSurcoinche
        ? [...CONTRACT_VALUES, CAPOT_VALUE].filter(
            (v) => deal.contract === null || v > deal.contract)
        : [],
      atouts: ctx.settings.noTrump === true
        ? ['S', 'H', 'D', 'C', 'NT', 'AT']
        : ['S', 'H', 'D', 'C'],
      canCoinche:
        myTurn && !deal.awaitingSurcoinche && deal.contract !== null
        && deal.multiplier === 1 && deal.taker !== null && seat % 2 !== deal.taker % 2,
      canSurcoinche: myTurn && deal.awaitingSurcoinche,
    },
  };
}

export { contractLabel };
