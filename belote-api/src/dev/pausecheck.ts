// Aller-retour d'une partie mise en pause : disque, réveil, reprise de siège,
// rétention. Rien ici ne passe par le réseau — c'est la couche de stockage seule.
//
//   DATA_PATH=./data-test npx tsx src/dev/pausecheck.ts

import { deletePausedRow, expiredCodes, loadPausedRow, nameKey, pausedSeats } from '../db';
import { findPausedFor, reviveRoom, saveRoom } from '../persist';
import {
  claimSeat, claimableSeats, createRoom, destroyRoom, pauseRoom, resumeBlocker, resumeRoom, seatOf,
  setGame, setOptions, wakeRoom,
} from '../rooms';
import { attachSocket, identify } from '../players';
import { belote } from './belotestate';
import { applyAction, startMatch } from '../engine';
import { legalFor } from '../game/deal';
import { Seat } from '../game/cards';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

const DAY = 24 * 60 * 60_000;

console.log('\n── Mise en pause, stockage, reprise ────────────────────────────\n');

// ── Une table de quatre, dont trois bots ──────────────────────────────────────
const host = identify(undefined, undefined, 'Fabinou', 'cl-03');
const made = createRoom(host, 'Partie du test', false);
if (!made.ok) throw new Error(made.error);
const room = made.room;

room.seats[1] = { playerId: 'bot:a', name: 'Ordi Gaston',  avatar: 'av-35', isBot: true };
room.seats[2] = { playerId: 'p-josette', name: 'Josette',  avatar: 'sp-07', isBot: false };
room.seats[3] = { playerId: 'bot:c', name: 'Ordi Marcel',  avatar: 'av-33', isBot: true };

startMatch(room);
ok(belote(room).deal !== null, 'la partie démarre');

// Quelques cartes posées, pour que l'état à restaurer ne soit pas trivial.
belote(room).deal!.phase = 'playing';
belote(room).deal!.trump = 'H';
belote(room).deal!.taker = 0;
for (let i = 0; i < 3; i++) {
  const seat = belote(room).deal!.turn;
  const legal = legalFor(belote(room).deal!, seat);
  if (legal.length === 0) break;
  applyAction(room, seat, { k: 'play', cardId: legal[0].id });
}
const beforeTrick = belote(room).deal!.trick.cards.length;
const beforeHands = belote(room).deal!.hands.map((h) => h.map((c) => c.id).join(','));
const code = room.code;

// ── Pause ────────────────────────────────────────────────────────────────────
ok(!pauseRoom(room, 'quelqu-un-dautre').ok, 'qui n’est pas à cette table ne met rien en pause');
ok(pauseRoom(room, 'p-josette').ok, 'n’importe quel joueur ASSIS met la partie en pause');
ok(pauseRoom(room, host.playerId).ok, 'et la redemander ne change rien');
ok(room.paused && room.pausedAt !== null, 'la table est marquée en pause');
ok(room.turnTimer === null && room.phaseTimer === null, 'plus aucun compte à rebours ne tourne');

const row = loadPausedRow(code);
ok(row !== undefined, 'la partie est écrite sur le disque');
ok(row?.host_id === host.playerId, 'l’hôte est enregistré');

const seats = pausedSeats(code);
ok(seats.length === 4, `les quatre sièges sont indexés (${seats.length})`);
ok(seats.filter((s) => s.is_bot === 1).length === 2, 'les deux bots sont marqués comme tels');
ok(seats.some((s) => s.name_key === nameKey('JOSETTE')), 'un pseudo se retrouve sans tenir compte de la casse');

// ── Réveil après un redémarrage : la RAM est vide, le disque non ──────────────
destroyRoom(room);
const woken = wakeRoom(code);
ok(woken !== undefined, 'la partie se recharge depuis le disque');
ok(woken!.paused, 'elle revient EN PAUSE, jamais en cours');
ok(woken!.turnTimer === null, 'aucun timer n’est réarmé toute seule');
ok(belote(woken!).deal?.trick.cards.length === beforeTrick, 'le pli en cours est intact');
ok(
  JSON.stringify(belote(woken!).deal?.hands.map((h) => h.map((c) => c.id).join(','))) === JSON.stringify(beforeHands),
  'chaque joueur retrouve sa main, carte pour carte',
);
ok(belote(woken!).match?.dealer === belote(room).match?.dealer, 'le donneur est conservé');

// ── Retrouver la partie ──────────────────────────────────────────────────────
const stranger = identify(undefined, undefined, 'Josette', 'sp-07');
const byName = findPausedFor(stranger.playerId, 'Josette', [], 30 * DAY).list;
ok(byName.length === 1, `un homonyme voit la partie (${byName.length})`);
ok(byName[0]?.via === 'name', 'trouvée par le pseudo');
ok(byName[0]?.code === null, 'le code N’EST PAS divulgué sur un simple homonyme');
ok(byName[0]?.players.length === 4, 'les quatre joueurs sont annoncés');

const byCode = findPausedFor(stranger.playerId, 'Inconnu', [code], 30 * DAY).list;
ok(byCode[0]?.code === code, 'qui a déjà le code le récupère');

const nobody = findPausedFor('p-inconnu', 'Personne', [], 30 * DAY).list;
ok(nobody.length === 0, 'un inconnu ne voit rien');

// ── Reprendre un siège ───────────────────────────────────────────────────────
const free = claimableSeats(woken!);
ok(free.length === 2, `seuls les sièges humains sont libres, bots exclus (${free.length})`);
ok(!free.includes(1 as Seat) && !free.includes(3 as Seat), 'un siège de bot n’est pas réclamable');

ok(!claimSeat(woken!, stranger, 1).ok, 'on ne peut pas réclamer la place d’un bot');
ok(claimSeat(woken!, stranger, 2).ok, 'Josette reprend sa place');
ok(seatOf(woken!, stranger.playerId) === 2, 'elle est bien assise');
ok(woken!.seats[2]!.name === 'Josette', 'sous son nom');
ok(!claimSeat(woken!, stranger, 0).ok, 'on ne prend pas deux sièges');

// L'hôte revient avec une identité neuve — données de navigateur effacées.
const rehost = identify(undefined, undefined, 'Fabinou', 'cl-03');
ok(claimSeat(woken!, rehost, 0).ok, 'l’hôte revient avec une identité neuve');
ok(woken!.hostId === rehost.playerId, 'le rôle d’hôte suit le siège, pas l’ancien identifiant');
// ── On ne reprend pas sans tout le monde ─────────────────────────────────────
// Une donne gelée contient la main de chacun : la relancer alors qu'il manque
// quelqu'un revient à faire jouer sa main par un bot, ce que la pause existait
// justement pour éviter. Deux humains à cette table, et « présent » veut dire
// assis ICI — pas simplement connecté quelque part.
ok(!resumeRoom(woken!, rehost.playerId).ok, 'personne ne relance tant qu’il manque du monde');
ok(resumeBlocker(woken!) === '0/2 joueurs de retour', `qui manque est dit (${resumeBlocker(woken!)})`);

attachSocket(rehost, 'sock-hote');
ok(resumeBlocker(woken!) === '1/2 joueurs de retour', 'un revenu sur deux, toujours bloqué');
ok(!resumeRoom(woken!, rehost.playerId).ok, 'l’hôte lui-même ne passe pas outre');

attachSocket(stranger, 'sock-josette');
ok(resumeBlocker(woken!) === null, 'table complète, plus rien ne bloque');
// N'importe qui relance, pas seulement l'hôte : le dernier arrivé est celui qui
// sait que la table est au complet.
ok(resumeRoom(woken!, stranger.playerId).ok, 'et n’importe quel joueur relance');
ok(!woken!.paused, 'la table repart');
ok(loadPausedRow(code) === undefined, 'la copie sur disque est retirée une fois la partie relancée');

// ── Rétention ────────────────────────────────────────────────────────────────
pauseRoom(woken!, rehost.playerId);
const stored = loadPausedRow(code)!;
ok(stored !== undefined, 'remise en pause, elle est réécrite');
ok(expiredCodes(stored.paused_at - 1).length === 0, 'une pause récente n’expire pas');
ok(expiredCodes(Date.now() + 31 * DAY).includes(code), 'au-delà de trente jours elle expire');
deletePausedRow(code);
ok(loadPausedRow(code) === undefined, 'et disparaît pour de bon');
ok(reviveRoom(code) === null, 'plus rien à recharger');

// Un instantané illisible ne doit pas ressusciter à moitié.
saveRoom(woken!);
const broken = loadPausedRow(code)!;
require('../db').db.prepare('UPDATE paused_rooms SET state = ? WHERE code = ?').run('{pas du json', code);
ok(reviveRoom(code) === null, 'un instantané corrompu est refusé');
ok(loadPausedRow(code) === undefined, 'et jeté plutôt que laissé traîner');
void broken;

// ── Migration v1 → v2 ────────────────────────────────────────────────────────
// The row shape written by the belote-only server, hand-built here rather than
// mocked. This is the one that matters: there are real paused games on the
// production volume in exactly this shape, and the old reader DELETED any row
// whose schema_version it did not recognise. Getting this wrong wipes a month of
// people's games the first time one of them presses « Reprendre ».
{
  const host2 = identify(undefined, undefined, 'Fabinou', 'cl-03');
  const made2 = createRoom(host2, 'Vieille partie', false);
  if (!made2.ok) throw new Error(made2.error);
  const old = made2.room;
  old.settings = { target: 1000 };
  old.seats[1] = { playerId: 'bot:v1a', name: 'Ordi Gaston', avatar: 'av-35', isBot: true };
  old.seats[2] = { playerId: 'p-v1',    name: 'Josette',     avatar: 'sp-07', isBot: false };
  old.seats[3] = { playerId: 'bot:v1c', name: 'Ordi Marcel', avatar: 'av-33', isBot: true };
  startMatch(old);

  const state = belote(old);
  const legacyCode = old.code;
  const legacy = {
    code:        legacyCode,
    name:        old.name,
    isPrivate:   old.isPrivate,
    hostId:      old.hostId,
    phase:       old.phase,
    targetScore: 1000,                 // where the target lived in v1
    createdAt:   old.createdAt,
    pausedAt:    Date.now(),
    seats:       old.seats,
    match:       state.match,          // the pair the room held in two fields
    deal:        state.deal,
  };
  const dealerBefore = state.match.dealer;
  const handsBefore = state.deal!.hands.map((h) => h.map((c) => c.id).join(','));

  require('../db').db.prepare(`
    INSERT INTO paused_rooms (code, name, is_private, host_id, target, schema_version,
                              state, paused_at, updated_at)
    VALUES (?, ?, 0, ?, 1000, 1, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET schema_version = 1, state = excluded.state, target = 1000
  `).run(legacyCode, old.name, old.hostId, JSON.stringify(legacy), legacy.pausedAt, legacy.pausedAt);

  destroyRoom(old);
  const back = reviveRoom(legacyCode);

  ok(back !== null, 'une partie en pause écrite par l’ancien serveur se réveille');
  ok(loadPausedRow(legacyCode) !== undefined, 'et sa ligne n’a PAS été supprimée au passage');
  ok(back?.gameId === 'belote', 'elle est reconnue comme une partie de belote');
  ok(back?.settings.target === 1000, 'le score cible devient un réglage du jeu');
  ok(back?.seats.length === 4, 'la table garde ses quatre chaises');
  ok(belote(back!).match.dealer === dealerBefore, 'le donneur est conservé');
  ok(
    JSON.stringify(belote(back!).deal!.hands.map((h) => h.map((c) => c.id).join(','))) ===
      JSON.stringify(handsBefore),
    'chaque joueur retrouve sa main, carte pour carte',
  );
  ok(back?.paused === true, 'et elle revient en pause, comme toute partie rechargée');
  deletePausedRow(legacyCode);
}

// ── Un autre jeu passe par le même tuyau ─────────────────────────────────────
// Le contrat de module garantit déjà l'aller-retour de l'ÉTAT (modulecheck le
// vérifie pour chaque jeu). Ce qui se teste ici est l'enveloppe : les colonnes
// game_id / settings / seat_count, et le fait qu'une table de coinche se réveille
// en coinche plutôt qu'en belote.
{
  const host4 = identify(undefined, undefined, 'Fabinou', 'cl-03');
  const made4 = createRoom(host4, 'Coinche du test', false);
  if (!made4.ok) throw new Error(made4.error);
  const table = made4.room;

  ok(setGame(table, host4.playerId, 'coinche').ok, 'l’hôte bascule la table en coinche');
  ok(table.gameId === 'coinche', 'le salon retient le jeu choisi');
  ok(setOptions(table, host4.playerId, { target: 1500, noTrump: true }).ok,
    'et ses réglages à lui, que la belote ne connaît pas');

  for (let seat = 1; seat < 4; seat++) {
    table.seats[seat] = {
      playerId: `bot:co${seat}`, name: `Ordi ${seat}`, avatar: 'av-35', isBot: true,
    };
  }
  startMatch(table);
  ok(table.game !== null, 'la partie de coinche démarre');

  const coincheCode = table.code;
  pauseRoom(table, host4.playerId);
  const row = loadPausedRow(coincheCode);
  ok(row?.game_id === 'coinche', 'le disque retient de quel jeu il s’agit');
  ok(JSON.parse(row!.settings).noTrump === true, 'et les réglages propres à ce jeu');
  ok(row?.seat_count === 4, 'ainsi que la taille de la table');

  destroyRoom(table);
  const revived = wakeRoom(coincheCode);
  ok(revived !== undefined, 'la partie de coinche se recharge');
  ok(revived?.gameId === 'coinche', 'et revient bien en coinche, pas en belote');
  ok(revived?.settings.target === 1500, 'avec son score cible');
  ok(revived?.settings.noTrump === true, 'et son option sans-atout');
  ok(revived?.paused === true, 'en pause, comme toute partie rechargée');
  destroyRoom(revived!);
  deletePausedRow(coincheCode);
}

// ── Un jeu que ce build ne connaît pas ───────────────────────────────────────
// A rollback: a snapshot written by a newer deploy names a game this binary has
// never heard of. It must be REFUSED, not deleted — the row will make sense
// again the moment the newer build is back.
{
  const host3 = identify(undefined, undefined, 'Fabinou', 'cl-03');
  const made3 = createRoom(host3, 'Partie du futur', false);
  if (!made3.ok) throw new Error(made3.error);
  const future = made3.room;
  const futureCode = future.code;
  saveRoom(future);
  destroyRoom(future);
  require('../db').db
    .prepare("UPDATE paused_rooms SET game_id = 'petanque', state = ? WHERE code = ?")
    .run(JSON.stringify({
      code: futureCode, name: 'Partie du futur', isPrivate: false, hostId: host3.playerId,
      phase: 'playing', createdAt: Date.now(), pausedAt: Date.now(),
      seats: [null, null, null, null], gameId: 'petanque', settings: {}, stateVersion: 1,
      state: { whatever: true },
    }), futureCode);

  ok(reviveRoom(futureCode) === null, 'un jeu inconnu de ce build ne se réveille pas');
  ok(
    loadPausedRow(futureCode) !== undefined,
    'mais sa ligne est CONSERVÉE : un rollback ne doit effacer la partie de personne',
  );
  deletePausedRow(futureCode);
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
