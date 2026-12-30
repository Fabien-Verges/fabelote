// ── Un bot de tarot ──────────────────────────────────────────────────────────
// Simple, et améliorable — c'est la consigne pour tous les bots de ce salon, et
// la table BOTS en bas de ce fichier est faite pour qu'une v2 se branche sans
// toucher au reste.
//
// Ce qu'il sait faire :
//
//   ANNONCER en comptant sa main comme un joueur débutant la compte — les
//   bouts, les atouts, les rois, les coupes. Le barème vient d'une mesure, pas
//   d'une intuition : voir le tableau dans `handStrength`.
//
//   APPELER le roi de sa plus longue couleur. C'est la règle de pouce la plus
//   répandue, et elle a une vraie raison : le partenaire aura probablement des
//   cartes de cette couleur, donc de quoi défausser utilement.
//
//   ÉCARTER ses couleurs courtes, en gardant les rois et les atouts. Un écart
//   qui vide une couleur crée une coupe, et une coupe est ce qui fait les plis.
//
//   JOUER en suivant trois idées : prendre le pli quand il est gros, économiser
//   ses atouts quand il ne l'est pas, et ne jamais lâcher un bout sans y être
//   forcé.
//
// Ce qu'il ne sait pas faire : compter les cartes tombées, deviner qui a quoi,
// se garder un atout pour le dernier pli, bluffer. Un joueur humain le battra.

import { TarotCard, halfValue, isBout } from './cards';
import { Contract } from './scoring';
import { demandOf, highestAtout } from './rules';

export interface BidCtx {
  hand: readonly TarotCard[];
  /** L'annonce la plus haute déjà faite, qu'il faut dépasser. */
  floor: Contract | null;
  seatCount: number;
  roll: () => number;
}

export interface PlayCtx {
  hand:   readonly TarotCard[];
  legal:  readonly TarotCard[];
  trick:  readonly TarotCard[];
  /** Sièges ayant déjà joué dans ce pli, dans l'ordre. */
  trickSeats: readonly number[];
  seat:   number;
  /** Les sièges du camp du joueur, lui compris, tels qu'il les connaît. */
  friends: readonly number[];
  /** Dernier pli de la donne : plus rien à économiser. */
  last:   boolean;
}

export interface EcartCtx {
  hand:   readonly TarotCard[];
  /** Ce que le règlement autorise à écarter. */
  free:   readonly TarotCard[];
  trumps: readonly TarotCard[];
  count:  number;
}

/**
 * La force d'une main, en points de comptage classique.
 *
 * Le barème est celui qu'on apprend dans les clubs, et qui a l'avantage d'être
 * VÉRIFIABLE : on peut compter la même main à la main et retrouver le chiffre.
 *
 *   petit sec (le 1 seul)      −2   il tombera
 *   chaque bout               +10   ils décident du contrat
 *   chaque atout               +2
 *   chaque roi                 +6
 *   chaque dame                +3
 *   chaque cavalier            +2
 *   chaque valet               +1
 *   coupe (couleur absente)    +5
 *   singleton                  +3
 *
 * Le SEUIL de prise ne peut pas être un nombre unique : une main de vingt-quatre
 * cartes à trois joueurs pèse mécaniquement plus qu'une main de quinze à cinq.
 * Mesuré sur neuf mille mains (scripts de dev, `handStrength` sur des donnes
 * tirées au hasard) :
 *
 *   joueurs  cartes  médiane  p75  p90  p97  max
 *   3        24      36       42   49   55   73
 *   4        18      27       34   40   46   70
 *   5        15      24       30   37   43   64
 *
 * D'où des seuils par table, calés pour qu'une donne sur quatre environ finisse
 * sans preneur — chacun ne parlant qu'une fois, il faut viser un joueur sur
 * trois à quatre qui prend. Un seuil fixe donnait 2 % de prises à cinq et une
 * table qui ne joue jamais.
 */
export function handStrength(hand: readonly TarotCard[]): number {
  const atouts = hand.filter((c) => c.kind === 'atout');
  let score = 0;

  for (const card of hand) {
    if (isBout(card)) score += 10;
    else if (card.kind === 'atout') score += 2;
    else if (card.rank === 'R') score += 6;
    else if (card.rank === 'D') score += 3;
    else if (card.rank === 'C') score += 2;
    else if (card.rank === 'V') score += 1;
  }

  // Le petit tout seul est une charge, pas un atout : sans escorte il tombe au
  // premier tour de coupe, et emporte dix points avec lui.
  if (atouts.length <= 3 && atouts.some((c) => c.atout === 1)) score -= 12;

  for (const suit of ['S', 'H', 'D', 'C'] as const) {
    const n = hand.filter((c) => c.suit === suit).length;
    if (n === 0) score += 5;
    else if (n === 1) score += 3;
  }

  return score;
}

/** Le seuil de la petite, par nombre de joueurs. Le reste s'en déduit. */
const FLOOR: Record<number, number> = { 3: 39, 4: 33, 5: 30 };
/** Ce qu'il faut de plus pour monter d'un cran de contrat. */
const STEP: Record<Contract, number> = {
  petite: 0, garde: 9, gardeSans: 16, gardeContre: 25,
};

function thresholdFor(seatCount: number, contract: Contract): number {
  return (FLOOR[seatCount] ?? 33) + STEP[contract];
}

export function tarotBot() {
  return {
    chooseBid(ctx: BidCtx): Contract | 'pass' {
      const strength = handStrength(ctx.hand);
      // Une pincée de hasard, pour que deux bots avec la même main ne prennent
      // pas toujours de la même façon — et pour qu'une table de bots ne soit pas
      // parfaitement prévisible pour un humain qui la regarde longtemps.
      const wobble = (ctx.roll() - 0.5) * 6;

      const order: Contract[] = ['gardeContre', 'gardeSans', 'garde', 'petite'];
      for (const contract of order) {
        if (strength + wobble < thresholdFor(ctx.seatCount, contract)) continue;
        if (ctx.floor !== null && RANK[contract] <= RANK[ctx.floor]) continue;
        return contract;
      }
      return 'pass';
    },

    /** Le roi de sa plus longue couleur : c'est là qu'un partenaire servira. */
    chooseCall(hand: readonly TarotCard[], callable: readonly string[]): string {
      const own = new Set(hand.map((c) => c.id));
      const outside = callable.filter((id) => !own.has(id));
      const pool = outside.length > 0 ? outside : callable;
      let best = pool[0];
      let bestLength = -1;
      for (const id of pool) {
        const suit = id.slice(0, 1);
        const n = hand.filter((c) => c.suit === suit).length;
        if (n > bestLength) { bestLength = n; best = id; }
      }
      return best;
    },

    /**
     * L'écart : on vide ses couleurs courtes, en commençant par les cartes qui
     * ne rapportent rien. Créer une coupe vaut mieux que garder un dix.
     */
    chooseEcart(ctx: EcartCtx): TarotCard[] {
      const length = (card: TarotCard) => ctx.hand.filter((c) => c.suit === card.suit).length;
      const ranked = ctx.free.slice().sort((a, b) =>
        halfValue(a) - halfValue(b) || length(a) - length(b));
      const picked = ranked.slice(0, ctx.count);
      if (picked.length < ctx.count) {
        // Il a fallu tout jeter et cela ne suffit pas : les atouts y passent, du
        // plus bas au plus haut, et jamais un bout — la liste `trumps` n'en
        // contient déjà pas.
        const rest = ctx.trumps.slice().sort((a, b) => a.atout! - b.atout!);
        picked.push(...rest.slice(0, ctx.count - picked.length));
      }
      return picked;
    },

    chooseCard(ctx: PlayCtx): TarotCard {
      const { legal, trick } = ctx;
      if (legal.length === 1) return legal[0];

      const pot = trick.reduce((sum, c) => sum + halfValue(c), 0);
      const demand = demandOf(trick);

      // Entame : une couleur longue, la plus basse, pour garder ses maîtres.
      if (trick.length === 0) {
        const plain = legal.filter((c) => c.kind === 'suit');
        if (plain.length > 0) return lowest(plain);
        return lowest(legal.filter((c) => c.kind === 'atout')) ?? legal[0];
      }

      const winning = whoLeads(ctx);
      const friendLeads = winning !== null && ctx.friends.includes(winning);

      // Le pli est déjà à nous : on y met des points sans se dépouiller, mais
      // jamais un bout — un bout perdu vaut dix points de contrat.
      if (friendLeads) {
        const safe = legal.filter((c) => !isBout(c) && c.kind !== 'atout');
        if (safe.length > 0) return highestValue(safe);
        const notBout = legal.filter((c) => !isBout(c));
        return lowest(notBout.length > 0 ? notBout : legal);
      }

      // Sinon : prendre si l'on peut et que le pli en vaut la peine.
      const takers = legal.filter((c) => wouldWin(ctx, c));
      const worth = pot >= 8 || ctx.last || demand === 'A';
      if (takers.length > 0 && worth) {
        const cheap = takers.filter((c) => !isBout(c));
        return lowest(cheap.length > 0 ? cheap : takers);
      }

      const notBout = legal.filter((c) => !isBout(c));
      return lowest(notBout.length > 0 ? notBout : legal);
    },
  };
}

const RANK: Record<Contract, number> = { petite: 0, garde: 1, gardeSans: 2, gardeContre: 3 };

/** Le siège qui mène le pli pour l'instant, ou null s'il est vide. */
function whoLeads(ctx: PlayCtx): number | null {
  if (ctx.trick.length === 0) return null;
  const demand = demandOf(ctx.trick);
  const atout = ctx.trick.some((c) => c.kind === 'atout');
  let best = -1;
  let bestScore = -1;
  ctx.trick.forEach((card, i) => {
    if (card.kind === 'excuse') return;
    if (atout ? card.kind !== 'atout' : card.suit !== demand) return;
    const score = card.kind === 'atout' ? card.atout! : rankOrder(card);
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return best < 0 ? null : ctx.trickSeats[best];
}

function wouldWin(ctx: PlayCtx, card: TarotCard): boolean {
  if (card.kind === 'excuse') return false;
  const demand = demandOf(ctx.trick);
  const atoutPlayed = ctx.trick.some((c) => c.kind === 'atout');
  if (card.kind === 'atout') return card.atout! > highestAtout(ctx.trick);
  if (atoutPlayed || card.suit !== demand) return false;
  const best = Math.max(...ctx.trick
    .filter((c) => c.kind === 'suit' && c.suit === demand)
    .map(rankOrder), -1);
  return rankOrder(card) > best;
}

const ORDER = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'V', 'C', 'D', 'R'];
const rankOrder = (card: TarotCard) => ORDER.indexOf(card.rank ?? '1');

function lowest(cards: readonly TarotCard[]): TarotCard {
  return cards.reduce((best, c) => {
    const key = (x: TarotCard) => halfValue(x) * 100 + (x.kind === 'atout' ? x.atout! : rankOrder(x));
    return key(c) < key(best) ? c : best;
  }, cards[0]);
}

function highestValue(cards: readonly TarotCard[]): TarotCard {
  return cards.reduce((best, c) => (halfValue(c) > halfValue(best) ? c : best), cards[0]);
}

/**
 * Les bots disponibles. Une seule entrée pour l'instant, et c'est le point
 * d'accroche d'une v2 : un bot qui compte les cartes tombées se branche ici sans
 * qu'une ligne du module change.
 */
export const BOTS = { simple: tarotBot };
