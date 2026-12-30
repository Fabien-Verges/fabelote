import { useEffect, useState } from 'react';

/**
 * Les points de rupture de cette application, nommés une seule fois.
 *
 * Ils sont décidés en CSS ; un composant qui change son balisage à une largeur
 * différente de celle de la feuille de style produit un formulaire de téléphone
 * dans un panneau de bureau. Chaque constante ici a donc son jumeau EXACT dans
 * les styles, et le commentaire dit lequel.
 */

/** Le point de rupture téléphone. Jumeau : le gros bloc de mobile.css. */
export const PHONE_QUERY = '(max-width: 36rem)';

/**
 * Le salon passe à deux colonnes. Jumeau : le bloc `min-width: 56rem` de
 * room.css. 56rem = 896px : une tablette couchée y entre, pas une debout.
 */
export const WIDE_QUERY = '(min-width: 56rem)';

/**
 * Là où les sièges changent de main en TOUCHANT deux fois plutôt qu'en
 * glissant. Jumeau : la règle `.slot-card` de mobile.css.
 *
 * C'ÉTAIT « téléphone ET debout ». Une tablette et un téléphone couché
 * tombaient donc du côté du glisser — or motion exige `touch-action: none`
 * pour draguer, si bien que sur ces deux appareils tout défilement commencé
 * sur un siège était avalé par un geste qu'on n'avait pas demandé. Ce n'est
 * pas une affaire de largeur : c'est une affaire de doigt contre souris.
 */
export const TAP_QUERY = '(pointer: coarse)';

/** True while the viewport matches. Follows the viewport, so a rotation
 *  or a resized window swaps the layout rather than stranding it. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches
  );

  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

export function useIsPhone(): boolean {
  return useMedia(PHONE_QUERY);
}
