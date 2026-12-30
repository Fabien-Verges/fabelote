import { Fragment, useEffect, useRef, useState } from 'react';
import { motion, type PanInfo } from 'motion/react';
import Avatar from './Avatar';
import * as sfx from '../lib/sfx';
import { TAP_QUERY, useMedia } from '../lib/media';
import type { RoomView, SeatView, TeamLayout } from '../types';

type Act = (event: string, payload?: unknown) => Promise<boolean>;

interface Props {
  room: RoomView;
  busy: boolean;
  act:  Act;
}

/**
 * Teams are (0,2) against (1,3), which is invisible in a flat list — hence two
 * clearly separated columns, stacked into one on a narrow screen.
 *
 * An avatar is dragged from one slot to another — except where the pointer is a
 * finger, and every drag fights the page for the gesture. There it is two taps
 * instead: pick a player up, then tap where they should sit.
 *
 * Ce composant dit lui-même ce qu'on peut faire de ses sièges. La phrase vivait
 * dans l'écran au-dessus, qui devait donc reposer la question du geste offert —
 * la même requête média écrite deux fois, à deux endroits, pour une phrase qui
 * change maintenant PENDANT le geste (« Où placer Léa ? »).
 *
 * Slot and Column live at module level on purpose. Declaring them inside the
 * parent would make them a fresh component type on every render, so React would
 * remount the whole subtree — and since starting a drag sets state, the very
 * first movement would tear down the element mid-gesture and nothing would move.
 */
export default function SeatPicker({ room, busy, act }: Props) {
  const slotRefs = useRef<Map<number, HTMLElement>>(new Map());
  const [dragging, setDragging] = useState<number | null>(null);
  const [hovered, setHovered]   = useState<number | null>(null);
  /** The seat picked up by tapping, when dragging is not on offer. */
  const [picked, setPicked]     = useState<number | null>(null);

  // A finger cannot both drag a card and scroll the page it sits on: motion
  // needs `touch-action: none` to drag at all. So the gesture follows the
  // POINTER, not the width — a tablet and a phone lying on its side were being
  // handed a drag that ate their scrolling.
  const tapToMove = useMedia(TAP_QUERY);

  // Le siège pris a pu se vider entre les deux touches — son occupant est parti,
  // ou l'hôte l'a déplacé. Sans ça, la touche suivante envoyait un déplacement
  // depuis une chaise vide, et le salon répondait par une erreur qu'on n'avait
  // rien fait pour mériter.
  useEffect(() => {
    if (picked !== null && !room.seats[picked]) setPicked(null);
  }, [picked, room.seats]);

  // Échap repose le joueur qu'on tenait.
  useEffect(() => {
    if (picked === null) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPicked(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked]);

  /** Which slot sits under the pointer, by distance to centre. */
  function slotAt(pageX: number, pageY: number): number | null {
    const x = pageX - window.scrollX;
    const y = pageY - window.scrollY;

    let best: number | null = null;
    let bestDist = Infinity;
    for (const [seat, node] of slotRefs.current) {
      const r = node.getBoundingClientRect();
      const dist = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      if (dist < bestDist && dist < Math.max(r.width, r.height) * 0.95) {
        best = seat;
        bestDist = dist;
      }
    }
    return best;
  }

  const registerSlot = (seat: number, node: HTMLElement | null) => {
    if (node) slotRefs.current.set(seat, node);
    else slotRefs.current.delete(seat);
  };

  /** Les places ne bougent que hors partie. */
  const open = !busy && (room.phase === 'lobby' || room.phase === 'finished');

  const canMove = (seat: number) => {
    const occupant = room.seats[seat];
    // « finished » compte aussi : le serveur accepte de bouger un siège tant que
    // la partie n'est pas en cours, et le texte d'aide juste au-dessus promet
    // que changer les équipes relance une partie. Ne tester que « lobby »
    // désactivait silencieusement le geste après un match, alors que les boutons
    // de réglage voisins, eux, restaient actifs.
    if (!occupant || !open) return false;
    return occupant.isYou || room.youAreHost;
  };

  const onDrag = (_e: unknown, info: PanInfo) =>
    setHovered(slotAt(info.point.x, info.point.y));

  const onDragEnd = (from: number) => (_e: unknown, info: PanInfo) => {
    const to = slotAt(info.point.x, info.point.y);
    setDragging(null);
    setHovered(null);
    if (to !== null && to !== from) void act('room:seat', { fromSeat: from, toSeat: to });
  };

  /** Two-tap move: pick a player up, then tap the seat they should take. */
  function tap(seat: number): void {
    if (busy) return;
    if (picked !== null) {
      if (picked !== seat) void act('room:seat', { fromSeat: picked, toSeat: seat });
      setPicked(null);
      return;
    }
    if (canMove(seat)) { setPicked(seat); return; }
    // An empty seat with nothing picked up is still just "sit here".
    if (!room.seats[seat]) void sit(seat);
  }

  /**
   * S'installer sur une place libre.
   *
   * Deux gestes différents sous un même mot : celui qui a déjà une chaise se
   * DÉPLACE, celui qui n'en a pas s'ASSIED. Le serveur ne peut pas déplacer
   * quelqu'un depuis nulle part, d'où les deux événements.
   */
  function sit(seat: number): void {
    if (busy) return;
    if (room.yourSeat === null) void act('room:sit', { seat });
    else void act('room:seat', { fromSeat: room.yourSeat, toSeat: seat });
  }

  const common = {
    room, busy, act, dragging, hovered, canMove, registerSlot,
    onDragStart: setDragging, onDrag, onDragEnd,
    tapToMove, picked, onTap: tap, onSit: sit, open,
  };

  const teams = room.teams;
  const swap = swapTarget(room);

  return (
    <>
      {/* La même ligne dit trois choses selon le moment : ce qu'on peut faire,
          qui l'on tient, et comment reposer. Un nœud unique, de hauteur figée :
          passer de une à deux lignes en plein geste décalerait les sièges qu'on
          vise. */}
      <p className="hint seat-hint">
        {picked !== null && room.seats[picked] ? (
          <>
            <strong>Où placer {room.seats[picked]?.name} ?</strong>{' '}
            Touche un siège.{' '}
            <button className="link-btn" onClick={() => setPicked(null)}>Annuler</button>
          </>
        ) : (
          hintFor(room, tapToMove)
        )}
      </p>

      {teams.kind === 'fixed' ? (
        // Équipes fixes : deux colonnes et un « contre » entre elles. Pour la
        // belote et la coinche, c'est exactement ce que rendait la version
        // précédente.
        <div className="picker">
          {teams.teams.map((seats, i) => (
            <Fragment key={i}>
              {i > 0 && <div className="picker-vs"><span>contre</span></div>}
              <Column label={teams.labels[i]} seats={seats} {...common} />
            </Fragment>
          ))}
        </div>
      ) : (
        // Chacun pour soi, ou des partenaires qui n'apparaîtront qu'en cours de
        // partie : une seule liste, dans l'ordre de la table. En grille dès que
        // la place le permet, sans quoi huit sièges font huit écrans à faire
        // défiler.
        <div className="picker solo">
          <Column
            label={teams.kind === 'dynamic' ? teams.label : 'Ordre de la table'}
            seats={room.seats.map((_, i) => i)}
            {...common}
          />
        </div>
      )}

      {/* Changer de camp sans savoir glisser. Le geste existait — traîner son
          avatar par-dessus la ligne — et n'existait qu'à la souris : sur une
          tablette et sur un téléphone il fallait deviner les deux touches.
          Offert seulement quand la place d'en face est libre : un échange, lui,
          demande de choisir AVEC QUI, et cela, seuls le doigt ou la souris
          savent le dire. */}
      {swap && open && (
        <button
          className="btn ghost sm seat-swap"
          disabled={busy}
          onClick={() => void act('room:seat', { fromSeat: swap.from, toSeat: swap.to })}
        >
          ⇄ Passer dans « {swap.label} »
        </button>
      )}
    </>
  );
}

/**
 * Le siège d'en face vers lequel on peut passer d'un bouton, s'il y en a un.
 * Ne lit que `room.teams` — la belote et la coinche n'y sont nommées nulle part.
 */
function swapTarget(room: RoomView): { from: number; to: number; label: string } | null {
  const teams = room.teams;
  if (teams.kind !== 'fixed' || room.yourSeat === null) return null;

  const mine = teams.teams.findIndex((seats) => seats.includes(room.yourSeat!));
  if (mine < 0) return null;

  for (let i = 0; i < teams.teams.length; i++) {
    if (i === mine) continue;
    const free = teams.teams[i].find((seat) => !room.seats[seat]);
    if (free !== undefined) {
      return { from: room.yourSeat, to: free, label: teams.labels[i] ?? 'l’autre équipe' };
    }
  }
  return null;
}

/**
 * Ce que le joueur peut faire des sièges, dit dans les mots de la disposition
 * qui est devant lui. C'étaient trois ternaires imbriqués sur « équipe » ; à
 * quatre jeux de plus, dont certains sans équipes, c'est une table.
 */
function hintFor(room: RoomView, tapToMove: boolean): string {
  if (room.paused) return 'Les places sont figées tant que la partie est en pause.';
  if (room.phase === 'playing') return 'Les places sont figées : la partie est en cours.';

  // Sans chaise, il n'y a rien à faire glisser : il y a une place à prendre.
  if (room.yourSeat === null) {
    return room.seats.some((s) => s === null)
      ? 'Touche une place libre pour t’asseoir à cette table.'
      : 'La table est complète. Tu prendras la première place qui se libère.';
  }

  // Court : les sièges disent eux-mêmes « S'asseoir ici », et la ligne devient
  // « Où placer Léa ? » dès qu'on tient quelqu'un. La phrase n'a plus à décrire
  // ce que l'écran montre.
  const move = tapToMove
    ? room.youAreHost
      ? 'Touche un joueur, puis sa nouvelle place.'
      : 'Touche une place libre pour t’y asseoir.'
    : room.youAreHost
      ? sides(room.teams)
      : 'Fais glisser ton avatar pour changer de place.';

  return room.youAreHost ? `${move} 🤖 confie un siège à l’ordinateur.` : move;
}

function sides(teams: TeamLayout): string {
  if (teams.kind === 'fixed') {
    return 'Fais glisser les avatars d’une équipe à l’autre.';
  }
  return 'Fais glisser les avatars pour changer l’ordre de la table.';
}

// ── Column ───────────────────────────────────────────────────────────────────

interface ColumnProps extends SlotShared {
  label: string;
  seats: readonly number[];
}

function Column({ label, seats, ...shared }: ColumnProps) {
  return (
    <div className="picker-col">
      <h3>{label}</h3>
      {seats.map((seat) => (
        <Slot key={seat} seat={seat} occupant={shared.room.seats[seat]} {...shared} />
      ))}
    </div>
  );
}

// ── Slot ─────────────────────────────────────────────────────────────────────

interface SlotShared {
  room:         RoomView;
  busy:         boolean;
  act:          Act;
  dragging:     number | null;
  hovered:      number | null;
  canMove:      (seat: number) => boolean;
  registerSlot: (seat: number, node: HTMLElement | null) => void;
  onDragStart:  (seat: number) => void;
  onDrag:       (e: unknown, info: PanInfo) => void;
  onDragEnd:    (from: number) => (e: unknown, info: PanInfo) => void;
  /** True where dragging is off and seats change hands by tapping twice. */
  tapToMove:    boolean;
  picked:       number | null;
  onTap:        (seat: number) => void;
  onSit:        (seat: number) => void;
  /** Les places peuvent changer de main : ni partie en cours, ni attente. */
  open:         boolean;
}

interface SlotProps extends SlotShared {
  seat:     number;
  occupant: SeatView | null;
}

/** Ce que cette place libre ferait si on la touchait, dit avec des mots. */
function emptyLabel(
  room: RoomView, picked: number | null, open: boolean,
): string {
  if (!open) return 'Place libre';
  if (picked !== null) return `Placer ${room.seats[picked]?.name ?? 'ici'}`;
  return 'S’asseoir ici';
}

function Slot({
  seat, occupant, room, busy, act, dragging, hovered, canMove, registerSlot,
  onDragStart, onDrag, onDragEnd, tapToMove, picked, onTap, onSit, open,
}: SlotProps) {
  const isTarget = tapToMove
    ? picked !== null && picked !== seat
    : hovered === seat && dragging !== null && dragging !== seat;

  /** Un siège qu'on peut viser en ce moment : il s'annonce AVANT d'être touché. */
  const reachable = picked !== null && picked !== seat;
  /** Ce que la touche ferait ici, une fois quelqu'un en main. */
  const wouldSwap = reachable && !!occupant;

  const actionable = open && (canMove(seat) || !occupant);

  const activate = () => {
    if (tapToMove) { onTap(seat); return; }
    if (!occupant && !busy) onSit(seat);
  };

  return (
    <div
      ref={(node) => registerSlot(seat, node)}
      className={[
        'slot',
        occupant ? '' : 'empty',
        isTarget ? 'target' : '',
        reachable ? 'reachable' : '',
        picked === seat ? 'picked' : '',
      ].filter(Boolean).join(' ')}
      // Le clavier n'avait aucun chemin vers les sièges : `.slot` est un div
      // parce qu'il CONTIENT déjà des boutons (🤖, ×), et des boutons imbriqués
      // sont invalides. Le rôle et l'index suffisent à rouvrir la porte.
      role={actionable ? 'button' : undefined}
      tabIndex={actionable ? 0 : undefined}
      onKeyDown={(e) => {
        if (!actionable) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
      }}
      onClick={activate}
    >
      {occupant ? (
        <motion.div
          className={`slot-card ${occupant.isYou ? 'you' : ''} ${occupant.connected ? '' : 'away'}`}
          drag={!tapToMove && canMove(seat)}
          dragSnapToOrigin
          dragElastic={0.15}
          dragMomentum={false}
          whileDrag={{ scale: 1.06, zIndex: 60, cursor: 'grabbing' }}
          onDragStart={() => onDragStart(seat)}
          onDrag={onDrag}
          onDragEnd={onDragEnd(seat)}
        >
          <Avatar avatar={occupant.avatar} name={occupant.name} away={!occupant.connected} />
          <span className="slot-name">
            {occupant.name}
            <span className="slot-tags">
              {/* Un REMPLAÇANT n'est pas un bot de plus : c'est la chaise de
                  quelqu'un, tenue le temps qu'il revienne. L'annoncer « bot »
                  faisait lire « Josette · bot · toi » à Josette elle-même. */}
              {occupant.isBot && !occupant.standIn && <em className="tag bot">bot</em>}
              {occupant.standIn && <em className="tag away">remplacé</em>}
              {occupant.isHost && <em className="tag host">hôte</em>}
              {occupant.isYou && <em className="tag you">toi</em>}
              {!occupant.connected && !occupant.isBot && <em className="tag away">absent</em>}
              {room.voice.some((v) => v.seat === seat) && (
                <em className="tag voice" title="Dans le salon vocal">🎙️</em>
              )}
            </span>
          </span>

          {/* Le serveur échange les deux occupants : le dire avant, plutôt que
              de laisser découvrir qu'on a déplacé quelqu'un d'autre. */}
          {wouldSwap && <em className="slot-swaphint">Échanger</em>}

          {room.youAreHost && !occupant.isYou && (
            <button
              className="slot-remove"
              title={occupant.isBot ? 'Retirer ce bot' : `Expulser ${occupant.name}`}
              disabled={busy}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                void act(
                  occupant.isBot ? 'room:bot' : 'room:kick',
                  occupant.isBot ? { seat, add: false } : { seat },
                );
              }}
            >
              ×
            </button>
          )}
        </motion.div>
      ) : (
        <div className="slot-empty">
          <span className="slot-plus">+</span>
          <span className="slot-hint">{emptyLabel(room, picked, open)}</span>
          {room.youAreHost && (
            <button
              className="slot-bot"
              title="Confier ce siège à l’ordinateur"
              disabled={busy}
              // The sound waits for the server: the ack lands after the room has
              // already been broadcast, so the blip and the robot arrive together
              // instead of the blip running a round trip ahead of it.
              onClick={(e) => {
                e.stopPropagation();
                void act('room:bot', { seat, add: true }).then((ok) => { if (ok) sfx.botAdded(); });
              }}
            >
              🤖
            </button>
          )}
        </div>
      )}
    </div>
  );
}
