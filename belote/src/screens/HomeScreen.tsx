import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import AvatarPicker from '../components/AvatarPicker';
import Sheet from '../components/Sheet';
import { APP_NAME, APP_TAGLINE } from '../lib/app';
import FeltBackdrop from '../components/FeltBackdrop';
import PausedList from '../components/PausedList';
import RoomList from '../components/RoomList';
import SoundButton from '../components/SoundButton';
import { isAvatarId, randomAvatar, type AvatarId } from '../avatar-list';
import { refreshPaused } from '../App';
import { useIsPhone } from '../lib/media';
import {
  emit, rememberAvatar, rememberCode, rememberIdentity, rememberName, storedCodes,
  storedIdentity,
} from '../socket';
import { absorbHello, pushToast, setState, useApp } from '../store';
import {
  type ClaimOffer, type GameCatalogueEntry, type PausedSummary, type RoomSummary,
  type RoomView,
} from '../types';

/** Placeholder nicknames, in the spirit of a Sunday afternoon at the bistro. */
const TABLE_NAMES = [
  'Jean-Michel Atout', 'La Belote Masquée', 'Roger Dix-de-Der', 'Mémé Capot',
  'Le Valet Fou', 'Ginette la Coupe', 'Tonton Trèfle', 'Bébert le Preneur',
  'Josette Rebelote', 'Le Marquis de Pique', 'Dédé Sans-Atout', 'Marcelle la Chute',
  'Riton Belote', 'La Comtesse de Cœur', 'Fanfan la Coinche', 'Nono Neuf-d’Atout',
];

export default function HomeScreen() {
  const identity    = useApp((s) => s.identity);
  const lobbyRooms  = useApp((s) => s.lobbyRooms);
  const pendingCode = useApp((s) => s.pendingCode);
  const paused      = useApp((s) => s.paused);
  const busy        = useApp((s) => s.busy);
  const connected   = useApp((s) => s.connected);

  // Seeded straight from localStorage rather than from `identity`: the identity
  // only lands once the server has answered `hello`, and a useState initialiser
  // runs exactly once — so waiting for it left the form blank on every return
  // visit, profile remembered or not.
  const [remembered] = useState(() => storedIdentity());
  const [name, setName]     = useState(remembered.name ?? '');
  // A first-time visitor gets a face at random rather than always the same one,
  // and it is written down straight away so a refresh does not reroll it.
  const [avatar, setAvatar] = useState<AvatarId>(() => {
    if (isAvatarId(remembered.avatar)) return remembered.avatar;
    const drawn = randomAvatar();
    rememberAvatar(drawn);
    return drawn;
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  // A form that unfolds inside a panel works on a desktop, where the panel has
  // room. On a phone it pushes half the page below the fold and hides its own
  // submit button, so there it becomes a sheet of its own.
  const phone = useIsPhone();

  // A nom de table, drawn once per visit. Only ever a placeholder — an empty
  // field must stay empty, so nobody ends up called "Le Roi du Capot" by accident.
  const [suggestion] = useState(() => TABLE_NAMES[Math.floor(Math.random() * TABLE_NAMES.length)]);
  const [joinCode, setJoin] = useState(pendingCode);
  const [creating, setCreating] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [isPrivate, setPrivate] = useState(false);

  // The invite link lands with ?code=ABCDE; reflect it into the form even if it
  // arrives after the first render (identity resolves asynchronously).
  useEffect(() => { if (pendingCode) setJoin(pendingCode); }, [pendingCode]);

  // Belt and braces: if the identity comes back from the server and the field is
  // still untouched, adopt it.
  useEffect(() => {
    if (!identity) return;
    setName((n) => (n.trim() === '' ? identity.name : n));
  }, [identity?.playerId]);

  useEffect(() => {
    if (!connected) return;
    emit('lobby:subscribe');
    return () => { emit('lobby:unsubscribe'); };
  }, [connected]);

  // And re-run the search whenever the identity behind that name changes.
  useEffect(() => {
    if (!connected || !identity) return;
    const handle = window.setTimeout(() => { void refreshPaused(); }, 400);
    return () => clearTimeout(handle);
  }, [connected, identity?.name, identity?.playerId]);

  const trimmedName = name.trim();
  const nameReady   = trimmedName.length > 0;

  async function ensureIdentity(): Promise<boolean> {
    if (!nameReady) {
      pushToast('Donne-nous ton petit nom d’abord.', 'warn');
      return false;
    }
    if (trimmedName === identity?.name && avatar === identity?.avatar) return true;

    rememberAvatar(avatar);

    const ack = await emit<{
      playerId: string; token: string; name: string; avatar: string;
      paused?: PausedSummary[]; games?: GameCatalogueEntry[]; voice?: boolean;
    }>(
      'hello',
      {
        playerId: identity?.playerId, token: identity?.token, name: trimmedName, avatar,
        codes: storedCodes(),
      }
    );
    if (!ack.ok) { pushToast(ack.error); return false; }
    // Le catalogue arrive ici pour un nouveau venu : c'est SON hello, pas celui
    // d'App, qui répond en premier.
    absorbHello(ack);

    const mine = {
      playerId: ack.playerId, token: ack.token, name: ack.name, avatar: ack.avatar,
    };
    // The token is what proves a seat is ours. Storing only the name and the
    // avatar meant a first-time player who closed their tab mid-game came back
    // as a stranger, unable to take their seat off the stand-in.
    rememberIdentity(mine);
    setState({ identity: mine });
    return true;
  }

  // A nickname is half of how a paused game finds its player, so it has to reach
  // the server before anything is clicked: somebody arriving on a fresh browser
  // and typing yesterday's name would otherwise be told there is nothing waiting
  // for them. Debounced — this runs on every keystroke.
  useEffect(() => {
    if (!connected || trimmedName === '' || trimmedName === identity?.name) return;
    const handle = window.setTimeout(() => { void ensureIdentity(); }, 500);
    return () => clearTimeout(handle);
  }, [connected, trimmedName]);

  function pickAvatar(next: AvatarId) {
    setAvatar(next);
    rememberAvatar(next);
    // Only worth a round trip once we have an identity to attach it to.
    if (identity) void emit('room:avatar', { avatar: next });
  }

  async function handleCreate() {
    if (!(await ensureIdentity())) return;
    setState({ busy: true });
    const ack = await emit<{ code: string }>('room:create', {
      name: roomName.trim() || `Partie de ${trimmedName}`,
      isPrivate,
    });
    setState({ busy: false });
    if (!ack.ok) pushToast(ack.error);
  }

  async function handleJoin(code: string) {
    if (!(await ensureIdentity())) return;
    if (!code.trim()) { pushToast('Saisis un code de salon.', 'warn'); return; }

    const clean = code.trim().toUpperCase();
    setState({ busy: true });
    const ack = await emit<{ room?: RoomView; claim?: ClaimOffer }>('room:join', { code: clean });
    setState({ busy: false });

    if (!ack.ok) { pushToast(ack.error); return; }
    clearInviteCode();
    rememberCode(clean);

    // A paused game that cannot place us hands back a list of empty chairs
    // instead of a room: we say who we were, then we are in.
    if (ack.claim) setState({ claim: ack.claim });
  }

  function handleResume(game: PausedSummary) {
    // Found by nickname alone, so the code has not been proved: it gets typed.
    if (!game.code) {
      pushToast(`« ${game.name} » : saisis le code de la partie pour la reprendre.`, 'info');
      document.getElementById('join-code')?.focus();
      return;
    }
    void handleJoin(game.code);
  }

  function handleRowJoin(room: RoomSummary) {
    // A public room carries its code in the listing, so one click is enough.
    // A private one does not: its code is the password and the player types it.
    if (room.code) { void handleJoin(room.code); return; }
    pushToast(`« ${room.name} » est privé : saisis son code pour entrer.`, 'info');
    document.getElementById('join-code')?.focus();
  }

  // Panels arrive one after the other rather than all at once: a staggered
  // entrance reads as the page assembling itself, not as a slow render.
  const step = (i: number) => ({
    initial: { opacity: 0, y: 16 },
    animate: { opacity: 1, y: 0 },
    transition: { delay: 0.06 * i, type: 'spring' as const, stiffness: 260, damping: 26 },
  });

  const createFields = (
    <>
      <label className="field">
        <span>Nom du salon</span>
        <input
          value={roomName}
          maxLength={40}
          placeholder={`Partie de ${trimmedName || suggestion}`}
          onChange={(e) => setRoomName(e.target.value)}
        />
      </label>

      <fieldset className="field">
        <legend>Accès</legend>
        <div className="choices">
          <button
            className={`choice ${!isPrivate ? 'on' : ''}`}
            onClick={() => setPrivate(false)}
          >
            🔓 Public
            <small>Visible de tous, entrée libre</small>
          </button>
          <button
            className={`choice ${isPrivate ? 'on' : ''}`}
            onClick={() => setPrivate(true)}
          >
            🔒 Privé
            <small>Visible, mais code exigé</small>
          </button>
        </div>
      </fieldset>

      {/* Ni le jeu ni ses réglages ne sont choisis ici. Ils le sont dans le
          salon, où toute la table les voit et où l'hôte peut changer d'avis —
          et cet écran, le plus chargé de l'app, y perd un champ. */}
    </>
  );

  return (
    <div className="screen home">
      <FeltBackdrop />

      <motion.header
        className="home-head"
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 200, damping: 22 }}
      >
        <SoundButton />
        <h1>{APP_NAME}</h1>
        <p>{APP_TAGLINE}</p>
      </motion.header>

      <motion.section className="panel" {...step(1)}>
        {/* Face and name side by side: they are one identity, not two settings. */}
        <div className="identity">
          <AvatarPicker
            value={avatar}
            open={pickerOpen}
            onOpen={() => setPickerOpen(true)}
            onClose={() => setPickerOpen(false)}
            onChange={pickAvatar}
          />

          <label className="field identity-name">
            <span>Ton petit nom</span>
            <input
              value={name}
              maxLength={20}
              placeholder={suggestion}
              autoComplete="nickname"
              onChange={(e) => {
                setName(e.target.value);
                // Remembered as it is typed, exactly like the avatar. Saving it
                // only when a room is created left the two out of step: refresh
                // and you got the new critter with the old name.
                rememberName(e.target.value.trim());
              }}
            />
          </label>
        </div>
      </motion.section>

      {paused.length > 0 && (
        <motion.section className="panel paused-panel" {...step(2)}>
          <div className="panel-head">
            <h2>Parties en pause</h2>
            <span className="badge-pause">⏸ {paused.length}</span>
          </div>
          <p className="hint">
            Reprise possible pendant 30 jours. Le lien donné au moment de la pause
            fonctionne depuis n’importe quel navigateur.
          </p>
          <PausedList games={paused} busy={busy} onResume={handleResume} />
        </motion.section>
      )}

      <motion.section className="panel" {...step(2)}>
        <h2>Rejoindre une partie</h2>
        <div className="join-row">
          <input
            id="join-code"
            className="code-input"
            value={joinCode}
            maxLength={5}
            placeholder="CODE"
            autoCapitalize="characters"
            onChange={(e) => setJoin(e.target.value.toUpperCase())}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleJoin(joinCode); }}
          />
          <button className="btn" disabled={busy} onClick={() => void handleJoin(joinCode)}>
            Rejoindre
          </button>
        </div>
      </motion.section>

      <motion.section className="panel" {...step(3)}>
        <div className="panel-head">
          <h2>Salons ouverts</h2>
          {!connected && <span className="badge-off">hors ligne</span>}
        </div>
        <RoomList rooms={lobbyRooms} busy={busy} onJoin={handleRowJoin} />
      </motion.section>

      <motion.section className="panel" {...step(4)}>
        {!creating || phone ? (
          <button className="btn primary wide" onClick={() => setCreating(true)}>
            Créer un salon
          </button>
        ) : (
          <motion.div
            className="create-form"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <h2>Nouveau salon</h2>
            {createFields}
            <div className="row-end">
              <button className="btn ghost" onClick={() => setCreating(false)}>Annuler</button>
              <button className="btn primary" disabled={busy} onClick={() => void handleCreate()}>
                Créer
              </button>
            </div>
          </motion.div>
        )}
      </motion.section>

      <AnimatePresence>
        {creating && phone && (
          <Sheet
            title="Nouveau salon"
            variant="form-sheet"
            onClose={() => setCreating(false)}
            foot={
              <>
                <button className="btn ghost" onClick={() => setCreating(false)}>Annuler</button>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void handleCreate()}
                >
                  Créer le salon
                </button>
              </>
            }
          >
            {createFields}
          </Sheet>
        )}
      </AnimatePresence>

      {/* Les cartes, les avatars et les émojis viennent de projets libres ; la
          page qui les crédite se gagne un lien discret plutôt qu'un panneau. */}
      <button className="about-link" onClick={() => setState({ route: 'about' })}>
        À propos & crédits
      </button>
    </div>
  );
}

/** Drops ?code= from the address bar once it has been used. */
export function clearInviteCode(): void {
  setState({ pendingCode: '' });
  if (window.location.search) {
    window.history.replaceState({}, '', window.location.pathname);
  }
}
