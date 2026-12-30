// ── Le décompte d'une donne de coinche ───────────────────────────────────────
// Module pur. C'est ici que la coinche cesse d'être de la belote : on ne compare
// plus les deux camps, on juge un CONTRAT. Le preneur a annoncé un nombre ; il
// le fait ou il chute, et la différence de barème est brutale.
//
// La règle appliquée, écrite noir sur blanc parce qu'elle varie d'une table à
// l'autre :
//
//   réussi   les preneurs marquent le contrat (× la coinche). Les défenseurs
//            marquent leurs points de plis — mais rien du tout si le contrat a
//            été coinché : coincher est un pari, pas un filet.
//   chuté    les défenseurs marquent (162 + contrat) × la coinche. Les preneurs
//            marquent zéro.
//   belote   vingt points à l'équipe qui la détient, dans les deux cas, jamais
//            multipliés. Ils comptent aussi pour juger le contrat.
//   capot    contrat spécial à 250 : il faut les huit plis, pas 250 points.
//
// Pas de litige ici, contrairement à la belote : un contrat est rempli ou ne
// l'est pas, l'égalité n'existe pas.

import { Atout } from './cards';
import { Trick } from './rules';
import { CARD_POINTS_TOTAL, DEAL_POINTS_TOTAL, BELOTE_POINTS, team, value } from './cards';

export const LAST_TRICK_BONUS = 10;
/** La valeur du contrat « capot » : les huit plis annoncés. */
export const CAPOT_VALUE = 250;
/** Les paliers annonçables, en plus du capot. */
export const CONTRACT_VALUES = [80, 90, 100, 110, 120, 130, 140, 150, 160] as const;

export type Multiplier = 1 | 2 | 4;
export type DealOutcome = 'made' | 'down';

export interface DealInput {
  taker:      number;
  atout:      Atout;
  /** La valeur annoncée, ou CAPOT_VALUE pour un capot. */
  contract:   number;
  multiplier: Multiplier;
  tricks:     Trick[];          // les huit plis terminés, dans l'ordre
  beloteSeat: number | null;
}

export interface DealScore {
  takerTeam:     0 | 1;
  atout:         Atout;
  contract:      number;
  multiplier:    Multiplier;
  /** Points de plis par équipe, dix de der compris. */
  cardPoints:    [number, number];
  lastTrickTeam: 0 | 1;
  belote:        [number, number];
  tricksWon:     [number, number];
  /** Ce que le preneur a réellement fait, belote comprise. C'est ce qui juge. */
  takerTotal:    number;
  defTotal:      number;
  capot:         boolean;
  outcome:       DealOutcome;
  /** Ce qui monte au tableau. */
  awarded:       [number, number];
}

export function scoreDeal(input: DealInput): DealScore {
  const { taker, atout, contract, multiplier, tricks, beloteSeat } = input;

  const takerTeam = team(taker);
  const defTeam   = (1 - takerTeam) as 0 | 1;

  const cardPoints: [number, number] = [0, 0];
  const tricksWon:  [number, number] = [0, 0];

  for (const trick of tricks) {
    const winner = trick.winner!;
    const side = team(winner);
    cardPoints[side] += trickPointsOf(trick, atout);
    tricksWon[side]++;
  }

  const lastTrick = tricks[tricks.length - 1];
  const lastTrickTeam = team(lastTrick.winner!);
  cardPoints[lastTrickTeam] += LAST_TRICK_BONUS;

  const belote: [number, number] = [0, 0];
  if (beloteSeat !== null) belote[team(beloteSeat)] = BELOTE_POINTS;

  // La belote compte pour juger le contrat : vingt points suffisent à faire un
  // 110 qu'on n'aurait pas fait sans elle, et c'est bien le total réel qui
  // décide, pas les seuls points de cartes.
  const takerTotal = cardPoints[takerTeam] + belote[takerTeam];
  const defTotal   = cardPoints[defTeam]   + belote[defTeam];

  const capot = tricksWon[takerTeam] === tricks.length;

  // Un capot annoncé se juge en PLIS, pas en points : 250 n'est pas un total
  // atteignable, c'est le prix de la table entière.
  const made = contract === CAPOT_VALUE ? capot : takerTotal >= contract;
  const outcome: DealOutcome = made ? 'made' : 'down';

  const awarded: [number, number] = [0, 0];

  if (made) {
    awarded[takerTeam] = contract * multiplier;
    // Coincher est un pari : le camp qui s'est trompé ne marque pas ses plis
    // en lot de consolation.
    awarded[defTeam] = multiplier === 1 ? cardPoints[defTeam] : 0;
  } else {
    awarded[defTeam] = (DEAL_POINTS_TOTAL + contract) * multiplier;
    awarded[takerTeam] = 0;
  }

  // La belote est acquise dans tous les cas et n'est jamais multipliée : elle
  // récompense une main, pas un pari.
  awarded[0] += belote[0];
  awarded[1] += belote[1];

  return {
    takerTeam, atout, contract, multiplier,
    cardPoints, lastTrickTeam, belote, tricksWon,
    takerTotal, defTotal, capot, outcome, awarded,
  };
}

function trickPointsOf(trick: Trick, atout: Atout): number {
  return trick.cards.reduce((sum, t) => sum + value(t.card, atout), 0);
}

/** Exporté pour coinchecheck, qui vérifie que les trois barèmes font bien 162. */
export { CARD_POINTS_TOTAL, DEAL_POINTS_TOTAL };
