// ── Les règles de la coinche ─────────────────────────────────────────────────
// Copie de game/rules.ts, élargie aux deux contrats qui ne sont pas des
// couleurs. legalMoves() reste le cœur du jeu : le bot, la vue envoyée aux
// clients et la validation d'un coup y passent tous.
//
// Pourquoi une copie plutôt qu'un partage : élargir la signature de la belote de
// `trump: Suit` à `atout: Atout` aurait ajouté deux branches à une fonction dont
// le README de la belote déclare l'ordre des branches « non négociable », et
// dont game/knowledge.ts déduit la frontière exacte. Le prix est ~40 lignes en
// double ; ce qu'il achète est qu'une modification ici ne peut pas faire déduire
// un faux au bot de belote.

import { Card, Suit } from '../shared/deck32';
import { Atout, isTrump, strength, team, value } from './cards';

export interface TrickCard {
  seat: number;
  card: Card;
}

export interface Trick {
  lead:    number;
  cards:   TrickCard[];
  winner?: number;
  points?: number;
}

/**
 * Qui tient le pli.
 *
 * Au sans-atout et au tout-atout, seule la couleur demandée compte : une carte
 * d'une autre couleur ne peut jamais remporter le pli. Au tout-atout ce n'est
 * pas un détail d'implémentation — les quatre couleurs sont atout, donc aucune
 * ne coupe les autres, et le pli revient simplement à la plus forte de la
 * couleur demandée, lue dans l'ordre de l'atout.
 */
export function currentWinner(trick: Trick, atout: Atout): TrickCard {
  const led = trick.cards[0].card.suit;

  if (atout === 'NT' || atout === 'AT') {
    const pool = trick.cards.filter((t) => t.card.suit === led);
    return pool.reduce((a, b) => (strength(b.card, atout) > strength(a.card, atout) ? b : a));
  }

  const trumps = trick.cards.filter((t) => t.card.suit === atout);
  const pool   = trumps.length ? trumps : trick.cards.filter((t) => t.card.suit === led);
  return pool.reduce((a, b) => (strength(b.card, atout) > strength(a.card, atout) ? b : a));
}

export function trickPoints(trick: Trick, atout: Atout): number {
  return trick.cards.reduce((sum, t) => sum + value(t.card, atout), 0);
}

/**
 * Les cartes que `seat` a le droit de jouer.
 *
 * Trois familles de contrat, trois régimes :
 *
 *   sans-atout   fournir si on peut, sans obligation de monter ; sinon, tout est
 *                permis. Il n'y a rien avec quoi couper.
 *   tout-atout   fournir si on peut ET monter si on peut : chaque couleur est
 *                atout, donc « à l'atout demandé on monte » vaut partout. Ne pas
 *                pouvoir fournir libère complètement, puisqu'aucune autre
 *                couleur ne remporte le pli.
 *   à la couleur exactement la belote, branches comprises et dans cet ordre.
 *
 * Invariant : ne renvoie jamais un tableau vide.
 */
export function legalMoves(hand: Card[], trick: Trick, atout: Atout, seat: number): Card[] {
  // (A) On entame : rien n'est interdit.
  if (trick.cards.length === 0) return hand;

  const led   = trick.cards[0].card.suit;
  const inLed = hand.filter((c) => c.suit === led);

  if (atout === 'NT') {
    return inLed.length > 0 ? inLed : hand;
  }

  if (atout === 'AT') {
    if (inLed.length === 0) return hand;
    const master = currentWinner(trick, atout);
    const higher = inLed.filter((c) => strength(c, atout) > strength(master.card, atout));
    return higher.length ? higher : inLed;
  }

  // ── Contrat à la couleur : la belote, mot pour mot ─────────────────────────
  const master        = currentWinner(trick, atout);
  const partnerMaster = team(master.seat) === team(seat);
  const myTrumps      = hand.filter((c) => c.suit === atout);

  // (B) Atout demandé. On monte toujours — sur l'adversaire ET sur son propre
  //     partenaire. La seule échappatoire est de ne rien avoir de plus fort, et
  //     n'importe quel atout convient alors. La dispense de la branche (D)
  //     excuse la coupe, jamais la montée à l'atout demandé.
  if (led === atout) {
    if (myTrumps.length === 0) return hand;
    const higher = myTrumps.filter((c) => strength(c, atout) > strength(master.card, atout));
    return higher.length ? higher : myTrumps;
  }

  // (C) Couleur simple demandée et je l'ai → je fournis. Priorité absolue : vrai
  //     même si un adversaire a déjà coupé, vrai même si mon partenaire est
  //     maître. Aucune obligation de monter dans une couleur simple.
  if (inLed.length > 0) return inLed;

  // (D) Je ne peux pas fournir.
  //     Partenaire maître → pas d'obligation de couper : on ne coupe pas
  //     au-dessus de son partenaire.
  if (partnerMaster) return hand;

  if (myTrumps.length === 0) return hand;

  const trumpsInTrick = trick.cards.filter((t) => t.card.suit === atout);
  // Un adversaire est maître avec une carte simple → je coupe, de n'importe quoi.
  if (trumpsInTrick.length === 0) return myTrumps;

  // Un adversaire a déjà coupé → surcouper si je peux, sous-couper sinon.
  const higher = myTrumps.filter((c) => strength(c, atout) > strength(master.card, atout));
  return higher.length ? higher : myTrumps;
}

/**
 * Le siège qui détient Roi ET Dame d'atout, calculé une fois sur les mains
 * telles que distribuées. Les vingt points sont acquis dès la prise — annoncer
 * n'est qu'un événement visuel, personne ne les perd en oubliant de le dire.
 *
 * Rien au sans-atout (aucun atout) ni au tout-atout (quatre paires possibles,
 * ce que les tables de valeurs normalisées ne prévoient pas) : la belote
 * n'existe qu'aux contrats à la couleur.
 */
export function beloteHolder(hands: Card[][], atout: Atout): number | null {
  if (atout === 'NT' || atout === 'AT') return null;
  for (let seat = 0; seat < hands.length; seat++) {
    const hand = hands[seat];
    const hasKing  = hand.some((c) => c.suit === atout && c.rank === 'K');
    const hasQueen = hand.some((c) => c.suit === atout && c.rank === 'Q');
    if (hasKing && hasQueen) return seat;
  }
  return null;
}

/** Vrai quand poser cette carte est l'une des deux annonces belote/rebelote. */
export function isBeloteCard(card: Card, atout: Atout): boolean {
  if (atout === 'NT' || atout === 'AT') return false;
  return card.suit === atout && (card.rank === 'K' || card.rank === 'Q');
}

/** Les couleurs présentes dans une main. Sert au bot et à l'évaluation. */
export function suitsOf(hand: Card[]): Suit[] {
  return [...new Set(hand.map((c) => c.suit))];
}

/** Rappel : `isTrump` vit dans cards.ts, ré-exporté ici pour les appelants. */
export { isTrump };
