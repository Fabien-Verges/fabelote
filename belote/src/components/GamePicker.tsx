// ── Choisir le jeu ───────────────────────────────────────────────────────────
// Sept tuiles posées à plat, pas un bouton qui ouvre une feuille.
//
// C'ÉTAIT une ligne « Belote ▾ » qui ouvrait une liste : deux gestes pour
// changer de jeu, et le nom des autres jeux invisible tant qu'on n'avait
// pas ouvert. Or c'est le premier choix du salon — il commande la taille de la
// table, les équipes, les réglages et le bouton de lancement — et il vivait en
// bas de l'écran derrière une porte fermée.
//
// Elles tiennent en deux ou trois rangées. Chacune porte son « ? » : les règles d'un
// jeu se lisent AVANT de le choisir, et par tout le monde, y compris ceux qui
// n'ont pas la main sur le salon.

import { useState } from 'react';
import RulesSheet from './RulesSheet';
import type { GameCatalogueEntry, RoomView } from '../types';

interface Props {
  room:      RoomView;
  catalogue: GameCatalogueEntry[];
  busy:      boolean;
  act:       (event: string, payload?: unknown) => Promise<boolean>;
}

/**
 * « 4 joueurs », « 3 à 5 joueurs », « 2, 4 ou 6 joueurs ».
 *
 * Une plage continue se dit « de tant à tant » : le poker énumérait « 2, 3, 4,
 * 5, 6, 7 ou 8 joueurs », trois lignes sur une tuile qui en tient deux, et
 * l'énumération n'apprenait rien que les deux bouts ne disent.
 */
function seatLabel(allowed: number[]): string {
  const sorted = [...allowed].sort((a, b) => a - b);
  if (sorted.length === 1) return `${sorted[0]} joueurs`;
  if (sorted.every((n, i) => i === 0 || n === sorted[i - 1] + 1)) {
    return `${sorted[0]} à ${sorted[sorted.length - 1]} joueurs`;
  }
  const last = sorted.pop();
  return `${sorted.join(', ')} ou ${last} joueurs`;
}

export default function GamePicker({ room, catalogue, busy, act }: Props) {
  /** L'identifiant du jeu dont on lit les règles, et non un simple booléen : on
   *  peut lire les règles du tarot en restant à la belote. */
  const [rules, setRules] = useState<string | null>(null);
  const current = catalogue.find((g) => g.id === room.gameId);
  /**
   * Le jeu ne se change pas d'ici : on n'est pas l'hôte, ou la partie tourne.
   *
   * `aria-disabled` et non `disabled` : un bouton désactivé passe à 45 % d'opacité
   * (controls.css), et des tuiles grises dont celle du jeu en cours, c'est le seul
   * endroit qui dit à un invité à quoi on joue, rendu illisible pour lui apprendre
   * qu'il ne décide pas. La garde est dans le clic.
   */
  const locked = !room.youAreHost || room.phase === 'playing';

  // Un seul jeu proposé : le sélecteur ne sélectionne rien. On affiche le nom
  // sans la grille plutôt qu'un choix qui n'en est pas un.
  if (catalogue.length <= 1) {
    return (
      <>
        <p className="game-current">
          <span className="game-icon">{current?.icon}</span> {current?.label ?? room.gameLabel}
          <button
            className="tile-rules"
            data-rules={room.gameId}
            aria-label={`Règles — ${current?.label ?? room.gameLabel}`}
            onClick={() => setRules(room.gameId)}
          >
            ?
          </button>
        </p>
        {rules && (
          <RulesSheet
            gameId={rules}
            label={catalogue.find((g) => g.id === rules)?.label ?? room.gameLabel}
            onClose={() => setRules(null)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <div className="game-grid">
        {catalogue.map((g) => (
          <div key={g.id} className="game-tile">
            {/* `.choice` et `data-game` sont le repère des vérifications
                automatiques (scripts/boardcheck.mjs, scripts/rects.mjs) : le
                libellé est du français accentué et changera, l'identifiant non. */}
            <button
              data-game={g.id}
              className={`game-pick ${g.id === room.gameId ? 'on' : ''} ${locked ? 'locked' : ''}`}
              disabled={busy}
              aria-disabled={locked}
              title={g.blurb}
              onClick={() => { if (!locked) void act('room:game', { gameId: g.id }); }}
            >
              <span className="game-icon">{g.icon}</span>
              <strong>{g.label}</strong>
              <small>{seatLabel(g.seats.allowed)}</small>
            </button>

            {/* Hors du bouton de choix, et toujours actif : lire les règles
                n'est pas choisir, et un invité a le droit de lire. */}
            <button
              className="tile-rules"
              data-rules={g.id}
              aria-label={`Règles — ${g.label}`}
              title={`Règles — ${g.label}`}
              onClick={() => setRules(g.id)}
            >
              ?
            </button>
          </div>
        ))}
      </div>

      {rules && (
        <RulesSheet
          gameId={rules}
          label={catalogue.find((g) => g.id === rules)?.label ?? rules}
          onClose={() => setRules(null)}
        />
      )}
    </>
  );
}
