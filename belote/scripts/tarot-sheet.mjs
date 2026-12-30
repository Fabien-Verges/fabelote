// ── Où est quoi dans la planche de tarot ─────────────────────────────────────
// Une seule source de vérité pour deux scripts qui ne se rencontrent jamais :
// fetch-tarot.mjs découpe l'image amont dans cet ordre, build-decks.mjs place
// les fenêtres du sprite dans le même. Le jour où l'un dérive de l'autre, chaque
// carte du tapis en montre une autre — un défaut qu'on ne voit qu'à l'œil, et
// tard. D'où ce module, sans dépendance, importé des deux côtés.
//
// L'ordre n'obéit à rien : dans la planche amont, les carreaux sont éparpillés
// sur six lignes, les atouts arrivent par paquets, et le 1 de pique est coincé
// entre le cavalier de cœur et le roi de pique. Cette table a été lue carte par
// carte sur l'image ; c'est la seule façon de l'établir.
//
// `null` = case ignorée : le dos bleu de la planche en (0,0) — celui de Fabelote
// le remplace — et la case vide en bas à droite.

export const COLS = 10;

export const SHEET = [
  [null, 'C1', 'C2', 'C3', 'C4',  'C5',  'C6',  'C7',  'C8',  'C9'],
  ['CC', 'CD', 'CR', 'C10','CV',  'D1',  'D2',  'D3',  'D4',  'D5'],
  ['D6', 'DR', 'D10','DV', 'EX',  'H1',  'H2',  'H3',  'H4',  'H5'],
  ['D7', 'H6', 'HD', 'S2', 'S3',  'S4',  'S5',  'S6',  'S7',  'S8'],
  ['D8', 'H7', 'HR', 'S9', 'S10', 'A3',  'A4',  'A5',  'A6',  'A7'],
  ['D9', 'H8', 'H10','SC', 'SV',  'A8',  'A11', 'A14', 'A15', 'A16'],
  ['DC', 'H9', 'HV', 'SD', 'A1',  'A9',  'A12', 'A17', 'A19', 'A21'],
  ['DD', 'HC', 'S1', 'SR', 'A2',  'A10', 'A13', 'A18', 'A20', null],
];

/** L'ordre des cellules de la planche PRODUITE, et donc des symboles du sprite. */
export const ORDER = SHEET.flat().filter((id) => id !== null);

/** La cellule d'une carte dans la planche produite. Voir fetch-tarot.mjs. */
export const CELL = { w: 176, h: 339 };

/** Le paquet doit être complet : quatre couleurs de quatorze, 21 atouts, l'excuse. */
export function checkSheet() {
  const want = [
    ...['S', 'H', 'D', 'C'].flatMap((s) =>
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'V', 'C', 'D', 'R'].map((r) => `${s}${r}`)),
    ...Array.from({ length: 21 }, (_, i) => `A${i + 1}`),
    'EX',
  ];
  const have = new Set(ORDER);
  const missing = want.filter((id) => !have.has(id));
  const extra = ORDER.filter((id) => !want.includes(id));
  if (ORDER.length !== 78 || have.size !== 78 || missing.length || extra.length) {
    throw new Error(`table de découpe fausse : ${ORDER.length} cartes, ${have.size} distinctes`
      + (missing.length ? ` · manque ${missing.join(' ')}` : '')
      + (extra.length ? ` · en trop ${extra.join(' ')}` : ''));
  }
}
