// ── Où une table de poker pose les choses ────────────────────────────────────
// Les autres joueurs sur un ovale, le tableau au milieu, le pot juste au-dessus,
// et près de chacun les cartes qu'il tient et les jetons qu'il vient de pousser.
//
// Quatre choix structurent tout le reste.
//
// 1. TOUS LES BADGES SONT ANCRÉS PAR LE HAUT (`visual={2}`, donc `.ts-top`).
//    TableSeat n'a que quatre ancrages, taillés pour une table carrée ; un ovale
//    de deux à huit places n'en a pas quatre. On n'en garde donc qu'un, et tout
//    ce qui gravite autour se calcule à partir du CENTRE du badge, que
//    `seatPoint` rend ; `seatAnchor` remonte d'une demi-hauteur pour que le
//    badge retombe pile dessus.
//
//    Pour que ce centre soit juste, la taille du badge doit être CONNUE et non
//    devinée : `avatarSize` la fixe, et le thème la lit dans `--seat-avatar`,
//    que le tapis pose en ligne. Le CSS commun la calcule en `9vmin`, une unité
//    que cette géométrie ne voit pas — c'est ce qui mettait les tapis sur les
//    visages.
//
// 2. VOTRE PLACE N'EST PAS SUR L'OVALE. Vos deux cartes sont les plus grandes du
//    tapis, et sous un badge il ne reste jamais assez de hauteur. Le bas du
//    tapis est donc une RANGÉE : votre badge, puis vos cartes à côté.
//
// 3. LES AFFAIRES D'UN JOUEUR SE RANGENT À CÔTÉ DE LUI SUR UN ÉCRAN LARGE, SOUS
//    LUI SUR UN TÉLÉPHONE. Un écran large a de la place à gauche et à droite de
//    l'ovale et pas au-dessus du tableau ; un téléphone, l'inverse — sa rangée
//    de cinq cartes fait presque toute la largeur. Un seul des deux rangements
//    ne peut pas convenir aux deux, et une seule règle radiale « vers le
//    milieu » ne convient à aucun des deux : à huit, elle empilait la main du
//    joueur d'en haut à gauche sur celle du joueur d'en bas à gauche.
//
// 4. L'OVALE EST DÉDUIT, PAS CHOISI. Sur un téléphone, sa bande verticale est
//    exactement celle où un badge, ses cartes et ses jetons tiennent au-dessus
//    du tableau. C'est une contrainte, pas un goût : ce qui n'y tient pas se
//    retrouve SUR le tableau, et un tapis où l'on ne sait plus à qui est quoi
//    n'est pas un tapis.

import { Box, CARD_RATIO, Placement, narrow, seatRing } from '../../lib/table';

export type { Box, Placement };
export { CARD_RATIO, isNarrowBoard, isShortBoard, liftDistance, visualOfN } from '../../lib/table';

/** Ce qui sépare la rangée du bas du bord, et le badge de vos cartes. */
const MARGIN = 8;

/**
 * La hauteur dont la TABLE dispose : le feutre, moins ce que le panneau
 * d'action masque en bas.
 *
 * Le panneau flotte au-dessus du feutre au lieu de lui prendre sa hauteur — le
 * tapis ne rétrécit plus, et sur un téléphone il récupère les quatre-vingt-dix
 * pixels que la barre lui prenait en permanence. Mais ce qu'il couvre reste
 * couvert : sans ce retrait, le tableau et le pot passaient dessous.
 *
 * VOTRE RANGÉE, elle, reste sur la hauteur réelle : elle est en dessous du
 * panneau, pas derrière.
 */
function usable(box: Box): number {
  return box.height - (box.inset ?? 0);
}
const GAP    = 12;
/** La hauteur d'une pastille `.seat-tag`, telle que son CSS la donne. */
const TAG    = 17;
/**
 * L'inclinaison d'une pile : de combien un jeton dépasse celui d'en dessous,
 * en fraction de diamètre. C'est ce décalage, et l'ombre portée de chaque
 * disque, qui font qu'une colonne se lit comme une colonne et non comme une
 * rayure.
 */
export const LEAN = 0.22;

/** La hauteur d'une colonne de `n` jetons de `d` de diamètre. */
export function pileHeight(n: number, d: number): number {
  return d * (1 + Math.max(0, n - 1) * LEAN);
}
/**
 * La place que TableSeat réserve SOUS un badge pour sa bulle (« Suit 20 »,
 * « Tapis ! »). Rien d'autre ne doit s'y poser quand on range en colonne : les
 * cartes y atterrissaient, et la bulle passait dessus au moment précis où elle
 * compte.
 */
const BUBBLE = 40;

/**
 * La taille de l'avatar d'un badge. Le tapis la pose en `--seat-avatar`, et le
 * thème la fait suivre à `--avatar-size` : la mise en page et le CSS parlent du
 * même nombre, ce qui est la seule façon de placer quoi que ce soit autour d'un
 * badge sans le mesurer.
 *
 * Une table de six rétrécit les visages d'un quart, une table de sept ou huit
 * d'un tiers. Le tapis doit alors loger huit badges, huit paires de cartes, huit
 * piles de jetons et une rangée de cinq cartes communes ; garder la taille d'une
 * table de quatre revient à choisir la tête des joueurs contre la lisibilité du
 * jeu.
 */
export function avatarSize(box: Box, count = 4): number {
  const base = Math.min(92, Math.max(44, 0.10 * Math.min(box.width, box.height)));
  if (count >= 7) return base * 0.64;
  if (count >= 6) return base * 0.76;
  return base;
}

/**
 * Le badge complet : 1,8 avatar de large, et en hauteur la rangée de couleur
 * (0,44), l'avatar (1), le nom sur son arc (1,8 × 0,26) et deux interlignes.
 * Recopié de `.ts` dans table.css, où c'est écrit une fois pour tous les jeux.
 */
export function badgeSize(box: Box, count = 4): { width: number; height: number } {
  const a = avatarSize(box, count);
  return { width: a * 1.8, height: a * 1.908 + 1.6 };
}

/** Une carte du tableau. Cinq doivent tenir côte à côte, toujours. */
export function boardCardSize(box: Box): { width: number; height: number } {
  const byWidth  = (box.width * (narrow(box) ? 0.68 : 0.32)) / 5;
  const byHeight = (usable(box) * 0.17) / CARD_RATIO;
  const width = Math.max(26, Math.min(82, Math.min(byWidth, byHeight)));
  return { width, height: width * CARD_RATIO };
}

/** La demi-largeur de la rangée de cinq cartes communes, bords compris. */
function boardHalfWidth(box: Box): number {
  const w = boardCardSize(box).width;
  return w * 1.08 * 2 + w / 2;
}

/**
 * Jusqu'où s'étendent, vers le milieu, les affaires d'un joueur rangées à côté
 * de lui : son badge, ses deux cartes, ses jetons.
 */
function stripReach(box: Box, count: number): number {
  return badgeSize(box, count).width / 2 + 8 + backCardSize(box).width + 6
       + betPileSize(box, count).width;
}

/**
 * Vos deux cartes fermées : les plus grandes du tapis, ce sont les vôtres.
 * Bornées par la hauteur de la rangée du bas — une carte à demi sortie du tapis
 * est une carte qu'on ne lit pas.
 */
export function holeCardSize(box: Box): { width: number; height: number } {
  const byWidth  = box.width * (narrow(box) ? 0.21 : 0.075);
  const byHeight = (box.height * 0.19) / CARD_RATIO;
  const width = Math.max(36, Math.min(118, Math.min(byWidth, byHeight)));
  return { width, height: width * CARD_RATIO };
}

/** Les cartes qu'un adversaire tient. Elles ne disent que « il est encore là ». */
export function backCardSize(box: Box): { width: number; height: number } {
  const b = boardCardSize(box);
  return { width: b.width * 0.62, height: b.height * 0.62 };
}

// ── Les jetons ───────────────────────────────────────────────────────────────
// Ce fichier dit QUELLE TAILLE et OÙ ; Chips.tsx dit à quoi ça ressemble. Les
// couleurs et la décomposition d'une somme en disques sont un aspect, pas une
// mesure, et vivent là-bas.

/**
 * Le diamètre d'un jeton.
 *
 * Accroché à la taille de l'avatar, donc il rétrécit tout seul à sept et huit
 * joueurs : c'est le même arbitrage — combien de place reste-t-il par siège —
 * et le résoudre deux fois en désaccord est comment on se retrouve avec des
 * jetons plus larges qu'un visage.
 *
 * Le plancher de 10 px n'est pas cosmétique. En dessous, un disque ne se
 * distingue plus d'une poussière sur l'écran, et mieux vaut alors n'en dessiner
 * aucun — c'est ce que fait `stackDiscCount`.
 */
export function chipSize(box: Box, count = 4): number {
  return Math.max(10, Math.min(22, avatarSize(box, count) * 0.30));
}

/**
 * Combien de jetons on empile pour une mise.
 *
 * Trois sur un téléphone et non cinq, et ce n'est pas un goût : c'est ce qui
 * paie la bande verticale de l'ovale. Sur un téléphone les affaires d'un joueur
 * se rangent SOUS lui, donc chaque jeton de plus est pris à la hauteur dont
 * `ring` dispose pour loger huit badges au-dessus du tableau.
 */
export function betCap(box: Box): number { return narrow(box) ? 3 : 5; }

/** Le tas du pot, plus gros : il est au milieu, où la place ne manque pas. */
export function potCap(box: Box): number { return narrow(box) ? 4 : 6; }

/**
 * La largeur du CHIFFRE d'une pile, déclarée et non mesurée.
 *
 * `chips()` rend au plus cinq signes et les chiffres sont tabulaires : la
 * largeur est donc connue d'avance. On la DÉCLARE parce qu'une pile est
 * positionnée par transform, en retranchant sa demi-largeur en JS — la même
 * discipline que les cartes, et pour la même raison : ce qu'on ne connaît pas,
 * on ne peut pas le centrer.
 */
function figureWidth(box: Box): number { return narrow(box) ? 34 : 44; }

/** Une mise posée : la colonne de jetons, un cheveu, puis son chiffre. */
export function betPileSize(box: Box, count: number): { width: number; height: number } {
  const d = chipSize(box, count);
  return {
    width:  d + 4 + figureWidth(box),
    height: Math.max(pileHeight(betCap(box), d), 14),
  };
}

/**
 * Jusqu'où descendent, sous les cartes d'un joueur, les jetons qu'il a poussés.
 * C'est ce que `ring` doit réserver à chacun sur un téléphone.
 */
export function betReach(box: Box, count: number): number {
  return betPileSize(box, count).height + 8;
}

/**
 * Le tas du pot : DEUX COLONNES COURTES, pas une pile haute.
 *
 * Parce que c'est ce qu'est un pot — non pas quelque chose que quelqu'un a
 * empilé proprement, mais ce que plusieurs joueurs ont poussé au milieu. Les
 * colonnes coûtent de la largeur, et le milieu du feutre en a : le tableau fait
 * cinq cartes et aucun siège ne peut se trouver en bas au centre.
 */
export function potPileSize(box: Box): { width: number; height: number } {
  const d = chipSize(box, 4) * (narrow(box) ? 0.9 : 1);
  const cols = 2;
  return {
    width:  d + (cols - 1) * d * 0.86,
    height: pileHeight(Math.ceil(potCap(box) / cols), d),
  };
}

/**
 * Combien de jetons tiennent DANS la pastille de tapis, à côté d'un visage.
 *
 * Un seul sur un téléphone : la bande libre de chaque côté d'un badge y fait
 * une vingtaine de pixels, et c'est tout ce qu'on peut y poser sans venir mordre
 * le badge voisin. AUCUN quand le disque tomberait sous onze pixels — un jeton
 * qu'on ne distingue pas d'un point n'est pas un jeton, c'est une salissure.
 *
 * D'où la dégradation, qu'il faut lire ici et pas deviner ailleurs : À HUIT SUR
 * UN TÉLÉPHONE, LES MISES ET LE POT SONT DES JETONS, LES TAPIS SONT DES
 * CHIFFRES. Ce n'est pas un oubli, et remettre des disques là serait un recul.
 */
export function stackDiscCount(box: Box, count: number): number {
  const d = chipSize(box, count);
  if (d < 11) return 0;
  if (narrow(box)) return 1;
  return d >= 14 ? 3 : 2;
}

/**
 * De combien la pastille de tapis déborde du badge, jetons compris. C'est la
 * marge qui garde un badge sur le feutre, et elle grandit avec ce qu'on met
 * dans la pastille.
 */
function tagReach(box: Box, count: number): number {
  return TAG + stackDiscCount(box, count) * chipSize(box, count) * 0.6;
}

/** Le milieu du TABLEAU, bas dans les deux régimes : l'ovale passe au-dessus. */
export function tableCentre(box: Box): { x: number; y: number } {
  return { x: box.width * 0.5, y: usable(box) * (narrow(box) ? 0.62 : 0.60) };
}

/** Le pot, juste au-dessus du tableau : c'est là que les mises arrivent. */
export function potPoint(box: Box): { x: number; y: number } {
  const c = tableCentre(box);
  return { x: c.x, y: c.y - boardCardSize(box).height * 0.6 - 16 };
}

/**
 * Le TAS du pot, juste au-dessus de son chiffre.
 *
 * Le chiffre garde sa place exacte : c'est lui qu'on lit pour savoir ce qu'on
 * joue. Le tas monte au-dessus, dans la bande que `ring` réserve déjà sous le
 * badge le plus bas, et à la seule abscisse où aucun siège ne peut se trouver.
 */
export function potMoundPoint(box: Box): { x: number; y: number } {
  const p = potPoint(box);
  return { x: p.x, y: p.y - 11 - potPileSize(box).height / 2 };
}

/** La rangée du bas : votre badge, puis vos cartes. */
function ownRow(box: Box, count: number): { badgeX: number; holeX: number; y: number } {
  const badge = badgeSize(box, count);
  const hole  = holeCardSize(box);
  // Les deux cartes se chevauchent d'un cinquième, comme on les tient en main.
  const holeSpan = hole.width * 1.82;
  const total    = badge.width + GAP + holeSpan;
  const left     = Math.max(MARGIN, box.width / 2 - total / 2);
  return {
    badgeX: left + badge.width / 2,
    holeX:  left + badge.width + GAP + holeSpan / 2,
    y:      box.height - Math.max(badge.height, hole.height) / 2 - MARGIN,
  };
}

/**
 * Le haut de la rangée du bas. Ce qui se pose sur le tapis sans lui appartenir —
 * la feuille de relance en tête — s'arrête là : on décide combien relancer EN
 * REGARDANT SES CARTES, pas de mémoire.
 */
export function ownRowTop(box: Box, count = 4): number {
  const badge = badgeSize(box, count);
  const hole = holeCardSize(box);
  return ownRow(box, count).y - Math.max(badge.height, hole.height) / 2;
}

/**
 * L'ovale des AUTRES joueurs.
 *
 * En largeur il s'appuie sur les bords. En hauteur il occupe exactement la bande
 * dans laquelle un badge tient au-dessus du tableau — en colonne sur un
 * téléphone, où il faut y ajouter les cartes et les jetons ; en simple badge sur
 * un écran large, où ceux-ci se rangent à côté.
 */
function ring(box: Box, count: number): { cx: number; cy: number; rx: number; ry: number } {
  const badge = badgeSize(box, count);
  const board = boardCardSize(box);
  const tight = narrow(box);

  // Le bandeau des blindes occupe le coin haut-droit du tapis. Sur un écran
  // large les sièges passent loin dessous ; sur un téléphone, celui d'en haut à
  // droite venait s'y ranger, et son nom disparaissait derrière.
  const top = badge.height / 2 + (tight ? 30 : 2);

  // Sur un téléphone, tout l'ovale passe AU-DESSUS du tableau : la rangée de
  // cinq cartes y fait presque toute la largeur, donc aucun siège ne peut la
  // longer. Il faut y loger, sous chaque badge, ses cartes et ses jetons.
  //
  // Sur un écran large, les affaires se rangent à CÔTÉ du badge et la rangée
  // n'occupe qu'un tiers de la largeur : l'ovale peut descendre jusqu'à votre
  // propre rangée, et les sièges du bas longent le tableau au lieu de s'empiler
  // au-dessus. C'est ce qui évite un tapis où trois joueurs se serrent en haut
  // et où le milieu est vide.
  // Le 14 qui se trouvait ici était la hauteur de l'ancienne pastille de mise,
  // écrite en dur et jamais nommée. Une pile de jetons est plus haute qu'elle :
  // `betReach` dit de combien, et c'est à lui que la bande doit obéir. Sans ça
  // les jetons du siège le plus bas se posent sur les cartes communes.
  const bottom = tight
    ? tableCentre(box).y - board.height / 2 - 12
      - (BUBBLE + backCardSize(box).height + betReach(box, count) + 12) - badge.height / 2
    : Math.min(ownRowTop(box, count), usable(box)) - badge.height / 2 - 12;

  return {
    cx: box.width * 0.5,
    cy: (top + Math.max(top, bottom)) / 2,
    // Assez large pour que le siège le plus proche de l'axe — celui du bas à
    // gauche d'une table de huit — passe encore À CÔTÉ du tableau, affaires
    // comprises. C'est cette inégalité, et rien d'autre, qui fixe le 0,42.
    rx: box.width * (tight ? 0.32 : 0.42),
    ry: Math.max(0, (Math.max(top, bottom) - top) / 2),
  };
}

/**
 * Le CENTRE du badge d'un joueur. Le 0 visuel — vous — quitte l'ovale pour la
 * rangée du bas ; les autres se répartissent dessus.
 */
export function seatPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  if (visual === 0) {
    const row = ownRow(box, count);
    return { x: row.badgeX, y: row.y };
  }
  const badge = badgeSize(box, count);
  const anchor = seatRing(count)[visual].anchor;
  const { cx, cy, rx, ry } = ring(box, count);
  const theta = Math.atan2(anchor.y - 0.5, anchor.x - 0.5);
  // Un badge à moitié hors du tapis est un joueur qu'on ne voit pas. La marge
  // est celle de la pastille de tapis, qui déborde du badge par la gauche —
  // jetons compris depuis qu'elle en porte.
  const m = badge.width / 2 + tagReach(box, count);
  const x = clamp(cx + rx * Math.cos(theta), m, box.width - m);
  let y = clamp(cy + ry * Math.sin(theta), badge.height / 2 + 2,
    box.height - badge.height / 2 - 2);

  // Le garde-fou de la règle 3 : un siège qui longe le tableau doit vraiment
  // passer à côté, affaires comprises. `rx` est choisi pour que ce soit le cas,
  // mais un écran très étroit-et-large peut le démentir — et le prix de l'erreur
  // est une main d'adversaire posée sur les cartes communes. On le remonte alors
  // au-dessus du tableau, quitte à cabosser l'ovale.
  if (!narrow(box) && Math.abs(x - cx) < boardHalfWidth(box) + stripReach(box, count)) {
    const ceiling = tableCentre(box).y - boardCardSize(box).height / 2 - 12 - badge.height / 2;
    y = Math.min(y, Math.max(badge.height / 2 + 2, ceiling));
  }
  return { x, y };
}

/**
 * Le marqueur d'un siège — bouton, petite ou grosse blinde.
 *
 * Posé dans le BANDEAU DE COULEUR du badge : TableSeat le rend toujours, et le
 * rend vide au poker, où aucun contrat ne se prend. C'est donc une bande
 * réservée qui ne coûte rien à la mise en page, centrée sur le visage, et où
 * rien d'autre ne vient jamais.
 *
 * Au-dessus du badge aurait paru plus simple et sortait du feutre : l'ovale
 * s'appuie sur le bord haut à deux pixels près sur un écran large.
 */
export function markPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const p = seatPoint(box, visual, count);
  const a = avatarSize(box, count);
  return { x: p.x, y: p.y - badgeSize(box, count).height / 2 + a * 0.22 };
}

/** Ce qu'on passe à TableSeat : le haut du badge, puisqu'il retombe dessous. */
export function seatAnchor(box: Box, visual: number, count: number): { x: number; y: number } {
  const p = seatPoint(box, visual, count);
  return { x: p.x, y: p.y - badgeSize(box, count).height / 2 };
}

/**
 * Le tapis d'un joueur : à GAUCHE de son badge, à hauteur du visage.
 *
 * Sous le badge aurait été plus évident, et c'est ce qui était fait — mais
 * TableSeat y met sa bulle, et les deux se recouvraient exactement au moment où
 * l'on veut lire les deux. Le badge fait 1,8 avatar de large : il reste de
 * chaque côté du disque une bande vide où personne d'autre ne se pose.
 *
 * Le centre du badge est celui du visage à un centième près — la rangée de
 * couleur au-dessus et le nom en dessous se compensent —, d'où le `p.y` nu.
 */
export function stackPoint(
  box: Box, visual: number, count: number,
): { x: number; y: number; side: -1 | 1; anchored: boolean } {
  const p = seatPoint(box, visual, count);
  // Du côté OPPOSÉ aux cartes : sur un écran large, les sièges de droite rangent
  // les leurs à gauche du visage, et la pastille s'y retrouvait coincée entre le
  // dos des cartes et la joue. Le vôtre garde la gauche dans tous les cas — à
  // droite, il se serait glissé entre votre badge et vos deux cartes.
  const side: -1 | 1 = visual === 0 ? -1 : lane(box, visual, count).dx > 0 ? -1 : 1;
  // DEUX ANCRAGES, et le second n'existe que parce que le premier ne suffit plus.
  //
  // Sans jetons, la pastille reste CENTRÉE là où elle a toujours été : c'est un
  // simple chiffre, il est réglé au pixel près contre le visage, et le déplacer
  // le ferait mordre le badge du voisin sur une table de huit.
  //
  // Avec des jetons, elle est ancrée par son BORD INTÉRIEUR. Centrée, elle
  // grandissait des deux côtés en les gagnant : le chiffre glissait sous le
  // visage, et disparaissait derrière le badge du joueur dont c'est le tour, qui
  // passe au-dessus de tout. Ancrée par le bord, elle ne grandit que vers le
  // dehors, et le chiffre ne bouge plus jamais.
  const a = avatarSize(box, count);
  const anchored = stackDiscCount(box, count) > 0;
  return { x: p.x + side * a * (anchored ? 0.4 : 0.7), y: p.y, side, anchored };
}

/**
 * De quel côté un joueur range ses affaires.
 *
 * Sur un téléphone : vers le tableau, donc vers le bas — tout l'ovale est
 * au-dessus de lui. Sur un écran large : horizontalement, vers l'intérieur, du
 * côté où il reste de la place. Votre propre rangée fait exception dans les deux
 * cas : elle est déjà en bas, et ce qui lui appartient monte vers le tableau.
 */
function lane(box: Box, visual: number, count: number): { dx: number; dy: number } {
  if (narrow(box)) return { dx: 0, dy: visual === 0 ? -1 : 1 };
  if (visual === 0) return { dx: 0, dy: -1 };
  return { dx: seatPoint(box, visual, count).x < box.width / 2 ? 1 : -1, dy: 0 };
}

/** Le pas d'une case à la suivante, dans le sens où ce joueur range. */
function step(box: Box, visual: number, count: number, size: { width: number; height: number }) {
  const l = lane(box, visual, count);
  const badge = badgeSize(box, count);
  return l.dy !== 0
    // En colonne : la bulle du badge occupe le premier cran.
    ? { x: 0, y: l.dy * (badge.height / 2 + (visual === 0 ? 14 : BUBBLE) + size.height / 2) }
    : { x: l.dx * (badge.width / 2 + 8 + size.width / 2), y: 0 };
}

/** Une carte du tableau, alignée au centre. */
export function boardPlacement(box: Box, index: number, total: number): Placement {
  const size = boardCardSize(box);
  const c = tableCentre(box);
  return {
    x: c.x + (index - (total - 1) / 2) * size.width * 1.08,
    y: c.y,
    rotate: 0,
    scale: 1,
    z: 40 + index,
  };
}

/** Les deux cartes d'un adversaire, rangées à côté de lui. */
export function backPlacement(
  box: Box, visual: number, count: number, index: number, revealed = false,
): Placement {
  const p = seatPoint(box, visual, count);
  const size = revealed ? boardCardSize(box) : backCardSize(box);
  const d = step(box, visual, count, size);
  return {
    x: p.x + d.x + (index - 0.5) * size.width * 0.66,
    y: p.y + d.y,
    rotate: (index - 0.5) * 8,
    scale: 1,
    z: 12 + index,
  };
}

/** Vos deux cartes, en bas, à droite de votre badge. */
export function holePlacement(box: Box, index: number, count: number): Placement {
  const row = ownRow(box, count);
  const size = holeCardSize(box);
  return {
    x: row.holeX + (index - 0.5) * size.width * 0.82,
    y: row.y,
    rotate: (index - 0.5) * 6,
    scale: 1,
    z: 120 + index,
  };
}

/**
 * Où se posent les jetons qu'un joueur vient de miser : au-delà de ses cartes,
 * du côté du tableau. C'est là qu'on les pousse sur une vraie table, et c'est ce
 * qui permet de lire d'un coup d'œil qui a suivi et qui a relancé.
 */
export function betPoint(box: Box, visual: number, count: number): { x: number; y: number } {
  const pile = betPileSize(box, count);

  // VOTRE mise se range SUR VOTRE RANGÉE, à droite de vos deux cartes.
  //
  // Elle montait jusque-là vers le tableau, où le panneau d'action flotte : sur
  // un écran large elle se retrouvait exactement derrière lui, et l'on ne voyait
  // plus ce qu'on venait d'engager — la seule somme que le joueur ait vraiment
  // besoin de relire. La rangée du bas, elle, est SOUS le panneau et non
  // derrière : c'est le seul endroit du tapis dont on soit sûr qu'il reste
  // visible quand c'est à vous.
  if (visual === 0) {
    const row  = ownRow(box, count);
    const hole = holeCardSize(box);
    // Vos deux cartes sont INCLINÉES de six degrés : leur boîte est plus large
    // que leur largeur, d'un peu plus d'un dixième de leur hauteur. Sans cette
    // marge, la pile se posait sur le coin de la carte du dessus — ce que le
    // vérificateur a vu avant moi.
    const edge = row.holeX + hole.width * 1.82 / 2 + hole.height * 0.11;
    return {
      x: clamp(edge + 8 + pile.width / 2, pile.width / 2, box.width - pile.width / 2),
      y: row.y,
    };
  }

  const p = seatPoint(box, visual, count);
  const back = backCardSize(box);
  const l = lane(box, visual, count);
  const d = step(box, visual, count, back);
  return {
    x: p.x + d.x + l.dx * (back.width / 2 + 6 + pile.width / 2),
    y: p.y + d.y + l.dy * (back.height / 2 + 8 + pile.height / 2),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}
