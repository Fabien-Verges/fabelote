// ── Le tamalou, comme module de jeu ──────────────────────────────────────────
// Le premier jeu du salon à information réellement cachée : chacun a quatre
// cartes face cachée DEVANT LUI, il en a vu deux, et il doit se rappeler du
// reste.
//
// C'est ce qui a fait naître les `reveals` du contrat : un événement adressé à
// un seul siège, envoyé une fois, jamais stocké. Sans eux il aurait fallu poser
// les cartes vues dans la vue — où elles seraient restées, et où se souvenir
// aurait cessé d'être le jeu.

import { Card52 } from '../shared/deck52';
import {
  Deal, GRID_SIZE, Reveal, applyDiscard, applyDraw, applyPeek, applyPowerSwap, applySkipPower, applySnap,
  applySwap, applyTamalou, createDeal, openPlay, topDiscard,
} from './deal';
import { Match, applyRound, createMatch } from './match';
import { tamalouBot } from './bot';
import { random } from '../rng';
import {
  GameCtx, GameEvent, GameModule, MatchSummary, Outcome, SeatEvents, SettingSpec, Settings,
  Startable, Step, TurnInfo, Validation,
} from '../types';
import { tamalouViewFor } from './view';
import { T_DEALING, T_PEEK, T_PLAY } from './timing';

export interface TamalouState {
  match: Match;
  deal:  Deal | null;
}

const TARGETS = [50, 100, 150] as const;

const SETTINGS: SettingSpec[] = [
  {
    id: 'target',
    kind: 'choice',
    label: 'Éliminé à',
    hint: 'On cherche le total le plus BAS : franchir ce plafond met fin à la partie.',
    options: TARGETS.map((v) => ({ value: v, label: `${v} pts` })),
  },
];

type TamalouAction =
  | { k: 'draw'; from: 'stock' | 'discard' }
  | { k: 'place'; index: number }
  | { k: 'discard' }
  | { k: 'peek'; target: number; index: number }
  | { k: 'powerSwap'; target: number; targetIndex: number; ownIndex: number }
  | { k: 'skipPower' }
  | { k: 'snap'; index: number }
  | { k: 'tamalou' };

/** Traduit les révélés de la donne en événements adressés à un siège. */
function toReveals(list: Reveal[] | undefined): SeatEvents[] | undefined {
  if (!list || list.length === 0) return undefined;
  const bySeat = new Map<number, GameEvent[]>();
  for (const r of list) {
    const events = bySeat.get(r.to) ?? [];
    events.push({ t: 'reveal', seat: r.seat, index: r.index, card: r.card });
    bySeat.set(r.to, events);
  }
  return [...bySeat.entries()].map(([seat, events]) => ({ seat, events }));
}

function startRound(state: TamalouState, seatCount: number): Step {
  const { deal, events, reveals } = createDeal(seatCount, state.match.first);
  state.deal = deal;
  return {
    events,
    reveals: toReveals(reveals),
    newHand: true,
    // Le temps de regarder ses deux cartes, et de les retenir.
    phase: { delay: T_DEALING + T_PEEK, token: 'play', announce: true },
  };
}

export const tamalou: GameModule<TamalouState> = {
  id: 'tamalou',
  label: 'Tamalou',
  blurb: 'Quatre cartes face cachée, et une mémoire. Le plus petit total gagne.',
  icon: '🧠',
  stateVersion: 1,

  /**
   * Les ordinateurs jouent ici plus lentement qu'ailleurs, et c'est délibéré.
   *
   * Un tour de tamalou n'est pas un geste mais trois : une carte tirée qu'il
   * faut voir, un emplacement choisi parmi quatre dos identiques, et la carte
   * remplacée qui part à la défausse. À six cents millisecondes entre deux
   * gestes, l'échange du bot précédent n'était pas fini que le suivant
   * commençait — et une table de trois ordinateurs devenait illisible pour le
   * seul humain qui la regardait.
   */
  botPace: { min: 1500, max: 2300 },

  seats: {
    allowed: [2, 3, 4, 5, 6],
    preferred: 4,
    teams: () => ({ kind: 'none' }),
  },

  settings: SETTINGS,

  defaultSettings: () => ({ target: 100 }),

  validateSettings(input: unknown): Validation {
    const data = (input ?? {}) as Record<string, unknown>;
    const target = data.target ?? 100;
    if (!TARGETS.includes(target as (typeof TARGETS)[number])) {
      return { ok: false, error: 'Plafond invalide.' };
    }
    return { ok: true, settings: { target: target as number } };
  },

  canStart(seatCount: number): Startable {
    if (seatCount < 2) return { ok: false, error: 'Il faut au moins deux joueurs.' };
    if (seatCount > 6) return { ok: false, error: 'Six joueurs au maximum.' };
    return { ok: true };
  },

  settingsLine: (settings, seatCount) => `à ${seatCount} · éliminé à ${settings.target} pts`,

  createMatch(seatCount: number, settings: Settings) {
    const state: TamalouState = {
      match: createMatch(Number(settings.target), seatCount, random(seatCount)),
      deal: null,
    };
    return { state, ...startRound(state, seatCount) };
  },

  turnOf(ctx): TurnInfo | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    if (deal.phase !== 'playing' && deal.phase !== 'power') return null;
    return { seat: deal.turn, budget: T_PLAY, turnId: deal.turnId };
  },

  applyAction(ctx, seat, action): Outcome {
    const deal = ctx.state.deal;
    if (!deal) return { ok: false, error: 'Aucune partie en cours.' };

    const move = action as Partial<TamalouAction> | null;
    if (!move || typeof move !== 'object') return { ok: false, error: 'Action invalide.' };

    const count = ctx.seats.length;
    const done = (r: { ok: true; events: GameEvent[]; reveals?: Reveal[] } | { ok: false; error: string }): Outcome => {
      if (!r.ok) return r;
      const step: Outcome = { ok: true, events: r.events, reveals: toReveals(r.reveals) };
      return scored(ctx) ? withScore(ctx, step) : step;
    };

    switch (move.k) {
      case 'draw': {
        if (move.from !== 'stock' && move.from !== 'discard') {
          return { ok: false, error: 'Pioche invalide.' };
        }
        return done(applyDraw(deal, seat, move.from));
      }
      case 'place': {
        if (!Number.isInteger(move.index)) return { ok: false, error: 'Emplacement invalide.' };
        return done(applySwap(deal, seat, move.index as number, count));
      }
      case 'discard':
        return done(applyDiscard(deal, seat, count));
      case 'peek': {
        if (!Number.isInteger(move.target) || !Number.isInteger(move.index)) {
          return { ok: false, error: 'Cible invalide.' };
        }
        return done(applyPeek(deal, seat, move.target as number, move.index as number, count));
      }
      case 'powerSwap': {
        if (!Number.isInteger(move.target) || !Number.isInteger(move.targetIndex)
            || !Number.isInteger(move.ownIndex)) {
          return { ok: false, error: 'Cible invalide.' };
        }
        return done(applyPowerSwap(
          deal, seat, move.target as number, move.targetIndex as number,
          move.ownIndex as number, count));
      }
      case 'skipPower':
        return done(applySkipPower(deal, seat, count));
      // Le tir est la seule action qui se joue HORS DE SON TOUR : la garde du
      // tour est donc volontairement absente ici, elle est dans applySnap.
      case 'snap': {
        if (!Number.isInteger(move.index)) return { ok: false, error: 'Emplacement invalide.' };
        return done(applySnap(deal, seat, move.index as number, count));
      }
      case 'tamalou':
        return done(applyTamalou(deal, seat, count));
      default:
        return { ok: false, error: 'Action invalide.' };
    }
  },

  advance(ctx, token): Step {
    const state = ctx.state;
    if (token === 'play') {
      openPlay(state.deal!);
      return { events: [] };
    }
    return { events: [] };
  },

  /**
   * Un humain absent joue le coup le plus neutre : il pioche au talon et jette.
   * Il ne crie jamais « Tamalou » et n'utilise jamais un pouvoir — l'un engage
   * la manche entière, l'autre demande de savoir ce qu'on cherche.
   */
  autoAction(ctx, seat, kind): unknown | null {
    const deal = ctx.state.deal;
    if (!deal) return null;
    const bot = tamalouBot();
    const memory = deal.memory[seat];

    if (deal.phase === 'power') {
      if (kind !== 'bot') return { k: 'skipPower' };
      const aim = bot.aim(memory, deal.power!, ctx.seats.length, seat);
      if (!aim) return { k: 'skipPower' };
      // Le bot ne sait pas combien de cartes son adversaire a devant lui — le
      // tir les fait varier — alors on ramène son choix dans la grille visée.
      const reach = deal.grids[aim.target]?.length ?? 0;
      if (reach === 0) return { k: 'skipPower' };
      aim.index = Math.min(aim.index, reach - 1);
      // Le roi noir regarde d'abord ; l'échange vient au coup suivant.
      if (deal.power === 'blindSwap') {
        return {
          k: 'powerSwap', target: aim.target, targetIndex: aim.index,
          ownIndex: worstKnown(memory),
        };
      }
      if (deal.power === 'peekAndSwap' && deal.powerSeen) {
        return {
          k: 'powerSwap', target: deal.powerSeen.seat,
          targetIndex: deal.powerSeen.index, ownIndex: worstKnown(memory),
        };
      }
      return { k: 'peek', target: aim.target, index: aim.index };
    }

    if (deal.phase !== 'playing') return null;

    if (deal.drawn === null) {
      if (kind !== 'bot') return { k: 'draw', from: 'stock' };

      /**
       * Tirer, quand il RECONNAÎT le dessus de la défausse dans ce qu'il a en
       * mémoire. Un ordinateur ne devrait pas jouer une règle que le joueur
       * d'en face joue seul — mais il la joue à son tour, et non à la
       * milliseconde : sa main est sa mémoire, pas sa vitesse.
       */
      const top = topDiscard(deal);
      if (top) {
        // `card` plutôt que `card !== null` : une mémoire peut avoir des trous
        // — elle se raccourcit et s'allonge au gré des tirs — et un trou n'est
        // pas `null`, il est `undefined`. Le test strict le laissait passer.
        const known = memory.findIndex((card) => Boolean(card) && card!.rank === top.rank);
        if (known >= 0) return { k: 'snap', index: known };
      }

      if (deal.tamalouBy === null && bot.callTamalou(memory)) return { k: 'tamalou' };
      return { k: 'draw', from: bot.draw(memory, topDiscard(deal)) };
    }

    if (kind !== 'bot') {
      return deal.drawnFrom === 'stock' ? { k: 'discard' } : { k: 'place', index: 0 };
    }
    const slot = bot.place(memory, deal.drawn, deal.drawnFrom === 'discard');
    return slot === null ? { k: 'discard' } : { k: 'place', index: slot };
  },

  awaitsConsent: (ctx) => ctx.state.deal?.phase === 'scored' && !ctx.state.match.finished,

  onConsensus(ctx): Step | null {
    const state = ctx.state;
    if (state.match.finished) return null;
    if (!state.deal || state.deal.phase !== 'scored') return null;
    return startRound(state, ctx.seats.length);
  },

  viewFor: (ctx, seat) => tamalouViewFor(ctx, seat),

  summary(ctx): MatchSummary {
    return {
      scores: [...ctx.state.match.scores],
      round: ctx.state.match.round,
      line: `éliminé à ${ctx.state.match.target} pts`,
    };
  },

  isFinished: (ctx) => ctx.state.match.finished,

  serialise: (state) => ({ match: state.match, deal: state.deal }) as never,

  deserialise(data): TamalouState | null {
    const bag = data as { match?: Match; deal?: Deal | null } | null;
    if (!bag || typeof bag !== 'object' || !bag.match) return null;
    return { match: bag.match, deal: bag.deal ?? null };
  },
};

/** La manche vient-elle de basculer en comptage ? */
function scored(ctx: GameCtx<TamalouState>): boolean {
  return ctx.state.deal?.phase === 'scored' && ctx.state.deal.score !== null;
}

/** Verse la manche au match, et arme le récap ou termine la partie. */
function withScore(ctx: GameCtx<TamalouState>, step: Outcome): Outcome {
  if (!step.ok) return step;
  const state = ctx.state;
  const score = state.deal!.score!;

  applyRound(state.match, score.totals, score.awarded, score.tamalouBy, score.tamalouRight);

  if (state.match.finished) {
    return {
      ...step,
      events: [...step.events, {
        t: 'matchEnd', winner: state.match.winner, totals: state.match.scores,
      }],
      finished: true,
    };
  }
  // `phase: null` désarme franchement l'horloge : plus rien ne peut congédier le
  // récap, qui reste tant que la table n'a pas dit de passer à la suite. C'est
  // `onConsensus` qui lance la manche suivante.
  return { ...step, phase: null };
}

/** L'emplacement le plus coûteux qu'on connaisse, pour y loger un échange. */
function worstKnown(memory: (Card52 | null)[]): number {
  const { value } = require('./cards') as typeof import('./cards');
  let worst = 0, best = -1;
  for (let i = 0; i < memory.length; i++) {
    const v = memory[i] ? value(memory[i]!) : 6.5;
    if (v > best) { best = v; worst = i; }
  }
  return worst;
}
