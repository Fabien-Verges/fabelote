import VoiceControls from './VoiceControls';
import { useApp } from '../store';

/**
 * The lobby's voice panel. It sits where everybody is already looking while they
 * wait for a fourth, and what it starts survives the game beginning: the engine
 * behind it is a module singleton, not this component's state.
 */
export default function VoiceRoom() {
  const enabled = useApp((s) => s.voiceEnabled);
  if (!enabled) return null;
  return (
    <section className="panel voice">
      <h2>Salon vocal</h2>
      <p className="hint">
        Réservé aux joueurs de ce salon. Tant que tu n’y entres pas, personne ne t’entend.
      </p>
      <VoiceControls />
    </section>
  );
}
