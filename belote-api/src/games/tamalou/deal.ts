// ── Une manche de tamalou ────────────────────────────────────────────────────
// Un jeu de MÉMOIRE. Chacun a quatre cartes posées face cachée devant lui, il en
// a vu deux au début, et il doit se rappeler du reste.
//
// C'est ce qui en fait le premier jeu du salon où deux joueurs assis à la même
// table ne savent pas les mêmes choses — et où le serveur ne peut pas se
// contenter de cacher les mains adverses : il doit aussi cacher les SIENNES.
//
// D'où le choix qui gouverne tout ce fichier : ce qu'un joueur a vu ne vit PAS
// dans l'état. Un coup d'œil est un ÉVÉNEMENT, envoyé une fois, au seul siège
// concerné. Le serveur n'a donc rien à fuiter, et se souvenir est le travail du
// joueur — ce qui est exactement le jeu.
//
// Conséquence assumée : rouvrir l'onglet en cours de manche fait perdre sa
// mémoire. C'est la version honnête ; l'alternative serait de garder un
// aide-mémoire côté serveur, c'est-à-dire de jouer à la place du joueur.

import { Card52, buildDeck52, nextSeatOf, shuffle } from '../shared/deck52';
import { Power, powerOf, powerTargetsOwn, total, value } from './cards';

export type DealPhase =
  | 'dealing'    // les cartes tombent, on regarde ses deux plus proches
  | 'playing'    // piocher, remplacer ou jeter
  | 'power'      // un pouvoir vient d'être libéré et attend sa cible
  | 'scored';    // tout est retourné, on compte

export interface GameEvent {
  t: string;
  [key: string]: unknown;
}

/** Ce qu'un joueur vient de voir. Adressé à un seul siège, jamais rediffusé. */
export interface Reveal {
  /** Le siège à qui ça s'adresse. */
  to:    number;
  /** Le siège dont on montre une carte. */
  seat:  number;
  index: number;
  card:  Card52;
}

export interface Deal {
  phase: DealPhase;

  /** SERVER-ONLY — les quatre cartes de chacun, face cachée. */
  grids: Card52[][];
  /**
   * SERVER-ONLY — ce que chaque siège a vu de SA propre grille.
   *
   * Ce n'est pas un aide-mémoire pour les joueurs : il n'est JAMAIS projeté, et
   * un humain qui oublie a oublié. Il existe pour que les bots jouent avec la
   * même infirmité que tout le monde plutôt qu'en voyant à travers les cartes —
   * un bot omniscient ne serait pas un adversaire, ce serait un juge.
   */
  memory: (Card52 | null)[][];
  /** SERVER-ONLY — le talon. */
  stock: Card52[];
  /** La défausse. Seul le dessus est public, et c'est tout l'intérêt. */
  discard: Card52[];

  /** SERVER-ONLY — la carte que le joueur en cours tient en main. */
  drawn: Card52 | null;
  drawnFrom: 'stock' | 'discard' | null;

  /** Le pouvoir en attente de cible, s'il y en a un. */
  power: Power | null;
  /** Pour le roi noir : la carte déjà regardée, qu'on peut maintenant échanger. */
  powerSeen: { seat: number; index: number } | null;

  turn:   number;
  turnId: number;

  /** Qui a crié « Tamalou », et combien de tours il reste aux autres. */
  tamalouBy:  number | null;
  turnsLeft:  number | null;

  score: DealScore | null;
}

export interface DealScore {
  /** Le total de chacun, une fois tout retourné. */
  totals:  number[];
  /** Les grilles révélées, pour que la table puisse vérifier. */
  grids:   Card52[][];
  tamalouBy: number | null;
  /** L'annonce était-elle juste ? */
  tamalouRight: boolean;
  awarded: number[];
}

export type PlayResult =
  | { ok: true; events: GameEvent[]; reveals?: Reveal[] }
  | { ok: false; error: string };

/** Combien de cartes chacun a devant lui. Quatre, en carré. */
export const GRID_SIZE = 4;
/** Combien il en découvre au début : les deux plus proches de lui. */
export const PEEK_AT_START = 2;
/** En dessous de ce total, on a le droit de crier « Tamalou ». */
export const TAMALOU_MAX = 7;
/** Ce que coûte une annonce ratée. */
export const WRONG_CALL_PENALTY = 10;

/**
 * LE TIR — se débarrasser d'une carte en la faisant tomber sur sa jumelle.
 *
 * À SON TOUR, et avant d'avoir pioché : on regarde ce que le joueur précédent
 * vient de laisser sur la défausse, et si l'on croit avoir la même valeur devant
 * soi, on la pose dessus. Juste : il reste une carte de moins. Faux : la carte
 * revient à sa place, tout le monde l'a vue, et le talon en ajoute une — d'où
 * la cinquième case.
 *
 * Ce n'est donc pas une course : c'est une décision, prise au début de son tour,
 * à la place ou en plus de la pioche. Réussi ou manqué, le tour continue.
 *
 * C'est la seule règle du jeu qui récompense la MÉMOIRE plutôt que le calcul :
 * il faut se rappeler ce qu'on a, et être sûr de soi pour oser.
 */
export function applySnap(
  deal: Deal, seat: number, index: number, seatCount: number,
): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de tirer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  // Une carte en main : la question n'est plus d'éliminer, elle est de placer.
  if (deal.drawn !== null) return { ok: false, error: 'Tu as déjà une carte en main.' };

  const grid = deal.grids[seat];
  if (!grid || !Number.isInteger(index) || index < 0 || index >= grid.length) {
    return { ok: false, error: 'Emplacement inconnu.' };
  }
  const top = deal.discard[deal.discard.length - 1];
  if (!top) return { ok: false, error: 'La défausse est vide.' };

  const card = grid[index];
  // Vu de sa main : dans les deux cas, il sait maintenant ce que c'était.
  deal.memory[seat][index] = card;

  if (card.rank === top.rank) {
    grid.splice(index, 1);
    deal.memory[seat].splice(index, 1);
    deal.discard.push(card);
    const events: GameEvent[] = [{ t: 'snap', seat, index, card, hit: true, slots: grid.length }];
    // Plus une seule carte devant soi : il n'y a plus rien à jouer ni à compter,
    // la manche s'arrête là.
    if (grid.length === 0) return { ok: true, events: [...events, ...finish(deal, seatCount)] };
    return { ok: true, events };
  }

  const penalty = deal.stock.pop();
  // Le talon est vide : la punition n'existe plus, faute de carte à donner. On
  // ne va pas arrêter la manche pour un tir manqué.
  if (!penalty) {
    return { ok: true, events: [{ t: 'snap', seat, index, card, hit: false, slots: grid.length }] };
  }
  grid.push(penalty);
  deal.memory[seat].push(null);
  return {
    ok: true,
    events: [{ t: 'snap', seat, index, card, hit: false, slots: grid.length }],
  };
}

export function createDeal(
  seatCount: number,
  first: number,
): { deal: Deal; events: GameEvent[]; reveals: Reveal[] } {
  const deck = shuffle(buildDeck52());
  const grids: Card52[][] = [];
  let index = 0;
  for (let seat = 0; seat < seatCount; seat++) {
    grids.push(deck.slice(index, index + GRID_SIZE));
    index += GRID_SIZE;
  }

  const discard = [deck[index]];
  const stock = deck.slice(index + 1);

  const deal: Deal = {
    phase: 'dealing',
    grids,
    memory: grids.map((g) => g.map((c, i) => (i < PEEK_AT_START ? c : null))),
    stock,
    discard,
    drawn: null,
    drawnFrom: null,
    power: null,
    powerSeen: null,
    turn: first,
    turnId: 0,
    tamalouBy: null,
    turnsLeft: null,
    score: null,
  };

  // Chacun découvre ses deux cartes les plus proches — et personne d'autre ne
  // les voit. Un révélé par siège, adressé à ce siège.
  const reveals: Reveal[] = [];
  for (let seat = 0; seat < seatCount; seat++) {
    for (let i = 0; i < PEEK_AT_START; i++) {
      reveals.push({ to: seat, seat, index: i, card: grids[seat][i] });
    }
  }

  return {
    deal,
    events: [{ t: 'dealt', grid: GRID_SIZE, peek: PEEK_AT_START, top: discard[0] }],
    reveals,
  };
}

export function openPlay(deal: Deal): void {
  deal.phase = 'playing';
  deal.turnId++;
}

/** Le dessus de la défausse, ou null si elle est vide. */
export function topDiscard(deal: Deal): Card52 | null {
  return deal.discard[deal.discard.length - 1] ?? null;
}

// ── Piocher ──────────────────────────────────────────────────────────────────

export function applyDraw(deal: Deal, seat: number, from: 'stock' | 'discard'): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de piocher.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (deal.drawn) return { ok: false, error: 'Tu as déjà une carte en main.' };

  if (from === 'discard') {
    const top = deal.discard.pop();
    if (!top) return { ok: false, error: 'La défausse est vide.' };
    deal.drawn = top;
    deal.drawnFrom = 'discard';
    // Prise à la défausse, elle est publique : tout le monde l'a vue partir.
    return { ok: true, events: [{ t: 'drew', seat, from, card: top }] };
  }

  const card = deal.stock.pop();
  if (!card) return { ok: false, error: 'Il n’y a plus de cartes.' };
  deal.drawn = card;
  deal.drawnFrom = 'stock';

  // Piochée au talon, elle n'est vue que de celui qui la tient.
  return {
    ok: true,
    events: [{ t: 'drew', seat, from }],
    reveals: [{ to: seat, seat: -1, index: -1, card }],
  };
}

/**
 * Le talon est-il vide ?
 *
 * Il ne se recycle PAS. C'est ce qui se passe à une vraie table, et c'est ce qui
 * garantit qu'une manche se termine : le paquet fait 52 cartes, la table en
 * immobilise 4 × n plus une à la défausse, et chaque tour en consomme une. Une
 * manche dure donc au plus une cinquantaine de tours, même si personne n'ose
 * crier « Tamalou ».
 *
 * Avec un recyclage, une table de bots prudents tournait indéfiniment — 21
 * manches sur 1000 ne se terminaient jamais, et le compteur de sécurité du banc
 * était la seule chose qui les arrêtait.
 */
function stockEmpty(deal: Deal): boolean {
  return deal.stock.length === 0;
}

// ── Poser ────────────────────────────────────────────────────────────────────

/** Remplacer une de ses cartes par celle qu'on tient. L'ancienne part à la défausse. */
export function applySwap(deal: Deal, seat: number, index: number, seatCount: number): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (!deal.drawn) return { ok: false, error: 'Pioche d’abord.' };
  if (!Number.isInteger(index) || index < 0 || index >= GRID_SIZE) {
    return { ok: false, error: 'Emplacement inconnu.' };
  }

  const old = deal.grids[seat][index];
  deal.grids[seat][index] = deal.drawn;
  // On sait exactement ce qu'on vient de poser là.
  deal.memory[seat][index] = deal.drawn;
  deal.discard.push(old);
  deal.drawn = null;
  deal.drawnFrom = null;

  const events: GameEvent[] = [{ t: 'swapped', seat, index, discarded: old }];
  return { ok: true, events: [...events, ...endTurn(deal, seatCount)] };
}

/**
 * Jeter la carte qu'on tient sans rien remplacer. Si elle vient du talon et
 * qu'elle a un pouvoir, il se déclenche — c'est le seul moyen d'en obtenir un.
 */
export function applyDiscard(deal: Deal, seat: number, seatCount: number): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (!deal.drawn) return { ok: false, error: 'Pioche d’abord.' };
  if (deal.drawnFrom === 'discard') {
    return { ok: false, error: 'Une carte prise à la défausse doit remplacer une des tiennes.' };
  }

  const card = deal.drawn;
  deal.discard.push(card);
  deal.drawn = null;
  deal.drawnFrom = null;

  const events: GameEvent[] = [{ t: 'discarded', seat, card }];

  const power = powerOf(card);
  if (power) {
    deal.phase = 'power';
    deal.power = power;
    deal.powerSeen = null;
    deal.turnId++;
    return { ok: true, events: [...events, { t: 'power', seat, power }] };
  }

  return { ok: true, events: [...events, ...endTurn(deal, seatCount)] };
}

// ── Les pouvoirs ─────────────────────────────────────────────────────────────

/** Regarder une carte : la sienne (7) ou celle d'un autre (valet, roi noir). */
export function applyPeek(
  deal: Deal, seat: number, target: number, index: number, seatCount: number,
): PlayResult {
  const bad = checkPowerTarget(deal, seat, target, index, seatCount);
  if (bad) return { ok: false, error: bad };

  const power = deal.power!;
  if (power !== 'peekOwn' && power !== 'peekOther' && power !== 'peekAndSwap') {
    return { ok: false, error: 'Ce pouvoir ne regarde pas.' };
  }
  if (powerTargetsOwn(power) && target !== seat) {
    return { ok: false, error: 'Ce pouvoir ne regarde que tes cartes.' };
  }
  if (!powerTargetsOwn(power) && target === seat) {
    return { ok: false, error: 'Ce pouvoir regarde une carte adverse.' };
  }

  const card = deal.grids[target][index];
  if (target === seat) deal.memory[seat][index] = card;
  const reveals: Reveal[] = [{ to: seat, seat: target, index, card }];
  const events: GameEvent[] = [{ t: 'peeked', seat, target, index }];

  // Le roi noir regarde PUIS propose d'échanger : on reste en pouvoir.
  if (power === 'peekAndSwap') {
    deal.powerSeen = { seat: target, index };
    deal.turnId++;
    return { ok: true, events, reveals };
  }

  return { ok: true, events: [...events, ...endPower(deal, seatCount)], reveals };
}

/** Échanger une de ses cartes contre celle d'un adversaire. */
export function applyPowerSwap(
  deal: Deal, seat: number, target: number, targetIndex: number, ownIndex: number,
  seatCount: number,
): PlayResult {
  const bad = checkPowerTarget(deal, seat, target, targetIndex, seatCount);
  if (bad) return { ok: false, error: bad };
  if (!Number.isInteger(ownIndex) || ownIndex < 0 || ownIndex >= GRID_SIZE) {
    return { ok: false, error: 'Emplacement inconnu.' };
  }
  if (target === seat) return { ok: false, error: 'Échange avec un adversaire.' };

  const power = deal.power!;
  if (power !== 'blindSwap' && power !== 'peekAndSwap') {
    return { ok: false, error: 'Ce pouvoir n’échange pas.' };
  }
  // Le roi noir n'échange que la carte qu'il vient de regarder.
  if (power === 'peekAndSwap') {
    if (!deal.powerSeen) return { ok: false, error: 'Regarde d’abord une carte.' };
    if (deal.powerSeen.seat !== target || deal.powerSeen.index !== targetIndex) {
      return { ok: false, error: 'Tu ne peux échanger que la carte que tu as vue.' };
    }
  }

  // Sa propre grille a pu raccourcir elle aussi, entre le moment où l'on a
  // choisi et celui où le coup arrive.
  if (!Number.isInteger(ownIndex) || ownIndex < 0 || ownIndex >= deal.grids[seat].length) {
    return { ok: false, error: 'Emplacement inconnu.' };
  }

  const mine = deal.grids[seat][ownIndex];
  deal.grids[seat][ownIndex] = deal.grids[target][targetIndex];
  deal.grids[target][targetIndex] = mine;
  // Un échange à l'aveugle rend l'emplacement inconnu des DEUX côtés : celui qui
  // échange ne sait pas ce qu'il reçoit, et celui qui subit ne sait plus ce
  // qu'il a. Le roi noir fait exception pour l'attaquant, qui a regardé.
  deal.memory[seat][ownIndex] = deal.power === 'peekAndSwap'
    ? deal.grids[seat][ownIndex]
    : null;
  deal.memory[target][targetIndex] = null;

  return {
    ok: true,
    events: [
      { t: 'powerSwap', seat, target, targetIndex, ownIndex },
      ...endPower(deal, seatCount),
    ],
  };
}

/** Renoncer à son pouvoir. Toujours permis : un pouvoir est une option. */
export function applySkipPower(deal: Deal, seat: number, seatCount: number): PlayResult {
  if (deal.phase !== 'power') return { ok: false, error: 'Aucun pouvoir en attente.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  return { ok: true, events: [{ t: 'powerSkipped', seat }, ...endPower(deal, seatCount)] };
}

function checkPowerTarget(
  deal: Deal, seat: number, target: number, index: number, seatCount: number,
): string | null {
  if (deal.phase !== 'power' || !deal.power) return 'Aucun pouvoir en attente.';
  if (deal.turn !== seat) return 'Ce n’est pas ton tour.';
  if (!Number.isInteger(target) || target < 0 || target >= seatCount) return 'Siège inconnu.';
  // La LONGUEUR RÉELLE de la grille visée, et non la taille de départ : depuis
  // le tir, un joueur peut n'avoir que trois cartes, et viser la quatrième
  // laissait un trou dans sa grille — que le décompte de fin de manche allait
  // ensuite additionner.
  const slots = deal.grids[target]?.length ?? 0;
  if (!Number.isInteger(index) || index < 0 || index >= slots) return 'Emplacement inconnu.';
  return null;
}

function endPower(deal: Deal, seatCount: number): GameEvent[] {
  deal.power = null;
  deal.powerSeen = null;
  deal.phase = 'playing';
  return endTurn(deal, seatCount);
}

// ── Crier « Tamalou » ────────────────────────────────────────────────────────

export function applyTamalou(deal: Deal, seat: number, seatCount: number): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (deal.drawn) return { ok: false, error: 'Termine ton tour d’abord.' };
  if (deal.tamalouBy !== null) return { ok: false, error: 'C’est déjà annoncé.' };

  deal.tamalouBy = seat;
  // Un dernier tour pour tous les autres : celui qui annonce ne rejoue pas.
  //
  // `seatCount` et non `seatCount - 1` : l'annonce termine le tour de celui qui
  // la fait, et cette fin de tour décrémente déjà le compteur. Partir de
  // seatCount - 1 privait le dernier joueur de son tour — ce qui, dans un jeu
  // où l'on peut encore tout changer en un coup, décide de la manche.
  deal.turnsLeft = seatCount;

  return {
    ok: true,
    events: [{ t: 'tamalou', seat }, ...endTurn(deal, seatCount)],
  };
}

// ── Fin de tour ──────────────────────────────────────────────────────────────

function endTurn(deal: Deal, seatCount: number): GameEvent[] {
  if (deal.turnsLeft !== null) {
    deal.turnsLeft--;
    if (deal.turnsLeft <= 0) return finish(deal, seatCount);
  }
  // Plus de talon : la manche s'arrête là, personne n'ayant crié. Chacun compte
  // ce qu'il a, et le plus bas ne marque rien.
  if (stockEmpty(deal)) return [{ t: 'stockOut' }, ...finish(deal, seatCount)];

  deal.turn = nextSeatOf(deal.turn, seatCount);
  deal.turnId++;
  return [];
}

function finish(deal: Deal, seatCount: number): GameEvent[] {
  const totals = deal.grids.map((g) => total(g));
  const lowest = Math.min(...totals);
  const caller = deal.tamalouBy;

  // L'annonce est juste quand celui qui l'a faite est SEUL au plus bas : à
  // égalité, il n'avait pas la meilleure main, il en avait une aussi bonne.
  const right = caller !== null
    && totals[caller] === lowest
    && totals.filter((t) => t === lowest).length === 1;

  const awarded = totals.map((t, seat) => {
    // Une annonce fausse coûte son total ET une pénalité, même si l'on était à
    // égalité au plus bas : annoncer, c'est prétendre être SEUL devant.
    if (caller !== null && seat === caller && !right) return t + WRONG_CALL_PENALTY;
    // Le plus bas ne marque rien — que ce soit lui qui ait crié ou personne.
    if (t === lowest) return 0;
    return t;
  });

  deal.score = { totals, grids: deal.grids.map((g) => [...g]), tamalouBy: caller,
                 tamalouRight: right, awarded };
  deal.phase = 'scored';
  deal.turnId++;

  return [{ t: 'roundEnd', totals, awarded, tamalouBy: caller, right }];
}

export { GRID_SIZE as gridSize, total, value };
