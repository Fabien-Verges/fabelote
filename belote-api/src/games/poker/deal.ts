// ── Une main de Texas hold'em ────────────────────────────────────────────────
// Deux cartes fermées à chacun, cinq ouvertes au milieu, quatre tours
// d'enchères. C'est la machine à états la plus fournie du salon, pour une raison
// simple : dans les autres jeux on joue une carte, ici on décide COMBIEN.
//
// Trois choses y sont délicates, et chacune a sa fonction :
//
//   la fin d'un tour   ce n'est pas « tout le monde a parlé », c'est « tout le
//                      monde a parlé ET tout le monde a mis pareil » — sauf ceux
//                      qui n'ont plus de jetons.
//   les pots           un tapis à 50 face à deux tapis à 200 ne gagne pas 450.
//                      Voir pot.ts.
//   la relance minimum on ne relance pas de n'importe combien : au moins autant
//                      que la relance précédente.

import { Card52, buildDeck52, nextSeatOf, shuffle } from '../shared/deck52';
import { HandScore, best } from './hand';
import { Contribution, Pot, buildPots, splitPot } from './pot';

export type DealPhase =
  | 'dealing'
  | 'preflop'
  | 'flop'
  | 'turn'
  | 'river'
  | 'showdown'   // on retourne, on compare, on paie
  | 'scored';

export type ActionKind = 'fold' | 'check' | 'call' | 'raise' | 'allin';

export interface GameEvent {
  t: string;
  [key: string]: unknown;
}

export interface SeatEvent {
  to: number;
  events: GameEvent[];
}

export interface ShowdownEntry {
  seat:  number;
  cards: Card52[];
  hand:  HandScore;
  label: string;
}

export interface DealScore {
  /** Ce que chaque siège gagne (positif) ou perd (négatif) sur cette main. */
  delta:    number[];
  pots:     { amount: number; winners: number[] }[];
  /** Les mains montrées. Vide quand tout le monde s'est couché. */
  showdown: ShowdownEntry[];
  board:    Card52[];
}

export interface Deal {
  phase:  DealPhase;

  /** SERVER-ONLY — les deux cartes fermées de chacun. */
  hole:  Card52[][];
  /** SERVER-ONLY — ce qui reste à distribuer. */
  deck:  Card52[];
  /** Le tableau. Public dès qu'il est retourné. */
  board: Card52[];

  button: number;
  /**
   * Les deux sièges qui ont posé les blindes de cette main.
   *
   * Calculés à l'ouverture — et pas seulement annoncés par un événement, qui ne
   * survit pas à une reconnexion : un joueur qui revient doit voir la table
   * telle qu'elle est, blindes comprises. `-1` tant que rien n'est posé, et
   * pour une partie mise en pause avant que ce champ n'existe.
   */
  sbSeat: number;
  bbSeat: number;
  turn:   number;
  turnId: number;

  /** Les jetons devant chacun. Public : c'est la moitié de l'information du jeu. */
  stacks: number[];
  /** Ce que chacun a mis dans le TOUR en cours. */
  bet:    number[];
  /** Ce que chacun a mis dans la MAIN, tous tours confondus. */
  paid:   number[];

  folded: boolean[];
  allIn:  boolean[];
  /** Éliminé : plus de jetons, il ne reçoit plus de cartes. */
  out:    boolean[];
  /** A parlé depuis la dernière relance. */
  acted:  boolean[];

  /** La mise à suivre dans le tour en cours. */
  toCall:   number;
  /** De combien il faut relancer au minimum. */
  minRaise: number;

  smallBlind: number;
  bigBlind:   number;

  score: DealScore | null;
}

export type PlayResult =
  | { ok: true; events: GameEvent[]; reveals?: SeatEvent[] }
  | { ok: false; error: string };

// ── Distribution ─────────────────────────────────────────────────────────────

/** Les sièges encore en jeu dans la PARTIE, dans l'ordre à partir de `from`. */
function seatsFrom(deal: Deal, from: number): number[] {
  const n = deal.stacks.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const seat = (from + i) % n;
    if (!deal.out[seat]) out.push(seat);
  }
  return out;
}

export function createDeal(
  seatCount: number,
  stacks: number[],
  button: number,
  smallBlind: number,
  bigBlind: number,
): { deal: Deal; events: GameEvent[]; reveals: SeatEvent[] } {
  const deck = shuffle(buildDeck52());
  const out = stacks.map((s) => s <= 0);

  const deal: Deal = {
    phase: 'dealing',
    hole: Array.from({ length: seatCount }, () => []),
    deck,
    board: [],
    button,
    sbSeat: -1,
    bbSeat: -1,
    turn: button,
    turnId: 0,
    stacks: [...stacks],
    bet:  Array.from({ length: seatCount }, () => 0),
    paid: Array.from({ length: seatCount }, () => 0),
    folded: [...out],
    allIn:  Array.from({ length: seatCount }, () => false),
    out,
    acted:  Array.from({ length: seatCount }, () => false),
    toCall: 0,
    minRaise: bigBlind,
    smallBlind,
    bigBlind,
    score: null,
  };

  // Deux cartes à chacun, une par une, en partant de la gauche du bouton — comme
  // à une vraie table, et parce que l'animation le raconte.
  const order = seatsFrom(deal, nextSeatOf(button, seatCount));
  for (let round = 0; round < 2; round++) {
    for (const seat of order) deal.hole[seat].push(deal.deck.pop()!);
  }

  const reveals: SeatEvent[] = order.map((seat) => ({
    to: seat,
    events: [{ t: 'hole', cards: deal.hole[seat] }],
  }));

  return { deal, events: [{ t: 'dealt', seats: order }], reveals };
}

/** Pose les blindes et ouvre le premier tour. */
export function openPreflop(deal: Deal): GameEvent[] {
  const n = deal.stacks.length;
  const live = seatsFrom(deal, nextSeatOf(deal.button, n));
  const events: GameEvent[] = [];

  // En tête-à-tête, le bouton est petite blinde et parle le premier avant le
  // flop. C'est la règle qui surprend le plus, et l'oublier fausse toute la main.
  const heads = live.length === 2;
  const sbSeat = heads ? deal.button : live[0];
  const bbSeat = heads ? live.find((s) => s !== deal.button)! : live[1];

  deal.sbSeat = sbSeat;
  deal.bbSeat = bbSeat;

  events.push(...post(deal, sbSeat, deal.smallBlind, 'small'));
  events.push(...post(deal, bbSeat, deal.bigBlind, 'big'));

  deal.toCall = Math.max(...deal.bet);
  deal.minRaise = deal.bigBlind;
  deal.phase = 'preflop';
  // La parole va à gauche de la grosse blinde ; en tête-à-tête, au bouton.
  deal.turn = heads ? deal.button : nextActive(deal, bbSeat);
  deal.turnId++;

  // Une blinde peut mettre son joueur à tapis, et la parole peut donc tomber
  // sur quelqu'un qui n'a plus rien à dire. Sans ce rattrapage, la main
  // s'arrêtait là : personne à qui donner le tour, et aucune minuterie pour
  // débloquer — une table à six restait figée pour de bon.
  return [...events, ...settle(deal)];
}

/**
 * Remet la main sur ses rails après un changement d'état : plus qu'un joueur,
 * tour terminé, ou parole tombée sur quelqu'un qui ne peut pas parler.
 *
 * Appelée partout où l'état vient de bouger sans qu'on ait décidé de la suite.
 */
export function settle(deal: Deal): GameEvent[] {
  if (contenders(deal).length <= 1) return finish(deal);
  if (roundOver(deal)) return nextStreet(deal);

  const seat = deal.turn;
  if (deal.folded[seat] || deal.allIn[seat] || deal.out[seat]) {
    const next = nextActive(deal, seat);
    // Personne ne peut plus parler : on déroule le tableau jusqu'au bout.
    if (next === seat || deal.folded[next] || deal.allIn[next] || deal.out[next]) {
      return nextStreet(deal);
    }
    deal.turn = next;
    deal.turnId++;
  }
  return [];
}

function post(deal: Deal, seat: number, amount: number, which: 'small' | 'big'): GameEvent[] {
  const paid = Math.min(amount, deal.stacks[seat]);
  deal.stacks[seat] -= paid;
  deal.bet[seat]  += paid;
  deal.paid[seat] += paid;
  if (deal.stacks[seat] === 0) deal.allIn[seat] = true;
  return [{ t: 'blind', seat, amount: paid, which }];
}

/** Le siège actif suivant : ni couché, ni à tapis, ni éliminé. */
function nextActive(deal: Deal, from: number): number {
  const n = deal.stacks.length;
  for (let i = 1; i <= n; i++) {
    const seat = (from + i) % n;
    if (!deal.folded[seat] && !deal.allIn[seat] && !deal.out[seat]) return seat;
  }
  return from;
}

/** Ceux qui peuvent encore parler. */
function actors(deal: Deal): number[] {
  return deal.stacks.flatMap((_, seat) =>
    !deal.folded[seat] && !deal.allIn[seat] && !deal.out[seat] ? [seat] : []);
}

/** Ceux qui sont encore dans le coup, tapis compris. */
function contenders(deal: Deal): number[] {
  return deal.stacks.flatMap((_, seat) =>
    !deal.folded[seat] && !deal.out[seat] ? [seat] : []);
}

// ── Ce qu'un joueur a le droit de faire ──────────────────────────────────────

export interface Options {
  canFold:  boolean;
  canCheck: boolean;
  /** Ce qu'il faut ajouter pour suivre. Zéro quand on peut checker. */
  toCall:   number;
  canCall:  boolean;
  canRaise: boolean;
  /** La plus petite relance TOTALE recevable. */
  minRaiseTo: number;
  /** Le tapis : tout ce qu'on a, ajouté à ce qu'on a déjà mis. */
  allInTo:  number;
}

export function optionsFor(deal: Deal, seat: number): Options {
  const owed = Math.max(0, deal.toCall - deal.bet[seat]);
  const stack = deal.stacks[seat];
  const canCheck = owed === 0;
  const minRaiseTo = deal.toCall + deal.minRaise;

  return {
    canFold:  true,
    canCheck,
    toCall:   Math.min(owed, stack),
    canCall:  owed > 0 && stack > 0,
    // On ne peut relancer que si l'on a de quoi aller au-delà de la mise à
    // suivre. Sinon il ne reste que le tapis, qui n'est pas une relance.
    canRaise: stack > owed,
    minRaiseTo,
    allInTo:  deal.bet[seat] + stack,
  };
}

// ── Agir ─────────────────────────────────────────────────────────────────────

export function applyAction(
  deal: Deal,
  seat: number,
  kind: ActionKind,
  /** Pour une relance : le TOTAL auquel on porte sa mise. */
  to?: number,
): PlayResult {
  if (!isBetting(deal)) return { ok: false, error: 'Ce n’est pas le moment de parler.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (deal.folded[seat] || deal.allIn[seat] || deal.out[seat]) {
    return { ok: false, error: 'Tu n’es plus dans le coup.' };
  }

  const o = optionsFor(deal, seat);
  const events: GameEvent[] = [];

  switch (kind) {
    case 'fold':
      deal.folded[seat] = true;
      events.push({ t: 'acted', seat, action: 'fold' });
      break;

    case 'check':
      if (!o.canCheck) return { ok: false, error: 'Il y a une mise à suivre.' };
      events.push({ t: 'acted', seat, action: 'check' });
      break;

    case 'call': {
      if (!o.canCall) return { ok: false, error: 'Il n’y a rien à suivre.' };
      const amount = o.toCall;
      commit(deal, seat, amount);
      events.push({ t: 'acted', seat, action: 'call', amount });
      break;
    }

    case 'raise': {
      if (!o.canRaise) return { ok: false, error: 'Tu ne peux pas relancer.' };
      if (typeof to !== 'number' || !Number.isFinite(to)) {
        return { ok: false, error: 'Relance invalide.' };
      }
      const target = Math.floor(to);
      if (target > o.allInTo) return { ok: false, error: 'Tu n’as pas autant.' };
      // Un tapis en dessous de la relance minimum reste permis : c'est tout ce
      // qu'on a. Il ne rouvre simplement pas les enchères.
      if (target < o.minRaiseTo && target !== o.allInTo) {
        return { ok: false, error: `Il faut relancer à ${o.minRaiseTo} au moins.` };
      }
      const added = target - deal.bet[seat];
      commit(deal, seat, added);
      if (target >= o.minRaiseTo) {
        deal.minRaise = target - deal.toCall;
        // Une vraie relance rend la parole à tout le monde.
        deal.acted = deal.acted.map(() => false);
      }
      deal.toCall = Math.max(deal.toCall, target);
      events.push({ t: 'acted', seat, action: 'raise', to: target, amount: added });
      break;
    }

    case 'allin': {
      const target = o.allInTo;
      const added = deal.stacks[seat];
      if (added <= 0) return { ok: false, error: 'Tu n’as plus de jetons.' };
      commit(deal, seat, added);
      if (target >= o.minRaiseTo) {
        deal.minRaise = target - deal.toCall;
        deal.acted = deal.acted.map(() => false);
      }
      deal.toCall = Math.max(deal.toCall, target);
      events.push({ t: 'acted', seat, action: 'allin', to: target, amount: added });
      break;
    }

    default:
      return { ok: false, error: 'Action inconnue.' };
  }

  deal.acted[seat] = true;
  deal.turnId++;

  return { ok: true, events: [...events, ...advance(deal)] };
}

function commit(deal: Deal, seat: number, amount: number): void {
  const paid = Math.min(amount, deal.stacks[seat]);
  deal.stacks[seat] -= paid;
  deal.bet[seat]  += paid;
  deal.paid[seat] += paid;
  if (deal.stacks[seat] === 0) deal.allIn[seat] = true;
}

export function isBetting(deal: Deal): boolean {
  return deal.phase === 'preflop' || deal.phase === 'flop'
      || deal.phase === 'turn'    || deal.phase === 'river';
}

/** Le tour est-il terminé ? */
function roundOver(deal: Deal): boolean {
  const able = actors(deal);
  if (able.length === 0) return true;
  // Un seul joueur peut encore parler et il a déjà égalisé : plus personne à
  // relancer, le tour est clos.
  if (able.length === 1 && deal.acted[able[0]] && deal.bet[able[0]] >= deal.toCall) return true;
  return able.every((s) => deal.acted[s] && deal.bet[s] >= deal.toCall);
}

/** Après une action : au suivant, au tour suivant, ou à l'abattage. */
function advance(deal: Deal): GameEvent[] {
  // Tout le monde s'est couché sauf un : la main est finie, sans montrer.
  if (contenders(deal).length <= 1) return finish(deal);

  if (!roundOver(deal)) {
    deal.turn = nextActive(deal, deal.turn);
    return [];
  }
  return nextStreet(deal);
}

/** Retourne les cartes du tour suivant, ou va à l'abattage. */
function nextStreet(deal: Deal): GameEvent[] {
  // Les mises du tour rejoignent le pot.
  deal.bet = deal.bet.map(() => 0);
  deal.acted = deal.acted.map(() => false);
  deal.toCall = 0;
  deal.minRaise = deal.bigBlind;

  const events: GameEvent[] = [];
  const burn = () => { deal.deck.pop(); };

  if (deal.phase === 'preflop') {
    burn();
    deal.board.push(deal.deck.pop()!, deal.deck.pop()!, deal.deck.pop()!);
    deal.phase = 'flop';
    events.push({ t: 'board', street: 'flop', cards: deal.board.slice(0, 3) });
  } else if (deal.phase === 'flop') {
    burn();
    deal.board.push(deal.deck.pop()!);
    deal.phase = 'turn';
    events.push({ t: 'board', street: 'turn', cards: [deal.board[3]] });
  } else if (deal.phase === 'turn') {
    burn();
    deal.board.push(deal.deck.pop()!);
    deal.phase = 'river';
    events.push({ t: 'board', street: 'river', cards: [deal.board[4]] });
  } else {
    return finish(deal);
  }

  // Plus personne ne peut parler — tout le monde est à tapis : on déroule le
  // tableau jusqu'au bout sans s'arrêter.
  if (actors(deal).length <= 1) return [...events, ...nextStreet(deal)];

  deal.turn = nextActive(deal, deal.button);
  deal.turnId++;
  return events;
}

// ── Abattage ─────────────────────────────────────────────────────────────────

function finish(deal: Deal): GameEvent[] {
  const n = deal.stacks.length;
  const before = deal.paid.map((p) => -p);

  const contributions: Contribution[] = deal.paid.map((amount, seat) => ({
    seat, amount, folded: deal.folded[seat],
  }));
  const pots = buildPots(contributions);

  const live = contenders(deal);
  const showdown: ShowdownEntry[] = [];
  const scores = new Map<number, HandScore>();

  // On ne montre que s'il reste plus d'un joueur : gagner sans montrer est un
  // droit, et l'afficher quand même donnerait une information gratuite.
  if (live.length > 1) {
    for (const seat of live) {
      const hand = best([...deal.hole[seat], ...deal.board]);
      scores.set(seat, hand);
      showdown.push({
        seat, cards: deal.hole[seat], hand,
        label: require('./hand').describe(hand) as string,
      });
    }
    deal.phase = 'showdown';
  }

  const awarded: { amount: number; winners: number[] }[] = [];
  const firstSeat = nextSeatOf(deal.button, n);

  for (const pot of pots) {
    const runners = pot.eligible.filter((s) => live.includes(s));
    if (runners.length === 0) continue;

    let winners = runners;
    if (runners.length > 1 && scores.size > 0) {
      const top = Math.max(...runners.map((s) => scores.get(s)!.score));
      winners = runners.filter((s) => scores.get(s)!.score === top);
    }

    const shares = splitPot(pot.amount, winners, firstSeat, n);
    for (const [seat, amount] of shares) deal.stacks[seat] += amount;
    awarded.push({ amount: pot.amount, winners });
  }

  const delta = deal.paid.map((_, seat) => {
    const won = awarded.reduce((sum, pot) => {
      const shares = splitPot(pot.amount, pot.winners, firstSeat, n);
      return sum + (shares.get(seat) ?? 0);
    }, 0);
    return before[seat] + won;
  });

  deal.score = { delta, pots: awarded, showdown, board: [...deal.board] };
  deal.phase = 'scored';
  deal.turnId++;

  return [{ t: 'handEnd', pots: awarded, showdown: showdown.map((s) => ({
    seat: s.seat, cards: s.cards, label: s.label,
  })) }];
}

/** Le total actuellement au pot, mises du tour comprises. */
export function potTotal(deal: Deal): number {
  return deal.paid.reduce((sum, p) => sum + p, 0);
}

export { buildPots, type Pot };
