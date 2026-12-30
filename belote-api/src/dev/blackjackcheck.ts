// ── Le blackjack, vérifié isolément ──────────────────────────────────────────
// Trois choses, par ordre d'importance :
//
//   l'argent      la banque et les joueurs s'échangent des jetons, elles n'en
//                 créent pas : chaque solde doit s'expliquer par ses mises ;
//   les règles    chaque action, permise et refusée, sur des mains posées ;
//   l'avantage    la stratégie de base jouée sur un million de mains doit perdre
//                 ce que la théorie annonce pour CES règles. C'est le seul
//                 contrôle qui attrape une règle fausse qu'on croit juste.
//
//     npm run blackjackcheck

import { Card52, parseCard } from '../games/shared/deck52';
import { isNatural, total } from '../games/blackjack/hand';
import {
  MoveKind, Round, answerInsurance, createRound, dealerDone, dealerStep, insurancePrice, open,
  optionsFor, pendingSeats, placeBet, play, settle,
} from '../games/blackjack/deal';
import { Match, applyRound, createMatch } from '../games/blackjack/match';
import { basicStrategy } from '../games/blackjack/bot';
import { BlackjackState, blackjack } from '../games/blackjack/module';
import { GameCtx, SeatFacts, Settings, emptyClock } from '../games/types';
import { BlackjackView } from '../games/blackjack/view';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};
const h = (...ids: string[]): Card52[] => ids.map((id) => parseCard(id));

console.log('\n── Blackjack ───────────────────────────────────────────────────\n');

// ── Les totaux ───────────────────────────────────────────────────────────────
const is = (ids: string[], points: number, soft: boolean) => {
  const t = total(h(...ids));
  ok(t.points === points && t.soft === soft, `${ids.join('+')} = ${points}${soft ? ' souple' : ''} (${t.points})`);
};
is(['AS', 'KS'], 21, true);
is(['AS', '6S'], 17, true);
is(['AS', '6S', 'TH'], 17, false);
is(['AS', 'AH'], 12, true);
is(['AS', 'AH', '9D'], 21, true);
is(['AS', 'AH', 'KD', '9C'], 21, false);
is(['KS', 'QH', '2D'], 22, false);
ok(isNatural(h('AS', 'TD')) && !isNatural(h('7S', '7D', '7H')), 'un blackjack se fait en deux cartes');

/**
 * Une main posée carte par carte. L'ordre est celui du sabot : un tour de table,
 * la carte visible du croupier, un second tour, sa carte cachée, puis la suite.
 */
function table(cards: string[], bets: number[] = [100], bank = 1000, min = 10): { m: Match; r: Round } {
  const m = createMatch(bets.length, bank, min, 0);
  m.shoe = h(...cards).reverse();
  const r = createRound(m, 1);
  bets.forEach((b, seat) => {
    const res = placeBet(r, m, seat, b);
    if (!res.ok) throw new Error(res.error);
  });
  open(r);
  return { m, r };
}
function finish(m: Match, r: Round): number[] {
  let guard = 0;
  while (!dealerDone(r) && guard++ < 30) dealerStep(r, m);
  settle(r, m);
  return r.delta!;
}
const act = (r: Round, m: Match, k: MoveKind, seat = 0) => play(r, m, seat, k).ok;

// ── Miser ────────────────────────────────────────────────────────────────────
{
  const m = createMatch(2, 1000, 10, 0);
  const r = createRound(m, 1);
  ok(!placeBet(r, m, 0, 5).ok, 'pas en dessous du minimum');
  ok(!placeBet(r, m, 0, 1001).ok, 'pas plus que sa bourse');
  for (const bad of [-10, 12.5, NaN, Infinity, '50', null, undefined, {}]) {
    ok(!placeBet(r, m, 0, bad).ok, `mise refusée : ${String(bad)}`);
  }
  ok(placeBet(r, m, 1, 50).ok && r.phase === 'betting', 'on mise dans n’importe quel ordre');
  ok(!placeBet(r, m, 1, 50).ok && m.bank[1] === 950, 'une seule fois, et l’argent quitte la bourse');
  const id = r.turnId;
  ok(placeBet(r, m, 0, 0).ok && r.seats[0].hands.length === 0, 'miser zéro, c’est passer');
  ok(r.phase === 'dealing' && r.turnId > id, 'la dernière mise fait partir les cartes');

  m.bank[0] = 4;
  const poor = createRound(m, 9);
  ok(!placeBet(poor, m, 0, 3).ok && placeBet(poor, m, 0, 4).ok, 'sous le minimum, on peut poser tout ce qui reste');
}

// ── Les issues, une par une ──────────────────────────────────────────────────
{
  let t = table(['KS', '9H', 'QS', '8H']);           // 20 contre 17
  ok(act(t.r, t.m, 'stand') && finish(t.m, t.r)[0] === 100, '20 bat 17, payé 1 pour 1');
  ok(t.m.bank[0] === 1100, 'et la bourse suit');

  t = table(['KS', '9H', '7S', '8H']);
  act(t.r, t.m, 'stand');
  ok(finish(t.m, t.r)[0] === 0 && t.m.bank[0] === 1000, '17 partout : égalité, mise rendue');

  t = table(['KS', '9H', '6S', '8H', 'TD']);
  act(t.r, t.m, 'hit');
  ok(t.r.seats[0].hands[0].status === 'busted' && t.r.phase === 'dealer', 'au-delà de 21 on saute, et la main est finie');
  finish(t.m, t.r);
  ok(t.r.delta![0] === -100 && t.r.dealer.length === 2, 'le croupier ne tire pas contre une table sautée');

  t = table(['AS', '9H', 'KS', '8H']);
  ok(t.r.phase === 'dealer' && finish(t.m, t.r)[0] === 150, 'blackjack payé 3 pour 2, sans rien demander');
  t = table(['AS', '9H', 'KS', '8H'], [15]);
  ok(finish(t.m, t.r)[0] === 23, 'le demi-jeton va au joueur');

  t = table(['KS', 'KH', 'QS', 'AH']);
  ok(t.r.phase === 'dealer', 'le croupier regarde sous sa bûche : blackjack, on ne joue pas');
  ok(finish(t.m, t.r)[0] === -100, 'et vingt perd');
  t = table(['AS', 'KH', 'KS', 'AH']);
  ok(finish(t.m, t.r)[0] === 0, 'blackjack contre blackjack : égalité');

  t = table(['7S', 'KH', '7D', '9H', '7H']);
  act(t.r, t.m, 'hit');
  ok(t.r.seats[0].hands[0].status === 'stood', 'à 21 on s’arrête tout seul');
  ok(finish(t.m, t.r)[0] === 100, 'et 21 en trois cartes est payé 1 pour 1');

  t = table(['KS', '6H', '8S', 'AH']);               // as + 6 : 17 souple
  act(t.r, t.m, 'stand');
  finish(t.m, t.r);
  ok(t.r.dealer.length === 2 && t.r.delta![0] === 100, 'le croupier reste à 17, même souple');
}

// ── Doubler ──────────────────────────────────────────────────────────────────
{
  let t = table(['6S', '6H', '5S', 'KH', 'KD', '5D']);
  ok(act(t.r, t.m, 'double') && t.m.bank[0] === 800, 'doubler remet une mise');
  ok(t.r.phase === 'dealer' && t.r.seats[0].hands[0].cards.length === 3, 'une seule carte, puis plus rien');
  finish(t.m, t.r);
  ok(t.r.delta![0] === 0, '21 partout : égalité sur la mise doublée');

  t = table(['2S', '6H', '3S', 'KH', '2D', '3D', '9C']);
  act(t.r, t.m, 'hit');
  ok(!act(t.r, t.m, 'double'), 'on ne double plus à trois cartes');
  t = table(['6S', '6H', '5S', 'KH'], [600]);
  ok(!act(t.r, t.m, 'double'), 'ni sans de quoi');
}

// ── Séparer ──────────────────────────────────────────────────────────────────
{
  let t = table(['8S', '6H', '8D', 'KH', '3C', 'KC', 'KD', '9S', '9D']);
  ok(act(t.r, t.m, 'split'), 'deux huit se séparent');
  const s = t.r.seats[0];
  ok(s.hands.length === 2 && s.hands.every((x) => x.cards.length === 2 && x.bet === 100), 'deux mains, une carte et une mise chacune');
  ok(t.m.bank[0] === 800 && t.r.handIndex === 0, 'la bourse a payé la seconde, et l’on joue la première');
  ok(!act(t.r, t.m, 'surrender'), 'on n’abandonne plus après une séparation');
  ok(act(t.r, t.m, 'double') && t.r.handIndex === 1, 'on peut y doubler, puis la seconde vient');
  act(t.r, t.m, 'stand');
  finish(t.m, t.r);                                    // 21 et 18, contre 16 + 9 = 25
  ok(t.r.delta![0] === 300, `chaque main est payée à part (${t.r.delta![0]})`);

  t = table(['AS', '6H', 'AD', 'KH', 'KC', '5D', 'KD']);
  act(t.r, t.m, 'split');
  ok(t.r.phase === 'dealer' && t.r.seats[0].hands.every((x) => x.status === 'stood'), 'deux as : une carte chacun, et c’est tout');
  finish(t.m, t.r);
  ok(t.r.delta![0] === 200, 'as et dix après séparation n’est pas un blackjack');

  t = table(['KS', '6H', 'TD', 'KH']);
  ok(optionsFor(t.r, t.m, 0)!.split, 'un roi et un dix ont la même valeur');
  t = table(['KS', '6H', '9D', 'KH']);
  ok(!act(t.r, t.m, 'split'), 'un roi et un neuf, non');

  t = table(['8S', '6H', '8D', 'KH', '8C', '8H', '8S', '8D', '8C', '8H']);
  let splits = 0;
  while (act(t.r, t.m, 'split')) splits++;
  ok(splits === 3 && t.r.seats[0].hands.length === 4, `quatre mains au plus (${t.r.seats[0].hands.length})`);
}

// ── Abandonner ───────────────────────────────────────────────────────────────
{
  let t = table(['KS', 'KH', '6S', '8H']);
  ok(act(t.r, t.m, 'surrender') && finish(t.m, t.r)[0] === -50, 'abandonner rend la moitié');
  t = table(['2S', 'KH', '3S', '8H', '2D']);
  act(t.r, t.m, 'hit');
  ok(!act(t.r, t.m, 'surrender'), 'mais plus après avoir tiré');
}

// ── S'assurer ────────────────────────────────────────────────────────────────
{
  let t = table(['KS', 'AH', '9S', 'KH']);
  ok(t.r.phase === 'insurance' && insurancePrice(t.r, t.m, 0) === 50, 'l’as propose l’assurance, à la moitié de la mise');
  ok(!act(t.r, t.m, 'hit'), 'on répond avant de jouer');
  ok(answerInsurance(t.r, t.m, 0, true).ok && t.r.phase === 'dealer', 'le croupier regarde : blackjack');
  ok(finish(t.m, t.r)[0] === 0, 'assuré contre un blackjack, on ne perd rien');

  t = table(['KS', 'AH', '9S', '7H']);
  answerInsurance(t.r, t.m, 0, true);
  ok(t.r.phase === 'playing', 'pas de blackjack : on joue');
  act(t.r, t.m, 'stand');
  ok(finish(t.m, t.r)[0] === 50, 'la prime est perdue, la main se paie à part');

  t = table(['KS', 'AH', '9S', '7H'], [1000]);
  ok(!answerInsurance(t.r, t.m, 0, true).ok && answerInsurance(t.r, t.m, 0, false).ok, 'sans de quoi, on ne peut que refuser');

  t = table(['KS', 'QS', 'AH', '9S', '8S', '7H'], [100, 100]);
  ok(answerInsurance(t.r, t.m, 1, false).ok && pendingSeats(t.r).join() === '0', 'on répond dans n’importe quel ordre');
}

// ── Plusieurs joueurs ────────────────────────────────────────────────────────
{
  const t = table(['KS', 'AS', '5S', '9H', 'QS', 'KS', '5D', '8H'], [100, 100, 100]);
  ok(!act(t.r, t.m, 'stand', 2), 'on ne joue pas hors de son tour');
  act(t.r, t.m, 'stand', 0);
  ok(t.r.turn === 2, 'celui qui a blackjack n’est pas interrogé');
}

// ── La fin de la partie ──────────────────────────────────────────────────────
{
  const m = createMatch(3, 500, 10, 2);
  applyRound(m, [0, 0, 0], [0]);
  ok(!m.finished, 'une main sur deux');
  applyRound(m, [0, 0, 0], [0]);
  ok(m.finished, 'deux sur deux : terminé');

  const n = createMatch(3, 500, 10, 0);
  n.bank = [0, 700, 300];
  ok(applyRound(n, [-500, 200, -200], [0, 1]).join() === '0' && !n.finished, 'un ruiné, un humain encore debout : on continue');
  n.bank = [0, 0, 300];
  applyRound(n, [0, -700, 0], [0, 1]);
  ok(n.finished, 'plus aucun humain en fonds : on ne regarde pas les bots jouer');
}

// ── Le module : absents, remplaçants, carte cachée, pause ────────────────────
const SETTINGS: Settings = { bank: 500, minBet: 10, rounds: 0 };
function ctxOf(state: BlackjackState, seats: Partial<SeatFacts>[]): GameCtx<BlackjackState> {
  return {
    state, settings: SETTINGS, clock: emptyClock(), ready: [], peeking: null, now: 0,
    seats: seats.map((s, i) => ({
      name: `J${i}`, avatar: 'av-01', isBot: false, standIn: false, connected: true, ...s,
    })),
  };
}
{
  const { state } = blackjack.createMatch(3, SETTINGS);
  const ctx = ctxOf(state, [{}, { isBot: true }, { isBot: true, standIn: true }]);
  ok(blackjack.turnOf(ctx)!.seat === 1, 'les bots misent sans attendre l’humain');
  ok((blackjack.autoAction(ctx, 0, 'absent') as { amount: number }).amount === 0, 'on ne mise pas pour un absent');
  ok((blackjack.autoAction(ctx, 2, 'bot') as { amount: number }).amount === 0, 'ni pour celui qu’on remplace');
  const id = blackjack.turnOf(ctx)!.turnId;
  ok(blackjack.applyAction(ctx, 0, { k: 'bet', amount: 10 }).ok, 'l’humain mise pendant que l’horloge est au bot');
  ok(blackjack.turnOf(ctx)!.turnId === id, 'et sa mise ne périme pas celle des autres');
  for (const bad of [null, 3, 'bet', {}, { k: '__proto__' }, { k: 'hit' }, { k: 'insurance', yes: true }]) {
    ok(!blackjack.applyAction(ctx, 1, bad).ok, `action refusée : ${JSON.stringify(bad)}`);
  }
}

/** Joue des parties entières et surveille ce qui ne doit jamais céder. */
{
  let leaks = 0, orphan = 0, books = 0, rounds = 0, stuck = 0;
  for (let game = 0; game < 120; game++) {
    const count = 1 + (game % 8);
    const { state } = blackjack.createMatch(count, SETTINGS);
    const ctx = ctxOf(state, Array.from({ length: count }, () => ({ isBot: true })));
    let bank = [...state.match.bank];

    for (let step = 0; step < 4000 && !state.match.finished; step++) {
      const view = blackjack.viewFor(ctx, 0) as BlackjackView;
      const { round } = state;
      if (round.dealer.length > 1 && !round.revealed) {
        const wire = view.dealer;
        if (wire.cards[1] !== null || wire.points !== total(round.dealer.slice(0, 1)).points || wire.natural) leaks++;
      }
      if (JSON.stringify(view).includes('"shoe"')) leaks++;

      const turn = blackjack.turnOf(ctx);
      const timer = blackjack.pendingPhase!(ctx);
      const consent = blackjack.awaitsConsent(ctx);
      // Exactement une chose fait avancer la table, à tout instant : c'est ce qui
      // garantit qu'une pause puis une reprise ne la laissent jamais figée.
      if ([turn, timer, consent || null].filter(Boolean).length !== 1) orphan++;

      if (turn) {
        const r = blackjack.applyAction(ctx, turn.seat, blackjack.autoAction(ctx, turn.seat, 'bot'));
        if (!r.ok) { stuck++; break; }
      } else if (timer) {
        blackjack.advance(ctx, timer.token);
      } else {
        rounds++;
        const next = bank.map((b, i) => b + round.delta![i]);
        if (next.some((b, i) => b !== state.match.bank[i] || b < 0)) books++;
        bank = next;
        blackjack.onConsensus(ctx);
      }
    }
  }
  console.log(`  ${rounds} mains jouées par le module, de 1 à 8 joueurs`);
  ok(stuck === 0, `aucune action de bot refusée (${stuck})`);
  ok(leaks === 0, `la carte cachée et le sabot ne sortent jamais (${leaks})`);
  ok(orphan === 0, `la table a toujours de quoi avancer, et une seule (${orphan})`);
  ok(books === 0, `chaque bourse s’explique par ses soldes (${books})`);
}

// ── L'avantage de la maison ──────────────────────────────────────────────────
// Six paquets, croupier restant à tous les 17, double après séparation, abandon :
// la théorie donne environ 0,35 % à la banque. L'écart-type d'une main est de
// 1,15 mise, donc ± 0,35 % à trois sigmas sur un million de mains.
{
  const HANDS = 1_000_000;
  const m = createMatch(1, 1_000_000_000, 100, 0);
  let net = 0, naturals = 0;
  for (let i = 0; i < HANDS; i++) {
    if (m.shoe.length < 104) m.shoe = createMatch(1, 1, 1, 0).shoe;
    const r = createRound(m, 1);
    placeBet(r, m, 0, 100);
    open(r);
    if (r.phase === 'insurance') answerInsurance(r, m, 0, false);
    if (r.seats[0].hands[0].status === 'blackjack') naturals++;
    while (r.phase === 'playing') {
      const o = optionsFor(r, m, 0)!;
      play(r, m, 0, basicStrategy(r.seats[0].hands[r.handIndex].cards, r.dealer[0], o));
    }
    while (!dealerDone(r)) dealerStep(r, m);
    settle(r, m);
    net += r.delta![0];
  }
  const edge = (-net / (HANDS * 100)) * 100;
  const nat = (naturals / HANDS) * 100;
  console.log(`  avantage de la banque : ${edge.toFixed(2)} % · blackjacks : ${nat.toFixed(2)} %`);
  ok(edge > -0.05 && edge < 0.8, `l’avantage de la banque est celui attendu (${edge.toFixed(2)} %)`);
  ok(Math.abs(nat - 4.75) < 0.12, `un blackjack toutes les vingt et une mains (${nat.toFixed(2)} %)`);
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
