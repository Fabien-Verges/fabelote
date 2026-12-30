// ── Les réglages du jeu choisi ───────────────────────────────────────────────
// Entièrement piloté par le catalogue que le serveur envoie : cet écran ne sait
// pas ce qu'est un score cible, ni une annonce, ni une blinde. C'est l'invariant
// qui fait qu'ajouter un jeu ne demande aucune branche dans un écran partagé.
//
// Deux formes suffisent aux six jeux, et les deux se rendent avec le vocabulaire
// .choices / .choice.compact déjà en place — déjà dimensionné au point de
// rupture téléphone, donc rien de neuf à vérifier sur mobile.

import type { GameCatalogueEntry, RoomView, SettingValue } from '../types';

interface Props {
  room:      RoomView;
  catalogue: GameCatalogueEntry[];
  busy:      boolean;
  act:       (event: string, payload?: unknown) => Promise<boolean>;
}

interface Choice { value: SettingValue; label: string; hint?: string }

const TOGGLE: Choice[] = [
  { value: true,  label: 'Oui' },
  { value: false, label: 'Non' },
];

export default function SettingsPanel({ room, catalogue, busy, act }: Props) {
  const entry = catalogue.find((g) => g.id === room.gameId);
  const specs = entry?.settings ?? [];
  const editable = room.youAreHost && !room.paused;

  const seatRow = room.seatChoices.length > 1;
  if (specs.length === 0 && !seatRow) return null;

  return (
    <>
      {seatRow && (
        <fieldset className="field">
          <legend>Nombre de joueurs</legend>
          <div className="choices">
            {room.seatChoices.map((n) => (
              <button
                key={n}
                className={`choice compact ${room.seatCount === n ? 'on' : ''}`}
                disabled={busy || !editable}
                onClick={() => void act('room:seatCount', { count: n })}
              >
                {n}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {specs.map((spec) => {
        const options: Choice[] = spec.kind === 'choice' ? spec.options : TOGGLE;
        return (
          <fieldset className="field" key={spec.id}>
            <legend>{spec.label}</legend>
            {spec.hint && <p className="hint">{spec.hint}</p>}
            <div className="choices">
              {options.map((o) => (
                <button
                  key={String(o.value)}
                  className={`choice compact ${room.settings[spec.id] === o.value ? 'on' : ''}`}
                  disabled={busy || !editable}
                  onClick={() => void act('room:options', { settings: { [spec.id]: o.value } })}
                >
                  {o.label}
                  {o.hint && <small>{o.hint}</small>}
                </button>
              ))}
            </div>
          </fieldset>
        );
      })}
    </>
  );
}
