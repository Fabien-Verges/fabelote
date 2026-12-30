// ── Belote, as a game module ─────────────────────────────────────────────────
// A pure adapter. Not one line of src/game/*.ts changed to make this: those
// files were already side-effect free with a single type-only import leaking
// out, so they are used here exactly as engine.ts used them.
//
// What DID have to move is the sequencing. It was never in src/game/ — it lived
// in engine.ts, in the closures that scheduled the next beat: deal, open the
// bidding, hand out the rest, gather the trick, score, deal again. That half of
// engine.ts is this file; the other half, the clock and the seat policy, stayed
// behind and is now generic.
//
// The mapping is one to one with the engine as it was, deliberately, so the
// golden digest could confirm it. Timers are armed in the same order relative to
// each broadcast, the turn is re-armed in exactly the same cases, and an absent
// human is still passed rather than bid for.

import type { Reaction } from '../../config';
import { Seat, Suit } from '../../game/cards';
import {
  BidAction, Deal, GameEvent as BeloteEvent, afterTrick, applyBid, applyPlay, createDeal,
  dealRest, gatherDeck, legalFor, openBidding,
} from '../../game/deal';
import {
  Match, advanceDealer, applyDealScore, createMatch, cutDeck, cutterOf,
} from '../../game/match';
import { chooseBid, chooseCard, deriveKnowledge, readSignals } from '../../game/bot';
import { cuesFor } from '../../game/banter';
import { random } from '../rng';
import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, SettingSpec, Settings, Startable,
  Step, TurnInfo, Validation,
} from '../types';
import { beloteViewFor } from './view';
import { T_BID, T_DEALING, T_DEALING_FIRST, T_DEALING_REST, T_PLAY, T_TRICK_END } from './timing';

/**
 * Exactly the pair the room used to hold in two fields. Chosen so the v1 → v2
 * snapshot migration is a pure rename and can be shown to lose nothing.
 */
export interface BeloteState {
  match: Match;
  deal:  Deal | null;
}

export const TARGET_SCORES = [300, 500, 1000, 1200] as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'target',
    kind: 'choice',
    label: 'Score cible',
    options: TARGET_SCORES.map((v) => ({ value: v, label: `${v} pts` })),
  },
];

/** Belote actions on the wire. Validated here: only this module knows their shape. */
type BeloteAction =
  | { k: 'bid'; action: BidAction; suit?: Suit }
  | { k: 'play'; cardId: string };

// ── Sequencing ───────────────────────────────────────────────────────────────

/**
 * Lays out a deal. The opening one is played from the pack as it was shuffled;
 * every later one gathers the previous deal back up and is cut by the player to
 * the dealer's right — no reshuffle, exactly as at a real table.
 */
function startDeal(state: BeloteState, dealer: Seat): Step {
  const match = state.match;
  const opening = state.deal === null;
  let cut: { by: Seat; at: number } | null = null;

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

// ── The module ───────────────────────────────────────────────────────────────

export const belote: GameModule<BeloteState> = {
  id: 'belote',
  label: 'Belote',
  blurb: 'La belote classique, à quatre, en deux équipes.',
  icon: '🃏',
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

  defaultSettings: () => ({ target: 500 }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;
    const raw = data.target;
    // Absent means "leave it at the default": room:options sends patches.
    if (raw === undefined) return { ok: true, settings: { target: 500 } };
    if (!TARGET_SCORES.includes(raw as (typeof TARGET_SCORES)[number])) {
      return { ok: false, error: 'Score cible invalide.' };
    }
    return { ok: true, settings: { target: raw as number } };
  },

  canStart(seatCount: number): Startable {
    if (seatCount !== 4) return { ok: false, error: 'Il faut quatre joueurs pour commencer.' };
    return { ok: true };
  },

  settingsLine: (settings) => `partie en ${settings.target} pts`,

  createMatch(_seatCount: number, settings: Settings) {
    const firstDealer = random(4) as Seat;
    const state: BeloteState = {
      match: createMatch(Number(settings.target), firstDealer),
      deal: null,
    };
    return { state, ...startDeal(state, firstDealer) };
  },

  turnOf(ctx): TurnInfo | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    if (deal.phase !== 'bidding1' && deal.phase !== 'bidding2' && deal.phase !== 'playing') {
      return null;
    }
    return {
      seat: deal.turn,
      budget: deal.phase === 'playing' ? T_PLAY : T_BID,
      turnId: deal.turnId,
    };
  },

  applyAction(ctx, seat, action): Outcome {
    const deal = ctx.state.deal;
    if (!deal) return { ok: false, error: 'Aucune partie en cours.' };

    const move = action as Partial<BeloteAction> | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    if (move.k === 'bid') {
      if (move.action !== 'take' && move.action !== 'pass') {
        return { ok: false, error: 'Annonce invalide.' };
      }
      const result = applyBid(deal, seat as Seat, move.action, move.suit as Suit | undefined);
      if (!result.ok) return result;

      if (result.redeal) {
        // Eight passes: throw the hand in and deal again from the next player.
        const dealer = advanceDealer(ctx.state.match);
        return {
          ok: true,
          events: result.events,
          phase: { delay: T_TRICK_END, token: `redeal:${dealer}` },
        };
      }
      if (deal.phase === 'dealingRest') {
        return {
          ok: true,
          events: result.events,
          phase: { delay: T_DEALING_REST, token: 'dealRest' },
        };
      }
      return { ok: true, events: result.events };
    }

    if (move.k === 'play') {
      if (typeof move.cardId !== 'string') return { ok: false, error: 'Carte invalide.' };
      const result = applyPlay(deal, seat as Seat, move.cardId as Parameters<typeof applyPlay>[2]);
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
      return startDeal(state, Number(token.slice(7)) as Seat);
    }

    if (token === 'dealRest') {
      return { events: dealRest(state.deal!) };
    }

    if (token === 'afterTrick') {
      const deal = state.deal!;
      const events: BeloteEvent[] = afterTrick(deal, state.match.litigePot);

      if (deal.phase === 'scored') {
        applyDealScore(state.match, deal.score!, { takerSeat: deal.taker!, trump: deal.trump! });
        if (state.match.finished) {
          events.push({
            t: 'matchEnd',
            winnerTeam: state.match.winnerTeam!,
            totals: state.match.scores,
          });
          return { events, finished: true };
        }
        // `phase: null` and not merely no timer at all: the recap explicitly
        // disarms the clock, so nothing left running can dismiss it. It stays up
        // until the table says to leave it — a countdown meant the score could be
        // whipped away from somebody still reading it. `onConsensus` deals the
        // next hand, and nothing else does.
        return { events, phase: null };
      }

      return { events };
    }

    return { events: [] };
  },

  /**
   * The bot is handed its own hand and the legal moves the server already
   * computed, plus knowledge derived only from what the whole table has seen. It
   * has no way of reaching another player's cards.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    const isBot = kind === 'bot';

    if (deal.phase === 'bidding1' || deal.phase === 'bidding2') {
      if (!isBot) return { k: 'bid', action: 'pass' };
      const choice = chooseBid(
        deal.hands[seat],
        deal.turned,
        deal.bidRound,
        seat === deal.dealer,        // last to speak in this round
      );
      return { k: 'bid', action: choice.action, suit: choice.suit };
    }

    if (deal.phase === 'playing') {
      const legal = legalFor(deal, seat as Seat);
      if (legal.length === 0) return null;

      const card = isBot
        ? chooseCard({
            hand: deal.hands[seat],
            legal,
            trick: deal.trick,
            trump: deal.trump!,
            seat: seat as Seat,
            taker: deal.taker,
            trickNumber: deal.tricks.length,
            beloteSeat: deal.beloteSeat,
            knowledge: deriveKnowledge({
              tricks: deal.tricks, trick: deal.trick, trump: deal.trump!,
              hand: deal.hands[seat], seat: seat as Seat, taker: deal.taker, turned: deal.turned,
            }),
            signals: readSignals(deal.tricks, deal.trick, seat as Seat, deal.trump!),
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

  viewFor: (ctx, seat) => beloteViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    return {
      scores: [...ctx.state.match.scores],
      round: ctx.state.match.dealNumber,
      line: `partie en ${ctx.state.match.target} pts`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({ match: state.match, deal: state.deal }) as never,

  deserialise(data): BeloteState | null {
    const bag = data as { match?: Match; deal?: Deal | null } | null;
    if (!bag || typeof bag !== 'object' || !bag.match) return null;
    return { match: bag.match, deal: bag.deal ?? null };
  },

  banter(ctx, events): { seat: number; kind: Reaction; chance: number }[] {
    const deal = ctx.state.deal;
    if (!deal) return [];
    return cuesFor(events as BeloteEvent[], deal.trump, (seat) => {
      const occupant = ctx.seats[seat];
      // A stand-in is silent on purpose: it wears an absent player's name and
      // avatar, and putting words in their mouth is not the bot's to do.
      return occupant?.isBot === true && !occupant.standIn;
    });
  },
};

export type { GameEvent };
