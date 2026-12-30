// ── Les temps de la coinche ──────────────────────────────────────────────────
// Proches de ceux de la belote, à une exception près : annoncer demande de
// choisir un nombre ET un contrat, ce qui est une décision autrement plus longue
// que « je prends ou je passe ». Les enchères ont donc une minute.

export const T_DEALING       = 3600;
/** La donne d'ouverture n'a pas de coupe à montrer — le paquet vient d'être battu. */
export const T_DEALING_FIRST = 2000;
export const T_TRICK_END     = 1500;
export const T_BID           = 60000;
export const T_PLAY          = 60000;
