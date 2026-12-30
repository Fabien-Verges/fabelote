// ── Le récapitulatif attend la table ────────────────────────────────────────
// Entre deux donnes, il n'y a plus de compte à rebours : le récapitulatif reste
// à l'écran tant que tous les joueurs présents n'ont pas dit d'enchaîner. C'est
// confortable, et c'est fragile — il n'existe plus de minuterie pour rattraper
// une table qui n'appuie jamais. Ce banc vérifie les deux moitiés de la règle :
// que rien n'avance tout seul, et que le dernier joueur qu'on attendait peut
// partir sans laisser les autres devant un score qui ne s'efface plus.
//
//   npx ts-node src/dev/recapcheck.ts

import { createRoom, destroyRoom, pendingSeats } from '../rooms';
import { consensusIfDeserted, gameCtx, setBroadcast, startMatch } from '../engine';
import { attachSocket, detachSocket, identify } from '../players';
import { moduleById } from '../games';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

setBroadcast(() => {});

console.log('\n── Le récapitulatif attend la table ────────────────────────────\n');

const alice = identify(undefined, undefined, 'Alice', 'cl-01');
const bob   = identify(undefined, undefined, 'Bob', 'cl-02');
attachSocket(alice, 'sock:alice');
attachSocket(bob, 'sock:bob');

const made = createRoom(alice, 'Table du récap', false);
if (!made.ok) throw new Error(made.error);
const room = made.room;
room.settings = { target: 1000 };   // assez haut pour que la donne ne finisse pas la partie

// Quatre bots pour que la donne se joue vite. Les deux humains s'assoient au
// récapitulatif : c'est le seul moment que ce banc regarde.
for (let seat = 0; seat < 4; seat++) {
  room.seats[seat] = { playerId: `bot:${seat}`, name: 'Ordi', avatar: `av-3${seat}`, isBot: true };
}

const atRecap = () => moduleById(room.gameId).awaitsConsent(gameCtx(room));
const phaseOf = () => (room.game as { deal?: { phase?: string } } | null)?.deal?.phase ?? null;

async function playToRecap(limitMs = 120_000): Promise<boolean> {
  const t0 = Date.now();
  while (!atRecap()) {
    if (Date.now() - t0 > limitMs) return false;
    await sleep(20);
  }
  return true;
}

void (async () => {
  startMatch(room);
  ok(await playToRecap(), 'une donne se joue jusqu’au comptage');

  // ── Rien n'avance tout seul ────────────────────────────────────────────────
  ok(room.clock.phaseDeadline === null, 'aucune échéance de phase n’est armée sur le récap');
  ok(room.phaseTimer === null, 'aucune minuterie ne tourne derrière le récap');
  await sleep(3000);
  ok(atRecap() && phaseOf() === 'scored', 'trois secondes plus tard, le récap est toujours là');

  // ── Ce sont les joueurs qui l'effacent ─────────────────────────────────────
  room.seats[0] = { playerId: alice.playerId, name: 'Alice', avatar: 'cl-01', isBot: false };
  room.seats[1] = { playerId: bob.playerId, name: 'Bob', avatar: 'cl-02', isBot: false };

  ok(pendingSeats(room).length === 2, 'on attend les deux humains, pas les bots');

  room.ready.add(alice.playerId);
  ok(pendingSeats(room).length === 1, 'Alice a validé, on attend encore Bob');
  consensusIfDeserted(room);
  ok(atRecap(), 'et rien ne bouge tant que Bob est là');

  // ── Le dernier attendu s'en va ─────────────────────────────────────────────
  // Sans ce rattrapage, Alice resterait devant un score que plus personne ne
  // peut congédier : le bouton n'a plus de second doigt pour le presser.
  detachSocket('sock:bob');
  ok(pendingSeats(room).length === 0, 'Bob déconnecté, il n’est plus attendu');
  consensusIfDeserted(room);
  ok(!atRecap() && phaseOf() !== 'scored', 'la donne suivante part sans lui');

  // ── Mais une table déserte ne joue pas toute seule ─────────────────────────
  // Personne n'a validé : il n'y a rien à rattraper, et enchaîner les donnes
  // dans une pièce vide ne rendrait service à personne.
  ok(await playToRecap(), 'la donne suivante se joue à son tour');
  detachSocket('sock:alice');
  room.ready.clear();
  ok(pendingSeats(room).length === 0, 'plus personne de connecté à la table');
  consensusIfDeserted(room);
  ok(atRecap(), 'le récap reste : celui qui revient le lira');

  destroyRoom(room);

  console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
  process.exit(fail === 0 ? 0 : 1);
})();
