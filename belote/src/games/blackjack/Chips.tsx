// ── Les jetons du blackjack ──────────────────────────────────────────────────
// Les mêmes couleurs qu'au poker, parce que ce sont celles d'un casino : on lit
// une mise à la couleur avant de lire le nombre. Écrits ici et non partagés — un
// thème ne repeint que son propre tapis (scripts/check-theme.mjs).

const DENOMS = [1000, 500, 100, 25, 5, 1] as const;

/** La couleur d'un jeton qui vaudrait `value` : la plus grosse coupure atteinte. */
export function denomOf(value: number): number {
  return DENOMS.find((d) => d <= value) ?? 1;
}

/** Les jetons d'une somme, du plus gros au plus petit, coupés net à `cap`. */
function discsOf(value: number, cap: number): number[] {
  const out: number[] = [];
  let rest = value;
  for (const d of DENOMS) {
    while (rest >= d && out.length < cap) { out.push(d); rest -= d; }
  }
  return out;
}

export default function Chips({ value, d = 14, cap = 3 }: { value: number; d?: number; cap?: number }) {
  const discs = discsOf(value, cap);
  if (discs.length === 0) return null;
  const step = d * 0.45;
  return (
    <span className="bj-chips" style={{ width: d + (discs.length - 1) * step, height: d }}>
      {discs.map((v, i) => (
        <i key={i} className="bj-chip" data-d={v}
           style={{ width: d, height: d, left: i * step, zIndex: discs.length - i }} />
      ))}
    </span>
  );
}
