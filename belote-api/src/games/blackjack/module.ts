// ── Le blackjack, comme module de jeu ────────────────────────────────────────
// Le premier jeu du salon qui se joue SEUL si l'on veut : l'adversaire est le
// croupier, que le module joue lui-même. Il n'occupe pas de siège, et ses cartes
// tombent au rythme des minuteries de phase.
//
// L'autre nouveauté est que la table entière mise EN MÊME TEMPS. Le contrat ne
// connaît qu'un siège à la fois, et n'a pas eu à changer : `applyAction` accepte
// n'importe quel siège dont on attend la réponse, et le `turnId` reste le même
// jusqu'à la dernière — sans quoi la mise du voisin périmerait la vôtre.

import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, PhaseTimer, SettingSpec, Settings, Startable, Step,
  TurnInfo, Validation,
} from '../types';
import { random } from '../rng';
import {
  MoveKind, Round, answerInsurance, createRound, dealerDone, dealerStep, open, optionsFor, pendingSeats,
  placeBet, play, settle,
} from './deal';
import { Match, RESHUFFLE_UNDER, applyRound, createMatch, freshShoe } from './match';
import { basicStrategy, botBet } from './bot';
import { blackjackViewFor, waitingOn } from './view';
import { T_BET, T_DEALER, T_INSURANCE, T_PLAY, T_SETTLE, dealingTime } from './timing';

export interface BlackjackState {
  match: Match;
  round: Round;
}

const BANKS  = [500, 1000, 2500, 5000] as const;
const MINS   = [5, 10, 25, 50, 100] as const;
const ROUNDS = [10, 20, 40, 0] as const;

const DEFAULTS = { bank: 1000, minBet: 10, rounds: 20 } as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'bank',
    kind: 'choice',
    label: 'Argent de départ',
    options: BANKS.map((v) => ({ value: v, label: `${v}`, hint: 'jetons' })),
  },
  {
    id: 'minBet',
    kind: 'choice',
    label: 'Mise minimum',
    options: MINS.map((v) => ({ value: v, label: `${v}` })),
  },
  {
    id: 'rounds',
    kind: 'choice',
    label: 'Durée de la partie',
    hint: 'La partie s’arrête aussi quand tous les joueurs sont ruinés.',
    options: ROUNDS.map((v) => (v === 0
      ? { value: v, label: 'Sans limite' }
      : { value: v, label: `${v} mains` })),
  },
];

const MOVES: readonly MoveKind[] = ['hit', 'stand', 'double', 'split', 'surrender'];

function startRound(state: BlackjackState): Step {
  const events: GameEvent[] = [];
  if (state.match.shoe.length < RESHUFFLE_UNDER) {
    state.match.shoe = freshShoe();
    events.push({ t: 'shuffle' });
  }
  state.round = createRound(state.match, state.round.turnId + 1);
  return { events, newHand: true, phase: null };
}

/** Ce qui suit un lot d'événements, selon la phase où il nous a menés. */
function follow(ctx: GameCtx<BlackjackState>, events: GameEvent[]): Step {
  if (ctx.state.round.phase === 'scored') return close(ctx, events);
  const phase = timerFor(ctx.state.round);
  return phase ? { events, phase } : { events };
}

/**
 * La minuterie que cet état attend, déduite de lui seul. C'est ce qui permet de
 * la réarmer après une pause, même relue sur le disque.
 */
function timerFor(round: Round): PhaseTimer | null {
  if (round.phase === 'dealing') {
    const playing = round.seats.filter((s) => s.hands.length > 0).length;
    return { delay: dealingTime(playing), token: 'open' };
  }
  if (round.phase === 'dealer') {
    return dealerDone(round)
      ? { delay: T_SETTLE, token: 'settle' }
      : { delay: T_DEALER, token: 'dealer' };
  }
  return null;
}

/** Verse la main à la partie. Le récap n'a pas de minuterie : la table l'efface. */
function close(ctx: GameCtx<BlackjackState>, events: GameEvent[]): Step {
  const { match, round } = ctx.state;
  const humans = ctx.seats.flatMap((s, i) => (s && (!s.isBot || s.standIn) ? [i] : []));
  const ruined = applyRound(match, round.delta!, humans);
  const all = [...events, ...ruined.map((seat) => ({ t: 'ruined', seat }))];
  return match.finished
    ? { events: [...all, { t: 'matchEnd' }], phase: null, finished: true }
    : { events: all, phase: null };
}

export const blackjack: GameModule<BlackjackState> = {
  id: 'blackjack',
  label: 'Blackjack',
  blurb: 'Seul ou à huit, tous contre le croupier. Vingt et un, et pas un de plus.',
  icon: '🎩',
  stateVersion: 1,

  /** Une carte tirée doit avoir le temps de tomber avant la décision suivante. */
  botPace: { min: 900, max: 1500 },

  seats: {
    allowed: [1, 2, 3, 4, 5, 6, 7, 8],
    preferred: 4,
    teams: () => ({ kind: 'none' }),
  },

  settings: SETTINGS,

  defaultSettings: () => ({ ...DEFAULTS }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;
    const bank   = data.bank   ?? DEFAULTS.bank;
    const minBet = data.minBet ?? DEFAULTS.minBet;
    const rounds = data.rounds ?? DEFAULTS.rounds;
    if (!BANKS.includes(bank as (typeof BANKS)[number])) {
      return { ok: false, error: 'Argent de départ invalide.' };
    }
    if (!MINS.includes(minBet as (typeof MINS)[number])) {
      return { ok: false, error: 'Mise minimum invalide.' };
    }
    if (!ROUNDS.includes(rounds as (typeof ROUNDS)[number])) {
      return { ok: false, error: 'Durée invalide.' };
    }
    return {
      ok: true,
      settings: { bank: bank as number, minBet: minBet as number, rounds: rounds as number },
    };
  },

  canStart(seatCount: number): Startable {
    if (seatCount < 1) return { ok: false, error: 'Il faut au moins un joueur.' };
    if (seatCount > 8) return { ok: false, error: 'Huit joueurs au maximum.' };
    return { ok: true };
  },

  settingsLine: (settings, seatCount) =>
    `${seatCount === 1 ? 'en solo' : `à ${seatCount}`} · ${settings.bank} jetons · mise min. ${settings.minBet}`
    + (settings.rounds ? ` · ${settings.rounds} mains` : ''),

  createMatch(seatCount: number, settings: Settings) {
    const match = createMatch(
      seatCount, Number(settings.bank), Number(settings.minBet), Number(settings.rounds),
    );
    const state: BlackjackState = { match, round: createRound(match, 1) };
    return { state, events: [], newHand: true, phase: null };
  },

  turnOf(ctx): TurnInfo | null {
    const seat = waitingOn(ctx);
    if (seat === null) return null;
    const { phase, turnId } = ctx.state.round;
    const budget = phase === 'betting' ? T_BET : phase === 'insurance' ? T_INSURANCE : T_PLAY;
    return { seat, budget, turnId };
  },

  applyAction(ctx, seat, action): Outcome {
    const { match, round } = ctx.state;
    const move = action as { k?: unknown; amount?: unknown; yes?: unknown } | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    const result = move.k === 'bet' ? placeBet(round, match, seat, move.amount)
      : move.k === 'insurance' ? answerInsurance(round, match, seat, move.yes)
      : MOVES.includes(move.k as MoveKind) ? play(round, match, seat, move.k as MoveKind)
      : { ok: false as const, error: 'Action invalide.' };

    return result.ok ? { ok: true, ...follow(ctx, result.events) } : result;
  },

  advance(ctx, token): Step {
    const { match, round } = ctx.state;
    if (token === 'open') return follow(ctx, open(round));
    if (token === 'dealer' && round.phase === 'dealer') {
      return follow(ctx, dealerStep(round, match));
    }
    if (token === 'settle' && round.phase === 'dealer') return close(ctx, settle(round, match));
    return { events: [] };
  },

  pendingPhase: (ctx) => timerFor(ctx.state.round),

  /**
   * On ne mise JAMAIS l'argent de quelqu'un à sa place : un absent, ou le
   * remplaçant qui tient sa chaise, passe la main. Ce qui est déjà posé, en
   * revanche, se joue — le remplaçant au mieux, l'absent en restant.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const { match, round } = ctx.state;
    const owned = kind !== 'bot' || ctx.seats[seat]?.standIn === true;

    if (round.phase === 'betting') {
      if (!pendingSeats(round).includes(seat)) return null;
      return { k: 'bet', amount: owned ? 0 : botBet(match.bank[seat], match.minBet, random) };
    }
    if (round.phase === 'insurance') {
      // Même offerte, l'assurance est un mauvais pari : la stratégie de base la refuse.
      return pendingSeats(round).includes(seat) ? { k: 'insurance', yes: false } : null;
    }
    const o = optionsFor(round, match, seat);
    if (!o) return null;
    if (kind !== 'bot') return { k: 'stand' };
    return { k: basicStrategy(round.seats[seat].hands[round.handIndex].cards, round.dealer[0], o) };
  },

  awaitsConsent: (ctx) => ctx.state.round.phase === 'scored' && !ctx.state.match.finished,

  onConsensus(ctx): Step | null {
    const { match, round } = ctx.state;
    if (match.finished || round.phase !== 'scored') return null;
    return startRound(ctx.state);
  },

  viewFor: (ctx, seat) => blackjackViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    const { match } = ctx.state;
    return {
      scores: [...match.bank],
      round: match.round,
      line: `mise min. ${match.minBet}`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({ match: state.match, round: state.round }) as never,

  deserialise(data): BlackjackState | null {
    const bag = data as { match?: Match; round?: Round } | null;
    if (!bag || typeof bag !== 'object' || !bag.match || !bag.round) return null;
    return { match: bag.match, round: bag.round };
  },
};
