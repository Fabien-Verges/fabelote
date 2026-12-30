// ── Où une table de président pose les choses ────────────────────────────────
// Premier jeu du salon à nombre de sièges variable : de trois à huit. Les
// ancrages réglés à la main de lib/table4.ts ne couvrent que quatre places, donc
// celui-ci répartit les sièges sur une ellipse — ce que fait `seatRing`.
//
// Il n'y a pas de pli : ce qui est posé s'empile au milieu, et la combinaison en
// cours est la seule qui compte. Les précédentes s'effacent derrière elle, parce
// qu'un joueur regarde ce qu'il doit battre, pas l'historique du tour.

import {
  Box, CARD_RATIO, Placement, cardSize, fan, isShortBoard, narrow, seatRing, turn, visualOfN,
} from '../../lib/table';

export type { Box, Placement };
export {
  CARD_RATIO, cardSize, isNarrowBoard, isShortBoard, liftDistance,
} from '../../lib/table';
export { visualOfN };

/** Face cachée : ces cartes ne disent que « combien », jamais « quoi ». */
export const OPPONENT_SCALE = 0.56;

/**
 * La taille d'une carte en main.
 *
 * Celle de lib/table.ts est calibrée pour une main de belote — huit cartes — et
 * plafonne sur la HAUTEUR du tapis. Au président on en tient treize à dix-huit :
 * ce plafond ne mord jamais, et la main sortait à la même taille qu'à huit,
 * écrasant la table et laissant le milieu vide.
 *
 * Ici la hauteur allouée décroît avec le nombre de cartes. Une main de dix-huit
 * reste lisible parce qu'un éventail se lit par les INDEX, dans le coin, et que
 * l'index ne rétrécit pas aussi vite que la carte.
 */
export function handCardSize(box: Box, count: number): { width: number; height: number } {
  const span    = box.width * 0.90;
  const overlap = narrow(box) ? 0.30 : 0.38;
  const byWidth = span / (1 + Math.max(0, count - 1) * overlap);
  // 0.30 à huit cartes, 0.22 à dix-huit : la main cède la place au tapis.
  const share    = Math.max(0.20, 0.34 - count * 0.007);
  const byHeight = (box.height * share) / CARD_RATIO;
  const width    = Math.max(38, Math.min(150, Math.min(byWidth, byHeight)));
  return { width, height: width * CARD_RATIO };
}

/**
 * La place d'un badge, sur l'anneau. Le siège 0 visuel est toujours le joueur
 * lui-même, en bas ; les autres se répartissent dans le sens des aiguilles.
 *
 * Les ancrages sont ramenés vers l'intérieur en haut et sur les côtés : un badge
 * collé au bord se fait couper par l'arrondi du tapis.
 */
export function seatPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const ring = seatRing(count);
  const a = ring[visual].anchor;
  const inset = isShortBoard(box) ? 0.03 : 0.06;
  const x = a.x < 0.5 ? Math.max(a.x, inset) : Math.min(a.x, 1 - inset);
  const y = a.y < 0.5 ? Math.max(a.y, inset) : Math.min(a.y, 1 - inset * 1.6);
  return { x: x * box.width, y: y * box.height };
}

/** L'angle sous lequel un joueur voit ses propres cartes, vu de notre chaise. */
export function seatAngle(visual: number, count: number): number {
  return seatRing(count)[visual].angle;
}

/** La bande centrale, entre les badges du haut et le haut de votre éventail. */
function band(box: Box): { top: number; bottom: number } {
  const top = Math.min(Math.max(box.height * 0.20, 86), 150);
  const floor = box.height - handReserve(box) - (box.inset ?? 0);
  return { top, bottom: Math.max(top + 70, floor) };
}

/** Ce que votre propre éventail occupe en bas du tapis. */
function handReserve(box: Box): number {
  return Math.min(Math.max(box.height * 0.22, 90), 190);
}

export function tableCentre(box: Box): { x: number; y: number } {
  const b = band(box);
  return { x: box.width * 0.5, y: (b.top + b.bottom) / 2 };
}

export function pileCardSize(box: Box): { width: number; height: number } {
  const b = band(box);
  const byBand  = (b.bottom - b.top) * 0.72 / CARD_RATIO;
  const byWidth = box.width * (narrow(box) ? 0.19 : 0.13);
  const width   = Math.max(40, Math.min(120, byWidth, byBand));
  return { width, height: width * CARD_RATIO };
}

/**
 * Une carte de la combinaison posée. Elles s'étalent côte à côte, légèrement
 * inclinées : un carré doit se lire d'un coup d'œil comme quatre cartes, pas
 * comme une pile.
 */
export function pilePlacement(
  box: Box,
  index: number,
  total: number,
  /** Recul des combinaisons déjà battues : 0 = celle du dessus. */
  depth: number,
): Placement {
  const size   = pileCardSize(box);
  const centre = tableCentre(box);
  const gap    = size.width * 0.58;
  const offset = (index - (total - 1) / 2) * gap;
  const fade   = Math.min(depth, 3);

  return {
    x: centre.x + offset,
    y: centre.y - fade * size.height * 0.10,
    rotate: (index - (total - 1) / 2) * 3.5,
    scale: 1 - fade * 0.06,
    z: 60 - depth * 5 + index,
  };
}

/**
 * Votre propre éventail. Copié de lib/table.ts pour une seule raison : il doit
 * appeler le handCardSize de CE fichier, celui qui rétrécit quand la main
 * s'allonge. Le reste — la parabole, l'ancrage en bas, le décalage à droite pour
 * laisser le coin à votre badge — est inchangé.
 */
export function handPlacement(box: Box, index: number, count: number): Placement {
  const size    = handCardSize(box, count);
  const maxSpan = box.width * 0.90 - size.width;
  const gap     = Math.min(size.width * (narrow(box) ? 0.30 : 0.38),
                           count > 1 ? maxSpan / (count - 1) : 0);
  const spread  = narrow(box) ? 2.4 : 3.0;
  const f       = fan(index, count, { gap, spread, arc: size.width * 0.14 });

  const baseline = box.height - size.height * 0.22;
  const half   = (size.width + Math.max(0, count - 1) * gap) / 2;
  const margin = box.width * 0.02;
  const centre = Math.min(
    Math.max(box.width * 0.53, half + margin),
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

/** Ce que l'éventail laisse voir de lui-même, pour que la barre ne le couvre pas. */
export function handVisibleHeight(box: Box, count: number): number {
  return handCardSize(box, count).height * 0.78;
}

/**
 * La main d'un adversaire : un petit éventail face cachée sur son bord. À huit
 * joueurs il n'y a plus de « bord » à proprement parler, donc les cartes se
 * serrent derrière le badge plutôt que de courir le long d'une arête qui
 * n'existe pas.
 */
export function opponentPlacement(
  box: Box,
  visual: number,
  count: number,
  index: number,
  total: number,
): Placement {
  const size  = cardSize(box);
  const w     = size.width * OPPONENT_SCALE;
  const h     = size.height * OPPONENT_SCALE;
  const seat  = seatPoint(box, visual, count);
  const angle = seatAngle(visual, count);

  // Serrées : à huit, dix-huit cartes par joueur ne peuvent pas s'étaler.
  const spread = Math.min(w * 0.22, (box.width * 0.16) / Math.max(1, total - 1));
  const f = fan(index, total, { gap: spread, spread: 1.8, arc: w * 0.10 });
  const local = turn(f.x, f.y, angle);

  // Derrière le badge, décalées vers le centre du tapis.
  const inward = 0.5 - (seat.x / box.width);
  return {
    x: seat.x + local.x + inward * w * 0.5,
    y: seat.y + local.y + h * 0.45,
    rotate: angle + f.rotate,
    scale: 1,
    z: 10 + index,
  };
}
