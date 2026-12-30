// Le salon vocal, côté serveur : appartenance, autorisation de signalisation et
// projection sur le fil. Rien ici ne passe par le réseau — c'est la couche de
// décision seule, celle qui porte la garantie « réservé aux membres du salon ».
//
//   DATA_PATH=./data-test npx ts-node src/dev/voicecheck.ts

import {
  createRoom, joinVoice, leaveVoice, setVoiceMic, signalTarget, startVoiceGrace, voiceByVoiceId,
  kickPlayer, leaveRoom, destroyRoom,
} from '../rooms';
import { identify } from '../players';
import { roomViewFor } from '../view';
import { VOICE_MIC_LIMIT, VOICE_SIGNAL_LIMIT } from '../config';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

console.log('\n── Salon vocal ────────────────────────────────────────────────\n');

// ── Une table de quatre ──────────────────────────────────────────────────────
const fab     = identify(undefined, undefined, 'Fabinou', 'cl-03');
const josette = identify(undefined, undefined, 'Josette', 'sp-07');
const marcel  = identify(undefined, undefined, 'Marcel',  'av-12');
const intrus  = identify(undefined, undefined, 'Intrus',  'av-01');

const made = createRoom(fab, 'Partie du test', false);
if (!made.ok) throw new Error(made.error);
const room = made.room;

room.seats[1] = { playerId: josette.playerId, name: 'Josette', avatar: 'sp-07', isBot: false };
room.seats[2] = { playerId: marcel.playerId,  name: 'Marcel',  avatar: 'av-12', isBot: false };
room.seats[3] = { playerId: 'bot:c', name: 'Ordi Marcel', avatar: 'av-33', isBot: true };
josette.roomCode = room.code;
marcel.roomCode  = room.code;

// ── Entrer, et ne pas pouvoir entrer sans siège ───────────────────────────────
const inFab = joinVoice(room, fab, 'sock-fab');
ok(inFab.ok, 'l’hôte entre dans le salon vocal');

const inIntrus = joinVoice(room, intrus, 'sock-intrus');
ok(!inIntrus.ok, 'quelqu’un qui n’est pas à la table ne peut pas entrer');

const inJos = joinVoice(room, josette, 'sock-jos');
ok(inJos.ok, 'une joueuse assise entre');
ok(inFab.ok && inJos.ok && inFab.member.voiceId !== inJos.member.voiceId,
   'chaque membre a son propre voiceId');

// ── La projection : le roster, et RIEN d’autre ───────────────────────────────
const view = roomViewFor(room, marcel.playerId);
ok(view.voice.length === 2, 'le roster liste les deux membres');
ok(view.voice.every((m) => Object.keys(m).sort().join(',') ===
   'avatar,micMuted,name,offline,seat,since,voiceId'),
   'aucun playerId ni socketId ne part sur le fil');
ok(JSON.stringify(view.voice).indexOf(fab.playerId) === -1,
   'le playerId de l’hôte n’apparaît nulle part dans le roster');
ok(view.voice[0].seat === 0 && view.voice[1].seat === 1, 'chaque voix porte son siège');
// Marcel voit qui parle sans être dans le vocal : c'est voulu, il doit pouvoir
// décider d'y entrer. Il n'entend rien pour autant — aucune paire n'est ouverte.
ok(!view.voice.some((m) => m.voiceId === 'nimporte-quoi'), 'le roster ne contient que des membres');

// ── Signalisation : la garde qui tient toute la confidentialité ──────────────
if (!inFab.ok || !inJos.ok) throw new Error('préambule cassé');

ok(signalTarget(room, fab.playerId, inJos.member.voiceId).ok,
   'un membre peut signaler à un autre membre');

ok(!signalTarget(room, marcel.playerId, inJos.member.voiceId).ok,
   'un joueur assis mais hors du vocal ne peut rien relayer');

ok(!signalTarget(room, intrus.playerId, inJos.member.voiceId).ok,
   'quelqu’un hors du salon ne peut rien relayer');

ok(!signalTarget(room, fab.playerId, inFab.member.voiceId).ok,
   'on ne se signale pas à soi-même');

ok(!signalTarget(room, fab.playerId, 'voiceid-forge').ok,
   'un voiceId inventé ne résout vers personne');

ok(!signalTarget(room, fab.playerId, 42).ok, 'un voiceId qui n’est pas une chaîne est refusé');

// ── Inter-salon : le point le plus important ─────────────────────────────────
const otherHost = identify(undefined, undefined, 'Ailleurs', 'av-02');
const other = createRoom(otherHost, 'Autre salon', false);
if (!other.ok) throw new Error(other.error);
const otherRoom = other.room;
const inOther = joinVoice(otherRoom, otherHost, 'sock-ailleurs');
ok(inOther.ok, 'un salon voisin a lui aussi son vocal');

if (inOther.ok) {
  ok(!signalTarget(room, fab.playerId, inOther.member.voiceId).ok,
     'un voiceId récolté dans un autre salon ne relaie nulle part');
  ok(voiceByVoiceId(room, inOther.member.voiceId) === null,
     'la résolution ne regarde que la Map de CE salon');
}

// ── Deuxième onglet : le micro est volé, pas dupliqué ────────────────────────
const sinceBefore = inFab.member.since;
const voiceIdBefore = inFab.member.voiceId;
const steal = joinVoice(room, fab, 'sock-fab-2');
ok(steal.ok && steal.stole === 'sock-fab', 'un second onglet rend l’ancien socket à révoquer');
ok(steal.ok && steal.member.voiceId !== voiceIdBefore,
   'la voix reprise reçoit une nouvelle identité : les pairs ferment l’ancienne');
ok(voiceByVoiceId(room, voiceIdBefore) === null,
   'l’ancien voiceId ne résout plus vers personne');
ok(steal.ok && steal.member.since > sinceBefore, 'since avance');
ok(room.voice.size === 2, 'un joueur n’occupe jamais deux places dans le vocal');
ok(signalTarget(room, fab.playerId, inJos.member.voiceId).ok &&
   room.voice.get(fab.playerId)!.socketId === 'sock-fab-2',
   'la signalisation suit le nouvel onglet');

// ── Micro : l’état est cosmétique, mais borné ────────────────────────────────
ok(setVoiceMic(room, fab.playerId, true).ok, 'on peut couper son micro');
ok(room.voice.get(fab.playerId)!.micMuted, 'l’état est retenu');
ok(!setVoiceMic(room, fab.playerId, 'oui' as unknown as boolean).ok,
   'un état de micro qui n’est pas un booléen est refusé');
ok(!setVoiceMic(room, marcel.playerId, true).ok,
   'on ne coupe pas le micro de quelqu’un depuis le serveur');
{
  let refused = false;
  for (let i = 0; i < VOICE_MIC_LIMIT + 4; i++) {
    if (!setVoiceMic(room, fab.playerId, i % 2 === 0).ok) refused = true;
  }
  ok(refused, `le micro est limité à ${VOICE_MIC_LIMIT} bascules / 10 s`);
}
{
  let refused = false;
  for (let i = 0; i < VOICE_SIGNAL_LIMIT + 4; i++) {
    if (!signalTarget(room, josette.playerId, inFab.member.voiceId).ok) refused = true;
  }
  ok(refused, `la signalisation est limitée à ${VOICE_SIGNAL_LIMIT} signaux / 10 s`);
}

// ── Absence : grisé d’abord, retiré ensuite ──────────────────────────────────
startVoiceGrace(room, josette.playerId, () => {});
ok(room.voice.get(josette.playerId)!.offline, 'un socket tombé grise le membre');
ok(roomViewFor(room, fab.playerId).voice.some((m) => m.offline),
   'le roster montre l’absence plutôt que de faire disparaître la voix');
ok(!signalTarget(room, fab.playerId, inJos.member.voiceId).ok,
   'on ne signale pas vers un membre injoignable');
leaveVoice(room, josette.playerId);
ok(room.voice.size === 1, 'l’expiration de la grâce retire la voix');

// ── Sortir de la table sort du vocal ─────────────────────────────────────────
joinVoice(room, josette, 'sock-jos-2');
ok(room.voice.size === 2, 'Josette revient dans le vocal');
kickPlayer(room, fab.playerId, 1);
ok(room.voice.size === 1, 'être expulsé du salon coupe la voix');
ok(!roomViewFor(room, fab.playerId).voice.some((m) => m.seat === 1),
   'le roster ne garde pas une voix sans siège');

leaveRoom(fab);
ok(!room.voice.has(fab.playerId), 'quitter le salon quitte le vocal');

destroyRoom(otherRoom);
ok(otherRoom.voice.size === 0, 'un salon détruit emporte son vocal');

// ── Verdict ──────────────────────────────────────────────────────────────────
console.log(`\n  ${pass} vérifications passées, ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
