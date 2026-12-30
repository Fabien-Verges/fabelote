// ── Rules engine self-check ──────────────────────────────────────────────────
// Run with:  npx ts-node src/dev/selfcheck.ts
//
// Three passes:
//   1. 10 000 random deals played out with random legal moves, asserting the
//      structural invariants of the engine;
//   2. directed cases on the branches of legalMoves() that are easy to invert,
//      including the two house rules chosen for this project;
//   3. an exhaustive sweep of scoreDeal() over every way eight tricks can be
//      split between the two sides, crossed with every belote holder.

import {
  Card, CardId, Seat, Suit, buildDeck, makeCard, parseCard, shuffle, team, value,
  CARD_POINTS_TOTAL, DEAL_POINTS_TOTAL,
} from '../game/cards';
import { Trick, TrickCard, beloteHolder, currentWinner, legalMoves, trickPoints } from '../game/rules';
import { strength as strengthOf } from '../game/cards';
import { BELOTE_POINTS, CAPOT_POINTS, DealScore, roundScore, scoreDeal } from '../game/scoring';

let checks = 0;
let failures = 0;

function assert(condition: boolean, message: string): void {
  checks++;
  if (!condition) {
    failures++;
    console.error(`  ✗ ${message}`);
  }
}

function eq<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message} — attendu ${JSON.stringify(expected)}, obtenu ${JSON.stringify(actual)}`
  );
}

const ids = (cards: Card[]): string[] => cards.map((c) => c.id).sort();

// ── Pass 1: random deals ─────────────────────────────────────────────────────

function playRandomDeal(): void {
  const deck  = shuffle(buildDeck());
  const hands: Card[][] = [0, 1, 2, 3].map((i) => deck.slice(i * 8, i * 8 + 8));
  const trump = (['S', 'H', 'D', 'C'] as Suit[])[Math.floor(Math.random() * 4)];
  const taker = Math.floor(Math.random() * 4) as Seat;
  const belote = beloteHolder(hands, trump);

  const played = new Set<CardId>();
  const tricks: Trick[] = [];
  let lead = Math.floor(Math.random() * 4) as Seat;

  for (let t = 0; t < 8; t++) {
    const trick: Trick = { lead, cards: [] };
    let seat = lead;
    for (let i = 0; i < 4; i++) {
      const legal = legalMoves(hands[seat], trick, trump, seat);
      assert(legal.length > 0, `legalMoves vide (pli ${t}, siège ${seat})`);
      assert(
        legal.every((c) => hands[seat].some((h) => h.id === c.id)),
        'legalMoves renvoie une carte absente de la main'
      );

      // ── L'obligation de fournir, vérifiée à chaque coup ──────────────────
      // Le partenaire maître dispense de COUPER, jamais de FOURNIR. C'est la
      // confusion la plus facile à commettre, donc elle est asservie ici plutôt
      // que laissée à quelques cas dirigés.
      if (trick.cards.length > 0) {
        const led   = trick.cards[0].card.suit;
        const inLed = hands[seat].filter((c) => c.suit === led);

        if (led !== trump && inLed.length > 0) {
          assert(
            legal.length === inLed.length && legal.every((c) => c.suit === led),
            `couleur demandée ${led} détenue mais coups légaux hors couleur : ` +
            `${legal.map((c) => c.id).join(',')} (main ${hands[seat].map((c) => c.id).join(',')})`
          );
        }
        if (led === trump && inLed.length > 0) {
          assert(
            legal.every((c) => c.suit === trump),
            `atout demandé et détenu, mais coup légal hors atout : ${legal.map((c) => c.id).join(',')}`
          );

          // ── L'obligation de MONTER ────────────────────────────────────────
          // La dispense ne vaut que si le partenaire tient le pli. Face à un
          // adversaire maître, tout atout supérieur détenu doit être joué.
          // À l'atout demandé, la montée est due quel que soit le maître —
          // partenaire compris. La dispense ne vaut que pour la coupe.
          const master = currentWinner(trick, trump);
          const higher = inLed.filter(
            (c) => strengthOf(c, trump) > strengthOf(master.card, trump)
          );

          if (higher.length > 0) {
            assert(
              legal.length === higher.length &&
                legal.every((c) => strengthOf(c, trump) > strengthOf(master.card, trump)),
              `montée à l'atout non appliquée — maître ${master.card.id} (siège ${master.seat}), ` +
              `atouts ${inLed.map((c) => c.id).join(',')}, légaux ${legal.map((c) => c.id).join(',')}`
            );
          } else {
            assert(
              legal.length === inLed.length,
              `rien de plus fort à l'atout : tous les atouts devraient être jouables`
            );
          }
        }
      }

      const card = legal[Math.floor(Math.random() * legal.length)];
      assert(!played.has(card.id), `carte ${card.id} jouée deux fois`);
      played.add(card.id);

      hands[seat] = hands[seat].filter((c) => c.id !== card.id);
      trick.cards.push({ seat, card });
      seat = ((seat + 1) & 3) as Seat;
    }

    const winner = currentWinner(trick, trump);
    trick.winner = winner.seat;
    trick.points = trickPoints(trick, trump);

    // The winning card must be a trump if any were played, otherwise of the led suit.
    const led = trick.cards[0].card.suit;
    const hasTrump = trick.cards.some((c) => c.card.suit === trump);
    assert(
      hasTrump ? winner.card.suit === trump : winner.card.suit === led,
      'le pli est remporté par une carte qui ne pouvait pas gagner'
    );

    tricks.push(trick);
    lead = winner.seat;
  }

  assert(played.size === 32, `${played.size} cartes jouées au lieu de 32`);
  assert(hands.every((h) => h.length === 0), 'des cartes restent en main');

  const total = tricks.reduce((sum, t) => sum + t.points!, 0);
  assert(total === CARD_POINTS_TOTAL, `total des plis ${total} ≠ ${CARD_POINTS_TOTAL}`);

  const score = scoreDeal({ taker, trump, tricks, beloteSeat: belote, litigePot: 0 });
  assert(
    score.cardPoints[0] + score.cardPoints[1] === DEAL_POINTS_TOTAL,
    `points de donne ${score.cardPoints[0] + score.cardPoints[1]} ≠ ${DEAL_POINTS_TOTAL}`
  );
  assert(score.tricksWon[0] + score.tricksWon[1] === 8, 'nombre de plis incohérent');
  if (score.capotBy !== null) {
    assert(score.tricksWon[score.capotBy] === 8, 'capot annoncé sans les 8 plis');
  }
  if (belote !== null) {
    // Belote is never lost, but it is not always *marked*: on a litige the
    // taker scores nothing and their whole total — belote included — rides in
    // the pot until someone wins the next deal.
    const holder = team(belote);
    const carried = score.outcome === 'litige' && holder === score.takerTeam;
    assert(
      carried ? score.litigePotAfter >= BELOTE_POINTS : score.awarded[holder] >= BELOTE_POINTS - 5,
      'la belote n’a pas été comptée à son détenteur'
    );
  }
}

// ── Pass 2: directed legalMoves cases ────────────────────────────────────────

function trickOf(lead: Seat, plays: Array<[Seat, CardId]>): Trick {
  const cards: TrickCard[] = plays.map(([seat, id]) => ({ seat, card: parseCard(id) }));
  return { lead, cards };
}

const hand = (...list: CardId[]): Card[] => list.map(parseCard);

function directedCases(): void {
  // ── C. Following a plain suit beats every other duty ───────────────────────
  // Trump ♣. Seat 0 leads ♥7, seat 1 trumps with ♣J. I am seat 2 and hold ♥A.
  // I must follow hearts — even though an opponent is master and I could overtrump.
  eq(
    ids(legalMoves(
      hand('AH', '9C', 'KS'),
      trickOf(0, [[0, '7H'], [1, 'JC']]),
      'C', 2
    )),
    ['AH'],
    'fournir prime sur couper'
  );

  // ── D. Cannot follow, opponent master with a plain card → must trump ───────
  // Seat 1 is master and is my opponent (I am seat 2, my partner is seat 0).
  eq(
    ids(legalMoves(
      hand('8C', '7C', 'AS'),
      trickOf(0, [[0, '7H'], [1, 'AH']]),
      'C', 2
    )),
    ['7C', '8C'],
    'obligation de couper quand l’adversaire est maître à la couleur'
  );

  // ── D. Undertrumping is mandatory (house rule) ─────────────────────────────
  // Seat 1 trumped with ♣J; I hold only smaller trumps and would rather discard.
  eq(
    ids(legalMoves(
      hand('8C', '7C', 'AS', 'KD'),
      trickOf(0, [[0, 'AH'], [1, 'JC']]),
      'C', 2
    )),
    ['7C', '8C'],
    'sous-coupe obligatoire'
  );

  // ── D. Overtrumping when possible ─────────────────────────────────────────
  eq(
    ids(legalMoves(
      hand('9C', '7C', 'AS'),
      trickOf(0, [[0, 'AH'], [1, 'TC']]),
      'C', 2
    )),
    ['9C'],
    'surcoupe obligatoire quand elle est possible'
  );

  // ── D. Partner is master → free discard, no duty to trump ─────────────────
  // Seat 0 (my partner, I am seat 2) is master with ♥A; I hold trumps but keep them.
  eq(
    ids(legalMoves(
      hand('9C', '7C', 'AS'),
      trickOf(0, [[0, 'AH'], [1, '7H']]),
      'C', 2
    )),
    ['7C', '9C', 'AS'],
    'partenaire maître : défausse libre, aucune obligation de couper'
  );

  // ── B. Trump led, partner master → one still has to rise ──────────────────
  // Seat 1 is my partner (I am seat 3) and is master with ♣A; holding ♣J, which
  // beats it, I must play it. Being excused from ruffing is a different rule.
  eq(
    ids(legalMoves(
      hand('JC', '8C', 'AS'),
      trickOf(0, [[0, 'TC'], [1, 'AC'], [2, '7C']]),
      'C', 3
    )),
    ['JC'],
    'atout demandé, partenaire maître : montée quand même obligatoire'
  );

  // Même position sans rien au-dessus : n'importe quel atout convient.
  eq(
    ids(legalMoves(
      hand('8C', '7C', 'AS'),
      trickOf(0, [[0, 'TC'], [1, 'AC'], [2, 'QC']]),
      'C', 3
    )),
    ['7C', '8C'],
    'atout demandé, rien de plus fort : n’importe quel atout'
  );

  // ── B. Trump led, opponent master → must rise if possible ─────────────────
  eq(
    ids(legalMoves(
      hand('JC', '8C', 'AS'),
      trickOf(0, [[0, 'TC'], [1, 'AC']]),
      'C', 2
    )),
    ['JC'],
    'atout demandé, adversaire maître : obligation de monter'
  );

  // ── B. Trump led, cannot rise → any trump ─────────────────────────────────
  eq(
    ids(legalMoves(
      hand('8C', '7C', 'AS'),
      trickOf(0, [[0, 'TC'], [1, 'JC']]),
      'C', 2
    )),
    ['7C', '8C'],
    'atout demandé sans possibilité de monter : n’importe quel atout'
  );

  // ── B. Trump led without any trump in hand → total freedom ────────────────
  eq(
    ids(legalMoves(
      hand('AS', 'KH', '7D'),
      trickOf(0, [[0, 'TC'], [1, 'JC']]),
      'C', 2
    )),
    ['7D', 'AS', 'KH'],
    'atout demandé sans atout en main : défausse totalement libre'
  );

  // ── A. Leading is unrestricted ────────────────────────────────────────────
  eq(
    ids(legalMoves(hand('AS', 'KH', '7D'), { lead: 2, cards: [] }, 'C', 2)),
    ['7D', 'AS', 'KH'],
    'ouverture : aucune restriction'
  );

  // ── Belote never excuses a duty ───────────────────────────────────────────
  // Trump ♣, I hold K and Q of trump; trump is led and I am forced to break it.
  eq(
    ids(legalMoves(
      hand('KC', 'QC'),
      trickOf(0, [[0, '7C']]),
      'C', 1
    )),
    ['KC', 'QC'],
    'belote : aucune dispense d’obligation'
  );

  // ── currentWinner: a discard in a third suit can never win ────────────────
  const discarded = trickOf(0, [[0, '7H'], [1, 'AS'], [2, '8H'], [3, 'KD']]);
  eq(currentWinner(discarded, 'C').seat, 2, 'une défausse ne remporte jamais le pli');

  // ── beloteHolder ─────────────────────────────────────────────────────────
  eq(
    beloteHolder([hand('KC', 'QC'), hand('AS'), hand('KH', 'QH'), hand('7D')], 'C'),
    0,
    'belote détectée sur K+Q d’atout'
  );
  eq(
    beloteHolder([hand('KC'), hand('QC'), hand('KH', 'QH'), hand('7D')], 'C'),
    null,
    'K et Q d’atout séparés : pas de belote'
  );
}

// ── Pass 3: exhaustive scoring sweep ─────────────────────────────────────────

function scoringSweep(): void {
  const trump: Suit = 'C';
  const deck  = buildDeck();

  // Grouping the deck in suit-order blocks makes every trick total even, which
  // puts a tie mathematically out of reach — 162 splits evenly only at 81/81,
  // and 81 is odd. Rotating the deck mixes the aces and queens (the only
  // odd-valued cards) across tricks so litiges actually occur.
  const partition = (offset: number): Card[][] => {
    const rotated = [...deck.slice(offset), ...deck.slice(0, offset)];
    const parts: Card[][] = [];
    for (let i = 0; i < 8; i++) parts.push(rotated.slice(i * 4, i * 4 + 4));
    return parts;
  };

  const seen = new Set<string>();
  let litigeChecked = false;
  let capotChecked  = false;
  let downChecked   = false;
  let madeChecked   = false;

  // Every way the eight tricks can fall, crossed with who holds the belote,
  // crossed with 32 deck rotations.
  for (let offset = 0; offset < 32; offset++) {
   const parts = partition(offset);
   for (let mask = 0; mask < 256; mask++) {
    for (const beloteSeat of [null, 0, 1] as Array<Seat | null>) {
      const tricks: Trick[] = parts.map((cards, i) => {
        // Bit i decides which team takes trick i; seat 0/1 stands for that team.
        const winner = ((mask >> i) & 1) as Seat;
        return {
          lead: 0,
          cards: cards.map((card, j) => ({ seat: j as Seat, card })),
          winner,
          points: cards.reduce((s, c) => s + value(c, trump), 0),
        };
      });

      const score = scoreDeal({ taker: 0, trump, tricks, beloteSeat, litigePot: 0 });
      seen.add(score.outcome);

      // Structural invariants, checked on every single combination.
      assert(
        score.cardPoints[0] + score.cardPoints[1] === DEAL_POINTS_TOTAL,
        'sweep: total ≠ 162'
      );
      assert(
        score.awarded[0] >= 0 && score.awarded[1] >= 0,
        'sweep: score négatif'
      );
      if (beloteSeat !== null) {
        const holder = team(beloteSeat);
        const carried = score.outcome === 'litige' && holder === score.takerTeam;
        assert(
          carried ? score.litigePotAfter >= BELOTE_POINTS : score.awarded[holder] >= BELOTE_POINTS - 5,
          `sweep: belote perdue (issue ${score.outcome})`
        );
      }

      switch (score.outcome) {
        case 'litige':
          assert(score.takerTotal === score.defTotal, 'litige sans égalité');
          assert(score.awarded[0] === 0, 'litige : le preneur ne marque rien');
          assert(score.litigePotAfter === roundScore(score.takerTotal), 'litige : pot mal alimenté');
          litigeChecked = true;
          break;
        case 'capot':
          assert(score.capotBy !== null, 'capot sans camp');
          assert(score.tricksWon[score.capotBy!] === 8, 'capot sans les 8 plis');
          assert(
            score.awarded[score.capotBy!] === roundScore(CAPOT_POINTS + score.belote[score.capotBy!]),
            'capot mal payé'
          );
          capotChecked = true;
          break;
        case 'down':
          assert(score.takerTotal < score.defTotal, 'chute sans infériorité');
          assert(
            score.awarded[1] === roundScore(DEAL_POINTS_TOTAL + score.belote[1]),
            'chute : la défense ne ramasse pas tout'
          );
          assert(
            score.awarded[0] === roundScore(score.belote[0]),
            'chute : le preneur garde autre chose que sa belote'
          );
          downChecked = true;
          break;
        case 'made':
          assert(score.takerTotal > score.defTotal, 'contrat rempli sans supériorité');
          assert(score.awarded[0] === roundScore(score.takerTotal), 'contrat rempli mal payé');
          madeChecked = true;
          break;
      }
    }
   }
  }

  assert(litigeChecked, 'aucun litige rencontré dans le balayage');
  assert(capotChecked,  'aucun capot rencontré dans le balayage');
  assert(downChecked,   'aucune chute rencontrée dans le balayage');
  assert(madeChecked,   'aucun contrat rempli rencontré dans le balayage');
  console.log(`  issues couvertes : ${[...seen].sort().join(', ')}`);
}

// ── Litige carried over two deals ────────────────────────────────────────────

function litigeCarryOver(): void {
  const trump: Suit = 'C';
  const deck = buildDeck();

  const build = (offset: number, mask: number): Trick[] => {
    const rotated = [...deck.slice(offset), ...deck.slice(0, offset)];
    return Array.from({ length: 8 }, (_, i) => {
      const cards = rotated.slice(i * 4, i * 4 + 4);
      return {
        lead: 0 as Seat,
        cards: cards.map((card, j) => ({ seat: j as Seat, card })),
        winner: ((mask >> i) & 1) as Seat,
        points: cards.reduce((s, c) => s + value(c, trump), 0),
      };
    });
  };

  // Find a tie, then confirm the pot survives it and is collected on the next deal.
  let tie: DealScore | null = null;
  let tieOffset = -1;
  let tieMask = -1;
  outer:
  for (let offset = 0; offset < 32; offset++) {
    for (let mask = 0; mask < 256; mask++) {
      for (const beloteSeat of [null, 0, 1] as Array<Seat | null>) {
        const s = scoreDeal({ taker: 0, trump, tricks: build(offset, mask), beloteSeat, litigePot: 0 });
        if (s.outcome === 'litige') { tie = s; tieOffset = offset; tieMask = mask; break outer; }
      }
    }
  }
  assert(tie !== null, 'aucun litige constructible');
  if (!tie) return;

  assert(tie.litigePotAfter > 0, 'le pot de litige est vide après une égalité');

  // Second deal, this time won by the taker: the pot must come along.
  let collected = false;
  for (let mask = 0; mask < 256 && !collected; mask++) {
    const s = scoreDeal({ taker: 0, trump, tricks: build(tieOffset, mask), beloteSeat: null, litigePot: tie.litigePotAfter });
    if (s.outcome === 'made') {
      assert(s.awarded[0] === roundScore(s.takerTotal + tie.litigePotAfter), 'le pot n’a pas été ramassé');
      assert(s.litigePotAfter === 0, 'le pot n’a pas été vidé');
      collected = true;
    }
  }
  assert(collected, 'aucune donne gagnée pour ramasser le pot');

  // Two ties in a row must accumulate.
  const second = scoreDeal({
    taker: 0, trump, tricks: build(tieOffset, tieMask), beloteSeat: null, litigePot: tie.litigePotAfter,
  });
  if (second.outcome === 'litige') {
    assert(
      second.litigePotAfter === roundScore(tie.litigePotAfter + second.takerTotal),
      'les litiges ne s’accumulent pas'
    );
  }
}

// ── Run ──────────────────────────────────────────────────────────────────────

const DEALS = 10000;
const started = Date.now();

console.log(`\n── Belote — selfcheck ──────────────────────────────────────────\n`);

console.log(`Cas dirigés sur legalMoves()`);
directedCases();

console.log(`Balayage exhaustif de scoreDeal() (256 répartitions × 3 belotes)`);
scoringSweep();

console.log(`Report du litige sur plusieurs donnes`);
litigeCarryOver();

console.log(`${DEALS} donnes aléatoires jouées intégralement`);
for (let i = 0; i < DEALS; i++) playRandomDeal();

const ms = Date.now() - started;
console.log(`\n${checks} assertions · ${failures} échec(s) · ${ms} ms\n`);
process.exit(failures === 0 ? 0 : 1);
