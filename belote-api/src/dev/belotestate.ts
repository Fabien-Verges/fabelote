// Reaching into the belote module's state from a check script. The room holds an
// opaque `game` now; these scripts predate that and test belote specifically, so
// they say so out loud rather than casting inline at thirty call sites.

import type { Room } from '../rooms';
import type { BeloteState } from '../games/belote/module';

export function belote(room: Room): BeloteState {
  return room.game as BeloteState;
}
