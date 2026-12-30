// ── Le tarot, comme module de jeu ────────────────────────────────────────────
// Le sixième et dernier jeu du salon, et le plus gros : soixante-dix-huit
// cartes, cinq contrats, un chien, un écart, et — à cinq — un partenaire que
// personne ne connaît, pas même lui, jusqu'à ce que le roi appelé tombe.
//
// Il ne partage aucune règle avec les autres jeux. Voir l'en-tête de
// games/shared/deck32.ts pour pourquoi : une fonction de règles partagée entre
// deux jeux de plis est le chemin le plus court vers une régression dans celui
// qu'on ne modifiait pas.

import { random } from '../rng';
import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, SettingSpec, Settings, Startable,
  Step, TurnInfo, Validation,
} from '../types';
import { TarotCard } from './cards';
import {
  Deal, SHAPES, afterTrick, applyBid, applyCall, applyEcart, applyPlay, callableFor,
  createDeal, discardableFor, legalFor, openBidding, settleDebts, sideOf, takeChien, takerCards,
} from './deal';
import { DealRecord, Match, advanceDealer, applyDealScore, createMatch, totalDeals } from './match';
import { CONTRACT_LABEL, Contract, DealScore, scoreDeal } from './scoring';
import { tarotBot } from './bot';
import { labelOf, tarotViewFor } from './view';
import {
  T_BID, T_CALL, T_CHIEN, T_DEALING, T_DEALING_FIRST, T_ECART, T_PLAY, T_TRICK_END,
} from './timing';

export interface TarotState {
  match: Match;
  deal:  Deal | null;
  /** Le dernier pli ramassé, gardé pour le rappel du tapis. */
  lastTrick: { seat: number; id: string }[] | null;
  /** Le décompte de la donne qui vient de finir. */
  score: DealScore | null;
}

const ROUNDS = [1, 2, 3] as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'rounds',
    kind: 'choice',
    label: 'Longueur',
    hint: 'Un tour, c’est une donne pour chacun.',
    options: [
      { value: 1, label: '1 tour',  hint: 'court' },
      { value: 2, label: '2 tours', hint: 'une partie' },
      { value: 3, label: '3 tours', hint: 'une soirée' },
    ],
  },
];

type TarotAction =
  | { k: 'bid'; bid: Contract | 'pass' }
  | { k: 'call'; cardId: string }
  | { k: 'ecart'; cardIds: string[] }
  | { k: 'play'; cardId: string };

// ── Enchaînement ─────────────────────────────────────────────────────────────

function startDeal(state: TarotState, dealer: number): Step {
  const opening = state.deal === null;
  const { deal, events } = createDeal(state.match.seatCount, dealer);
  state.deal = deal;
  state.lastTrick = null;
  state.score = null;

  return {
    events,
    newHand: true,
    phase: { delay: opening ? T_DEALING_FIRST : T_DEALING, token: 'openBidding' },
  };
}

/**
 * Clôt la donne : solde les dettes d'excuse, compte, et range.
 *
 * L'ordre compte. `settleDebts` déplace des cartes entre les tas ; compter avant
 * lui donnerait les points de l'excuse au mauvais camp dans le cas — réel — où
 * elle a été jouée au premier pli.
 */
function closeDeal(state: TarotState): GameEvent[] {
  const deal = state.deal!;
  settleDebts(deal);

  const score = scoreDeal({
    seatCount: deal.seatCount,
    taker: deal.taker!,
    partner: deal.partner,
    contract: deal.contract!,
    takerCards: takerCards(deal),
    petitAuBout: deal.petitAuBout,
  });
  state.score = score;

  const record: DealRecord = {
    taker: deal.taker!,
    contract: CONTRACT_LABEL[deal.contract!],
    gap: Math.ceil(Math.abs(score.diffHalf) / 2) * (score.diffHalf >= 0 ? 1 : -1),
    bouts: score.bouts,
    delta: score.delta,
  };
  applyDealScore(state.match, record);

  return [{
    t: 'dealEnd',
    taker: deal.taker,
    contract: deal.contract,
    bouts: score.bouts,
    delta: score.delta,
  }];
}

export const tarot: GameModule<TarotState> = {
  id: 'tarot',
  label: 'Tarot',
  blurb: 'Soixante-dix-huit cartes, un chien, et un partenaire qu’on ignore.',
  icon: '🃏',
  stateVersion: 1,

  seats: {
    allowed: [3, 4, 5],
    preferred: 4,
    // À trois et à quatre, le preneur est seul contre les autres ; à cinq il
    // appelle un roi et se découvre un partenaire en cours de route. Aucune de
    // ces deux formes ne se dessine dans un salon : les camps naissent de
    // l'enchère, pas des chaises.
    teams: () => ({ kind: 'dynamic', label: 'Le preneur contre les autres' }),
  },

  settings: SETTINGS,

  defaultSettings: () => ({ rounds: 2 }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;
    const rounds = data.rounds ?? 2;
    if (!ROUNDS.includes(rounds as (typeof ROUNDS)[number])) {
      return { ok: false, error: 'Longueur invalide.' };
    }
    return { ok: true, settings: { rounds: rounds as number } };
  },

  canStart(seatCount: number): Startable {
    if (!SHAPES[seatCount]) return { ok: false, error: 'Le tarot se joue à trois, quatre ou cinq.' };
    return { ok: true };
  },

  settingsLine: (settings, seatCount) =>
    `à ${seatCount} · ${Number(settings.rounds) * seatCount} donnes`,

  createMatch(seatCount: number, settings: Settings) {
    const dealer = random(seatCount);
    const state: TarotState = {
      match: createMatch(seatCount, Number(settings.rounds), dealer),
      deal: null,
      lastTrick: null,
      score: null,
    };
    return { state, ...startDeal(state, dealer) };
  },

  turnOf(ctx): TurnInfo | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    const budget = {
      bidding: T_BID, calling: T_CALL, ecart: T_ECART, playing: T_PLAY,
    }[deal.phase as 'bidding' | 'calling' | 'ecart' | 'playing'];
    if (budget === undefined) return null;
    return { seat: deal.turn, budget, turnId: deal.turnId };
  },

  applyAction(ctx, seat, action): Outcome {
    const deal = ctx.state.deal;
    if (!deal) return { ok: false, error: 'Aucune partie en cours.' };

    const move = action as Partial<TarotAction> | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    if (move.k === 'bid') {
      const bid = move.bid;
      if (bid !== 'pass' && !['petite', 'garde', 'gardeSans', 'gardeContre'].includes(bid as string)) {
        return { ok: false, error: 'Annonce invalide.' };
      }
      const result = applyBid(deal, seat, bid as Contract | 'pass');
      if (!result.ok) return result;

      // Tout le monde a passé : le récap le dit, et la table redonne quand elle
      // a fini de le lire — comme après une donne jouée.
      if (deal.phase === 'scored' && deal.taker === null) {
        return { ok: true, events: result.events as GameEvent[], phase: null };
      }
      // Le chien vient d'être retourné : on laisse le temps de le lire.
      if (deal.phase === 'chien') {
        return {
          ok: true,
          events: result.events as GameEvent[],
          phase: { delay: T_CHIEN, token: 'takeChien' },
        };
      }
      return { ok: true, events: result.events as GameEvent[] };
    }

    if (move.k === 'call') {
      if (typeof move.cardId !== 'string') return { ok: false, error: 'Carte invalide.' };
      const result = applyCall(deal, seat, move.cardId);
      if (!result.ok) return result;
      if (deal.phase === 'chien') {
        return {
          ok: true,
          events: result.events as GameEvent[],
          phase: { delay: T_CHIEN, token: 'takeChien' },
        };
      }
      return { ok: true, events: result.events as GameEvent[] };
    }

    if (move.k === 'ecart') {
      const ids = move.cardIds;
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) {
        return { ok: false, error: 'Écart invalide.' };
      }
      const result = applyEcart(deal, seat, ids);
      if (!result.ok) return result;
      return { ok: true, events: result.events as GameEvent[] };
    }

    if (move.k === 'play') {
      if (typeof move.cardId !== 'string') return { ok: false, error: 'Carte invalide.' };
      const result = applyPlay(deal, seat, move.cardId);
      if (!result.ok) return result;

      if (deal.phase === 'trickEnd') {
        return {
          ok: true,
          events: result.events as GameEvent[],
          phase: { delay: T_TRICK_END, token: 'afterTrick' },
        };
      }
      return { ok: true, events: result.events as GameEvent[] };
    }

    return { ok: false, error: 'Action invalide.' };
  },

  advance(ctx, token): Step {
    const state = ctx.state;

    if (token === 'openBidding') {
      return { events: openBidding(state.deal!) as GameEvent[] };
    }

    if (token === 'takeChien') {
      return { events: takeChien(state.deal!) as GameEvent[] };
    }

    if (token === 'afterTrick') {
      const deal = state.deal!;
      const events = afterTrick(deal) as GameEvent[];
      const end = events.find((e) => e.t === 'trickEnd');
      if (end) {
        const cards = end.cards as string[];
        const seats = end.seats as number[];
        state.lastTrick = cards.map((id, i) => ({ seat: seats[i], id }));
      }

      if (deal.phase === 'scored') {
        events.push(...closeDeal(state));
        if (state.match.finished) {
          events.push({
            t: 'matchEnd',
            winner: state.match.winner,
            totals: state.match.scores,
          });
          return { events, finished: true };
        }
        // `phase: null` désarme franchement l'horloge : plus rien ne peut
        // congédier le récap. C'est `onConsensus` qui donne la donne suivante.
        return { events, phase: null };
      }

      return { events };
    }

    return { events: [] };
  },

  /**
   * Joue pour un siège qui ne peut pas jouer pour lui-même.
   *
   * Un humain absent PASSE, comme à la coinche : prendre un contrat à sa place
   * serait présomptueux, et il sera peut-être revenu à la donne suivante. En
   * revanche, s'il est preneur et qu'il doit écarter, il faut bien écarter —
   * une donne bloquée sur un écart qui ne vient pas est pire qu'un écart
   * médiocre. Le bot le fait alors à sa place.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    const isBot = kind === 'bot';
    const bot = tarotBot();

    if (deal.phase === 'bidding') {
      if (!isBot) return { k: 'bid', bid: 'pass' };
      return {
        k: 'bid',
        bid: bot.chooseBid({
          hand: deal.hands[seat],
          floor: deal.contract,
          seatCount: deal.seatCount,
          roll: () => random(10_000) / 10_000,
        }),
      };
    }

    if (deal.phase === 'calling') {
      return { k: 'call', cardId: bot.chooseCall(deal.hands[seat], callableFor(deal)) };
    }

    if (deal.phase === 'ecart') {
      const { free, trumps } = discardableFor(deal);
      const picked = bot.chooseEcart({
        hand: deal.hands[seat], free, trumps, count: deal.chien.length,
      });
      return { k: 'ecart', cardIds: picked.map((c) => c.id) };
    }

    if (deal.phase === 'playing') {
      const legal = legalFor(deal, seat);
      if (legal.length === 0) return null;

      const card = isBot
        ? bot.chooseCard({
            hand: deal.hands[seat],
            legal,
            trick: deal.trick,
            trickSeats: deal.trickSeats,
            seat,
            friends: friendsOf(deal, seat),
            last: deal.hands[seat].length === 1,
          })
        : legal[random(legal.length)];

      return { k: 'play', cardId: card.id };
    }

    return null;
  },

  awaitsConsent: (ctx) =>
    ctx.state.deal?.phase === 'scored' && !ctx.state.match.finished,

  // Une donne où tout le monde a passé s'efface comme une autre : le récap dit
  // qu'on redonne, et la table redonne quand elle a fini de le lire.
  onConsensus(ctx): Step | null {
    const state = ctx.state;
    if (state.match.finished) return null;
    if (!state.deal || state.deal.phase !== 'scored') return null;
    return startDeal(state, advanceDealer(state.match));
  },

  viewFor: (ctx, seat) => tarotViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    const match = ctx.state.match;
    return {
      scores: [...match.scores],
      round: match.played,
      line: `${totalDeals(match)} donnes`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({
    match: state.match, deal: state.deal, lastTrick: state.lastTrick, score: state.score,
  }) as never,

  deserialise(data): TarotState | null {
    const bag = data as Partial<TarotState> | null;
    if (!bag || typeof bag !== 'object' || !bag.match) return null;
    return {
      match: bag.match,
      deal: bag.deal ?? null,
      lastTrick: bag.lastTrick ?? null,
      score: bag.score ?? null,
    };
  },
};

/**
 * Les alliés d'un siège, TELS QU'IL LES CONNAÎT.
 *
 * C'est la subtilité du tarot à cinq, et le bot n'a pas le droit d'y échapper :
 * le preneur ignore qui détient le roi qu'il a appelé, et les défenseurs
 * ignorent lequel d'entre eux n'en est pas un. Seul l'appelé sait, dès l'appel.
 * Donner au bot la réponse avant l'heure rendrait une table de bots injouable —
 * ils se passeraient les plis avec une clairvoyance qu'aucun humain n'a.
 */
function friendsOf(deal: Deal, seat: number): number[] {
  const knowsPartner = deal.partnerRevealed || seat === deal.partner;
  const partner = knowsPartner ? deal.partner : null;

  const iTake = seat === deal.taker || (partner !== null && seat === partner);

  const friends: number[] = [];
  for (let s = 0; s < deal.seatCount; s++) {
    const theyTake = s === deal.taker || (partner !== null && s === partner);
    if (theyTake === iTake) friends.push(s);
  }
  return friends;
}

export type { TarotCard };
