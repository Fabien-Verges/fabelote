import type { RoomSummary } from '../types';

interface Props {
  rooms:    RoomSummary[];
  busy:     boolean;
  onJoin:   (room: RoomSummary) => void;
}

export default function RoomList({ rooms, busy, onJoin }: Props) {
  if (rooms.length === 0) {
    return (
      <p className="empty">
        Aucun salon ouvert pour le moment. Crée le tien, il apparaîtra ici.
      </p>
    );
  }

  return (
    <ul className="room-list">
      {rooms.map((room) => (
        <li key={room.id}>
          <button
            className="room-row"
            disabled={busy || room.players >= 4}
            onClick={() => onJoin(room)}
          >
            <span className="room-row-lock" aria-hidden="true">{room.isPrivate ? '🔒' : '🔓'}</span>

            <span className="room-row-main">
              <strong>{room.name}</strong>
              <small>
                {room.hostName} · {room.gameLabel} · {room.settingsLine}
                {room.isPrivate && ' · code requis'}
              </small>
            </span>

            <span className={`room-row-count ${room.players >= 4 ? 'full' : ''}`}>
              {room.players}/4
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
