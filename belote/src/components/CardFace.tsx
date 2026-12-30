// ── One card face ────────────────────────────────────────────────────────────
// The sprite is injected into the document by loadDeck(), so a face is nothing
// but a <use> pointing at a symbol id. This lived inline in four places — the
// table card, the drifting backdrop, the last-trick minis and the peek panel —
// and every new deck would have multiplied it.
//
// `preserveAspectRatio="xMidYMid meet"` is the SVG default; two of the four
// sites spelled it out and two did not, which rendered identically. Spelled out
// here once, so the intent is on the page.

import { svgId, tarotSvgId, TAROT_VIEWBOX, type CardId } from '../lib/cards';

/** The svg-cards artboard. Every card, and the back, share it. */
export const CARD_VIEWBOX = '0 0 169.075 244.640';

/**
 * Quel paquet dessine cette carte.
 *
 * Passé explicitement plutôt que deviné à partir de l'identifiant. Les deux
 * familles d'identifiants sont bien disjointes, mais un tapis SAIT à quoi il
 * joue : lui faire dire évite une règle de reconnaissance qu'il faudrait
 * relire chaque fois qu'un jeu ajoute une carte. Et le DOS, lui, n'a pas
 * d'identifiant du tout — sans cette propriété, une carte de tarot retournée
 * montrerait le dos de la belote.
 */
export type Face = 'french' | 'tarot';

interface Props {
  /**
   * The card to show. Null, undefined or omitted shows the back of the pack —
   * which is what a face-down card, an empty slot and the stock all want.
   *
   * Typed as a plain string because the wire types carry `id: string`: the one
   * cast to CardId lives here rather than at every call site.
   */
  card?: string | null;
  deck?: Face;
}

export default function CardFace({ card, deck = 'french' }: Props) {
  const tarot = deck === 'tarot';
  const id = card
    ? (tarot ? tarotSvgId(card) : svgId(card as CardId))
    : (tarot ? 'tarot_back' : 'back');

  return (
    <svg viewBox={tarot ? TAROT_VIEWBOX : CARD_VIEWBOX} preserveAspectRatio="xMidYMid meet">
      <use href={`#${id}`} />
    </svg>
  );
}
