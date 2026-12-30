// ── Le bot du tamalou ────────────────────────────────────────────────────────
// Il joue avec la même infirmité que tout le monde : il ne voit que ce qu'il a
// vu. Sa mémoire est donc explicite — une carte connue par emplacement — et
// remise à zéro à chaque manche, exactement comme celle d'un humain.
//
// Ce qu'il sait faire : remplacer sa pire carte connue quand la pioche est
// meilleure, prendre à la défausse quand ça vaut le coup, viser un emplacement
// INCONNU quand il n'a rien de mauvais à jeter — un inconnu vaut en moyenne
// autour de sept, donc échanger un 3 connu contre un inconnu est une bêtise —
// et crier « Tamalou » quand ce qu'il connaît est déjà très bas.
//
// Ce qu'il ne sait pas : suivre les cartes que les autres prennent à la
// défausse, ni se rappeler ce qu'il a vu chez eux au-delà d'un tour.

import { Card52 } from '../shared/deck52';
import { GRID_SIZE, TAMALOU_MAX } from './deal';
import { Power, value } from './cards';

/** Ce qu'un bot se rappelle de sa propre grille. */
export type Memory = (Card52 | null)[];

/** Ce que vaut, en moyenne, une carte dont on ne sait rien. */
export const UNKNOWN_VALUE = 6.5;

export interface TamalouBot {
  /** Piocher au talon ou prendre le dessus de la défausse. */
  draw(memory: Memory, top: Card52 | null): 'stock' | 'discard';
  /** Que faire de la carte en main : un emplacement, ou null pour la jeter. */
  place(memory: Memory, held: Card52, fromDiscard: boolean): number | null;
  /** Sur quelle carte pointer un pouvoir. */
  aim(memory: Memory, power: Power, seatCount: number, seat: number):
    { target: number; index: number } | null;
  /** Est-ce le moment de crier ? */
  callTamalou(memory: Memory): boolean;
}

/** La valeur estimée d'un emplacement : ce qu'on sait, ou la moyenne. */
function estimate(memory: Memory, index: number): number {
  const card = memory[index];
  return card ? value(card) : UNKNOWN_VALUE;
}

/**
 * L'emplacement le plus coûteux, connu ou supposé.
 *
 * Sur la longueur de sa MÉMOIRE, et non sur quatre : depuis le tir, une grille
 * peut en compter trois ou cinq, et un bot qui vise toujours la quatrième vise
 * une case qui n'existe pas.
 */
function worstSlot(memory: Memory): number {
  let worst = 0;
  for (let i = 1; i < memory.length; i++) {
    if (estimate(memory, i) > estimate(memory, worst)) worst = i;
  }
  return worst;
}

const v1: TamalouBot = {
  draw(memory, top) {
    if (!top) return 'stock';
    // Prendre à la défausse n'a de sens que si la carte améliore vraiment un
    // emplacement : on la voit, donc il n'y a aucune part de chance.
    return value(top) + 1 < estimate(memory, worstSlot(memory)) ? 'discard' : 'stock';
  },

  place(memory, held, fromDiscard) {
    const worst = worstSlot(memory);
    const gain  = estimate(memory, worst) - value(held);

    // Une carte prise à la défausse DOIT être posée : on l'a réclamée.
    if (fromDiscard) return worst;

    // Sinon on ne remplace que si l'on y gagne franchement. Un pouvoir jeté vaut
    // souvent mieux qu'un gain d'un point.
    return gain > 1.5 ? worst : null;
  },

  aim(memory, power, seatCount, seat) {
    if (power === 'peekOwn') {
      // Regarder ce qu'on ignore : un emplacement déjà connu n'apprend rien.
      const unknown = memory.findIndex((c) => c === null);
      return { target: seat, index: unknown === -1 ? 0 : unknown };
    }
    // Les pouvoirs tournés vers les autres visent un voisin au hasard : sans
    // mémoire de leurs grilles, aucun emplacement n'est meilleur qu'un autre.
    const others = Array.from({ length: seatCount }, (_, i) => i).filter((i) => i !== seat);
    if (others.length === 0) return null;
    const target = others[Math.floor(Math.random() * others.length)];
    // Il ignore la taille de la grille d'en face : le module bornera ce choix
    // avant de l'appliquer. Quatre reste la taille de très loin la plus
    // fréquente, donc la plus raisonnable à tirer au sort.
    return { target, index: Math.floor(Math.random() * GRID_SIZE) };
  },

  callTamalou(memory) {
    // On ne crie que si TOUT est connu et bas : annoncer sur deux inconnus,
    // c'est parier sur treize points de moyenne.
    if (memory.some((c) => c === null)) return false;
    const sum = memory.reduce((s, c) => s + value(c!), 0);
    return sum <= TAMALOU_MAX;
  },
};

export const BOTS: Record<string, TamalouBot> = { v1 };

export function tamalouBot(): TamalouBot {
  return BOTS[process.env.TAMALOU_BOT ?? 'v1'] ?? v1;
}
