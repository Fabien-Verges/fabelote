// ── Le bot de blackjack ──────────────────────────────────────────────────────
// Le seul jeu du salon où la bonne décision est CONNUE : la stratégie de base,
// calculée une fois pour toutes pour les règles de cette table. Le bot la joue
// telle quelle. Il ne compte pas les cartes, et ne regarde évidemment ni la
// carte cachée ni le sabot : sa signature ne les lui donne pas.
//
// `blackjackcheck` s'en sert à l'envers : jouée sur un million de mains, elle
// doit perdre un demi pour cent environ. Un autre chiffre voudrait dire que ce
// sont les RÈGLES qui sont fausses.

import { Card52 } from '../shared/deck52';
import { pointsOf, total } from './hand';
import type { MoveKind, Options } from './deal';

const between = (n: number, lo: number, hi: number) => n >= lo && n <= hi;

function wantsSplit(value: number, up: number): boolean {
  switch (value) {
    case 11: case 8: return true;
    case 9:  return between(up, 2, 6) || up === 8 || up === 9;
    case 7:  return up <= 7;
    case 6:  return up <= 6;
    case 4:  return up === 5 || up === 6;
    case 3: case 2: return up <= 7;
    default: return false;          // ni les dix, ni les cinq
  }
}

export function basicStrategy(cards: readonly Card52[], upCard: Card52, o: Options): MoveKind {
  const up = pointsOf(upCard.rank);
  const { points, soft } = total(cards);

  if (o.split && wantsSplit(pointsOf(cards[0].rank), up)) return 'split';

  if (o.surrender && !soft) {
    if (points === 16 && up >= 9) return 'surrender';
    if (points === 15 && up === 10) return 'surrender';
  }

  if (soft) {
    if (o.double) {
      if (between(points, 13, 14) && between(up, 5, 6)) return 'double';
      if (between(points, 15, 16) && between(up, 4, 6)) return 'double';
      if (between(points, 17, 18) && between(up, 3, 6)) return 'double';
    }
    if (points >= 19) return 'stand';
    if (points === 18) return up <= 8 ? 'stand' : 'hit';
    return 'hit';
  }

  if (o.double) {
    if (points === 9  && between(up, 3, 6))  return 'double';
    if (points === 10 && up <= 9)            return 'double';
    if (points === 11 && up <= 10)           return 'double';
  }
  if (points >= 17) return 'stand';
  if (points >= 13) return up <= 6 ? 'stand' : 'hit';
  if (points === 12) return between(up, 4, 6) ? 'stand' : 'hit';
  return 'hit';
}

/** Entre le minimum et cinq fois le minimum, sans jamais risquer sa bourse d'un coup. */
export function botBet(bank: number, minBet: number, roll: (n: number) => number): number {
  if (bank <= minBet) return bank;
  const wish = minBet * [1, 1, 2, 2, 3, 5][roll(6)];
  return Math.max(minBet, Math.min(wish, Math.floor(bank / 4)));
}
