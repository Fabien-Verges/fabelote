// ── Les temps du blackjack ───────────────────────────────────────────────────
// Une main se joue vite ; ce qui demande du temps, c'est de VOIR les cartes
// tomber — surtout celles du croupier, qui décident pour toute la table.

/** La distribution, carte par carte : le tapis en décale l'arrivée d'autant. */
export const T_DEAL_CARD = 140;
export const T_DEAL_BASE = 900;
export function dealingTime(seats: number): number {
  // Deux tours, le croupier compris.
  return T_DEAL_BASE + (seats + 1) * 2 * T_DEAL_CARD;
}

/** Avant que le croupier ne retourne sa carte, puis entre deux de ses cartes. */
export const T_DEALER = 1100;
/** Entre sa dernière carte et le paiement. */
export const T_SETTLE = 1000;

export const T_BET       = 45000;
export const T_INSURANCE = 25000;
export const T_PLAY      = 45000;
