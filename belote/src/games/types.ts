// ── What the app needs to know about a game ──────────────────────────────────
// The board and the rules are lazily loaded on purpose: it is what keeps the
// tarot deck's 78 cards and the poker felt out of the bundle a belote player
// downloads. Each board imports its own theme.css at the top, so Vite splits the
// stylesheet behind the same boundary.

import type { ComponentType, LazyExoticComponent } from 'react';

/** Sprites a board needs in the document before it can draw a card. */
export type DeckName = 'belote' | 'pips' | 'tarot';

export interface ClientGame {
  id:    string;
  Board: LazyExoticComponent<ComponentType>;
  Rules: LazyExoticComponent<ComponentType>;
  decks: DeckName[];
}
