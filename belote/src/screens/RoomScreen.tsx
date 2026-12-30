import { useEffect, useState } from 'react';
import Avatar from '../components/Avatar';
import ConsentButton from '../components/ConsentButton';
import FeltBackdrop from '../components/FeltBackdrop';
import GamePicker from '../components/GamePicker';
import RoomMenu from '../components/RoomMenu';
import RulesSheet from '../components/RulesSheet';
import SeatPicker from '../components/SeatPicker';
import SettingsPanel from '../components/SettingsPanel';
import VoiceRoom from '../components/VoiceRoom';
import SoundButton from '../components/SoundButton';
import { emit } from '../socket';
import { pushToast, setState, useApp } from '../store';

export default function RoomScreen() {
  const room = useApp((s) => s.room)!;
  const busy = useApp((s) => s.busy);
  const catalogue = useApp((s) => s.catalogue);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  // Le récap d'une partie en pause vient de room.summary, que le module rend :
  // cet écran ne lit plus rien sur la vue de jeu. C'est l'invariant qui fait
  // qu'ajouter un jeu ne demande aucune branche ici.
  const summary = room.summary;
  /** Dropping a paused game throws the deal away, so it asks twice. */
  const [confirmDrop, setConfirmDrop] = useState(false);

  useEffect(() => {
    if (!confirmDrop) return;
    const t = window.setTimeout(() => setConfirmDrop(false), 5000);
    return () => clearTimeout(t);
  }, [confirmDrop]);

  /** The match is over and this table has not been rearranged since. */
  const finished = room.phase === 'finished';
  /** On a quitté la donne sans quitter le salon : elle tourne encore, sans nous. */
  const away = room.phase === 'playing' && room.youAreAtLobby;
  /** Le jeu se choisit tant qu'aucune donne n'attend. */
  const choosing = !room.paused && !away;

  /** Resolves to whether the server accepted, so a caller can react to the real
   *  outcome rather than to the click. */
  async function act(event: string, payload?: unknown): Promise<boolean> {
    setState({ busy: true });
    const ack = await emit(event, payload);
    setState({ busy: false });
    if (!ack.ok) pushToast(ack.error);
    return ack.ok;
  }

  return (
    // Sans sélecteur de jeu — une donne en pause, ou une partie qui tourne sans
    // nous — il n'y a rien à mettre côte à côte : la page reprend sa largeur de
    // lecture au lieu de s'étirer sur mille pixels pour une seule colonne.
    <div className={`screen room ${choosing ? '' : 'narrow'}`}>
      <FeltBackdrop />

      <header className="room-head">
        <div className="room-title">
          <h1>{room.name}</h1>
          <p className="room-sub">
            {room.paused ? '⏸ Partie en pause' : room.isPrivate ? '🔒 Salon privé' : '🔓 Salon public'}
            {' · '}{room.gameLabel}{' · '}{room.settingsLine}
          </p>
        </div>
        {/* Les deux portes du salon sont la même : elle est en haut à droite là
            où il y a un curseur, et sous le pouce là où il n'y en a pas. Rendues
            toutes les deux, une seule visible — un composant qui interroge la
            largeur clignoterait à chaque redimensionnement, et la feuille de
            style sait déjà répondre. */}
        <div className="head-actions">
          <SoundButton />
          <button className="btn ghost room-menu-btn" onClick={() => setMenuOpen(true)}>
            ⚙ Le salon
          </button>
        </div>
      </header>

      {/* Straight under the title, and sticky from there: this is the one button
          the screen exists for, and it used to sit below the teams, the invite
          and the score picker — three scrolls down on a phone, and off the fold
          even on a desktop. */}
      <section className="panel start-bar">
        {away ? (
          /* La partie tourne encore, sans nous : on l'a quittée sans quitter le
             salon. Le seul bouton qui vaille ici est celui du retour — les
             autres sont en train de jouer, et rien de ce salon ne les concerne
             tant que la donne n'est pas finie. */
          <>
            <p className="start-result">
              La partie continue sans vous · <strong>un remplaçant tient votre place</strong>
            </p>
            <button
              className="btn primary wide"
              disabled={busy}
              onClick={() => void act('game:sitBack')}
            >
              Revenir à la table
            </button>
            <p className="hint">
              Votre main vous attend telle que vous l’avez laissée. Quitter le
              salon, dans « Le salon », est l’autre porte : celle-là rend la place.
            </p>
          </>
        ) : finished ? (
          <>
            {summary && summary.scores.length > 0 && (
              <p className="start-result">
                Partie terminée · <strong>{summary.scores.join(' — ')}</strong>
              </p>
            )}
            {/* The very same agreement as on the scoreboard, read off the room
                view instead of the game view. Whoever is still looking at the
                result and whoever has stepped back here press one button. */}
            <ConsentButton
              seats={room.seats}
              yourSeat={room.yourSeat}
              readySeats={room.rematchVotes}
              label="Revanche"
              disabled={busy}
              onPress={() => void act('game:rematch')}
            />
            <button
              className="btn ghost wide"
              disabled={busy}
              onClick={() => void act('room:viewLobby', { on: false })}
            >
              Revoir le score
            </button>
            <p className="hint">
              Changer les équipes ou le score cible met fin à cette partie : le
              bouton redevient « Lancer la partie ».
            </p>
          </>
        ) : room.paused ? (
          /* Reprendre est l'affaire de la table entière, pas de l'hôte : c'est
             le dernier revenu qui sait que tout le monde est là, et c'est
             souvent lui. Le bouton reste donc ouvert à chacun — et fermé tant
             qu'il manque quelqu'un, ce que le serveur seul décide. */
          <button
            className="btn primary wide"
            disabled={busy || !room.canResume}
            onClick={() => void act('game:resume')}
          >
            {room.canResume || !room.resumeBlocker
              ? 'Reprendre la partie'
              : `Reprendre la partie (${room.resumeBlocker})`}
          </button>
        ) : room.youAreHost ? (
          <button
            className="btn primary wide"
            disabled={busy || !room.canStart}
            onClick={() => void act('room:start')}
          >
            {room.canStart ? 'Lancer la partie' : (room.startBlocker ?? 'En attente')}
          </button>
        ) : (
          <p className="empty">
            {room.canStart
              ? 'Tout le monde est là. En attente du lancement par l’hôte.'
              : (room.startBlocker ?? 'En attente.')}
          </p>
        )}
      </section>

      {room.paused && summary && (
        <section className="panel paused-panel">
          <div className="panel-head">
            <h2>Partie en cours</h2>
            <span className="badge-pause">⏸ en pause</span>
          </div>

          <dl className="paused-facts">
            <dt>Jeu</dt><dd>{room.gameLabel}</dd>
            <dt>Donne</dt><dd>n° {summary.round + 1}</dd>
            {summary.scores.length > 0 && (
              <>
                <dt>Score</dt><dd>{summary.scores.join(' – ')}</dd>
              </>
            )}
            <dt>Réglages</dt><dd>{summary.line}</dd>
          </dl>

          {/* Qui la table attend. Un siège tenu par un REMPLAÇANT compte pour
              son propriétaire : le bot n'était là que le temps d'une absence, et
              l'annoncer comme « ordi » ferait croire que la table est complète
              alors qu'elle attend quelqu'un. */}
          <div className="paused-who">
            {room.seats.map((seat, i) => seat && (
              <span key={i} className={`paused-face ${seat.connected ? 'on' : ''}`}>
                <Avatar avatar={seat.avatar} name={seat.name} size="sm" away={!seat.connected} />
                <em>{seat.name}</em>
                <small>
                  {seat.isBot && !seat.standIn ? 'ordi' : seat.connected ? 'présent' : 'absent'}
                </small>
              </span>
            ))}
          </div>

          <p className="hint">
            Rien ne bouge en attendant. Le code du salon, dans « Le salon »,
            ramène n’importe qui à cette table, depuis n’importe quel navigateur,
            pendant 30 jours.
          </p>

          {/* The deal is thrown away, so the button asks a second time before it
              does it — and only the host is offered the question. Elle reste ici
              plutôt qu'au menu : on jette une donne à côté de la donne. */}
          {room.youAreHost && (
            <button
              className={`btn ghost wide ${confirmDrop ? 'danger' : ''}`}
              disabled={busy}
              onClick={() => {
                if (!confirmDrop) { setConfirmDrop(true); return; }
                setConfirmDrop(false);
                void act('room:toLobby');
              }}
            >
              {confirmDrop
                ? 'Confirmer : abandonner cette partie'
                : 'Annuler la partie en pause'}
            </button>
          )}
        </section>
      )}

      {/* Deux colonnes dès qu'il y a la place, une seule sinon — et l'ORDRE DU
          DOM est celui du téléphone : le jeu, puis la table. C'est le choix qui
          commande tous les autres (la taille de la table, les équipes, les
          réglages, le bouton du haut), et il vivait au bas de la page. */}
      <div className={`room-cols ${choosing ? '' : 'single'}`}>
        {/* Une donne attend : le jeu ne se change plus, et sa colonne n'existe
            pas — une colonne vide en laisserait la moitié de la page blanche. */}
        {choosing && (
          <div className="room-col">
            <section className="panel">
              <h2>Le jeu</h2>
              <GamePicker room={room} catalogue={catalogue} busy={busy} act={act} />
              <SettingsPanel room={room} catalogue={catalogue} busy={busy} act={act} />
            </section>
          </div>
        )}

        <div className="room-col">
          <section className="panel">
            <h2>{room.teams.kind === 'fixed' ? 'Équipes' : 'À table'}</h2>
            <SeatPicker room={room} busy={busy} act={act} />
          </section>

          {/* Ceux qui sont là sans être à table. Le panneau n'existe que
              lorsqu'il y a quelqu'un dedans : une salle d'attente vide est une
              case en moins sur un téléphone, pas une information. */}
          {(room.watchers ?? []).length > 0 && (
            <section className="panel">
              <h2>Dans le salon</h2>
              <p className="hint">
                {(room.watchers ?? []).some((w) => w.isYou)
                  ? 'Tu n’as pas de place à cette table. Touche une place libre dès qu’il s’en ouvre une.'
                  : 'Ils attendent une place. Ils entendent et voient tout.'}
              </p>
              <ul className="watchers">
                {(room.watchers ?? []).map((w, i) => (
                  <li key={`${w.name}-${i}`} className={`watcher ${w.isYou ? 'you' : ''}`}>
                    <Avatar avatar={w.avatar} name={w.name} size="sm" away={!w.connected} />
                    <span>{w.name}</span>
                    {w.isYou && <em className="tag you">toi</em>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <VoiceRoom />
        </div>
      </div>

      {/* Le pouce n'atteint pas le haut d'un téléphone. Masquée par la feuille de
          style partout ailleurs, où le même bouton vit dans l'en-tête. */}
      <nav className="room-bar">
        <button className="btn" onClick={() => setMenuOpen(true)}>⚙ Le salon</button>
        <button className="btn ghost" onClick={() => setRulesOpen(true)}>📖 Règles</button>
      </nav>

      {menuOpen && (
        <RoomMenu
          room={room}
          busy={busy}
          act={act}
          onRules={() => setRulesOpen(true)}
          onClose={() => setMenuOpen(false)}
        />
      )}

      {rulesOpen && (
        <RulesSheet
          gameId={room.gameId}
          label={room.gameLabel}
          onClose={() => setRulesOpen(false)}
        />
      )}
    </div>
  );
}
