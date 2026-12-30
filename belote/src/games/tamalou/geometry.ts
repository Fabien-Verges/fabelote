// ── Où une table de tamalou pose les choses ──────────────────────────────────
// Ni pli ni éventail : chacun a QUATRE CARTES EN CARRÉ devant lui, face cachée,
// et le milieu porte le talon et la défausse.
//
// C'est la disposition qui fait le jeu : on doit voir d'un coup d'œil les quatre
// emplacements de chacun — pour viser un pouvoir — sans jamais voir ce qu'il y a
// dessus. Un carré se compte ; un éventail, non.

import {
  Box, CARD_RATIO, Placement, isShortBoard, narrow, seatRing, visualOfN,
} from '../../lib/table';

export type { Box, Placement };
export { CARD_RATIO, isNarrowBoard, isShortBoard, liftDistance, visualOfN } from '../../lib/table';

/** Les quatre emplacements, en carré. */
export const GRID_SIZE = 4;

/** La taille d'une carte de grille. Toutes les grilles ont la même. */
export function gridCardSize(box: Box, seatCount: number): { width: number; height: number } {
  const byCount  = box.width / (seatCount <= 3 ? 8 : seatCount <= 4 ? 10 : 13);
  const byHeight = (box.height * 0.115) / CARD_RATIO;
  const width = Math.max(24, Math.min(70, Math.min(byCount, byHeight)));
  return { width, height: width * CARD_RATIO };
}

/** La carte du milieu — talon, défausse, celle qu'on tient. */
export function heldCardSize(box: Box): { width: number; height: number } {
  const width = Math.max(40, Math.min(96, box.width * (narrow(box) ? 0.17 : 0.075)));
  return { width, height: width * CARD_RATIO };
}

/**
 * La hauteur dont la TABLE dispose : le feutre, moins ce que le panneau de jeu
 * masque en bas.
 *
 * Le panneau flotte maintenant au-dessus du feutre au lieu de lui prendre sa
 * hauteur — le tapis ne rétrécit plus quand il change de taille. Mais ce qu'il
 * couvre reste couvert : sans ce retrait, le carré du bas — le vôtre, celui dont
 * il faut compter les quatre cartes — passait dessous.
 */
function usable(box: Box): number {
  return box.height - (box.inset ?? 0);
}

/** Le centre de la table, entre les grilles. */
export function tableCentre(box: Box): { x: number; y: number } {
  return { x: box.width * 0.5, y: usable(box) * 0.5 };
}

/**
 * Le rayon de l'anneau sur lequel les carrés se posent.
 *
 * Il n'est PAS choisi à la main : il se déduit de ce qui doit tenir. Un carré
 * fait deux rangées de haut, les piles du milieu font une carte, et les deux ne
 * doivent pas se chevaucher — sinon le talon se retrouve au milieu des cartes de
 * quelqu'un, ce qui est exactement ce qui arrivait.
 *
 * L'ellipse est aplatie : un tapis est bien plus large que haut, et un anneau
 * circulaire y gaspillerait toute la largeur.
 */
function ringRadius(box: Box, seatCount: number): { rx: number; ry: number } {
  const grid = gridCardSize(box, seatCount);
  const pile = heldCardSize(box);

  const gridHalf = grid.height * 1.06;          // deux rangées, depuis le centre
  const needed   = gridHalf + pile.height / 2 + 18;
  const ry = Math.min(Math.max(needed, usable(box) * 0.28), usable(box) * 0.40);

  // En largeur, il faut de la place pour un carré entier plus les piles.
  const rx = Math.min(
    Math.max(grid.width * 1.3 + pile.width, box.width * 0.24),
    box.width * 0.40,
  );
  return { rx, ry };
}

/** Le centre du carré d'un joueur : sur l'anneau, à son angle. */
export function gridAnchor(box: Box, visual: number, count: number): { x: number; y: number } {
  const c = tableCentre(box);
  const { rx, ry } = ringRadius(box, count);
  // Le siège 0 est en bas, chez soi ; les autres tournent dans le sens horaire.
  const theta = Math.PI / 2 + (2 * Math.PI * visual) / count;
  return { x: c.x + rx * Math.cos(theta), y: c.y + ry * Math.sin(theta) };
}

/**
 * Le badge d'un joueur : POUSSÉ VERS L'EXTÉRIEUR, au-delà de son carré.
 *
 * Centré sur le carré, l'avatar se posait au milieu des quatre cartes et l'on ne
 * comptait plus rien. Il sort donc, dans la direction opposée au centre, et il
 * est retenu à l'intérieur du tapis pour ne pas se faire couper par l'arrondi.
 */
/**
 * Le badge d'un joueur : à CÔTÉ de son carré s'il y a la place, AU-DESSUS
 * sinon.
 *
 * Ce n'est pas un choix esthétique. Au tamalou, chacun compte les quatre
 * emplacements de chacun — c'est comme ça qu'on vise un pouvoir, et c'est tout
 * le jeu. Un avatar posé dessus rend la table illisible.
 *
 * La règle est donc « où y a-t-il la place », pas « quel côté de l'écran » : sur
 * un tapis d'ordinateur les quatre badges tiennent à côté ; sur un téléphone en
 * portrait, ceux du haut et du bas tiennent encore à côté (leur carré est
 * centré, il reste 150 px de chaque côté) mais ceux de gauche et de droite non,
 * et ils passent au-dessus.
 */
export function seatPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const a = gridAnchor(box, visual, count);
  const grid = gridCardSize(box, count);
  const badge = badgeSize(box);

  const m = 10;
  const halfSpan = grid.width * 1.06;             // du centre du carré à son bord
  const gridTop  = a.y - grid.height * 1.06;
  const minX = badge.width / 2 + m;
  const maxX = box.width - badge.width / 2 - m;

  // À côté, et seulement du côté OPPOSÉ au centre de la table.
  //
  // Pas de repli vers l'intérieur : sur un téléphone, les badges de gauche et de
  // droite n'y tiennent pas, et les replier vers le milieu les posait sur le
  // talon et la défausse — ce qui est aussi mauvais que sur un carré. Quand
  // dehors ne rentre pas, c'est au-dessus, jamais dedans.
  const outward = a.x >= box.width / 2 ? 1 : -1;
  const x = a.x + outward * (halfSpan + badge.width / 2 + 14);

  if (x >= minX && x <= maxX) {
    return {
      x,
      y: Math.min(Math.max(a.y - grid.height * 0.95, m), box.height - badge.height - m),
    };
  }

  // Au-dessus : le bas du badge doit passer au-dessus du haut du carré.
  return {
    x: Math.min(Math.max(a.x, minX), maxX),
    y: Math.min(Math.max(gridTop - badge.height - 8, m), box.height - badge.height - m),
  };
}

/**
 * La taille du badge de TableSeat, telle que son CSS la calcule :
 * `--avatar-size: clamp(52px, 9vmin, 104px)`, une largeur de 1,8 avatar et une
 * hauteur d'environ 1,95 une fois le nom compté — mesuré à 94 × 101 px pour un
 * avatar de 52.
 *
 * Recopiée ici plutôt que mesurée : la géométrie est pure et ne touche pas au
 * DOM. Un écart entre les deux se verrait tout de suite — boardcheck refuse
 * qu'un badge couvre plus d'un dixième d'emplacement.
 */
function badgeSize(box: Box): { width: number; height: number } {
  const avatar = Math.min(104, Math.max(52, 0.09 * Math.min(box.width, box.height)));
  return { width: avatar * 1.8, height: avatar * 1.95 };
}

/**
 * Un emplacement du carré : deux colonnes, deux rangées, centrées sur l'ancre.
 * Les indices 0 et 1 sont la rangée du HAUT — ce sont les deux cartes qu'on
 * découvre au début.
 */
/**
 * Combien de colonnes pour un carré qui n'en est plus un.
 *
 * Le tir change le nombre de cartes qu'on a devant soi : trois quand il réussit,
 * cinq quand il rate. TOUJOURS DEUX RANGÉES, quel qu'en soit le nombre — le
 * rayon de l'anneau où les joueurs sont posés est calculé pour deux rangées, et
 * une troisième irait se poser sur les piles du milieu.
 */
export function gridCols(slots: number): number {
  return Math.max(2, Math.ceil(slots / 2));
}

/**
 * La taille d'une carte dans une grille de `slots` cases.
 *
 * Une grille garde LA MÊME EMPRISE quel que soit son contenu : à cinq cartes,
 * les cartes rétrécissent plutôt que la grille ne s'élargisse. Sans cela, le
 * carré d'un joueur malchanceux irait mordre celui de son voisin — et à six
 * autour de la table, il n'y a pas un pixel à prendre à personne.
 */
export function slotCardSize(
  box: Box, seatCount: number, slots: number,
): { width: number; height: number } {
  const base = gridCardSize(box, seatCount);
  const shrink = 2 / gridCols(slots);
  return { width: base.width * shrink, height: base.height * shrink };
}

export function gridPlacement(
  box: Box,
  visual: number,
  count: number,
  index: number,
  seatCount: number,
  slots: number = GRID_SIZE,
): Placement {
  const size = slotCardSize(box, seatCount, slots);
  const a = gridAnchor(box, visual, count);

  const cols = gridCols(slots);
  const col = index % cols;
  const row = Math.floor(index / cols);
  // La dernière rangée peut être incomplète : on la centre sous l'autre plutôt
  // que de la laisser pendre à gauche.
  const inRow = Math.min(cols, slots - row * cols);
  const offset = (cols - inRow) / 2;

  return {
    x: a.x + (col + offset - (cols - 1) / 2) * size.width * 1.12,
    y: a.y + (row - 0.5) * size.height * 1.06,
    rotate: 0,
    scale: 1,
    z: 20 + index,
  };
}

/** Le talon, à gauche du centre. */
export function stockPoint(box: Box): { x: number; y: number } {
  const c = tableCentre(box);
  return { x: c.x - heldCardSize(box).width * 0.68, y: c.y };
}

/** La défausse, à droite du centre. Son dessus est la seule carte publique. */
export function discardPoint(box: Box): { x: number; y: number } {
  const c = tableCentre(box);
  return { x: c.x + heldCardSize(box).width * 0.68, y: c.y };
}

// La carte qu'on tient n'est PAS sur le tapis : elle est dans la barre d'action,
// à côté des boutons. C'est la décision du tour, et le tapis n'a pas la hauteur
// pour une troisième rangée entre les carrés du haut et du bas.

/**
 * Ce qu'il y a sous le doigt, quand on repose une carte.
 *
 * Par DISTANCE AU CENTRE et non par rectangle : c'est le même calcul que le
 * sélecteur de sièges du salon (components/SeatPicker.tsx), et pour la même
 * raison — à six joueurs sur un téléphone, un emplacement fait quarante pixels
 * de côté, ce qu'aucun pouce ne vise. Le seuil généreux rattrape ce que la
 * taille de la carte ne donne pas, et la cible la plus proche gagne.
 */
export interface DropZone<T> {
  what: T;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function zoneAt<T>(
  zones: readonly DropZone<T>[],
  point: { x: number; y: number },
): T | null {
  let best: T | null = null;
  let bestDist = Infinity;
  for (const zone of zones) {
    const dist = Math.hypot(point.x - zone.x, point.y - zone.y);
    if (dist < bestDist && dist < Math.max(zone.width, zone.height) * 0.95) {
      best = zone.what;
      bestDist = dist;
    }
  }
  return best;
}
