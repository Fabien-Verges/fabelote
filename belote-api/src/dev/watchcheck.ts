// ── Être dans un salon, sans y avoir de place ────────────────────────────────
// Un salon n'est pas seulement une table : c'est aussi l'endroit où l'on se
// retrouve, où l'on parle, où l'on regarde jouer en attendant son tour. Ce banc
// vérifie la frontière entre les deux — assis ou simplement là — sans réseau.
//
//   npx ts-node src/dev/watchcheck.ts

import {
  addBot, connectedHumans, createRoom, joinRoom, joinVoice, leaveRoom, removeBot, seatOf, sitDown,
} from '../rooms';
import { attachSocket, identify } from '../players';
import { startMatch } from '../engine';
import { roomViewFor } from '../view';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

console.log('\n── Le salon et la table ────────────────────────────────────────\n');

let n = 0;
/**
 * Une identité AVEC une socket : « présent » veut dire connecté, et un banc sans
 * réseau n'a personne de connecté. Sans cette poignée, `connectedHumans` répond
 * zéro pour tout le monde et ne prouve plus rien.
 */
const joueur = (nom: string) => {
  const session = identify(undefined, undefined, `${nom} ${++n}`, 'av-01');
  attachSocket(session, `socket-${n}`);
  return session;
};

/** Un salon de belote plein : l'hôte et trois ordinateurs. */
function tablePleine() {
  const host = joueur('Fabien');
  const made = createRoom(host, 'Salon ouvert', false);
  if (!made.ok) throw new Error(made.error);
  const room = made.room;
  for (const seat of [1, 2, 3]) addBot(room, host.playerId, seat);
  return { room, host };
}

// ── Une table pleine n'est plus une porte fermée ─────────────────────────────
{
  const { room, host } = tablePleine();
  const curieux = joueur('Josette');

  const r = joinRoom(curieux, room.code);
  ok(r.ok, 'on entre dans un salon complet');
  ok(seatOf(room, curieux.playerId) === null, 'sans y prendre de place');
  ok(room.watchers.has(curieux.playerId), 'on est dans la pièce');

  const vue = roomViewFor(room, curieux.playerId);
  ok(vue.yourSeat === null, 'sa vue le dit : aucune chaise');
  ok(vue.watchers.length === 1 && vue.watchers[0].isYou, 'et il s’y voit lui-même');
  ok(roomViewFor(room, host.playerId).watchers.length === 1, 'la table le voit aussi');

  // Il compte comme présent : sans quoi le balayage viderait un salon habité.
  ok(connectedHumans(room) === 2, 'l’hôte et celui qui attend comptent tous les deux (2)');
  leaveRoom(curieux);
  ok(connectedHumans(room) === 1, 'et il ne compte plus une fois parti');
}

// ── Le vocal est celui du SALON, pas celui de la table ───────────────────────
{
  const { room } = tablePleine();
  const curieux = joueur('Marcel');
  joinRoom(curieux, room.code);

  const v = joinVoice(room, curieux, 'socket-1');
  ok(v.ok, 'un spectateur entre dans le salon vocal');

  const roster = roomViewFor(room, curieux.playerId).voice;
  ok(roster.length === 1, 'et paraît au roster');
  ok(roster[0]?.seat === -1, 'à aucune chaise : c’est ce que dit son siège');
}

// ── Une place se libère, on s'assied ─────────────────────────────────────────
{
  const { room, host } = tablePleine();
  const curieux = joueur('Lucette');
  joinRoom(curieux, room.code);

  ok(!sitDown(room, curieux, 1).ok, 'on ne s’assied pas sur une chaise occupée');
  removeBot(room, host.playerId, 1);

  ok(sitDown(room, curieux, 1).ok, 'on prend la place libérée');
  ok(seatOf(room, curieux.playerId) === 1, 'et l’on s’y retrouve');
  ok(!room.watchers.has(curieux.playerId), 'on n’est plus dans la salle d’attente');
  ok(!sitDown(room, curieux, 2).ok, 'assis, on ne « s’assied » plus : on se déplace');
}

// ── En pleine partie : on entre, on regarde, on ne s'assied pas ──────────────
{
  const { room } = tablePleine();
  startMatch(room);
  const tard = joueur('Tardif');

  const r = joinRoom(tard, room.code);
  ok(r.ok, 'on entre dans un salon dont la partie a commencé');
  ok(room.watchers.has(tard.playerId), 'en spectateur');
  ok(!sitDown(room, tard, 0).ok, 'et l’on ne prend la place de personne en pleine donne');
}

// ── Partir, c'est partir ─────────────────────────────────────────────────────
{
  const { room } = tablePleine();
  const curieux = joueur('Passant');
  joinRoom(curieux, room.code);
  ok(room.watchers.size === 1, 'il est là');

  leaveRoom(curieux);
  ok(room.watchers.size === 0, 'il n’y est plus');
  ok(roomViewFor(room, room.hostId).watchers.length === 0, 'et la table ne le voit plus');
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
