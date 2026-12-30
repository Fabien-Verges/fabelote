// ── Le président, comme module de jeu ────────────────────────────────────────
// Le premier jeu du salon sans équipes, et le premier à taille de table
// variable : de trois à huit. C'est lui qui met à l'épreuve tout ce que la
// plateforme a d'agnostique.
//
// Il a aussi une forme que les jeux de plis n'ont pas : les joueurs SORTENT en
// cours de manche, à des moments différents. Le tour saute ceux qui ont fini, et
// « tout le monde a passé » veut dire « tous ceux qui jouent encore ».

import { Card52 } from '../shared/deck52';
import {
  Deal, applyExchange, applyPass, applyPlay, createDeal, legalFor, placesOf,
} from './deal';
import { Match, applyRound, createMatch, freshDeck } from './match';
import { presidentBot } from './bot';
import { roleName } from './rules';
import { random } from '../rng';
import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, SettingSpec, Settings, Startable,
  Step, TurnInfo, Validation,
} from '../types';
import { presidentViewFor } from './view';
import { T_DEALING, T_EXCHANGE, T_PLAY } from './timing';

export interface PresidentState {
  match: Match;
  deal:  Deal | null;
}

const TARGET_SCORES = [10, 20, 30] as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'target',
    kind: 'choice',
    label: 'Partie en',
    options: TARGET_SCORES.map((v) => ({ value: v, label: `${v} pts` })),
  },
  {
    id: 'noFinishOnTwo',
    kind: 'toggle',
    label: 'On ne finit pas sur un 2',
    hint: 'Le 2 reprend la main mais ne termine pas la manche.',
  },
];

type PresidentAction =
  | { k: 'play'; cardIds: string[] }
  | { k: 'pass' };

function startRound(state: PresidentState, seatCount: number): Step {
  const { deal, events } = createDeal(seatCount, freshDeck(), state.match.places);
  state.deal = deal;

  // Première manche : personne ne doit rien à personne, on distribue et on joue.
  // Ensuite, le tribut passe avant les cartes.
  const token = state.match.places ? 'exchange' : 'play';
  return { events, newHand: true, phase: { delay: T_DEALING, token } };
}

export const president: GameModule<PresidentState> = {
  id: 'president',
  label: 'Président',
  blurb: 'Se débarrasser de ses cartes le premier. Le dernier ressert à boire.',
  icon: '👑',
  stateVersion: 1,

  seats: {
    allowed: [3, 4, 5, 6, 7, 8],
    preferred: 4,
    // Chacun pour soi : le salon affiche une seule liste, dans l'ordre de la
    // table, plutôt que deux colonnes et un « contre ».
    teams: () => ({ kind: 'none' }),
  },

  settings: SETTINGS,

  defaultSettings: () => ({ target: 20, noFinishOnTwo: true }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;

    const target = data.target ?? 20;
    if (!TARGET_SCORES.includes(target as (typeof TARGET_SCORES)[number])) {
      return { ok: false, error: 'Score cible invalide.' };
    }
    const noFinishOnTwo = data.noFinishOnTwo ?? true;
    if (typeof noFinishOnTwo !== 'boolean') return { ok: false, error: 'Réglage invalide.' };

    return { ok: true, settings: { target: target as number, noFinishOnTwo } };
  },

  canStart(seatCount: number): Startable {
    if (seatCount < 3) return { ok: false, error: 'Il faut au moins trois joueurs.' };
    if (seatCount > 8) return { ok: false, error: 'Huit joueurs au maximum.' };
    return { ok: true };
  },

  settingsLine: (settings, seatCount) =>
    `à ${seatCount} · partie en ${settings.target} pts`,

  createMatch(seatCount: number, settings: Settings) {
    const state: PresidentState = {
      match: createMatch(Number(settings.target), seatCount),
      deal: null,
    };
    return { state, ...startRound(state, seatCount) };
  },

  turnOf(ctx): TurnInfo | null {
    const deal = ctx.state.deal;
    if (!deal || deal.phase !== 'playing') return null;
    return { seat: deal.turn, budget: T_PLAY, turnId: deal.turnId };
  },

  applyAction(ctx, seat, action): Outcome {
    const deal = ctx.state.deal;
    if (!deal) return { ok: false, error: 'Aucune partie en cours.' };

    const move = action as Partial<PresidentAction> | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    const count = ctx.seats.length;
    const noTwo = ctx.settings.noFinishOnTwo === true;

    if (move.k === 'pass') {
      const result = applyPass(deal, seat, count);
      if (!result.ok) return result;
      return finishIfScored(ctx, result.events);
    }

    if (move.k === 'play') {
      const ids = move.cardIds;
      if (!Array.isArray(ids) || ids.some((i) => typeof i !== 'string')) {
        return { ok: false, error: 'Cartes invalides.' };
      }
      const result = applyPlay(deal, seat, ids, count, noTwo);
      if (!result.ok) return result;
      return finishIfScored(ctx, result.events);
    }

    return { ok: false, error: 'Action invalide.' };
  },

  advance(ctx, token): Step {
    const state = ctx.state;
    const count = ctx.seats.length;

    if (token === 'exchange') {
      const events = applyExchange(state.deal!, count);
      // Le tribut se voit avant qu'on reprenne : il change la face de deux mains.
      return { events, phase: { delay: T_EXCHANGE, token: 'play' } };
    }

    if (token === 'play') {
      state.deal!.phase = 'playing';
      state.deal!.turnId++;
      return { events: [] };
    }

    return { events: [] };
  },

  /**
   * Un humain absent PASSE quand il le peut, et pose sa plus petite combinaison
   * quand il doit entamer : ne rien faire bloquerait la table, et poser au
   * hasard lui coûterait sa manche.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const deal = ctx.state.deal;
    if (!deal || deal.phase !== 'playing') return null;

    const noTwo = ctx.settings.noFinishOnTwo === true;
    const legal = legalFor(deal, seat, noTwo);
    const canPass = deal.pile.length > 0;

    if (kind !== 'bot') {
      if (canPass) return { k: 'pass' };
      if (legal.length === 0) return null;
      return { k: 'play', cardIds: legal[0].map((c) => c.id) };
    }

    const last = deal.pile[deal.pile.length - 1];
    const best = last ? { rank: last.rank as string, count: last.cards.length } : null;
    const pick = presidentBot().choose(legal, deal.hands[seat], best);

    if (pick === null) {
      if (canPass) return { k: 'pass' };
      // Obligé d'entamer et le bot n'a rien choisi : on pose le plus bas.
      return legal.length ? { k: 'play', cardIds: legal[0].map((c) => c.id) } : null;
    }
    return { k: 'play', cardIds: pick.map((c: Card52) => c.id) };
  },

  awaitsConsent: (ctx) => ctx.state.deal?.phase === 'scored' && !ctx.state.match.finished,

  onConsensus(ctx): Step | null {
    const state = ctx.state;
    if (state.match.finished) return null;
    if (!state.deal || state.deal.phase !== 'scored') return null;
    return startRound(state, ctx.seats.length);
  },

  viewFor: (ctx, seat) => presidentViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    return {
      scores: [...ctx.state.match.scores],
      round: ctx.state.match.round,
      line: `partie en ${ctx.state.match.target} pts`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({ match: state.match, deal: state.deal }) as never,

  deserialise(data): PresidentState | null {
    const bag = data as { match?: Match; deal?: Deal | null } | null;
    if (!bag || typeof bag !== 'object' || !bag.match) return null;
    return { match: bag.match, deal: bag.deal ?? null };
  },
};

/** La manche vient-elle de se terminer ? Alors on la verse au match. */
function finishIfScored(ctx: GameCtx<PresidentState>, events: GameEvent[]): Outcome {
  const state = ctx.state;
  const deal = state.deal!;
  if (deal.phase !== 'scored') return { ok: true, events };

  applyRound(state.match, deal.score!.order, deal.score!.awarded);

  if (state.match.finished) {
    return {
      ok: true,
      events: [...events, {
        t: 'matchEnd',
        winner: state.match.winner,
        totals: state.match.scores,
        role: roleName(0, ctx.seats.length),
      }],
      finished: true,
    };
  }

  // `phase: null` désarme franchement l'horloge : plus rien ne peut congédier le
  // récap, qui reste tant que la table n'a pas dit de passer à la suite. C'est
  // `onConsensus` qui lance la manche suivante.
  return { ok: true, events, phase: null };
}

export { placesOf };
