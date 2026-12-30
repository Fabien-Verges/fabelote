import { useState } from 'react';
import * as sfx from '../lib/sfx';

/**
 * The sound switch. It used to live only on the felt, which left no way to
 * silence the app from the lobby — where the voice room now makes noise of its
 * own — or to set the preference before sitting down at all.
 *
 * The look travels with the button; where it sits does not. On the felt a
 * `.felt .sound-btn` rule pins it beside the menu, everywhere else it simply
 * flows where it is placed.
 */
export default function SoundButton() {
  const [muted, setMuted] = useState(() => sfx.isMuted());
  const label = muted ? 'Rétablir le son' : 'Couper le son';

  return (
    <button
      className="sound-btn"
      // The click is also the gesture that builds the audio graph, which is why
      // sfx.setMuted unlocks on its way through: iOS grants a working context
      // only inside one.
      onClick={() => { sfx.setMuted(!muted); setMuted(sfx.isMuted()); }}
      aria-label={label}
      title={label}
    >
      {muted ? '🔇' : '🔊'}
    </button>
  );
}
