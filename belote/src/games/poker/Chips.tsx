// ── Les jetons ───────────────────────────────────────────────────────────────
// Ce que le poker montrait de l'argent, c'était des nombres : une pastille par
// mise, une pilule pour le pot, un chiffre par tapis. On lisait la table en
// déchiffrant, là où une vraie table se lit à la couleur des piles.
//
// Ici, un jeton est DESSINÉ et non imagé — la règle de la maison, reprise du
// thème qu'il remplace : il doit rester net à n'importe quelle taille, et un PNG
// ne le fait pas.
//
// EN CSS ET NON EN SVG, et ce qui tranche est le nombre de nœuds. Une table de
// huit porte une soixantaine de disques à l'écran en même temps : autant de
// `<span>` à trois couches de fond se composent pour rien, autant de `<svg>`
// avec leur masque et leur `useId` chacun, non. Et un jeton est un disque à
// encoches — la seule forme qu'un dégradé conique dessine mieux qu'un tracé.
//
// Ce fichier dit à quoi ça ressemble. geometry.ts dit quelle taille et où.

import { motion } from 'motion/react';
import { SPRING } from '../../lib/table';
import { LEAN, pileHeight } from './geometry';
import { chips } from './view';

/**
 * Les valeurs d'un jeton, de la plus grosse à la plus petite.
 *
 * C'est le jeu de casino standard — blanc 1, rouge 5, vert 25, noir 100, violet
 * 500, or 1000 — et c'est TOUT l'intérêt du codage par couleur : quiconque a
 * approché une vraie table lit la pile sans lire le chiffre. Une palette plus
 * jolie mais inventée jetterait ça par la fenêtre.
 *
 * Le 1 n'est pas décoratif : les pots impairs se partagent jeton par jeton, donc
 * un tapis de 1997 existe. Tout le reste en jeu est un multiple de 5.
 */
const DENOMS = [1000, 500, 100, 25, 5, 1] as const;

/**
 * Les jetons qu'on POSE pour représenter une somme, du plus gros au plus petit —
 * le premier étant celui du dessous de la pile.
 *
 * Décomposition gloutonne, puis COUPÉE NET à `cap`. Couper est le point : 1997
 * se décompose en quinze jetons, et quinze disques empilés devant un joueur ne
 * sont plus une pile, c'est du bruit. On garde les gros — c'est ce qu'on voit
 * d'une vraie pile — et l'on jette la monnaie.
 *
 * Ce n'est pas un mensonge : le chiffre est écrit juste à côté, et c'est lui qui
 * dit combien. La pile n'a qu'un travail, dire « beaucoup » ou « peu » d'un coup
 * d'œil, et la couleur du jeton du dessous le dit déjà.
 */
export function pileDiscs(value: number, cap: number): number[] {
  const out: number[] = [];
  let rest = Math.max(0, Math.round(value));
  for (const d of DENOMS) {
    while (rest >= d && out.length < cap) { out.push(d); rest -= d; }
    if (out.length >= cap) break;
  }
  // Une somme non nulle vaut toujours au moins un jeton : arrondir à rien
  // effacerait de l'argent qui est bel et bien sur le tapis.
  if (out.length === 0 && value > 0) out.push(1);
  return out;
}

/** Un disque. La couleur vient du thème, choisie sur `data-d`. */
function Chip({ value, d, style }: { value: number; d: number; style?: React.CSSProperties }) {
  return <i className="pk-chip" data-d={value} style={{ width: d, height: d, ...style }} />;
}

/**
 * Une colonne penchée, le plus gros en bas.
 *
 * Le jeton du DESSOUS passe au-dessus des autres — `zIndex` décroît en montant.
 * C'est celui qui est le plus près de l'œil, et c'est son recouvrement qui fait
 * pencher la pile vers nous plutôt que de l'aplatir en rayures.
 */
function Column({ discs, d }: { discs: number[]; d: number }) {
  return (
    <span className="pk-col" style={{ width: d, height: pileHeight(discs.length, d) }}>
      {discs.map((value, i) => (
        <Chip
          key={i}
          value={value}
          d={d}
          style={{ left: 0, bottom: (discs.length - 1 - i) * LEAN * d, zIndex: discs.length - i }}
        />
      ))}
    </span>
  );
}

/**
 * L'ÉCHELLE d'une somme : les `n` valeurs qu'on aurait en main, la plus grosse
 * qu'elle atteint en tête.
 *
 * À ne pas confondre avec `pileDiscs`, et la différence compte. Une mise se
 * décompose exactement — vingt, c'est quatre rouges, et c'est ce qu'on pousse.
 * Un TAPIS, lui, n'est pas posé sur le feutre : il n'a pas de décomposition
 * canonique, et en prendre une donnait un résultat à l'envers, mille ne valant
 * qu'un seul disque d'or quand neuf cent quatre-vingts en valait trois. Le plus
 * gros des tapis avait l'air du plus petit.
 *
 * Ici le nombre de disques est CONSTANT et c'est la couleur du premier qui parle.
 * Un tapis d'or est un gros tapis, un tapis rouge est un joueur en danger, et ça
 * se lit sans lire.
 */
function markDiscs(value: number, n: number): number[] {
  const start = Math.max(0, DENOMS.findIndex((d) => d <= value));
  return [...DENOMS.slice(start, start + n)];
}

/**
 * Les jetons posés DANS la pastille de tapis, à côté du chiffre.
 *
 * Ils se recouvrent comme des jetons poussés à plat, parce que la place à côté
 * d'un visage est une bande et non une colonne.
 */
export function ChipMarks(
  { value, n, d, side = -1 }: { value: number; n: number; d: number; side?: -1 | 1 },
) {
  if (n <= 0 || value <= 0) return null;
  const discs = markDiscs(value, n);
  return (
    <span
      className={`pk-marks ${side < 0 ? 'before' : 'after'}`}
      style={{ width: d + (discs.length - 1) * d * 0.6, height: d }}
    >
      {discs.map((v, i) => (
        <Chip key={i} value={v} d={d} style={{ left: i * d * 0.6, bottom: 0, zIndex: discs.length - i }} />
      ))}
    </span>
  );
}

export interface PileProps {
  /** La somme représentée. Zéro ne dessine rien. */
  value: number;
  /** Le CENTRE de la pile sur le feutre. */
  at: { x: number; y: number };
  /** La boîte que la géométrie lui a réservée : on y retranche la moitié. */
  size: { width: number; height: number };
  /** Le diamètre d'un disque. */
  d: number;
  /** Combien de jetons au plus, et sur combien de colonnes. */
  cap: number;
  cols?: number;
  /** Le chiffre, à droite de la colonne. Absent pour un tas de pot. */
  figure?: boolean;
  /** D'où elle arrive, quand elle apparaît. */
  from?: { x: number; y: number } | null;
  /** Une pile en vol passe au-dessus du tableau, et le vérificateur l'excuse. */
  flying?: boolean;
  scale?: number;
  delay?: number;
  instant?: boolean;
}

/**
 * Une pile posée sur le feutre.
 *
 * Positionnée COMME UNE CARTE, et pour la même raison : la géométrie donne un
 * centre absolu, le ressort anime un `transform`, et la demi-largeur est
 * retranchée ici, en JS. Surtout pas de `translate(-50%, -50%)` en CSS — motion
 * réécrit `transform` et l'écraserait, ce qui, pour un siège de droite sur un
 * téléphone, envoie la pile hors de l'écran.
 */
export function ChipPile({
  value, at, size, d, cap, cols = 1, figure = true,
  from = null, flying = false, scale = 1, delay = 0, instant = false,
}: PileProps) {
  if (value <= 0) return null;

  const discs = pileDiscs(value, cap);
  const per = Math.ceil(discs.length / cols);
  const columns: number[][] = [];
  for (let c = 0; c < cols; c++) columns.push(discs.slice(c * per, (c + 1) * per));

  const target = { x: at.x - size.width / 2, y: at.y - size.height / 2, scale, opacity: 1 };

  return (
    <motion.div
      className={`pk-pile ${flying ? 'pk-flying' : ''}`}
      style={{ width: size.width, height: size.height }}
      initial={from
        ? { x: from.x - size.width / 2, y: from.y - size.height / 2, scale: 0.6, opacity: 0 }
        : false}
      animate={target}
      exit={{ opacity: 0, scale: 0.4, transition: { duration: 0.25 } }}
      transition={instant ? { duration: 0 } : { ...SPRING, delay }}
    >
      {/* Le contenu se centre dans la boîte que la géométrie a réservée, au lieu
          de s'y coller aux deux bords : sans ça « 20 » se retrouvait à quarante
          pixels de ses propres jetons, et les deux ne se lisaient plus comme un
          seul objet. La boîte reste la même — c'est elle qui tient la place. */}
      {columns.map((column, c) => (
        <Column key={c} discs={column} d={d} />
      ))}
      {figure && <span className="pk-figure">{chips(value)}</span>}
    </motion.div>
  );
}

/** Un tas immobile, pour une feuille : le récap n'a pas de feutre à survoler. */
export function ChipMound({ value, d = 14, cap = 3 }: { value: number; d?: number; cap?: number }) {
  const discs = pileDiscs(value, cap);
  return (
    <span className="pk-mound">
      <Column discs={discs} d={d} />
    </span>
  );
}
