// ── Belote's own beats ───────────────────────────────────────────────────────
// These used to sit in config.ts among the room-level timers. They are not room
// concerns: a coinche recap and a poker betting round have nothing to do with
// how long a belote deal takes to fall on the felt. config.ts keeps what every
// game shares — disconnection, grace, bot deliberation, banter cooldown.

export const T_DEALING       = 4400;
/** The opening deal has no cut to show — the pack was just shuffled. */
export const T_DEALING_FIRST = 2200;
export const T_DEALING_REST  = 2400;
export const T_TRICK_END     = 1500;
export const T_BID           = 30000;
export const T_PLAY          = 60000;
