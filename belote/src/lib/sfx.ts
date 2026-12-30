// ── Sound ────────────────────────────────────────────────────────────────────
// Synthesised on the spot with WebAudio: not a single byte is downloaded, which
// matters on a phone opening the table for the first time.
//
// Two rules the browsers impose and this module works around:
//   - an AudioContext created before a user gesture starts suspended, and stays
//     that way; so it is built on the first tap and resumed on every later one;
//   - a tab in the background throttles timers, so nothing here schedules more
//     than a second ahead.

const KEY_MUTED = 'belote_muted';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;

// Sound is on unless the player turned it off. It used to default to off for
// anyone with "reduce motion" set, which conflates two unrelated things: that
// setting is about what moves on screen, not about whether a card may click.
// On iOS it is a common accessibility default, and it silently muted people who
// had never asked for silence.
let muted = localStorage.getItem(KEY_MUTED) === '1';

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  localStorage.setItem(KEY_MUTED, value ? '1' : '0');
  // Turning the sound on is itself a tap, which makes it the best possible
  // moment to build the graph: iOS only grants one inside a gesture.
  if (!value) unlock();
}

/**
 * Builds the graph, or wakes it. Safe to call on every gesture: browsers suspend
 * the context when a tab goes to the background and it has to be resumed by
 * hand afterwards.
 */
export function unlock(): void {
  if (muted) return;
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as {
        webkitAudioContext: typeof AudioContext;
      }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);

      // One second of white noise, reused by every card sound. Generating it per
      // card would allocate a buffer forty times a deal.
      const frames = Math.floor(ctx.sampleRate * 0.5);
      noise = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;                    // no audio here; the game plays on regardless
  }
}

/**
 * Can a sound be played right now?
 *
 * Deliberately does NOT create the context. Safari hands out a context that can
 * actually make noise only when it is built inside a user gesture; one created
 * from, say, a bot playing a card would be born mute and stay that way. So the
 * graph is built by the gesture listeners at the bottom of this file, and this
 * only ever wakes one that already exists.
 *
 * `state` is not always 'running' or 'suspended': iOS adds 'interrupted' after
 * a phone call or when another app takes the audio session, and that needs the
 * same resume.
 */
function ready(): boolean {
  if (muted || !ctx || !master) return false;
  if (ctx.state !== 'running') { void ctx.resume(); return false; }
  return true;
}

// ── Grains ───────────────────────────────────────────────────────────────────

/** A filtered burst of noise: every card sound is one of these. */
interface Hiss {
  gain?:  number;
  decay?: number;
  type?:  BiquadFilterType;
  from?:  number;
  /** Sweeps the filter down to here over the decay. Defaults to no sweep. */
  to?:    number;
  q?:     number;
}

function hiss(at: number, opts: Hiss): void {
  const { gain = 0.2, decay = 0.06, type = 'bandpass', from = 2000, to = from, q = 1 } = opts;
  if (!ctx || !master || !noise) return;

  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.playbackRate.value = 1;

  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, at);
  if (to !== from) filter.frequency.exponentialRampToValueAtTime(Math.max(60, to), at + decay);

  const level = ctx.createGain();
  level.gain.setValueAtTime(gain, at);
  level.gain.exponentialRampToValueAtTime(0.0001, at + decay);

  source.connect(filter).connect(level).connect(master);
  source.start(at);
  source.stop(at + decay + 0.02);
}

/** A single pitched note. Triangle by default: warm, and never harsh on a phone. */
interface Note {
  gain?:  number;
  decay?: number;
  type?:  OscillatorType;
  /** Bends the pitch to here over the decay. Defaults to a steady note. */
  glide?: number;
}

function note(at: number, freq: number, opts: Note = {}): void {
  const { gain = 0.12, decay = 0.22, type = 'triangle', glide = 0 } = opts;
  if (!ctx || !master) return;

  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (glide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, glide), at + decay);

  const level = ctx.createGain();
  // A tiny attack instead of an instant jump: a hard edge clicks.
  level.gain.setValueAtTime(0.0001, at);
  level.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  level.gain.exponentialRampToValueAtTime(0.0001, at + decay);

  osc.connect(level).connect(master);
  osc.start(at);
  osc.stop(at + decay + 0.02);
}

const now = (): number => (ctx ? ctx.currentTime : 0);

// ── The table ────────────────────────────────────────────────────────────────

/** One card leaving the talon. */
export function dealt(delay = 0): void {
  if (!ready()) return;
  hiss(now() + delay, { gain: 0.11, decay: 0.045, from: 2600, to: 1500, q: 0.8 });
}

/**
 * A packet on its way out. The clicks follow the cards, so the stagger has to be
 * the same one the animation uses — and the wait before the pack even reaches
 * the dealer is a plain timer, not audio time: scheduling seconds ahead on the
 * audio clock means a burst of clicks the moment a backgrounded tab comes back.
 */
export function dealing(count: number, stagger = 0.055, wait = 0): void {
  if (muted) return;
  window.setTimeout(() => {
    if (!ready()) return;
    for (let i = 0; i < count; i++) dealt(i * stagger);
  }, wait * 1000);
}

/** A card slapped onto the felt: a little body under the hiss. */
export function played(): void {
  if (!ready()) return;
  const at = now();
  // Two bursts of noise and no oscillator at all. The old one laid a 150 Hz sine
  // gliding down to 90 under the slap, and a card meeting cloth has no pitch —
  // that note was the whole reason it sounded like something other than a card.
  hiss(at, { gain: 0.26, decay: 0.05, type: 'bandpass', from: 1800, to: 700, q: 0.7 });
  // A little body under it, gone before the ear can call it a tone.
  hiss(at + 0.008, { gain: 0.13, decay: 0.085, type: 'lowpass', from: 430, to: 200, q: 0.6 });
}

/** The trick swept up towards its winner. */
export function gathered(): void {
  if (!ready()) return;
  hiss(now(), { gain: 0.16, decay: 0.3, type: 'bandpass', from: 3000, to: 400, q: 0.7 });
}

/** The pack cut in two and put back together. */
export function cut(): void {
  if (!ready()) return;
  const at = now();
  hiss(at, { gain: 0.16, decay: 0.12, type: 'lowpass', from: 2200, to: 700 });
  hiss(at + 0.42, { gain: 0.2, decay: 0.1, type: 'lowpass', from: 1800, to: 500 });
}

/** An announcement: rising when somebody takes, falling when they pass. */
export function bid(take: boolean): void {
  if (!ready()) return;
  const at = now();
  if (take) { note(at, 523.25, { gain: 0.1 }); note(at + 0.11, 783.99, { gain: 0.11, decay: 0.3 }); }
  else      { note(at, 392.00, { gain: 0.07 }); note(at + 0.1,  293.66, { gain: 0.06, decay: 0.2 }); }
}

/** Belote and rebelote, in gold. */
export function belote(): void {
  if (!ready()) return;
  const at = now();
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
    note(at + i * 0.085, f, { gain: 0.1, decay: i === 3 ? 0.5 : 0.24 }));
}

/** The counters running up in the recap. */
export function tick(): void {
  if (!ready()) return;
  note(now(), 1760, { gain: 0.03, decay: 0.035, type: 'sine' });
}

/** A deal scored. Major when it went our way, minor when it did not. */
export function dealEnd(won: boolean): void {
  if (!ready()) return;
  const at = now();
  const line = won ? [523.25, 659.25, 783.99] : [493.88, 415.30, 349.23];
  line.forEach((f, i) => note(at + i * 0.13, f, { gain: 0.1, decay: 0.34 }));
}

/** The match. Worth a proper flourish. */
export function matchEnd(won: boolean): void {
  if (!ready()) return;
  const at = now();
  const line = won
    ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
    : [587.33, 493.88, 440.00, 349.23];
  line.forEach((f, i) =>
    note(at + i * 0.15, f, { gain: 0.11, decay: i === line.length - 1 ? 0.9 : 0.3 }));
}

export function paused(): void {
  if (!ready()) return;
  const at = now();
  note(at, 440, { gain: 0.09, decay: 0.2 });
  note(at + 0.14, 293.66, { gain: 0.09, decay: 0.45 });
}

export function resumed(): void {
  if (!ready()) return;
  const at = now();
  note(at, 293.66, { gain: 0.09, decay: 0.2 });
  note(at + 0.14, 440, { gain: 0.1, decay: 0.45 });
}

/**
 * Stepping into the voice room, and back out. Sine and airy rather than the
 * triangle used by the bidding, so it never reads as a move at the table: this
 * is about the room, not the game.
 */
export function voiceIn(): void {
  if (!ready()) return;
  const at = now();
  hiss(at, { gain: 0.05, decay: 0.18, type: 'highpass', from: 900, to: 4000, q: 0.7 });
  note(at,        659.25, { gain: 0.075, decay: 0.2,  type: 'sine' });
  note(at + 0.09, 987.77, { gain: 0.085, decay: 0.36, type: 'sine' });
}

export function voiceOut(): void {
  if (!ready()) return;
  const at = now();
  hiss(at, { gain: 0.045, decay: 0.16, type: 'highpass', from: 4000, to: 900, q: 0.7 });
  note(at,        987.77, { gain: 0.075, decay: 0.16, type: 'sine' });
  note(at + 0.09, 659.25, { gain: 0.075, decay: 0.3,  type: 'sine' });
}

/**
 * The microphone opening and closing. Deliberately half the length and half the
 * weight of voiceIn/voiceOut: this is a switch inside the room, not the door.
 */
export function micOn(): void {
  if (!ready()) return;
  const at = now();
  hiss(at, { gain: 0.035, decay: 0.045, type: 'highpass', from: 2400, to: 5200, q: 0.8 });
  note(at, 880, { gain: 0.055, decay: 0.09, type: 'sine', glide: 1244.51 });
}

export function micOff(): void {
  if (!ready()) return;
  const at = now();
  hiss(at, { gain: 0.035, decay: 0.045, type: 'highpass', from: 5200, to: 2400, q: 0.8 });
  note(at, 1244.51, { gain: 0.05, decay: 0.09, type: 'sine', glide: 880 });
}

/**
 * A robot takes a seat. Square wave where everything else here is triangle or
 * sine — it is the one voice at the table that is not a person, and it should
 * sound like it. Kept very quiet: a square at the usual gain is a buzzer.
 */
export function botAdded(): void {
  if (!ready()) return;
  const at = now();
  note(at,        392.00, { gain: 0.032, decay: 0.07, type: 'square' });
  note(at + 0.07, 587.33, { gain: 0.032, decay: 0.1,  type: 'square' });
  hiss(at + 0.06, { gain: 0.05, decay: 0.06, type: 'bandpass', from: 1800, to: 3200, q: 1.4 });
}

/**
 * Somebody sat down at the table. Three ascending sine notes — a fourth then a
 * fifth — kept quiet, because this is a notification and not an event: you are
 * probably looking at something else when it lands, which is the whole point.
 *
 * Every other motif here is two notes, or three in triangle (dealEnd). Three in
 * sine, on these degrees, belongs to nothing else.
 */
export function joined(): void {
  if (!ready()) return;
  const at = now();
  note(at,        440.00, { gain: 0.055, decay: 0.16, type: 'sine' });
  note(at + 0.08, 587.33, { gain: 0.06,  decay: 0.18, type: 'sine' });
  note(at + 0.16, 880.00, { gain: 0.065, decay: 0.42, type: 'sine' });
}

// Any gesture at all is enough to build or wake the graph, and these run before
// the click that plays a card, so the sound is not swallowed. They stay
// attached for the whole session on purpose: a context can be suspended again
// at any time — a call comes in, the phone locks, the tab goes to the back —
// and the next tap is what brings it back.
for (const event of ['pointerdown', 'touchstart', 'keydown'] as const) {
  window.addEventListener(event, () => unlock(), { passive: true, capture: true });
}

// Coming back to the tab is not a gesture, so it cannot create a context — but
// it can wake one that already exists, which is the usual case after a phone
// has been locked mid-game.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') void ctx.resume();
});
