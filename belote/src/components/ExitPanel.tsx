import { useState } from 'react';
import { motion } from 'motion/react';
import { emit } from '../socket';
import { pushToast, useApp } from '../store';

/**
 * La seule porte de sortie d'une partie, la même aux six tapis.
 *
 * Il y en avait deux jeux de portes : la belote offrait trois choix réservés à
 * l'hôte — revenir au salon, mettre en pause, partir pour de bon — et les cinq
 * autres jeux un unique « Mettre en pause » posé au bas du panneau latéral. Un
 * joueur qui devait s'absenter n'avait donc, selon le jeu et selon qu'il était
 * hôte ou non, ni le même bouton ni le même droit.
 *
 * Deux portes suffisent, et elles se distinguent par CE QU'ELLES FONT À LA
 * TABLE, pas par qui les pousse :
 *
 *   — la pause arrête tout le monde et garde la donne ;
 *   — quitter n'arrête personne et ne garde que votre place.
 *
 * Les deux sont ouvertes à tout le monde. Abandonner pour de bon une partie mise
 * en pause reste le geste de l'hôte, mais il se demande depuis le salon : c'est
 * là qu'on voit ce qu'on jette.
 */
export default function ExitPanel({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  /**
   * Sans chaise, ces deux portes n'ouvrent sur rien : on ne met pas en pause une
   * donne qu'on ne joue pas, et l'on ne peut pas quitter une table où l'on n'est
   * pas assis. Un spectateur n'a qu'une sortie, et c'est celle du salon.
   */
  const seated = useApp((s) => s.room?.yourSeat ?? null) !== null;
  /**
   * La partie est FINIE : il n'y a plus de donne à interrompre.
   *
   * Ces deux portes s'adressaient au milieu d'une partie — arrêter la donne pour
   * tout le monde, ou la quitter en laissant un remplaçant. Devant un tableau
   * final, elles n'ouvrent sur rien : le serveur répondait « Aucune partie en
   * cours », et l'on se retrouvait enfermé devant le score.
   */
  const over = useApp((s) => s.room?.phase) === 'finished';

  async function act(event: string) {
    setBusy(true);
    const ack = await emit(event, {});
    setBusy(false);
    if (!ack.ok) { pushToast(ack.error); return; }
    onClose();
  }

  return (
    <motion.div
      className="exit-modal"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className="sheet exit-sheet"
        // Un repère stable pour les vérifications automatiques, comme
        // `data-game` sur les tuiles du salon : les titres sont du français
        // accentué et mis en capitales par la feuille de style, l'état non.
        data-phase={over ? 'finished' : 'playing'}
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.97, transition: { duration: 0.14 } }}
        transition={{ type: 'spring', stiffness: 300, damping: 26 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{!seated || over ? 'Quitter' : 'Interrompre la partie'}</h2>

        {seated && over && (
          <div className="exit-choice">
            <button
              className="btn primary wide"
              disabled={busy}
              onClick={() => void act('room:viewLobby')}
            >
              ↩ Revenir au salon
            </button>
            <small>
              La partie reste terminée et le tableau final reste affiché pour qui
              le lit encore. Vous gardez votre place, et la revanche vous attend
              là-bas, au même bouton.
            </small>
          </div>
        )}

        {!seated && (
          <div className="exit-choice">
            <button className="btn primary wide" disabled={busy} onClick={() => void act('room:leave')}>
              ↩ Quitter le salon
            </button>
            <small>
              Vous regardez cette partie sans y jouer. Partir ne dérange
              personne à la table, et le lien du salon vous y ramène.
            </small>
          </div>
        )}

        {seated && !over && (
          <div className="exit-choice">
            <button className="btn primary wide" disabled={busy} onClick={() => void act('game:pause')}>
              ⏸ Mettre la partie en pause
            </button>
            <small>
              Tout le monde revient au salon et la donne est gelée telle quelle,
              conservée 30 jours. Il faudra être au complet pour la reprendre.
            </small>
          </div>
        )}

        {seated && !over && (
          <div className="exit-choice">
            <button className="btn wide" disabled={busy} onClick={() => void act('game:stepAway')}>
              ↩ Quitter la partie
            </button>
            <small>
              Vous seul revenez au salon ; les autres continuent, un remplaçant
              joue votre main. Votre place vous reste, et vous
              pouvez vous rasseoir quand vous voulez.
            </small>
          </div>
        )}

        {seated && over && (
          <div className="exit-choice">
            <button className="btn ghost wide" disabled={busy} onClick={() => void act('room:leave')}>
              ↩ Quitter le salon
            </button>
            <small>Votre place se libère pour quelqu’un d’autre.</small>
          </div>
        )}

        <button className="btn ghost wide" disabled={busy} onClick={onClose}>
          Annuler
        </button>
      </motion.div>
    </motion.div>
  );
}
