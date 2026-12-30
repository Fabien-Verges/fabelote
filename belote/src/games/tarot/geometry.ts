// ── Où une table de tarot pose les choses ────────────────────────────────────
// Trois différences avec les autres tapis du salon, et elles viennent toutes du
// paquet lui-même.
//
// LA CARTE EST PLUS HAUTE. 61 × 112 mm, soit un rapport de 1,81 là où une carte
// à jouer ordinaire fait 1,45. À largeur égale, une carte de tarot prend un
// quart de hauteur en plus, et une main de vingt-quatre en prend beaucoup.
//
// LA MAIN EST ÉNORME. Vingt-quatre cartes à trois joueurs, dix-huit à quatre,
// quinze à cinq — contre huit à la belote. Un éventail à la belote peut se
// permettre de montrer la moitié de chaque carte ; ici, il faut se contenter du
// COIN, celui qui porte la hauteur et la couleur, et compter dessus. En dessous
// d'une trentaine de pixels visibles par carte, on ne vise plus rien : la main
// passe alors sur DEUX RANGÉES plutôt que de continuer à se comprimer.
//
// IL Y A UN CHIEN. Trois ou six cartes posées au milieu, que tout le monde
// regarde pendant quelques secondes avant qu'elles disparaissent dans la main du
// preneur. Elles ont leur place à elles, au-dessus du pli.

import { Box, Placement, narrow, seatRing } from '../../lib/table';

export type { Box, Placement };
export { isNarrowBoard, isShortBoard, liftDistance, visualOfN } from '../../lib/table';

/** Le rapport hauteur/largeur d'une carte de tarot. Vaut 339/176 dans le sprite. */
export const TAROT_RATIO = 339 / 176;

/** Ce qui doit rester visible d'une carte de la main pour qu'on puisse la viser. */
const MIN_PEEK = 26;

const MARGIN = 8;

/** La taille du badge de TableSeat, telle que son CSS la calcule. Voir le poker. */
export function avatarSize(box: Box, count = 4): number {
  // Plus petit que sur les autres tapis, et c'est le prix de la main : sur un
  // écran d'ordinateur, la main, le pli et les badges tiennent à sept cents
  // pixels près dans les huit cents disponibles. Chaque pixel rendu au visage
  // est un pixel pris à une carte.
  const base = Math.min(80, Math.max(46, 0.088 * Math.min(box.width, box.height)));
  return count >= 5 ? base * 0.88 : base;
}

export function badgeSize(box: Box, count = 4): { width: number; height: number } {
  const a = avatarSize(box, count);
  return { width: a * 1.8, height: a * 1.908 + 1.6 };
}

/**
 * La hauteur dont la TABLE dispose : jusqu'au haut de la main, et jusqu'au haut
 * du panneau quand celui-ci descend plus bas.
 *
 * Le panneau flotte au-dessus du feutre au lieu de lui prendre sa hauteur — le
 * tapis ne rétrécit plus quand il change de taille. Mais ce qu'il couvre reste
 * couvert.
 */
function usable(box: Box): number {
  return Math.min(handTop(box), box.height - (box.inset ?? 0));
}

/**
 * Le milieu du PLI. Entre le bas de l'ovale et le haut de la main, et non au
 * milieu du tapis.
 *
 * DÉDUIT DE LA MAIN, et non choisi. C'est l'inversion qui distingue ce tapis des
 * cinq autres : ailleurs on place la table puis on case la main dans ce qui
 * reste ; ici la main mange le tiers bas du tapis quoi qu'il arrive, et tout le
 * reste se répartit dans ce qu'elle laisse. Une fraction fixe donnait un tapis
 * dont les badges passaient sous les cartes.
 */
export function tableCentre(box: Box): { x: number; y: number } {
  const badge = badgeSize(box, 4);
  // Dix pixels au-dessus du milieu exact de la bande libre : une carte posée
  // penche, et ce qu'elle gagne en hauteur par la rotation, elle le prend au bas
  // de la bande — c'est-à-dire à la main.
  return {
    x: box.width * 0.5,
    y: (ringBand(box).bottom + badge.height / 2 + usable(box)) / 2 - 10,
  };
}

/**
 * Le haut de la main : rien de ce qui appartient à la table ne descend plus bas.
 *
 * Mesuré sur la main la PLUS GRANDE que ce jeu distribue — vingt-quatre cartes,
 * à trois joueurs — et non sur la main du moment. Sans cela, la table remonterait
 * à chaque carte jouée et les badges glisseraient tout au long de la donne. Une
 * main plus petite tient toujours plus bas, donc la réservation reste juste.
 */
export function handTop(box: Box): number {
  const l = handLayout(box, HAND_MAX);
  return box.height - l.height - MARGIN - (l.rows - 1) * l.height * 0.62;
}

/** La plus grosse main du jeu. Vingt-quatre cartes, à trois joueurs. */
const HAND_MAX = 24;

/** Une carte du pli. Trois à cinq doivent tenir autour du centre. */
export function trickCardSize(box: Box): { width: number; height: number } {
  const byWidth  = box.width * (narrow(box) ? 0.19 : 0.085);
  const byHeight = (box.height * 0.18) / TAROT_RATIO;
  const width = Math.max(34, Math.min(92, Math.min(byWidth, byHeight)));
  return { width, height: width * TAROT_RATIO };
}

/** Une carte du chien, un peu plus petite : on la lit, on ne la joue pas. */
export function chienCardSize(box: Box): { width: number; height: number } {
  const t = trickCardSize(box);
  return { width: t.width * 0.82, height: t.height * 0.82 };
}

/**
 * La main : une ou deux rangées, selon ce qu'il reste de place par carte.
 *
 * `rows` est décidé avant la taille, parce que c'est lui qui la commande : on
 * cherche la plus grande carte dont le coin reste visible, et l'on ajoute une
 * rangée quand il n'y en a plus.
 */
export function handLayout(box: Box, count: number): {
  rows: number; perRow: number; width: number; height: number; gap: number;
} {
  const span = box.width * 0.92;
  // Hauteur disponible pour la main : le tiers bas du tapis, deux rangées
  // comprises, sans jamais manger le pli.
  const maxHeight = box.height * 0.28;

  for (const rows of [1, 2, 3]) {
    const perRow = Math.ceil(count / rows);
    // Les rangées se chevauchent d'un tiers : on ne lit que le haut de celle du
    // dessous, et c'est assez pour la compter.
    const height = maxHeight / (1 + (rows - 1) * 0.62);
    const byHeight = height / TAROT_RATIO;
    const byWidth  = span * (narrow(box) ? 0.32 : 0.13);
    const width = Math.max(30, Math.min(112, Math.min(byWidth, byHeight)));
    const gap = perRow > 1 ? Math.min(width * 0.72, (span - width) / (perRow - 1)) : 0;
    if (gap >= MIN_PEEK || rows === 3) {
      return { rows, perRow, width, height: width * TAROT_RATIO, gap };
    }
  }
  // Inatteignable : la boucle rend toujours au troisième tour.
  const width = 30;
  return { rows: 3, perRow: Math.ceil(count / 3), width, height: width * TAROT_RATIO, gap: MIN_PEEK };
}

/** La place d'une carte de votre main. */
export function handPlacement(box: Box, index: number, count: number): Placement {
  const l = handLayout(box, count);
  const row = Math.floor(index / l.perRow);
  const inRow = index % l.perRow;
  const rowCount = Math.min(l.perRow, count - row * l.perRow);

  const rowWidth = (rowCount - 1) * l.gap + l.width;
  const left = box.width / 2 - rowWidth / 2 + l.width / 2;

  // La rangée du bas est la dernière : c'est celle qu'on touche, elle passe
  // devant. Contrairement aux autres tapis, les cartes ne débordent PAS du bas :
  // une carte de tarot se lit par son coin haut, mais une main de vingt-quatre
  // est déjà si serrée qu'en rogner le pied la rendrait illisible.
  const baseline = box.height - l.height / 2 - MARGIN;
  const step = l.height * 0.62;
  const y = baseline - (l.rows - 1 - row) * step;

  return {
    x: left + inRow * l.gap,
    y,
    rotate: 0,
    scale: 1,
    z: 100 + row * 40 + inRow,
  };
}

/** Le siège d'un adversaire, sur un arc au-dessus du pli. */
/**
 * La bande où vivent les badges des ADVERSAIRES : du haut du tapis jusqu'aux
 * deux cinquièmes de l'espace libre. Le reste — de là jusqu'à la main — revient
 * au pli, qui a besoin de place : cinq cartes hautes autour d'un centre.
 */
function ringBand(box: Box): { top: number; bottom: number } {
  const badge = badgeSize(box, 4);
  const top = badge.height / 2 + 2;
  return { top, bottom: Math.max(top, usable(box) * 0.38) };
}

/**
 * Le siège d'un joueur.
 *
 * VOUS n'êtes pas sur l'ovale : votre badge se range en bas à gauche, au ras de
 * votre main. Sur l'ovale, il se serait retrouvé pile là où atterrit la carte
 * que vous venez de jouer — le seul endroit du tapis qui doit rester lisible.
 */
export function seatPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const badge = badgeSize(box, count);
  if (visual === 0) {
    return {
      x: badge.width / 2 + MARGIN * 2,
      // Quatorze pixels, et non quatre : le nom passe sur un arc qui déborde un
      // peu sous le badge, et il finissait sous le bord du panneau.
      y: Math.max(badge.height / 2 + 2, usable(box) - badge.height / 2 - 14),
    };
  }

  const { top, bottom } = ringBand(box);
  const cy = (top + bottom) / 2;
  const ry = (bottom - top) / 2;

  const ring = seatRing(count)[visual];
  const theta = Math.atan2(ring.anchor.y - 0.5, ring.anchor.x - 0.5);
  const rx = box.width * (narrow(box) ? 0.33 : 0.34);
  const m = badge.width / 2 + 18;
  return {
    x: clamp(box.width * 0.5 + rx * Math.cos(theta), m, box.width - m),
    y: cy + ry * Math.sin(theta),
  };
}

/** Ce qu'on passe à TableSeat : le haut du badge, ancré par le haut. */
export function seatAnchor(box: Box, visual: number, count: number): { x: number; y: number } {
  const p = seatPoint(box, visual, count);
  return { x: p.x, y: p.y - badgeSize(box, count).height / 2 };
}

/**
 * Le nombre de cartes restantes, en pastille dans la bande libre que laisse un
 * badge d'1,8 avatar de large autour d'un visage qui en fait 1.
 *
 * À gauche du visage, sauf pour le vôtre : il est rangé au bord gauche du tapis,
 * et « preneur » y débordait de l'écran.
 */
export function countPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const p = seatPoint(box, visual, count);
  const side = visual === 0 ? 1 : -1;
  return { x: p.x + side * avatarSize(box, count) * 0.7, y: p.y };
}

/** Le dos qu'un adversaire tient. Il ne dit que « il est encore là ». */
export function backCardSize(box: Box): { width: number; height: number } {
  const t = trickCardSize(box);
  return { width: t.width * 0.58, height: t.height * 0.58 };
}

/**
 * Le dos d'un adversaire, SOUS son badge — toujours, quel que soit son siège.
 *
 * Les 34 pixels laissent la place à la bulle de TableSeat, qui se pose au même
 * endroit quand un joueur annonce.
 */
export function backPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const p = seatPoint(box, visual, count);
  const badge = badgeSize(box, count);
  const back = backCardSize(box);
  return { x: p.x, y: p.y + badge.height / 2 + 34 + back.height / 2 };
}

/**
 * La carte qu'un joueur vient de poser : entre lui et le milieu, du côté de la
 * table. Chacun garde sa place autour du pli, ce qui permet de lire d'un coup
 * d'œil qui a entamé et qui a coupé.
 */
export function trickPlacement(box: Box, visual: number, count: number): Placement {
  const c = tableCentre(box);
  const size = trickCardSize(box);
  const ring = seatRing(count)[visual];
  const theta = Math.atan2(ring.anchor.y - 0.5, ring.anchor.x - 0.5);
  const rx = size.width * 0.92;
  const ry = size.height * 0.26;
  return {
    x: c.x + rx * Math.cos(theta),
    y: c.y + ry * Math.sin(theta),
    // Un léger désordre, comme des cartes jetées sur un tapis. L'angle vient de
    // la place du joueur, donc il ne bouge pas d'un rendu à l'autre.
    rotate: Math.round(Math.sin(theta * 2.7) * 5),
    scale: 1,
    z: 60 + visual,
  };
}

/** Le chien, aligné au-dessus du pli. */
export function chienPlacement(box: Box, index: number, total: number): Placement {
  const c = tableCentre(box);
  const size = chienCardSize(box);
  const trick = trickCardSize(box);
  const gap = Math.min(size.width * 1.08, (box.width * 0.92) / total);
  return {
    x: c.x + (index - (total - 1) / 2) * gap,
    y: c.y - trick.height * 0.72 - size.height * 0.5,
    rotate: 0,
    scale: 1,
    z: 200 + index,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}
