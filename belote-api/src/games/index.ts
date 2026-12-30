// ── The registry ─────────────────────────────────────────────────────────────
// The one file that names every game. Adding one is an import and an entry;
// nothing else on the server needs to learn its name.

import type { GameCatalogueEntry, GameModule, SerialisableSettingSpec } from './types';
import { belote } from './belote/module';
import { coinche } from './coinche/module';
import { president } from './president/module';
import { tamalou } from './tamalou/module';
import { poker } from './poker/module';
import { tarot } from './tarot/module';
import { blackjack } from './blackjack/module';

const MODULES: GameModule<never>[] = [
  belote as GameModule<never>,
  coinche as GameModule<never>,
  president as GameModule<never>,
  tamalou as GameModule<never>,
  poker as GameModule<never>,
  tarot as GameModule<never>,
  blackjack as GameModule<never>,
];

export const DEFAULT_GAME = 'belote';

const byId = new Map<string, GameModule<never>>(MODULES.map((m) => [m.id, m]));

export function moduleOf(id: unknown): GameModule<never> | undefined {
  return typeof id === 'string' ? byId.get(id) : undefined;
}

/**
 * For call sites holding a room whose id was validated on the way in. Throws
 * rather than returning null: a room pointing at a game this build does not have
 * is a bug here, and the one legitimate case — a snapshot written by a newer
 * deploy — is handled in persist.ts, which never gets this far.
 */
export function moduleById(id: string): GameModule<never> {
  const mod = byId.get(id);
  if (!mod) throw new Error(`games: jeu inconnu « ${id} »`);
  return mod;
}

/** Strips the parts of a settings spec that cannot travel — `when` is a function. */
function wireSpec(mod: GameModule<never>): SerialisableSettingSpec[] {
  return mod.settings.map((spec) =>
    spec.kind === 'choice'
      ? { id: spec.id, kind: 'choice', label: spec.label, hint: spec.hint, options: spec.options }
      : { id: spec.id, kind: 'toggle', label: spec.label, hint: spec.hint },
  );
}

export function catalogue(): GameCatalogueEntry[] {
  return MODULES.map((mod) => ({
    id:    mod.id,
    label: mod.label,
    blurb: mod.blurb,
    icon:  mod.icon,
    seats: { allowed: mod.seats.allowed, preferred: mod.seats.preferred },
    settings: wireSpec(mod),
    defaults: { ...mod.defaultSettings(mod.seats.preferred) },
  }));
}
