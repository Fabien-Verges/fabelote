// ── La partie de président ───────────────────────────────────────────────────
// Des scores par SIÈGE, pas par équipe : c'est le premier jeu du salon où chacun
// joue pour soi. Le reste est le même — des manches cumulées et une ligne à
// franchir.

import { Card52, buildDeck52, shuffle } from '../shared/deck52';

export interface RoundRecord {
  round:   number;
  /** Les sièges dans l'ordre d'arrivée. */
  order:   number[];
  awarded: number[];
}

export interface Match {
  target:  number;
  /** Un score par siège. */
  scores:  number[];
  round:   number;
  history: RoundRecord[];
  /**
   * Les places de la manche précédente, par siège : 0 = président. Null avant
   * la première manche, où personne ne doit rien à personne.
   */
  places:  number[] | null;
  finished: boolean;
  /** Le siège gagnant, ou null tant que personne n'a franchi la ligne. */
  winner:  number | null;
}

export function createMatch(target: number, seatCount: number): Match {
  return {
    target,
    scores: Array.from({ length: seatCount }, () => 0),
    round: 0,
    history: [],
    places: null,
    finished: false,
    winner: null,
  };
}

/** Un paquet neuf à chaque manche : ici on ramasse tout et on rebat. */
export function freshDeck(): Card52[] {
  return shuffle(buildDeck52());
}

/**
 * Verse une manche au match.
 *
 * Le vainqueur est celui qui franchit la ligne avec le plus haut total ; à
 * égalité parfaite en tête, on joue une manche de plus. Sans ça, une table de
 * six où deux joueurs arrivent ensemble n'aurait pas de gagnant.
 */
export function applyRound(match: Match, order: number[], awarded: number[]): void {
  awarded.forEach((points, seat) => { match.scores[seat] += points; });

  match.history.push({ round: match.round, order: [...order], awarded: [...awarded] });
  match.round++;

  const places = Array.from({ length: match.scores.length }, () => match.scores.length - 1);
  order.forEach((seat, place) => { places[seat] = place; });
  match.places = places;

  const best = Math.max(...match.scores);
  if (best < match.target) return;

  const leaders = match.scores.filter((s) => s === best).length;
  if (leaders > 1) return;   // on rejoue pour départager

  match.finished = true;
  match.winner = match.scores.indexOf(best);
}
