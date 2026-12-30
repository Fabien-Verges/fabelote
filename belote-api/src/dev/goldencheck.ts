// ── Golden replay ────────────────────────────────────────────────────────────
// Three SHA-256 digests over everything the server would have sent during N
// complete matches, played by bots on a virtual clock with a seeded source of
// chance.
//
//   events  the feed that drives animation and sound
//   game    the per-player GameView projections
//   room    the per-player RoomView projections
//
// `events` and `game` describe the belote game itself and must NEVER move: the
// engine is being split into a generic driver plus one module per game, and the
// whole point is that belote comes out the far side identical.
//
// `room` is expected to move EXACTLY ONCE, when the waiting room stops carrying
// a belote score target and starts carrying a game id and a settings bag. So a
// room mismatch prints a field-level diff of the first RoomView that differs,
// to be read and agreed with rather than waved through.
//
//     npm run goldencheck            compare against src/dev/golden.json
//     GOLDEN_UPDATE=1 npm run goldencheck    rewrite it
//
// Together the three cover the order of phases, the duration of every timer, the
// payload of every event, the per-player projection, and each field of RoomView
// and GameView.
//
// It deliberately touches NO production code. Determinism comes from patching
// the crypto module and the global clock before the app is loaded, so the digest
// recorded today describes today's server exactly as it ships.
//
// What it cannot see: wall-clock behaviour. A timer that fires at the wrong real
// time still hashes the same. Play a real four-handed game before deploying.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

// ── Determinism, installed before a single app module is loaded ──────────────

const nodeCrypto = require('crypto') as typeof import('crypto');

/** mulberry32 — small, fast, and identical on every machine and node version. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let rnd = seeded(1);

// Covers every source of chance in one place: the engine's dealer, cut point,
// bot budget and random-move fallback; the room code alphabet; the deal's
// Fisher-Yates shuffle in game/cards.ts; and the bot's tie-break.
(nodeCrypto as { randomInt: unknown }).randomInt = (a: number, b?: number): number => {
  const lo = b === undefined ? 0 : a;
  const hi = b === undefined ? a : b;
  return lo + Math.floor(rnd() * (hi - lo));
};

let uuids = 0;
(nodeCrypto as { randomUUID: unknown }).randomUUID = () =>
  `00000000-0000-4000-8000-${String(++uuids).padStart(12, '0')}`;

// ── Virtual clock ────────────────────────────────────────────────────────────
// The engine owns every timer in the app and never captures setTimeout at module
// load, so replacing the globals here is enough. A match that would take forty
// real seconds settles in a millisecond, in exactly the order it would have.

let now = 1_700_000_000_000;

interface Pending { at: number; order: number; fn: () => void }
const timers = new Map<number, Pending>();
let nextTimer = 1;
let ordering = 0;

Date.now = () => now;
(globalThis as { setTimeout: unknown }).setTimeout = (fn: () => void, delay = 0): number => {
  const id = nextTimer++;
  timers.set(id, { at: now + delay, order: ordering++, fn });
  return id;
};
(globalThis as { clearTimeout: unknown }).clearTimeout = (id: number): void => {
  timers.delete(id);
};

/**
 * Fires due timers in (deadline, arming order) until the table falls silent.
 * `between` runs after each one, which is where the harness may touch the room
 * — never from inside the broadcast hook, which fires mid-transition.
 */
function drain(between?: () => void, limit = 500_000): void {
  for (let i = 0; i < limit; i++) {
    let pick: Pending | null = null;
    let pickId = -1;
    for (const [id, t] of timers) {
      if (!pick || t.at < pick.at || (t.at === pick.at && t.order < pick.order)) {
        pick = t;
        pickId = id;
      }
    }
    if (!pick) return;
    timers.delete(pickId);
    now = Math.max(now, pick.at);
    pick.fn();
    between?.();
  }
  throw new Error('la table ne s’arrête jamais : minuterie emballée');
}

// ── The app, loaded only now ─────────────────────────────────────────────────

const DATA = join(__dirname, '..', '..', 'data-golden');
if (!existsSync(DATA)) mkdirSync(DATA, { recursive: true });
process.env.DATA_PATH = DATA;

/* eslint-disable @typescript-eslint/no-var-requires */
const { createRoom, destroyRoom, reclaimSeat } = require('../rooms') as typeof import('../rooms');
const { consensus, setBroadcast, startMatch } = require('../engine') as typeof import('../engine');
const { gameViewFor, roomViewFor } = require('../view') as typeof import('../view');
const { attachSocket, identify } = require('../players') as typeof import('../players');
type Room = import('../rooms').Room;

// ── Stable serialisation ─────────────────────────────────────────────────────
// Keys are sorted, so the digest survives a view being rebuilt field by field.
// It is the VALUES that must not move, not the order they were written in.

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`).join(',')}}`;
}

// ── One match ────────────────────────────────────────────────────────────────

const BOTS = [
  { name: 'Ordi Gaston', avatar: 'av-35' },
  { name: 'Ordi Lucette', avatar: 'av-34' },
  { name: 'Ordi Marcel', avatar: 'av-33' },
  { name: 'Ordi Odette', avatar: 'av-32' },
];

const TARGETS = [300, 500, 1000, 1200] as const;

/** Just enough of the belote view for the coverage counters to read. */
interface Beloteish {
  kind: string;
  turnDeadline: number | null;
  players?: ({ standIn?: boolean } | null)[];
}
function stripKind(view: Beloteish | null): unknown {
  if (!view) return null;
  const { kind, ...rest } = view as unknown as Record<string, unknown>;
  void kind;
  return rest;
}

interface Digests { events: import('crypto').Hash; game: import('crypto').Hash; room: import('crypto').Hash }
interface Tally { matches: number; broadcasts: number; deals: number; firstRoom: string | null;
  armed: number; standIn: number }

function playMatch(index: number, tally: Tally, hash: Digests): void {
  // A fresh identity per match: createRoom rate-limits three rooms a minute per
  // player, and a shared host would start refusing after the third.
  const host = identify(undefined, undefined, `Hote${index}`, 'cl-01');
  const made = createRoom(host, `Table ${index}`, false);
  if (!made.ok) throw new Error(`salon refusé : ${made.error}`);
  const room: Room = made.room;

  // The target is a setting of the game now, not an argument to the room. Cycled
  // so the run covers short matches and long ones — a table that only ever plays
  // to 500 never exercises a match that runs to a dozen deals.
  room.settings = { target: TARGETS[index % TARGETS.length] };

  // Every other table seats a CONNECTED human at seat 0 who never plays. Four
  // bots would arm no turn deadline at all — an automatic seat gets none — and
  // the clock is exactly what this refactor moves out of the deal and into the
  // room. This way the digest covers the deadline, its total, the timeout, the
  // hand-over to a stand-in, and the standIn flag on every view.
  const withHuman = index % 2 === 1;

  for (let seat = 0; seat < 4; seat++) {
    room.seats[seat] = {
      playerId: `bot:${index}:${seat}`,
      name: BOTS[seat].name,
      avatar: BOTS[seat].avatar,
      isBot: true,
    };
  }

  if (withHuman) {
    attachSocket(host, `socket:${index}`);
    room.seats[0] = {
      playerId: host.playerId,
      name: host.name,
      avatar: host.avatar,
      isBot: false,
    };
  }

  const ids = room.seats.map((s) => s!.playerId);

  setBroadcast((r, events) => {
    tally.broadcasts++;
    hash.events.update(stable(events) + '\n');
    const games = ids.map((id) => gameViewFor(r, id) as Beloteish | null);

    // `kind` is stripped before hashing. It is a pure addition with a constant
    // value — the discriminant that tells a client which board to open — and
    // leaving it in would break a digest whose whole promise is that it never
    // moves. It is asserted instead, which is the stronger check anyway.
    for (const view of games) {
      if (view && view.kind !== 'belote') {
        throw new Error(`vue de jeu inattendue : kind = ${String(view.kind)}`);
      }
    }
    hash.game.update(stable(games.map(stripKind)) + '\n');

    // Coverage counters, printed for a human: a run where these are zero is a
    // run that never armed a clock, and the digest would be reassuring for the
    // wrong reason.
    if (games.some((g) => g?.turnDeadline != null)) tally.armed++;
    if (games.some((g) => g?.players?.some((p) => p?.standIn))) tally.standIn++;
    const rooms = stable(ids.map((id) => roomViewFor(r, id)));
    hash.room.update(rooms + '\n');
    if (tally.firstRoom === null) tally.firstRoom = stable(roomViewFor(r, ids[0]));
  });

  startMatch(room);
  // Give the chair straight back each time it is taken over, so the next turn
  // arms a real deadline again. Without this the human is replaced once and the
  // clock is never armed a second time in the whole match.
  const between = withHuman
    ? () => {
        const seat0 = room.seats[0];
        if (seat0?.isBot && seat0.standIn) {
          reclaimSeat(room, host.playerId, host.name, host.avatar);
        }
      }
    : undefined;

  // Le récapitulatif n'a plus de minuterie derrière lui : il ne s'efface que
  // lorsque la table dit d'enchaîner. Personne n'est là pour le dire ici, alors
  // le banc d'essai presse « Donne suivante » à la place des bots — sans quoi le
  // rejeu s'arrêterait net sur la première donne comptée.
  for (let guard = 0; guard < 1000; guard++) {
    drain(between);
    if (room.phase === 'finished') break;
    const before = tally.broadcasts;
    consensus(room);
    if (tally.broadcasts === before) break;   // rien à congédier : la table dort
    between?.();                              // la chaise se rend aussitôt, comme ci-dessus
  }

  if (room.phase !== 'finished') {
    throw new Error(`match ${index} : la partie ne s'est pas terminée (phase ${room.phase})`);
  }
  tally.deals += matchDeals(room);
  tally.matches++;

  destroyRoom(room);
  // Push the clock past the per-player room-creation window.
  now += 120_000;
}

/**
 * How many deals a finished match got through. Read reflectively so this script
 * survives the room losing its belote-shaped `match` field: the count is a
 * progress line for a human, never part of a digest.
 */
function matchDeals(room: Room): number {
  const bag = room as unknown as Record<string, unknown>;
  const match = (bag.match ?? (bag.game as Record<string, unknown> | undefined)?.match) as
    | { dealNumber?: number }
    | undefined;
  return match?.dealNumber ?? 0;
}

// ── Reporting a room-shape change ────────────────────────────────────────────

/** Field-level diff of two stable-stringified RoomViews, for a human to agree with. */
function describeRoomChange(before: string, after: string): void {
  let a: Record<string, unknown>;
  let b: Record<string, unknown>;
  try {
    a = JSON.parse(before) as Record<string, unknown>;
    b = JSON.parse(after) as Record<string, unknown>;
  } catch {
    console.log('      (RoomView illisible des deux côtés, rien à comparer)');
    return;
  }

  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const k of keys) {
    const was = k in a ? JSON.stringify(a[k]) : undefined;
    const is = k in b ? JSON.stringify(b[k]) : undefined;
    if (was === is) continue;
    const clip = (v: string | undefined) => (v === undefined ? '—' : v.length > 60 ? v.slice(0, 57) + '…' : v);
    const mark = was === undefined ? '+' : is === undefined ? '-' : '~';
    console.log(`      ${mark} ${k}  ${clip(was)}  ->  ${clip(is)}`);
  }
}

// ── Run ──────────────────────────────────────────────────────────────────────

const MATCHES = Number(process.env.GOLDEN_MATCHES ?? 200);
const GOLDEN = join(__dirname, 'golden.json');

console.log('\n── Rejeu de référence ──────────────────────────────────────────\n');

const hash: Digests = {
  events: nodeCrypto.createHash('sha256'),
  game: nodeCrypto.createHash('sha256'),
  room: nodeCrypto.createHash('sha256'),
};
const tally: Tally = { matches: 0, broadcasts: 0, deals: 0, firstRoom: null, armed: 0, standIn: 0 };
const started = process.hrtime.bigint();

for (let i = 0; i < MATCHES; i++) {
  rnd = seeded(0xbe10 + i);
  playMatch(i, tally, hash);
}

const digest = {
  events: hash.events.digest('hex'),
  game: hash.game.digest('hex'),
  room: hash.room.digest('hex'),
};
const ms = Number(process.hrtime.bigint() - started) / 1e6;

console.log(`  parties jouées      ${tally.matches}`);
console.log(`  donnes              ${tally.deals}`);
console.log(`  états diffusés      ${tally.broadcasts}`);
console.log(`  dont horloge armée  ${tally.armed}`);
console.log(`  dont remplaçant     ${tally.standIn}`);
console.log(`  événements          ${digest.events}`);
console.log(`  vue de jeu          ${digest.game}`);
console.log(`  vue de salon        ${digest.room}`);
console.log(`  durée               ${ms.toFixed(0)} ms\n`);

interface Golden {
  matches: number;
  broadcasts: number;
  events: string;
  game: string;
  room: string;
  /** One RoomView verbatim, so a room-shape change can be read field by field. */
  roomSample: string;
}

if (process.env.GOLDEN_UPDATE) {
  const record: Golden = {
    matches: MATCHES,
    broadcasts: tally.broadcasts,
    ...digest,
    roomSample: tally.firstRoom ?? '',
  };
  writeFileSync(GOLDEN, JSON.stringify(record, null, 2) + '\n');
  console.log(`  ✓ référence écrite dans ${GOLDEN}\n`);
  process.exit(0);
}

if (!existsSync(GOLDEN)) {
  console.log('  ✗ aucune référence enregistrée. GOLDEN_UPDATE=1 npm run goldencheck\n');
  process.exit(1);
}

const known = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Golden;

if (known.matches !== MATCHES) {
  console.log(`  ✗ référence prise sur ${known.matches} parties, comparaison sur ${MATCHES}\n`);
  process.exit(1);
}

let bad = false;

for (const part of ['events', 'game'] as const) {
  if (known[part] === digest[part]) continue;
  bad = true;
  const what = part === 'events' ? 'LE FIL D\'ÉVÉNEMENTS' : 'LA VUE DE JEU';
  console.log(`  ✗ ${what} A CHANGÉ — la belote ne se comporte plus pareil`);
  console.log(`      attendu ${known[part]}`);
  console.log(`      obtenu  ${digest[part]}`);
  console.log(`      diffusions : ${known.broadcasts} attendues, ${tally.broadcasts} obtenues\n`);
}

if (known.room !== digest.room) {
  bad = true;
  console.log('  ✗ LA VUE DE SALON A CHANGÉ');
  console.log(`      attendu ${known.room}`);
  console.log(`      obtenu  ${digest.room}`);
  console.log('      Attendu UNE fois, quand le salon troque le score cible belote');
  console.log('      contre un identifiant de jeu et un sac de réglages. Relis le');
  console.log('      diff ci-dessous ; s\'il est bien celui que tu voulais, réenregistre');
  console.log('      avec GOLDEN_UPDATE=1.\n');
  describeRoomChange(known.roomSample, tally.firstRoom ?? '');
  console.log('');
}

if (bad) process.exit(1);

console.log('  ✓ comportement identique à la référence\n');
