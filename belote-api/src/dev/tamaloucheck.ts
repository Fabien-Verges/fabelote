// ── Le tamalou, vérifié isolément ────────────────────────────────────────────
// Le jeu où l'on cherche le total le plus BAS, et où l'on ne voit pas ses
// propres cartes. Les pièges sont donc ailleurs que dans les autres jeux :
// des valeurs à l'envers (le roi rouge vaut zéro, le noir quinze), des pouvoirs
// qui déplacent des cartes sans que personne ne les voie, et une annonce qui
// peut se retourner contre celui qui la fait.
//
//     npm run tamaloucheck

import { Card52, buildDeck52, parseCard, shuffle } from '../games/shared/deck52';
import { powerOf, total, value } from '../games/tamalou/cards';
import {
  Deal, GRID_SIZE, TAMALOU_MAX, WRONG_CALL_PENALTY, applyDiscard, applyDraw, applyPeek,
  applyPowerSwap, applySkipPower, applySnap, applySwap, applyTamalou, createDeal, openPlay,
  topDiscard,
} from '../games/tamalou/deal';
import { applyRound, createMatch } from '../games/tamalou/match';
import { tamalouBot } from '../games/tamalou/bot';
import { randomInt } from 'crypto';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};
const card = (id: string): Card52 => parseCard(id);

/** Un tour neutre : piocher une carte sans pouvoir, et la jeter. */
function lastTurn(deal: Deal, seat: number): void {
  deal.stock.push(card('3H'));
  applyDraw(deal, seat, 'stock');
  applyDiscard(deal, seat, deal.grids.length);
}

console.log('\n── Tamalou ─────────────────────────────────────────────────────\n');

// ── Les valeurs, qui sont à l'envers de partout ailleurs ─────────────────────
ok(value(card('KH')) === 0, 'le roi de cœur ne vaut rien — la meilleure carte du jeu');
ok(value(card('KD')) === 0, 'le roi de carreau non plus');
ok(value(card('KS')) === 15, 'le roi de pique vaut quinze — la pire');
ok(value(card('KC')) === 15, 'le roi de trèfle aussi');
ok(value(card('QH')) === 10 && value(card('JS')) === 10, 'dame et valet valent dix');
ok(value(card('AS')) === 1, 'l’as vaut un');
ok(value(card('TD')) === 10, 'le dix vaut dix');
ok(value(card('7C')) === 7, 'et les autres leur valeur nominale');

{
  const deck = buildDeck52();
  const sum = deck.reduce((s, c) => s + value(c), 0);
  // 4 couleurs × (1+2+…+10) = 220, plus 8 figures à 10, plus deux rois à 15.
  ok(sum === 220 + 80 + 30, `le paquet entier vaut ${sum} points`);
  ok(total([card('KH'), card('KD')]) === 0, 'deux rois rouges font zéro');
}

// ── Les pouvoirs ─────────────────────────────────────────────────────────────
ok(powerOf(card('7S')) === 'peekOwn', 'le 7 regarde une de ses cartes');
ok(powerOf(card('JH')) === 'peekOther', 'le valet regarde chez l’adversaire');
ok(powerOf(card('QD')) === 'blindSwap', 'la dame échange à l’aveugle');
ok(powerOf(card('KS')) === 'peekAndSwap', 'le roi noir regarde puis échange');
ok(powerOf(card('KH')) === null, 'le roi rouge n’a aucun pouvoir');
ok(powerOf(card('5C')) === null, 'ni les petites cartes');

// ── La distribution ──────────────────────────────────────────────────────────
for (const count of [2, 3, 4, 5, 6]) {
  const { deal, reveals } = createDeal(count, 0);
  ok(deal.grids.length === count, `à ${count} : une grille par joueur`);
  ok(deal.grids.every((g) => g.length === GRID_SIZE), `à ${count} : quatre cartes chacun`);
  ok(deal.discard.length === 1, `à ${count} : une carte est retournée pour ouvrir la défausse`);

  const dealt = deal.grids.flat().length + deal.discard.length + deal.stock.length;
  ok(dealt === 52, `à ${count} : les 52 cartes sont quelque part (${dealt})`);
  const unique = new Set([...deal.grids.flat(), ...deal.discard, ...deal.stock].map((c) => c.id));
  ok(unique.size === 52, `à ${count} : aucune carte en double`);

  // Chacun découvre deux cartes, et personne d'autre ne les voit.
  ok(reveals.length === count * 2, `à ${count} : deux révélés par joueur`);
  ok(reveals.every((r) => r.to === r.seat), `à ${count} : chacun ne voit que les siennes`);
}

// ── Piocher et poser ─────────────────────────────────────────────────────────
{
  const { deal } = createDeal(3, 0);
  openPlay(deal);

  ok(!applyDraw(deal, 1, 'stock').ok, 'on ne pioche pas hors de son tour');
  ok(applyDraw(deal, 0, 'stock').ok, 'à son tour, on pioche au talon');
  ok(deal.drawn !== null, 'et l’on tient une carte');
  ok(!applyDraw(deal, 0, 'stock').ok, 'on n’en pioche pas deux');

  const before = deal.grids[0][2];
  ok(applySwap(deal, 0, 2, 3).ok, 'on remplace une de ses cartes');
  ok(topDiscard(deal)?.id === before.id, 'l’ancienne part à la défausse');
  ok(deal.drawn === null, 'et la main est vide');
  ok(deal.turn === 1, 'le tour passe au suivant');
}

{
  // Une carte prise à la défausse doit être posée : on l'a réclamée.
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  applyDraw(deal, 0, 'discard');
  ok(!applyDiscard(deal, 0, 3).ok, 'une carte prise à la défausse ne se rejette pas');
  ok(applySwap(deal, 0, 0, 3).ok, 'elle doit remplacer une des siennes');
}

// ── Les pouvoirs, en situation ───────────────────────────────────────────────
{
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  // On force un valet au sommet du talon pour déclencher « regarder chez l'autre ».
  deal.stock.push(card('JH'));
  applyDraw(deal, 0, 'stock');
  const res = applyDiscard(deal, 0, 3);
  ok(res.ok, 'on jette la carte piochée');
  ok(deal.phase === 'power' && deal.power === 'peekOther', 'et le pouvoir du valet se déclenche');

  ok(!applyPeek(deal, 0, 0, 1, 3).ok, 'le valet ne regarde pas ses propres cartes');
  const peek = applyPeek(deal, 0, 1, 2, 3);
  ok(peek.ok, 'il regarde une carte adverse');
  ok(peek.ok && peek.reveals?.length === 1, 'ce qui produit un révélé');
  ok(peek.ok && peek.reveals![0].to === 0, 'adressé au seul joueur qui regarde');
  ok(deal.phase === 'playing', 'et le tour se termine');
}

{
  // Le roi noir : regarder, PUIS échanger la carte qu'on a vue.
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  deal.stock.push(card('KS'));
  applyDraw(deal, 0, 'stock');
  applyDiscard(deal, 0, 3);
  ok(deal.power === 'peekAndSwap', 'le roi noir libère son pouvoir');

  ok(!applyPowerSwap(deal, 0, 1, 0, 0, 3).ok, 'il faut regarder avant d’échanger');
  applyPeek(deal, 0, 1, 3, 3);
  ok(deal.phase === 'power', 'après avoir regardé, le pouvoir n’est pas fini');
  ok(!applyPowerSwap(deal, 0, 1, 0, 0, 3).ok, 'et l’on n’échange que la carte vue');

  const his = deal.grids[1][3];
  const mine = deal.grids[0][1];
  ok(applyPowerSwap(deal, 0, 1, 3, 1, 3).ok, 'l’échange passe sur la bonne carte');
  ok(deal.grids[0][1].id === his.id && deal.grids[1][3].id === mine.id, 'les cartes ont changé de main');
  ok(deal.phase === 'playing', 'et le tour se termine');
}

{
  // Un pouvoir est une option : on peut y renoncer.
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  deal.stock.push(card('7D'));
  applyDraw(deal, 0, 'stock');
  applyDiscard(deal, 0, 3);
  ok(deal.power === 'peekOwn', 'le 7 libère son pouvoir');
  ok(applySkipPower(deal, 0, 3).ok, 'on peut y renoncer');
  ok(deal.phase === 'playing' && deal.turn === 1, 'et le tour passe');
}

// ── La mémoire d'un échange à l'aveugle ──────────────────────────────────────
{
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  deal.stock.push(card('QC'));
  applyDraw(deal, 0, 'stock');
  applyDiscard(deal, 0, 3);
  // Le joueur 0 connaît ses emplacements 0 et 1 au départ.
  ok(deal.memory[0][1] !== null, 'avant l’échange, l’emplacement est connu');
  applyPowerSwap(deal, 0, 1, 0, 1, 3);
  ok(deal.memory[0][1] === null, 'après un échange à l’aveugle, on ne sait plus ce qu’on a');
  ok(deal.memory[1][0] === null, 'et celui d’en face non plus');
}

// ── Crier « Tamalou » ────────────────────────────────────────────────────────
{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  ok(applyTamalou(deal, 0, 4).ok, 'on peut crier au début de son tour');
  ok(deal.tamalouBy === 0, 'et l’annonce est retenue');
  ok(deal.turnsLeft === 3, 'les trois autres ont un dernier tour, et un seul');
  ok(!applyTamalou(deal, 1, 4).ok, 'on ne crie pas deux fois');
}

{
  // Une annonce juste : le crieur est SEUL au plus bas.
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  deal.grids[0] = [card('KH'), card('KD'), card('AS'), card('2C')];  // 0+0+1+2 = 3
  deal.grids[1] = [card('KS'), card('QH'), card('TD'), card('9C')];  // 15+10+10+9 = 44
  deal.grids[2] = [card('8S'), card('8H'), card('8D'), card('8C')];  // 32
  applyTamalou(deal, 0, 3);
  // Les deux autres passent leur dernier tour. On leur met une carte SANS
  // pouvoir sous la main : une dame tirée au hasard ouvrirait une phase de
  // pouvoir et le test mesurerait autre chose que ce qu'il croit.
  lastTurn(deal, 1); lastTurn(deal, 2);

  const s = deal.score!;
  ok(deal.phase === 'scored', 'après le dernier tour, on compte');
  ok(s.totals[0] === 3, `le crieur totalise 3 (${s.totals[0]})`);
  ok(s.tamalouRight, 'l’annonce était juste');
  ok(s.awarded[0] === 0, 'il ne marque rien');
  ok(s.awarded[1] === s.totals[1] && s.awarded[2] === s.totals[2], 'les autres marquent leur total');
}

{
  // Une annonce ratée : quelqu'un fait mieux.
  const { deal } = createDeal(3, 0);
  openPlay(deal);
  deal.grids[0] = [card('5S'), card('5H'), card('5D'), card('5C')];  // 20
  deal.grids[1] = [card('KH'), card('KD'), card('AS'), card('AH')];  // 2
  deal.grids[2] = [card('8S'), card('8H'), card('8D'), card('8C')];  // 32
  applyTamalou(deal, 0, 3);
  lastTurn(deal, 1); lastTurn(deal, 2);

  const s = deal.score!;
  ok(!s.tamalouRight, 'l’annonce était fausse');
  ok(s.awarded[0] === s.totals[0] + WRONG_CALL_PENALTY,
    `le crieur paie son total plus ${WRONG_CALL_PENALTY} (${s.awarded[0]})`);
  ok(s.awarded[1] === 0, 'et celui qui était vraiment au plus bas ne marque rien');
}

ok(TAMALOU_MAX === 7, 'on annonce à sept points ou moins');

// ── Le match : le plus BAS gagne ─────────────────────────────────────────────
{
  const match = createMatch(50, 3, 0);
  applyRound(match, [10, 30, 20], [10, 30, 20], null, false);
  ok(!match.finished, 'sous le plafond, on continue');
  ok(match.first === 1, 'et c’est au suivant d’ouvrir');

  applyRound(match, [5, 25, 5], [5, 25, 5], null, false);
  ok(match.scores[1] === 55, 'le siège 1 franchit le plafond');
  ok(match.finished, 'la partie s’arrête');
  ok(match.winner === 0, 'et c’est le plus BAS total qui gagne, pas celui qui a fini');
}

// ── Des manches entières, jouées par les bots ────────────────────────────────
{
  const bot = tamalouBot();
  let rounds = 0, stuck = 0, moves = 0, calls = 0, bad = 0;

  for (const count of [2, 3, 4, 5, 6]) {
    for (let n = 0; n < 200; n++) {
      const { deal } = createDeal(count, randomInt(count));
      openPlay(deal);

      let guard = 0;
      while ((deal.phase as string) !== 'scored' && guard++ < 3000) {
        const seat = deal.turn;
        const memory = deal.memory[seat];

        if (deal.phase === 'power') {
          const aim = bot.aim(memory, deal.power!, count, seat);
          const r = !aim
            ? applySkipPower(deal, seat, count)
            : deal.power === 'blindSwap'
              ? applyPowerSwap(deal, seat, aim.target, aim.index, 0, count)
              : deal.power === 'peekAndSwap' && deal.powerSeen
                ? applyPowerSwap(deal, seat, deal.powerSeen.seat, deal.powerSeen.index, 0, count)
                : applyPeek(deal, seat, aim.target, aim.index, count);
          if (!r.ok) { applySkipPower(deal, seat, count); }
          continue;
        }

        if (deal.drawn === null) {
          if (deal.tamalouBy === null && bot.callTamalou(memory)) {
            const r = applyTamalou(deal, seat, count);
            if (r.ok) { calls++; continue; }
          }
          const r = applyDraw(deal, seat, bot.draw(memory, topDiscard(deal)));
          if (!r.ok) { stuck++; break; }
          continue;
        }

        const slot = bot.place(memory, deal.drawn, deal.drawnFrom === 'discard');
        const r = slot === null
          ? applyDiscard(deal, seat, count)
          : applySwap(deal, seat, slot, count);
        if (!r.ok) { stuck++; break; }
        moves++;
      }

      if ((deal.phase as string) !== 'scored') { stuck++; continue; }
      rounds++;

      // Les cartes ne se perdent ni ne se dupliquent, quoi qu'il arrive.
      const all = [...deal.grids.flat(), ...deal.discard, ...deal.stock, ...(deal.drawn ? [deal.drawn] : [])];
      if (all.length !== 52 || new Set(all.map((c) => c.id)).size !== 52) bad++;
      // Le total compté est bien celui des grilles.
      if (deal.score!.totals.some((t, s) => t !== total(deal.grids[s]))) bad++;
    }
  }

  console.log(`  ${rounds} manches menées à terme · ${moves} coups · ${calls} annonces`);
  ok(stuck === 0, `aucune manche bloquée (${stuck})`);
  ok(rounds === 1000, `toutes les manches se terminent (${rounds}/1000)`);
  ok(calls > 0, `les bots osent annoncer (${calls})`);
  ok(bad === 0, `les 52 cartes sont toujours là, et les totaux justes (${bad})`);
}

// ── LE TIR ───────────────────────────────────────────────────────────────────
// À SON TOUR et avant d'avoir pioché : poser sur la défausse une carte du même
// rang que son dessus, prise dans son propre carré. Juste : une carte de moins.
// Faux : la carte revient, et le talon en ajoute une.
{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  deal.grids[2] = [card('6H'), card('9S'), card('KH'), card('2C')];
  deal.memory[2] = [null, null, null, null];
  deal.discard = [card('6D')];
  deal.turn = 2;

  const r = applySnap(deal, 2, 0, 4);
  ok(r.ok, 'on tire au début de son tour');
  ok(deal.grids[2].length === 3, 'la carte part : il en reste trois');
  ok(topDiscard(deal)?.id === '6H', 'et elle est sur la défausse, face en l’air');
  ok(deal.grids[2][0].id === '9S', 'les suivantes se décalent');
  ok(deal.memory[2].length === 3, 'sa mémoire se décale avec elles');
  ok(deal.turn === 2, 'le tour ne passe pas pour autant : on joue ensuite');
}

// ── Et personne d'autre ──────────────────────────────────────────────────────
// Le tir n'est pas une course : c'est une décision de celui qui a la main.
{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  deal.grids[2] = [card('6H'), card('9S'), card('KH'), card('2C')];
  deal.memory[2] = [null, null, null, null];
  deal.discard = [card('6D')];
  deal.turn = 0;

  ok(!applySnap(deal, 2, 0, 4).ok, 'un joueur dont ce n’est pas le tour ne tire pas');
  ok(deal.grids[2].length === 4, 'et sa grille n’a pas bougé');

  deal.turn = 2;
  deal.stock.push(card('3H'));
  applyDraw(deal, 2, 'stock');
  ok(!applySnap(deal, 2, 0, 4).ok, 'ni celui qui tient déjà une carte : il doit la placer');
}

{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  deal.grids[1] = [card('8H'), card('9S'), card('KH'), card('2C')];
  deal.memory[1] = [null, null, null, null];
  deal.discard = [card('6D')];
  deal.stock = [card('TS')];
  deal.turn = 1;

  const r = applySnap(deal, 1, 0, 4);
  ok(r.ok, 'un tir manqué n’est pas une action illégale : c’est un pari perdu');
  ok(deal.grids[1].length === 5, 'et il coûte une cinquième carte');
  ok(deal.grids[1][0].id === '8H', 'la carte tentée revient à sa place');
  ok(deal.grids[1][4].id === 'TS', 'la punition vient du talon');
  ok(deal.memory[1][0]?.id === '8H', 'il sait maintenant ce qu’il a tenté');
  ok(deal.memory[1][4] === null, 'et ignore ce qu’on vient de lui donner');
  ok(topDiscard(deal)?.id === '6D', 'la défausse n’a pas changé de dessus');
}

{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  deal.grids[0] = [card('6H')];
  deal.memory[0] = [null];
  deal.discard = [card('6D')];
  deal.turn = 0;

  const r = applySnap(deal, 0, 0, 4);
  ok(r.ok && deal.grids[0].length === 0, 'la dernière carte peut partir aussi');
  ok(deal.phase === 'scored', 'et une grille vide met fin à la manche sur-le-champ');
}

{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  deal.grids[0] = [card('8H'), card('9S'), card('KH'), card('2C')];
  deal.discard = [card('6D')];
  deal.stock = [];
  deal.turn = 0;
  const r = applySnap(deal, 0, 0, 4);
  ok(r.ok && deal.grids[0].length === 4,
     'talon vide : le tir manqué ne coûte rien, faute de carte à donner');

  deal.discard = [];
  ok(!applySnap(deal, 0, 0, 4).ok, 'sans défausse, il n’y a rien à viser');
  deal.discard = [card('6D')];
  ok(!applySnap(deal, 0, 9, 4).ok, 'ni d’emplacement au-delà de sa grille');
  deal.phase = 'power';
  ok(!applySnap(deal, 0, 0, 4).ok, 'et l’on ne tire pas pendant un pouvoir');
}

// ── Ce que le tir change au reste ────────────────────────────────────────────
// Une grille plus courte ou plus longue doit rester jouable : c'est là que les
// index se seraient trompés de carte.
{
  const { deal } = createDeal(4, 0);
  openPlay(deal);
  deal.grids[0] = [card('6H'), card('9S'), card('KH'), card('2C')];
  deal.memory[0] = [null, null, null, null];
  deal.discard = [card('6D')];
  deal.turn = 0;
  applySnap(deal, 0, 0, 4);                        // il ne lui reste que trois cartes

  deal.stock.push(card('3H'));
  ok(applyDraw(deal, 0, 'stock').ok, 'il pioche normalement avec trois cartes');
  ok(applySwap(deal, 0, 2, 4).ok, 'et remplace la dernière');
  ok(!applySwap(deal, 0, 3, 4).ok, 'mais pas une quatrième qui n’existe plus');
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
