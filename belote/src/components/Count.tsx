// ── Un nombre qui monte ──────────────────────────────────────────────────────
// Il vivait dans le tapis de la belote, où il n'a jamais eu que ce travail :
// faire monter un score au lieu de l'afficher tout fait. Le poker en a le même
// besoin, sur un tapis de jetons qui grossit — d'où ce déménagement, et une
// seule addition : savoir d'où l'on part.

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * A number that runs up to its value instead of appearing at it. The count is
 * the whole point of a recap: watching the cards, then the ten, then the belote
 * stack up is what makes a score make sense.
 */
export default function Count({
  value, from, delay = 0, duration = 520, rollDown = true,
}: {
  value: number;
  /**
   * D'où le compte part.
   *
   * Par défaut : la dernière valeur affichée, et zéro au premier rendu — c'est
   * le comportement d'origine du récap de belote, où le chiffre monte depuis
   * rien parce qu'il n'y avait rien avant.
   */
  from?: number;
  delay?: number;
  duration?: number;
  /**
   * Laisser le compte DESCENDRE, ou sauter quand la valeur baisse.
   *
   * Un tapis de poker ne part jamais de rien : il vaut mille, puis neuf cent
   * quarante. Et l'argent qui s'en va, on sait déjà qu'il s'en va — c'est nous
   * qui venons de le pousser. La nouvelle à annoncer, c'est celui qui rentre ;
   * huit chiffres qui défilent ensemble ne sont pas une table de cartes.
   */
  rollDown?: boolean;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? value : from ?? 0);
  // La dernière valeur POSÉE, et non celle en cours de route : c'est de là que
  // le compte suivant repart.
  const settled = useRef(reduced ? value : from ?? 0);

  useEffect(() => {
    const start = from ?? settled.current;
    settled.current = value;

    if (reduced || (!rollDown && value < start)) { setShown(value); return; }

    let frame = 0;
    let t0 = 0;
    const timer = window.setTimeout(() => {
      const step = (t: number) => {
        if (!t0) t0 = t;
        const p = Math.min(1, (t - t0) / duration);
        // easeOutCubic: the number lands rather than stopping dead.
        setShown(Math.round(start + (value - start) * (1 - (1 - p) ** 3)));
        if (p < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }, delay);

    return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [value, from, delay, duration, reduced, rollDown]);

  return <>{shown}</>;
}
