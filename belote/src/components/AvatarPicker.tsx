import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AVATAR_FAMILIES, avatarUrl, type AvatarId } from '../avatar-list';

interface Props {
  value:    AvatarId;
  open:     boolean;
  onOpen:   () => void;
  onClose:  () => void;
  onChange: (avatar: AvatarId) => void;
}

/**
 * The chosen face, large, and a modal to change it. Seventy-two thumbnails in
 * the page pushed everything else below the fold and made the form look like a
 * catalogue; one big avatar says "this is you" and the choice is a tap away.
 */
export default function AvatarPicker({ value, open, onOpen, onClose, onChange }: Props) {
  // Échap ferme, et la page derrière ne doit pas défiler sous la modale.
  //
  // Le verrou porte sur `.screen`, pas sur `body` : c'est `.screen` qui défile
  // dans cette application (voir base.css). Sur l'accueil, où cette modale a
  // toujours vécu, la différence ne se voyait pas ; depuis le salon, où l'on
  // change aussi de tête maintenant, le salon défilait derrière la planche
  // d'avatars.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const scroller = document.querySelector<HTMLElement>('.screen');
    const previous = scroller?.style.overflow ?? '';
    if (scroller) scroller.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      if (scroller) scroller.style.overflow = previous;
    };
  }, [open, onClose]);

  return (
    <>
      {/* No caption: the hover state already says it is clickable, and a label
          pinned across the face only hides the avatar it is advertising. */}
      <button
        type="button"
        className="avatar-current"
        onClick={onOpen}
        title="Changer d’avatar"
        aria-label="Changer d’avatar"
      >
        <img src={avatarUrl(value)} alt="" width={128} height={128} draggable={false} />
      </button>

      {/* Le portail ENVELOPPE l'AnimatePresence, il n'est pas dedans : passé en
          enfant, motion ne le reconnaît pas comme un élément à monter et ne rend
          rien du tout — la planche d'avatars ne s'ouvrait plus. */}
      {createPortal(
        <AnimatePresence>
          {open && (
          <motion.div
            className="avatar-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            // Dismissal should feel instant: a modal that lingers half a second
            // on the way out reads as unresponsive.
            exit={{ opacity: 0, transition: { duration: 0.14 } }}
            onClick={onClose}
          >
            <motion.div
              className="avatar-sheet"
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.97, transition: { duration: 0.14 } }}
              transition={{ type: 'spring', stiffness: 300, damping: 26 }}
              onClick={(e) => e.stopPropagation()}
            >
              <header className="avatar-sheet-head">
                <h2>Choisis ton avatar</h2>
                <button type="button" className="side-close" onClick={onClose} aria-label="Fermer">
                  ×
                </button>
              </header>

              <div className="avatar-sheet-body">
                {AVATAR_FAMILIES.map((family) => (
                  <section key={family.id}>
                    <h3>{family.label}</h3>
                    <div className="avatar-grid">
                      {family.ids.map((id) => (
                        <button
                          key={id}
                          type="button"
                          className={`avatar-option ${id === value ? 'on' : ''}`}
                          aria-pressed={id === value}
                          aria-label={`Avatar ${family.label} ${id.slice(3)}`}
                          onClick={() => { onChange(id); onClose(); }}
                        >
                          <img src={avatarUrl(id)} alt="" width={64} height={64} draggable={false} />
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </motion.div>
          </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
