// ── Les temps du poker ───────────────────────────────────────────────────────
// Décider COMBIEN prend plus longtemps que décider quelle carte poser. Et un
// tableau qui se retourne a besoin d'être vu : c'est l'information qui change
// tout, et l'enchaîner sans pause revient à la cacher.

export const T_DEALING = 2400;
/** Le temps de voir tomber le flop, le turn ou la river. */
export const T_STREET  = 1600;
export const T_SHOWDOWN = 6000;
export const T_ACT     = 45000;
