// ── Fin de partie : revanche, retour au salon, changement de réglages ────────
// La fin de partie est le seul endroit du jeu où deux joueurs d'une même table
// regardent des écrans différents : le tableau final reste pour qui le lit, et
// qui veut revient au salon. Ce petit banc vérifie la machine à états qui rend
// ça possible, sans réseau — les modules seuls.
//
//   npx ts-node src/dev/rematchcheck.ts

import {
  addBot, createRoom, moveSeat, pauseRoom, removeBot, returnToLobby, setOptions,
  sitBackAtTable, stepAwayFromGame, viewLobby,
} from '../rooms';
import { identify } from '../players';
import { belote } from './belotestate';
import { startMatch } from '../engine';
import { roomViewFor } from '../view';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

/** Lit la phase sans que TypeScript la fige sur la dernière valeur assignée. */
const phaseOf = (room: { phase: string }): string => room.phase;

console.log('\n── Fin de partie : revanche et retour au salon ──────────────────\n');

// Une identité neuve par table : createRoom limite le nombre de salons qu'un
// même joueur ouvre à la minute, et c'est le banc qui se ferait jeter.
let n = 0;
function table() {
  const host    = identify(undefined, undefined, `Fabinou ${++n}`, 'cl-03');
  const josette = identify(undefined, undefined, `Josette ${n}`, 'sp-07');

  const made = createRoom(host, 'Partie du test', false);
  if (!made.ok) throw new Error(made.error);
  const room = made.room;
  room.seats[1] = { playerId: 'bot:a', name: 'Ordi Gaston', avatar: 'av-35', isBot: true };
  room.seats[2] = { playerId: josette.playerId, name: josette.name, avatar: 'sp-07', isBot: false };
  room.seats[3] = { playerId: 'bot:c', name: 'Ordi Marcel', avatar: 'av-33', isBot: true };
  startMatch(room);
  // Le moteur pose lui-même `finished` quand la cible est atteinte ; ici on y
  // saute directement, c'est l'état qui nous intéresse et pas le chemin.
  room.phase = 'finished';
  return { room, host, josette };
}

// ── Le retour au salon ne bouge que celui qui le demande ─────────────────────
{
  const { room, host, josette } = table();
  ok(!viewLobby(room, 'inconnu', true).ok, 'un non-joueur ne peut pas revenir au salon');

  ok(viewLobby(room, host.playerId, true).ok, 'l’hôte revient au salon');
  ok(room.phase === 'finished', 'la partie reste terminée pour la table');
  ok(belote(room).match !== null, 'le tableau final est toujours là');
  ok(roomViewFor(room, host.playerId).youAreAtLobby, 'lui voit le salon');
  ok(!roomViewFor(room, josette.playerId).youAreAtLobby, 'elle voit toujours le score');

  ok(viewLobby(room, host.playerId, false).ok, 'et il peut revoir le score');
  ok(!roomViewFor(room, host.playerId).youAreAtLobby, 'le retour en arrière marche');
}

// ── Les votes de revanche voyagent jusqu'au salon ────────────────────────────
{
  const { room, host, josette } = table();
  viewLobby(room, host.playerId, true);
  room.ready.add(josette.playerId);            // elle vote depuis le tableau
  ok(roomViewFor(room, host.playerId).rematchVotes.includes(2),
    'le vote de Josette est visible depuis le salon');
  room.ready.add(host.playerId);               // il vote depuis le salon
  ok(roomViewFor(room, josette.playerId).rematchVotes.length === 2,
    'et le sien remonte au tableau final');

  startMatch(room);
  ok(room.atLobby.size === 0, 'une nouvelle partie remet tout le monde à table');
}

// ── Changer les réglages transforme la revanche en nouvelle partie ───────────
type Table = ReturnType<typeof table>;
for (const [label, change] of [
  ['déplacer un joueur', (t: Table) => moveSeat(t.room, t.host.playerId, 0, 1)],
  ['changer la cible',   (t: Table) => setOptions(t.room, t.host.playerId, { target: 500 })],
  ['retirer un bot',     (t: Table) => removeBot(t.room, t.host.playerId, 1)],
] as const) {
  const seat = table();
  const { room, host, josette } = seat;
  viewLobby(room, host.playerId, true);
  room.ready.add(josette.playerId);

  const result = change(seat);
  ok(result.ok, `${label} : accepté sur une partie terminée`);
  ok(room.phase === 'lobby', `${label} : le salon redevient un salon`);
  ok(room.game === null, `${label} : le tableau final est effacé`);
  ok(room.ready.size === 0, `${label} : les votes de revanche partent avec`);
  ok(room.atLobby.size === 0, `${label} : et tout le monde est ramené au salon`);
  ok(!roomViewFor(room, josette.playerId).youAreAtLobby,
    `${label} : plus personne n’est marqué « au salon »`);
}

// ── Un bot ajouté sur un siège libre compte aussi comme un réglage ───────────
{
  const { room, host, josette } = table();
  removeBot(room, host.playerId, 3);           // ceci termine déjà la partie
  room.phase = 'finished';                     // on la remet pour tester l'ajout
  ok(addBot(room, host.playerId, 3).ok, 'ajouter un bot : accepté');
  ok(phaseOf(room) === 'lobby', 'ajouter un bot : le salon redevient un salon');
}

// ── Rien de tout ça n'est possible pendant une partie ────────────────────────
{
  const { room, host, josette } = table();
  room.phase = 'playing';
  ok(!moveSeat(room, host.playerId, 0, 1).ok, 'on ne déplace personne en pleine partie');
  ok(!setOptions(room, host.playerId, { target: 500 }).ok, 'ni ne change la cible');
  ok(!viewLobby(room, host.playerId, true).ok, 'ni ne revient au salon');
}

// ── Quitter la partie sans quitter le salon ─────────────────────────────────
// Le geste que les six tapis proposent maintenant : on sort de la donne, pas de
// la table. Un remplaçant prend la main — le siège ne peut pas être vidé, les
// autres ont une donne à finir — et il rend la main au retour.
{
  const { room, josette } = table();
  room.phase = 'playing';

  ok(stepAwayFromGame(room, josette.playerId).ok, 'un joueur quitte la donne en cours');
  ok(room.seats[2]!.isBot && room.seats[2]!.standIn === true,
     'un REMPLAÇANT tient sa chaise, pas un bot de plus');
  ok(room.seats[2]!.playerId === josette.playerId, 'et la chaise reste la sienne');
  ok(room.atLobby.has(josette.playerId), 'elle regarde l’écran d’attente');
  ok(roomViewFor(room, josette.playerId).youAreAtLobby, 'ce que sa vue de salon dit');
  ok(roomViewFor(room, josette.playerId).seats[2]!.standIn === true,
     'et le siège s’annonce comme tenu par un remplaçant');

  // Les autres n'ont pas bougé d'un pouce.
  ok(phaseOf(room) === 'playing', 'la partie continue');
  ok(!roomViewFor(room, room.hostId).youAreAtLobby, 'les autres restent à la table');

  ok(sitBackAtTable(room, josette).ok, 'elle se rassied');
  ok(!room.seats[2]!.isBot, 'le remplaçant rend la main');
  ok(room.seats[2]!.name === josette.name, 'sous son nom');
  ok(!room.atLobby.has(josette.playerId), 'et elle n’est plus sur l’écran d’attente');
}

// ── Le dernier humain qui s'en va emmène la donne avec lui ──────────────────
// « Les autres continuent » suppose qu'il reste des autres. Seul contre trois
// ordinateurs, quitter la partie laissait quatre bots la jouer pour personne, et
// offrait au partant de « revenir à la table » d'une donne que rien n'attendait.
{
  const { room, host, josette } = table();
  room.phase = 'playing';

  // Josette s'en va d'abord : il reste un humain, la donne continue.
  ok(stepAwayFromGame(room, josette.playerId).ok, 'la première quitte la donne');
  ok(phaseOf(room) === 'playing', 'il reste quelqu’un : la partie continue');
  ok(room.seats[2]!.standIn === true, 'et un remplaçant tient sa chaise');

  // L'hôte est le dernier : sa sortie ferme la table.
  ok(stepAwayFromGame(room, host.playerId).ok, 'le dernier humain quitte la donne');
  ok(phaseOf(room) === 'lobby', 'la partie s’arrête : personne ne la regardait plus');
  ok(!room.paused, 'et elle ne se met PAS en pause : personne ne la reprendra');
  ok(room.game === null, 'la donne est bien partie');
  ok(!roomViewFor(room, host.playerId).youAreAtLobby,
     'plus d’encart « la partie continue sans vous »');
  // Les chaises ne changent pas de main : un remplaçant garde le playerId de
  // celui qu'il couvrait, et `returnToLobby` les rend à qui est encore là.
  ok(room.seats.every((s) => s !== null), 'personne n’a perdu sa place');
  ok(room.seats[2]!.playerId === josette.playerId, 'la chaise reste la sienne');
}

// ── La pause, elle, reste la pause ──────────────────────────────────────────
// Le même joueur seul avec des bots : ce bouton-là garde la donne, justement
// parce qu'il dit qu'on veut la reprendre.
{
  const { room, host, josette } = table();
  room.phase = 'playing';
  room.seats[2] = { playerId: 'bot:b', name: 'Ordi Lucette', avatar: 'av-34', isBot: true };

  ok(pauseRoom(room, host.playerId).ok, 'seul contre trois ordinateurs, on met en pause');
  ok(room.paused, 'la partie est en pause');
  ok(phaseOf(room) === 'playing', 'et la donne est gardée, pas jetée');
  void josette;
}

// ── On ne quitte pas une donne qui n'existe pas ─────────────────────────────
{
  const { room, host } = table();
  ok(!stepAwayFromGame(room, host.playerId).ok, 'pas de donne en cours : rien à quitter');
  room.phase = 'playing';
  ok(!stepAwayFromGame(room, 'inconnu').ok, 'et qui n’est pas à cette table non plus');
}

// ── Le retour au salon de l'hôte, lui, efface bien tout ──────────────────────
{
  const { room, host, josette } = table();
  viewLobby(room, josette.playerId, true);
  returnToLobby(room);
  ok(room.phase === 'lobby' && room.game === null, 'returnToLobby remet la table à zéro');
  ok(room.atLobby.size === 0, 'et vide les écrans en attente');
}

console.log(`\n  ${pass} assertions · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
