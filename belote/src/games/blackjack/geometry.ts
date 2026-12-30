// ── Où une table de blackjack pose les choses ────────────────────────────────
// Ce n'est pas un ovale : tout le monde fait face au croupier. Il est en haut au
// milieu, vous en bas, et les autres sur la rangée qui vous sépare — relevée aux
// extrémités sur un écran large, comme le bord d'une vraie table.
//
// Trois choix tiennent le reste.
//
// 1. UN JOUEUR EST UNE CELLULE : son visage, sa bourse, ses cartes, son total,
//    de haut en bas. Rien de ce qui est à lui n'en sort, même quatre mains
//    séparées — ce sont les cartes qui rétrécissent (`layoutHands`). Deux
//    joueurs ne peuvent donc pas se marcher dessus, à deux comme à huit.
//
// 2. TOUT SE DÉDUIT DE LA HAUTEUR QUI RESTE entre le croupier et vous. À huit sur
//    un téléphone la rangée se plie en deux, et les visages rétrécissent.
//
// 3. LA PLACE DU PANNEAU EST RÉSERVÉE UNE FOIS POUR TOUTES, au lieu d'être
//    mesurée : il change de contenu cinq fois par main, et une table dont les
//    sièges bougent à chaque question donne le mal de mer.

import { Box, CARD_RATIO, narrow } from '../../lib/table';

const MARGIN = 8;
/** La hauteur d'une pastille, telle que son CSS la donne. */
export const PILL = 20;
/** Celle des voisins quand la hauteur manque (`.bj-tag.low`). */
const PILL_LOW = 16;
const GAP = 4;
/** Ce que le croupier garde au milieu quand on s'assied de part et d'autre. */
const DEALER_W = 150;
/** De combien une carte laisse voir celle d'en dessous : son index, pas plus. */
const REVEAL = 0.34;

export interface Point { x: number; y: number }

export interface Slot {
  /** Le CENTRE du badge. */
  seat:   Point;
  avatar: number;
  /** Le centre de la pastille de bourse, sous le nom. */
  bank:   Point;
  /** Le haut des cartes, leur axe, et la largeur qu'elles ne dépassent jamais. */
  cards:  Point;
  area:   number;
  cardMax: number;
  /** La hauteur de ses pastilles. */
  pill:   number;
}

export interface TableLayout {
  slots:  Slot[];
  dealer: { cards: Point; area: number; cardMax: number };
  /** Ce que votre rangée occupe en bas, panneau exclu. */
  ownHeight: number;
  /** D'où sortent les cartes. */
  shoe:   Point;
}

/** Le centre de la pastille posée sous des cartes. */
export function underCards(top: number, height: number, pill: number): number {
  return top + height + GAP + pill / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Le badge complet, recopié de `.ts` dans table.css — comme au poker. */
export function badgeHeight(avatar: number): number { return avatar * 1.908 + 1.6; }

/** Ce que le panneau prend de large quand il se range dans un coin. */
export const CORNER_W = 300;

/**
 * Un téléphone couché : le panneau va dans le coin droit. Le seuil est plus haut
 * que celui de lib/prompt.ts, parce qu'ici le milieu du tapis est habité — une
 * bande au centre y couvrirait les cartes de deux joueurs.
 */
export function cornered(box: Box): boolean {
  return box.height > 0 && box.height < 480 && box.width >= 640;
}

/** Un téléphone tenu droit dont le navigateur garde ses barres. */
function squat(box: Box): boolean { return narrow(box) && box.height < 720; }

function panelReserve(box: Box): number {
  return narrow(box) ? 166 : 128;
}

export function tableLayout(box: Box, count: number): TableLayout {
  const { width: W, height: H } = box;
  const tight = narrow(box);
  const short = squat(box);
  const aside = cornered(box);
  const others = count - 1;

  // ── Vous ───────────────────────────────────────────────────────────────────
  const ownCard = clamp(Math.min(W * (tight ? 0.2 : 0.075), (H * 0.17) / CARD_RATIO), 32, 112);
  const ownAvatar = clamp(Math.min(W, H) * (short ? 0.108 : tight ? 0.135 : 0.09), 34, 82);
  const badgeW = ownAvatar * 1.8;
  const ownCardsTop = H - MARGIN - PILL - GAP - ownCard * CARD_RATIO;
  const ownArea = Math.min(tight ? Infinity : 620,
    W - badgeW - MARGIN * 3 - (aside ? CORNER_W + MARGIN : 0));
  // Sur un écran large vos cartes sont dans l'axe du croupier, badge à côté ; un
  // téléphone n'a pas cette place, et elles prennent ce que le badge laisse.
  const ownX = aside ? badgeW + MARGIN * 2 + ownArea / 2 : tight || W / 2 - ownArea / 2 < badgeW + MARGIN * 2
    ? W - MARGIN - ownArea / 2
    : W / 2;
  const own: Slot = {
    avatar: ownAvatar,
    seat:  { x: ownX - ownArea / 2 - MARGIN - badgeW / 2,
             y: H - MARGIN - PILL - GAP - badgeHeight(ownAvatar) / 2 },
    bank:  { x: ownX - ownArea / 2 - MARGIN - badgeW / 2, y: H - MARGIN - PILL / 2 },
    cards: { x: ownX, y: ownCardsTop },
    area:  ownArea,
    cardMax: ownCard,
    pill: PILL,
  };
  const ownTop = Math.min(ownCardsTop, own.seat.y - badgeHeight(ownAvatar) / 2);

  // ── Le croupier ────────────────────────────────────────────────────────────
  const dealerCard = clamp(Math.min(W * 0.15, (H * 0.135) / CARD_RATIO), 28, 88);
  // Sous les boutons et le score sur un téléphone, où ils prennent la largeur.
  // Faute de hauteur il remonte ENTRE eux, et ses cartes se serrent pour tenir.
  const dealerTop = short ? 10 : tight ? 48 : 14;
  const floor = aside ? H - 178 : ownTop - panelReserve(box);
  // Seul face à lui, on le descend : un croupier collé au bord et la moitié du
  // tapis vide n'est pas un tête-à-tête.
  const drop = others === 0
    ? Math.max(0, (floor - dealerTop - dealerCard * CARD_RATIO - PILL) * 0.45) : 0;
  const dealer = {
    cards: { x: W / 2, y: dealerTop + drop },
    area:  aside ? DEALER_W - 10 : short ? W * 0.27 : Math.min(W * (tight ? 0.7 : 0.34), 460),
    cardMax: dealerCard,
  };

  // ── Les autres ─────────────────────────────────────────────────────────────
  const slots: Slot[] = [own];
  if (others > 0) {
    const low   = short || aside;
    const pill  = low ? PILL_LOW : PILL;
    const top   = aside ? 52 : dealerTop + dealerCard * CARD_RATIO + GAP + PILL + 8;
    const rows  = tight && others > 3 ? 2 : 1;
    const perRow = Math.ceil(others / rows);
    const cellH = Math.max(94, (floor - top) / rows);
    // Couché, la rangée se met à la hauteur du croupier, de part et d'autre.
    const left  = Math.ceil(others / 2);
    const cellW = aside
      ? Math.min(((W - DEALER_W) / 2 - MARGIN) / left, 200)
      : Math.min((W - MARGIN * 2) / perRow, 240);
    // Visage 1,908 · bourse · cartes 0,8 × 1,447 · total : le tout tient dans la
    // cellule, et c'est cette somme qui fixe la taille du visage.
    const a = clamp(Math.min((cellH - pill * 2 - GAP * 2 - 5) / 3.07, cellW / 1.9), 18, 68);
    const stack = badgeHeight(a) + pill * 2 + GAP * 2 + a * 0.8 * CARD_RATIO;

    for (let i = 0; i < others; i++) {
      const row = Math.floor(i / perRow);
      const inRow = row === rows - 1 ? others - perRow * (rows - 1) : perRow;
      const x = !aside ? W / 2 + ((i % perRow) - (inRow - 1) / 2) * cellW
        : i < left ? (W - DEALER_W) / 2 - (left - i - 0.5) * cellW
        : (W + DEALER_W) / 2 + (i - left + 0.5) * cellW;
      const edge = (x - W / 2) / (W * 0.42);
      const raise = tight || aside ? 0 : Math.min(120, Math.max(0, top - 60)) * edge * edge;
      const y = Math.max(tight ? top : 50, top + row * cellH + Math.max(0, (cellH - stack) / 2) - raise);
      const under = y + badgeHeight(a);
      slots.push({
        avatar: a,
        seat:  { x, y: y + badgeHeight(a) / 2 },
        bank:  { x, y: under + pill / 2 },
        cards: { x, y: under + pill + GAP },
        area:  cellW - 6,
        cardMax: a * 0.8,
        pill,
      });
    }
  }

  return { slots, dealer, ownHeight: H - ownTop, shoe: { x: W * 0.88, y: 64 } };
}

export interface HandBox {
  /** L'axe de la main, et la largeur dont sa pastille dispose. */
  x:     number;
  room:  number;
  /** Le centre de chaque carte. */
  cards: Point[];
}

/**
 * Range des mains côte à côte dans une largeur donnée. Une seule taille de carte
 * pour toutes : des mains d'un même joueur à deux échelles se liraient comme
 * celles de deux joueurs.
 */
export function layoutHands(
  at: Point, area: number, cardMax: number, counts: readonly number[],
): { width: number; height: number; hands: HandBox[] } {
  if (counts.length === 0) return { width: cardMax, height: cardMax * CARD_RATIO, hands: [] };
  const gap = counts.length > 1 ? Math.min(14, area * 0.04) : 0;
  const units = counts.map((n) => 1 + Math.max(0, n - 1) * REVEAL);
  const span = units.reduce((a, b) => a + b, 0);
  const width = Math.min(cardMax, (area - gap * (counts.length - 1)) / span);
  const height = width * CARD_RATIO;
  // La pastille d'une main courte a besoin de plus de place que ses cartes : on
  // écarte les mains tant que la largeur le permet.
  const total = span * width + gap * (counts.length - 1);
  const spare = counts.length > 1 ? Math.min((area - total) / counts.length, 46) : 0;

  let left = at.x - (total + spare * (counts.length - 1)) / 2;
  const hands = units.map((u, h) => {
    const w = u * width;
    const box: HandBox = {
      x: left + w / 2,
      room: counts.length === 1 ? area : w + gap + spare,
      cards: Array.from({ length: counts[h] }, (_, i) => ({
        x: left + width / 2 + i * width * REVEAL, y: at.y + height / 2,
      })),
    };
    left += w + gap + spare;
    return box;
  });
  return { width, height, hands };
}
