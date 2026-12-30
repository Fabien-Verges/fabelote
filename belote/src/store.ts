import { useSyncExternalStore } from 'react';
import type {
  ClaimOffer, GameCatalogueEntry, GameEvent, GameStateView, Identity, PausedSummary,
  RoomSummary, RoomView,
  Toast, VoiceMemberView,
} from './types';

/**
 * The voice channel's mirror in React. lib/voice.ts owns the WebRTC engine and
 * pushes here; no component may hold voice state of its own, because the screen
 * that started a call is unmounted the moment the game begins.
 */
export interface VoiceState {
  /** Everyone in the voice channel, straight from RoomView.voice. */
  roster:     VoiceMemberView[];
  joined:     boolean;
  connecting: boolean;
  micMuted:   boolean;
  myVoiceId:  string | null;
  /** voiceIds silenced for us alone — their mic keeps running for everybody else. */
  mutedPeers: string[];
  speaking:   string[];
  /**
   * voiceIds whose connection to us has not come up after several tries. Their
   * mic is fine and everybody else hears them — the pair, and only the pair, is
   * broken. Worth showing: silence that explains itself beats silence.
   */
  unreachable: string[];
  error:      string | null;
  /** The browser refused to play remote audio and wants another gesture. */
  needsGesture: boolean;
  /** No getUserMedia, no RTCPeerConnection, or an insecure origin. */
  supported:  boolean;
}

// A tiny external store rather than Context or a library: the socket callbacks
// live outside React and have to push state without prop drilling.

export interface AppState {
  identity:   Identity | null;
  connected:  boolean;
  room:       RoomView | null;
  game:       GameStateView | null;
  /**
   * What this server can play. Arrives in the hello ack, so the waiting room
   * never carries a hardcoded list of its own to drift from the server's.
   */
  catalogue:  GameCatalogueEntry[];
  /**
   * Which page is on screen. There is no router: the app has exactly one static
   * page besides the game, and pulling in react-router for it would be twelve
   * kilobytes and a new concept for nothing.
   */
  route:      'app' | 'about';
  /** Snapshot plus feed: the view reconciles state, the events drive animation. */
  gameEvents:  GameEvent[];
  gameSeq:     number;
  /** True on a full resync — replay nothing, just snap into place. */
  gameInstant: boolean;
  lobbyRooms: RoomSummary[];
  /** Games this player can pick up again, matched by code, seat or nickname. */
  paused:     PausedSummary[];
  /** Set when a paused game cannot tell who we are and asks us to say. */
  claim:      ClaimOffer | null;
  toasts:     Toast[];
  /** Code lifted from ?code= in the invite link, pre-filled in the join form. */
  pendingCode: string;
  /** Ce serveur propose-t-il un salon vocal ? Dit par l'ack de `hello`. */
  voiceEnabled: boolean;
  busy: boolean;
  voice: VoiceState;
}

let state: AppState = {
  identity:    null,
  connected:   false,
  room:        null,
  game:        null,
  catalogue:   [],
  route:       'app',
  gameEvents:  [],
  gameSeq:     0,
  gameInstant: false,
  lobbyRooms:  [],
  paused:      [],
  claim:       null,
  toasts:      [],
  pendingCode: '',
  voiceEnabled: true,
  busy:        false,
  voice: {
    roster:     [],
    joined:     false,
    connecting: false,
    micMuted:   false,
    myVoiceId:  null,
    mutedPeers: [],
    speaking:   [],
    unreachable: [],
    error:      null,
    needsGesture: false,
    supported:  true,
  },
};

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  const next = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function getState(): AppState {
  return state;
}

/**
 * Selector must return a stable reference for unchanged data, otherwise
 * useSyncExternalStore re-renders on every store write. Selecting whole slices
 * off the state object gives that for free.
 */
export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state));
}

// ── L'accueil du serveur ─────────────────────────────────────────────────────

/**
 * Ce qu'un ack de `hello` dépose dans le store.
 *
 * Il existe DEUX endroits qui disent bonjour : App, au branchement, pour un
 * joueur dont le navigateur se souvient déjà ; et l'écran d'accueil, dès qu'un
 * pseudo est tapé, pour tous les autres. Le second est le seul chemin d'un
 * nouveau venu.
 *
 * Les deux passent par ici. La première version du sélecteur de jeu ne lisait le
 * catalogue que dans App : un habitué voyait le choix des jeux, un nouveau
 * joueur n'avait ni sélecteur ni réglages — et rien ne le disait, puisque le
 * champ manquant se rend comme une liste vide. Une fonction plutôt que deux
 * `setState` jumeaux, pour qu'un troisième appelant ne puisse pas l'oublier.
 */
export function absorbHello(ack: {
  paused?: PausedSummary[];
  games?: GameCatalogueEntry[];
  room?: RoomView | null;
  game?: GameStateView | null;
  voice?: boolean;
}): void {
  const patch: Partial<AppState> = {};
  if (ack.paused) patch.paused = ack.paused;
  // Un ack sans catalogue est un serveur d'avant les jeux multiples : on garde
  // ce qu'on avait plutôt que de le vider.
  if (ack.games)  patch.catalogue = ack.games;
  if (typeof ack.voice === 'boolean') patch.voiceEnabled = ack.voice;
  if ('room' in ack) patch.room = ack.room ?? null;
  if ('game' in ack) patch.game = ack.game ?? null;
  setState(patch);
}

// ── Toasts ───────────────────────────────────────────────────────────────────

let toastId = 0;

export function pushToast(message: string, level: Toast['level'] = 'error'): void {
  const toast: Toast = { id: ++toastId, level, message };
  setState((s) => ({ toasts: [...s.toasts, toast] }));
  setTimeout(() => dismissToast(toast.id), 5000);
}

export function dismissToast(id: number): void {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
