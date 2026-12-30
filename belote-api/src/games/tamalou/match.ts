// ── La partie de tamalou ─────────────────────────────────────────────────────
// Le seul jeu du salon où l'on cherche à marquer LE MOINS. La partie s'arrête
// quand quelqu'un franchit le plafond, et c'est le plus bas total qui gagne —
// pas celui qui a déclenché la fin.

export interface RoundRecord {
  round:   number;
  totals:  number[];
  awarded: number[];
  tamalouBy: number | null;
  tamalouRight: boolean;
}

export interface Match {
  /** Le plafond. L'atteindre met fin à la partie, il ne la gagne pas. */
  target:  number;
  scores:  number[];
  round:   number;
  history: RoundRecord[];
  /** Qui commence la manche suivante : on tourne. */
  first:   number;
  finished: boolean;
  /** Le siège au plus bas total. Null tant que la partie continue. */
  winner:  number | null;
}

export function createMatch(target: number, seatCount: number, first: number): Match {
  return {
    target,
    scores: Array.from({ length: seatCount }, () => 0),
    round: 0,
    history: [],
    first,
    finished: false,
    winner: null,
  };
}

export function applyRound(
  match: Match,
  totals: number[],
  awarded: number[],
  tamalouBy: number | null,
  tamalouRight: boolean,
): void {
  awarded.forEach((points, seat) => { match.scores[seat] += points; });

  match.history.push({
    round: match.round, totals: [...totals], awarded: [...awarded], tamalouBy, tamalouRight,
  });
  match.round++;
  match.first = (match.first + 1) % match.scores.length;

  if (Math.max(...match.scores) < match.target) return;

  const lowest = Math.min(...match.scores);
  // Deux joueurs au plus bas : on rejoue plutôt que de tirer au sort.
  if (match.scores.filter((s) => s === lowest).length > 1) return;

  match.finished = true;
  match.winner = match.scores.indexOf(lowest);
}
