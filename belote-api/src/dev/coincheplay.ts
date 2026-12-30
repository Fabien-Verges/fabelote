// ── Auto-affrontement des bots de coinche ────────────────────────────────────
// Sur le modèle de botplay.ts : on fait jouer la table contre elle-même sur
// beaucoup de donnes, on imprime la distribution des issues, et on compte des
// « coups absurdes » qui doivent rester à zéro.
//
// La distribution est là pour être LUE, pas pour passer : un bot qui remplit
// 100 % de ses contrats est un bot qui n'annonce jamais rien. Les compteurs
// d'absurdité, eux, sont des assertions.
//
//     npm run coincheplay

import { Card, buildDeck32, shuffle } from '../games/shared/deck32';
import { Atout, isTrump, value } from '../games/coinche/cards';
import { currentWinner } from '../games/coinche/rules';
import {
  Deal, afterTrick, applyBid, applyPlay, createDeal, legalFor, openBidding,
} from '../games/coinche/deal';
import { CAPOT_VALUE } from '../games/coinche/scoring';
import { coincheBot } from '../games/coinche/bot';
import { randomInt } from 'crypto';

const DEALS = Number(process.env.DEALS ?? 5000);
const NO_TRUMP = process.env.NO_TRUMP !== '0';

const bot = coincheBot();

const tally = {
  redeals: 0,
  contracts: 0,
  made: 0,
  down: 0,
  capots: 0,
  coinches: 0,
  contractSum: 0,
  byAtout: new Map<string, number>(),
};

/** Ce qui ne doit JAMAIS arriver. Un compteur non nul fait échouer le bench. */
const absurd = {
  'carte de valeur jetée alors qu’une carte sans valeur était jouable': 0,
  'surenchère par-dessus son propre partenaire': 0,
  'coup illégal accepté': 0,
};

/**
 * Ce qui doit rester RARE sans devoir disparaître. Prendre à la couleur sans le
 * valet ni le neuf ressemble à une bêtise, et c'en serait une systématiquement ;
 * mais « AC TC KC QC 8C AD QD 8D » — cinq trèfles menés par as-dix-roi-dame — est
 * une prise à 90 parfaitement défendable. Mesuré à 0,14 % : c'est le cas
 * légitime, pas un défaut. Un seuil, donc, plutôt qu'un zéro.
 */
const watched: Record<string, { count: number; max: number }> = {
  'contrat à la couleur pris sans valet ni neuf d’atout': { count: 0, max: 0.02 },
};

for (let n = 0; n < DEALS; n++) {
  const { deal } = createDeal(randomInt(4), shuffle(buildDeck32()), null);
  openBidding(deal);

  // ── Les enchères ──────────────────────────────────────────────────────────
  let guard = 0;
  while (phaseOf(deal) === 'bidding' && guard++ < 40) {
    const seat = deal.turn;
    const takerBefore = deal.taker;

    if (deal.awaitingSurcoinche) { applyBid(deal, seat, 'pass'); continue; }

    const ctx = {
      hand: deal.hands[seat],
      contract: deal.contract,
      taker: deal.taker,
      seat,
      noTrump: NO_TRUMP,
    };

    if (deal.contract !== null && deal.atout !== null && deal.multiplier === 1
        && deal.taker !== null && seat % 2 !== deal.taker % 2
        && bot.shouldCoinche({ ...ctx, contract: deal.contract, atout: deal.atout })) {
      applyBid(deal, seat, 'coinche');
      tally.coinches++;
      continue;
    }

    const choice = bot.chooseBid(ctx);
    if (choice.action === 'bid') {
      if (takerBefore !== null && takerBefore % 2 === seat % 2) {
        absurd['surenchère par-dessus son propre partenaire']++;
      }
      const r = applyBid(deal, seat, 'bid', choice.value, choice.atout);
      if (!r.ok) absurd['coup illégal accepté']++;
    } else {
      applyBid(deal, seat, 'pass');
    }
  }

  if (phaseOf(deal) !== 'playing') { tally.redeals++; continue; }

  const atout = deal.atout!;
  tally.contracts++;
  tally.contractSum += deal.contract!;
  tally.byAtout.set(String(atout), (tally.byAtout.get(String(atout)) ?? 0) + 1);

  // Prendre à la couleur sans le valet ni le neuf, c'est annoncer sur du vent.
  if (atout !== 'NT' && atout !== 'AT') {
    const trumps = deal.originalHands[deal.taker!].filter((c) => c.suit === atout);
    if (!trumps.some((c) => c.rank === 'J' || c.rank === '9')) {
      watched['contrat à la couleur pris sans valet ni neuf d’atout'].count++;
    }
  }

  // ── Le jeu ────────────────────────────────────────────────────────────────
  guard = 0;
  while (guard++ < 200) {
    const phase = phaseOf(deal);
    if (phase === 'trickEnd') { afterTrick(deal); continue; }
    if (phase !== 'playing') break;

    const seat  = deal.turn;
    const legal = legalFor(deal, seat);
    if (legal.length === 0) break;

    const card = bot.chooseCard({
      hand: deal.hands[seat],
      legal,
      trick: deal.trick,
      atout,
      seat,
      taker: deal.taker!,
      trickNumber: deal.tricks.length,
    });

    // Jeter un as ou un dix quand on est ni maître ni couvert par son
    // partenaire, ALORS qu'une carte sans valeur était jouable, c'est offrir
    // des points pour rien.
    if (deal.trick.cards.length > 0 && value(card, atout) >= 10) {
      const master = currentWinner(deal.trick, atout);
      const partnerMaster = master.seat % 2 === seat % 2;
      const canWin = legal.some((c) => beats(c, master.card, deal.trick.cards[0].card.suit, atout));
      const hadFree = legal.some((c) => value(c, atout) === 0);
      if (!partnerMaster && !canWin && hadFree) {
        absurd['carte de valeur jetée alors qu’une carte sans valeur était jouable']++;
      }
    }

    const r = applyPlay(deal, seat, card.id);
    if (!r.ok) { absurd['coup illégal accepté']++; break; }
  }

  if (deal.score) {
    if (deal.score.outcome === 'made') tally.made++; else tally.down++;
    if (deal.score.capot) tally.capots++;
  }
}

function phaseOf(d: Deal): string { return d.phase as string; }

function beats(card: Card, best: Card, led: string, atout: Atout): boolean {
  const { strength } = require('../games/coinche/cards');
  if (atout === 'NT' || atout === 'AT') {
    if (card.suit !== led) return false;
    return strength(card, atout) > strength(best, atout);
  }
  const ct = card.suit === atout;
  const bt = best.suit === atout;
  if (ct && !bt) return true;
  if (!ct && bt) return false;
  if (!ct && card.suit !== led) return false;
  return strength(card, atout) > strength(best, atout);
}

// ── Rapport ──────────────────────────────────────────────────────────────────

const pct = (n: number, d: number) => d === 0 ? '—' : `${((n / d) * 100).toFixed(1)} %`;

console.log(`\n── Auto-affrontement des bots de coinche (${DEALS} donnes) ─────\n`);
console.log(`  redonnes            ${pct(tally.redeals, DEALS)}`);
console.log(`  contrats joués      ${tally.contracts}`);
console.log(`    remplis           ${pct(tally.made, tally.contracts)}`);
console.log(`    chutés            ${pct(tally.down, tally.contracts)}`);
console.log(`    capots            ${pct(tally.capots, tally.contracts)}`);
console.log(`  coinches            ${tally.coinches}`);
console.log(`  contrat moyen       ${tally.contracts ? (tally.contractSum / tally.contracts).toFixed(1) : '—'}`);
console.log('  répartition         ' + [...tally.byAtout.entries()]
  .sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('   '));

console.log('\n  Coups absurdes (doivent rester à zéro) :');
let bad = 0;
for (const [label, count] of Object.entries(absurd)) {
  console.log(`    ${label.padEnd(62)} : ${count}`);
  bad += count;
}

console.log('\n  Sous surveillance (rares, pas interdits) :');
for (const [label, { count, max }] of Object.entries(watched)) {
  const rate = tally.contracts ? count / tally.contracts : 0;
  const over = rate > max;
  console.log(`    ${label.padEnd(62)} : ${count} (${(rate * 100).toFixed(2)} %, plafond ${(max * 100).toFixed(0)} %)`);
  if (over) bad++;
}

// Un bot qui ne prend jamais rien passerait tous les compteurs d'absurdité.
if (tally.contracts < DEALS * 0.5) {
  console.log(`\n  ✗ trop peu de contrats pris (${tally.contracts}/${DEALS}) : le bot n’ose rien`);
  bad++;
}
if (tally.made === 0 || tally.down === 0) {
  console.log('\n  ✗ le bot remplit tout ou chute tout : l’annonce ne veut rien dire');
  bad++;
}

console.log('');
process.exit(bad === 0 ? 0 : 1);
