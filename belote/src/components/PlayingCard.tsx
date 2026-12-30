import { useRef } from 'react';
import { motion, useReducedMotion, type PanInfo } from 'motion/react';
import CardFace, { type Face } from './CardFace';
import { SPRING, liftDistance, type Placement } from '../lib/table';
import type { Card } from '../types';

interface Props {
  card?:      Card | null;
  placement:  Placement;
  width:      number;
  height:     number;
  faceUp:     boolean;
  playable?:  boolean;
  muted?:     boolean;
  /** Skip the flight — used on reconnection, where nothing should fly in. */
  instant?:   boolean;
  from?:      { x: number; y: number } | null;
  /** Seconds to wait before flying in — used to stagger the deal. */
  delay?:     number;
  /** Start face down and turn over on arrival, as a dealt card does. */
  dealIn?:    boolean;
  /** Quel paquet dessine cette carte. Le tarot a le sien, dos compris. */
  deck?:      Face;
  /**
   * Une classe de plus sur la carte, pour un état qui n'appartient qu'à un jeu.
   * L'écart du tarot s'en sert pour soulever les cartes choisies : c'est le
   * geste qu'on fait avec un vrai jeu, et il ne se décrit pas avec `playable`
   * ni avec `muted`.
   */
  extra?:     string;
  onPlay?:    () => void;
  /**
   * Poser la carte SUR QUELQUE CHOSE, plutôt que de la jeter vers le haut.
   *
   * La belote joue une carte en la lançant vers le tapis : il n'y a qu'une
   * destination, elle n'a pas besoin d'être visée. Le tamalou en a cinq — les
   * quatre emplacements de son carré et la défausse — et c'est le geste même du
   * jeu que de choisir laquelle. Ces deux rappels reçoivent le point du
   * pointeur, en coordonnées de page ; c'est au tapis de dire ce qu'il y a
   * dessous, lui seul connaît sa géométrie.
   */
  onDragMove?: (point: { x: number; y: number }) => void;
  onDropAt?:   (point: { x: number; y: number }) => void;
  onDragStop?: () => void;
}

// Cards are positioned by transform, never by left/top: a transform stays on the
// compositor, and these French portraits are heavy path soup that must be
// rasterised once and then only ever moved.

/**
 * Two nested layers, deliberately. The outer one owns where the card LIVES —
 * its seat in the fan, its flight across the table — and the inner one owns what
 * the player does to it: the lift under the cursor, the drag towards the middle.
 * Driving both from one element is what made the old hand fight itself, with a
 * drag writing x/y that the layout animation immediately wrote back.
 */
export default function PlayingCard({
  card, placement, width, height, faceUp, playable = false, muted = false,
  instant = false, from = null, delay = 0, dealIn = false, deck = 'french', extra = '',
  onPlay, onDragMove, onDropAt, onDragStop,
}: Props) {
  const reduced = useReducedMotion();
  // A drag that ends over the table has already played the card; the click that
  // some browsers fire afterwards must not play a second one.
  const dragged = useRef(false);

  const target = {
    x: placement.x - width / 2,
    y: placement.y - height / 2,
    rotate: placement.rotate,
    scale: placement.scale,
  };

  const lift = liftDistance(height);
  /** Throwing the card this far up the table plays it. */
  const throwToPlay = Math.max(46, height * 0.42);

  /** Cette carte se pose sur une cible visée, et non en la jetant vers le haut. */
  const aims = onDropAt !== undefined;

  function end(_event: unknown, info: PanInfo) {
    if (!playable) return;
    const moved = Math.abs(info.offset.x) > 8 || Math.abs(info.offset.y) > 8;
    if (moved) {
      dragged.current = true;
      // Released again without ever committing: let the next tap through.
      window.setTimeout(() => { dragged.current = false; }, 260);
    }
    if (aims) {
      onDragStop?.();
      if (moved) onDropAt?.({ x: info.point.x, y: info.point.y });
      return;
    }
    if (info.offset.y < -throwToPlay) onPlay?.();
  }

  return (
    <motion.div
      className={`pc ${playable ? 'playable' : ''} ${muted ? 'muted' : ''} ${extra}`}
      style={{ width, height, zIndex: placement.z }}
      initial={
        from
          ? { x: from.x - width / 2, y: from.y - height / 2, rotate: 0, scale: 0.7, opacity: 0 }
          : false
      }
      animate={{ ...target, opacity: 1 }}
      exit={{ opacity: 0, scale: 0.55, transition: { duration: 0.35 } }}
      transition={instant ? { duration: 0 } : { ...SPRING, delay }}
    >
      <motion.div
        className="pc-lift"
        // The card slides up out of the hand, and that is the whole gesture: it
        // does not grow, and it does not come forward. Both of those moved the
        // card's edges under the cursor, so sweeping along the fan kept snagging
        // on the neighbour — and a fan whose cards reshuffle their order as you
        // pass over them is a fan you cannot aim at.
        whileHover={playable && !reduced ? {
          y: -lift,
          transition: { type: 'spring', stiffness: 420, damping: 30 },
        } : undefined}
        // No hover on a touch screen, so the press itself has to show which card
        // is under the thumb before it is committed.
        whileTap={playable ? {
          y: -lift * 0.5,
          transition: { type: 'spring', stiffness: 500, damping: 34 },
        } : undefined}
        drag={playable}
        dragSnapToOrigin
        // Une carte qu'on vise doit rester sous le doigt : l'élastique la fait
        // traîner derrière, et l'on relâche à côté de ce qu'on croyait toucher.
        dragElastic={aims ? 0.06 : 0.55}
        dragMomentum={false}
        // Le geste se marque DÈS LE PREMIER MOUVEMENT, et non à la fin.
        // Relâcher produit un `pointerup` puis un `click` ; motion traite le
        // premier sur son propre rythme, si bien que le clic pouvait passer
        // avant que la fin du glisser ne l'ait invalidé — et la carte partait
        // deux fois : une par le dépôt, une par le clic.
        onDrag={(_e, info) => {
          if (Math.abs(info.offset.x) > 8 || Math.abs(info.offset.y) > 8) dragged.current = true;
          if (aims) onDragMove?.({ x: info.point.x, y: info.point.y });
        }}
        onDragEnd={end}
        onClick={playable ? () => { if (!dragged.current) onPlay?.(); } : undefined}
        role={playable ? 'button' : undefined}
        tabIndex={playable ? 0 : undefined}
        onKeyDown={playable
          ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPlay?.(); } }
          : undefined}
        aria-label={playable && card ? card.id : undefined}
      >
        <motion.div
          className="pc-inner"
          // A dealt card arrives face down and turns over once it has landed.
          initial={dealIn && !instant ? { rotateY: 180 } : false}
          animate={{ rotateY: faceUp ? 0 : 180 }}
          transition={
            instant
              ? { duration: 0 }
              : { duration: 0.4, ease: [0.22, 1, 0.36, 1], delay: dealIn ? delay + 0.18 : 0 }
          }
        >
          <div className="pc-side pc-front">
            {card && <CardFace card={card.id} deck={deck} />}
          </div>
          <div className="pc-side pc-back">
            <CardFace deck={deck} />
          </div>
        </motion.div>
      </motion.div>
    </motion.div>
  );
}
