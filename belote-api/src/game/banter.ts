// ── Bot banter ───────────────────────────────────────────────────────────────
// The faces a bot throws on its own. Pure module: it reads a batch of events
// that has just been produced and says who, at this table, would have something
// to say about it — it does not roll the dice, does not look at the clock and
// does not know what a room is. The engine owns all three.
//
// Only moments that happen while the felt is actually on screen are listed. The
// end of a deal is the loudest moment in belote and is deliberately absent: the
// recap is a full-screen scrim, so a face thrown under it is a face nobody sees.

import { Card, Seat, Suit, Team, team, value } from './cards';
import type { GameEvent } from './deal';
import type { Reaction } from '../config';

/** Eight tricks share 162 points. One worth this much is one you remember. */
const FAT_TRICK = 25;
/** Below this a cut is housekeeping rather than a robbery. */
const FAT_CUT = 15;
/** Losing a trick only stings if you had actually put something in it. */
const WORTH_MOURNING = 10;

/** Something a bot might say, and how often it would bother. */
export interface Cue {
  seat:   Seat;
  kind:   Reaction;
  /** 0 → 1. The engine rolls it, so this stays a pure description of taste. */
  chance: number;
}

/**
 * Who at the table just had a moment. `isBot` filters the seats that are allowed
 * to speak — a stand-in covering a real player must never open its mouth, since
 * it is wearing that player's name and face.
 */
export function cuesFor(
  events: GameEvent[],
  trump: Suit | null,
  isBot: (seat: Seat) => boolean,
): Cue[] {
  const cues: Cue[] = [];

  for (const event of events) {
    // Rebelote, not belote: the second half is the one that gets said out loud
    // with a bit of a flourish.
    if (event.t === 'belote' && event.step === 2 && isBot(event.seat)) {
      cues.push({ seat: event.seat, kind: 'tada', chance: 0.15 });
      continue;
    }

    if (event.t !== 'trickEnd' || trump === null) continue;

    const winner    = event.winner;
    const won       = team(winner);
    const lead      = event.cards[0];
    // A cut: the trick was opened in a plain suit and carried off with a trump
    // by the other camp. That is the moment somebody at this table swears.
    const robbed =
      lead.card.suit !== trump
      && team(lead.seat) !== won
      && event.cards.some((c) => c.seat === winner && c.card.suit === trump);

    if (isBot(winner)) {
      if (robbed && event.points >= FAT_CUT) {
        cues.push({ seat: winner, kind: 'laugh', chance: 0.22 });
      } else if (event.points >= FAT_TRICK) {
        cues.push({ seat: winner, kind: 'tada', chance: 0.16 });
      }
    }

    // On the losing side it is the player who fed the trick who reacts, not
    // their partner: the face belongs over the seat that just paid for it.
    const victim = biggestLoser(event.cards, trump, won);
    if (victim && isBot(victim.seat)) {
      if (robbed && event.points >= FAT_CUT) {
        cues.push({ seat: victim.seat, kind: 'angry', chance: 0.26 });
      } else if (event.points >= FAT_TRICK && victim.points >= WORTH_MOURNING) {
        cues.push({ seat: victim.seat, kind: 'cry', chance: 0.16 });
      }
    }
  }

  return cues;
}

/** The seat on the losing side whose card went into the trick for nothing. */
function biggestLoser(
  cards: { seat: Seat; card: Card }[],
  trump: Suit,
  won: Team,
): { seat: Seat; points: number } | null {
  let best: { seat: Seat; points: number } | null = null;
  for (const { seat, card } of cards) {
    if (team(seat) === won) continue;
    const points = value(card, trump);
    if (!best || points > best.points) best = { seat, points };
  }
  return best;
}
