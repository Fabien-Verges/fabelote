// ── Deal scoring ─────────────────────────────────────────────────────────────
// Pure module. Turns eight completed tricks into what actually goes on the
// scoreboard, including the two rules that cause arguments at the table:
// belote is always earned, and a tie puts the taker's points "au litige".

import { CARD_POINTS_TOTAL, DEAL_POINTS_TOTAL, Seat, Suit, Team, team, value } from './cards';
import { Trick } from './rules';

/**
 * « Belote arrondie » : chaque camp arrondit son total à la dizaine la plus
 * proche, indépendamment de l'autre. 31 → 30 et 131 → 130 ; 55 → 60 et 107 → 110.
 * Les deux totaux ne se compensent donc pas forcément (160, 170…), c'est normal.
 *
 * Le contrat, lui, se juge sur les points RÉELS : on arrondit ce qui monte au
 * tableau, jamais ce qui décide qui gagne la donne.
 */
export const ROUND_TO_TEN = true;

export function roundScore(points: number): number {
  return ROUND_TO_TEN ? Math.round(points / 10) * 10 : points;
}

export const BELOTE_POINTS   = 20;
export const LAST_TRICK_BONUS = 10;
export const CAPOT_POINTS    = 252;   // 162 + 90 de prime

export type DealOutcome = 'made' | 'down' | 'capot' | 'litige';

export interface DealInput {
  taker:      Seat;
  trump:      Suit;
  tricks:     Trick[];         // the eight completed tricks, in order
  beloteSeat: Seat | null;
  litigePot:  number;          // carried over from previous deals
}

export interface DealScore {
  takerTeam:       Team;
  cardPoints:      [number, number];   // includes the dix de der
  lastTrickTeam:   Team;
  belote:          [number, number];
  tricksWon:       [number, number];
  takerTotal:      number;
  defTotal:        number;
  capotBy:         Team | null;
  outcome:         DealOutcome;
  awarded:         [number, number];   // what goes on the scoreboard
  litigePotBefore: number;
  litigePotAfter:  number;
  potWonBy:        Team | null;
}

export function scoreDeal(input: DealInput): DealScore {
  const { taker, trump, tricks, beloteSeat, litigePot } = input;

  const takerTeam = team(taker);
  const defTeam   = (1 - takerTeam) as Team;

  const cardPoints: [number, number] = [0, 0];
  const tricksWon:  [number, number] = [0, 0];

  for (const trick of tricks) {
    const winner = trick.winner;
    if (winner === undefined) throw new Error('scoreDeal: pli non résolu');
    const t = team(winner);
    cardPoints[t] += trick.cards.reduce((sum, c) => sum + value(c.card, trump), 0);
    tricksWon[t]  += 1;
  }

  if (cardPoints[0] + cardPoints[1] !== CARD_POINTS_TOTAL) {
    throw new Error(`scoreDeal: total ${cardPoints[0] + cardPoints[1]} ≠ ${CARD_POINTS_TOTAL}`);
  }

  const lastTrickTeam = team(tricks[tricks.length - 1].winner!);
  cardPoints[lastTrickTeam] += LAST_TRICK_BONUS;

  // Belote is earned outright at the moment of taking, so it survives a failed
  // contract and even a capot suffered by the side that holds it.
  const belote: [number, number] = [0, 0];
  if (beloteSeat !== null) belote[team(beloteSeat)] = BELOTE_POINTS;

  const takerTotal = cardPoints[takerTeam] + belote[takerTeam];
  const defTotal   = cardPoints[defTeam]   + belote[defTeam];

  const awarded: [number, number] = [0, 0];
  let outcome: DealOutcome;
  let capotBy: Team | null = null;
  let potWonBy: Team | null = null;
  let litigePotAfter = litigePot;

  if (tricksWon[takerTeam] === tricks.length) {
    outcome = 'capot';
    capotBy = takerTeam;
    awarded[takerTeam] = CAPOT_POINTS + belote[takerTeam];
    awarded[defTeam]   = belote[defTeam];
    potWonBy = takerTeam;
  } else if (tricksWon[defTeam] === tricks.length) {
    // The defence capots the taker: the contract is failed by definition.
    outcome = 'capot';
    capotBy = defTeam;
    awarded[defTeam]   = CAPOT_POINTS + belote[defTeam];
    awarded[takerTeam] = belote[takerTeam];
    potWonBy = defTeam;
  } else if (takerTotal > defTotal) {
    // Strictly greater. "≥ 82" is the wrong test — see the litige case below.
    outcome = 'made';
    awarded[takerTeam] = takerTotal;
    awarded[defTeam]   = defTotal;
    potWonBy = takerTeam;
  } else if (takerTotal < defTotal) {
    outcome = 'down';
    awarded[defTeam]   = DEAL_POINTS_TOTAL + belote[defTeam];
    awarded[takerTeam] = belote[takerTeam];   // the taker keeps only their belote
    potWonBy = defTeam;
  } else {
    // Litige. Defined as an exact tie, not as "81-81": with a belote in play a
    // side can reach 61 + 20 = 81, and pots accumulate across deals.
    outcome = 'litige';
    awarded[defTeam]   = defTotal;
    awarded[takerTeam] = 0;
    litigePotAfter = litigePot + takerTotal;
  }

  if (potWonBy !== null) {
    awarded[potWonBy] += litigePot;
    litigePotAfter = 0;
  }

  // Rounded last, once every bonus has been folded in.
  awarded[0] = roundScore(awarded[0]);
  awarded[1] = roundScore(awarded[1]);
  litigePotAfter = roundScore(litigePotAfter);

  return {
    takerTeam, cardPoints, lastTrickTeam, belote, tricksWon,
    takerTotal, defTotal, capotBy, outcome, awarded,
    litigePotBefore: litigePot, litigePotAfter, potWonBy,
  };
}
