// Un salon dont l'hôte s'est évaporé ne doit pas survivre — et un salon où des
// joueurs attendent en silence ne doit pas être fermé sous leurs pieds.
// On force `lastSeen` plutôt que d'attendre dix minutes.

import { identify } from '../players';
import { createRoom, findRoom, joinRoom, sweepRooms } from '../rooms';
import { startMatch } from '../engine';
import { T_HOST_ABSENT } from '../config';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log(`  ✗ ${m}`); } };

const OLD = () => Date.now() - T_HOST_ABSENT - 1000;

console.log('\n── Salons orphelins ────────────────────────────────────────────\n');

// ── Un hôte bien présent : on ne touche à rien ───────────────────────────────
{
  const host = identify(undefined, undefined, 'Hôte présent', 'av-00');
  const made = createRoom(host, 'Salon vivant', false);
  if (!made.ok) throw new Error(made.error);
  sweepRooms();
  ok(findRoom(made.room.code) !== undefined, 'un salon dont l’hôte vient de parler est laissé tranquille');
}

// ── L'hôte s'est évaporé, personne d'autre : le salon ferme ──────────────────
{
  const host = identify(undefined, undefined, 'Hôte fantôme', 'av-01');
  const made = createRoom(host, 'Salon fantôme', false);
  if (!made.ok) throw new Error(made.error);
  const code = made.room.code;

  // Un socket ouvert, mais plus personne derrière : exactement le cas qui
  // laissait « Partie de Fabinou » dans la liste.
  host.sockets.add('socket-zombie');
  host.lastSeen = OLD();

  sweepRooms();
  ok(findRoom(code) === undefined, 'un salon dont l’hôte s’est tu est fermé, socket ouvert ou non');
}

// ── L'hôte s'évapore mais quelqu'un est là : le salon change de main ─────────
{
  const host  = identify(undefined, undefined, 'Hôte parti', 'av-02');
  const guest = identify(undefined, undefined, 'Invitée présente', 'av-03');
  const made  = createRoom(host, 'Salon repris', false);
  if (!made.ok) throw new Error(made.error);
  const room = made.room;
  joinRoom(guest, room.code);

  host.sockets.add('socket-zombie-2');
  host.lastSeen = OLD();
  guest.lastSeen = Date.now();

  sweepRooms();
  ok(findRoom(room.code) !== undefined, 'le salon survit tant qu’il reste quelqu’un');
  ok(room.hostId === guest.playerId, 'et passe à la main de la personne encore là');

  // Elle s'en va à son tour : plus personne, le salon ferme.
  guest.lastSeen = OLD();
  sweepRooms();
  ok(findRoom(room.code) === undefined, 'quand elle se tait aussi, le salon ferme');
}

// ── Une partie lancée n'est pas concernée ───────────────────────────────────
{
  const host = identify(undefined, undefined, 'Hôte en jeu', 'av-04');
  const made = createRoom(host, 'Partie lancée', false);
  if (!made.ok) throw new Error(made.error);
  const room = made.room;
  room.seats[1] = { playerId: 'bot:x', name: 'Ordi', avatar: 'av-30', isBot: true };
  room.seats[2] = { playerId: 'bot:y', name: 'Ordi', avatar: 'av-31', isBot: true };
  room.seats[3] = { playerId: 'bot:z', name: 'Ordi', avatar: 'av-32', isBot: true };
  startMatch(room);
  host.sockets.add('socket-en-jeu');
  host.lastSeen = OLD();

  sweepRooms();
  ok(findRoom(room.code) !== undefined,
     'une partie en cours n’est pas fermée par cette règle — le joueur peut revenir');
  room.seats.forEach((_, i) => { room.seats[i] = null; });
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
