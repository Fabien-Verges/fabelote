// ── Le tapis du tamalou ──────────────────────────────────────────────────────
// Ni pli ni éventail. Chacun a quatre cartes en carré devant lui, face cachée,
// et le milieu porte le talon et la défausse.
//
// Ce board a une particularité qu'aucun autre n'a : il tient une MÉMOIRE
// LOCALE. Le serveur n'envoie jamais le contenu d'une grille, pas même la vôtre
// — il envoie un `reveal` adressé à vous seul, une fois, au moment où vous
// regardez. Ce fichier le garde quelques secondes, l'affiche, puis l'oublie.
//
// C'est délibérément fragile : recharger l'onglet efface tout. L'alternative
// serait de garder un aide-mémoire côté serveur, c'est-à-dire de jouer à la
// place du joueur. Se souvenir EST le jeu.

import './theme.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import PlayingCard from '../../components/PlayingCard';
import CardFace from '../../components/CardFace';
import TableSeat from '../../components/TableSeat';
import ConsentButton from '../../components/ConsentButton';
import ReactionPicker from '../../components/ReactionPicker';
import SoundButton from '../../components/SoundButton';
import ExitPanel from '../../components/ExitPanel';
import RulesSheet from '../../components/RulesSheet';
import VoiceControls from '../../components/VoiceControls';
import MicIcon from '../../components/MicIcon';
import Confetti from '../../components/Confetti';
import { loadDeck } from '../../lib/cards';
import { useBox } from '../../lib/useBox';
import * as sfx from '../../lib/sfx';
import * as voice from '../../lib/voice';
import { useMedia } from '../../lib/media';
import { emit } from '../../socket';
import { pushToast, useApp } from '../../store';
import type { Card, GameEvent, Reaction } from '../../types';
import type { TamalouView } from './view';
import {
  Box, DropZone, GRID_SIZE, Placement, discardPoint, gridAnchor, gridCardSize, gridPlacement,
  heldCardSize, seatPoint, slotCardSize, stockPoint, visualOfN, zoneAt,
} from './geometry';
import { promptLayout } from '../../lib/prompt';

/** Combien de temps une carte regardée reste à l'écran. */
const REMEMBER_MS = 5000;

/**
 * Ce sur quoi on peut poser une carte. Le tamalou a cinq destinations là où la
 * belote n'en avait qu'une : les quatre emplacements d'un carré, et la défausse.
 */
type Drop =
  | { k: 'slot'; seat: number; index: number }
  | { k: 'discard' };

/** Deux cibles sont la même quand elles désignent la même chose. */
function sameDrop(a: Drop | null, b: Drop | null): boolean {
  if (!a || !b) return a === b;
  if (a.k === 'discard' || b.k === 'discard') return a.k === b.k;
  return a.seat === b.seat && a.index === b.index;
}

/**
 * Combien de temps une carte reste en vol. Le tamalou n'a pas de pause à
 * regarder — le serveur enchaîne les tours — donc ce délai n'existe que sur le
 * tapis, et il est court : il double le tour, il ne le retarde pas.
 */
const FLIGHT_MS = 620;

/**
 * Un échange se raconte en TROIS TEMPS, et c'est tout l'objet de ces trois
 * nombres. Les deux vols partaient ensemble : on voyait une carte arriver et une
 * autre partir dans la même image, sans jamais lire laquelle des quatre venait
 * d'être remplacée. Maintenant la carte descend sur son carré, le carré s'allume,
 * et l'ancienne s'en va ensuite — dans cet ordre, et à cette vitesse-là.
 */
const DROP_MS  = 420;   // la carte tenue se pose sur le carré visé
const LIFT_AT  = 380;   // l'ancienne s'en détache, presque aussitôt
const TOSS_MS  = 520;   // et rejoint la défausse en se retournant

/** Combien de temps le carré touché reste allumé après le passage. */
const SHINE_MS = 900;

/**
 * Le temps qu'une carte qu'on découvre reste en grand au milieu du tapis.
 *
 * Un carré fait cinquante pixels de large sur un téléphone à quatre joueurs :
 * c'est assez pour reconnaître une carte qu'on connaît déjà, pas pour en
 * MÉMORISER une qu'on voit une seule fois et qu'il faudra se rappeler dix tours
 * plus tard. Or s'en souvenir est tout le jeu.
 */
const ZOOM_ONE  = 1700;
/** Le coup d'œil du début en montre deux d'un coup, et il faut les retenir. */
const ZOOM_MANY = 2900;

/**
 * Un endroit du tapis, nommé plutôt que mesuré. Un vol se décide dans le fil
 * d'événements, où la géométrie n'est pas encore connue ; il se traduit en
 * pixels au moment de dessiner, avec la boîte du rendu en cours.
 */
type Spot =
  | { k: 'stock' }
  | { k: 'discard' }
  | { k: 'grid'; seat: number; index: number | null };

/**
 * Une carte qui traverse le tapis. C'est tout ce qui manquait à ce jeu : le
 * serveur dit « il a pioché » et « il a jeté », et jusqu'ici les cartes
 * apparaissaient et disparaissaient sur place, sans jamais dire d'où ni chez qui.
 */
interface Flight {
  key:    string;
  card:   Card | null;
  from:   Spot;
  to:     Spot;
  /** Un dos, quand ce que la carte est ne regarde que son propriétaire. */
  faceUp: boolean;
  /**
   * Elle part sur son dos et se retourne en arrivant. C'est le geste qui dit
   * « cette carte devient publique » : la carte remplacée quitte un carré face
   * cachée et se pose face en l'air sur la défausse.
   */
  flip:   boolean;
}

interface Seen {
  seat:  number;
  index: number;
  card:  Card;
  until: number;
}

interface Rendered {
  key:       string;
  card:      Card | null;
  placement: Placement;
  faceUp:    boolean;
  playable:  boolean;
  muted:     boolean;
  from:      { x: number; y: number } | null;
  width:     number;
  height:    number;
  /** Part sur son dos et se retourne en arrivant. */
  flip?:     boolean;
  /** Une classe de plus : le carré désigné, la carte qu'on tient. */
  extra?:    string;
  onPlay?:   () => void;
  onDragMove?: (point: { x: number; y: number }) => void;
  onDropAt?:   (point: { x: number; y: number }) => void;
  onDragStop?: () => void;
}

export default function TamalouBoard() {
  const game    = useApp((s) => s.game) as TamalouView;
  const events  = useApp((s) => s.gameEvents);
  const seq     = useApp((s) => s.gameSeq);
  const instant = useApp((s) => s.gameInstant);
  const inVoice  = useApp((s) => s.voice.joined);
  const micMuted = useApp((s) => s.voice.micMuted);
  const voiceRoster   = useApp((s) => s.voice.roster);
  const voiceSpeaking = useApp((s) => s.voice.speaking);

  const speakingSeats = useMemo(
    () => new Set(
      voiceRoster
        .filter((m) => !m.micMuted && voiceSpeaking.includes(m.voiceId))
        .map((m) => m.seat),
    ),
    [voiceRoster, voiceSpeaking],
  );

  const [tableRef, box]  = useBox<HTMLDivElement>();
  /**
   * Le feutre lui-même. `useBox` n'en donne que la TAILLE ; poser une carte
   * demande sa POSITION, pour traduire le point du doigt — qui est en
   * coordonnées de page — en coordonnées de tapis.
   */
  const feltRef = useRef<HTMLDivElement | null>(null);
  /**
   * Les deux refs du feutre, réunies en UNE SEULE ET MÊME fonction d'un rendu à
   * l'autre. Écrite en ligne dans le JSX, React la voit changer à chaque rendu :
   * il détache puis rattache le nœud, `useBox` remesure, remesurer rend, et le
   * tapis n'ouvrait plus — « Maximum update depth exceeded ».
   */
  const attachFelt = useCallback((node: HTMLDivElement | null) => {
    tableRef(node);
    feltRef.current = node;
  }, [tableRef]);
  const [barRef, barBox] = useBox<HTMLDivElement>();

  const [deckReady, setDeckReady] = useState(false);
  const [busy, setBusy]     = useState(false);
  const [menuOpen, setMenu] = useState(false);
  /** La porte de sortie, la même aux six tapis. */
  const [exitOpen, setExit] = useState(false);
  /** Les règles du jeu, lisibles sans quitter la table. */
  const [rulesOpen, setRules] = useState(false);
  /**
   * Le récap s'efface, et la table apparaît, toutes cartes retournées.
   *
   * Elles l'étaient déjà — c'est le moment où la table vérifie — mais le panneau
   * du score les couvrait entièrement, fond opaque et flou compris : on lisait
   * les totaux sans jamais voir ce qu'il y avait dans les mains.
   */
  const [showTable, setShowTable] = useState(false);
  const [pickerOpen, setPicker] = useState(false);
  const [reactions, setReactions] = useState<Record<number, Reaction>>({});
  const [bubbles, setBubbles] = useState<Record<number, string>>({});
  const [now, setNow] = useState(() => Date.now());
  /** Ce que ce joueur a vu, et jusqu'à quand il s'en souvient. */
  const [seen, setSeen] = useState<Seen[]>([]);
  /** La carte piochée, que lui seul voit. */
  const [held, setHeld] = useState<Card | null>(null);
  /**
   * La carte qu'un joueur — n'importe lequel — tient en ce moment, posée sur la
   * pile d'où il l'a tirée.
   *
   * Celle des autres partait au CENTRE de leur carré, puis en repartait pour
   * rejoindre l'emplacement remplacé : deux voyages, dont le premier n'allait
   * nulle part, et l'on ne voyait jamais la carte tirée. Elle attend maintenant
   * là où elle a été prise, le temps qu'on la voie, et va ensuite droit sur la
   * carte qu'elle remplace.
   */
  const [carried, setCarried] = useState<{ seat: number; card: Card | null; from: Spot } | null>(null);
  /** Pour le roi noir : l'emplacement à soi qu'on offre en échange. */
  const [swapFrom, setSwapFrom] = useState<number | null>(null);
  /**
   * Le carré que l'action en cours désigne. C'est LA réponse à « laquelle ? » —
   * la question que ce tapis ne savait pas répondre : quatre dos identiques, et
   * une carte qui changeait sans que rien ne dise où.
   */
  const [shine, setShine] = useState<{ seat: number; index: number } | null>(null);
  /** Ce qu'on est en train de découvrir, montré en grand. */
  const [zoom, setZoom] = useState<Card[] | null>(null);
  /** Ce que la carte qu'on déplace survole en ce moment. */
  const [over, setOver] = useState<Drop | null>(null);
  /** Vrai tant qu'une carte est en main, au bout du doigt. */
  const [dragging, setDragging] = useState(false);

  const you    = game.you;
  const mySeat = you?.seat ?? null;
  const count  = game.seatCount;
  const isPhone = useMedia('(max-width: 36rem)');
  // L'horloge de l'appareil peut être fausse : on la corrige avec l'estampille
  // du serveur — mais l'écart doit être pris UNE fois, quand l'état arrive. Le
  // recalculer à chaque battement fait retomber `now + skew` sur `serverNow`,
  // qui ne bouge plus entre deux messages : le décompte reste figé puis saute.
  const skewRef = useRef(0);
  useEffect(() => { skewRef.current = game.serverNow - Date.now(); }, [game.serverNow]);
  const skew = skewRef.current;

  useEffect(() => { void loadDeck('belote', 'pips').then(() => setDeckReady(true)); }, []);

  // L'horloge tourne en permanence ici : les souvenirs expirent, pas seulement
  // les tours.
  useEffect(() => {
    const handle = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(handle);
  }, []);

  // Oublier ce qui a expiré.
  useEffect(() => {
    setSeen((list) => (list.some((s) => s.until <= now) ? list.filter((s) => s.until > now) : list));
  }, [now]);

  // ── Les cartes en vol ──────────────────────────────────────────────────────
  const [flights, setFlights] = useState<Flight[]>([]);
  /** D'où chaque siège a tiré sa carte : c'est de là qu'elle repart. */
  const drawnFrom = useRef<Record<number, Spot>>({});
  const flightNo  = useRef(0);

  // Une nouvelle manche efface la mémoire : les cartes ont changé.
  useEffect(() => {
    setSeen([]); setHeld(null); setCarried(null); setSwapFrom(null); setZoom(null);
    setShowTable(false);
    setFlights([]); drawnFrom.current = {};
  }, [game.round]);

  // ── Le fil d'événements ────────────────────────────────────────────────────
  const timers = useRef<Set<number>>(new Set());
  useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);

  useEffect(() => {
    if (instant) return;

    /**
     * Lance une carte, et la retire du tapis une fois arrivée.
     *
     * `at` est ce qui a changé : un vol peut attendre son tour. Sans lui, tous
     * les vols d'un même événement partaient dans la même image et se
     * superposaient — deux cartes en mouvement simultané ne racontent rien.
     */
    const fly = (
      from: Spot, to: Spot, card: Card | null, faceUp: boolean,
      opts: { at?: number; ms?: number; flip?: boolean } = {},
    ) => {
      const at = opts.at ?? 0;
      const ms = opts.ms ?? FLIGHT_MS;
      const key = `fly-${flightNo.current++}`;
      const flight: Flight = { key, card, from, to, faceUp, flip: opts.flip === true };

      const land = () => {
        const t = window.setTimeout(() => {
          setFlights((list) => list.filter((f) => f.key !== key));
          timers.current.delete(t);
        }, ms);
        timers.current.add(t);
      };

      if (at === 0) { setFlights((list) => [...list, flight]); land(); return; }
      const start = window.setTimeout(() => {
        setFlights((list) => [...list, flight]);
        timers.current.delete(start);
        land();
      }, at);
      timers.current.add(start);
    };

    /** Allume un carré : « c'est CELLE-CI ». */
    const lightUp = (seat: number, index: number, at = 0) => {
      const on = window.setTimeout(() => {
        setShine({ seat, index });
        timers.current.delete(on);
        const off = window.setTimeout(() => {
          setShine((s) => (s && s.seat === seat && s.index === index ? null : s));
          timers.current.delete(off);
        }, SHINE_MS);
        timers.current.add(off);
      }, at);
      timers.current.add(on);
    };

    const say = (seat: number, text: string) => {
      setBubbles((b) => ({ ...b, [seat]: text }));
      const t = window.setTimeout(() => {
        setBubbles((b) => { const n = { ...b }; delete n[seat]; return n; });
        timers.current.delete(t);
      }, 2400);
      timers.current.add(t);
    };

    /**
     * Ce que cette salve d'événements nous a fait découvrir. Ramassé plutôt que
     * montré au fil de l'eau : le coup d'œil du début révèle DEUX cartes dans le
     * même souffle, et les voir l'une après l'autre est justement ce qui les
     * rend impossibles à retenir. Côte à côte, elles se mémorisent ensemble.
     */
    const discovered: Card[] = [];

    for (const event of events as GameEvent[]) {
      const e = event as unknown as Record<string, unknown>;
      switch (e.t) {
        case 'dealt':   sfx.dealing(16, 0.05); break;
        // Piocher : la carte quitte le talon ou la défausse et rejoint son
        // carré. Face cachée si elle vient du talon — personne d'autre que
        // celui qui l'a prise ne sait ce que c'est.
        case 'drew': {
          sfx.played();
          const seat = e.seat as number;
          const fromDiscard = e.from === 'discard';
          const source: Spot = fromDiscard ? { k: 'discard' } : { k: 'stock' };
          drawnFrom.current[seat] = source;
          // Personne ne fait le détour par le centre de son carré : la carte
          // reste sur sa pile, soulevée, le temps qu'on la voie — face en l'air
          // si elle vient de la défausse, sur son dos si elle vient du talon,
          // où seul celui qui l'a tirée sait ce que c'est.
          setCarried({ seat, card: fromDiscard ? ((e.card as Card) ?? null) : null, from: source });
          say(seat, fromDiscard ? 'Prend la défausse' : 'Pioche');
          break;
        }

        // Échanger : deux mouvements, et c'est le second qui compte pour la
        // table — la carte remplacée part à la défausse, face en l'air, et
        // devient la seule carte publique du jeu.
        case 'swapped': {
          sfx.played();
          const seat = e.seat as number;
          const index = e.index as number;
          const slot: Spot = { k: 'grid', seat, index };
          const source = drawnFrom.current[seat] ?? ({ k: 'stock' } as Spot);

          // Un. La carte tenue se pose sur le carré visé, qui s'allume.
          fly(source, slot, null, false, { ms: DROP_MS });
          lightUp(seat, index);

          // Deux. L'ancienne s'en détache et rejoint la défausse EN SE
          // RETOURNANT : elle était le secret de ce carré, elle devient la seule
          // carte publique du tapis.
          fly(slot, { k: 'discard' }, (e.discarded as Card) ?? null, true,
              { at: LIFT_AT, ms: TOSS_MS, flip: true });

          say(seat, `Remplace la n° ${index + 1}`);

          // La mémoire doit suivre la carte, sinon elle ment. On voyait encore
          // le valet qu'on venait de jeter à l'emplacement où il n'était plus —
          // et se souvenir EST le jeu : un aide-mémoire faux est pire que pas
          // d'aide-mémoire du tout.
          setSeen((list) => {
            const rest = list.filter((x) => !(x.seat === seat && x.index === index));
            // La nôtre, on sait ce qu'on vient d'y poser : c'est la carte qu'on
            // tenait. Celle d'un autre devient un inconnu de plus.
            return seat === mySeat && held
              ? [...rest, { seat, index, card: held, until: Date.now() + REMEMBER_MS }]
              : rest;
          });
          setHeld(null);
          setCarried(null);
          break;
        }

        case 'discarded': {
          sfx.gathered();
          const seat = e.seat as number;
          const source = drawnFrom.current[seat] ?? ({ k: 'stock' } as Spot);
          // Elle vient du talon — personne ne l'avait vue — donc elle se
          // retourne en chemin.
          fly(source, { k: 'discard' }, (e.card as Card) ?? null, true,
              { ms: TOSS_MS, flip: true });
          say(seat, 'Jette');
          setHeld(null);
          setCarried(null);
          break;
        }

        // Le pouvoir d'une carte jetée. Dire lequel : les autres ne voient
        // sinon qu'un joueur qui touche des dos sans raison.
        case 'power': {
          sfx.bid(true);
          say(e.seat as number, powerBubble(e.power as string));
          break;
        }

        case 'peeked': {
          sfx.bid(false);
          const seat = e.seat as number;
          const target = e.target as number;
          const index = e.index as number;
          lightUp(target, index);
          say(seat, target === seat
            ? 'Regarde une des siennes'
            : `Regarde chez ${game.players[target]?.name ?? '…'}`);
          break;
        }

        case 'powerSkipped': sfx.gathered(); say(e.seat as number, 'Renonce'); break;

        /**
         * LE TIR. Réussi, la carte s'en va face en l'air rejoindre sa jumelle et
         * il en reste une de moins. Manqué, tout le monde l'a vue — c'est le
         * prix — elle retombe à sa place, et le talon en ajoute une.
         */
        case 'snap': {
          const seat = e.seat as number;
          const index = e.index as number;
          const card = (e.card as Card) ?? null;
          const hit = e.hit === true;
          const slot: Spot = { k: 'grid', seat, index };

          lightUp(seat, index);
          if (hit) {
            sfx.belote();
            fly(slot, { k: 'discard' }, card, true, { ms: TOSS_MS, flip: true });
            say(seat, 'Tir réussi !');
          } else {
            sfx.gathered();
            // Elle part vers la défausse, se retourne… et revient. Le
            // demi-tour EST l'information : la carte n'allait pas là.
            fly(slot, { k: 'discard' }, card, true, { ms: TOSS_MS / 2, flip: true });
            fly({ k: 'discard' }, slot, card, true, { at: TOSS_MS / 2, ms: TOSS_MS / 2 });
            say(seat, 'Tir manqué');
          }

          // Ce que la mémoire doit en retenir : la carte tirée a quitté sa case
          // et toutes celles d'après ont glissé d'un cran ; la carte manquée,
          // elle, est désormais connue de toute la table.
          setSeen((list) => {
            const others = list.filter((x) => x.seat !== seat);
            const ours = list.filter((x) => x.seat === seat);
            if (!hit) {
              return [
                ...others,
                ...ours.filter((x) => x.index !== index),
                ...(card ? [{ seat, index, card, until: Date.now() + REMEMBER_MS }] : []),
              ];
            }
            return [
              ...others,
              ...ours
                .filter((x) => x.index !== index)
                .map((x) => (x.index > index ? { ...x, index: x.index - 1 } : x)),
            ];
          });
          break;
        }
        // La dame et le roi noir déplacent une carte d'un joueur à l'autre.
        // Deux dos qui se croisent : on ne montre rien, on montre QUE ça bouge.
        case 'powerSwap': {
          sfx.cut();
          const seat = e.seat as number;
          const target = e.target as number;
          const mine: Spot = { k: 'grid', seat, index: e.ownIndex as number };
          const theirs: Spot = { k: 'grid', seat: target, index: e.targetIndex as number };
          // Les deux carrés s'allument AVANT que les cartes ne se croisent :
          // deux dos qui se croisent au-dessus d'un tapis ne disent pas d'où ils
          // partent, et c'est justement toute l'information.
          lightUp(seat, e.ownIndex as number);
          lightUp(target, e.targetIndex as number);
          fly(mine, theirs, null, false, { at: 160 });
          fly(theirs, mine, null, false, { at: 160 });
          say(seat, `Échange avec ${game.players[target]?.name ?? '…'}`);
          // Deux emplacements viennent de changer de contenu : ce qu'on croyait
          // y savoir ne vaut plus rien.
          setSeen((list) => list.filter((x) =>
            !(x.seat === seat && x.index === (e.ownIndex as number))
            && !(x.seat === target && x.index === (e.targetIndex as number))));
          break;
        }
        case 'tamalou': sfx.belote(); say(e.seat as number, 'Tamalou !'); break;
        case 'stockOut': say(game.turn, 'Plus de cartes'); break;
        case 'roundEnd': sfx.dealEnd(false); break;
        case 'matchEnd': sfx.matchEnd(game.winner === mySeat); break;

        // Ce qui n'arrive qu'à nous : une carte qu'on vient de regarder.
        case 'reveal': {
          const card = e.card as Card;
          const seat = e.seat as number;
          const index = e.index as number;
          // seat === -1 : la carte piochée au talon. Elle n'a pas besoin d'un
          // agrandissement — elle est déjà posée en grand sur sa pile, et c'est
          // là qu'on va la prendre.
          if (seat === -1) {
            setHeld(card);
            setCarried((c) => (c && c.seat === mySeat ? { ...c, card } : c));
            break;
          }
          setSeen((list) => [
            ...list.filter((s) => !(s.seat === seat && s.index === index)),
            { seat, index, card, until: Date.now() + REMEMBER_MS },
          ]);
          discovered.push(card);
          lightUp(seat, index);
          break;
        }

        case 'react': {
          const seat = e.seat as number;
          setReactions((r) => ({ ...r, [seat]: e.kind as Reaction }));
          const t = window.setTimeout(() => {
            setReactions((r) => { const n = { ...r }; delete n[seat]; return n; });
            timers.current.delete(t);
          }, 2600);
          timers.current.add(t);
          break;
        }
      }
    }

    if (discovered.length > 0) {
      setZoom(discovered);
      const t = window.setTimeout(() => {
        setZoom((z) => (z === discovered ? null : z));
        timers.current.delete(t);
      }, discovered.length > 1 ? ZOOM_MANY : ZOOM_ONE);
      timers.current.add(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, instant]);

  // ── Actions ────────────────────────────────────────────────────────────────
  async function act(event: string, payload?: unknown): Promise<void> {
    setBusy(true);
    const ack = await emit(event, payload);
    setBusy(false);
    if (!ack.ok) pushToast(ack.error);
  }
  const send = (action: unknown) => act('game:action', { turnId: game.turnId, action });

  /**
   * Cet emplacement est-il une cible LÉGALE du geste en cours ?
   *
   * La même question que se pose `tapSlot`, mais posée avant le geste plutôt
   * qu'après : c'est elle qui décide ce qui s'allume. Tous les emplacements du
   * tapis étaient « jouables » pendant un pouvoir, y compris ceux qu'il ne
   * pouvait pas viser — on cliquait, il ne se passait rien, et rien ne disait
   * pourquoi.
   */
  function legalTarget(seat: number): boolean {
    if (!you) return false;
    const own = seat === mySeat;
    if (you.canPlace) return own;
    if (!you.canUsePower) return false;
    switch (game.power) {
      case 'peekOwn':     return own;
      case 'peekOther':   return !own;
      case 'blindSwap':   return swapFrom === null ? own : !own;
      case 'peekAndSwap': return game.powerSeen === null ? !own : own;
      default:            return false;
    }
  }

  /** Cliquer un emplacement. Ce que ça veut dire dépend de la phase. */
  function tapSlot(seat: number, index: number) {
    if (!you) return;

    if (you.canPlace && seat === mySeat) { void send({ k: 'place', index }); return; }

    // Au début de son tour — la main prise, rien encore en main — toucher une
    // des siennes, c'est la TIRER sur la défausse. Aucune confusion possible :
    // dès qu'on tient une carte, la ligne au-dessus a déjà répondu.
    if (you.canSnap && seat === mySeat && !you.canUsePower) {
      void send({ k: 'snap', index });
      return;
    }

    if (you.canUsePower) {
      const own = seat === mySeat;
      if (game.power === 'peekOwn' && own)   { void send({ k: 'peek', target: seat, index }); return; }
      if (game.power === 'peekOther' && !own) { void send({ k: 'peek', target: seat, index }); return; }

      // La dame échange à l'aveugle : il faut une carte à soi ET une en face.
      if (game.power === 'blindSwap') {
        if (own) { setSwapFrom(index); return; }
        if (swapFrom === null) { pushToast('Choisis d’abord une de tes cartes.', 'warn'); return; }
        void send({ k: 'powerSwap', target: seat, targetIndex: index, ownIndex: swapFrom });
        setSwapFrom(null);
        return;
      }

      // Le roi noir : d'abord regarder chez l'autre, ensuite offrir une des siennes.
      if (game.power === 'peekAndSwap') {
        if (!game.powerSeen && !own) { void send({ k: 'peek', target: seat, index }); return; }
        if (game.powerSeen && own) {
          void send({
            k: 'powerSwap', target: game.powerSeen.seat,
            targetIndex: game.powerSeen.index, ownIndex: index,
          });
          return;
        }
      }
    }
  }

  // ── Disposition ────────────────────────────────────────────────────────────
  // Le panneau flotte au-dessus du feutre, comme celui de la belote : le tapis
  // garde sa taille, et la géométrie remonte la table de ce qu'il masque.
  const prompt = promptLayout(box, 0, barBox.height, true);
  const layout: Box = { ...box, inset: prompt.inset };

  // ── Poser une carte quelque part ───────────────────────────────────────────
  //
  // Le clic n'est jamais retiré : tout ce qui se glisse se touche aussi. Le
  // glisser vient s'ajouter, parce qu'il dit ce qu'un clic ne dit pas — d'où la
  // carte part, et où elle va — et parce que c'est le geste qu'on ferait avec
  // un vrai jeu de cartes.

  /** Les cibles ouvertes en ce moment, en coordonnées de tapis. */
  const zones = useMemo<DropZone<Drop>[]>(() => {
    if (box.width === 0 || !you) return [];
    const grid = gridCardSize(layout, count);
    const big  = heldCardSize(layout);
    const list: DropZone<Drop>[] = [];

    const mine = (): void => {
      const visual = visualOfN(you.seat, mySeat, count);
      const size = slotCardSize(layout, count, you.slots);
      for (let i = 0; i < you.slots; i++) {
        const p = gridPlacement(layout, visual, count, i, count, you.slots);
        list.push({ what: { k: 'slot', seat: you.seat, index: i }, x: p.x, y: p.y, ...size });
      }
    };

    // Une carte en main : elle remplace une des siennes, ou part à la défausse.
    if (you.canPlace) {
      mine();
      if (you.canDiscard) {
        const d = discardPoint(layout);
        list.push({ what: { k: 'discard' }, x: d.x, y: d.y, ...big });
      }
      return list;
    }

    // Un pouvoir qui échange : on offre une des siennes à une carte d'en face.
    if (you.canUsePower && (game.power === 'blindSwap' || game.power === 'peekAndSwap')) {
      for (const player of game.players) {
        if (!player) continue;
        const visual = visualOfN(player.seat, mySeat, count);
        const size = slotCardSize(layout, count, player.slots);
        for (let i = 0; i < player.slots; i++) {
          const p = gridPlacement(layout, visual, count, i, count, player.slots);
          list.push({ what: { k: 'slot', seat: player.seat, index: i }, x: p.x, y: p.y, ...size });
        }
      }
      return list;
    }

    // Rien en main, mais on peut piocher : la défausse se glisse sur son carré.
    if (you.canDraw) { mine(); }

    // Et dans tous les cas, tant qu'une carte est retournée là-bas, on peut y
    // laisser tomber une des siennes : c'est le tir.
    if (you.canSnap) {
      const d = discardPoint(layout);
      list.push({ what: { k: 'discard' }, x: d.x, y: d.y, ...big });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box.width, layout.width, layout.height, layout.inset, you, game.power, game.players,
      mySeat, count]);   // `you` porte canSnap, canPlace, canDraw et les slots

  /** Le point du doigt, ramené dans le repère du tapis. */
  function inTable(point: { x: number; y: number }): { x: number; y: number } | null {
    const rect = feltRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: point.x - window.scrollX - rect.left,
      y: point.y - window.scrollY - rect.top,
    };
  }

  function trackDrag(point: { x: number; y: number }): void {
    const local = inTable(point);
    setDragging(true);
    setOver(local ? zoneAt(zones, local) : null);
  }

  const stopDrag = () => { setDragging(false); setOver(null); };

  /**
   * Ce qu'on vient de faire en lâchant. `carried` dit ce qu'on portait : la
   * carte piochée, la défausse qu'on prend au passage, ou l'une des siennes
   * qu'on offre à un pouvoir.
   */
  function dropCarried(
    carried: { k: 'held' } | { k: 'discardPile' } | { k: 'own'; index: number },
    point: { x: number; y: number },
  ): void {
    const local = inTable(point);
    const target = local ? zoneAt(zones, local) : null;
    stopDrag();
    if (!target || !you) return;

    if (carried.k === 'held') {
      if (target.k === 'discard') { if (you.canDiscard) void send({ k: 'discard' }); return; }
      if (target.seat === mySeat) void send({ k: 'place', index: target.index });
      return;
    }

    // Prendre la défausse ET la poser, d'un seul geste. Le serveur veut les deux
    // actions : on les enchaîne, la seconde une fois la première acquittée.
    if (carried.k === 'discardPile') {
      if (target.k !== 'slot' || target.seat !== mySeat) return;
      void (async () => {
        setBusy(true);
        const ack = await emit('game:action', { turnId: game.turnId, action: { k: 'draw', from: 'discard' } });
        setBusy(false);
        if (!ack.ok) { pushToast(ack.error); return; }
        void send({ k: 'place', index: target.index });
      })();
      return;
    }

    // Une des siennes, lâchée sur la défausse : le tir.
    if (target.k === 'discard') {
      if (you.canSnap) void send({ k: 'snap', index: carried.index });
      return;
    }

    // Une des siennes, offerte à un pouvoir d'échange.
    if (target.k !== 'slot' || target.seat === mySeat) return;
    void send({
      k: 'powerSwap', target: target.seat, targetIndex: target.index, ownIndex: carried.index,
    });
    setSwapFrom(null);
  }


  /** Les emplacements ouverts au geste en cours, pour les allumer d'un coup. */
  const openZones = useMemo(
    () => new Set(zones.flatMap((z) => (z.what.k === 'slot' ? [`${z.what.seat}-${z.what.index}`] : []))),
    [zones],
  );
  /** On peut offrir une des siennes : c'est le moment des pouvoirs d'échange. */
  const canOfferOwn = you?.canUsePower === true
    && (game.power === 'blindSwap' || (game.power === 'peekAndSwap' && game.powerSeen !== null));

  const cards = useMemo<Rendered[]>(() => {
    if (box.width === 0) return [];
    const grid = gridCardSize(layout, count);   // la taille de référence, à quatre
    const big  = heldCardSize(layout);
    const list: Rendered[] = [];
    const revealed = new Map(seen.map((s) => [`${s.seat}-${s.index}`, s.card]));
    // Le récap de la dernière manche vaut aussi quand la PARTIE est finie : les
    // grilles restent retournées, il y a encore quelque chose à regarder.
    const showAll = game.score !== null && (game.phase === 'scored' || game.finished);

    for (const player of game.players) {
      if (!player) continue;
      const visual = visualOfN(player.seat, mySeat, count);
      for (let i = 0; i < player.slots; i++) {
        // À l'abattage, tout est retourné : c'est le moment où la table vérifie.
        const open = showAll
          ? game.score!.grids[player.seat]?.[i] ?? null
          : revealed.get(`${player.seat}-${i}`) ?? null;

        const targetable = legalTarget(player.seat);
        /**
         * On peut la faire tomber sur la défausse. Volontairement SANS
         * `tm-open` : ses quatre cartes le sont toutes, et quatre cartes
         * allumées d'un bloc ne désignent rien.
         */
        const snappable = you?.canSnap === true && player.seat === mySeat
          && !you.canUsePower && !busy;

        list.push({
          key: `slot-${player.seat}-${i}`,
          card: open,
          placement: gridPlacement(layout, visual, count, i, count, player.slots),
          faceUp: open !== null,
          playable: targetable || snappable,
          muted: swapFrom !== null && player.seat === mySeat && swapFrom !== i,
          from: null,
          ...slotCardSize(layout, count, player.slots),
          extra: [
            shine && shine.seat === player.seat && shine.index === i ? 'tm-shine' : '',
            // Ce qu'on peut viser en ce moment s'annonce AVANT d'être touché,
            // et ce qu'on survole se distingue du reste : sans cela, on lâche
            // une carte en espérant qu'elle tombe au bon endroit.
            (dragging && openZones.has(`${player.seat}-${i}`)) || targetable ? 'tm-open' : '',
            over && over.k === 'slot' && over.seat === player.seat && over.index === i
              ? 'tm-over' : '',
          ].filter(Boolean).join(' '),
          // `snappable` compte autant que `targetable` : une carte qu'on peut
          // tirer se clique, sinon elle ne serait que glissable — et la règle de
          // la maison est que tout ce qui se glisse se touche aussi.
          onPlay: targetable || snappable ? () => tapSlot(player.seat, i) : undefined,
          // Une de ses propres cartes s'offre à un pouvoir d'échange en la
          // glissant sur celle d'en face.
          ...((canOfferOwn || snappable) && player.seat === mySeat
            ? {
                onDragMove: trackDrag,
                onDropAt: (pt: { x: number; y: number }) => dropCarried({ k: 'own', index: i }, pt),
                onDragStop: stopDrag,
              }
            : {}),
        });
      }
    }

    // Le talon et la défausse.
    const stock = stockPoint(layout);
    const disc  = discardPoint(layout);
    if (game.stockCount > 0) {
      list.push({
        key: 'stock',
        card: null,
        placement: { x: stock.x, y: stock.y, rotate: 0, scale: 1, z: 50 },
        faceUp: false, playable: false, muted: false, from: null,
        width: big.width, height: big.height,
      });
    }
    if (game.discardTop) {
      const takeable = you?.canDraw === true && !busy;
      list.push({
        key: `discard-${game.discardTop.id}`,
        card: game.discardTop,
        placement: { x: disc.x, y: disc.y, rotate: 0, scale: 1, z: 50 },
        faceUp: true,
        // Elle se prend ET se pose d'un seul geste : on la traîne sur
        // l'emplacement qu'elle vient remplacer. Deux touches font la même
        // chose, pour qui préfère toucher.
        playable: takeable,
        muted: false, from: null,
        width: big.width, height: big.height,
        extra: [
          takeable ? 'tm-takeable' : '',
          over && over.k === 'discard' ? 'tm-over' : '',
        ].filter(Boolean).join(' '),
        onPlay: takeable ? () => void send({ k: 'draw', from: 'discard' }) : undefined,
        ...(takeable
          ? {
              onDragMove: trackDrag,
              onDropAt: (pt: { x: number; y: number }) => dropCarried({ k: 'discardPile' }, pt),
              onDragStop: stopDrag,
            }
          : {}),
      });
    }

    // La carte qu'on vient de piocher, soulevée de la pile d'où elle sort.
    //
    // Elle vivait dans la barre du bas, à côté des boutons. C'était juste tant
    // qu'on ne pouvait que cliquer ; dès lors qu'on la fait GLISSER vers un
    // carré, elle doit être sur le tapis, et là où la main l'a prise — pas dans
    // une barre d'où l'on ne peut rien tirer. Le tapis n'a pas de place à lui
    // donner ailleurs : elle se pose donc sur sa pile, un peu plus haut et un
    // peu de travers, comme une carte qu'on vient de retourner vers soi.
    if (carried) {
      const base = carried.from.k === 'discard' ? disc : stock;
      const isMine = carried.seat === mySeat;
      // Elle se soulève de sa pile et grandit un peu : c'est ce qui la
      // distingue du tas sur lequel elle repose, et ce qui la donne à voir.
      list.push({
        key: 'carried',
        card: carried.card,
        placement: {
          x: base.x, y: base.y - big.height * 0.20,
          rotate: 4, scale: 1.12, z: 120,
        },
        faceUp: carried.card !== null,
        // La nôtre se prend et se traîne ; celle d'un autre se regarde.
        playable: isMine && !busy,
        muted: false, from: null,
        width: big.width, height: big.height,
        extra: `tm-held ${isMine && dragging ? 'tm-carried' : ''}`,
        ...(isMine
          ? {
              onDragMove: trackDrag,
              onDropAt: (pt: { x: number; y: number }) => dropCarried({ k: 'held' }, pt),
              onDragStop: stopDrag,
            }
          : {}),
      });
    }

    // Les cartes en vol, par-dessus tout le reste : elles passent AU-DESSUS des
    // carrés, comme une main qui les porte, et non entre eux.
    const pointOf = (spot: Spot): { x: number; y: number } => {
      if (spot.k === 'stock') return stock;
      if (spot.k === 'discard') return disc;
      const visual = visualOfN(spot.seat, mySeat, count);
      const slots = game.players[spot.seat]?.slots ?? GRID_SIZE;
      return spot.index === null
        ? gridAnchor(layout, visual, count)
        : gridPlacement(layout, visual, count, spot.index, count, slots);
    };

    for (const f of flights) {
      const to = pointOf(f.to);
      // Une carte gardée à la taille du MILIEU tant qu'elle touche au talon ou
      // à la défausse : elle en part de sa vraie taille, et se pose un peu trop
      // grande sur un carré avant de s'effacer — c'est le geste d'une main qui
      // dépose, et non d'une vignette qui se téléporte. Seul un échange de
      // carré à carré, où rien ne passe par le milieu, prend la petite taille.
      const size = f.from.k === 'grid' && f.to.k === 'grid' ? grid : big;
      list.push({
        key: f.key,
        card: f.card,
        placement: { x: to.x, y: to.y, rotate: 0, scale: 1, z: 90 },
        faceUp: f.faceUp && f.card !== null,
        playable: false,
        muted: false,
        from: pointOf(f.from),
        width: size.width,
        height: size.height,
        flip: f.flip,
      });
    }

    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, layout.width, layout.height, layout.inset, mySeat, you, seen, held, carried, swapFrom,
      count, flights, shine, dragging, over, openZones, canOfferOwn, busy]);

  const turnLeft = game.turnDeadline === null ? null
    : Math.max(0, Math.round((game.turnDeadline - (now + skew)) / 1000));
  const turnFrac = game.turnDeadline === null || !game.turnTotal ? null
    : Math.min(1, Math.max(0, 1 - (game.turnDeadline - (now + skew)) / game.turnTotal));
  const me = mySeat !== null ? game.players[mySeat] : null;
  const stock = stockPoint(layout);
  const disc  = discardPoint(layout);
  const big   = heldCardSize(layout);

  return (
    <div className="game-screen game-tamalou">
      <div className="felt" ref={attachFelt}>
        <div className="score">
          <div className="score-row">
            <span className="score-side"><em>Toi</em><strong>{me?.score ?? 0}</strong></span>
            <span className="score-side"><em>Éliminé à</em><strong>{game.target}</strong></span>
          </div>
        </div>

        {game.players.map((player) => {
          if (!player) return null;
          const visual = visualOfN(player.seat, mySeat, count);
          const point  = seatPoint(layout, visual, count);
          const isTurn = game.turn === player.seat
            && (game.phase === 'playing' || game.phase === 'power');
          return (
            <TableSeat
              key={player.seat}
              player={player}
              // Toujours l'ancrage « du haut », quel que soit le côté : c'est le
              // seul qui centre le badge sur son point (translate(-50%, 0)). Les
              // trois autres l'ancrent par un bord, si bien qu'il GRANDIT vers le
              // carré qu'on venait de dégager. Ici les quatre cartes doivent
              // rester comptables d'un coup d'œil : un badge dessus, et le jeu
              // ne se joue plus.
              visual={2}
              x={point.x}
              y={point.y}
              isTurn={isTurn}
              isDealer={false}
              isTaker={player.called}
              takerSuit={player.called ? '✋' : null}
              takerRed={false}
              bubble={bubbles[player.seat] ?? null}
              progress={isTurn ? turnFrac : null}
              seconds={isTurn ? turnLeft : null}
              peeking={false}
              speaking={speakingSeats.has(player.seat)}
              reaction={reactions[player.seat] ?? null}
              onReact={player.seat === mySeat ? () => setPicker(true) : undefined}
              longPress={isPhone}
            />
          );
        })}

        {/* Deux piles au milieu d'un tapis ne se distinguent pas d'elles-mêmes,
            et choisir entre les deux est la première décision du tour. */}
        {box.width > 0 && (
          <>
            <span className="pile-label" style={{ left: stock.x, top: stock.y + big.height * 0.62 }}>
              Talon · {game.stockCount}
            </span>
            <span className="pile-label" style={{ left: disc.x, top: disc.y + big.height * 0.62 }}>
              Défausse
            </span>

            <button
              className={`pile-hit ${you?.canDraw ? 'on' : ''}`}
              style={{ left: stock.x, top: stock.y, width: big.width, height: big.height }}
              disabled={busy || !you?.canDraw || game.stockCount === 0}
              onClick={() => void send({ k: 'draw', from: 'stock' })}
              aria-label="Piocher au talon"
            />
            {/* Pas de zone cliquable sur la défausse : c'est LA CARTE qui se
                prend, et elle se prend aussi en la traînant sur l'emplacement
                qu'elle vient remplacer. Le bouton invisible qui la couvrait
                (z-index 210) captait le pointeur avant elle, et aucun glisser ne
                pouvait commencer. Le talon, lui, garde le sien : on ne traîne
                pas un dos qu'on n'a pas encore retourné. */}
          </>
        )}

        <AnimatePresence>
          {deckReady && cards.map((c) => (
            <PlayingCard
              key={c.key}
              card={c.card}
              placement={c.placement}
              width={c.width}
              height={c.height}
              faceUp={c.faceUp}
              playable={c.playable}
              muted={c.muted}
              instant={instant}
              from={c.from}
              dealIn={c.flip}
              extra={c.extra}
              onPlay={c.onPlay}
              onDragMove={c.onDragMove}
              onDropAt={c.onDropAt}
              onDragStop={c.onDragStop}
            />
          ))}
        </AnimatePresence>

        {/* Ce qu'on vient de découvrir, en grand, au milieu du tapis. Un clic
            l'écarte : on a retenu, on veut jouer. */}
        <AnimatePresence>
          {zoom && (
            <motion.div
              className="tm-zoom"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.18 } }}
              onClick={() => setZoom(null)}
            >
              <div className="tm-zoom-row">
                {zoom.map((card, i) => (
                  <motion.div
                    key={card.id}
                    className="tm-zoom-card"
                    initial={{ opacity: 0, scale: 0.5, y: 24, rotate: i === 0 ? -4 : 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0, rotate: i === 0 ? -3 : 3 }}
                    exit={{ opacity: 0, scale: 0.7, transition: { duration: 0.18 } }}
                    transition={{ type: 'spring', stiffness: 260, damping: 24, delay: i * 0.08 }}
                  >
                    <CardFace card={card.id} />
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <SoundButton />
        {inVoice && (
          <button
            className={`mic-btn ${micMuted ? 'off' : 'on'}`}
            onClick={() => voice.setMicMuted(!micMuted)}
            aria-label={micMuted ? 'Activer le micro' : 'Couper le micro'}
          >
            <MicIcon muted={micMuted} />
          </button>
        )}
        <button className="side-btn" onClick={() => setMenu(true)} aria-label="Menu">☰</button>

        {pickerOpen && (
          <ReactionPicker
            onPick={(kind) => { setPicker(false); void emit('game:react', { kind }); }}
            onClose={() => setPicker(false)}
          />
        )}

        <AnimatePresence>
          {menuOpen && (
            <>
              <motion.div
                className="scrim"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setMenu(false)}
              />
              <SideMenu
                game={game}
                onClose={() => setMenu(false)}
                onExit={() => { setMenu(false); setExit(true); }}
                onRules={() => { setMenu(false); setRules(true); }}
              />
            </>
          )}
        </AnimatePresence>

        {/* La porte de sortie. Rendue ici, dans le tapis : `.exit-modal` est en
            position absolue et le feutre est le seul ancêtre positionné. */}
        <AnimatePresence>
          {exitOpen && <ExitPanel onClose={() => setExit(false)} />}

        {rulesOpen && (
          <RulesSheet gameId="tamalou" label="Tamalou" onClose={() => setRules(false)} />
        )}
        </AnimatePresence>

        {game.phase === 'scored' && game.score && !game.finished && !showTable && (
          <Recap game={game} busy={busy}
                 onLook={() => setShowTable(true)}
                 onContinue={() => void act('game:continue', {})} />
        )}

        {/* Le score est rangé, la table est nue : quatre grilles retournées, et
            de quoi revenir au compte. */}
        {game.score && showTable && (
          <button className="btn primary look-back" onClick={() => setShowTable(false)}>
            Revenir au score
          </button>
        )}
        {game.finished && !showTable && (
          <MatchEnd
            game={game}
            busy={busy}
            onRematch={() => void act('game:rematch', {})}
            onLobby={() => void act('room:viewLobby', {})}
            onLook={() => setShowTable(true)}
          />
        )}

        {/* Pendant qu'on regarde la table, la barre s'efface — ses boutons ne
            servent plus à rien, la manche est finie — mais elle reste MONTÉE :
            c'est elle que la géométrie mesure, et la faire disparaître ferait
            remonter d'un coup les cartes qu'on est venu regarder. */}
        <div
          className={`bid play-bar ${prompt.corner ? 'corner' : ''} ${showTable ? 'hushed' : ''}`}
          style={{ ['--bid-lift' as string]: `${prompt.lift}px` }}
          ref={barRef}
        >
        <p className="play-hint">{hintFor(game, swapFrom)}</p>
        {/* La carte qu'on tient est REMONTÉE SUR LE TAPIS, sur la pile d'où elle
            sort : c'est d'elle qu'on décide, et on la fait maintenant glisser.
            Une carte enfermée dans la barre des boutons ne se glisse nulle part. */}
        <button
          className="btn ghost"
          disabled={busy || !you?.canDiscard}
          onClick={() => void send({ k: 'discard' })}
        >
          Jeter
        </button>
        <button
          className="btn ghost"
          disabled={busy || !you?.canUsePower}
          onClick={() => void send({ k: 'skipPower' })}
        >
          Renoncer
        </button>
        <button
          className="btn primary"
          disabled={busy || !you?.canCall}
          onClick={() => void send({ k: 'tamalou' })}
        >
          Tamalou !
        </button>
        </div>
      </div>
    </div>
  );
}

// ── Textes ───────────────────────────────────────────────────────────────────

/**
 * Le pouvoir, dit en deux mots au-dessus du joueur. Court exprès : une bulle se
 * lit de loin, posée sur un badge de quarante pixels, pendant que le tour
 * continue.
 */
function powerBubble(power: string): string {
  switch (power) {
    case 'peekOwn':     return 'Voit une des siennes';
    case 'peekOther':   return 'Voit chez un autre';
    case 'blindSwap':   return 'Échange à l’aveugle';
    case 'peekAndSwap': return 'Voit puis échange';
    default:            return 'Pouvoir';
  }
}

function hintFor(game: TamalouView, swapFrom: number | null): string {
  if (game.phase === 'dealing') {
    return 'Regarde tes deux cartes du haut, et retiens-les.';
  }
  if (game.phase === 'scored') return 'Manche terminée.';

  const you = game.you;
  if (!you || game.turn !== you.seat) {
    const who = game.players[game.turn]?.name ?? '…';
    return game.tamalouBy !== null
      ? `${who} joue — dernier tour, ${game.turnsLeft} après lui.`
      : `${who} joue…`;
  }

  if (you.canUsePower) {
    if (game.power === 'blindSwap') {
      return swapFrom === null
        ? 'Choisis une de TES cartes, puis celle d’un adversaire.'
        : 'Maintenant, touche la carte de l’adversaire.';
    }
    if (game.power === 'peekAndSwap' && game.powerSeen) {
      return 'Tu l’as vue. Touche une de tes cartes pour échanger, ou renonce.';
    }
    return game.powerText ?? 'Un pouvoir t’attend.';
  }
  if (you.canPlace) return 'Touche l’emplacement à remplacer, ou jette la carte.';
  if (you.canDraw) {
    // Le tir se joue ICI, au début du tour : avant d'avoir pioché quoi que ce
    // soit, et c'est en le disant à ce moment-là qu'on l'apprend.
    return you.canSnap
      ? 'Pioche, prends la défausse — ou pose dessus une de tes cartes du même rang.'
      : 'Pioche au talon, ou prends la défausse.';
  }
  return 'À toi.';
}

// ── Récap ────────────────────────────────────────────────────────────────────

function Recap({ game, busy, onLook, onContinue }: {
  game: TamalouView; busy: boolean;
  onLook: () => void; onContinue: () => void;
}) {
  const s = game.score!;
  const mySeat = game.you?.seat ?? -1;
  const lowest = Math.min(...s.totals);

  return (
    <div className="verdict">
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
        <h2 className={s.totals[mySeat] === lowest ? 'ok' : 'ko'}>
          {s.tamalouBy === null
            ? 'Plus de cartes'
            : s.tamalouRight ? 'Tamalou réussi' : 'Tamalou raté'}
        </h2>
        {s.tamalouBy !== null && (
          <p className="sheet-sub">
            {game.players[s.tamalouBy]?.name} avait annoncé
            {s.tamalouRight ? ' — et il avait raison.' : ' — mais quelqu’un faisait mieux.'}
          </p>
        )}
        <table className="totals">
          <tbody>
            {game.players.map((p) => p && (
              <tr key={p.seat}
                  className={`${p.seat === mySeat ? 'me' : ''} ${p.seat === s.tamalouBy ? 'called' : ''}`}>
                <td>{p.name}</td>
                <td className="pts">{s.totals[p.seat]}</td>
                <td className="pts">+{s.awarded[p.seat]}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Manche suivante"
          disabled={busy}
          onPress={onContinue}
        />
        {/* Les grilles sont retournées derrière ce panneau depuis toujours ;
            elles n'étaient simplement pas regardables. */}
        <button className="btn ghost wide" onClick={onLook}>
          👀 Voir les cartes de la table
        </button>
      </motion.div>
    </div>
  );
}

function MatchEnd({ game, busy, onRematch, onLobby, onLook }: {
  game: TamalouView; busy: boolean; onRematch: () => void; onLobby: () => void;
  onLook: () => void;
}) {
  const won = game.winner === game.you?.seat;
  const standings = game.players.flatMap((p) => (p ? [p] : [])).sort((a, b) => a.score - b.score);

  return (
    <div className="verdict">
      {won && <Confetti />}
      <motion.div className="sheet recap"
        initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}>
        <h2 className={won ? 'ok' : 'ko'}>{won ? 'Gagné !' : 'Perdu'}</h2>
        <p className="sheet-sub">Le plus petit total l’emporte.</p>
        <table className="totals">
          <tbody>
            {standings.map((p) => (
              <tr key={p.seat} className={p.isYou ? 'me' : ''}>
                <td>{p.name}</td>
                <td className="pts">{p.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ConsentButton
          seats={game.players}
          yourSeat={game.you?.seat ?? null}
          readySeats={game.readySeats}
          label="Revanche"
          disabled={busy}
          onPress={onRematch}
        />

        {/* Les cartes de la dernière manche sont encore posées derrière ce
            panneau : la partie s'arrête, mais la curiosité, non. */}
        <button className="btn ghost wide" onClick={onLook}>
          👀 Voir les cartes de la table
        </button>

        {/* L'autre porte, et elle ne bouge personne d'autre que celui qui la
            pousse : la partie reste finie, ce tableau reste affiché pour qui le
            lit encore, et le salon porte exactement le même bouton de revanche.
            Sans elle, on restait enfermé devant le score avec la revanche pour
            seule issue. */}
        <button className="btn wide" disabled={busy} onClick={onLobby}>
          ↩ Revenir au salon
        </button>
      </motion.div>
    </div>
  );
}

function SideMenu(
  { game, onClose, onExit, onRules }: { game: TamalouView; onClose: () => void; onExit: () => void; onRules: () => void },
) {
  const standings = game.players.flatMap((p) => (p ? [p] : [])).sort((a, b) => a.score - b.score);
  return (
    <motion.aside className="side"
      initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
      transition={{ type: 'spring', stiffness: 320, damping: 34 }}>
      <header className="side-head">
        <h2>La partie</h2>
        <button className="side-close" onClick={onClose} aria-label="Fermer">×</button>
      </header>
      <VoiceControls />
      <dl className="side-facts">
        <dt>Éliminé à</dt><dd>{game.target} pts</dd>
        <dt>Manche</dt><dd>n° {game.round + 1}</dd>
        <dt>Annonce à</dt><dd>{game.tamalouMax} pts ou moins</dd>
        <dt>Talon</dt><dd>{game.stockCount} cartes</dd>
      </dl>
      <table className="totals">
        <tbody>
          {standings.map((p) => (
            <tr key={p.seat} className={p.isYou ? 'me' : ''}>
              <td>{p.name}</td>
              <td className="pts">{p.score}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* Les règles, à la table. Elles ne se lisaient que depuis le salon :
          une fois la partie lancée, la question « est-ce que j’ai le droit
          de… » n’avait plus de réponse. */}
      <button className="btn ghost wide" onClick={onRules}>
        📖 Les règles
      </button>

      <button className="btn ghost wide" onClick={onExit}>
        Interrompre la partie…
      </button>
    </motion.aside>
  );
}
