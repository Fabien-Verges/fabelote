// ── Game driver ──────────────────────────────────────────────────────────────
// Owns the clock and the seat policy, and nothing else. The rules, the phases
// and the events belong to a game module; this file could not name a trick if
// you asked it to.
//
// It used to be about 40% belote: the closures that scheduled the next beat —
// deal, open the bidding, hand out the rest, gather the trick, score, deal
// again — lived here rather than in the pure rules files. That half now lives in
// games/belote/module.ts, and what is left is the same for every game.
//
// Every transition clears the room's timers before arming the next one. An
// orphan timer is the classic way a card game starts playing itself in a room
// that no longer exists.

import {
  BANTER_MAX, T_BANTER_COOLDOWN, T_BOT_MAX, T_BOT_MIN, T_BOT_STANDIN, T_DISCONNECTED, paced,
} from './config';
import {
  Room, botTakeOver, clearRoomTimers, overRate, pendingSeats, readySeats, seatOf,
} from './rooms';
import { isConnected } from './players';
import { Seat } from './game/cards';
import { moduleById } from './games';
import {
  GameCtx, GameEvent, PhaseTimer, SeatEvents, SeatFacts, Step, emptyClock,
} from './games/types';
import { random } from './games/rng';

/**
 * Injected by the socket layer so the engine can push state without importing
 * it. `reveals` carries what only certain seats may see — a card looked at in
 * tamalou — and is delivered once, to those seats, never stored.
 */
type Broadcast = (room: Room, events: GameEvent[], reveals?: SeatEvents[]) => void;

let broadcast: Broadcast = () => {};

export function setBroadcast(fn: Broadcast): void {
  broadcast = fn;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function occupantAt(room: Room, seat: number) {
  return room.seats[seat];
}

/**
 * What a module is allowed to know about the table. No playerId, no socket, no
 * timer handle: a module cannot leak a session token it was never handed.
 */
function ctxOf(room: Room): GameCtx<never> {
  return {
    state:    room.game as never,
    settings: room.settings,
    seats:    room.seats.map((occupant): SeatFacts | null =>
      occupant === null
        ? null
        : {
            name:      occupant.name,
            avatar:    occupant.avatar,
            isBot:     occupant.isBot,
            standIn:   occupant.standIn === true,
            connected: occupant.isBot || isConnected(occupant.playerId),
          }),
    clock:    room.clock,
    ready:    readySeats(room),
    peeking:  room.peeking,
    now:      Date.now(),
  };
}

/** The context a module sees, for callers outside this file (view.ts, socket.ts). */
export function gameCtx(room: Room): GameCtx<never> {
  return ctxOf(room);
}

/**
 * A seat nobody is watching gets a much shorter leash: three players should
 * never be held hostage by a fourth who closed their tab.
 */
function turnBudget(room: Room, seat: number, base: number): number {
  const occupant = occupantAt(room, seat);
  if (!occupant) return paced(T_DISCONNECTED);
  if (occupant.isBot) {
    // A stand-in deliberates slowly on purpose: the player it replaced is still
    // watching, and needs a window in which to take their seat back.
    if (occupant.standIn) return paced(T_BOT_STANDIN);
    // Le jeu peut demander un rythme à lui : ce délai existe pour que les
    // humains SUIVENT, et il n'y a pas la même chose à suivre partout.
    const pace = moduleById(room.gameId).botPace;
    return paced(pace ? random(pace.min, pace.max) : random(T_BOT_MIN, T_BOT_MAX));
  }
  // Le budget d'un HUMAIN n'est pas accéléré : c'est le temps qu'on lui laisse
  // pour jouer, pas une animation.
  return isConnected(occupant.playerId) ? base : paced(T_DISCONNECTED);
}

function isAutomatic(room: Room, seat: number): boolean {
  const occupant = occupantAt(room, seat);
  return !occupant || occupant.isBot || !isConnected(occupant.playerId);
}

/**
 * The faces the bots throw of their own accord. The module says who, at this
 * table, would have something to say; the dice, the clock and the ceiling live
 * here, because they are the parts that need a room.
 */
function banterFor(room: Room, events: GameEvent[]): GameEvent[] {
  if (room.paused || !room.game) return [];
  const mod = moduleById(room.gameId);
  if (!mod.banter) return [];

  const cues = mod.banter(ctxOf(room), events);

  const out: GameEvent[] = [];
  for (const cue of cues) {
    if (out.length >= BANTER_MAX) break;
    // Rolled before the cooldown is touched, so a bot that stayed quiet by luck
    // has not spent its silence.
    if (random(10_000) >= Math.round(cue.chance * 10_000)) continue;
    if (overRate(room, `banter:${cue.seat}`, 1, T_BANTER_COOLDOWN)) continue;
    out.push({ t: 'react', seat: cue.seat, kind: cue.kind });
  }
  return out;
}

// ── The one path a change takes ──────────────────────────────────────────────

/**
 * The single place a Step is consumed. Every entry point funnels here, so the
 * ordering is written down once instead of being reassembled by hand in each
 * branch — which is what it used to be.
 *
 * The order matters and is not arbitrary:
 *
 *   1. `finished` first, so the broadcast carries the final state.
 *   2. An ANNOUNCED phase timer, so its countdown is part of what ships.
 *   3. The turn, always before the broadcast: the deadline is state the clients
 *      are about to receive, and setting it afterwards means they render the
 *      previous turn's clock — or none at all on the first turn of a deal.
 *   4. The broadcast.
 *   5. A quiet phase timer, after it — a beat too short to draw, whose deadline
 *      would only be a promise to keep in step.
 */
function applyStep(room: Room, step: Step): void {
  if (step.finished) room.phase = 'finished';
  if (step.newHand) {
    room.ready.clear();
    room.clock.turnDeadline = null;
    room.clock.turnTotal    = null;
  }

  const announced = step.phase && step.phase.announce === true;
  if (announced) schedulePhase(room, step.phase!);
  else if (step.phase === null) schedulePhase(room, null);

  // Only when somebody actually has the hand. When nobody does — the cards are
  // still falling, the trick is being gathered, the recap is up — the clock is
  // left exactly as it stands rather than cleared. That is not tidiness lost: a
  // deadline is only meaningful next to a turn, and blanking it here would make
  // the state say « nobody is on the clock » one broadcast earlier than the old
  // engine did. The digest noticed, which is what it is for.
  if (moduleById(room.gameId).turnOf(ctxOf(room))) armTurn(room);
  room.seq++;
  broadcast(room, [...step.events, ...banterFor(room, step.events)], step.reveals);

  if (step.phase && !announced) schedulePhase(room, step.phase);
}

/**
 * Phases that advance on their own also carry a deadline, so a button like
 * « Donne suivante » can show the count and make it obvious that waiting will
 * press it for you.
 */
function schedulePhase(room: Room, timer: PhaseTimer | null): void {
  if (room.phaseTimer) clearTimeout(room.phaseTimer);
  room.phaseTimer = null;
  room.clock.phaseDeadline = null;
  room.clock.phaseTotal    = null;
  if (!timer) return;

  const delay = paced(timer.delay);
  room.clock.phaseDeadline = Date.now() + delay;
  room.clock.phaseTotal    = delay;

  room.phaseTimer = setTimeout(() => {
    room.phaseTimer = null;
    room.clock.phaseDeadline = null;
    room.clock.phaseTotal    = null;
    if (!room.game) return;
    applyStep(room, moduleById(room.gameId).advance(ctxOf(room), timer.token));
  }, delay);
}

/**
 * Arms the timer for whoever has the hand, and drives automatic seats.
 * `turnId` is captured so a timer that fires late — after the player acted —
 * finds a stale id and does nothing.
 *
 * Called from applyStep only when there IS a hand to arm, and unconditionally
 * from resumeTurn, where blanking a stale clock is the whole point.
 *
 * A timer left armed across a phase with no turn cannot do damage: it re-reads
 * turnOf() when it fires, which is null for as long as nobody is on the clock,
 * and the next real turn is always preceded by an arming that clears it.
 */
function armTurn(room: Room): void {
  if (room.turnTimer) clearTimeout(room.turnTimer);
  room.turnTimer = null;

  if (!room.game) return;
  const mod = moduleById(room.gameId);
  const info = mod.turnOf(ctxOf(room));

  if (!info || room.paused) {
    room.clock.turnDeadline = null;
    room.clock.turnTotal    = null;
    return;
  }

  const seat   = info.seat;
  const budget = turnBudget(room, seat, info.budget);
  const auto   = isAutomatic(room, seat);

  room.clock.turnDeadline = auto ? null : Date.now() + budget;
  room.clock.turnTotal    = auto ? null : budget;

  const state    = room.game;
  const expected = info.turnId;

  room.turnTimer = setTimeout(() => {
    room.turnTimer = null;
    if (!room.game || room.game !== state) return;
    const still = mod.turnOf(ctxOf(room));
    if (!still || still.turnId !== expected) return;   // they acted in time

    // A live player who let the whole budget run out hands their seat to a
    // stand-in. They keep their playerId, so acting takes it straight back —
    // no button, no ceremony.
    const occupant = occupantAt(room, seat);
    if (occupant && !occupant.isBot && isConnected(occupant.playerId)) {
      botTakeOver(room, occupant.playerId);
    }
    autoAct(room, seat);
  }, budget);
}

/**
 * Plays for a seat that cannot play for itself — a bot, or a player who has gone
 * quiet. What that means is the module's business; an absent human being passed
 * rather than bid for is a rule of belote, not of the engine.
 */
function autoAct(room: Room, seat: number): void {
  if (!room.game) return;
  const mod = moduleById(room.gameId);
  const occupant = occupantAt(room, seat);
  const action = mod.autoAction(ctxOf(room), seat, occupant?.isBot ? 'bot' : 'absent');
  if (action === null || action === undefined) return;
  applyAction(room, seat, action);
}

// ── Entry points ─────────────────────────────────────────────────────────────

export function startMatch(room: Room): void {
  const mod = moduleById(room.gameId);
  // Nobody is standing at the waiting screen once cards are being dealt.
  room.atLobby.clear();
  room.ready.clear();
  clearRoomTimers(room);
  room.clock = emptyClock();

  const { state, ...step } = mod.createMatch(room.seats.length, room.settings);
  room.game  = state;
  room.phase = 'playing';
  applyStep(room, step);
}

export type ActionResult = { ok: true } | { ok: false; error: string };

export function applyAction(room: Room, seat: number, action: unknown): ActionResult {
  if (!room.game) return { ok: false, error: 'Aucune partie en cours.' };
  const result = moduleById(room.gameId).applyAction(ctxOf(room), seat, action);
  if (!result.ok) return result;
  applyStep(room, result);
  return { ok: true };
}

/** The table has all pressed the button. Whatever that means is the module's call. */
export function consensus(room: Room): void {
  if (!room.game) return;
  const step = moduleById(room.gameId).onConsensus(ctxOf(room));
  if (step) applyStep(room, step);
}

/**
 * Le récapitulatif ne s'efface plus tout seul : aucune minuterie ne le relaie,
 * il faut que la table clique. Reste le cas où le dernier joueur qu'on attendait
 * s'en va — onglet fermé, siège rendu à un remplaçant, départ pour le salon : le
 * bouton n'a plus personne pour le presser, et la donne suivante n'arriverait
 * jamais. On regarde donc après chaque départ.
 *
 * Seulement si QUELQU'UN avait déjà validé, en revanche. Une table dont plus
 * personne n'est là ne doit pas enchaîner ses donnes dans le vide : elle attend
 * sur son récap, et celui qui revient le lit.
 */
export function consensusIfDeserted(room: Room): void {
  if (!room.game || room.paused) return;
  if (!moduleById(room.gameId).awaitsConsent(ctxOf(room))) return;
  if (readySeats(room).length === 0) return;
  if (pendingSeats(room).length > 0) return;
  consensus(room);
}

/** Re-arms the clock after a pause, a reconnection or a seat change. */
export function resumeTurn(room: Room): void {
  armTurn(room);
  // A pause kills the phase timer too, and nothing else would ever bring it back.
  if (!room.game || room.paused || room.phaseTimer) return;
  const timer = moduleById(room.gameId).pendingPhase?.(ctxOf(room));
  if (timer) schedulePhase(room, timer);
}

/**
 * A player acting on a seat a stand-in was holding takes it straight back.
 * Called before the action itself, so the move is credited to a human seat.
 */
export function reclaimIfStandIn(room: Room, seat: number, playerId: string, name: string): boolean {
  const occupant = room.seats[seat];
  if (!occupant || !occupant.isBot || !occupant.standIn) return false;
  if (occupant.playerId !== playerId) return false;
  room.seats[seat] = { playerId, name, avatar: occupant.avatar, isBot: false };
  return true;
}

export function pauseGame(room: Room): void {
  clearRoomTimers(room);
  room.clock = emptyClock();
}

export function seatIsToPlay(room: Room, playerId: string): boolean {
  if (!room.game) return false;
  const seat = seatOf(room, playerId);
  if (seat === null) return false;
  return moduleById(room.gameId).turnOf(ctxOf(room))?.seat === seat;
}

export { Seat };
