// ── Les pots ─────────────────────────────────────────────────────────────────
// Module pur, et le plus facile à écrire de travers.
//
// Quand un joueur fait tapis pour moins que les autres, il ne peut gagner que ce
// que chacun a mis À HAUTEUR de sa propre mise. Le reste forme un pot annexe que
// lui seul ne peut pas toucher. Trois joueurs à 50, 200 et 200 font donc un pot
// principal de 150 et un pot annexe de 300 — pas un pot de 450.
//
// La construction est la même pour tous les cas : on découpe par PALIERS de mise
// engagée. Chaque palier prend le même montant à chacun de ceux qui l'ont
// atteint, et n'est disputé que par eux.

export interface Contribution {
  seat:   number;
  /** Ce que ce siège a mis dans la donne, tapis compris. */
  amount: number;
  /** Un joueur couché ne peut rien gagner, mais ce qu'il a mis reste au pot. */
  folded: boolean;
}

export interface Pot {
  amount: number;
  /** Les sièges qui peuvent le remporter. */
  eligible: number[];
}

/**
 * Découpe les mises en pots. Le premier renvoyé est le pot principal.
 *
 * Les jetons d'un joueur couché entrent dans les pots qu'ils ont contribué à
 * former, mais lui n'est éligible à aucun : c'est exactement ce que veut dire
 * « se coucher après avoir misé ».
 */
export function buildPots(contributions: Contribution[]): Pot[] {
  const live = contributions.filter((c) => c.amount > 0);
  if (live.length === 0) return [];

  const tiers = [...new Set(live.map((c) => c.amount))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let previous = 0;

  for (const tier of tiers) {
    const step = tier - previous;
    if (step <= 0) { previous = tier; continue; }

    const payers = live.filter((c) => c.amount >= tier);
    const amount = step * payers.length;
    const eligible = payers.filter((c) => !c.folded).map((c) => c.seat);

    // Un palier que seuls des joueurs couchés ont atteint n'a personne pour le
    // gagner : il rejoint le pot précédent plutôt que de disparaître.
    if (eligible.length === 0 && pots.length > 0) pots[pots.length - 1].amount += amount;
    else if (eligible.length > 0) pots.push({ amount, eligible });

    previous = tier;
  }

  // Deux paliers consécutifs disputés par les mêmes joueurs sont un seul pot.
  const merged: Pot[] = [];
  for (const pot of pots) {
    const last = merged[merged.length - 1];
    if (last && same(last.eligible, pot.eligible)) last.amount += pot.amount;
    else merged.push({ ...pot });
  }
  return merged;
}

function same(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Répartit un pot entre ses vainqueurs.
 *
 * Un pot qui ne se divise pas également laisse un reste. Il va au premier
 * vainqueur à la gauche du donneur — la convention des vraies tables, et la
 * seule qui ne dépende pas de l'ordre dans lequel on a trouvé les gagnants.
 */
export function splitPot(amount: number, winners: number[], firstSeat: number, seatCount: number): Map<number, number> {
  const out = new Map<number, number>();
  if (winners.length === 0) return out;

  const share = Math.floor(amount / winners.length);
  let rest = amount - share * winners.length;

  for (const seat of winners) out.set(seat, share);

  const order = [...winners].sort(
    (a, b) => ((a - firstSeat + seatCount) % seatCount) - ((b - firstSeat + seatCount) % seatCount),
  );
  for (const seat of order) {
    if (rest <= 0) break;
    out.set(seat, (out.get(seat) ?? 0) + 1);
    rest--;
  }
  return out;
}
