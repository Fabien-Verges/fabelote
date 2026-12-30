// ── Une table de tarot, vue d'une chaise ─────────────────────────────────────
// Même règle que partout ailleurs : une main ne s'écrit que dans `you`, et `you`
// n'est rempli que pour le siège qui demande.
//
// Le tarot ajoute une nuance que les autres jeux n'ont pas, et elle mérite d'être
// nommée : CERTAINES CARTES SONT PUBLIQUES PAR RÈGLE alors qu'elles sont encore
// dans une main. Le chien est retourné devant tout le monde puis ramassé par le
// preneur ; le roi appelé est annoncé à voix haute alors que personne ne sait
// qui le détient. Ces cartes-là sont listées dans `publicCards`, et c'est cette
// liste que le contrôle de confidentialité de modulecheck retire du secret avant
// de comparer les vues. Le champ est donc à la fois une donnée du client — qui
// s'en sert pour marquer ces cartes — et une déclaration lisible de ce que ce
// jeu montre exprès.

import type { GameCtx } from '../types';
import { SUIT_LABEL, RANK_LABEL, TarotCard, formatPoints, halfTotal, sortHand } from './cards';
import {
  Deal, Phase, biddableFor, callableFor, discardableFor, legalFor, sideOf, takerCards,
} from './deal';
import { trickWinner } from './rules';
import { DealRecord, Match, totalDeals } from './match';
import { CONTRACT_LABEL, Contract, DealScore } from './scoring';
import type { TarotState } from './module';

export interface TarotPlayerView {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
  standIn:   boolean;
  isYou:     boolean;
  /** Un compte, jamais les cartes. */
  cardCount: number;
  /** Plis ramassés par ce siège. */
  tricksWon: number;
  /** Ce qu'il a annoncé, ou null s'il n'a pas encore parlé. */
  bid:       Contract | 'pass' | null;
  isDealer:  boolean;
  isTaker:   boolean;
  /** Vrai seulement une fois le roi appelé tombé. */
  isPartner: boolean;
}

export interface TarotView {
  kind:  'tarot';
  phase: Phase;
  seatCount: number;
  dealer: number;
  taker:  number | null;
  contract: Contract | null;
  contractLabel: string | null;

  /** Le roi appelé, à cinq. Public dès l'appel ; son détenteur ne l'est pas. */
  called:  string | null;
  calledLabel: string | null;
  partner: number | null;

  /** Le chien, tant qu'il est sur la table. Vide sur une garde sans. */
  chien:      string[];
  chienTo:    'taker' | 'defense' | null;
  /** Les atouts que le preneur a dû montrer en écartant. */
  ecartShown: string[];

  turn:         number;
  turnId:       number;
  turnDeadline: number | null;
  turnTotal:    number | null;
  phaseDeadline: number | null;
  phaseTotal:    number | null;
  serverNow:    number;

  trick:      { seat: number; id: string }[];
  /**
   * Le siège qui emporte le pli, pendant la seule pause `trickEnd`. Déduit des
   * cartes posées — donc public par construction — mais le client n'a AUCUNE
   * règle : sans ce champ, il ne peut pas savoir vers qui ramasser le pli.
   */
  trickWinner: number | null;
  lastTrick:  { seat: number; id: string }[] | null;
  trickCount: number;
  peekingSeat: number | null;
  readySeats:  number[];

  players: (TarotPlayerView | null)[];
  scores:  number[];
  played:  number;
  deals:   number;

  score:    DealScore | null;
  /** Le décompte en clair, pour le récap. */
  scoreLine: string | null;
  history:  DealRecord[];
  finished: boolean;
  winner:   number | null;
  /** Personne n'a pris : la donne est rejouée. */
  allPassed: boolean;

  /** Les cartes que les règles montrent exprès. Voir l'en-tête. */
  publicCards: string[];

  you: {
    seat: number;
    hand: string[];
    /** Les identifiants que le serveur acceptera maintenant. Le client n'a aucune règle. */
    legal: string[];
    /** Les contrats encore annonçables, déjà filtrés. */
    biddable: Contract[];
    /** Les cartes appelables, à cinq, quand c'est à vous d'appeler. */
    callable: string[];
    /** L'écart en cours : combien de cartes, et lesquelles sont permises. */
    ecart: { count: number; free: string[]; trumps: string[] } | null;
    isTaker: boolean;
    /** Votre camp, tel que VOUS le connaissez. */
    side: 'taker' | 'defense';
  } | null;
}

export function tarotViewFor(ctx: GameCtx<TarotState>, seat: number | null): TarotView {
  const deal  = ctx.state.deal!;
  const match = ctx.state.match;

  const tricksWon = Array.from({ length: deal.seatCount }, (_, s) => deal.won[s].length);
  const chienVisible = deal.chienShown ? deal.chien.map((c) => c.id) : [];

  const publicCards = [
    ...chienVisible,
    ...deal.ecartShown,
    ...(deal.called ? [deal.called] : []),
    // Le MENU de l'appel, pas la main de personne : à une vraie table, tout le
    // monde sait que le preneur va appeler un des quatre rois. Nommer les quatre
    // ne dit rien de qui les détient — et c'est précisément le secret que la
    // donne garde jusqu'à ce que le roi tombe.
    ...(deal.phase === 'calling' ? callableFor(deal) : []),
  ];

  const yourTurn = deal.turn === seat;

  return {
    kind:  'tarot',
    phase: deal.phase,
    seatCount: deal.seatCount,
    dealer: deal.dealer,
    taker:  deal.taker,
    contract: deal.contract,
    contractLabel: deal.contract ? CONTRACT_LABEL[deal.contract] : null,

    called: deal.called,
    calledLabel: deal.called ? labelOf(deal.called) : null,
    partner: deal.partnerRevealed ? deal.partner : null,

    chien:   chienVisible,
    chienTo: deal.contract === 'gardeSans' ? 'taker'
      : deal.contract === 'gardeContre' ? 'defense' : null,
    ecartShown: deal.ecartShown,

    turn:         deal.turn,
    turnId:       deal.turnId,
    turnDeadline: ctx.clock.turnDeadline,
    turnTotal:    ctx.clock.turnTotal,
    phaseDeadline: ctx.clock.phaseDeadline,
    phaseTotal:    ctx.clock.phaseTotal,
    serverNow:    ctx.now,

    trick: deal.trick.map((card, i) => ({ seat: deal.trickSeats[i], id: card.id })),
    trickWinner: deal.phase === 'trickEnd' && deal.trick.length === deal.seatCount
      ? deal.trickSeats[trickWinner(deal.trick)] ?? null
      : null,
    lastTrick: ctx.state.lastTrick,
    trickCount: deal.trickCount,
    peekingSeat: ctx.peeking,
    readySeats:  [...ctx.ready],

    players: ctx.seats.map((occupant, i) =>
      occupant === null ? null : {
        seat: i,
        name: occupant.name,
        avatar: occupant.avatar,
        isBot: occupant.isBot,
        connected: occupant.connected,
        standIn: occupant.standIn,
        isYou: i === seat,
        cardCount: deal.hands[i]?.length ?? 0,
        tricksWon: tricksWon[i] ?? 0,
        bid: deal.bids[i] ?? null,
        isDealer: i === deal.dealer,
        isTaker: i === deal.taker,
        isPartner: deal.partnerRevealed && i === deal.partner,
      }),

    scores: [...match.scores],
    played: match.played,
    deals:  totalDeals(match),

    score:     ctx.state.score,
    scoreLine: ctx.state.score ? scoreLine(deal, ctx.state.score) : null,
    history:   match.history,
    finished:  match.finished,
    winner:    match.winner,
    allPassed: deal.phase === 'scored' && deal.taker === null,

    publicCards,

    you: seat === null ? null : {
      seat,
      hand: sortHand(deal.hands[seat] ?? []).map((c) => c.id),
      legal: legalFor(deal, seat).map((c) => c.id),
      biddable: deal.phase === 'bidding' && yourTurn ? biddableFor(deal) : [],
      callable: deal.phase === 'calling' && yourTurn ? callableFor(deal) : [],
      ecart: deal.phase === 'ecart' && yourTurn
        ? {
            count: deal.chien.length,
            free: discardableFor(deal).free.map((c) => c.id),
            trumps: discardableFor(deal).trumps.map((c) => c.id),
          }
        : null,
      isTaker: deal.taker === seat,
      // Votre camp, tel que VOUS le connaissez : à cinq, l'appelé sait qu'il
      // joue avec le preneur dès l'appel, mais les autres l'ignorent.
      side: deal.taker === null ? 'defense'
        : seat === deal.taker || (deal.partner === seat && deal.called !== null)
          ? 'taker' : 'defense',
    },
  };
}

/** « Roi de cœur », pour un identifiant de carte appelée. */
export function labelOf(id: string): string {
  const suit = id.slice(0, 1) as keyof typeof SUIT_LABEL;
  const rank = id.slice(1) as keyof typeof RANK_LABEL;
  return `${RANK_LABEL[rank]} de ${SUIT_LABEL[suit].toLowerCase()}`;
}

/** Le décompte dit en une phrase : « 47,5 pour 41 — contrat réussi de 7 ». */
function scoreLine(deal: Deal, score: DealScore): string {
  const got = formatPoints(score.takerHalf);
  const need = formatPoints(score.targetHalf);
  const gap = Math.ceil(Math.abs(score.diffHalf) / 2);
  const bouts = `${score.bouts} bout${score.bouts > 1 ? 's' : ''}`;
  void deal;
  return score.diffHalf >= 0
    ? `${got} pour ${need} avec ${bouts} — réussi de ${gap}`
    : `${got} pour ${need} avec ${bouts} — chute de ${gap}`;
}

export { takerCards, halfTotal, sideOf };
export type { TarotCard };
