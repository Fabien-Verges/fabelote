// ── Le tournoi ───────────────────────────────────────────────────────────────
// Pas de partie « en n points » ici : on joue jusqu'à ce qu'il ne reste qu'un
// joueur avec des jetons. C'est la seule condition de fin qui ait un sens quand
// on mise, et c'est ce qui rend les blindes montantes nécessaires — sans elles,
// une table de prudents ne finit jamais.

import { nextSeatOf } from '../shared/deck52';

/** Les paliers de blindes, en jetons. Le tapis de départ vaut 1000. */
export const LEVELS: readonly { small: number; big: number }[] = [
  { small: 10,  big: 20  },
  { small: 15,  big: 30  },
  { small: 25,  big: 50  },
  { small: 50,  big: 100 },
  { small: 75,  big: 150 },
  { small: 100, big: 200 },
  { small: 200, big: 400 },
  { small: 400, big: 800 },
];

export interface HandRecord {
  hand:   number;
  /** Ce que chaque siège a gagné ou perdu. */
  delta:  number[];
  /** Les sièges éliminés à cette main. */
  busted: number[];
}

export interface Match {
  /** Le tapis de départ, identique pour tous. */
  startingStack: number;
  /** Combien de mains avant que les blindes montent d'un cran. */
  handsPerLevel: number;
  stacks:  number[];
  level:   number;
  hand:    number;
  button:  number;
  history: HandRecord[];
  finished: boolean;
  winner:  number | null;
}

export function createMatch(seatCount: number, stack: number, handsPerLevel: number, button: number): Match {
  return {
    startingStack: stack,
    handsPerLevel,
    stacks: Array.from({ length: seatCount }, () => stack),
    level: 0,
    hand: 0,
    button,
    history: [],
    finished: false,
    winner: null,
  };
}

export function blinds(match: Match): { small: number; big: number } {
  return LEVELS[Math.min(match.level, LEVELS.length - 1)];
}

/** Les sièges encore en jeu. */
export function alive(match: Match): number[] {
  return match.stacks.flatMap((s, seat) => (s > 0 ? [seat] : []));
}

/**
 * Verse une main au tournoi : nouveaux tapis, éliminations, bouton qui tourne,
 * blindes qui montent le cas échéant.
 */
export function applyHand(match: Match, stacks: number[], delta: number[]): HandRecord {
  const before = alive(match);
  match.stacks = [...stacks];
  const after = alive(match);
  const busted = before.filter((s) => !after.includes(s));

  const record: HandRecord = { hand: match.hand, delta: [...delta], busted };
  match.history.push(record);
  match.hand++;

  if (match.hand % match.handsPerLevel === 0 && match.level < LEVELS.length - 1) match.level++;

  if (after.length <= 1) {
    match.finished = true;
    match.winner = after[0] ?? null;
    return record;
  }

  // Le bouton passe au joueur suivant qui a encore des jetons.
  let seat = match.button;
  for (let i = 0; i < match.stacks.length; i++) {
    seat = nextSeatOf(seat, match.stacks.length);
    if (match.stacks[seat] > 0) break;
  }
  match.button = seat;

  return record;
}
