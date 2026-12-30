// ── The registry ─────────────────────────────────────────────────────────────
// The one file on the client that names every game. Everything else asks it.
//
// The server has its own registry and is the authority on what can be PLAYED —
// seat counts, settings, defaults, labels. This one only says which board and
// which rules page to open, so the two cannot disagree about anything that
// matters: a game the server does not offer never reaches the picker, and a game
// this build has no board for falls back to a plain message rather than a blank
// felt.

import { lazy } from 'react';
import type { ClientGame } from './types';

export const GAMES: Record<string, ClientGame> = {
  belote: {
    id: 'belote',
    Board: lazy(() => import('./belote/BeloteBoard')),
    Rules: lazy(() => import('./belote/Rules')),
    decks: ['belote'],
  },
  coinche: {
    id: 'coinche',
    Board: lazy(() => import('./coinche/CoincheBoard')),
    Rules: lazy(() => import('./coinche/Rules')),
    // Le même paquet de 32 : c'est la même belote, avec des enchères.
    decks: ['belote'],
  },
  tamalou: {
    id: 'tamalou',
    Board: lazy(() => import('./tamalou/TamalouBoard')),
    Rules: lazy(() => import('./tamalou/Rules')),
    decks: ['belote', 'pips'],
  },
  tarot: {
    id: 'tarot',
    Board: lazy(() => import('./tarot/TarotBoard')),
    Rules: lazy(() => import('./tarot/Rules')),
    decks: ['tarot'],
  },
  poker: {
    id: 'poker',
    Board: lazy(() => import('./poker/PokerBoard')),
    Rules: lazy(() => import('./poker/Rules')),
    decks: ['belote', 'pips'],
  },
  blackjack: {
    id: 'blackjack',
    Board: lazy(() => import('./blackjack/BlackjackBoard')),
    Rules: lazy(() => import('./blackjack/Rules')),
    decks: ['belote', 'pips'],
  },
  president: {
    id: 'president',
    Board: lazy(() => import('./president/PresidentBoard')),
    Rules: lazy(() => import('./president/Rules')),
    // Un paquet de 52 : les 32 habituelles plus les cartes de 2 à 6.
    decks: ['belote', 'pips'],
  },
};

export function gameOf(id: string | null | undefined): ClientGame | null {
  return id ? GAMES[id] ?? null : null;
}
