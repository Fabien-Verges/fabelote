// ── Une main de blackjack ────────────────────────────────────────────────────
// Miser, recevoir deux cartes, s'assurer si le croupier montre un as, jouer ses
// mains, puis regarder le croupier jouer la sienne.
//
// LES RÈGLES DE CETTE TABLE, puisqu'aucune n'est universelle :
//
//   · six paquets, rebattus entre deux mains ;
//   · le croupier reste à tous les 17, même avec un as compté onze ;
//   · il prend sa seconde carte tout de suite, face cachée, et la REGARDE quand
//     il montre un as ou une bûche. S'il a blackjack la main s'arrête là : on ne
//     perd donc jamais une mise doublée ou séparée contre un blackjack ;
//   · blackjack payé 3 pour 2, assurance payée 2 pour 1 ;
//   · on double sur deux cartes quelconques, y compris après une séparation ;
//   · on sépare deux cartes de même VALEUR (un roi et un dix), jusqu'à quatre
//     mains ; deux as séparés reçoivent chacun une seule carte ;
//   · on abandonne sur ses deux premières cartes, pour la moitié de sa mise.
//
// MISER ET S'ASSURER SE FONT TOUS EN MÊME TEMPS : à huit, attendre son tour pour
// poser dix jetons prendrait plus de temps que de jouer.
//
// L'argent quitte la bourse au moment où il est posé, et n'y revient qu'au
// paiement. Ce qu'un joueur a en poche est donc toujours ce qu'il peut miser.

import { nextSeatOf } from '../shared/deck52';
import { Dealt, isNatural, pointsOf, total } from './hand';
import { Match, draw, minimumFor } from './match';

export type RoundPhase =
  | 'betting' | 'dealing' | 'insurance' | 'playing' | 'dealer' | 'scored';

export type HandStatus = 'playing' | 'stood' | 'busted' | 'blackjack' | 'surrendered';
export type HandOutcome = 'win' | 'lose' | 'push' | 'blackjack' | 'surrender';
export type MoveKind = 'hit' | 'stand' | 'double' | 'split' | 'surrender';

export const MAX_HANDS = 4;

export interface GameEvent {
  t: string;
  [key: string]: unknown;
}

export interface Hand {
  cards:   Dealt[];
  bet:     number;
  status:  HandStatus;
  doubled: boolean;
  outcome: HandOutcome | null;
  /** Ce que la banque rend, mise comprise. */
  payout:  number;
}

export interface SeatRound {
  /** null : pas encore décidé. 0 : passe cette main. */
  bet:   number | null;
  hands: Hand[];
  /** null : pas encore répondu. 0 : refusée. */
  insurance: number | null;
}

export interface Round {
  phase:  RoundPhase;
  turnId: number;
  seats:  SeatRound[];
  /** SERVER-ONLY tant que `revealed` est faux : la seconde carte est cachée. */
  dealer: Dealt[];
  revealed: boolean;
  turn:   number;
  /** Laquelle de ses mains le joueur est en train de jouer. */
  handIndex: number;
  /** Combien de cartes sont sorties, pour les numéroter. */
  dealt:  number;
  /** Le solde de chacun, une fois payé. */
  delta:  number[] | null;
}

export type PlayResult = { ok: true; events: GameEvent[] } | { ok: false; error: string };

/** `turnId` continue d'une main à l'autre : un clic en retard ne peut jamais retomber juste. */
export function createRound(match: Match, turnId: number): Round {
  return {
    phase: 'betting',
    turnId,
    // Un joueur ruiné a déjà passé : on ne l'attend pas.
    seats: match.bank.map((money) => ({ bet: money > 0 ? null : 0, hands: [], insurance: null })),
    dealer: [],
    revealed: false,
    turn: 0,
    handIndex: 0,
    dealt: 0,
    delta: null,
  };
}

function take(round: Round, match: Match): Dealt {
  return { ...draw(match), n: round.dealt++ };
}

/** Les sièges dont on attend une réponse — tous ensemble, sans ordre. */
export function pendingSeats(round: Round): number[] {
  if (round.phase === 'betting') {
    return round.seats.flatMap((s, i) => (s.bet === null ? [i] : []));
  }
  if (round.phase === 'insurance') {
    return round.seats.flatMap((s, i) => (s.hands.length > 0 && s.insurance === null ? [i] : []));
  }
  return [];
}

// ── Miser ────────────────────────────────────────────────────────────────────

export function placeBet(round: Round, match: Match, seat: number, amount: unknown): PlayResult {
  if (round.phase !== 'betting') return { ok: false, error: 'Les jeux sont faits.' };
  const mine = round.seats[seat];
  if (!mine || mine.bet !== null) return { ok: false, error: 'Tu as déjà misé.' };
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0) {
    return { ok: false, error: 'Mise invalide.' };
  }
  if (amount > match.bank[seat]) return { ok: false, error: 'Tu n’as pas autant.' };
  const least = minimumFor(match, seat);
  if (amount > 0 && amount < least) return { ok: false, error: `La mise minimum est de ${least}.` };

  mine.bet = amount;
  match.bank[seat] -= amount;
  if (amount > 0) match.lastBet[seat] = amount;

  const events: GameEvent[] = [{ t: 'bet', seat, amount }];
  if (pendingSeats(round).length === 0) events.push(...dealCards(round, match));
  return { ok: true, events };
}

/** Deux tours de table, le croupier en dernier. */
function dealCards(round: Round, match: Match): GameEvent[] {
  round.turnId++;
  const playing = round.seats.filter((s) => (s.bet ?? 0) > 0);
  // Personne n'a misé : il n'y a rien à distribuer, et rien à perdre.
  if (playing.length === 0) return settle(round, match);

  for (const s of playing) {
    s.hands = [{
      cards: [], bet: s.bet!, status: 'playing', doubled: false, outcome: null, payout: 0,
    }];
  }
  for (let lap = 0; lap < 2; lap++) {
    for (const s of playing) s.hands[0].cards.push(take(round, match));
    round.dealer.push(take(round, match));
  }
  for (const s of playing) if (isNatural(s.hands[0].cards)) s.hands[0].status = 'blackjack';
  round.phase = 'dealing';
  return [{ t: 'dealt', count: round.dealt }];
}

/** Les cartes sont posées : assurance si le croupier montre un as, sinon on joue. */
export function open(round: Round): GameEvent[] {
  if (round.phase !== 'dealing') return [];
  round.turnId++;
  if (round.dealer[0].rank === 'A') {
    round.phase = 'insurance';
    return [{ t: 'insurance' }];
  }
  return peek(round);
}

/** Le croupier regarde sa carte cachée. Blackjack : la main s'arrête. */
function peek(round: Round): GameEvent[] {
  round.turnId++;
  if (isNatural(round.dealer)) {
    round.phase = 'dealer';
    return [];
  }
  round.phase = 'playing';
  round.turn = 0;
  round.handIndex = 0;
  seek(round);
  return [];
}

// ── L'assurance ──────────────────────────────────────────────────────────────

/** La moitié de la mise, ou rien si la bourse ne suit pas. */
export function insurancePrice(round: Round, match: Match, seat: number): number {
  const price = Math.floor((round.seats[seat]?.bet ?? 0) / 2);
  return price <= match.bank[seat] ? price : 0;
}

export function answerInsurance(round: Round, match: Match, seat: number, wants: unknown): PlayResult {
  if (round.phase !== 'insurance') return { ok: false, error: 'L’assurance n’est pas proposée.' };
  if (!pendingSeats(round).includes(seat)) return { ok: false, error: 'Tu as déjà répondu.' };
  if (typeof wants !== 'boolean') return { ok: false, error: 'Réponse invalide.' };
  const price = insurancePrice(round, match, seat);
  if (wants && price === 0) return { ok: false, error: 'Tu n’as pas de quoi t’assurer.' };

  const amount = wants ? price : 0;
  round.seats[seat].insurance = amount;
  match.bank[seat] -= amount;

  const events: GameEvent[] = [{ t: 'insured', seat, amount }];
  if (pendingSeats(round).length === 0) events.push(...peek(round));
  return { ok: true, events };
}

// ── Jouer ────────────────────────────────────────────────────────────────────

export interface Options {
  hit:       boolean;
  stand:     boolean;
  double:    boolean;
  split:     boolean;
  surrender: boolean;
  /** Ce qu'il faut ajouter pour doubler ou séparer. */
  cost:      number;
}

export function optionsFor(round: Round, match: Match, seat: number): Options | null {
  if (round.phase !== 'playing' || round.turn !== seat) return null;
  const mine = round.seats[seat];
  const hand = mine.hands[round.handIndex];
  if (!hand || hand.status !== 'playing') return null;

  const fresh = hand.cards.length === 2;
  const affords = match.bank[seat] >= hand.bet;
  return {
    hit:    true,
    stand:  true,
    double: fresh && affords,
    split:  fresh && affords && mine.hands.length < MAX_HANDS
      && pointsOf(hand.cards[0].rank) === pointsOf(hand.cards[1].rank),
    surrender: fresh && mine.hands.length === 1,
    cost:   hand.bet,
  };
}

const REFUSED: Record<MoveKind, string> = {
  hit:       'Tu ne peux pas tirer.',
  stand:     'Tu ne peux pas rester.',
  double:    'Tu ne peux pas doubler ici.',
  split:     'Tu ne peux pas séparer ces cartes.',
  surrender: 'On n’abandonne que sur ses deux premières cartes.',
};

export function play(round: Round, match: Match, seat: number, kind: MoveKind): PlayResult {
  if (round.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de jouer.' };
  const o = optionsFor(round, match, seat);
  if (!o) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (!o[kind]) return { ok: false, error: REFUSED[kind] };

  const mine = round.seats[seat];
  const hand = mine.hands[round.handIndex];

  switch (kind) {
    case 'hit':
      hand.cards.push(take(round, match));
      autoStop(hand);
      break;
    case 'stand':
      hand.status = 'stood';
      break;
    case 'double':
      match.bank[seat] -= hand.bet;
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(take(round, match));
      autoStop(hand);
      if (hand.status === 'playing') hand.status = 'stood';
      break;
    case 'split': {
      match.bank[seat] -= hand.bet;
      const aces = hand.cards[0].rank === 'A';
      const twin: Hand = {
        cards: [hand.cards.pop()!], bet: hand.bet,
        status: 'playing', doubled: false, outcome: null, payout: 0,
      };
      mine.hands.splice(round.handIndex + 1, 0, twin);
      for (const h of [hand, twin]) {
        h.cards.push(take(round, match));
        if (aces) h.status = 'stood';
        else autoStop(h);
      }
      break;
    }
    case 'surrender':
      hand.status = 'surrendered';
      break;
  }

  const events: GameEvent[] = [{ t: 'act', seat, action: kind, busted: hand.status === 'busted' }];
  round.turnId++;
  seek(round);
  return { ok: true, events };
}

/** À vingt et un il n'y a plus rien à décider, et au-delà non plus. */
function autoStop(hand: Hand): void {
  const { points } = total(hand.cards);
  if (points > 21) hand.status = 'busted';
  else if (points === 21) hand.status = 'stood';
}

/** Amène la parole sur la prochaine main à jouer ; à défaut, au croupier. */
function seek(round: Round): void {
  while (round.turn < round.seats.length) {
    const next = round.seats[round.turn].hands.findIndex((h) => h.status === 'playing');
    if (next >= 0) { round.handIndex = next; return; }
    round.turn = nextSeatOf(round.turn, round.seats.length);
    if (round.turn === 0) break;   // le tour est fait
  }
  round.phase = 'dealer';
}

// ── Le croupier ──────────────────────────────────────────────────────────────

/** Une main que le croupier doit encore battre. */
function contested(round: Round): boolean {
  return round.seats.some((s) => s.hands.some((h) => h.status === 'stood'));
}

function mustDraw(round: Round): boolean {
  return contested(round) && total(round.dealer).points < 17;
}

/**
 * Un geste du croupier : retourner sa carte, puis tirer une à une. Un geste par
 * appel, parce que c'est le moment que toute la table regarde.
 */
export function dealerStep(round: Round, match: Match): GameEvent[] {
  if (!round.revealed) {
    round.revealed = true;
    return [{ t: 'reveal' }];
  }
  if (!mustDraw(round)) return [];
  round.dealer.push(take(round, match));
  return [{ t: 'dealerCard' }];
}

/** Le croupier a retourné sa carte et n'a plus à tirer : on peut payer. */
export function dealerDone(round: Round): boolean {
  return round.revealed && !mustDraw(round);
}

// ── Payer ────────────────────────────────────────────────────────────────────

/**
 * Ce que la banque rend pour une main, mise comprise. Un demi-jeton s'arrondit
 * en faveur du joueur : il n'y a pas de pièce plus petite à lui rendre.
 */
export function payoutFor(
  hand: Hand, dealer: { points: number; natural: boolean },
): { outcome: HandOutcome; payout: number } {
  const { bet } = hand;
  if (hand.status === 'surrendered') return { outcome: 'surrender', payout: Math.ceil(bet / 2) };
  if (hand.status === 'busted') return { outcome: 'lose', payout: 0 };
  if (hand.status === 'blackjack') {
    return dealer.natural
      ? { outcome: 'push', payout: bet }
      : { outcome: 'blackjack', payout: bet + Math.ceil(bet * 1.5) };
  }
  if (dealer.natural) return { outcome: 'lose', payout: 0 };
  const { points } = total(hand.cards);
  if (dealer.points > 21 || points > dealer.points) return { outcome: 'win', payout: bet * 2 };
  if (points === dealer.points) return { outcome: 'push', payout: bet };
  return { outcome: 'lose', payout: 0 };
}

export function settle(round: Round, match: Match): GameEvent[] {
  const dealer = { points: total(round.dealer).points, natural: isNatural(round.dealer) };

  round.delta = round.seats.map((s, seat) => {
    let staked = 0, back = 0;
    for (const hand of s.hands) {
      const { outcome, payout } = payoutFor(hand, dealer);
      hand.outcome = outcome;
      hand.payout  = payout;
      staked += hand.bet;
      back   += payout;
    }
    if (s.insurance) {
      staked += s.insurance;
      if (dealer.natural) back += s.insurance * 3;   // 2 pour 1, et la prime rendue
    }
    match.bank[seat] += back;
    return back - staked;
  });

  round.phase = 'scored';
  round.turnId++;
  return [{ t: 'settled', delta: round.delta }];
}
