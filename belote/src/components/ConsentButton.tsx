import { AnimatePresence, motion } from 'motion/react';
import Avatar from './Avatar';

/**
 * The subset of a seat this button needs. Both the game view's players and the
 * room view's seats already satisfy it, which is the whole point: the same
 * agreement is now read from two screens — the final scoreboard and the waiting
 * room — and two copies of the tally would drift apart the first time one of
 * them was changed.
 */
export interface ConsentSeat {
  seat:      number;
  name:      string;
  avatar:    string;
  isBot:     boolean;
  connected: boolean;
}

interface Props {
  /** Every seat at the table, holes included. */
  seats:      (ConsentSeat | null)[];
  /** Ours, so the button can say "again to cancel" rather than "wait". */
  yourSeat:   number | null;
  /** Seats that have already agreed. */
  readySeats: number[];
  label:      string;
  onPress:    () => void;
  disabled?:  boolean;
}

export default function ConsentButton({
  seats, yourSeat, readySeats, label, onPress, disabled = false,
}: Props) {
  // Bots never press anything, and neither does a player whose connection has
  // dropped — the server's pendingSeats says the same, and the two have to agree
  // or the button counts a player the table is not actually waiting for.
  const humans = seats.filter(
    (s): s is ConsentSeat => s !== null && !s.isBot && s.connected
  );
  const ready   = humans.filter((s) => readySeats.includes(s.seat));
  const mine    = yourSeat !== null && readySeats.includes(yourSeat);
  const waiting = humans.length - ready.length;

  // Once the last player has agreed the table is already moving; there is
  // nothing left to take back.
  const locked = mine && waiting === 0;

  return (
    <div className="consent">
      <button
        className={`btn primary wide ${mine ? 'waiting' : ''}`}
        disabled={disabled || locked}
        onClick={onPress}
        title={mine && !locked ? 'Toucher à nouveau pour annuler' : undefined}
      >
        {mine
          ? waiting > 0
            ? `En attente de ${waiting} joueur${waiting > 1 ? 's' : ''}`
            : 'C’est parti…'
          : label}
      </button>

      {mine && !locked && (
        <p className="consent-undo">Touche à nouveau pour annuler ta validation</p>
      )}

      {ready.length > 0 && (
        <div className="consent-who">
          <AnimatePresence>
            {ready.map((p) => (
              <motion.span
                key={p.seat}
                className="consent-avatar"
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.7, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 24 }}
              >
                <Avatar avatar={p.avatar} name={p.name} size="sm" />
                {/* The name matters as much as the face: nobody memorises which
                    critter belongs to whom in the first few deals. */}
                <span className="consent-name">{p.name}</span>
              </motion.span>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
