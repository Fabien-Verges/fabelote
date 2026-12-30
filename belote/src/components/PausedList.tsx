import { motion } from 'motion/react';
import Avatar from './Avatar';
import type { PausedSummary } from '../types';

interface Props {
  games: PausedSummary[];
  busy:  boolean;
  onResume: (game: PausedSummary) => void;
}

/** "il y a 3 jours" — near enough, and easier to read than a date. */
function since(at: number): string {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1)  return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24)   return `il y a ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'hier' : `il y a ${days} jours`;
}

function expiry(at: number): string {
  const days = Math.ceil((at - Date.now()) / (24 * 60 * 60_000));
  if (days <= 0) return 'expire aujourd’hui';
  return days === 1 ? 'expire demain' : `expire dans ${days} jours`;
}

/**
 * Games waiting to be picked up. Three ways in: this browser remembers the code,
 * a chair still carries our identity, or somebody at that table shares our
 * nickname — and only the last of those has to prove itself with the code.
 */
export default function PausedList({ games, busy, onResume }: Props) {
  if (games.length === 0) return null;

  return (
    <ul className="paused-list">
      {games.map((game, i) => (
        <motion.li
          key={`${game.name}-${game.pausedAt}`}
          className="paused-row"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.04 * i, type: 'spring', stiffness: 300, damping: 26 }}
        >
          <div className="paused-main">
            <strong className="paused-name">{game.name}</strong>
            <span className="paused-meta">
              {/* La ligne vient du serveur : cet écran liste des parties sans
                  savoir à quoi elles se jouent. */}
              {game.gameLabel} · donne n° {game.round + 1}
              {game.scores.length > 0 && ` · ${game.scores.join('–')}`}
              {game.line && ` · ${game.line}`}
            </span>
            <span className="paused-when">
              En pause {since(game.pausedAt)} · {expiry(game.expiresAt)}
            </span>
            <div className="paused-faces">
              {game.players.map((p) => (
                <span key={p.seat} className={`paused-face ${p.isBot ? 'bot' : ''}`} title={p.name}>
                  <Avatar avatar={p.avatar} name={p.name} size="sm" />
                  <em>{p.name}</em>
                </span>
              ))}
            </div>
          </div>

          <button
            className={`btn ${game.code ? 'primary' : ''}`}
            disabled={busy}
            onClick={() => onResume(game)}
          >
            {game.code ? 'Reprendre' : 'J’ai le code'}
          </button>
        </motion.li>
      ))}
    </ul>
  );
}
