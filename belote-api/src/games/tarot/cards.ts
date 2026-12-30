// ── Les 78 cartes du tarot ───────────────────────────────────────────────────
// Un jeu de tarot n'est pas un jeu de 52 avec des cartes en plus, et c'est pour
// ça que rien n'est repris de games/shared/deck52.ts : il a un CAVALIER entre le
// valet et la dame, une cinquième famille de vingt-et-un ATOUTS qui coupe les
// quatre autres, et une carte qui n'appartient à personne — l'EXCUSE.
//
// Trois cartes valent quatre points et demi chacune et décident du contrat : le
// 1 d'atout (« le petit »), le 21 et l'excuse. Ce sont les BOUTS. Ils ne sont
// pas un détail de barème : le nombre de bouts que le preneur ramasse change le
// nombre de points dont il a besoin, de 56 à 36. Une chute à 40 points peut donc
// être une réussite ou un échec selon qu'on tenait le petit.
//
// Les valeurs sont écrites en DEMI-POINTS entiers. Le tarot compte en 0,5 — un
// roi vaut 4,5 — et additionner des flottants sur soixante-dix-huit cartes est
// la meilleure façon de finir avec 90,999999. Le total du paquet fait donc 182
// ici, soit 91 points.

import { shuffle } from '../shared/card';

export type TarotSuit = 'S' | 'H' | 'D' | 'C';
export const SUITS: readonly TarotSuit[] = ['S', 'H', 'D', 'C'];

export const SUIT_LABEL: Record<TarotSuit, string> = {
  S: 'Pique', H: 'Cœur', D: 'Carreau', C: 'Trèfle',
};

/** Les quatorze hauteurs d'une couleur, du plus faible au plus fort. */
export type SuitRank =
  | '1' | '2' | '3' | '4' | '5' | '6' | '7'
  | '8' | '9' | '10' | 'V' | 'C' | 'D' | 'R';

export const SUIT_RANKS: readonly SuitRank[] =
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'V', 'C', 'D', 'R'];

export const RANK_LABEL: Record<SuitRank, string> = {
  '1': 'As', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7',
  '8': '8', '9': '9', '10': '10', V: 'Valet', C: 'Cavalier', D: 'Dame', R: 'Roi',
};

/**
 * Une carte.
 *
 * `kind` plutôt qu'une couleur élargie à cinq valeurs : l'excuse n'est ni une
 * couleur ni un atout, elle ne prend jamais un pli et elle rentre chez son
 * propriétaire. Lui donner une fausse couleur pour arrondir le type aurait mis
 * ce cas particulier dans chaque comparaison au lieu d'un seul endroit.
 */
export interface TarotCard {
  /** 'S1', 'H10', 'DV', 'CR', 'A21', 'EX'. Couleur d'abord : 'CD' est la dame
   *  de trèfle, et non « carreau quelque chose ». */
  id:    string;
  kind:  'suit' | 'atout' | 'excuse';
  suit:  TarotSuit | null;
  rank:  SuitRank | null;
  /** 1 à 21 pour un atout, sinon null. */
  atout: number | null;
}

export function suitCard(suit: TarotSuit, rank: SuitRank): TarotCard {
  return { id: `${suit}${rank}`, kind: 'suit', suit, rank, atout: null };
}

export function atoutCard(n: number): TarotCard {
  return { id: `A${n}`, kind: 'atout', suit: null, rank: null, atout: n };
}

export const EXCUSE: TarotCard = { id: 'EX', kind: 'excuse', suit: null, rank: null, atout: null };

export function parseCard(id: string): TarotCard | null {
  if (id === 'EX') return EXCUSE;
  if (id.startsWith('A')) {
    const n = Number(id.slice(1));
    return Number.isInteger(n) && n >= 1 && n <= 21 ? atoutCard(n) : null;
  }
  const suit = id.slice(0, 1) as TarotSuit;
  const rank = id.slice(1) as SuitRank;
  if (!SUITS.includes(suit) || !SUIT_RANKS.includes(rank)) return null;
  return suitCard(suit, rank);
}

/** Les 78 cartes, dans l'ordre du paquet. Personne ne joue dans celui-ci. */
export function buildDeck78(): TarotCard[] {
  const deck: TarotCard[] = [];
  for (const suit of SUITS) for (const rank of SUIT_RANKS) deck.push(suitCard(suit, rank));
  for (let n = 1; n <= 21; n++) deck.push(atoutCard(n));
  deck.push(EXCUSE);
  return deck;
}

export { shuffle };

// ── Ce qu'une carte vaut, et ce qu'elle bat ─────────────────────────────────

/** La valeur d'une carte, EN DEMI-POINTS. Le paquet entier fait 182. */
export function halfValue(card: TarotCard): number {
  if (card.kind === 'excuse') return 9;
  if (card.kind === 'atout') return card.atout === 1 || card.atout === 21 ? 9 : 1;
  switch (card.rank) {
    case 'R': return 9;
    case 'D': return 7;
    case 'C': return 5;
    case 'V': return 3;
    default:  return 1;
  }
}

export function halfTotal(cards: readonly TarotCard[]): number {
  return cards.reduce((sum, c) => sum + halfValue(c), 0);
}

/** Les demi-points d'un tas, écrits comme on les dit : « 43,5 ». */
export function formatPoints(half: number): string {
  return (half / 2).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
}

/** Un bout : le petit, le 21, l'excuse. Trois cartes, et tout le barème. */
export function isBout(card: TarotCard): boolean {
  return card.kind === 'excuse' || card.atout === 1 || card.atout === 21;
}

export function countBouts(cards: readonly TarotCard[]): number {
  return cards.filter(isBout).length;
}

/**
 * La force d'une carte DANS SA FAMILLE, pour départager un pli.
 *
 * Ne compare que des cartes comparables — deux atouts, ou deux cartes de la
 * même couleur. Comparer un atout à un trèfle n'a pas de sens ici : c'est le
 * pli qui sait laquelle des deux familles l'emporte, pas la carte.
 */
export function strength(card: TarotCard): number {
  if (card.kind === 'atout') return card.atout!;
  return SUIT_RANKS.indexOf(card.rank!);
}

/** Trier une main comme on la range : couleurs, puis atouts, puis l'excuse. */
export function sortHand(cards: readonly TarotCard[]): TarotCard[] {
  const order = (c: TarotCard) => (c.kind === 'excuse' ? 5 : c.kind === 'atout' ? 4 : SUITS.indexOf(c.suit!));
  return cards.slice().sort((a, b) => order(a) - order(b) || strength(a) - strength(b));
}
