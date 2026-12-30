// ── Une donne de tarot ───────────────────────────────────────────────────────
// La machine à états d'une donne, et rien d'autre : ni horloge, ni sièges, ni
// socket. Six phases s'enchaînent, et chacune ne connaît que la suivante.
//
//   dealing → bidding → [calling] → [chien → ecart] → playing ⇄ trickEnd → scored
//
// Les crochets sont conditionnels. `calling` n'existe qu'à cinq joueurs, où le
// preneur appelle un roi et se découvre un partenaire qu'il ne connaît pas
// lui-même. `chien` et `ecart` n'existent qu'après une petite ou une garde : sur
// une garde sans ou une garde contre, le chien n'est jamais retourné et va
// directement dans un tas.
//
// Deux points méritent d'être lus avant de toucher à ce fichier.
//
// LES TAS SONT PAR SIÈGE, pas par camp. À cinq, le camp d'un joueur n'est connu
// qu'au moment où le roi appelé tombe — parfois au dernier pli. Ranger les plis
// par camp demanderait donc de savoir à l'avance ce que la donne cache ; les
// ranger par siège et n'additionner qu'à la fin ne demande rien.
//
// L'EXCUSE NE SE PERD PAS. Elle rentre toujours chez celui qui l'a jouée, et
// celui-ci doit une carte basse au vainqueur du pli. S'il n'en a pas encore
// — l'excuse jouée au premier pli — la dette est notée et payée à la fin. C'est
// la seule chose de ce fichier qui traverse les plis.

import { random } from '../rng';
import {
  EXCUSE, TarotCard, buildDeck78, countBouts, halfValue, parseCard, shuffle, sortHand,
} from './cards';
import { legalCards, trickWinner } from './rules';
import { Contract, CONTRACTS, contractRank } from './scoring';

export type Phase =
  | 'dealing' | 'bidding' | 'calling' | 'chien' | 'ecart'
  | 'playing' | 'trickEnd' | 'scored';

export interface DealShape {
  /** Cartes en main par joueur, et taille du chien. */
  hand: number;
  chien: number;
}

/** Ce que chaque table distribue. Le paquet fait toujours 78. */
export const SHAPES: Record<number, DealShape> = {
  3: { hand: 24, chien: 6 },
  4: { hand: 18, chien: 6 },
  5: { hand: 15, chien: 3 },
};

export interface Deal {
  seatCount: number;
  dealer:    number;
  turn:      number;
  turnId:    number;
  phase:     Phase;

  hands: TarotCard[][];
  chien: TarotCard[];
  /** Le chien a été retourné devant tout le monde. Faux sur une garde sans. */
  chienShown: boolean;

  /** L'annonce de chaque siège, null tant qu'il n'a pas parlé, 'pass' s'il a passé. */
  bids:     (Contract | 'pass' | null)[];
  contract: Contract | null;
  taker:    number | null;

  /** À cinq : la carte appelée, et le siège qui la détient une fois révélé. */
  called:   string | null;
  partner:  number | null;
  partnerRevealed: boolean;

  /** Les cartes écartées par le preneur, et celles qu'il a dû montrer. */
  ecart:      TarotCard[];
  ecartShown: string[];

  trick:       TarotCard[];
  trickSeats:  number[];
  leader:      number;
  trickCount:  number;

  /** Les plis ramassés, par siège. Additionnés par camp seulement à la fin. */
  won: TarotCard[][];
  /** Sièges à qui l'on doit une carte basse, pour cause d'excuse. */
  debts: { from: number; to: number }[];

  petitAuBout: 'taker' | 'defense' | null;
}

export interface Played { ok: true; events: GameEventish[] }
export type Result = Played | { ok: false; error: string };
type GameEventish = { t: string; [key: string]: unknown };

// ── Ouverture ────────────────────────────────────────────────────────────────

/**
 * Distribue.
 *
 * Trois par trois, comme à la main, et le chien construit une carte à la fois en
 * cours de route : ce n'est pas du folklore, c'est ce qui empêche le chien
 * d'être fait des dernières cartes du paquet. La contrainte « ni la première ni
 * la dernière » du règlement n'a plus d'objet une fois le paquet mélangé par
 * Fisher-Yates, mais la forme du tas, elle, se voit à l'écran.
 */
export function createDeal(seatCount: number, dealer: number): { deal: Deal; events: GameEventish[] } {
  const shape = SHAPES[seatCount];
  const deck = shuffle(buildDeck78());

  const hands: TarotCard[][] = Array.from({ length: seatCount }, () => []);
  const chien: TarotCard[] = [];

  // Le paquet se donne en PAQUETS : trois cartes à un joueur, ou une seule au
  // chien. On tire l'ordre de ces paquets, puis on impose la seule contrainte
  // du règlement qui se voie encore une fois le jeu battu — le chien ne prend
  // ni la toute première carte ni la toute dernière.
  const packets: ('hand' | 'chien')[] = [
    ...Array.from({ length: (seatCount * shape.hand) / 3 }, () => 'hand' as const),
    ...Array.from({ length: shape.chien }, () => 'chien' as const),
  ];
  for (let k = packets.length - 1; k > 0; k--) {
    const j = random(k + 1);
    [packets[k], packets[j]] = [packets[j], packets[k]];
  }
  for (const edge of [0, packets.length - 1]) {
    if (packets[edge] !== 'chien') continue;
    const swap = packets.findIndex((p, k) => p === 'hand' && k !== 0 && k !== packets.length - 1);
    [packets[edge], packets[swap]] = [packets[swap], packets[edge]];
  }

  let i = 0;
  let seat = (dealer + 1) % seatCount;
  for (const packet of packets) {
    if (packet === 'chien') { chien.push(deck[i++]); continue; }
    for (let k = 0; k < 3; k++) hands[seat].push(deck[i++]);
    seat = (seat + 1) % seatCount;
  }

  const deal: Deal = {
    seatCount,
    dealer,
    turn: (dealer + 1) % seatCount,
    turnId: 0,
    phase: 'dealing',
    hands: hands.map(sortHand),
    chien,
    chienShown: false,
    bids: Array.from({ length: seatCount }, () => null),
    contract: null,
    taker: null,
    called: null,
    partner: null,
    partnerRevealed: false,
    ecart: [],
    ecartShown: [],
    trick: [],
    trickSeats: [],
    leader: (dealer + 1) % seatCount,
    trickCount: 0,
    won: Array.from({ length: seatCount }, () => []),
    debts: [],
    petitAuBout: null,
  };

  return { deal, events: [{ t: 'dealt', hand: shape.hand, chien: shape.chien }] };
}

/** Ouvre les enchères. Appelé par le module quand l'animation est finie. */
export function openBidding(deal: Deal): GameEventish[] {
  deal.phase = 'bidding';
  deal.turn = (deal.dealer + 1) % deal.seatCount;
  deal.turnId++;
  return [{ t: 'bidding' }];
}

// ── Enchères ─────────────────────────────────────────────────────────────────

/** L'annonce la plus haute déjà faite, ou null. */
export function bestBid(deal: Deal): Contract | null {
  return deal.contract;
}

/** Ce qu'un siège peut encore annoncer. Une enchère doit dépasser la précédente. */
export function biddableFor(deal: Deal): Contract[] {
  const floor = deal.contract === null ? -1 : contractRank(deal.contract);
  return CONTRACTS.filter((c) => contractRank(c) > floor);
}

export function applyBid(deal: Deal, seat: number, bid: Contract | 'pass'): Result {
  if (deal.phase !== 'bidding') return { ok: false, error: 'Ce n’est pas le moment d’annoncer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas à toi de parler.' };
  if (bid !== 'pass' && !biddableFor(deal).includes(bid)) {
    return { ok: false, error: 'Il faut annoncer plus haut.' };
  }

  deal.bids[seat] = bid;
  const events: GameEventish[] = [{ t: 'bid', seat, bid }];

  if (bid !== 'pass') {
    deal.contract = bid;
    deal.taker = seat;
  }

  // Un tour de table, et un seul : au tarot chacun ne parle qu'une fois.
  if (deal.bids.every((b) => b !== null)) {
    if (deal.taker === null) {
      deal.phase = 'scored';
      events.push({ t: 'allPassed' });
      return { ok: true, events };
    }
    events.push({ t: 'bidEnd', taker: deal.taker, contract: deal.contract });
    events.push(...afterBidding(deal));
    return { ok: true, events };
  }

  deal.turn = (seat + 1) % deal.seatCount;
  deal.turnId++;
  return { ok: true, events };
}

/** Ce qui suit les enchères : l'appel à cinq, puis le chien. */
function afterBidding(deal: Deal): GameEventish[] {
  if (deal.seatCount === 5) {
    deal.phase = 'calling';
    deal.turn = deal.taker!;
    deal.turnId++;
    return [{ t: 'calling', seat: deal.taker }];
  }
  return openChien(deal);
}

// ── L'appel au roi, à cinq ───────────────────────────────────────────────────

/**
 * Ce que le preneur peut appeler.
 *
 * Un roi, normalement. S'il les a tous les quatre, une dame ; s'il a aussi les
 * quatre dames, un cavalier, et ainsi de suite. La règle est faite pour qu'il
 * existe toujours une carte appelable qu'il ne détient pas — sans quoi il
 * s'appellerait lui-même par force, alors que c'est un choix qu'il doit prendre.
 *
 * Il PEUT s'appeler lui-même en connaissance de cause : il joue alors seul
 * contre quatre, pour quatre parts au lieu de deux.
 */
export function callableFor(deal: Deal): string[] {
  const hand = new Set(deal.hands[deal.taker!].map((c) => c.id));
  for (const rank of ['R', 'D', 'C', 'V'] as const) {
    const ids = ['S', 'H', 'D', 'C'].map((s) => `${s}${rank}`);
    if (ids.some((id) => !hand.has(id))) return ids;
  }
  // Seize figures en main : cela veut dire quinze cartes qui sont toutes des
  // figures, ce qui n'existe pas. Le repli n'est là que pour ne pas rendre
  // une liste vide.
  return ['S', 'H', 'D', 'C'].map((s) => `${s}R`);
}

export function applyCall(deal: Deal, seat: number, cardId: string): Result {
  if (deal.phase !== 'calling') return { ok: false, error: 'Ce n’est pas le moment d’appeler.' };
  if (deal.taker !== seat) return { ok: false, error: 'C’est au preneur d’appeler.' };
  if (!callableFor(deal).includes(cardId)) return { ok: false, error: 'Cette carte ne s’appelle pas.' };

  deal.called = cardId;
  const holder = deal.hands.findIndex((h) => h.some((c) => c.id === cardId));

  /*
   * Le roi appelé peut être AU CHIEN. C'est le cas qui manque à toutes les
   * implémentations naïves — trois cartes sur soixante-dix-huit, donc une donne
   * à cinq sur vingt-cinq environ — et il ne rend pas la donne invalide : il
   * rend le preneur SEUL contre quatre.
   *
   * Reste à savoir si la table l'apprend. Sur une petite ou une garde, le chien
   * est retourné dans la seconde qui suit : tout le monde voit le roi et sait à
   * quoi s'en tenir. Sur une garde sans ou une garde contre, personne ne verra
   * jamais ce chien, et le preneur joue seul sans que ses adversaires le
   * sachent — ce qui est exactement le pari que ces contrats vendent.
   */
  const inChien = holder < 0;
  deal.partner = inChien ? seat : holder;

  const shownNext = deal.contract === 'petite' || deal.contract === 'garde';
  deal.partnerRevealed = holder === seat || (inChien && shownNext);

  const events: GameEventish[] = [{ t: 'called', seat, cardId }];
  if (deal.partnerRevealed) events.push({ t: 'alone', seat, inChien });
  events.push(...openChien(deal));
  return { ok: true, events };
}

// ── Le chien ─────────────────────────────────────────────────────────────────

/**
 * Retourne le chien, ou l'attribue sans le montrer.
 *
 * Sur une garde sans, il compte pour le preneur ; sur une garde contre, pour la
 * défense. Dans les deux cas personne ne le voit : c'est précisément le risque
 * que le contrat vend.
 */
function openChien(deal: Deal): GameEventish[] {
  const contract = deal.contract!;

  if (contract === 'gardeSans' || contract === 'gardeContre') {
    deal.phase = 'playing';
    deal.turn = deal.leader;
    deal.turnId++;
    return [{ t: 'chienHidden', to: contract === 'gardeSans' ? 'taker' : 'defense' }];
  }

  deal.chienShown = true;
  deal.phase = 'chien';
  deal.turn = deal.taker!;
  deal.turnId++;
  return [{ t: 'chien', cards: deal.chien.map((c) => c.id) }];
}

/** Le preneur ramasse le chien. Sa main grossit, et il doit maintenant écarter. */
export function takeChien(deal: Deal): GameEventish[] {
  deal.hands[deal.taker!] = sortHand([...deal.hands[deal.taker!], ...deal.chien]);
  deal.phase = 'ecart';
  deal.turn = deal.taker!;
  deal.turnId++;
  return [{ t: 'ecartOpen', count: deal.chien.length }];
}

/**
 * Ce qu'on n'a pas le droit d'écarter : les rois, l'excuse, et les atouts —
 * sauf s'il ne reste rien d'autre, auquel cas les atouts écartés sont MONTRÉS à
 * tout le monde, et un bout ne s'écarte jamais.
 */
export function discardableFor(deal: Deal): { free: TarotCard[]; trumps: TarotCard[] } {
  const hand = deal.hands[deal.taker!];
  const free = hand.filter((c) => c.kind === 'suit' && c.rank !== 'R');
  const trumps = hand.filter((c) => c.kind === 'atout' && c.atout !== 1 && c.atout !== 21);
  return { free, trumps };
}

export function applyEcart(deal: Deal, seat: number, ids: readonly string[]): Result {
  if (deal.phase !== 'ecart') return { ok: false, error: 'Ce n’est pas le moment d’écarter.' };
  if (deal.taker !== seat) return { ok: false, error: 'C’est au preneur d’écarter.' };
  if (ids.length !== deal.chien.length) {
    return { ok: false, error: `Il faut écarter ${deal.chien.length} cartes.` };
  }
  if (new Set(ids).size !== ids.length) return { ok: false, error: 'Deux fois la même carte.' };

  const hand = deal.hands[seat];
  const picked: TarotCard[] = [];
  for (const id of ids) {
    const card = hand.find((c) => c.id === id);
    if (!card) return { ok: false, error: 'Cette carte n’est pas dans ta main.' };
    picked.push(card);
  }

  const { free, trumps } = discardableFor(deal);
  const freeIds = new Set(free.map((c) => c.id));
  const trumpIds = new Set(trumps.map((c) => c.id));

  const chosenTrumps = picked.filter((c) => trumpIds.has(c.id));
  const chosenFree   = picked.filter((c) => freeIds.has(c.id));
  if (chosenTrumps.length + chosenFree.length !== picked.length) {
    return { ok: false, error: 'Ni roi, ni bout, ni excuse à l’écart.' };
  }
  // Un atout n'est écarté que par nécessité : il faut avoir épuisé les autres.
  if (chosenTrumps.length > 0 && chosenFree.length < free.length) {
    return { ok: false, error: 'On n’écarte un atout que si l’on ne peut pas faire autrement.' };
  }

  deal.hands[seat] = hand.filter((c) => !ids.includes(c.id));
  deal.ecart = picked;
  deal.ecartShown = chosenTrumps.map((c) => c.id);

  deal.phase = 'playing';
  deal.turn = deal.leader;
  deal.turnId++;

  return {
    ok: true,
    events: [
      { t: 'ecart', count: picked.length, shown: deal.ecartShown },
      { t: 'play' },
    ],
  };
}

// ── Le jeu ───────────────────────────────────────────────────────────────────

export function legalFor(deal: Deal, seat: number): TarotCard[] {
  if (deal.phase !== 'playing' || deal.turn !== seat) return [];
  return legalCards(deal.hands[seat], deal.trick);
}

export function applyPlay(deal: Deal, seat: number, cardId: string): Result {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de jouer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas à toi de jouer.' };

  const card = deal.hands[seat].find((c) => c.id === cardId);
  if (!card) return { ok: false, error: 'Cette carte n’est pas dans ta main.' };
  if (!legalFor(deal, seat).some((c) => c.id === cardId)) {
    return { ok: false, error: 'Cette carte n’est pas jouable.' };
  }

  deal.hands[seat] = deal.hands[seat].filter((c) => c.id !== cardId);
  deal.trick.push(card);
  deal.trickSeats.push(seat);

  const events: GameEventish[] = [{ t: 'played', seat, cardId }];

  // Le roi appelé tombe : le partenaire se découvre, et tout le monde apprend
  // d'un coup qui joue avec qui. C'est le moment le plus attendu d'une partie
  // à cinq, d'où son propre événement.
  if (!deal.partnerRevealed && deal.called !== null && cardId === deal.called) {
    deal.partnerRevealed = true;
    events.push({ t: 'partner', seat });
  }

  if (deal.trick.length < deal.seatCount) {
    deal.turn = (seat + 1) % deal.seatCount;
    deal.turnId++;
    return { ok: true, events };
  }

  deal.phase = 'trickEnd';
  deal.turnId++;
  return { ok: true, events };
}

/** Ramasse le pli, et rend la main. Appelé après la pause d'observation. */
export function afterTrick(deal: Deal): GameEventish[] {
  const index = trickWinner(deal.trick);
  const winner = deal.trickSeats[index];
  const events: GameEventish[] = [{
    t: 'trickEnd',
    winner,
    cards: deal.trick.map((c) => c.id),
    // Les sièges partent avec les cartes : `afterTrick` vide le pli juste après,
    // et le tapis a besoin de savoir QUI a joué quoi pour dessiner le rappel.
    seats: [...deal.trickSeats],
  }];

  // Les cartes du pli ont déjà quitté les mains : des mains vides ici veulent
  // dire qu'on vient de jouer le dernier pli. L'excuse et le petit y ont chacun
  // leur exception, d'où le besoin de le savoir.
  const last = deal.hands.every((h) => h.length === 0);

  for (const [i, card] of deal.trick.entries()) {
    const player = deal.trickSeats[i];
    if (card.kind === 'excuse' && !last) {
      // Elle rentre chez elle, et son propriétaire doit une carte basse.
      deal.won[player].push(card);
      if (player !== winner) payOrOwe(deal, player, winner);
    } else {
      deal.won[winner].push(card);
    }
  }

  // Le petit mené au dernier pli vaut dix points au camp qui ramasse ce pli.
  if (last && deal.trick.some((c) => c.atout === 1)) {
    deal.petitAuBout = sideOf(deal, winner) === 'taker' ? 'taker' : 'defense';
    events.push({ t: 'petitAuBout', winner });
  }

  deal.trick = [];
  deal.trickSeats = [];
  deal.trickCount++;
  deal.leader = winner;

  if (deal.hands.every((h) => h.length === 0)) {
    deal.phase = 'scored';
    return events;
  }

  deal.phase = 'playing';
  deal.turn = winner;
  deal.turnId++;
  return events;
}

/**
 * Le paiement de l'excuse : une carte à zéro et demi, tout de suite si le
 * débiteur en a une, notée sinon. Une excuse jouée au premier pli est le cas où
 * l'on ne peut pas payer sur-le-champ.
 */
function payOrOwe(deal: Deal, from: number, to: number): void {
  const index = deal.won[from].findIndex((c) => halfValue(c) === 1);
  if (index >= 0) {
    const [card] = deal.won[from].splice(index, 1);
    deal.won[to].push(card);
    return;
  }
  deal.debts.push({ from, to });
}

/** Solde les dettes d'excuse restées en suspens. Fait une fois, à la fin. */
export function settleDebts(deal: Deal): void {
  for (const debt of deal.debts) {
    const index = deal.won[debt.from].findIndex((c) => halfValue(c) === 1);
    if (index >= 0) {
      const [card] = deal.won[debt.from].splice(index, 1);
      deal.won[debt.to].push(card);
    }
  }
  deal.debts = [];
}

/** De quel camp est un siège. Le partenaire non encore révélé compte déjà. */
export function sideOf(deal: Deal, seat: number): 'taker' | 'defense' {
  if (seat === deal.taker) return 'taker';
  if (deal.partner !== null && seat === deal.partner) return 'taker';
  return 'defense';
}

/**
 * Toutes les cartes qui comptent pour le preneur, chien et écart compris.
 *
 * C'est ici que les quatre contrats se distinguent vraiment : sur une petite ou
 * une garde le preneur garde son écart ; sur une garde sans il encaisse un chien
 * qu'il n'a jamais vu ; sur une garde contre, il le laisse à la défense.
 */
export function takerCards(deal: Deal): TarotCard[] {
  const cards: TarotCard[] = [];
  for (let seat = 0; seat < deal.seatCount; seat++) {
    if (sideOf(deal, seat) === 'taker') cards.push(...deal.won[seat]);
  }
  if (deal.contract === 'petite' || deal.contract === 'garde') cards.push(...deal.ecart);
  if (deal.contract === 'gardeSans') cards.push(...deal.chien);
  return cards;
}

/**
 * Toutes les cartes d'une donne, où qu'elles soient. Sert à vérifier qu'on n'en
 * a ni créé ni perdu — l'invariant qui attrape une erreur d'excuse ou d'écart,
 * et il n'y en a pas d'autre.
 *
 * Le chien n'y figure que tant qu'il est un tas à part : après une petite ou une
 * garde, ses cartes sont passées dans la main du preneur puis, pour six d'entre
 * elles, dans l'écart — les compter en plus les compterait deux fois.
 */
export function allCards(deal: Deal): TarotCard[] {
  const taken = deal.phase !== 'dealing' && deal.phase !== 'bidding'
    && deal.phase !== 'calling' && deal.phase !== 'chien'
    && (deal.contract === 'petite' || deal.contract === 'garde');
  return [
    ...deal.hands.flat(),
    ...deal.won.flat(),
    ...deal.trick,
    ...deal.ecart,
    ...(taken ? [] : deal.chien),
  ];
}

export { EXCUSE, countBouts, parseCard };
