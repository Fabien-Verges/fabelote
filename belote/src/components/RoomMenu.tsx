import { useEffect, useRef, useState } from 'react';
import AvatarPicker from './AvatarPicker';
import Sheet from './Sheet';
import { emit, rememberAvatar, rememberName } from '../socket';
import { pushToast, setState, useApp } from '../store';
import type { AvatarId } from '../avatar-list';
import type { RoomView } from '../types';

interface Props {
  room:    RoomView;
  busy:    boolean;
  act:     (event: string, payload?: unknown) => Promise<boolean>;
  /** Ouvre les règles du jeu en cours — la feuille se ferme d'abord. */
  onRules: () => void;
  onClose: () => void;
}

/**
 * Tout ce qu'on fait AU SALON, à un seul endroit.
 *
 * C'étaient trois boutons dans l'en-tête et un panneau entier pour le code
 * d'invitation, posés entre le bouton de lancement et la table : de la place
 * prise en permanence par des gestes qu'on fait une fois. Ils tiennent
 * maintenant derrière un bouton — en haut à droite au navigateur, sous le pouce
 * au téléphone — et la page rend ce qu'elle a gagné au jeu et aux sièges.
 *
 * Ce qui n'y est PAS, volontairement : abandonner une partie en pause. Elle se
 * demande depuis le panneau de la partie en pause, à côté de la donne, du score
 * et de qui manque — c'est-à-dire à côté de ce qu'on jette.
 */
export default function RoomMenu({ room, busy, act, onRules, onClose }: Props) {
  const [copied, setCopied] = useState(false);
  const inviteLink = `${window.location.origin}/?code=${room.code}`;

  // ── Qui vous êtes, changeable d'ici ────────────────────────────────────────
  // On ne choisissait sa tête et son nom qu'à l'accueil, avant d'entrer : une
  // fois assis, il fallait quitter le salon pour se rebaptiser. Les deux vivent
  // maintenant là où l'on est, et partent au serveur qui met le siège à jour
  // pour toute la table.
  const identity = useApp((s) => s.identity);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [name, setName] = useState(identity?.name ?? '');
  const typed = useRef(false);

  // Le nom part une demi-seconde après la dernière frappe : à chaque touche,
  // c'était une diffusion à toute la table par lettre tapée.
  useEffect(() => {
    if (!typed.current) return;
    const clean = name.trim();
    if (!clean || clean === identity?.name) return;
    const handle = window.setTimeout(async () => {
      const ack = await emit<{ name: string }>('room:nickname', { name: clean });
      if (!ack.ok) { pushToast(ack.error); return; }
      rememberName(ack.name);
      if (identity) setState({ identity: { ...identity, name: ack.name } });
    }, 500);
    return () => clearTimeout(handle);
  }, [name, identity]);

  function pickAvatar(next: AvatarId) {
    rememberAvatar(next);
    if (identity) setState({ identity: { ...identity, avatar: next } });
    void emit('room:avatar', { avatar: next });
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard is unavailable outside a secure context and on some mobile
      // browsers; fall back to the legacy selection trick.
      const field = document.createElement('textarea');
      field.value = inviteLink;
      document.body.appendChild(field);
      field.select();
      try { document.execCommand('copy'); setCopied(true); setTimeout(() => setCopied(false), 2000); }
      catch { pushToast('Copie impossible, sélectionne le lien à la main.', 'warn'); }
      field.remove();
    }
  }

  return (
    <Sheet title="Le salon" onClose={onClose}>
      <div className="menu-list">
        {/* La tête et le nom côte à côte : c'est une identité, pas deux
            réglages — la même forme qu'à l'accueil, au même endroit du regard. */}
        <div className="identity menu-identity">
          <AvatarPicker
            value={(identity?.avatar ?? 'av-01') as AvatarId}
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
              autoComplete="nickname"
              onChange={(e) => { typed.current = true; setName(e.target.value); }}
            />
          </label>
        </div>

        <div className="menu-code">
          <span className="code-label">Code du salon</span>
          <strong className="code-value">{room.code}</strong>
          <p className="hint">
            {room.isPrivate
              ? '🔒 Salon privé : il n’apparaît nulle part, seul ce code y mène.'
              : '🔓 Salon public : il est listé sur l’accueil.'}
          </p>
          <button className="btn wide" onClick={() => void copyInvite()}>
            {copied ? '✓ Lien copié' : 'Copier le lien d’invitation'}
          </button>
        </div>

        <button
          className="btn ghost wide"
          onClick={() => { onClose(); onRules(); }}
        >
          📖 Règles — {room.gameLabel}
        </button>

        <button
          className="btn ghost wide menu-quit"
          disabled={busy}
          onClick={() => { void act('room:leave'); onClose(); }}
        >
          ↩ Quitter le salon
        </button>
      </div>
    </Sheet>
  );
}
