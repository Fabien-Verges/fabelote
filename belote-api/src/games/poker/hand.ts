// ── La force d'une main ──────────────────────────────────────────────────────
// Module pur, et le plus important du jeu : c'est lui qui décide qui ramasse.
//
// On cherche la meilleure combinaison de cinq cartes parmi sept — les deux de la
// main et les cinq du tableau. L'énumération est exhaustive (21 combinaisons) :
// c'est assez rapide pour être fait à chaque abattage, et une heuristique se
// serait trompée un jour sur une main que personne n'aurait su reconstituer.
//
// Une main est réduite à un NOMBRE comparable. Deux mains sont donc départagées
// par un `<`, jamais par une cascade de cas particuliers — c'est ce qui rend les
// pots partagés simples à écrire correctement.

import { Card52, Rank, Suit } from '../shared/deck52';

export enum Category {
  HighCard = 0,
  Pair,
  TwoPair,
  ThreeOfAKind,
  Straight,
  Flush,
  FullHouse,
  FourOfAKind,
  StraightFlush,
}

export const CATEGORY_LABEL: Record<Category, string> = {
  [Category.HighCard]:      'Carte haute',
  [Category.Pair]:          'Paire',
  [Category.TwoPair]:       'Deux paires',
  [Category.ThreeOfAKind]:  'Brelan',
  [Category.Straight]:      'Quinte',
  [Category.Flush]:         'Couleur',
  [Category.FullHouse]:     'Full',
  [Category.FourOfAKind]:   'Carré',
  [Category.StraightFlush]: 'Quinte flush',
};

/** Ordre du poker : le 2 est la plus faible, l'as la plus forte. */
const ORDER: readonly Rank[] =
  ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

const VALUE = Object.fromEntries(ORDER.map((r, i) => [r, i + 2])) as Record<Rank, number>;

export function rankValue(rank: Rank): number {
  return VALUE[rank];
}

export interface HandScore {
  category: Category;
  /**
   * Les hauteurs qui départagent, de la plus décisive à la moins. Pour un full
   * aux rois par les dames : [13, 12]. Toujours cinq valeurs au plus.
   */
  kickers:  number[];
  /** Les cinq cartes retenues, pour pouvoir les montrer à l'abattage. */
  cards:    Card52[];
  /** Un entier comparable. C'est lui qui départage, jamais les champs ci-dessus. */
  score:    number;
}

/** Réduit catégorie + hauteurs à un entier. Base 16 : aucune hauteur n'atteint 16. */
function pack(category: Category, kickers: number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 16 + (kickers[i] ?? 0);
  return score;
}

/** Les cinq meilleures cartes parmi celles fournies, avec leur force. */
export function best(cards: Card52[]): HandScore {
  if (cards.length < 5) throw new Error('poker: il faut au moins cinq cartes');
  if (cards.length === 5) return score5(cards);

  let winner: HandScore | null = null;
  for (const five of combinations5(cards)) {
    const s = score5(five);
    if (!winner || s.score > winner.score) winner = s;
  }
  return winner!;
}

/** Les 21 façons de choisir cinq cartes parmi sept. */
function* combinations5(cards: Card52[]): Generator<Card52[]> {
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++)
            yield [cards[a], cards[b], cards[c], cards[d], cards[e]];
}

/** La force d'exactement cinq cartes. */
export function score5(cards: Card52[]): HandScore {
  const values = cards.map((c) => VALUE[c.rank]).sort((x, y) => y - x);
  const suits  = cards.map((c) => c.suit);

  const bySuit = new Map<Suit, number>();
  for (const s of suits) bySuit.set(s, (bySuit.get(s) ?? 0) + 1);
  const flush = [...bySuit.values()].some((n) => n === 5);

  const straightHigh = straightTop(values);

  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  // Trié par NOMBRE d'abord, puis par hauteur : c'est l'ordre dans lequel les
  // hauteurs départagent. Un brelan de 3 bat une paire d'as.
  const groups = [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));

  const shape = groups.map((g) => g[1]).join('');
  const ranks = groups.map((g) => g[0]);

  const make = (category: Category, kickers: number[]): HandScore =>
    ({ category, kickers, cards, score: pack(category, kickers) });

  if (flush && straightHigh)    return make(Category.StraightFlush, [straightHigh]);
  if (shape === '41')           return make(Category.FourOfAKind, ranks);
  if (shape === '32')           return make(Category.FullHouse, ranks);
  if (flush)                    return make(Category.Flush, values);
  if (straightHigh)             return make(Category.Straight, [straightHigh]);
  if (shape === '311')          return make(Category.ThreeOfAKind, ranks);
  if (shape === '221')          return make(Category.TwoPair, ranks);
  if (shape === '2111')         return make(Category.Pair, ranks);
  return make(Category.HighCard, values);
}

/**
 * La hauteur d'une quinte, ou 0.
 *
 * L'as compte pour un dans la quinte A-2-3-4-5, qui est la plus BASSE : c'est le
 * seul endroit du poker où l'as n'est pas la carte la plus forte, et l'oublier
 * fait perdre une main que le joueur croyait gagnée.
 */
function straightTop(sortedDesc: number[]): number {
  const unique = [...new Set(sortedDesc)];
  if (unique.length < 5) return 0;

  for (let i = 0; i + 4 < unique.length; i++) {
    if (unique[i] - unique[i + 4] === 4) return unique[i];
  }
  // La roue : A 5 4 3 2, dont la hauteur est le 5.
  if (unique.includes(14) && [5, 4, 3, 2].every((v) => unique.includes(v))) return 5;
  return 0;
}

/** Le nom d'une main, en français, pour l'abattage. */
export function describe(hand: HandScore): string {
  const name = (v: number) =>
    ({ 14: 'as', 13: 'rois', 12: 'dames', 11: 'valets', 10: 'dix' } as Record<number, string>)[v]
    ?? String(v);

  switch (hand.category) {
    case Category.StraightFlush:
      return hand.kickers[0] === 14 ? 'Quinte flush royale' : 'Quinte flush';
    case Category.FourOfAKind:  return `Carré de ${name(hand.kickers[0])}`;
    case Category.FullHouse:    return `Full aux ${name(hand.kickers[0])} par les ${name(hand.kickers[1])}`;
    case Category.Flush:        return 'Couleur';
    case Category.Straight:     return 'Quinte';
    case Category.ThreeOfAKind: return `Brelan de ${name(hand.kickers[0])}`;
    case Category.TwoPair:      return `Deux paires, ${name(hand.kickers[0])} et ${name(hand.kickers[1])}`;
    case Category.Pair:         return `Paire de ${name(hand.kickers[0])}`;
    default:                    return `Hauteur ${name(hand.kickers[0])}`;
  }
}
