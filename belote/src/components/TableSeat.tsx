import { AnimatePresence, motion } from 'motion/react';
import AnimatedEmoji from './AnimatedEmoji';
import Avatar from './Avatar';
import type { Visual } from '../lib/table4';
import type { Reaction, SeatedPlayer } from '../types';

interface Props {
  player:   SeatedPlayer;
  visual:   Visual;
  x:        number;
  y:        number;
  isTurn:   boolean;
  isDealer: boolean;
  isTaker:  boolean;
  /** Suit symbol the taker chose, kept above their face for the whole deal. */
  takerSuit: string | null;
  /** True when the taker's suit is a red one, so the symbol is drawn in red. */
  takerRed:  boolean;
  /** 0 = none, 1 = "Belote", 2 = "Rebelote". */
  bubble:   string | null;
  /** Fraction of the turn already elapsed, 0 → 1. Null when no clock is running. */
  progress: number | null;
  /** Seconds left on this player's clock, shown as a plain number. */
  seconds:  number | null;
  /** True while this player is reviewing the previous trick. */
  peeking:  boolean;
  /** True while this player's voice is coming through the voice channel. */
  speaking: boolean;
  /** The face this player just threw, if any. Cleared by the caller's timer. */
  reaction: Reaction | null;
  /** Opens the reaction picker. Only ever passed for your own seat. */
  onReact?: () => void;
  /** Where there is no hover, holding your own badge opens it too. */
  longPress?: boolean;
}

/**
 * The arc the name is written along: a smile under the face, in a 100-wide
 * viewBox so the whole badge scales with the avatar and nothing is measured in
 * pixels. The badge is 1.8 avatars wide, so the disc is 55.6 units across and
 * its bottom edge sits on this box's top edge — which leaves the letters at the
 * bottom of the arc a clearance of about a quarter of a disc, and puts the ends
 * of the arc (where the letters do rise) well outside the disc's width.
 */
// Sweep flag 0, and it matters: with 1 the arc bows UPWARDS, which put the
// middle of every name behind the face. 0 puts the centre of the circle above
// the path, so it hangs below like the bottom of a badge.
const NAME_ARC = 'M 8 5 A 60 60 0 0 0 92 5';

/** Long names shrink to fit the arc's 93 units rather than running off it. */
function nameSize(name: string): number {
  return Math.max(8, Math.min(13, 150 / Math.max(8, name.length)));
}

export default function TableSeat({
  player, visual, x, y, isTurn, isDealer, isTaker, takerSuit, takerRed, bubble,
  progress, seconds, peeking, speaking, reaction, onReact, longPress = false,
}: Props) {
  const side = visual === 1 ? 'left' : visual === 3 ? 'right' : visual === 2 ? 'top' : 'bottom';
  // Ids have to be unique per seat: four <textPath href> pointing at one path
  // would put all four names on the same arc.
  const arcId = `seat-arc-${visual}`;
  const name  = player.name.length > 18 ? `${player.name.slice(0, 17)}…` : player.name;

  return (
    <div
      className={`ts ts-${side} ${isTurn ? 'on' : ''} ${isTaker ? 'taker' : ''} ${speaking ? 'talking' : ''} ${onReact ? 'mine' : ''}`}
      style={{ left: x, top: y }}
      {...(onReact && longPress ? holdFor(onReact) : {})}
    >
      {/* Always rendered, empty when nobody has taken: a row that appears and
          disappears would shunt every face up and down mid-deal. */}
      <span className={`ts-suit ${takerRed ? 'red' : ''} ${isTaker && takerSuit ? 'on' : ''}`}>
        {isTaker && takerSuit ? takerSuit : ''}
      </span>

      <div className="ts-avatar">
        {/* The ring is the turn clock: it drains as the deadline approaches. */}
        {progress !== null && (
          <svg className="ts-ring" viewBox="0 0 44 44" aria-hidden="true">
            <circle className="ts-ring-track" cx="22" cy="22" r="20" />
            <circle
              className="ts-ring-fill"
              cx="22" cy="22" r="20"
              style={{ strokeDashoffset: 125.6 * progress }}
            />
          </svg>
        )}
        <Avatar avatar={player.avatar} name={player.name} away={!player.connected} />
        {isDealer && (
          <span className="ts-dealer" title="C’est lui qui donne">
            {/* Two cards, squared off: at this size a fanned pack reads as a
                smudge, and the point is only "the pack is in front of him". */}
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect className="under" x="3.6" y="4.6" width="8.4" height="11.6" rx="1.6"
                    transform="rotate(-16 7.8 10.4)" />
              <rect className="over" x="7.4" y="3.9" width="8.4" height="11.6" rx="1.6" />
            </svg>
          </span>
        )}
        {seconds !== null && (
          <span className={`ts-clock ${seconds <= 10 ? 'urgent' : ''}`}>{seconds}</span>
        )}
        {/* Your own face carries the way in to the reactions. On a pointer
            device this is the whole affordance — nobody discovers a long press
            with a mouse, and holding a button down for half a second to open a
            menu is not something a desktop does. */}
        {onReact && (
          <button
            type="button"
            className="ts-react-btn"
            onClick={onReact}
            aria-label="Envoyer une réaction"
            title="Envoyer une réaction"
          >
            <span aria-hidden="true">☺</span>
          </button>
        )}

        {/* Beside the face, on the table side, briefly. Anchored to the disc
            rather than to the badge so the four seats can each throw it towards
            the middle: over the top player's head there is nothing but the edge
            of the screen, which used to cut the thing in half. It has its own
            layer rather than sharing the bubble's: a reaction and an
            announcement can land at the same instant, and neither should wait
            for the other. */}
        <AnimatePresence>
          {reaction && (
            <motion.div
              className="ts-react"
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.3 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 22 }}
            >
              <AnimatedEmoji kind={reaction} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* The name curves under the face. It is drawn with a dark stroke behind
          the fill so it stays readable over a card, a fan or bare felt alike —
          there is no plate behind it any more to guarantee contrast. */}
      <svg className="ts-name" viewBox="0 0 100 26" aria-hidden="true">
        <defs><path id={arcId} d={NAME_ARC} fill="none" /></defs>
        <text fontSize={nameSize(name)}>
          <textPath href={`#${arcId}`} startOffset="50%" textAnchor="middle">{name}</textPath>
        </text>
      </svg>
      <span className="sr-only">{player.name}</span>

      <AnimatePresence>
        {peeking && !bubble && (
          <motion.div
            className="ts-bubble peek"
            initial={{ opacity: 0, y: 8, scale: 0.85 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
          >
            regarde le dernier pli
          </motion.div>
        )}
        {bubble && (
          <motion.div
            className="ts-bubble"
            initial={{ opacity: 0, y: 8, scale: 0.85 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
          >
            {bubble}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * A press held long enough to mean it. Deliberately hand-rolled rather than
 * pulled from the gesture library: it has to cancel on the first real movement,
 * or scrolling the table would fire it every time.
 */
function holdFor(run: () => void) {
  let timer = 0;
  let start = { x: 0, y: 0 };

  const cancel = () => { window.clearTimeout(timer); timer = 0; };

  return {
    onPointerDown: (e: React.PointerEvent) => {
      start = { x: e.clientX, y: e.clientY };
      cancel();
      timer = window.setTimeout(() => { timer = 0; run(); }, 450);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (timer && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}
