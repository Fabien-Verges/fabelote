import { useId } from 'react';

interface Props {
  muted?: boolean;
  className?: string;
}

/**
 * The one drawn icon in a codebase that is otherwise all emoji, and for a
 * reason: Unicode has no crossed-out microphone. The board used 🎤 with a
 * hairline rule across it, which reads as a scratch on a grey handset rather
 * than a mic that has been cut — and a colour emoji ignores the button's colour,
 * so the glyph stayed grey while its border went red.
 *
 * This one is `currentColor` throughout, so muted/open/dimmed all come from the
 * button. The slash is drawn twice: once as a wide line in a mask that punches a
 * gap through the microphone, then again on top. That gap is what makes it read
 * as a cut instead of a line laid over the top.
 */
export default function MicIcon({ muted = false, className }: Props) {
  // Two of these can be on screen at once (board and panel); a shared mask id
  // would have the first one's mask apply to both.
  const maskId = useId();

  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      aria-hidden="true"
      focusable="false"
    >
      <mask id={maskId}>
        <rect width="24" height="24" fill="#fff" />
        {muted && (
          <path
            d="M4.6 4.6 L19.4 19.4"
            stroke="#000"
            strokeWidth="4.6"
            strokeLinecap="round"
          />
        )}
      </mask>

      <g mask={`url(#${maskId})`}>
        {/* Solid capsule rather than an outlined one: at 18 px an outline turns
            into a smudge. */}
        <rect x="9.2" y="2.6" width="5.6" height="10.8" rx="2.8" fill="currentColor" />
        <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <path d="M5.9 11.2a6.1 6.1 0 0 0 12.2 0" />
          <path d="M12 17.4v3.2" />
        </g>
      </g>

      {muted && (
        <path
          d="M4.6 4.6 L19.4 19.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
