// ── Salon vocal ──────────────────────────────────────────────────────────────
// A four-way WebRTC mesh: at most three peer connections each, no media server.
// Signalling rides the socket already open for the game; the audio itself never
// touches our backend, and DTLS-SRTP means only the two browsers we introduced
// to each other can decode it.
//
// This is a MODULE SINGLETON, and it has to be. App.tsx swaps RoomScreen for
// GameScreen the moment the game starts — anything owned by a screen would be
// torn down mid-sentence. For the same reason the <audio> sinks live in a div
// appended to document.body, outside React's tree entirely.

import { emit, socket } from '../socket';
import { getState, setState, type VoiceState } from '../store';
import type { VoiceMemberView } from '../types';
import * as sfx from './sfx';

const KEY_MIC_MUTED = 'belote_mic_muted';
// sessionStorage, not localStorage, and that is the whole point: a reload of THIS
// tab should put us back in the conversation, while a brand new tab should not
// quietly open a microphone nobody asked it to.
const KEY_WANT = 'belote_voice_want';

interface Peer {
  voiceId: string;
  pc:      RTCPeerConnection;
  audio:   HTMLAudioElement;
  /** Whose offer yields on a collision. Derived from the ids, so both agree. */
  polite:  boolean;
  makingOffer:  boolean;
  ignoreOffer:  boolean;
  failTimer: number;
  /** The never-connected watchdog. Distinct from failTimer, which only ever
   *  fires for a session that WAS up. */
  connectTimer: number;
  /**
   * Signals are handled one at a time. socket.io preserves delivery order, but
   * handling them is async: a candidate would start while setRemoteDescription
   * was still awaiting, and addIceCandidate would reject on a peer that has no
   * remote description yet. Losing those first candidates is exactly how a
   * connection takes ten seconds instead of one.
   */
  queue: Promise<void>;
  /**
   * Candidates that arrived before any remote description. addIceCandidate
   * rejects outright in that state, and the loser of an offer collision is
   * exactly the peer it happens to: it ignored the offer, so it holds nothing to
   * attach them to until the answer lands. Dropping them leaves both ends with
   * a perfectly negotiated session and no candidate pair — signalling `stable`,
   * connection `new`, for ever.
   */
  cands: RTCIceCandidateInit[];
}

interface Signal {
  kind:       'offer' | 'answer' | 'candidate' | 'bye';
  sdp?:       string;
  candidate?: RTCIceCandidateInit | null;
  /**
   * On a `bye`: this is a rebuild, not a departure. The sender is standing a
   * fresh connection up this instant and its offer is already behind this
   * message — so close, and open again, rather than waiting for a room:state.
   * The server relays the signal object verbatim, so this costs it nothing.
   */
  restart?:   boolean;
}

const peers = new Map<string, Peer>();
const mutedPeers = new Set<string>();
/**
 * Signals that arrived before we had the peer to hand them to. The server
 * broadcasts before it acks, so when another tab takes our mic over, the others
 * rebuild against us and start offering while we are still awaiting our own
 * join. Dropping those offers deadlocks the impolite side: it sits on an offer
 * nobody will ever answer, and refuses the one that would have fixed it.
 * Buffering is not a hole — nothing is acted on until the roster confirms them.
 */
const pending = new Map<string, Signal[]>();
const PENDING_MAX = 32;

/**
 * How many times we have tried to bring a pair up, kept OUTSIDE the peer: a
 * rebuild throws the peer away, and a counter that died with it would rebuild
 * every fifteen seconds for ever without once admitting defeat.
 */
const tries = new Map<string, number>();
/** Pairs we have given up on for now, mirrored into the store so it shows. */
const unreachable = new Set<string>();

let localStream: MediaStream | null = null;
let myVoiceId: string | null = null;
/** The intent, not the state: it survives a socket drop and drives the re-join. */
let wantJoined = false;
let iceConfig: RTCIceServer[] = [];
let sinkHost: HTMLDivElement | null = null;
let statsTimer = 0;
let speakingSince = new Map<string, number>();
/**
 * Our own level comes from an analyser on the captured track, not from
 * getStats(): a peer connection's `media-source` report only exists once there
 * IS a peer, so alone in the voice room nothing was ever measured and our own
 * halo never lit. It is also the one reading that does not depend on what a
 * given browser chooses to put in its stats.
 */
let meterCtx: AudioContext | null = null;
let meter: AnalyserNode | null = null;
let meterBuf: Float32Array<ArrayBuffer> | null = null;
let meterTimer = 0;
/** Loudest window since the last store write, so a syllable is never missed. */
let myPeak = 0;

// ── Store bridge ─────────────────────────────────────────────────────────────

function patch(next: Partial<VoiceState>): void {
  setState((s) => ({ voice: { ...s.voice, ...next } }));
}

// ── Feature detection ────────────────────────────────────────────────────────

/**
 * getUserMedia needs a secure origin, and old WebViews have neither it nor
 * RTCPeerConnection. Better a read-only roster than a button that throws.
 */
export function supported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof RTCPeerConnection === 'function'
  );
}

export function isMicMuted(): boolean {
  return localStorage.getItem(KEY_MIC_MUTED) === '1';
}

// ── Audio sinks ──────────────────────────────────────────────────────────────

/**
 * Three elements, created once and never removed. Re-using an element that has
 * already been allowed to play is what lets a later remote stream start without
 * a fresh gesture — the trick that makes this work at all on iOS.
 */
function ensureSinks(): HTMLDivElement {
  if (sinkHost) return sinkHost;
  const host = document.createElement('div');
  host.id = 'voice-sinks';
  // Deliberately not display:none — a hidden-by-layout element stays in the box
  // tree, which some browsers require before they will play it.
  host.style.cssText =
    'position:fixed;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none';
  document.body.appendChild(host);
  sinkHost = host;
  return host;
}

/**
 * `srcObject` is NOT the claim, and must never be used as one: it is only set
 * when ontrack fires, a second or more after the element was handed out, while
 * syncRoster opens every missing peer in ONE synchronous pass. Two peers opened
 * together were handed the same element, and the second remote stream to arrive
 * evicted the first — you hear one of the two and not the other, they hear you
 * and the other does not, and every other pair in the room is fine. Claim the
 * element as it is handed out; closePeer gives it back.
 */
function takeSink(): HTMLAudioElement {
  const host = ensureSinks();
  const free = (Array.from(host.querySelectorAll('audio')) as HTMLAudioElement[])
    .find((el) => !el.srcObject && el.dataset.claimed !== '1');
  if (free) {
    free.dataset.claimed = '1';
    return free;
  }

  const audio = document.createElement('audio');
  audio.autoplay = true;
  audio.setAttribute('playsinline', '');
  audio.dataset.claimed = '1';
  host.appendChild(audio);
  return audio;
}

/**
 * Warms the sinks inside the click, so remote streams never meet the autoplay
 * gate. Primed with our OWN track, muted: a track-less MediaStream never becomes
 * playable, so its play() promise simply never settles and join() hangs on it.
 */
async function primeSinks(): Promise<void> {
  const host = ensureSinks();
  if (!localStream) return;

  for (let i = host.querySelectorAll('audio').length; i < 3; i++) {
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline', '');
    host.appendChild(audio);
  }
  // Never prime an element a live peer is holding: it is about to be loaded
  // with our own track, and that would cut whoever is speaking through it.
  const elements = (Array.from(host.querySelectorAll('audio')) as HTMLAudioElement[])
    .filter((el) => !el.srcObject && el.dataset.claimed !== '1');

  for (const el of elements) {
    el.muted = true;         // never let the priming pass turn into a monitor
    el.srcObject = localStream;
  }

  // A browser that neither resolves nor rejects must not wedge the join; the
  // worst case is one extra tap on the banner.
  const results = await Promise.race([
    Promise.allSettled(elements.map((el) => el.play())),
    new Promise<PromiseSettledResult<void>[]>((resolve) => setTimeout(() => resolve([]), 1500)),
  ]);

  for (const el of elements) { el.srcObject = null; el.muted = false; }

  if (results.some((r) => r.status === 'rejected')) patch({ needsGesture: true });
}

/** The "tap to enable sound" escape hatch when autoplay was refused. */
export function retryAudio(): void {
  const host = ensureSinks();
  host.querySelectorAll('audio').forEach((el) => void (el as HTMLAudioElement).play().catch(() => {}));
  patch({ needsGesture: false });
}

// ── Joining ──────────────────────────────────────────────────────────────────

function micError(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Micro refusé. Autorise-le dans les réglages du navigateur.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Aucun micro détecté.';
  if (name === 'NotReadableError') return 'Le micro est déjà utilisé par une autre application.';
  return 'Impossible d’ouvrir le micro.';
}

/**
 * Must be called straight from a click: everything the browser gates behind a
 * gesture — the microphone, the audio context, the first play() — happens here.
 */
export async function join(): Promise<void> {
  if (wantJoined || !supported()) return;
  patch({ connecting: true, error: null });

  // The same tap pays for both: the card sounds' AudioContext and the mic.
  sfx.unlock();

  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      // No sampleRate, no latency: Safari rejects an over-constrained audio track
      // outright rather than approximating it.
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl:  true,
        channelCount:     1,
      },
    });
  } catch (err) {
    patch({ connecting: false, error: micError(err) });
    return;
  }

  applyMicToTrack(isMicMuted());
  watchTrack();
  openMeter();
  await primeSinks();

  const ack = await emit<{ voiceId: string; iceServers: RTCIceServer[] }>('voice:join');
  if (!ack.ok) {
    stopLocal();
    patch({ connecting: false, error: ack.error });
    return;
  }

  myVoiceId  = ack.voiceId;
  iceConfig  = ack.iceServers ?? [];
  wantJoined = true;
  try { sessionStorage.setItem(KEY_WANT, '1'); } catch { /* private mode */ }
  patch({ connecting: false, joined: true, myVoiceId, micMuted: isMicMuted(), error: null });

  sfx.voiceIn();

  // The server broadcasts BEFORE it acks, so the room:state announcing us has
  // already gone by while we still thought we were out — and nothing else is due
  // to arrive. Reconcile against the roster we are holding, or we sit there in
  // the others' lists having opened not one connection.
  syncRoster(getState().voice.roster);
  startStats();
}

export async function leave(): Promise<void> {
  if (!wantJoined) return;
  // The bye goes out while we are still a member; the server would relay nothing
  // for us the other side of `wantJoined = false`.
  for (const voiceId of [...peers.keys()]) closePeer(voiceId, true);
  wantJoined = false;
  forgetWant();
  stopLocal();
  sfx.voiceOut();
  myVoiceId = null;
  tries.clear();
  unreachable.clear();
  patch({ joined: false, myVoiceId: null, speaking: [], needsGesture: false, unreachable: [] });
  await emit('voice:leave');
}

function forgetWant(): void {
  try { sessionStorage.removeItem(KEY_WANT); } catch { /* private mode */ }
}

/**
 * After a reload the engine is a blank slate, but the server still holds our
 * place for a few seconds. Re-take it without a click — and only when the
 * microphone permission is ALREADY granted, so a reload can never spring a
 * permission prompt on somebody who did not just ask for one.
 */
let restoreTried = false;

async function maybeRestore(): Promise<void> {
  if (restoreTried) return;
  restoreTried = true;

  if (!supported()) return;
  try { if (sessionStorage.getItem(KEY_WANT) !== '1') return; } catch { return; }

  try {
    // Absent on Safari, where the permission does not persist anyway: not being
    // able to ask is itself the answer.
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    if (status.state !== 'granted') { forgetWant(); return; }
  } catch {
    forgetWant();
    return;
  }

  await join();
}

/** Everything down, without telling the server — it already knows (kick, close). */
export function teardown(): void {
  // Being thrown out is still leaving: the cue is worth more here than on a
  // departure you chose, because you did not ask for this one.
  if (wantJoined) sfx.voiceOut();
  wantJoined = false;
  forgetWant();
  for (const voiceId of [...peers.keys()]) closePeer(voiceId, false);
  stopLocal();
  myVoiceId = null;
  mutedPeers.clear();
  tries.clear();
  unreachable.clear();
  patch({
    joined: false, connecting: false, myVoiceId: null, roster: [],
    mutedPeers: [], speaking: [], needsGesture: false, error: null, unreachable: [],
  });
}

function stopLocal(): void {
  localStream?.getTracks().forEach((t) => t.stop());
  localStream = null;
  closeMeter();
  stopStats();
}

/**
 * Built inside the join click, like everything else the browser gates on a
 * gesture. Never connected to the destination — routing your own microphone to
 * your own speakers is a howl, not a level meter.
 */
function openMeter(): void {
  if (meter || !localStream) return;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as {
      webkitAudioContext: typeof AudioContext;
    }).webkitAudioContext;
    if (!Ctor) return;

    meterCtx = new Ctor();
    const source = meterCtx.createMediaStreamSource(localStream);
    meter = meterCtx.createAnalyser();
    // ~43 ms per window at 48 kHz. Sampled every 100 ms and kept as a peak,
    // because one 11 ms window read every 400 ms looks at 1 % of the sound and
    // walks straight past most of what is said.
    meter.fftSize = 2048;
    meter.smoothingTimeConstant = 0.2;
    // Explicit ArrayBuffer: the DOM signature wants Float32Array<ArrayBuffer>,
    // and the bare constructor widens to ArrayBufferLike.
    meterBuf = new Float32Array(new ArrayBuffer(meter.fftSize * 4));
    source.connect(meter);
    meterTimer = window.setInterval(() => { myPeak = Math.max(myPeak, rms()); }, 100);
  } catch {
    // No meter: the others still see us, we simply do not see ourselves.
    meter = null;
  }
}

function closeMeter(): void {
  window.clearInterval(meterTimer);
  meterTimer = 0;
  myPeak = 0;
  meter = null;
  meterBuf = null;
  void meterCtx?.close().catch(() => {});
  meterCtx = null;
}

function rms(): number {
  if (!meter || !meterBuf) return 0;
  if (meterCtx?.state === 'suspended') { void meterCtx.resume(); return 0; }
  meter.getFloatTimeDomainData(meterBuf);
  let sum = 0;
  for (let i = 0; i < meterBuf.length; i++) sum += meterBuf[i] * meterBuf[i];
  return Math.sqrt(sum / meterBuf.length);
}

/** The peak since the last read, and reset. */
function takeMyLevel(): number {
  const level = Math.max(myPeak, rms());
  myPeak = 0;
  return level;
}

/**
 * Re-takes our place after a socket drop. The captured track is still live, so
 * getUserMedia is deliberately NOT called again — that would re-prompt.
 */
async function rejoin(): Promise<void> {
  if (!wantJoined || !localStream) return;
  for (const voiceId of [...peers.keys()]) closePeer(voiceId, false);

  const ack = await emit<{ voiceId: string; iceServers: RTCIceServer[] }>('voice:join');
  if (!ack.ok) { teardown(); return; }

  myVoiceId = ack.voiceId;
  iceConfig = ack.iceServers ?? [];
  patch({ myVoiceId, joined: true });
  syncRoster(getState().voice.roster);   // same race as join(), same answer
}

// ── Mic and per-peer mute: two different things ───────────────────────────────

function applyMicToTrack(muted: boolean): void {
  // `enabled = false` is instant and renegotiates nothing, so toggling the mic
  // can never cause a glare. replaceTrack(null) would, on every single click.
  localStream?.getAudioTracks().forEach((t) => { t.enabled = !muted; });
}

export function setMicMuted(muted: boolean): void {
  localStorage.setItem(KEY_MIC_MUTED, muted ? '1' : '0');
  applyMicToTrack(muted);
  patch({ micMuted: muted });
  // Only the deliberate flick of the switch is worth a sound. join() applies the
  // remembered setting through applyMicToTrack, which stays silent on purpose.
  if (muted) sfx.micOff(); else sfx.micOn();
  if (wantJoined) void emit('voice:mic', { muted });
}

/**
 * Silences somebody for US alone. Their microphone keeps running and everyone
 * else still hears them; nothing about this reaches the server or their screen.
 * Muting the <audio> element rather than a GainNode keeps the stream on the
 * native path, the only one iOS Safari plays reliably.
 */
export function setPeerMuted(voiceId: string, muted: boolean): void {
  if (muted) mutedPeers.add(voiceId);
  else mutedPeers.delete(voiceId);

  const peer = peers.get(voiceId);
  if (peer) peer.audio.muted = muted;
  patch({ mutedPeers: [...mutedPeers] });
}

// ── The mesh ─────────────────────────────────────────────────────────────────

function send(voiceId: string, data: Signal): void {
  void emit('voice:signal', { to: voiceId, data });
}

function openPeer(member: VoiceMemberView): void {
  if (!localStream || !myVoiceId || peers.has(member.voiceId)) return;

  const pc = new RTCPeerConnection({ iceServers: iceConfig, bundlePolicy: 'max-bundle' });
  const audio = takeSink();
  audio.muted = mutedPeers.has(member.voiceId);

  const peer: Peer = {
    voiceId: member.voiceId,
    pc,
    audio,
    // Symmetric and derived from the ids alone: both ends reach the same verdict
    // without a round trip, and exactly one of them is polite. The polite peer
    // waits to be offered to; the impolite one drives.
    polite: myVoiceId > member.voiceId,
    makingOffer: false,
    ignoreOffer: false,
    failTimer: 0,
    connectTimer: 0,
    queue: Promise.resolve(),
    cands: [],
  };
  peers.set(member.voiceId, peer);

  const early = pending.get(member.voiceId);
  pending.delete(member.voiceId);

  pc.addTrack(localStream.getAudioTracks()[0], localStream);
  const sender = pc.getSenders()[0];
  try {
    const params = sender.getParameters();
    // Opus mono. A card game does not need 128 kbps, and a phone on 4G does not
    // want to pay for it three times over in a mesh.
    params.encodings = [{ ...(params.encodings?.[0] ?? {}), maxBitrate: 32_000 }];
    void sender.setParameters(params);
  } catch {
    // Not fatal: an unconstrained Opus stream is still perfectly usable.
  }

  pc.onnegotiationneeded = async () => {
    // Exactly one side of a pair ever offers, and it is always the same one.
    // Letting both offer means a rollback on the polite side, and the candidates
    // it had already trickled belong to the generation the rollback threw away —
    // the pair then negotiates perfectly and connects never. The impolite peer
    // also owns every ICE restart, so the polite one has nothing to propose.
    if (peer.polite) return;
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      if (pc.localDescription) send(peer.voiceId, { kind: 'offer', sdp: pc.localDescription.sdp });
    } catch {
      // A failed offer resolves itself: either the peer offers, or ICE fails and
      // the recovery path below rebuilds from scratch.
    } finally {
      peer.makingOffer = false;
    }
  };

  pc.onicecandidate = (event) => {
    send(peer.voiceId, { kind: 'candidate', candidate: event.candidate?.toJSON() ?? null });
  };

  pc.ontrack = (event) => {
    peer.audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
    peer.audio.muted = mutedPeers.has(peer.voiceId);
    void peer.audio.play().catch(() => patch({ needsGesture: true }));
  };

  // Replayed through the same queue as everything else, so order still holds.
  if (early) for (const signal of early) {
    peer.queue = peer.queue.then(() => handleSignal(peer, member.voiceId, signal)).catch(() => {});
  }

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      window.clearTimeout(peer.failTimer);
      peer.failTimer = 0;
      window.clearTimeout(peer.connectTimer);
      peer.connectTimer = 0;
      tries.delete(peer.voiceId);
      markUnreachable(peer.voiceId, false);
      return;
    }
    if (pc.connectionState === 'disconnected') {
      // Often just a network hiccup; give it a moment before spending an ICE
      // restart on it.
      window.clearTimeout(peer.failTimer);
      peer.failTimer = window.setTimeout(() => {
        if (pc.connectionState !== 'connected' && !peer.polite) pc.restartIce();
      }, 5000);
      return;
    }
    if (pc.connectionState === 'failed') {
      if (!peer.polite) pc.restartIce();
      window.clearTimeout(peer.failTimer);
      peer.failTimer = window.setTimeout(() => {
        if (pc.connectionState !== 'failed') return;
        // Still nothing. Rebuild THIS pair and nothing else: re-joining the
        // room would drop all three connections and cut the two people who
        // could hear each other perfectly well, to fix the one that cannot.
        if (!peer.polite) rebuild(peer.voiceId);
        else armWatchdog(peer);   // the polite side only waits, and reports
      }, 10_000);
    }
  };

  armWatchdog(peer);
}

// ── The pair that never comes up at all ──────────────────────────────────────
// The one failure nothing above catches: `disconnected` and `failed` are states
// a session reaches after it HAS been up. An offer that went missing — or one
// that arrived at a peer the other side had not opened yet — leaves the
// connection sitting in `new` for ever. Silent both ways, no event, no error,
// every other pair in the room perfectly fine. That is not a state to wait in.

const CONNECT_GRACE = 15_000;
/** After this many tries, stop implying it is about to work and say it is not. */
const CONNECT_TRIES = 3;
/** Still retried past that, just not every fifteen seconds for the whole game. */
const CONNECT_SLOW  = 60_000;

function markUnreachable(voiceId: string, lost: boolean): void {
  if (lost === unreachable.has(voiceId)) return;
  if (lost) unreachable.add(voiceId);
  else unreachable.delete(voiceId);
  patch({ unreachable: [...unreachable] });
}

function forgetHealth(voiceId: string): void {
  tries.delete(voiceId);
  markUnreachable(voiceId, false);
}

function armWatchdog(peer: Peer): void {
  window.clearTimeout(peer.connectTimer);
  const sofar = tries.get(peer.voiceId) ?? 0;
  peer.connectTimer = window.setTimeout(() => {
    if (peer.pc.connectionState === 'connected') return;

    const attempt = sofar + 1;
    tries.set(peer.voiceId, attempt);
    if (attempt > CONNECT_TRIES) markUnreachable(peer.voiceId, true);

    // The impolite peer owns every renegotiation here as everywhere else in
    // this module: two sides restarting at once is precisely the glare the
    // whole perfect-negotiation dance exists to avoid.
    if (peer.polite) { armWatchdog(peer); return; }

    if (attempt % 2 === 1) {
      // Cheapest thing that can work, and the one that fixes the common case:
      // a fresh offer with new ICE credentials on the same certificate, which
      // recovers a lost offer and a gathering that stalled alike.
      try { peer.pc.restartIce(); } catch { /* the rebuild below is next */ }
      armWatchdog(peer);
      return;
    }
    // A restart changed nothing, so the connection itself is suspect: drop it
    // at both ends and start over.
    rebuild(peer.voiceId);
  }, sofar >= CONNECT_TRIES ? CONNECT_SLOW : CONNECT_GRACE);
}

/** Throws one pair away and stands it back up, without touching the others. */
function rebuild(voiceId: string): void {
  const member = getState().voice.roster.find((m) => m.voiceId === voiceId && !m.offline);
  if (!member || !wantJoined) return;
  // Order matters: the bye goes out before the peer that would have relayed it
  // is gone, and lands ahead of the offer the new peer is about to make.
  send(voiceId, { kind: 'bye', restart: true });
  closePeer(voiceId, false);
  openPeer(member);
}

function closePeer(voiceId: string, sayBye: boolean): void {
  const peer = peers.get(voiceId);
  if (!peer) return;
  if (sayBye && wantJoined) send(voiceId, { kind: 'bye' });

  window.clearTimeout(peer.failTimer);
  window.clearTimeout(peer.connectTimer);
  peer.pc.onnegotiationneeded = null;
  peer.pc.onicecandidate = null;
  peer.pc.ontrack = null;
  peer.pc.onconnectionstatechange = null;
  peer.pc.close();
  // The element goes back to the pool rather than the bin: it has already been
  // granted permission to play, and that is worth keeping.
  peer.audio.srcObject = null;
  delete peer.audio.dataset.claimed;
  peers.delete(voiceId);
  pending.delete(voiceId);
  speakingSince.delete(voiceId);
}

function onSignal(payload: { from?: unknown; data?: unknown }): void {
  const from = payload?.from;
  if (typeof from !== 'string') return;
  const data = (payload.data ?? {}) as Signal;

  const peer = peers.get(from);
  if (!peer) {
    const queued = pending.get(from) ?? [];
    if (queued.length < PENDING_MAX) queued.push(data);
    pending.set(from, queued);
    return;
  }

  // A bye is handled here and not in the queue, and that is load-bearing on a
  // rebuild: socket.io delivers the offer that follows it into THIS function a
  // moment later, and it has to find the new peer. Queued, the close would
  // still be pending when the offer arrived, the offer would be chained onto
  // the doomed peer's queue, and it would run against a closed connection.
  if (data.kind === 'bye') { handleBye(from, data); return; }

  peer.queue = peer.queue.then(() => handleSignal(peer, from, data)).catch(() => {});
}

function handleBye(from: string, data: Signal): void {
  closePeer(from, false);
  if (!data.restart || !wantJoined) return;
  // Not a departure: meet the offer already on its way with an open peer,
  // instead of buffering it against a room:state that may be minutes off.
  const member = getState().voice.roster.find((m) => m.voiceId === from && !m.offline);
  if (member) openPeer(member);
}

async function handleSignal(peer: Peer, from: string, data: Signal): Promise<void> {
  try {
    if (data.kind === 'offer' || data.kind === 'answer') {
      // Perfect negotiation, straight from the spec. Do not simplify this away:
      // it is the only thing standing between a simultaneous pair of offers and
      // a connection that never comes up.
      const collision = data.kind === 'offer' &&
        (peer.makingOffer || peer.pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;

      await peer.pc.setRemoteDescription({ type: data.kind, sdp: data.sdp });
      if (data.kind === 'offer') {
        await peer.pc.setLocalDescription();
        if (peer.pc.localDescription) {
          send(from, { kind: 'answer', sdp: peer.pc.localDescription.sdp });
        }
      }
      await flushCandidates(peer);
      return;
    }

    if (data.kind === 'candidate') {
      if (!peer.pc.remoteDescription) {
        if (data.candidate) peer.cands.push(data.candidate);
        return;
      }
      await addCandidate(peer, data.candidate);
    }
  } catch {
    // Never let a malformed signal take the whole channel down; the ICE state
    // machine will notice and rebuild if it actually mattered.
  }
}

async function addCandidate(peer: Peer, candidate: RTCIceCandidateInit | null | undefined): Promise<void> {
  try {
    await peer.pc.addIceCandidate(candidate ?? undefined);
  } catch (err) {
    // A candidate for an offer we chose to ignore is expected, and so is one
    // from a generation the rollback left behind.
    if (!peer.ignoreOffer) throw err;
  }
}

async function flushCandidates(peer: Peer): Promise<void> {
  const held = peer.cands;
  peer.cands = [];
  for (const candidate of held) await addCandidate(peer, candidate);
}

/**
 * The single reconciliation point, driven by room:state. Everything — the first
 * connection, a reload, a network blip, someone leaving — resolves here, which
 * is why join() opens no peers of its own.
 */
export function syncRoster(roster: VoiceMemberView[]): void {
  patch({ roster });
  if (!wantJoined) { void maybeRestore(); return; }

  const me = roster.find((m) => m.voiceId === myVoiceId);
  // Being absent from a roster we are supposed to be in means our place lapsed
  // while the socket was down. The arrival of a room:state proves the session is
  // back, which beats any timer we could set.
  if (!me) { void rejoin(); return; }

  const live = new Map(
    roster.filter((m) => m.voiceId !== myVoiceId && !m.offline).map((m) => [m.voiceId, m])
  );

  // A voiceId is one voice SESSION, not one person: somebody who reloaded or
  // moved to another tab comes back under a new one. So closing what is no
  // longer in the roster is the whole rebuild — no version to compare, and no
  // window in which an offer could land on a peer we are about to drop.
  for (const voiceId of [...peers.keys()]) if (!live.has(voiceId)) closePeer(voiceId, false);

  // Anything buffered for somebody who is not in the roster is not a race, it is
  // noise: drop it rather than keep it for a peer that will never be opened.
  for (const voiceId of [...pending.keys()]) if (!live.has(voiceId)) pending.delete(voiceId);

  // A voiceId that left takes its retry count and its verdict with it: coming
  // back under a new session must not inherit the last one's failures.
  for (const voiceId of [...tries.keys()])       if (!live.has(voiceId)) forgetHealth(voiceId);
  for (const voiceId of [...unreachable])        if (!live.has(voiceId)) forgetHealth(voiceId);

  for (const member of live.values()) if (!peers.has(member.voiceId)) openPeer(member);
}

// ── Who is talking ───────────────────────────────────────────────────────────

/**
 * Two thresholds because there are two scales, and they are NOT interchangeable:
 * `inbound-rtp.audioLevel` runs well above raw RMS for the same sound. Measured
 * against Chromium's fake device, whose beep peaks at 0.015 RMS while silence
 * sits under 0.002 — real speech lands far higher than either.
 */
const SPEAK_LEVEL    = 0.012;   // remote, from getStats
const MY_SPEAK_LEVEL = 0.005;   // ourselves, raw RMS from the analyser
const SPEAK_RELEASE  = 600;

/**
 * Read off the RTP stats rather than an AnalyserNode: no second audio graph, no
 * remote-MediaStream bug on iOS, and it keeps working for someone we have
 * silenced — so you can still see they are talking.
 */
function startStats(): void {
  if (statsTimer) return;
  statsTimer = window.setInterval(() => void pollStats(), 400);
}

function stopStats(): void {
  window.clearInterval(statsTimer);
  statsTimer = 0;
  speakingSince = new Map();
}

async function pollStats(): Promise<void> {
  const now = Date.now();
  const loud = new Set<string>();

  // Ourselves, measured locally — so it works alone in the voice room, which is
  // exactly when you want to check your microphone is being picked up at all.
  if (myVoiceId && takeMyLevel() > MY_SPEAK_LEVEL) loud.add(myVoiceId);

  const reads: Promise<void>[] = [];
  for (const [voiceId, peer] of peers) {
    reads.push(
      peer.pc.getStats().then((stats) => {
        stats.forEach((report) => {
          const r = report as unknown as { type: string; kind?: string; audioLevel?: number };
          if (r.type === 'inbound-rtp' && r.kind === 'audio' && (r.audioLevel ?? 0) > SPEAK_LEVEL) {
            loud.add(voiceId);
          }
        });
      }).catch(() => {})
    );
  }
  await Promise.all(reads);

  for (const voiceId of loud) speakingSince.set(voiceId, now);
  // A short tail, or the ring flickers between syllables.
  const speaking = [...speakingSince.entries()]
    .filter(([, at]) => now - at < SPEAK_RELEASE)
    .map(([voiceId]) => voiceId)
    .sort();

  setState((s) => {
    // The poll runs 2.5×/s: writing an equal array would re-render the table
    // through every animation it plays. See the selector contract in store.ts.
    if (s.voice.speaking.length === speaking.length &&
        s.voice.speaking.every((id, i) => id === speaking[i])) return {};
    return { voice: { ...s.voice, speaking } };
  });
}

// ── Track health ─────────────────────────────────────────────────────────────

/**
 * iOS suspends capture when the tab goes to the background and can hand it back
 * ended. Without this the mic looks open and transmits silence for ever.
 */
function watchTrack(): void {
  const track = localStream?.getAudioTracks()[0];
  if (!track) return;
  track.onended = () => {
    if (!wantJoined) return;
    patch({ error: 'Le micro s’est interrompu. Rejoins le salon vocal.' });
    void leave();
  };
}

// ── Wiring ───────────────────────────────────────────────────────────────────
// Registered at module level, exactly like the socket itself: a useEffect would
// be run twice by StrictMode and answer every offer twice over.

socket.on('voice:signal', (payload: { from?: unknown; data?: unknown }) => onSignal(payload));

socket.on('voice:revoked', () => {
  if (!wantJoined) return;
  teardown();
  // Not a toast: the message belongs beside the button that would put us back.
  patch({ error: 'Micro repris par un autre onglet.' });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !wantJoined) return;
  const track = localStream?.getAudioTracks()[0];
  if (!track || track.readyState === 'ended') return;
  if (meterCtx && meterCtx.state !== 'running') void meterCtx.resume();
  // Coming back to the foreground is a gesture-adjacent moment: a good time to
  // nudge any sink the browser paused while we were away.
  sinkHost?.querySelectorAll('audio').forEach((el) => {
    const audio = el as HTMLAudioElement;
    if (audio.srcObject && audio.paused) void audio.play().catch(() => {});
  });
});

patch({ supported: supported(), micMuted: isMicMuted() });
