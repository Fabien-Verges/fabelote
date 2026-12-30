// ── Le bot de coinche ────────────────────────────────────────────────────────
// Correct sans être fort, et surtout REMPLAÇABLE : les stratégies vivent dans
// une table indexée par version, et en choisir une autre est une entrée de plus
// plus une variable d'environnement. C'est le dispositif par lequel botversus
// oppose déjà, du côté belote, le bot courant à une version gelée — une v2 de
// coinche pourra donc être mesurée contre celle-ci le jour où elle arrive, sans
// toucher à une seule signature.
//
// Ce qu'il sait faire : estimer ce que vaut une main sur chaque contrat, ne pas
// annoncer ce qu'il ne fera pas, charger son partenaire quand il est maître,
// prendre quand c'est bon marché, et se défausser de ce qui ne vaut rien. Ce
// qu'il ne sait pas faire : compter les cartes tombées, lire les signaux du
// partenaire, ou choisir entre deux entames pour préparer la suivante.

import { Card, Suit, SUITS } from '../shared/deck32';
import { Atout, isTrump, strength, value } from './cards';
import { Trick, currentWinner, legalMoves } from './rules';
import { CAPOT_VALUE, CONTRACT_VALUES, DEAL_POINTS_TOTAL } from './scoring';

/**
 * Points gardés en réserve. Généreux à dessein, pour deux raisons.
 *
 * Chuter offre 162 + le contrat à l'adversaire, soit presque trois fois ce que
 * remplir rapporte : annoncer un cran sous ce qu'on espère est le pari rentable.
 *
 * Et sur quatre joueurs, c'est la plus OPTIMISTE des quatre évaluations qui
 * emporte le contrat — la malédiction du vainqueur. Le preneur est donc, par
 * construction, celui qui s'est le plus trompé dans le bon sens.
 *
 * Balayé sur 4 000 donnes (redonnes · remplis · contrat moyen) :
 *
 *     12    0,2 %   67,8 %   101,5      trop gourmand, une donne sur trois chute
 *     18    3,3 %   75,8 %    96,3      ← retenu
 *     24   10,8 %   82,0 %    92,9      on jette une main sur dix pour rien
 *     30   27,4 %   87,8 %    91,0      le bot n'ose plus
 */
const MARGIN = 18;

export interface BidChoice {
  action: 'pass' | 'bid';
  value?: number;
  atout?: Atout;
}

export interface BidContext {
  hand:      Card[];
  /** Le meilleur contrat sur la table, null si personne n'a parlé. */
  contract:  number | null;
  /** Le preneur actuel, pour ne pas surenchérir bêtement sur son partenaire. */
  taker:     number | null;
  seat:      number;
  /** Sans-atout et tout-atout sont-ils autorisés à cette table ? */
  noTrump:   boolean;
}

export interface PlayContext {
  hand:   Card[];
  legal:  Card[];
  trick:  Trick;
  atout:  Atout;
  seat:   number;
  taker:  number;
  trickNumber: number;
}

export interface CoincheBot {
  chooseBid(ctx: BidContext): BidChoice;
  chooseCard(ctx: PlayContext): Card;
  /** Coincher un contrat adverse. Rare et prudent : voir plus bas. */
  shouldCoinche(ctx: BidContext & { contract: number; atout: Atout }): boolean;
}

// ── Estimation d'une main ────────────────────────────────────────────────────

/**
 * Ce qu'un joueur peut espérer ramasser lui-même sur un contrat donné. Ce n'est
 * pas une somme de points de cartes : c'est une somme de points PONDÉRÉE par la
 * chance de les tenir jusqu'au bout. Un dix sec ne rapporte presque jamais ses
 * dix points ; le valet d'atout les rapporte presque toujours.
 */
export function evaluate(hand: Card[], atout: Atout): number {
  const trumps = hand.filter((c) => isTrump(c, atout));
  let points = 0;

  for (const card of hand) {
    const v = value(card, atout);
    if (v === 0) continue;

    if (isTrump(card, atout)) {
      // Au tout-atout « atout » veut dire les quatre couleurs : la longueur qui
      // compte est celle de la couleur de la carte, pas des trente-deux.
      const length = atout === 'AT'
        ? hand.filter((c) => c.suit === card.suit).length
        : trumps.length;
      points += v * trumpOdds(card, length);
      continue;
    }

    const inSuit = hand.filter((c) => c.suit === card.suit);
    points += v * plainOdds(card, inSuit);
  }

  // Une couleur absente est une couleur qu'on coupe — mais SEULEMENT à un
  // contrat à la couleur. Au tout-atout on ne coupe jamais : les quatre
  // couleurs sont atout, donc aucune n'en coupe une autre, et une chicane n'y
  // vaut rigoureusement rien. Au sans-atout non plus, faute d'atout.
  //
  // C'est le défaut qui faisait choisir le tout-atout trois fois sur quatre :
  // `trumps` y contient la main entière, donc le seuil de trois atouts était
  // toujours franchi et la prime de coupe tombait sur chaque chicane.
  const suitContract = atout !== 'NT' && atout !== 'AT';
  if (suitContract && trumps.length >= 3) {
    for (const suit of SUITS) {
      if (suit === atout) continue;
      const count = hand.filter((c) => c.suit === suit).length;
      if (count === 0) points += 9;
      else if (count === 1) points += 4;
    }
  }

  // La longueur d'atout est ce qui fait tenir un contrat à la couleur : avec
  // cinq atouts on en sort deux à l'adversaire et le reste passe.
  if (suitContract && trumps.length >= 4) points += (trumps.length - 3) * 7;

  // Le dix de der revient à qui tient encore de quoi prendre le dernier pli.
  if (suitContract && trumps.some((c) => c.rank === 'J')) points += 7;
  else if (atout === 'AT' && trumps.filter((c) => c.rank === 'J').length >= 2) points += 5;
  else if (atout === 'NT' && hand.filter((c) => c.rank === 'A').length >= 3) points += 5;

  return points;
}

/** Chance de conserver un atout gagnant, selon sa force et la longueur qui l'escorte. */
function trumpOdds(card: Card, trumpCount: number): number {
  const escort = Math.min(trumpCount, 5) / 5;          // 0 → 1
  switch (card.rank) {
    case 'J': return 1;
    case '9': return 0.55 + 0.35 * escort;
    case 'A': return 0.35 + 0.35 * escort;
    case 'T': return 0.25 + 0.35 * escort;
    default:  return 0.15 * escort;
  }
}

/** Idem dans une couleur simple, où seule la hauteur protège. */
function plainOdds(card: Card, inSuit: Card[]): number {
  const hasAce = inSuit.some((c) => c.rank === 'A');
  switch (card.rank) {
    case 'A': return 0.78;
    // Un dix escorté de son as passe presque toujours ; sec, il se fait manger.
    case 'T': return hasAce ? 0.62 : inSuit.length >= 3 ? 0.30 : 0.12;
    case 'K': return hasAce || inSuit.length >= 3 ? 0.22 : 0.10;
    default:  return 0.10;
  }
}

/**
 * Ce que le CAMP preneur ramassera, partenaire compris.
 *
 * Les deux constantes ne sont pas devinées, elles sont mesurées : 4 000 donnes
 * où la meilleure main de la table prend d'office et où les quatre sièges
 * jouent avec ce bot donnent au preneur 116,6 points en moyenne (médiane 118,
 * p10 80, p90 151), pour une évaluation brute médiane de 57. D'où la droite
 * ci-dessous, qui recale 57 sur 116.
 *
 * Refaire la mesure après toute retouche de `evaluate` : la droite décrit CE
 * barème-là. src/dev/coincheplay.ts la surveille de loin, en imprimant le
 * contrat moyen et le taux de réussite.
 */
const BASE  = 30;
const SLOPE = 1.5;

function expected(hand: Card[], atout: Atout): number {
  return BASE + evaluate(hand, atout) * SLOPE;
}

// ── v1 ───────────────────────────────────────────────────────────────────────

const v1: CoincheBot = {
  chooseBid(ctx) {
    const options: Atout[] = ctx.noTrump
      ? [...SUITS, 'NT', 'AT']
      : [...SUITS];

    let best: { atout: Atout; points: number } | null = null;
    for (const atout of options) {
      const points = expected(ctx.hand, atout);
      if (!best || points > best.points) best = { atout, points };
    }
    if (!best) return { action: 'pass' };

    // Arrondi au palier atteignable, avec une marge de sécurité : annoncer 110
    // en espérant 112 est la façon la plus courante de chuter, mais arrondir
    // toujours vers le bas revenait à ne jamais dépasser 80.
    const wanted = Math.floor((best.points - MARGIN) / 10) * 10;
    const floor  = ctx.contract === null ? 80 : ctx.contract + 10;

    if (wanted < floor || floor > 160) return { action: 'pass' };

    // Surenchérir sur son propre partenaire lui coûte son contrat pour rien.
    if (ctx.taker !== null && ctx.taker % 2 === ctx.seat % 2) return { action: 'pass' };

    const target = Math.max(floor, Math.min(wanted, 160));
    if (!CONTRACT_VALUES.includes(target as never)) return { action: 'pass' };

    return { action: 'bid', value: target, atout: best.atout };
  },

  /**
   * Coincher demande d'être sûr que l'adversaire chute, et un bot ne l'est
   * jamais. Il ne le fait donc que sur un contrat élevé qu'il peut à lui seul
   * faire tomber — ce qui est rare, et c'est très bien : une coinche à tort
   * double les points de l'adversaire.
   */
  shouldCoinche(ctx) {
    if (ctx.contract < 120) return false;
    const mine = evaluate(ctx.hand, ctx.atout);
    // À moi seul j'ai de quoi lui prendre ce qu'il lui manque.
    return mine >= 162 - ctx.contract + 25;
  },

  chooseCard(ctx) {
    const { legal, trick, atout, seat, trickNumber, hand } = ctx;
    if (legal.length === 1) return legal[0];

    // ── J'entame ────────────────────────────────────────────────────────────
    if (trick.cards.length === 0) {
      const iTook = seat % 2 === ctx.taker % 2;

      // Preneur : on tire les atouts tant qu'on tient le dessus, pour que les
      // as des couleurs simples passent ensuite sans se faire couper.
      if (iTook && atout !== 'NT' && trickNumber < 4) {
        const myTrumps = legal.filter((c) => isTrump(c, atout));
        const boss = myTrumps.filter((c) => c.rank === 'J' || c.rank === '9');
        if (boss.length > 0) return strongest(boss, atout);
      }

      // Sinon, un as de couleur simple : il ne sera jamais plus sûr qu'au début.
      const aces = legal.filter((c) => !isTrump(c, atout) && c.rank === 'A');
      if (aces.length > 0) return aces[0];

      return weakest(legal, atout);
    }

    // ── Je suis, ou je coupe ────────────────────────────────────────────────
    const master = currentWinner(trick, atout);
    const partnerMaster = master.seat % 2 === seat % 2;
    const pot = trick.cards.reduce((s, t) => s + value(t.card, atout), 0);

    if (partnerMaster) {
      const last = trick.cards.length === 3;
      // Charger son partenaire : le pli est à lui, autant qu'il rapporte. Mais
      // seulement quand plus personne ne peut le lui prendre, ou que le pli vaut
      // déjà la peine de risquer un dix.
      if (last || pot >= 10) return richest(legal, atout);
      return weakest(legal, atout);
    }

    // Prendre si je peux, au meilleur marché.
    const winners = legal.filter((c) => beats(c, master.card, trick, atout));
    if (winners.length > 0) {
      const cheap = winners.filter((c) => value(c, atout) <= 4);
      const pick = cheap.length > 0 ? cheap : winners;
      // Un gros pli mérite une grosse carte ; un pli vide se prend petit.
      return pot >= 15 ? strongest(pick, atout) : weakest(pick, atout);
    }

    // Rien à faire : on jette ce qui coûte le moins, en gardant une couleur où
    // l'on est encore maître plutôt que de la brader.
    return cheapestDiscard(legal, hand, atout);
  },
};

// ── Petits outils ────────────────────────────────────────────────────────────

function strongest(cards: Card[], atout: Atout): Card {
  return cards.reduce((a, b) => (strength(b, atout) > strength(a, atout) ? b : a));
}

function weakest(cards: Card[], atout: Atout): Card {
  return cards.reduce((a, b) => (strength(b, atout) < strength(a, atout) ? b : a));
}

function richest(cards: Card[], atout: Atout): Card {
  return cards.reduce((a, b) => (value(b, atout) > value(a, atout) ? b : a));
}

/** La carte qui bat celle du maître, en tenant compte de la coupe. */
function beats(card: Card, best: Card, trick: Trick, atout: Atout): boolean {
  const led = trick.cards[0].card.suit;
  if (atout === 'NT' || atout === 'AT') {
    // Aucune couleur n'en coupe une autre : seule celle demandée peut prendre.
    if (card.suit !== led) return false;
    return strength(card, atout) > strength(best, atout);
  }
  const cardTrump = card.suit === atout;
  const bestTrump = best.suit === atout;
  if (cardTrump && !bestTrump) return true;
  if (!cardTrump && bestTrump) return false;
  if (!cardTrump && card.suit !== led) return false;
  return strength(card, atout) > strength(best, atout);
}

/**
 * Se défausser au moindre coût. À valeur égale on lâche la couleur la plus
 * courte : garder deux cartes d'une couleur où l'on n'a rien à faire n'apporte
 * rien, alors qu'une longueur peut encore s'affranchir.
 */
function cheapestDiscard(legal: Card[], hand: Card[], atout: Atout): Card {
  const lengths = new Map<Suit, number>();
  for (const suit of SUITS) lengths.set(suit, hand.filter((c) => c.suit === suit).length);

  return legal.reduce((a, b) => {
    const va = value(a, atout);
    const vb = value(b, atout);
    if (va !== vb) return vb < va ? b : a;
    const la = lengths.get(a.suit) ?? 0;
    const lb = lengths.get(b.suit) ?? 0;
    if (la !== lb) return lb < la ? b : a;
    return strength(b, atout) < strength(a, atout) ? b : a;
  });
}

// ── Le registre ──────────────────────────────────────────────────────────────

export const BOTS: Record<string, CoincheBot> = { v1 };

/** La stratégie en vigueur. COINCHE_BOT=v2 suffira à mesurer la suivante. */
export function coincheBot(): CoincheBot {
  return BOTS[process.env.COINCHE_BOT ?? 'v1'] ?? v1;
}

export { legalMoves };
export type { Card };
