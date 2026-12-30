// ── La partie de blackjack ───────────────────────────────────────────────────
// Ce qui survit d'une main à l'autre : la bourse de chacun, et le sabot.
//
// On ne joue pas les uns contre les autres mais tous contre la banque. Une
// partie finit donc au bout d'un nombre de mains convenu, ou quand il ne reste
// plus personne à faire jouer — et le classement ne dit que qui s'en est le
// mieux sorti.

import { Card52, buildDeck52, shuffle } from '../shared/deck52';

export const DECKS = 6;
/**
 * On rebat quand il reste moins du tiers du sabot. Toujours ENTRE deux mains :
 * une table de huit qui sépare beaucoup consomme une soixantaine de cartes.
 */
export const RESHUFFLE_UNDER = Math.floor((DECKS * 52) / 3);
/** L'historique est plafonné : une partie sans limite ne doit pas enfler. */
const HISTORY_MAX = 60;

export interface RoundRecord {
  round: number;
  delta: number[];
}

export interface Match {
  startingBank: number;
  minBet:  number;
  /** Combien de mains en tout. Zéro : jusqu'à la ruine. */
  rounds:  number;
  /** Ce que chacun a en poche, mises déjà posées déduites. */
  bank:    number[];
  /** La dernière mise de chacun, pour la reproposer. */
  lastBet: number[];
  /** Mains jouées. */
  round:   number;
  history: RoundRecord[];
  /** SERVER-ONLY — le sabot. */
  shoe:    Card52[];
  finished: boolean;
}

export function freshShoe(): Card52[] {
  const cards: Card52[] = [];
  for (let i = 0; i < DECKS; i++) cards.push(...buildDeck52());
  return shuffle(cards);
}

export function createMatch(seatCount: number, bank: number, minBet: number, rounds: number): Match {
  return {
    startingBank: bank,
    minBet,
    rounds,
    bank:    Array.from({ length: seatCount }, () => bank),
    lastBet: Array.from({ length: seatCount }, () => 0),
    round: 0,
    history: [],
    shoe: freshShoe(),
    finished: false,
  };
}

/** La carte du dessus. Un sabot vidé en pleine main est remplacé, jamais attendu. */
export function draw(match: Match): Card52 {
  if (match.shoe.length === 0) match.shoe = freshShoe();
  return match.shoe.pop()!;
}

/**
 * La plus petite mise recevable. Un joueur à qui il reste moins que le minimum
 * peut encore poser ce qui lui reste : on finit ruiné, jamais bloqué.
 */
export function minimumFor(match: Match, seat: number): number {
  return Math.min(match.minBet, match.bank[seat]);
}

/**
 * Verse une main à la partie. `humans` : les sièges qui appartiennent à
 * quelqu'un. Quand ils sont tous ruinés la partie s'arrête, même s'il reste des
 * ordinateurs en fonds : personne ne reste à regarder des bots jouer.
 */
export function applyRound(match: Match, delta: number[], humans: number[]): number[] {
  const ruined = delta.flatMap((d, seat) => (match.bank[seat] === 0 && d < 0 ? [seat] : []));

  match.history.push({ round: match.round, delta: [...delta] });
  if (match.history.length > HISTORY_MAX) match.history.shift();
  match.round++;

  const broke = (seat: number) => match.bank[seat] === 0;
  if (
    (match.rounds > 0 && match.round >= match.rounds)
    || match.bank.every((_, seat) => broke(seat))
    || (humans.length > 0 && humans.every(broke))
  ) match.finished = true;

  return ruined;
}
