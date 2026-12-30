import 'dotenv/config';

export const PORT = parseInt(process.env.PORT || '3000', 10);

/** Le nom que porte ce serveur. Le front reçoit le sien de la même variable. */
export const APP_NAME = (process.env.APP_NAME || '').trim() || 'Fabelote';

/**
 * L'adresse publique, sans barre finale. Vide, elle se déduit des en-têtes du
 * proxy : c'est assez derrière un nom de domaine sur le port habituel, pas sur
 * un port exotique, que `$host` perd en route.
 */
export const PUBLIC_URL = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');

// SQLite lives here (a volume in prod, ./data in dev).
export const DATA_PATH = process.env.DATA_PATH || '/data';

// ── Room lifecycle ────────────────────────────────────────────────────────────
export const MAX_ACTIVE_ROOMS   = 200;
export const MAX_NAME_LENGTH    = 20;
// A room name has to fit "Partie de <nickname>", so it cannot share the
// nickname's budget — that is what clipped "Partie de Fabinou" to "Fabino".
export const MAX_ROOM_NAME_LENGTH = 40;
export const ROOM_CODE_LENGTH   = 5;
// Ambiguous glyphs removed: a code has to survive being dictated over the phone.
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// ── Avatars ───────────────────────────────────────────────────────────────────
// The artwork lives in the frontend (public/avatars/<family>-NN.svg). The server
// only needs the catalogue's bounds so it can reject anything else — an id is
// echoed to other players, so it must never be free-form.
// `av` is critters, `cl` is clay, `sp` is sprouts; the critter prefix stays `av`
// because that is what every player's browser has already stored.
export const AVATAR_FAMILIES = ['av', 'cl', 'sp'] as const;
export const AVATAR_COUNT = 36;

// ── Timers (ms) ───────────────────────────────────────────────────────────────
export const T_DEALING      = 4400;
// The opening deal has no cut to show — the pack was just shuffled — so it need
// not sit there while nothing happens.
export const T_DEALING_FIRST = 2200;
export const T_DEALING_REST = 2400;
export const T_TRICK_END    = 1500;
export const T_BID          = 30000;
export const T_PLAY         = 60000;
// A disconnected seat gets a much shorter leash so three players are never held
// hostage by a fourth who closed their tab.
export const T_DISCONNECTED = 6000;
export const T_GRACE_GAME   = 120000;
export const T_GRACE_LOBBY  = 45000;
// A lobby whose host has not said a word in this long is nobody's room. It is
// handed to whoever is still there, or closed. Deliberately independent of
// whether a socket looks open: a connection can outlive the person behind it.
export const T_HOST_ABSENT  = 10 * 60_000;
export const T_BOT_MIN      = 600;
export const T_BOT_MAX      = 1200;
// A bot that stepped in for a live player deliberates far more slowly, so the
// human can follow what is happening and take their seat back mid-deal.
export const T_BOT_STANDIN  = 10000;

/**
 * Le TEMPO du serveur : un facteur appliqué à toutes les attentes, et à elles
 * seules. 1 en production, et rien d'autre ne devrait jamais le changer.
 *
 * À quoi il sert : le vérificateur de tapis joue de vraies parties dans un vrai
 * navigateur, et il passait son temps à ATTENDRE — un bot réfléchit une seconde,
 * un pli se regarde une seconde et demie, un récap s'affiche trente secondes.
 * Une passe sur les six jeux prenait une heure. Ces attentes existent pour un
 * humain qui regarde ; un script qui mesure une mise en page n'en a aucun besoin.
 *
 * Borné entre 0,02 et 1 : ce réglage peut RENDRE PLUS RAPIDE, jamais plus lent.
 * Une variable d'environnement mal réglée ne peut donc pas figer une table.
 */
export const TEMPO = Math.min(1, Math.max(0.02, Number(process.env.TEMPO ?? 1) || 1));

/**
 * Une attente, au tempo du serveur. Le seul chemin entre un délai et un timer.
 *
 * Un PLANCHER de 300 ms quand le tempo est accéléré : une phase existe pour être
 * VUE, et un vérificateur qui échantillonne toutes les soixante millisecondes
 * doit avoir plusieurs chances de la voir. Sans lui, le chien du tarot durait
 * cent quatre-vingt-douze millisecondes et passait parfois entre deux regards —
 * la vérification échouait alors sur son propre échantillonnage, pas sur le jeu.
 * Le plancher ne rallonge jamais une attente : il est borné par la durée réelle.
 */
export function paced(ms: number): number {
  const fast = Math.round(ms * TEMPO);
  return Math.max(1, TEMPO < 1 ? Math.min(ms, Math.max(300, fast)) : fast);
}

// ── Reactions ─────────────────────────────────────────────────────────────────
/** The only four a player may send. Kept short on purpose: four faces are told
 *  apart across a table at a glance, a dozen are not. */
export const REACTIONS = ['laugh', 'cry', 'angry', 'tada'] as const;
export type Reaction = (typeof REACTIONS)[number];
/** Reactions per player per ten seconds. */
export const REACT_RATE_LIMIT = 4;

// Bots throw the odd face of their own when a trick goes very well or very
// badly for them. Two knobs keep it a garnish rather than a floor show: a bot
// says nothing for a good while after speaking, and one trick is worth one
// face at the table however many bots were sitting round it.
/** How long a bot keeps its mouth shut after throwing a face. */
export const T_BANTER_COOLDOWN = 45_000;
/** Faces allowed out of the whole table per batch of events. */
export const BANTER_MAX = 1;

// ── Persistence ───────────────────────────────────────────────────────────────
export const SAVE_DEBOUNCE_MS   = 500;
export const EVICT_AFTER_MS     = 2 * 60 * 1000;        // paused room leaves RAM
export const SWEEP_INTERVAL_MS  = 5 * 60 * 1000;
export const RETAIN_PAUSED_DAYS = 30;
export const RETAIN_LOBBY_HOURS = 24;

// ── Salon vocal ───────────────────────────────────────────────────────────────
/** `VOICE_ENABLED=false` : le serveur refuse le vocal, et le front n'en parle plus. */
export const VOICE_ENABLED = !/^(0|false|no|non|off)$/i.test((process.env.VOICE_ENABLED || '').trim());
/** A voice room mirrors the table: four seats, four voices. */
export const VOICE_MAX = 4;
// The mic-holding socket dropped. Deliberately shorter than socket.io's
// connectionStateRecovery window (60 s) so a brief blip is a grey badge, not a
// silent member nobody can reach.
export const T_GRACE_VOICE = 12_000;
/** Signals per player per ten seconds. Trickle ICE is chatty — this is not chat. */
export const VOICE_SIGNAL_LIMIT = 200;
/** Mic toggles per player per ten seconds. */
export const VOICE_MIC_LIMIT = 12;
/** An SDP is ~4 kB. Anything past this is somebody using us as a message bus. */
export const VOICE_SIGNAL_BYTES = 16_000;

// ICE servers are handed to the client in the voice:join ack rather than baked
// into the bundle, so adding a TURN relay later is two env vars and a restart —
// no frontend rebuild, no protocol change.
export const STUN_URLS = (
  process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'
).split(',').map((u) => u.trim()).filter(Boolean);
// `TURN_HOST` suffit à qui lance le coturn fourni ; `TURN_URLS` dit tout, pour un
// relais installé autrement.
const TURN_HOST = (process.env.TURN_HOST || '').trim();
const TURN_PORT = (process.env.TURN_PORT || '').trim() || '3478';
export const TURN_URLS = (process.env.TURN_URLS || (TURN_HOST
  ? ['udp', 'tcp'].map((t) => `turn:${TURN_HOST}:${TURN_PORT}?transport=${t}`).join(',')
  : ''))
  .split(',').map((u) => u.trim()).filter(Boolean);
/** Shared with coturn's `use-auth-secret`. Empty means "STUN only". */
export const TURN_SECRET = process.env.TURN_SECRET || '';
/** Long enough that an evening of belote never hits a re-allocation failure. */
export const TURN_TTL_S = 12 * 3600;
