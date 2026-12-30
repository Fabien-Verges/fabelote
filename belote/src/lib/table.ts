// ── Table maths ──────────────────────────────────────────────────────────────
// Pure geometry that holds for any card game at any table size: the box, a fan,
// your own hand along the bottom edge, and how big a card should be. Lifted
// verbatim out of the old four-handed geometry.ts, which is why belote's board
// comes out of the split placing every card exactly where it did.
//
// Positions are computed in JS and applied as transforms, never as `left`/`top`,
// so every move stays on the compositor.
//
// What is NOT here: anything that assumes how many people are sitting down. The
// four-seat anchors live in table4.ts, and each game's own layout lives beside
// its board.

export interface Box {
  width:  number;
  height: number;
  /**
   * Pixels at the bottom of the board hidden under a floating panel — the bid
   * prompt, essentially. Only the middle of the table reads it: the panel is
   * parked above your hand, so the fan itself is unaffected, but the turn-up
   * everybody is bidding on must lift clear of it.
   */
  inset?: number;
}

export interface Placement {
  x:      number;
  y:      number;
  rotate: number;
  scale:  number;
  z:      number;
}

export function turn(x: number, y: number, degrees: number): { x: number; y: number } {
  if (degrees === 0) return { x, y };
  const rad = (degrees * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: x * c - y * s, y: x * s + y * c };
}

/**
 * Visual seats for a table of `count`, with `mySeat` always at the bottom. The
 * four-handed games use table4.ts's `visualOf`, which is this with the count
 * fixed; this one is for the tables that vary — tarot at three or five, poker at
 * anything up to eight.
 */
export function visualOfN(seat: number, mySeat: number | null, count: number): number {
  if (mySeat === null) return ((seat % count) + count) % count;
  return (((seat - mySeat) % count + count) % count) % count;
}

/**
 * Anchors and facing angles spread evenly round an ellipse, for the table sizes
 * the hand-tuned four-seat anchors do not cover. You sit at the bottom and the
 * rest are dealt out clockwise from there.
 */
export function seatRing(count: number): { anchor: { x: number; y: number }; angle: number }[] {
  return Array.from({ length: count }, (_, visual) => {
    // Straight down is where the local player sits, so the ring starts there.
    const theta = Math.PI / 2 + (2 * Math.PI * visual) / count;
    return {
      anchor: { x: 0.5 + 0.46 * Math.cos(theta), y: 0.5 + 0.46 * Math.sin(theta) },
      // 0° faces the viewer; the far side of the table is upside down.
      angle: ((360 * visual) / count) % 360,
    };
  });
}

/** A phone on its side: wide, and with almost no height to spare. */
export function isShortBoard(box: Box): boolean {
  return box.height > 0 && box.height < 360 && box.width > box.height;
}

export interface FanOptions {
  /** Horizontal gap between neighbouring cards, in pixels. */
  gap:    number;
  /** Angle between neighbouring cards, in degrees. */
  spread: number;
  /** How far the middle of the arc rises above its ends, in pixels. */
  arc:    number;
}

/**
 * One card's place in a fanned hand, relative to the fan's centre.
 * Splitting this out keeps the trigonometry in one testable place.
 */
export function fan(index: number, count: number, o: FanOptions) {
  if (count <= 1) return { x: 0, y: 0, rotate: 0 };
  const half = (count - 1) / 2;
  const t    = index - half;                      // −3.5 … +3.5 for eight cards
  // A parabola, not 1 − cos of the tilt: at the four or five degrees a fan is
  // actually spread by, the cosine is worth about a pixel and the "arc" came out
  // dead flat. This one drops the ends of the fan by exactly `arc`.
  const n = half === 0 ? 0 : t / half;            // −1 … +1
  return {
    x: t * o.gap,
    y: o.arc * n * n,
    rotate: t * o.spread,
  };
}

/** Narrow boards fan tighter, or eight cards simply will not fit. */
export function narrow(box: Box): boolean {
  return box.width < 560;
}

/** Exposed so the seats can fold the same way the cards do, at the same width. */
export function isNarrowBoard(box: Box): boolean {
  return narrow(box);
}

/**
 * Your own hand: a wide fan wedged into the bottom edge. The bottom of the cards
 * runs off the board on purpose — a hand you hold is only ever seen from the
 * index up, and the room that buys is what lets the faces be this big.
 */
export function handPlacement(box: Box, index: number, count: number): Placement {
  const size    = handCardSize(box, count);
  const maxSpan = box.width * HAND_SPAN - size.width;
  const gap     = Math.min(size.width * handOverlap(box), count > 1 ? maxSpan / (count - 1) : 0);
  const spread  = narrow(box) ? 3.8 : 4.6;
  const f       = fan(index, count, { gap, spread, arc: size.width * 0.16 });

  // The centre card shows a little under three quarters of itself; the rest is
  // below the edge of the felt, where the fan is anchored.
  const baseline = box.height - size.height * (HAND_SHOW - 0.5);

  // Sits right of centre so the bottom-left corner stays your own badge's — but
  // never so far that the outermost card is pushed off the felt.
  const half   = (size.width + Math.max(0, count - 1) * gap) / 2;
  const margin = box.width * 0.02;
  const centre = Math.min(
    Math.max(box.width * HAND_CENTRE, half + margin),
    Math.max(half + margin, box.width - half - margin),
  );

  return {
    x: centre + f.x,
    y: baseline + f.y,
    rotate: f.rotate,
    scale: 1,
    z: 100 + index,
  };
}

/** Cards keep the deck's own aspect ratio (169.075 × 244.64). */
export const CARD_RATIO = 244.64 / 169.075;

/** Backs and the pack: small, because they say nothing but "a card is here". */
export function cardSize(box: Box): { width: number; height: number } {
  const byWidth  = box.width * 0.13;
  const byHeight = box.height * 0.20 / CARD_RATIO;
  const width    = Math.max(34, Math.min(104, Math.min(byWidth, byHeight)));
  return { width, height: width * CARD_RATIO };
}

/**
 * Your own hand is drawn markedly larger than the table: these are detailed
 * French court cards, and at eighty pixels the corner index is unreadable.
 * The room is won back by overlapping the fan and by letting the bottom of the
 * cards run off the board — a real hand is held overlapped and half hidden too.
 */
function handOverlap(box: Box): number {
  return narrow(box) ? 0.36 : 0.46;
}

/** Fraction of the board the fan is allowed to span, and where its middle sits. */
const HAND_SPAN   = 0.86;
const HAND_CENTRE = 0.53;
/** How much of a card in your hand stays on the felt; the rest runs off the
 *  bottom edge, which is the room that pays for faces this big. */
export const HAND_SHOW = 0.72;

export function handCardSize(box: Box, count: number): { width: number; height: number } {
  const span     = box.width * HAND_SPAN;
  const byWidth  = span / (1 + Math.max(0, count - 1) * handOverlap(box));
  const byHeight = box.height * 0.36 / CARD_RATIO;
  const width    = Math.max(54, Math.min(184, Math.min(byWidth, byHeight)));
  return { width, height: width * CARD_RATIO };
}

/** How much of your fan is actually on the felt — what a floating panel has to
 *  clear if it is not to sit on top of the cards you are deciding with. */
export function handVisibleHeight(box: Box, count: number): number {
  return handCardSize(box, count).height * HAND_SHOW;
}

/** How far a card climbs out of the fan when it is hovered or held. */
export function liftDistance(height: number): number {
  return height * 0.26;
}

/**
 * LE ressort du feutre — celui de tout objet qu'on pousse sur le tapis.
 *
 * Il vivait dans PlayingCard, où il ne décrivait pourtant pas une carte mais la
 * façon dont une chose glisse sur ce tapis-ci. Les jetons du poker se déplacent
 * exactement comme les cartes, et pour la même raison : une seconde copie du
 * même triplet, écrite ailleurs, aurait dérivé au premier réglage.
 */
export const SPRING = { type: 'spring' as const, stiffness: 260, damping: 28, mass: 0.9 };
