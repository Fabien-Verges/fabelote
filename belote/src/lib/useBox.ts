// ── Mesurer un élément ───────────────────────────────────────────────────────
// Un tapis se dessine à partir de sa taille en pixels : toute la géométrie part
// de là. Tant que la boîte vaut 0 × 0, chaque siège et chaque carte atterrit en
// (0, 0) — c'est-à-dire empilés dans le coin haut-gauche.
//
// D'où la ref de rappel plutôt qu'une RefObject. `ref.current` n'est pas une
// valeur réactive : un effet qui la lit une fois, la trouve nulle et dont les
// dépendances ne changent jamais ne se réexécutera pas quand l'élément
// apparaîtra enfin. C'est exactement ce qui est arrivé au premier tapis de
// coinche, qui renvoyait un écran d'attente avant d'avoir monté son tapis : la
// ref n'était jamais attachée, l'observateur jamais posé, et les quatre avatars
// se retrouvaient dans le coin.
//
// Avec une ref de rappel, React nous PRÉVIENT quand le nœud change, y compris
// de null vers l'élément. Un board peut donc rendre ce qu'il veut avant d'être
// prêt sans que la mesure se perde.

import { useCallback, useRef, useState } from 'react';

export interface Measured {
  width:  number;
  height: number;
}

export function useBox<T extends HTMLElement>(): [(node: T | null) => void, Measured] {
  const [box, setBox] = useState<Measured>({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);

  const attach = useCallback((node: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;

    const next = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox({ width, height });
    });
    next.observe(node);
    observer.current = next;

    // La première mesure ne vient pas de l'observateur : il ne se déclenche
    // qu'au changement suivant, et un tapis dont la taille est déjà bonne au
    // montage n'en produit aucun.
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      setBox({ width: rect.width, height: rect.height });
    }
  }, []);

  return [attach, box];
}
