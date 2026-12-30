import { useEffect, useState } from 'react';
import { loadDeck, type CardId, type Rank, type Suit } from '../lib/cards';
import CardFace from './CardFace';

/**
 * Le feutre derrière tout ce qui n'est pas une table : une lampe qui dérive
 * au-dessus, et des cartes qui apparaissent, traversent un bout d'écran et
 * s'effacent ailleurs.
 *
 * C'ÉTAIT huit cartes à des places écrites en dur, sur des trajets écrits en dur
 * eux aussi, qui penchaient vers le curseur et se retournaient quand la souris
 * les touchait. Trois idées pour un décor, et deux d'entre elles demandaient au
 * fond de savoir où est le pointeur — donc une boucle d'images ouverte, des
 * mesures de boîtes, et une page qui n'est jamais tout à fait au repos.
 *
 * Ici plus rien ne suit personne. Chaque carte tire sa place, sa taille, sa
 * pâleur, sa dérive et sa durée de vie au sort, vit son animation CSS, puis
 * renaît ailleurs, autrement. Le JavaScript ne fait qu'une chose : au bout d'une
 * vie, retirer les dés. Une fois toutes les dix ou quinze secondes, par carte.
 *
 * Tout est transform et opacity, donc tout reste sur le compositeur : ce sont
 * les seules choses qui bougent sur une page par ailleurs immobile, et elles ne
 * doivent pas coûter un repaint.
 */
interface Drifter {
  /** L'emplacement dans le jeu de cartes affiché. Fixe pour la vie du fond. */
  slot: number;
  /** Change à chaque renaissance : c'est ce qui remonte l'animation à zéro. */
  born: number;
  card:  CardId | null;
  left:  number;   // %
  top:   number;   // %
  width: number;   // px, plafonné en vmin par le CSS
  fade:  number;
  /** Rotation de départ et d'arrivée. Un écart de 360° est un tournoiement. */
  from:  number;
  to:    number;
  /** La dérive, en vmin : d'où elle part, où elle finit. */
  dx:    number;
  dy:    number;
  /** Durée de vie et attente avant d'apparaître, en secondes. */
  life:  number;
  wait:  number;
}

/** Les 32 cartes du sprite de la belote. Le seul paquet que ce fond charge. */
const RANKS: Rank[] = ['7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
const SUITS: Suit[] = ['S', 'H', 'D', 'C'];

/**
 * Les douze cases où les cartes tirent leur place, et l'ORDRE dans lequel elles
 * sont servies.
 *
 * Une place complètement au hasard sur toute la page paraît la bonne idée, et
 * elle ne l'est pas : le hasard fait des paquets. Trois cartes qui se posent
 * l'une sur l'autre dans un coin pendant que l'autre moitié de l'écran est nue
 * ne se lit pas comme un décor, mais comme un défaut. Chaque emplacement tire
 * donc SA place dans SA case — les cases se chevauchent largement, si bien que
 * le désordre est réel, mais également réparti.
 *
 * L'ordre compte, parce qu'un téléphone n'en garde que les six premières : elles
 * touchent les quatre colonnes et les trois rangées, plutôt que de tapisser le
 * haut de l'écran et de laisser le bas vide.
 */
const CELLS: [number, number][] = [
  [0, 0], [3, 1], [1, 2], [2, 0], [0, 1], [3, 2],
  [1, 0], [2, 1], [0, 2], [3, 0], [2, 2], [1, 1],
];

/**
 * Combien de cartes en même temps. Douze plutôt que huit parce qu'une carte
 * n'est plus toujours là : entre deux vies elle laisse sa case vide quelques
 * secondes, et à huit le fond se dégarnissait par moments. Douze emplacements en
 * tiennent huit ou neuf à l'écran en moyenne — ce qu'il y avait avant en
 * permanence, mais qui ne sont jamais les mêmes.
 *
 * Les dernières sont marquées `wide-only` et disparaissent sous 34rem : sur un
 * téléphone, douze cartes grimpent sur les panneaux.
 */
const SLOTS = CELLS.length;
const ON_PHONE = 6;

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

/**
 * Une carte neuve, entièrement tirée au sort.
 *
 * Surtout des dos. Une figure à un cinquième d'opacité n'est plus une figure,
 * c'est une tache colorée ; un dos uniforme, lui, se lit comme « un paquet de
 * cartes » du premier coup d'œil. Deux sur cinq montrent quand même leur face,
 * assez pour dire de quel jeu on parle.
 */
function deal(slot: number, born: number): Drifter {
  const face = Math.random() < 0.4;
  // Un quart des cartes fait un tour complet sur elle-même en traversant ; les
  // autres se contentent de pencher. Tournoyer à chaque fois donnerait un
  // manège, et un décor ne doit pas attirer l'œil qu'on essaie de poser ailleurs.
  const spin = Math.random() < 0.25;
  const from = rand(-24, 24);

  // Sa case, et une place au hasard dedans. Les marges débordent volontiers sur
  // les cases voisines : c'est ce chevauchement qui garde le hasard visible.
  const [col, row] = CELLS[slot % CELLS.length];

  return {
    slot,
    born,
    card:  face ? `${pick(RANKS)}${pick(SUITS)}` as CardId : null,
    left:  col * 25 + rand(-7, 13),
    top:   row * 33 + rand(-8, 15),
    width: rand(92, 168),
    fade:  rand(.14, .30),
    from,
    to:    from + (spin ? pick([-360, 360, 720]) : rand(-18, 18)),
    dx:    rand(-15, 15),
    dy:    rand(-13, 13),
    life:  rand(9, 18),
    // Le trou entre deux vies : une carte s'efface, et la suivante ne surgit pas
    // au même instant à l'autre bout. C'est ce silence qui rend l'apparition
    // suivante lisible comme une apparition.
    wait:  rand(0.4, 4.5),
  };
}

export default function FeltBackdrop() {
  // Le sprite arrive un instant après le premier rendu. En attendant, les cartes
  // seraient des boîtes vides : elles patientent.
  const [deckReady, setDeckReady] = useState(false);
  useEffect(() => { loadDeck().then(() => setDeckReady(true)).catch(() => {}); }, []);

  const [cards, setCards] = useState<Drifter[]>(() =>
    Array.from({ length: SLOTS }, (_, i) => {
      const card = deal(i, 0);
      // À l'ouverture seulement, une attente plus large : sans elle les neuf
      // cartes apparaissent d'un bloc, ce qui se voit comme un rideau qui se
      // lève et non comme un paquet éparpillé.
      return { ...card, wait: rand(0, 7) };
    }));

  /** Une vie s'achève : on retire les dés pour cet emplacement, et rien d'autre. */
  const reborn = (slot: number) =>
    setCards((list) => list.map((c) => (c.slot === slot ? deal(slot, c.born + 1) : c)));

  return (
    <div className="felt-bg" aria-hidden="true">
      {/* La lampe au-dessus de la table, et une lumière plus froide qui lui
          répond de l'autre bord. Deux boucles lentes et décalées : le feutre
          n'est jamais tout à fait immobile. */}
      <span className="felt-glow warm" />
      <span className="felt-glow cool" />

      {deckReady && cards.map((c) => (
        <span
          key={`${c.slot}-${c.born}`}
          className={`felt-card ${c.slot >= ON_PHONE ? 'wide-only' : ''}`}
          style={{
            left: `${c.left}%`,
            top:  `${c.top}%`,
            // Une largeur en pixels seule remplissait un tiers d'un téléphone.
            // Le plafond en vmin est ce qui garde le paquet à l'état de fond.
            '--w': `${c.width}px`,
            '--fade': c.fade,
            '--r0': `${c.from}deg`,
            '--r1': `${c.to}deg`,
            '--dx': `${c.dx}vmin`,
            '--dy': `${c.dy}vmin`,
            animationDuration: `${c.life}s`,
            animationDelay: `${c.wait}s`,
          } as React.CSSProperties}
          onAnimationEnd={(e) => {
            // `animationend` remonte : la garde est sur la CIBLE, pas sur le nom
            // de l'animation. Un nom peut être réécrit par l'outil de build ;
            // « c'est bien cet élément-ci qui a fini » ne peut pas l'être.
            if (e.target === e.currentTarget) reborn(c.slot);
          }}
        >
          <CardFace card={c.card} />
        </span>
      ))}
    </div>
  );
}
