// ── Une question posée par-dessus le tapis ───────────────────────────────────
// La règle, et elle vaut pour les six jeux : LE TAPIS NE RÉTRÉCIT PAS POUR POSER
// UNE QUESTION.
//
// La belote fait ça depuis toujours — son panneau d'enchère flotte au-dessus du
// feutre, calé juste au-dessus de l'éventail. Les cinq tapis suivants avaient
// pris l'autre chemin : une barre, sœur du feutre dans la colonne, qui prenait
// sa hauteur sur lui. Sur un téléphone cela revenait à donner un cinquième de la
// table à une question de deux boutons — et à faire GLISSER sièges, plis et
// cartes à chaque fois que la barre changeait de taille, c'est-à-dire à chaque
// fois que c'était à vous.
//
// Ce module tient l'arithmétique commune. Ce qu'il ne sait pas — la hauteur de
// VOTRE main, qui dépend du jeu — lui est donné.

import type { Box } from './table';

export interface Prompt {
  /** À quelle hauteur du bas poser le panneau, en pixels. */
  lift:   number;
  /**
   * Vrai quand le tapis n'a pas la hauteur d'une bande entre la main et le
   * milieu : un téléphone couché. Le panneau va alors se ranger dans un coin, et
   * ne masque plus rien de la table.
   */
  corner: boolean;
  /**
   * Ce que le panneau cache du bas du feutre. La géométrie de chaque jeu s'en
   * sert pour remonter ce qui doit rester visible — jamais pour se redimensionner.
   */
  inset:  number;
}

/** Un téléphone couché : large, et sans hauteur à donner au milieu du tapis. */
const SHORT = 360;

/**
 * Où poser le panneau, et ce qu'il coûte au tapis.
 *
 * `handHeight` est ce que la main occupe en bas, `panelHeight` ce que le panneau
 * mesure une fois rendu — zéro au premier rendu, ce qui est sans conséquence :
 * `inset` ne sert qu'à dégager le milieu, et il se corrige à la mesure suivante.
 */
export function promptLayout(
  box: Box, handHeight: number, panelHeight: number, open: boolean,
): Prompt {
  const corner = box.height > 0 && box.height < SHORT;
  const lift = corner ? 8 : Math.round(handHeight) + 12;
  return {
    lift,
    corner,
    inset: open && !corner && panelHeight > 0 ? lift + panelHeight + 10 : 0,
  };
}
