// ── Where a belote table puts things ─────────────────────────────────────────
// The layout of THIS game: the band the trick lives in, the pack in front of the
// dealer, the turn-up, the face-down fans on the three other edges, and the
// order cards leave the talon in — three then two, the French way.
//
// Lifted verbatim from the old lib/geometry.ts. The shared halves went to
// lib/table.ts (maths that holds at any table size) and lib/table4.ts (the
// hand-tuned four-seat anchors); what stayed is what a coinche or a tarot board
// would want to answer differently.

import {
  Box, HAND_SHOW, Placement, CARD_RATIO, cardSize, fan, handCardSize, isShortBoard, narrow, turn,
} from '../../lib/table';
import { SEAT_ANCHOR, SEAT_ANGLE, TRICK_DIR, TRICK_TILT, Visual } from '../../lib/table4';

// The board imports one module, not three: which half of the split a given
// helper came from is this file's business, not the renderer's.
export type { Box, Placement, Visual };
export {
  CARD_RATIO, cardSize, handCardSize, handPlacement, handVisibleHeight, isNarrowBoard,
  isShortBoard, liftDistance,
} from '../../lib/table';
export { visualOf } from '../../lib/table4';

/**
 * How far the pile spreads either side of the middle. It closes up on a narrow
 * board, where the left and right cards would otherwise run straight into the
 * badges of the players who put them there.
 */
function trickReach(box: Box): { x: number; y: number } {
  return { x: narrow(box) ? 0.30 : 0.40, y: 0.28 };
}

export function seatPoint(box: Box, visual: Visual): { x: number; y: number } {
  const a = SEAT_ANCHOR[visual];
  // On a short board the side badges go flush against their own edge, on top of
  // their own cards: every pixel they reach inwards is a pixel taken off the
  // middle, and the middle is what there is no room for.
  const x = isShortBoard(box) && (visual === 1 || visual === 3)
    ? (visual === 1 ? 0 : 1)
    : a.x;
  return { x: x * box.width, y: a.y * box.height };
}

/**
 * The band left for the middle of the table, between the badge of the player
 * across from you and the top of your own fan. Pinning the trick to a fixed
 * fraction of the board is what left a lake of empty felt on a tall phone and
 * pushed the pile under the top badge on a short laptop.
 */
function badgeReserve(box: Box): number {
  // The badge is an avatar plus a name plate; it stops shrinking with the board
  // long before the board does, so the reserve has a floor as well as a ceiling.
  return Math.min(Math.max(box.height * 0.16, 74), 112);
}

function handTop(box: Box): number {
  // Eight cards is the widest the hand ever gets, so it sets the ceiling for the
  // whole deal — the trick must not jump about as cards are played.
  return box.height - handCardSize(box, 8).height * HAND_SHOW;
}

/**
 * Roughly what an opponent's badge takes on its own edge of the board. The trick
 * has to stay clear of both of them: a badge landing on the left card of the
 * pile covers the one corner — the index — that says what the card is.
 */
function sideReserve(box: Box): number {
  // A badge is a disc plus the arc its name is written along: 1.8 avatars wide,
  // and the avatar is capped. It used to be a name plate three times that.
  if (isShortBoard(box)) return Math.min(box.width * 0.12, 96);
  return narrow(box)
    ? Math.min(box.width * 0.28, 100)
    : Math.min(box.width * 0.24, 130);
}

function trickBand(box: Box): { top: number; bottom: number } {
  const top   = badgeReserve(box);
  const floor = Math.min(handTop(box), box.height - (box.inset ?? 0));
  return { top, bottom: Math.max(top + 60, floor) };
}

/** The middle of the table: where the pack, the turn-up and the trick live. */
export function tableCentre(box: Box): { x: number; y: number } {
  const band = trickBand(box);
  return { x: box.width * 0.5, y: (band.top + band.bottom) / 2 };
}

/**
 * A played card. `order` is its rank in the trick, so the card that opened the
 * trick lies at the bottom of the pile and the last one played sits on top —
 * which is exactly how the pile looks on a real table.
 */
export function trickPlacement(box: Box, visual: Visual, order: number): Placement {
  const dir    = TRICK_DIR[visual];
  const reach  = trickReach(box);
  const size   = trickCardSize(box);
  const centre = tableCentre(box);
  return {
    x: centre.x + dir.x * reach.x * size.width,
    y: centre.y + dir.y * reach.y * size.height,
    rotate: TRICK_TILT[visual],
    scale: 1,
    z: 60 + order,
  };
}

/** Face-down fans are drawn at their own size rather than scaled down: a
 *  composited layer is rasterised at the scale it is promoted at, so scaling a
 *  card is what makes it look soft. */
export const OPPONENT_SCALE = 0.62;

/**
 * The pack and the card turned up on it. Both are sized off the trick, not off
 * the backs an opponent holds: the turn-up is the card the whole table is
 * bidding on, and at the size of a face-down fan nobody could read it.
 */
const DECK_SCALE   = 0.68;
export const TURNED_SCALE = 0.95;

export function deckCardSize(box: Box): { width: number; height: number } {
  const t = trickCardSize(box);
  return { width: t.width * DECK_SCALE, height: t.height * DECK_SCALE };
}

export function turnedCardSize(box: Box): { width: number; height: number } {
  const t = trickCardSize(box);
  return { width: t.width * TURNED_SCALE, height: t.height * TURNED_SCALE };
}

/**
 * An opponent's hand: a small face-down fan hanging off their own edge of the
 * board, cut by it. They tell you how many cards are left and nothing else, so
 * they get a sliver of room and the badge sits on top of them.
 */
export function opponentPlacement(box: Box, visual: Visual, index: number, count: number): Placement {
  const size = cardSize(box);
  const w    = size.width  * OPPONENT_SCALE;
  const h    = size.height * OPPONENT_SCALE;
  const f    = fan(index, count, { gap: w * 0.40, spread: 3.4, arc: w * 0.16 });

  // How far the centre of the fan sits inside the edge: barely half a card, so
  // the backs are clipped by the board exactly as the reference table has them.
  const inset  = h * 0.08;
  const centre = visual === 1 ? { x: inset,             y: box.height * 0.46 }
               : visual === 3 ? { x: box.width - inset, y: box.height * 0.46 }
               :                { x: box.width * 0.5,   y: inset };

  const angle = SEAT_ANGLE[visual];
  const local = turn(f.x, f.y, angle);

  return {
    x: centre.x + local.x,
    y: centre.y + local.y,
    rotate: angle + f.rotate,
    scale: 1,
    z: 10 + index,
  };
}

/**
 * The talon, in front of the dealer. Cards fly from here, which is what makes a
 * deal read as a deal rather than as eight cards appearing out of nowhere.
 */
export function deckPoint(box: Box, dealerVisual: Visual): { x: number; y: number } {
  const seat   = seatPoint(box, dealerVisual);
  const centre = tableCentre(box);
  // Far enough in from the dealer that the stack clears their name badge.
  return {
    x: seat.x + (centre.x - seat.x) * 0.5,
    y: seat.y + (centre.y - seat.y) * 0.5,
  };
}

/**
 * Order in which a card leaves the talon: three to each player starting left of
 * the dealer, then two more each. Drives the stagger so the animation matches
 * the way the cards were actually dealt.
 */
export function dealOrder(seatVisualFromDealer: number, indexInHand: number): number {
  return indexInHand < 3
    ? seatVisualFromDealer * 3 + indexInHand
    : 12 + seatVisualFromDealer * 2 + (indexInHand - 3);
}

/**
 * Stagger of the second round of dealing, once somebody has taken: one packet
 * of three per player, in the same order as the first round.
 */
export function restOrder(seatVisualFromDealer: number, indexInPacket: number): number {
  return seatVisualFromDealer * 3 + indexInPacket;
}

/**
 * The two piles a cut leaves on the table, either side of the cutter's deck
 * position. `half` is 0 for the top pile, 1 for the bottom one.
 */
export function cutPilePoint(box: Box, cutterVisual: Visual, half: 0 | 1): { x: number; y: number } {
  const base = deckPoint(box, cutterVisual);
  const gap  = deckCardSize(box).width * 0.85;
  // Side seats split vertically, top and bottom horizontally, so the two piles
  // always sit side by side from that player's own point of view.
  const sideways = cutterVisual === 1 || cutterVisual === 3;
  const offset = half === 0 ? -gap : gap;
  return sideways
    ? { x: base.x, y: base.y + offset }
    : { x: base.x + offset, y: base.y };
}

/** The turn-up, sitting on the talon in the middle until somebody takes it. */
export function turnedPlacement(box: Box): Placement {
  const centre = tableCentre(box);
  return { x: centre.x, y: centre.y, rotate: 0, scale: 1, z: 55 };
}

/**
 * The trick, in the middle of the table. Deliberately the biggest thing on the
 * felt after your own hand: four faces is the whole state of the trick, and
 * everybody reads them from across the room.
 */
export function trickCardSize(box: Box): { width: number; height: number } {
  const band  = trickBand(box);
  const reach = trickReach(box);
  // The pile is one card plus the reach of the two seats either side of it, so
  // that is what has to fit — in the band, and across the middle of the felt.
  const byBand   = ((band.bottom - band.top) * 0.9) / (1 + 2 * reach.y) / CARD_RATIO;
  const bySide   = Math.max(60, box.width - 2 * sideReserve(box)) / (1 + 2 * reach.x);
  const byWidth  = box.width * 0.30;
  const width    = Math.max(46, Math.min(168, byWidth, byBand, bySide));
  return { width, height: width * CARD_RATIO };
}
