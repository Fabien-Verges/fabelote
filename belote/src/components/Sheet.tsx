import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';

interface Props {
  title:    string;
  onClose:  () => void;
  children: ReactNode;
  /** Actions, pinned to the bottom of the sheet where a thumb can reach them. */
  foot?:    ReactNode;
  /** Extra class on the panel, for per-sheet width or padding. */
  variant?: string;
}

/**
 * A full-screen sheet, on the pattern the avatar picker already established
 * (`.avatar-modal` / `.avatar-sheet`) — deliberately the same classes, so there
 * is one modal look in this app rather than three that nearly match.
 *
 * The body scrolls and the head and foot do not: on a phone a form whose submit
 * button has scrolled off the bottom is a form people abandon.
 *
 * Deux corrections que trois feuilles au lieu d'une ont rendues visibles :
 *
 *   — elle se pose dans `document.body`, pas là où on l'écrit. Elle était rendue
 *     DANS `.screen`, qui est le défileur de la page : la feuille voyageait donc
 *     avec le salon derrière elle.
 *   — le verrou de défilement porte sur ce défileur-là. Il portait sur `body`,
 *     qui ne défile pas ici (voir `.screen` dans base.css) : la molette au-dessus
 *     du voile faisait donc défiler le salon derrière la feuille.
 */
export default function Sheet({ title, onClose, children, foot, variant = '' }: Props) {
  // Escape closes it, and the page behind it stops scrolling while it is up.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);

    const scroller = document.querySelector<HTMLElement>('.screen');
    const previous = scroller?.style.overflow ?? '';
    if (scroller) scroller.style.overflow = 'hidden';

    return () => {
      window.removeEventListener('keydown', onKey);
      if (scroller) scroller.style.overflow = previous;
    };
  }, [onClose]);

  return createPortal(
    <motion.div
      className="avatar-modal"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.14 } }}
      onClick={onClose}
    >
      <motion.div
        className={`avatar-sheet ${variant}`}
        initial={{ opacity: 0, y: 24, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.97, transition: { duration: 0.14 } }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="avatar-sheet-head">
          <h2>{title}</h2>
          <button type="button" className="side-close" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </header>

        <div className="avatar-sheet-body">{children}</div>

        {foot && <footer className="sheet-foot">{foot}</footer>}
      </motion.div>
    </motion.div>,
    document.body,
  );
}
