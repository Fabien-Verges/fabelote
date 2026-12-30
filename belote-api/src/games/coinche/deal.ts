// ── Une donne de coinche ─────────────────────────────────────────────────────
// Machine à états d'une main : distribution, enchères, jeu, décompte. Mute la
// donne en place et renvoie les événements dont les clients ont besoin pour
// animer. Aucune horloge ici : les minuteries appartiennent au moteur.
//
// Ce qui change par rapport à la belote, et qui justifie un fichier à part :
// pas de carte retournée, une distribution 3-3-2 en une fois, et une enchère
// montante où l'on annonce un nombre — avec la coinche, qui est le seul moment
// d'un jeu de plis où l'on parie contre l'adversaire plutôt que sur ses cartes.

import { Card, CardId, Suit, nextSeatOf } from '../shared/deck32';
import { Atout, BELOTE_POINTS, atoutLabel, isTrump } from './cards';
import { Trick, beloteHolder, currentWinner, isBeloteCard, legalMoves, trickPoints } from './rules';
import {
  CAPOT_VALUE, CONTRACT_VALUES, DealScore, Multiplier, scoreDeal,
} from './scoring';

export type DealPhase =
  | 'dealing'    // 3 + 3 + 2 à chacun
  | 'bidding'    // annoncer, passer, coincher
  | 'playing'
  | 'trickEnd'   // la pause pendant laquelle le pli est ramassé
  | 'scored';    // donne finie, récap à l'écran

export type BidAction = 'pass' | 'bid' | 'coinche' | 'surcoinche';

export interface Bid {
  seat:   number;
  action: BidAction;
  value?: number;
  atout?: Atout;
}

export interface GameEvent {
  t: string;
  [key: string]: unknown;
}

export interface Deal {
  phase:  DealPhase;
  dealer: number;

  /** SERVER-ONLY — ne jamais sérialiser vers le fil, ne jamais poser sur une vue. */
  hands: Card[][];
  /** SERVER-ONLY — les mains telles que distribuées, pour la détection de belote. */
  originalHands: Card[][];

  bids: Bid[];
  /** Le meilleur contrat sur la table, null tant que personne n'a parlé. */
  contract:   number | null;
  atout:      Atout | null;
  taker:      number | null;
  multiplier: Multiplier;
  /** Passes consécutives. Trois après une annonce ferment les enchères. */
  passes:     number;
  /** Le preneur a été coinché et doit dire s'il surcoinche. */
  awaitingSurcoinche: boolean;

  turn:   number;
  /** Incrémenté à chaque changement de main. Garde contre les double-taps. */
  turnId: number;

  trick:  Trick;
  tricks: Trick[];

  beloteSeat:  number | null;
  beloteShown: 0 | 1 | 2;

  score: DealScore | null;
}

export type PlayResult =
  | { ok: true; events: GameEvent[]; redeal?: boolean }
  | { ok: false; error: string };

/** Les cartes partent trois, puis trois, puis deux. */
const PACKETS = [3, 3, 2];
const SEATS = 4;

/**
 * Étale une donne à partir d'un paquet déjà coupé. Le paquet n'est PAS mélangé
 * ici : on mélange une fois par partie, et chaque donne suivante repart des
 * cartes telles qu'elles ont été ramassées, coupées par le joueur à droite du
 * donneur.
 */
export function createDeal(
  dealer: number,
  deck: Card[],
  /** Null à la donne d'ouverture : un paquet fraîchement mélangé ne se coupe pas. */
  cut: { by: number; at: number } | null,
): { deal: Deal; events: GameEvent[] } {
  const hands: Card[][] = [[], [], [], []];

  let index = 0;
  for (const size of PACKETS) {
    let seat = nextSeatOf(dealer, SEATS);
    for (let i = 0; i < SEATS; i++) {
      hands[seat].push(...deck.slice(index, index + size));
      index += size;
      seat = nextSeatOf(seat, SEATS);
    }
  }

  const deal: Deal = {
    phase:  'dealing',
    dealer,
    hands,
    originalHands: hands.map((h) => h.slice()),
    bids: [],
    contract: null,
    atout: null,
    taker: null,
    multiplier: 1,
    passes: 0,
    awaitingSurcoinche: false,
    turn: nextSeatOf(dealer, SEATS),
    turnId: 0,
    trick: { lead: nextSeatOf(dealer, SEATS), cards: [] },
    tricks: [],
    beloteSeat: null,
    beloteShown: 0,
    score: null,
  };

  const events: GameEvent[] = [];
  if (cut) events.push({ t: 'cut', by: cut.by, at: cut.at });
  events.push({ t: 'dealt', packets: PACKETS });

  return { deal, events };
}

export function openBidding(deal: Deal): void {
  deal.phase = 'bidding';
  deal.turn = nextSeatOf(deal.dealer, SEATS);
  deal.turnId++;
}

/** Une annonce est-elle recevable sur la table telle qu'elle est ? */
export function bidIsLegal(deal: Deal, value: number, atout: Atout): boolean {
  if (value !== CAPOT_VALUE && !CONTRACT_VALUES.includes(value as never)) return false;
  if (atout !== 'S' && atout !== 'H' && atout !== 'D' && atout !== 'C'
      && atout !== 'NT' && atout !== 'AT') return false;
  // Strictement supérieur : annoncer le même nombre dans une autre couleur ne
  // départage rien, et laisserait deux joueurs se relancer indéfiniment.
  return deal.contract === null || value > deal.contract;
}

/**
 * Applique une prise de parole. Renvoie `redeal: true` quand les quatre joueurs
 * ont passé d'entrée et que la main doit être jetée.
 */
export function applyBid(
  deal: Deal,
  seat: number,
  action: BidAction,
  value?: number,
  atout?: Atout,
): PlayResult {
  if (deal.phase !== 'bidding') return { ok: false, error: 'Ce n’est pas le moment d’annoncer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };

  const events: GameEvent[] = [];

  // ── Le preneur répond à une coinche ───────────────────────────────────────
  if (deal.awaitingSurcoinche) {
    if (action === 'surcoinche') {
      deal.multiplier = 4;
      deal.bids.push({ seat, action });
      events.push({ t: 'bid', seat, action });
      return { ok: true, events: [...events, ...closeAuction(deal)] };
    }
    if (action === 'pass') {
      deal.bids.push({ seat, action });
      events.push({ t: 'bid', seat, action });
      return { ok: true, events: [...events, ...closeAuction(deal)] };
    }
    return { ok: false, error: 'Tu peux surcoincher ou laisser.' };
  }

  // ── Coincher ──────────────────────────────────────────────────────────────
  if (action === 'coinche') {
    if (deal.contract === null || deal.taker === null) {
      return { ok: false, error: 'Il n’y a rien à coincher.' };
    }
    if (deal.multiplier !== 1) return { ok: false, error: 'C’est déjà coinché.' };
    if (seat % 2 === deal.taker % 2) return { ok: false, error: 'On ne coinche pas son partenaire.' };

    deal.multiplier = 2;
    deal.awaitingSurcoinche = true;
    deal.bids.push({ seat, action });
    // La parole passe au preneur, et à lui seul : c'est son contrat qu'on vient
    // de doubler, c'est à lui de décider s'il le double encore.
    deal.turn = deal.taker;
    deal.turnId++;
    events.push({ t: 'coinche', seat });
    return { ok: true, events };
  }

  if (action === 'surcoinche') return { ok: false, error: 'Personne n’a coinché.' };

  // ── Annoncer ──────────────────────────────────────────────────────────────
  if (action === 'bid') {
    if (value === undefined || atout === undefined) {
      return { ok: false, error: 'Annonce incomplète.' };
    }
    if (!bidIsLegal(deal, value, atout)) {
      return { ok: false, error: 'Il faut annoncer plus haut.' };
    }
    deal.contract = value;
    deal.atout    = atout;
    deal.taker    = seat;
    deal.passes   = 0;
    deal.bids.push({ seat, action, value, atout });
    events.push({ t: 'bid', seat, action, value, atout });
    deal.turn = nextSeatOf(seat, SEATS);
    deal.turnId++;
    return { ok: true, events };
  }

  // ── Passer ────────────────────────────────────────────────────────────────
  deal.passes++;
  deal.bids.push({ seat, action: 'pass' });
  events.push({ t: 'bid', seat, action: 'pass' });
  deal.turnId++;

  // Quatre passes d'entrée : personne n'en veut, on rejette la main.
  if (deal.contract === null && deal.passes >= SEATS) {
    deal.phase = 'dealing';
    return { ok: true, events: [...events, { t: 'redeal' }], redeal: true };
  }

  // Trois passes après une annonce : le contrat est adjugé.
  if (deal.contract !== null && deal.passes >= SEATS - 1) {
    return { ok: true, events: [...events, ...closeAuction(deal)] };
  }

  deal.turn = nextSeatOf(seat, SEATS);
  return { ok: true, events };
}

/** Les enchères sont finies : on distribue la parole et on commence à jouer. */
function closeAuction(deal: Deal): GameEvent[] {
  deal.awaitingSurcoinche = false;
  deal.phase = 'playing';
  deal.turn  = nextSeatOf(deal.dealer, SEATS);
  deal.trick = { lead: deal.turn, cards: [] };
  deal.turnId++;

  // Calculée une fois sur les mains d'origine : les vingt points sont acquis au
  // moment de la prise, personne ne les perd en oubliant de les annoncer.
  deal.beloteSeat = beloteHolder(deal.originalHands, deal.atout!);

  return [{
    t: 'taken',
    seat: deal.taker!,
    atout: deal.atout!,
    contract: deal.contract!,
    multiplier: deal.multiplier,
  }];
}

export function legalFor(deal: Deal, seat: number): Card[] {
  if (deal.phase !== 'playing' || deal.turn !== seat) return [];
  return legalMoves(deal.hands[seat], deal.trick, deal.atout!, seat);
}

export function applyPlay(deal: Deal, seat: number, cardId: CardId): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de jouer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };

  const legal = legalFor(deal, seat);
  const card  = legal.find((c) => c.id === cardId);
  if (!card) return { ok: false, error: 'Cette carte n’est pas jouable.' };

  const atout = deal.atout!;
  const events: GameEvent[] = [];

  deal.hands[seat] = deal.hands[seat].filter((c) => c.id !== cardId);
  deal.trick.cards.push({ seat, card });
  events.push({ t: 'played', seat, card });

  // Belote et rebelote : l'annonce est purement visuelle, les points sont déjà
  // acquis. La deuxième moitié est celle qu'on dit avec un peu de panache.
  if (deal.beloteSeat === seat && isBeloteCard(card, atout) && deal.beloteShown < 2) {
    deal.beloteShown = (deal.beloteShown + 1) as 0 | 1 | 2;
    events.push({ t: 'belote', seat, step: deal.beloteShown });
  }

  if (deal.trick.cards.length < SEATS) {
    deal.turn = nextSeatOf(seat, SEATS);
    deal.turnId++;
    return { ok: true, events };
  }

  const winner = currentWinner(deal.trick, atout).seat;
  deal.trick.winner = winner;
  deal.trick.points = trickPoints(deal.trick, atout);
  deal.phase = 'trickEnd';
  deal.turnId++;

  events.push({
    t: 'trickEnd',
    winner,
    points: deal.trick.points,
    cards: deal.trick.cards.map((t) => ({ seat: t.seat, card: t.card })),
  });

  return { ok: true, events };
}

/** Le pli est ramassé : soit on enchaîne, soit la donne est finie. */
export function afterTrick(deal: Deal): GameEvent[] {
  const done = deal.trick;
  deal.tricks.push(done);
  deal.trick = { lead: done.winner!, cards: [] };

  if (deal.tricks.length < 8) {
    deal.phase = 'playing';
    deal.turn  = done.winner!;
    deal.turnId++;
    return [];
  }

  deal.score = scoreDeal({
    taker:      deal.taker!,
    atout:      deal.atout!,
    contract:   deal.contract!,
    multiplier: deal.multiplier,
    tricks:     deal.tricks,
    beloteSeat: deal.beloteSeat,
  });
  deal.phase = 'scored';
  deal.turnId++;

  return [{ t: 'dealEnd', score: deal.score }];
}

/**
 * Ramasse le paquet pour la donne suivante, pli par pli, comme on le fait à une
 * vraie table. Aucun remélange : c'est la coupe qui rebat les cartes.
 */
export function gatherDeck(deal: Deal): Card[] {
  const deck: Card[] = [];
  for (const trick of deal.tricks) for (const t of trick.cards) deck.push(t.card);
  // Une donne rejetée avant d'avoir été jouée : les mains sont encore entières.
  if (deck.length === 0) for (const hand of deal.originalHands) deck.push(...hand);
  return deck;
}

/** Le libellé d'un contrat, pour les journaux et les bulles. Ex. « 110 à cœur ». */
export function contractLabel(contract: number, atout: Atout): string {
  const what = contract === CAPOT_VALUE ? 'capot' : String(contract);
  return `${what} à ${atoutLabel(atout)}`;
}

export { BELOTE_POINTS, isTrump };
export type { Atout, Suit, Trick };
