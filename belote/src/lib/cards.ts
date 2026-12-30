import { DECK_VERSIONS } from '../deck-version';
import { APP_NAME, CARD_BACK } from './app';

export type Suit = 'S' | 'H' | 'D' | 'C';
/**
 * Les treize hauteurs d'un paquet de 52. La belote et la coinche n'en jouent
 * que huit, mais c'est ce module qui traduit une carte en symbole du sprite, et
 * il n'a aucune raison de connaître les règles de qui l'appelle.
 */
export type Rank =
  | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';
export type CardId = `${Rank}${Suit}`;

export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const SUIT_LABEL:  Record<Suit, string> = { S: 'Pique', H: 'Cœur', D: 'Carreau', C: 'Trèfle' };

const SVG_SUIT: Record<Suit, string> = { S: 'spade', H: 'heart', D: 'diamond', C: 'club' };
const SVG_RANK: Record<Rank, string> = {
  A: '1', T: '10', J: 'jack', Q: 'queen', K: 'king',
  '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
};

/** Symbol id inside the svg-cards sprite, e.g. 'JS' -> 'spade_jack'. */
export function svgId(card: CardId): string {
  const rank = card.slice(0, -1) as Rank;
  const suit = card.slice(-1) as Suit;
  return `${SVG_SUIT[suit]}_${SVG_RANK[rank]}`;
}

/* ── Le tarot ───────────────────────────────────────────────────────────────
 *
 * Un jeu de tarot n'est pas un jeu de 52 avec des cartes en plus : il a un
 * cavalier entre le valet et la dame, vingt-et-un atouts et une excuse, et ses
 * cartes sont plus hautes — 61 × 112 mm, soit un rapport de 1,81 contre 1,45.
 * Rien de tout cela ne rentre dans `CardId`, d'où un second jeu de types.
 *
 * Les identifiants sont ceux du serveur, couleur d'abord : `S1`, `H10`, `DV`,
 * `CR`, `A21`, `EX`. Couleur d'abord et non hauteur d'abord parce que `CD`
 * — dame de trèfle — se lirait sinon comme « carreau quelque chose ».
 */

/** Le cadre d'une carte de tarot dans le sprite, en unités de la planche. */
export const TAROT_VIEWBOX = '0 0 176 339';

/** Symbole du sprite de tarot, e.g. 'A21' -> 'tarot_A21'. */
export function tarotSvgId(card: string): string {
  return `tarot_${card}`;
}

/**
 * Les sprites disponibles.
 *
 *   belote  les 32 cartes de la belote et le dos — tout le monde le charge
 *   pips    les vingt cartes de 2 à 6, pour les jeux qui se jouent à 52
 *   tarot   les 78 cartes du Tarot nouveau, et son dos
 *
 * Séparés pour qu'un joueur de belote ne télécharge pas des cartes qu'il ne
 * verra jamais. Les ids ne se chevauchent pas, donc svgId() n'a pas à savoir de
 * quel fichier vient un symbole.
 */
export type DeckName = 'belote' | 'pips' | 'tarot';

const FILES: Record<DeckName, string> = {
  belote: 'deck.svg',
  pips:   'deck-pips.svg',
  tarot:  'deck-tarot.svg',
};

/**
 * Le nom du serveur, au dos des cartes. Posé ici et non dans le fichier : un
 * sprite est mis en cache un an sous son empreinte, et changer de nom laisserait
 * l'ancien au dos des cartes de tous ceux qui sont déjà venus.
 */
function signBack(host: HTMLElement): void {
  const text = host.querySelector('#back-name, #tarot-back-name');
  if (!text) return;
  const name = APP_NAME.toLocaleUpperCase('fr');
  text.textContent = name;
  // Neuf lettres tiennent à la taille du dessin ; au-delà, on réduit d'autant.
  const fit = Math.min(1, 9 / name.length);
  text.setAttribute('font-size', (16 * fit).toFixed(1));
  text.setAttribute('letter-spacing', (3.4 * fit).toFixed(1));
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Le dos choisi par qui héberge, à la place du nôtre. Il remplace le CONTENU du
 * symbole : tout ce qui dessine un dos continue de viser le même identifiant.
 * L'image couvre la carte et déborde plutôt que de se déformer, dans le cadre de
 * chacun des deux paquets. Elle n'est posée qu'une fois chargée — si elle ne
 * vient jamais, les cartes gardent le dos d'origine et non un trou.
 */
function dressBack(host: HTMLElement): void {
  const back = host.querySelector('#back, #tarot_back');
  if (!CARD_BACK || !back) return;
  const [w, h] = back.id === 'back' ? [169.075, 244.64] : [176, 339];

  const probe = new Image();
  probe.onload = () => {
    const el = (name: string, attrs: Record<string, string | number>) => {
      const node = document.createElementNS(SVG_NS, name);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      return node;
    };
    // Le cadrage est calculé ici plutôt que confié à `slice` : un SVG apporte ses
    // propres marges et l'ignore.
    const iw = probe.naturalWidth || w, ih = probe.naturalHeight || h;
    const zoom = Math.max(w / iw, h / ih);
    const cover = {
      x: (w - iw * zoom) / 2, y: (h - ih * zoom) / 2, width: iw * zoom, height: ih * zoom,
    };
    const frame = { x: 0.6, y: 0.6, width: w - 1.2, height: h - 1.2, rx: 11 };
    // Une forme CSS et non un <clipPath> : le sprite est masqué, et le navigateur
    // ne suit pas une référence vers un élément qui n'est pas dessiné.
    const round = `clip-path:inset(${0.6 - cover.y}px ${0.6 - cover.x}px round 11px)`;
    back.replaceChildren(
      // Un fond, pour une image à bords transparents.
      el('rect', { ...frame, fill: '#1b1e23' }),
      el('image', { href: CARD_BACK, ...cover, style: round }),
      el('rect', { ...frame, fill: 'none', stroke: '#000', 'stroke-opacity': 0.35, 'stroke-width': 1.2 }),
    );
  };
  probe.src = CARD_BACK;
}

const loading = new Map<DeckName, Promise<void>>();

/**
 * `<use href="fichier.svg#id">` inter-document ne marche que dans Firefox, donc
 * le sprite doit être injecté dans le document. Préchargé pendant que le joueur
 * est encore au salon, pour qu'il soit déjà là quand la table s'ouvre.
 *
 * Sans argument : le paquet de la belote, ce que faisait cette fonction avant
 * qu'il y en ait plusieurs.
 */
export function loadDeck(...names: DeckName[]): Promise<void> {
  const wanted = names.length > 0 ? names : (['belote'] as DeckName[]);

  return Promise.all(wanted.map((name) => {
    const already = loading.get(name);
    if (already) return already;

    const started = fetch(`/${FILES[name]}?v=${DECK_VERSIONS[name] ?? ''}`)
      .then((r) => r.text())
      .then((svg) => {
        const host = document.createElement('div');
        host.id = `deck-sprite-${name}`;
        host.setAttribute('aria-hidden', 'true');
        host.innerHTML = svg;
        signBack(host);
        dressBack(host);
        document.body.prepend(host);
      });
    loading.set(name, started);
    return started;
  })).then(() => undefined);
}
