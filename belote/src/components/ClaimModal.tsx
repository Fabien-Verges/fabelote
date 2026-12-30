import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import Avatar from './Avatar';
import { emit } from '../socket';
import { pushToast, setState, useApp } from '../store';
import type { ClaimOffer } from '../types';

/**
 * "Qui es-tu ?" — asked when a paused game cannot place the person walking back
 * in. That happens whenever the browser's data was cleared, or the server was
 * restarted, or two people at the table share a nickname: the code proved they
 * were invited, this says which of the four they are.
 *
 * Only chairs whose player is absent are offered, so arriving with the link can
 * never take somebody's hand out from under them.
 */
export default function ClaimModal() {
  const claim = useApp((s) => s.claim);
  const busy  = useApp((s) => s.busy);

  useEffect(() => {
    if (!claim) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setState({ claim: null }); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [claim]);

  async function take(offer: ClaimOffer, seat: number) {
    setState({ busy: true });
    const ack = await emit('room:claim', { code: offer.code, seat });
    setState({ busy: false });

    if (ack.ok) { setState({ claim: null }); return; }
    pushToast(ack.error);
    // Somebody got there first. The refusal carries a fresh picker, minus the
    // chair that was taken, so this is a correction rather than a dead end.
    const again = (ack as { claim?: ClaimOffer }).claim;
    if (again) setState({ claim: again });
  }

  return (
    <AnimatePresence>
      {claim && (
        <motion.div
          className="avatar-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.14 } }}
          onClick={() => setState({ claim: null })}
        >
          <motion.div
            className="avatar-sheet claim-sheet"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97, transition: { duration: 0.14 } }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="avatar-sheet-head">
              <h2>Qui es-tu ?</h2>
              <button
                type="button"
                className="side-close"
                onClick={() => setState({ claim: null })}
                aria-label="Fermer"
              >
                ×
              </button>
            </header>

            <p className="claim-hint">
              « {claim.name} » ne te reconnaît pas. Choisis la place que tu occupais.
            </p>

            {claim.seats.length === 0 ? (
              <p className="side-empty">Tous les joueurs sont déjà revenus à cette table.</p>
            ) : (
              <div className="claim-seats">
                {claim.seats.map((s) => (
                  <button
                    key={s.seat}
                    type="button"
                    className="claim-seat"
                    disabled={busy}
                    onClick={() => void take(claim, s.seat)}
                  >
                    <Avatar avatar={s.avatar} name={s.name} size="md" />
                    <span>{s.name}</span>
                  </button>
                ))}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
