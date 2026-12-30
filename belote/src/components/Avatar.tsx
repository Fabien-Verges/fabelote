import { avatarUrl, isAvatarId, DEFAULT_AVATAR, type AvatarId } from '../avatar-list';

interface Props {
  avatar?: string;
  name:    string;
  size?:   'sm' | 'md' | 'lg';
  /** Dims the critter for a player who has dropped their connection. */
  away?:   boolean;
}

/**
 * Rendered through <img> rather than an inline <use> sprite, deliberately: the
 * critters carry their own CSS keyframes, and a <use> clone lands in a shadow
 * tree that document stylesheets do not reach — the avatars would render but
 * never move. As separate documents they animate on their own, and the
 * prefers-reduced-motion guard DiceBear ships stays effective.
 */
export default function Avatar({ avatar, name, size = 'md', away = false }: Props) {
  const id: AvatarId = isAvatarId(avatar) ? avatar : DEFAULT_AVATAR;

  return (
    <span className={`avatar ${size} ${away ? 'away' : ''}`}>
      <img src={avatarUrl(id)} alt="" width={96} height={96} draggable={false} />
      <span className="sr-only">{name}</span>
    </span>
  );
}
