import { motion } from 'motion/react';
import AnimatedEmoji from './AnimatedEmoji';
import { REACTIONS, REACTION_ART, type Reaction } from '../types';

interface Props {
  onPick:  (kind: Reaction) => void;
  onClose: () => void;
}

/**
 * Four faces, and nothing to read. Deliberately not a dozen: the point is to
 * answer a trick in one tap from across the table, and a grid you have to search
 * is slower than saying nothing.
 */
export default function ReactionPicker({ onPick, onClose }: Props) {
  return (
    <motion.div
      className="react-modal"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      onClick={onClose}
    >
      <motion.div
        className="react-bar"
        initial={{ opacity: 0, y: 16, scale: 0.9 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.94, transition: { duration: 0.12 } }}
        transition={{ type: 'spring', stiffness: 380, damping: 26 }}
        onClick={(e) => e.stopPropagation()}
      >
        {REACTIONS.map((kind) => (
          <button
            key={kind}
            className="react-pick"
            aria-label={REACTION_ART[kind].label}
            title={REACTION_ART[kind].label}
            onClick={() => onPick(kind)}
          >
            <AnimatedEmoji kind={kind} loop />
          </button>
        ))}
        {/* CC BY 4.0 asks for the credit to travel with the work; this is the
            one screen where the work is actually on show. */}
        <small className="react-credit">Noto Emoji · Google · CC BY 4.0</small>
      </motion.div>
    </motion.div>
  );
}
