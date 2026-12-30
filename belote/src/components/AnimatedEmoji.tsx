import { useEffect, useRef } from 'react';
import { REACTION_ART, type Reaction } from '../types';

interface Props {
  kind: Reaction;
  /** Play on a loop rather than once — used by the picker, where the four faces
   *  have to keep moving while you choose between them. */
  loop?: boolean;
}

/**
 * One Noto animation, played through lottie-web.
 *
 * The player is pulled in by dynamic import, so Vite emits it as its own chunk:
 * a table where nobody ever reacts never downloads it. The animations themselves
 * are vendored under /emoji and fetched the same way, once each, then cached by
 * the browser for a year.
 *
 * Lottie rather than the animated WebP Google also publishes: that only exists
 * at 512 px and weighs ~600 KB a face, where the whole set of four in Lottie is
 * 41 KB gzipped — and a vector plays once and stops, which an animated image
 * cannot be asked to do.
 */
export default function AnimatedEmoji({ kind, loop = false }: Props) {
  const host = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = host.current;
    if (!node) return;

    let animation: { destroy: () => void } | null = null;
    // The effect may be torn down before either import or fetch resolves, in
    // which case there is an animation to destroy that nobody is holding yet.
    let cancelled = false;

    void (async () => {
      try {
        const [{ default: lottie }, data] = await Promise.all([
          import('lottie-web/build/player/esm/lottie_light.min.js'),
          fetch(`/emoji/${REACTION_ART[kind].file}.json`).then((r) => r.json()),
        ]);
        if (cancelled) return;
        animation = lottie.loadAnimation({
          container: node,
          renderer: 'svg',
          loop,
          autoplay: true,
          animationData: data,
        });
      } catch {
        // A reaction that fails to load is not worth a word to anybody.
      }
    })();

    return () => {
      cancelled = true;
      animation?.destroy();
    };
  }, [kind, loop]);

  return <span className="emoji" ref={host} aria-hidden="true" />;
}
