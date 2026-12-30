// ── Le poker, comme module de jeu ────────────────────────────────────────────
// Texas hold'em, en tournoi : tapis identiques, blindes montantes, on joue
// jusqu'au dernier debout.
//
// C'est le jeu qui a demandé le plus à la plateforme, et pour une raison
// précise : des sièges y MEURENT en cours de partie. Un joueur éliminé garde sa
// chaise et son nom mais ne reçoit plus de cartes, ne parle plus, et ne doit
// plus être attendu. `turnOf` le saute, et le contrat n'a rien eu à changer pour
// ça — l'état du module suffit à le dire.

import { Card52 } from '../shared/deck52';
import {
  Deal, DealScore, applyAction as applyBet, createDeal, isBetting, openPreflop, optionsFor,
  potTotal,
} from './deal';
import { LEVELS, Match, alive, applyHand, blinds, createMatch } from './match';
import { pokerBot } from './bot';
import { random } from '../rng';
import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, SeatEvents, SettingSpec, Settings,
  Startable, Step, TurnInfo, Validation,
} from '../types';
import { pokerViewFor } from './view';
import { T_ACT, T_DEALING, T_SHOWDOWN, T_STREET } from './timing';

export interface PokerState {
  match: Match;
  deal:  Deal | null;
}

const STACKS = [500, 1000, 2000] as const;
const SPEEDS = [6, 10, 16] as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'stack',
    kind: 'choice',
    label: 'Tapis de départ',
    options: STACKS.map((v) => ({ value: v, label: `${v} jetons` })),
  },
  {
    id: 'speed',
    kind: 'choice',
    label: 'Montée des blindes',
    hint: 'Toutes les n mains. Plus c’est court, plus le tournoi est bref.',
    options: [
      { value: 6,  label: 'Rapide',  hint: '6 mains' },
      { value: 10, label: 'Normale', hint: '10 mains' },
      { value: 16, label: 'Lente',   hint: '16 mains' },
    ],
  },
];

type PokerAction =
  | { k: 'fold' } | { k: 'check' } | { k: 'call' }
  | { k: 'raise'; to: number } | { k: 'allin' };

function toReveals(list: { to: number; events: GameEvent[] }[] | undefined): SeatEvents[] | undefined {
  if (!list || list.length === 0) return undefined;
  return list.map((r) => ({ seat: r.to, events: r.events }));
}

function startHand(state: PokerState): Step {
  const level = blinds(state.match);
  const { deal, events, reveals } = createDeal(
    state.match.stacks.length, state.match.stacks, state.match.button, level.small, level.big,
  );
  state.deal = deal;
  return {
    events,
    reveals: toReveals(reveals),
    newHand: true,
    phase: { delay: T_DEALING, token: 'preflop' },
  };
}

export const poker: GameModule<PokerState> = {
  id: 'poker',
  label: 'Poker',
  blurb: 'Texas hold’em en tournoi. Blindes montantes, dernier debout.',
  icon: '♠️',
  stateVersion: 1,

  seats: {
    allowed: [2, 3, 4, 5, 6, 7, 8],
    preferred: 4,
    teams: () => ({ kind: 'none' }),
  },

  settings: SETTINGS,

  defaultSettings: () => ({ stack: 1000, speed: 10 }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;
    const stack = data.stack ?? 1000;
    const speed = data.speed ?? 10;
    if (!STACKS.includes(stack as (typeof STACKS)[number])) {
      return { ok: false, error: 'Tapis invalide.' };
    }
    if (!SPEEDS.includes(speed as (typeof SPEEDS)[number])) {
      return { ok: false, error: 'Vitesse invalide.' };
    }
    return { ok: true, settings: { stack: stack as number, speed: speed as number } };
  },

  canStart(seatCount: number): Startable {
    if (seatCount < 2) return { ok: false, error: 'Il faut au moins deux joueurs.' };
    if (seatCount > 8) return { ok: false, error: 'Huit joueurs au maximum.' };
    return { ok: true };
  },

  settingsLine: (settings, seatCount) =>
    `à ${seatCount} · ${settings.stack} jetons · blindes toutes les ${settings.speed} mains`,

  createMatch(seatCount: number, settings: Settings) {
    const state: PokerState = {
      match: createMatch(seatCount, Number(settings.stack), Number(settings.speed), random(seatCount)),
      deal: null,
    };
    return { state, ...startHand(state) };
  },

  turnOf(ctx): TurnInfo | null {
    const deal = ctx.state.deal;
    if (!deal || !isBetting(deal)) return null;
    const seat = deal.turn;
    // Un siège éliminé, couché ou à tapis n'a plus rien à dire. Le sauter est
    // ce qui distingue ce jeu de tous les autres du salon.
    if (deal.out[seat] || deal.folded[seat] || deal.allIn[seat]) return null;
    return { seat, budget: T_ACT, turnId: deal.turnId };
  },

  applyAction(ctx, seat, action): Outcome {
    const deal = ctx.state.deal;
    if (!deal) return { ok: false, error: 'Aucune partie en cours.' };

    const move = action as Partial<PokerAction> | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    const kinds = ['fold', 'check', 'call', 'raise', 'allin'] as const;
    if (!kinds.includes(move.k as (typeof kinds)[number])) {
      return { ok: false, error: 'Action invalide.' };
    }

    const result = applyBet(
      deal, seat, move.k as (typeof kinds)[number],
      move.k === 'raise' ? (move as { to: number }).to : undefined,
    );
    if (!result.ok) return result;

    return afterAction(ctx, result.events);
  },

  advance(ctx, token): Step {
    const state = ctx.state;

    if (token === 'preflop') {
      const events = openPreflop(state.deal!);
      // Tout le monde est déjà à tapis sur les blindes : on déroule.
      return afterStep(ctx, events);
    }
    if (token === 'showdown') {
      // Les mains sont abattues ; le récap attend maintenant la table.
      return { events: [], phase: null };
    }
    return { events: [] };
  },

  /**
   * Un humain absent SE COUCHE, ou checke quand c'est gratuit. Miser à sa place
   * lui coûterait des jetons qu'il n'a pas engagés.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const deal = ctx.state.deal;
    if (!deal || !isBetting(deal)) return null;
    const o = optionsFor(deal, seat);

    if (kind !== 'bot') return o.canCheck ? { k: 'check' } : { k: 'fold' };

    const decision = pokerBot().decide({
      hole:  deal.hole[seat],
      board: deal.board,
      options: o,
      pot:   potTotal(deal),
      stack: deal.stacks[seat],
      live:  deal.folded.filter((f, i) => !f && !deal.out[i]).length,
      bigBlind: deal.bigBlind,
      roll: () => random(10_000) / 10_000,
    });
    return decision.kind === 'raise'
      ? { k: 'raise', to: decision.to }
      : { k: decision.kind };
  },

  awaitsConsent: (ctx) => ctx.state.deal?.phase === 'scored' && !ctx.state.match.finished,

  onConsensus(ctx): Step | null {
    const state = ctx.state;
    if (state.match.finished) return null;
    if (!state.deal || state.deal.phase !== 'scored') return null;
    return startHand(state);
  },

  viewFor: (ctx, seat) => pokerViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    const level = blinds(ctx.state.match);
    return {
      scores: [...ctx.state.match.stacks],
      round: ctx.state.match.hand,
      line: `blindes ${level.small}/${level.big}`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({ match: state.match, deal: state.deal }) as never,

  deserialise(data): PokerState | null {
    const bag = data as { match?: Match; deal?: Deal | null } | null;
    if (!bag || typeof bag !== 'object' || !bag.match) return null;
    return { match: bag.match, deal: bag.deal ?? null };
  },
};

/** Après une action : la main est-elle finie ? sinon, on continue. */
function afterAction(ctx: GameCtx<PokerState>, events: GameEvent[]): Outcome {
  return { ok: true, ...afterStep(ctx, events) };
}

/**
 * Ce qui suit un lot d'événements : rien, une pause pour voir le tableau, ou la
 * fin de la main.
 */
function afterStep(ctx: GameCtx<PokerState>, events: GameEvent[]): Step {
  const state = ctx.state;
  const deal = state.deal!;

  if (deal.phase === 'scored' && deal.score) {
    const record = applyHand(state.match, deal.stacks, deal.score.delta);
    const done = state.match.finished;

    const busted: GameEvent[] = record.busted.map((seat) => ({ t: 'busted', seat }));
    if (done) {
      return {
        events: [...events, ...busted, { t: 'matchEnd', winner: state.match.winner }],
        finished: true,
      };
    }
    // Le temps de voir les mains abattues avant le récap. Le récap lui-même n'a
    // pas de minuterie — `phase: null` désarme franchement l'horloge : c'est
    // `onConsensus` qui donne la main suivante.
    const showed = deal.score.showdown.length > 0;
    return {
      events: [...events, ...busted],
      phase: showed ? { delay: T_SHOWDOWN, token: 'showdown' } : null,
    };
  }

  // Un tableau vient de tomber : on le laisse voir.
  const street = events.some((e) => e.t === 'board');
  return street ? { events, phase: { delay: T_STREET, token: 'street' } } : { events };
}

export { LEVELS, alive };
