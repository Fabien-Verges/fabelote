// ── Une manche de président ──────────────────────────────────────────────────
// Machine à états d'une manche : distribution, échange des rôles, jeu, comptage.
// Mute la manche en place et renvoie les événements dont le client a besoin.
//
// Ce que ce jeu a d'inhabituel par rapport aux trois autres du salon : les
// joueurs SORTENT en cours de manche, à des moments différents, et l'ordre de
// sortie est tout ce qui compte. Le tour doit donc sauter ceux qui ont fini, et
// « tout le monde a passé » ne veut pas dire « tout le monde », mais « tous ceux
// qui jouent encore ».

import { Card52, buildDeck52, nextSeatOf } from '../shared/deck52';
import { Play, bestCards, exchangeSize, legalPlays, roleName, strength, worstCards } from './rules';

export type DealPhase =
  | 'dealing'   // les cartes tombent
  | 'exchange'  // le trou du cul paie son tribut au président
  | 'playing'
  | 'scored';   // manche finie, récap à l'écran

export interface GameEvent {
  t: string;
  [key: string]: unknown;
}

export interface Deal {
  phase: DealPhase;

  /** SERVER-ONLY — ne jamais sérialiser vers le fil. */
  hands: Card52[][];

  /** Ce qui est posé, du plus ancien au plus récent. Vidé à chaque tour de table. */
  pile: Play[];
  /** Combien de cartes fait la combinaison en cours. Null si la table est vide. */
  count: number | null;

  /** Les sièges qui ont passé sur cette combinaison. */
  passed: boolean[];
  /** Les sièges qui n'ont plus de cartes, dans l'ordre où ils ont fini. */
  out: number[];

  turn:   number;
  turnId: number;
  /** Tours à sauter : poser la même hauteur que le précédent saute le suivant. */
  skip:   number;

  /** Les places de la manche PRÉCÉDENTE, par siège. Null à la première. */
  previous: number[] | null;

  score: DealScore | null;
}

export interface DealScore {
  /** Les sièges dans l'ordre d'arrivée. */
  order:   number[];
  /** Points marqués par siège à cette manche. */
  awarded: number[];
}

export type PlayResult =
  | { ok: true; events: GameEvent[] }
  | { ok: false; error: string };

/**
 * Distribue tout le paquet. À trois, cinq, six ou sept joueurs, 52 ne tombe pas
 * juste : certains ont une carte de plus, et c'est le jeu — celui qui commence
 * est le trou du cul de la manche précédente, pas celui qui a le plus de cartes.
 */
export function createDeal(
  seatCount: number,
  deck: Card52[],
  previous: number[] | null,
): { deal: Deal; events: GameEvent[] } {
  const hands: Card52[][] = Array.from({ length: seatCount }, () => []);
  deck.forEach((card, i) => hands[i % seatCount].push(card));

  // Le trou du cul entame : c'est sa maigre consolation.
  const opener = previous ? previous.indexOf(seatCount - 1) : 0;

  const deal: Deal = {
    phase: 'dealing',
    hands,
    pile: [],
    count: null,
    passed: Array.from({ length: seatCount }, () => false),
    out: [],
    turn: opener,
    turnId: 0,
    skip: 0,
    previous,
    score: null,
  };

  return {
    deal,
    events: [{ t: 'dealt', counts: hands.map((h) => h.length) }],
  };
}

/**
 * L'échange des rôles. Le trou du cul cède ses MEILLEURES cartes, le président
 * lui rend ses plus faibles — automatiquement.
 *
 * Le président choisit ce qu'il rend dans les règles complètes ; ici c'est
 * imposé. C'est une variante de table courante, et elle évite d'ajouter une
 * phase de sélection de cartes pour un gain de jeu mince : le président rend de
 * toute façon ses plus mauvaises cartes.
 */
export function applyExchange(deal: Deal, seatCount: number): GameEvent[] {
  if (!deal.previous) { deal.phase = 'playing'; deal.turnId++; return []; }

  const events: GameEvent[] = [];
  const seatAt = (place: number) => deal.previous!.indexOf(place);

  for (let place = 0; place < Math.floor(seatCount / 2); place++) {
    const size = exchangeSize(place, seatCount);
    if (size === 0) continue;

    const high = seatAt(place);                 // président, vice-président…
    const low  = seatAt(seatCount - 1 - place); // … et leurs symétriques
    if (high < 0 || low < 0) continue;

    const given   = bestCards(deal.hands[low], size);
    const dropped = worstCards(deal.hands[high], size);

    deal.hands[low]  = deal.hands[low].filter((c) => !given.includes(c));
    deal.hands[high] = deal.hands[high].filter((c) => !dropped.includes(c));
    deal.hands[high].push(...given);
    deal.hands[low].push(...dropped);

    events.push({
      t: 'exchange',
      from: low, to: high, count: size,
      fromRole: roleName(seatCount - 1 - place, seatCount),
      toRole:   roleName(place, seatCount),
    });
  }

  deal.phase = 'playing';
  deal.turnId++;
  return events;
}

/** Les combinaisons que `seat` peut poser maintenant. */
export function legalFor(deal: Deal, seat: number, noFinishOnTwo: boolean): Card52[][] {
  if (deal.phase !== 'playing' || deal.turn !== seat) return [];
  const last = deal.pile[deal.pile.length - 1];
  const best = last ? { rank: last.rank, count: last.cards.length } : null;
  return legalPlays(deal.hands[seat], best, noFinishOnTwo);
}

/** Les sièges qui jouent encore : ni sortis, ni passés sur cette combinaison. */
function active(deal: Deal): number[] {
  const seats: number[] = [];
  deal.hands.forEach((hand, seat) => {
    if (hand.length > 0 && !deal.out.includes(seat)) seats.push(seat);
  });
  return seats;
}

function stillIn(deal: Deal): number[] {
  return active(deal).filter((s) => !deal.passed[s]);
}

/** Le prochain à parler, en sautant les sortis, les passés, et les sautés. */
function advance(deal: Deal, seatCount: number): void {
  const eligible = stillIn(deal);
  if (eligible.length === 0) return;

  let seat = deal.turn;
  let hops = deal.skip + 1;
  deal.skip = 0;

  while (hops > 0) {
    seat = nextSeatOf(seat, seatCount);
    if (eligible.includes(seat)) hops--;
    // Sécurité : si le tour boucle sans trouver personne, on s'arrête là.
    if (seat === deal.turn && !eligible.includes(seat)) break;
  }
  deal.turn = seat;
  deal.turnId++;
}

export function applyPlay(
  deal: Deal,
  seat: number,
  cardIds: string[],
  seatCount: number,
  noFinishOnTwo: boolean,
): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de jouer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (!Array.isArray(cardIds) || cardIds.length === 0) return { ok: false, error: 'Choisis des cartes.' };

  const legal = legalFor(deal, seat, noFinishOnTwo);
  const wanted = [...cardIds].sort().join(',');
  const match = legal.find((c) => [...c].map((x) => x.id).sort().join(',') === wanted);
  if (!match) return { ok: false, error: 'Cette combinaison n’est pas jouable.' };

  const rank = match[0].rank;
  const last = deal.pile[deal.pile.length - 1];

  deal.hands[seat] = deal.hands[seat].filter((c) => !match.includes(c));
  deal.pile.push({ seat, cards: match, rank });
  deal.count = match.length;

  const events: GameEvent[] = [{ t: 'played', seat, cards: match, rank }];

  // « Tu dames » : poser exactement la même hauteur que le précédent saute le
  // joueur suivant. C'est la seule façon de reprendre la main sans monter.
  if (last && last.rank === rank) {
    deal.skip = 1;
    events.push({ t: 'skipped', seat });
  }

  if (deal.hands[seat].length === 0) {
    deal.out.push(seat);
    events.push({ t: 'out', seat, place: deal.out.length - 1,
      role: roleName(deal.out.length - 1, seatCount) });
  }

  // Il ne reste qu'un joueur avec des cartes : la manche est finie, il est
  // dernier d'office. Le faire jouer seul n'apprendrait rien à personne.
  if (active(deal).length <= 1) {
    for (const seat of active(deal)) deal.out.push(seat);
    return { ok: true, events: [...events, ...finish(deal, seatCount)] };
  }

  advance(deal, seatCount);

  // Tout le monde a passé derrière : la table se vide et le dernier à avoir
  // posé reprend la main.
  if (stillIn(deal).length <= 1 && deal.pile.length > 0) {
    events.push(...clearPile(deal, seatCount));
  }

  return { ok: true, events };
}

export function applyPass(deal: Deal, seat: number, seatCount: number): PlayResult {
  if (deal.phase !== 'playing') return { ok: false, error: 'Ce n’est pas le moment de jouer.' };
  if (deal.turn !== seat) return { ok: false, error: 'Ce n’est pas ton tour.' };
  if (deal.pile.length === 0) return { ok: false, error: 'Il faut entamer.' };

  deal.passed[seat] = true;
  const events: GameEvent[] = [{ t: 'passed', seat }];

  advance(deal, seatCount);

  if (stillIn(deal).length <= 1) {
    events.push(...clearPile(deal, seatCount));
  }

  return { ok: true, events };
}

/**
 * La table se vide. Celui qui a posé en dernier reprend — s'il a fini entre
 * temps, c'est son voisin encore en jeu.
 */
function clearPile(deal: Deal, seatCount: number): GameEvent[] {
  const leader = deal.pile[deal.pile.length - 1]?.seat ?? deal.turn;
  deal.pile = [];
  deal.count = null;
  deal.passed = deal.passed.map(() => false);
  deal.skip = 0;

  const playing = active(deal);
  if (playing.length === 0) return [];

  let seat = leader;
  let guard = 0;
  while (!playing.includes(seat) && guard++ < seatCount) seat = nextSeatOf(seat, seatCount);
  deal.turn = seat;
  deal.turnId++;

  return [{ t: 'pileCleared', lead: seat }];
}

/** La manche est finie : on distribue les points selon l'ordre d'arrivée. */
function finish(deal: Deal, seatCount: number): GameEvent[] {
  const awarded = Array.from({ length: seatCount }, () => 0);
  deal.out.forEach((seat, place) => { awarded[seat] = seatCount - 1 - place; });

  deal.score = { order: [...deal.out], awarded };
  deal.phase = 'scored';
  deal.turnId++;

  return [{ t: 'roundEnd', order: deal.out, awarded }];
}

/** Les places par siège, pour la manche suivante. */
export function placesOf(deal: Deal, seatCount: number): number[] {
  const places = Array.from({ length: seatCount }, () => seatCount - 1);
  deal.out.forEach((seat, place) => { places[seat] = place; });
  return places;
}

export { buildDeck52, strength };
