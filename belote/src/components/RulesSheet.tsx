import { Suspense } from 'react';
import Sheet from './Sheet';
import { gameOf } from '../games/registry';

/**
 * Les règles d'UN jeu, chargées avec son board.
 *
 * Elle lisait `room.gameId` : on ne pouvait donc lire que les règles du jeu déjà
 * choisi, ce qui est exactement l'inverse de ce dont on a besoin pour choisir.
 * Elle prend maintenant l'identifiant du jeu qu'on veut lire, et les six tuiles
 * du sélecteur portent chacune la leur.
 */
export default function RulesSheet(
  { gameId, label, onClose }: { gameId: string; label: string; onClose: () => void },
) {
  const entry = gameOf(gameId);
  return (
    <Sheet title={`Règles — ${label}`} onClose={onClose}>
      {entry
        ? <Suspense fallback={<p className="hint">Chargement…</p>}><entry.Rules /></Suspense>
        : <p className="hint">Les règles de ce jeu ne sont pas encore écrites.</p>}
    </Sheet>
  );
}
