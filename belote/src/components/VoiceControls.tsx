import { useState } from 'react';
import Avatar from './Avatar';
import MicIcon from './MicIcon';
import * as voice from '../lib/voice';
import { useApp } from '../store';

interface Props {
  /** Tighter spacing for the in-game panel, where room is scarce. */
  compact?: boolean;
}

/**
 * The voice channel's whole UI, in one component with two homes: the lobby panel
 * and the in-game side panel. They must never drift apart — the same channel is
 * running either side of the game starting.
 */
export default function VoiceControls({ compact = false }: Props) {
  const roster     = useApp((s) => s.voice.roster);
  const joined     = useApp((s) => s.voice.joined);
  const connecting = useApp((s) => s.voice.connecting);
  const micMuted   = useApp((s) => s.voice.micMuted);
  const myVoiceId  = useApp((s) => s.voice.myVoiceId);
  const mutedPeers = useApp((s) => s.voice.mutedPeers);
  const speaking   = useApp((s) => s.voice.speaking);
  const unreachable = useApp((s) => s.voice.unreachable);
  const error      = useApp((s) => s.voice.error);
  const needsGesture = useApp((s) => s.voice.needsGesture);
  const supported  = useApp((s) => s.voice.supported);
  const enabled    = useApp((s) => s.voiceEnabled);
  const [busy, setBusy] = useState(false);

  async function toggleMembership() {
    setBusy(true);
    // join() has to run inside the click that called it: the microphone, the
    // audio context and the first play() are all gated on that gesture.
    if (joined) await voice.leave();
    else await voice.join();
    setBusy(false);
  }

  if (!enabled) return null;

  return (
    <div className={`voice-controls ${compact ? 'compact' : ''}`}>
      {roster.length === 0 ? (
        <p className="voice-empty">Personne n’est encore dans le salon vocal.</p>
      ) : (
        <ul className="voice-roster">
          {roster.map((member) => {
            const isMe   = member.voiceId === myVoiceId;
            const hushed = mutedPeers.includes(member.voiceId);
            const talks  = speaking.includes(member.voiceId) && !member.micMuted;
            // The pair failed, not the person: everybody else hears them fine.
            const lost   = unreachable.includes(member.voiceId) && !isMe && !member.offline;

            return (
              <li
                key={member.voiceId}
                className={`voice-member ${talks ? 'speaking' : ''} ${member.offline ? 'offline' : ''} ${lost ? 'lost' : ''}`}
              >
                <span className={`voice-face ${talks ? 'talking' : ''}`}>
                  <Avatar avatar={member.avatar} name={member.name} size="sm" away={member.offline} />
                </span>
                <span className="voice-name">
                  {member.name}
                  {isMe && <em className="tag you">toi</em>}
                  {member.offline && <em className="tag away">absent</em>}
                  {lost && (
                    <em className="tag lost" title={`La connexion audio avec ${member.name} n’a pas pu s’établir. Nouvelle tentative en cours.`}>
                      pas de liaison
                    </em>
                  )}
                </span>
                <span
                  className={`voice-mic ${member.micMuted ? 'off' : ''}`}
                  title={member.micMuted ? 'Micro coupé' : 'Micro ouvert'}
                >
                  <MicIcon muted={member.micMuted} />
                </span>
                {!isMe && (
                  <button
                    className={`voice-hush ${hushed ? 'on' : ''}`}
                    onClick={() => voice.setPeerMuted(member.voiceId, !hushed)}
                    aria-label={hushed ? `Réentendre ${member.name}` : `Ne plus entendre ${member.name}`}
                    title={hushed ? `Réentendre ${member.name}` : `Ne plus entendre ${member.name}`}
                  >
                    {hushed ? '🔇' : '🔊'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {needsGesture && (
        <button className="voice-tap" onClick={() => voice.retryAudio()}>
          🔈 Touche ici pour activer le son
        </button>
      )}

      {error && <p className="voice-error">{error}</p>}

      {supported ? (
        <div className="voice-actions">
          {joined ? (
            // Once you are in, these are settings, not the action of the panel:
            // they take the roster's own pill shape so the whole thing reads as
            // one strip of voice controls rather than a form with two buttons.
            <>
              <button
                className={`voice-btn mic ${micMuted ? 'off' : ''}`}
                onClick={() => voice.setMicMuted(!micMuted)}
              >
                <MicIcon muted={micMuted} />
                {micMuted ? 'Rouvrir mon micro' : 'Couper mon micro'}
              </button>
              <button
                className="voice-btn quit"
                disabled={busy}
                onClick={() => void toggleMembership()}
              >
                Quitter le vocal
              </button>
            </>
          ) : (
            <button
              className={`btn primary ${compact ? 'sm' : ''}`}
              disabled={busy || connecting}
              onClick={() => void toggleMembership()}
            >
              {connecting ? 'Connexion…' : 'Rejoindre le salon vocal'}
            </button>
          )}
        </div>
      ) : (
        <p className="hint">Le micro n’est pas disponible sur cet appareil.</p>
      )}

      {!compact && (
        <p className="hint">
          Couper quelqu’un ne coupe que pour toi. Un casque évite l’écho.
        </p>
      )}
    </div>
  );
}
