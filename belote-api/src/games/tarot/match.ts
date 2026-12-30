// ── La partie ────────────────────────────────────────────────────────────────
// Le tarot ne se joue pas jusqu'à un score : il se joue en un NOMBRE DE DONNES,
// et le vainqueur est celui qui mène à la fin. C'est une différence de fond avec
// la belote — on n'y « atteint » rien, on y accumule, et une donne ratée à
// l'avant-dernière main peut tout renverser parce que les écarts se creusent.
//
// Le réglage se compte en TOURS DE TABLE plutôt qu'en donnes : « deux tours »
// veut dire que chacun donne deux fois, ce qui fait six donnes à trois et dix à
// cinq. Compté en donnes, un même réglage aurait avantagé les petites tables.

/** Ce qu'on garde d'une donne jouée, pour le panneau de partie. */
export interface DealRecord {
  taker:    number;
  contract: string;
  /** L'écart au contrat, en points entiers signés. */
  gap:      number;
  bouts:    number;
  delta:    number[];
}

export interface Match {
  seatCount: number;
  /** Nombre de tours de table. Le total des donnes en découle. */
  rounds:  number;
  scores:  number[];
  /** Donnes JOUÉES. Une donne où tout le monde passe ne compte pas. */
  played:  number;
  dealer:  number;
  finished: boolean;
  winner:  number | null;
  history: DealRecord[];
}

export function createMatch(seatCount: number, rounds: number, dealer: number): Match {
  return {
    seatCount,
    rounds,
    scores: Array.from({ length: seatCount }, () => 0),
    played: 0,
    dealer,
    finished: false,
    winner: null,
    history: [],
  };
}

export function totalDeals(match: Match): number {
  return match.rounds * match.seatCount;
}

export function advanceDealer(match: Match): number {
  match.dealer = (match.dealer + 1) % match.seatCount;
  return match.dealer;
}

/**
 * Enregistre une donne.
 *
 * Le vainqueur est celui qui mène. En cas d'égalité parfaite en tête — rare mais
 * possible, les écarts étant des multiples de la même unité — c'est le siège le
 * plus bas qui est nommé : il faut bien que `winner` désigne quelqu'un, et une
 * égalité se lit de toute façon sur le tableau des scores.
 */
export function applyDealScore(match: Match, record: DealRecord): void {
  for (let seat = 0; seat < match.seatCount; seat++) match.scores[seat] += record.delta[seat];
  match.history.push(record);
  match.played++;

  if (match.played >= totalDeals(match)) {
    match.finished = true;
    const best = Math.max(...match.scores);
    match.winner = match.scores.indexOf(best);
  }
}
