// ── The four-handed table ────────────────────────────────────────────────────
// FROZEN. These are hand-tuned constants, not samples of a formula: 0.015 and
// 0.845 for your own badge, 0.14 for the vertical lean of a side card. Deriving
// them from an even ring — which is what lib/table.ts's seatRing does for the
// sizes that need it — moves belote's cards by two or three pixels for nothing.
//
// Shared by belote and coinche because it genuinely is the same table. That is
// safe only because this file does not change: a shared module nobody edits is
// not the coupling the per-game split exists to prevent. If a game needs
// different anchors, it gets its own file — it does not tune these.
//
// The local player is always at the bottom, so their partner is always straight
// across the table, which is what makes a trick readable at a glance.

export type Visual = 0 | 1 | 2 | 3;   // 0 bottom (you), 1 left, 2 top, 3 right

/** Rotate absolute seats so that `mySeat` lands at the bottom. */
export function visualOf(seat: number, mySeat: number | null): Visual {
  if (mySeat === null) return (seat % 4) as Visual;
  return (((seat - mySeat) % 4 + 4) % 4) as Visual;
}

/**
 * Which way a seat faces, in degrees, seen from the local player's chair. Every
 * fan is laid out in the player's own frame and then turned by this angle, which
 * is the only way the droop and the tilt come out pointing the right way for all
 * four of them.
 */
export const SEAT_ANGLE: Record<Visual, number> = { 0: 0, 1: 90, 2: 180, 3: 270 };

/**
 * Where each player's badge sits: the three opponents centred on their own edge
 * of the board, you in the bottom-left corner. The badges deliberately sit ON
 * TOP of the opponents' face-down fans — those cards carry no information, and
 * the alternative is a board whose middle is eaten by four labels.
 */
export const SEAT_ANCHOR: Record<Visual, { x: number; y: number }> = {
  0: { x: 0.015, y: 0.845 }, // you — bottom-left corner, just clear of the fan
  1: { x: 0.012, y: 0.50 },  // left  — centred on its side
  2: { x: 0.50,  y: 0.02 },  // across — centred on the top edge
  3: { x: 0.988, y: 0.50 },  // right — centred on its side
};

/** A card leans a little on the table, by seat, so the pile is not a neat stack. */
export const TRICK_TILT: Record<Visual, number> = { 0: -5, 1: 7, 2: 4, 3: -7 };

/**
 * Where a played card lands, as a fraction of its own size — not of the board.
 * Offsetting by the board makes the pile fall apart on a wide screen and pile up
 * on a narrow one; offsetting by the card keeps the same overlap everywhere.
 */
export const TRICK_DIR: Record<Visual, { x: number; y: number }> = {
  0: { x:  0, y:  1 },
  1: { x: -1, y:  0.14 },
  2: { x:  0, y: -1 },
  3: { x:  1, y: -0.14 },
};
