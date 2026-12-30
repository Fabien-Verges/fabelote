// ── La coinche, comme module de jeu ──────────────────────────────────────────
// Même forme que la belote, et pas une ligne partagée avec elle en dehors du
// paquet de 32. Ce n'est pas de la duplication distraite : voir l'en-tête de
// games/shared/deck32.ts, qui explique pourquoi une fonction de règles partagée
// entre les deux serait le chemin le plus court vers une régression de belote.

import type { Reaction } from '../../config';
import { CardId } from '../shared/deck32';
import { Atout } from './cards';
import {
  BidAction, Deal, afterTrick, applyBid, applyPlay, createDeal, gatherDeck, legalFor, openBidding,
} from './deal';
import { Match, advanceDealer, applyDealScore, createMatch, cutDeck, cutterOf } from './match';
import { coincheBot } from './bot';
import { CAPOT_VALUE, CONTRACT_VALUES } from './scoring';
import { random } from '../rng';
import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, SettingSpec, Settings, Startable,
  Step, TurnInfo, Validation,
} from '../types';
import { coincheViewFor } from './view';
import { T_BID, T_DEALING, T_DEALING_FIRST, T_PLAY, T_TRICK_END } from './timing';

export interface CoincheState {
  match: Match;
  deal:  Deal | null;
}

const TARGET_SCORES = [1000, 1500, 2000] as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'target',
    kind: 'choice',
    label: 'Score cible',
    options: TARGET_SCORES.map((v) => ({ value: v, label: `${v} pts` })),
  },
  {
    id: 'noTrump',
    kind: 'toggle',
    label: 'Sans-atout et tout-atout',
    hint: 'Deux contrats de plus à annoncer, où le valet n’est plus roi.',
  },
];

type CoincheAction =
  | { k: 'bid'; action: BidAction; value?: number; atout?: Atout }
  | { k: 'play'; cardId: string };

// ── Enchaînement ─────────────────────────────────────────────────────────────

function startDeal(state: CoincheState, dealer: number): Step {
  const match = state.match;
  const opening = state.deal === null;
  let cut: { by: number; at: number } | null = null;

  if (!opening) {
    match.deck = gatherDeck(state.deal!);
    const at = random(3, match.deck.length - 3);
    cutDeck(match, at);
    cut = { by: cutterOf(dealer), at };
  }

  const { deal, events } = createDeal(dealer, match.deck, cut);
  state.deal = deal;

  return {
    events,
    newHand: true,
    phase: { delay: opening ? T_DEALING_FIRST : T_DEALING, token: 'openBidding' },
  };
}

export const coinche: GameModule<CoincheState> = {
  id: 'coinche',
  label: 'Coinche',
  blurb: 'La belote où l’on annonce un contrat — et où l’on peut coincher.',
  // 🎴 plutôt que 🂡 : le bloc « Playing Cards » d'Unicode n'a pas de
  // présentation emoji, et ses caractères tombent en carré vide sur beaucoup de
  // systèmes. Celui-ci est un emoji standard, rendu partout.
  icon: '🎴',
  stateVersion: 1,

  seats: {
    allowed: [4],
    preferred: 4,
    teams: () => ({
      kind: 'fixed',
      teams: [[0, 2], [1, 3]],
      labels: ['Équipe A', 'Équipe B'],
    }),
  },

  settings: SETTINGS,

  defaultSettings: () => ({ target: 1000, noTrump: false }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;

    const target = data.target ?? 1000;
    if (!TARGET_SCORES.includes(target as (typeof TARGET_SCORES)[number])) {
      return { ok: false, error: 'Score cible invalide.' };
    }

    const noTrump = data.noTrump ?? false;
    if (typeof noTrump !== 'boolean') {
      return { ok: false, error: 'Réglage invalide.' };
    }

    return { ok: true, settings: { target: target as number, noTrump } };
  },

  canStart(seatCount: number): Startable {
    if (seatCount !== 4) return { ok: false, error: 'Il faut quatre joueurs pour commencer.' };
    return { ok: true };
  },

  settingsLine: (settings) =>
    `partie en ${settings.target} pts${settings.noTrump ? ' · sans-atout et tout-atout' : ''}`,

  createMatch(_seatCount: number, settings: Settings) {
    const firstDealer = random(4);
    const state: CoincheState = {
      match: createMatch(Number(settings.target), firstDealer),
      deal: null,
    };
    return { state, ...startDeal(state, firstDealer) };
  },

  turnOf(ctx): TurnInfo | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    if (deal.phase !== 'bidding' && deal.phase !== 'playing') return null;
    return {
      seat: deal.turn,
      budget: deal.phase === 'playing' ? T_PLAY : T_BID,
      turnId: deal.turnId,
    };
  },

  applyAction(ctx, seat, action): Outcome {
    const deal = ctx.state.deal;
    if (!deal) return { ok: false, error: 'Aucune partie en cours.' };

    const move = action as Partial<CoincheAction> | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    if (move.k === 'bid') {
      const kind = move.action;
      if (kind !== 'pass' && kind !== 'bid' && kind !== 'coinche' && kind !== 'surcoinche') {
        return { ok: false, error: 'Annonce invalide.' };
      }
      if (kind === 'bid') {
        const value = move.value;
        const atout = move.atout;
        if (typeof value !== 'number') return { ok: false, error: 'Annonce invalide.' };
        if (value !== CAPOT_VALUE && !CONTRACT_VALUES.includes(value as never)) {
          return { ok: false, error: 'Annonce invalide.' };
        }
        // Sans-atout et tout-atout ne se refusent pas à la validation générique :
        // ils dépendent d'un réglage de CETTE table.
        const allowed: Atout[] = ctx.settings.noTrump === true
          ? ['S', 'H', 'D', 'C', 'NT', 'AT']
          : ['S', 'H', 'D', 'C'];
        if (atout === undefined || !allowed.includes(atout)) {
          return { ok: false, error: 'Ce contrat n’est pas ouvert à cette table.' };
        }
      }

      const result = applyBid(deal, seat, kind, move.value, move.atout);
      if (!result.ok) return result;

      if (result.redeal) {
        const dealer = advanceDealer(ctx.state.match);
        return {
          ok: true,
          events: result.events,
          phase: { delay: T_TRICK_END, token: `redeal:${dealer}` },
        };
      }
      return { ok: true, events: result.events };
    }

    if (move.k === 'play') {
      if (typeof move.cardId !== 'string') return { ok: false, error: 'Carte invalide.' };
      const result = applyPlay(deal, seat, move.cardId as CardId);
      if (!result.ok) return result;

      if (deal.phase === 'trickEnd') {
        return {
          ok: true,
          events: result.events,
          phase: { delay: T_TRICK_END, token: 'afterTrick' },
        };
      }
      return { ok: true, events: result.events };
    }

    return { ok: false, error: 'Action invalide.' };
  },

  advance(ctx, token): Step {
    const state = ctx.state;

    if (token === 'openBidding') {
      openBidding(state.deal!);
      return { events: [] };
    }

    if (token.startsWith('redeal:')) {
      return startDeal(state, Number(token.slice(7)));
    }

    if (token === 'afterTrick') {
      const deal = state.deal!;
      const events: GameEvent[] = afterTrick(deal);

      if (deal.phase === 'scored') {
        applyDealScore(state.match, deal.score!, deal.taker!);
        if (state.match.finished) {
          events.push({
            t: 'matchEnd',
            winnerTeam: state.match.winnerTeam!,
            totals: state.match.scores,
          });
          return { events, finished: true };
        }
        // `phase: null` désarme franchement l'horloge : plus rien ne peut
        // congédier le récap, qui reste tant que la table n'a pas dit de passer à
        // la suite. C'est `onConsensus` qui donne la donne suivante.
        return { events, phase: null };
      }

      return { events };
    }

    return { events: [] };
  },

  /**
   * Joue pour un siège qui ne peut pas jouer pour lui-même.
   *
   * Un humain absent PASSE : prendre un contrat à la place de quelqu'un serait
   * présomptueux, et il sera peut-être revenu à la donne suivante. Il ne coinche
   * pas non plus — coincher à tort double les points de l'adversaire, ce n'est
   * pas une décision à prendre pour autrui.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    const isBot = kind === 'bot';
    const bot = coincheBot();

    if (deal.phase === 'bidding') {
      if (!isBot) return { k: 'bid', action: 'pass' };
      if (deal.awaitingSurcoinche) return { k: 'bid', action: 'pass' };

      const bidCtx = {
        hand: deal.hands[seat],
        contract: deal.contract,
        taker: deal.taker,
        seat,
        noTrump: ctx.settings.noTrump === true,
      };

      // Coincher passe avant d'annoncer : si l'on pense faire chuter, se relancer
      // par-dessus serait perdre la mise qu'on vient de repérer.
      if (deal.contract !== null && deal.atout !== null && deal.multiplier === 1
          && deal.taker !== null && seat % 2 !== deal.taker % 2) {
        if (bot.shouldCoinche({ ...bidCtx, contract: deal.contract, atout: deal.atout })) {
          return { k: 'bid', action: 'coinche' };
        }
      }

      const choice = bot.chooseBid(bidCtx);
      return choice.action === 'bid'
        ? { k: 'bid', action: 'bid', value: choice.value, atout: choice.atout }
        : { k: 'bid', action: 'pass' };
    }

    if (deal.phase === 'playing') {
      const legal = legalFor(deal, seat);
      if (legal.length === 0) return null;

      const card = isBot
        ? bot.chooseCard({
            hand: deal.hands[seat],
            legal,
            trick: deal.trick,
            atout: deal.atout!,
            seat,
            taker: deal.taker!,
            trickNumber: deal.tricks.length,
          })
        : legal[random(legal.length)];

      return { k: 'play', cardId: card.id };
    }

    return null;
  },

  awaitsConsent: (ctx) => ctx.state.deal?.phase === 'scored' && !ctx.state.match.finished,

  onConsensus(ctx): Step | null {
    const state = ctx.state;
    if (state.match.finished) return null;
    if (!state.deal || state.deal.phase !== 'scored') return null;
    return startDeal(state, advanceDealer(state.match));
  },

  viewFor: (ctx, seat) => coincheViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    return {
      scores: [...ctx.state.match.scores],
      round: ctx.state.match.dealNumber,
      line: `partie en ${ctx.state.match.target} pts`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({ match: state.match, deal: state.deal }) as never,

  deserialise(data): CoincheState | null {
    const bag = data as { match?: Match; deal?: Deal | null } | null;
    if (!bag || typeof bag !== 'object' || !bag.match) return null;
    return { match: bag.match, deal: bag.deal ?? null };
  },

  /**
   * Pas de banter pour l'instant : game/banter.ts est écrit pour la belote, dont
   * il lit le vocabulaire d'événements et les valeurs de cartes. Le champ est
   * optionnel dans le contrat exactement pour ça — un jeu peut se taire.
   */
};

export type { Reaction };
