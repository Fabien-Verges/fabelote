// Découpe le paquet svg-cards en plusieurs sprites, un par famille de jeu.
//
// Pourquoi une étape de build : `<use href="fichier.svg#id">` inter-document
// n'est supporté que par Firefox, donc le sprite doit vivre dans le DOM. Le
// fichier amont pèse 962 Ko, et presque tout ce poids tient dans les douze
// figures — dont une belote a besoin en entier.
//
// DEUX sprites plutôt qu'un gros :
//
//   deck.svg       les 32 cartes de la belote et le dos. INCHANGÉ — mêmes ids,
//                  même contenu, donc même empreinte : le navigateur d'un
//                  joueur de belote garde son cache.
//   deck-pips.svg  les vingt cartes qui manquent (2 à 6), pour le président,
//                  le tamalou et le poker. Même schéma d'ids, donc svgId() n'a
//                  pas à savoir de quel fichier vient un symbole.
//
// Un joueur de belote ne paie donc pas un octet pour des cartes qu'il ne verra
// jamais, et un joueur de président paie quarante kilo-octets de plus. Un sprite
// unique de 52 cartes aurait fait payer tout le monde.
//
// Source : https://github.com/htdebeer/SVG-cards (LGPL-2.1), lui-même un fork
// du paquet original de David Bellot. LICENSE et AUTHORS sont copiés à côté.

import { createHash } from 'node:crypto';
import fs   from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { optimize } from 'svgo';
import { CELL as TAROT_CELL, COLS as TAROT_COLS, ORDER as TAROT_ORDER, checkSheet }
  from './tarot-sheet.mjs';

const ROOT   = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG    = path.join(ROOT, 'node_modules', 'svg-cards');
const SRC    = path.join(PKG, 'svg-cards.svg');
const OUT_TS = path.join(ROOT, 'src', 'deck-version.ts');

const SUITS = ['club', 'diamond', 'heart', 'spade'];
/** Ce que la belote et la coinche jouent. 1 = as. */
const BELOTE_RANKS = ['1', '7', '8', '9', '10', 'jack', 'queen', 'king'];
/** Ce qu'il faut ajouter pour un paquet de 52. */
const PIP_RANKS    = ['2', '3', '4', '5', '6'];
// Le dos n'est PAS repris de l'amont : le leur est trois rectangles plats qui
// font remplissage dès qu'une carte est dessinée à 150 px. Le nôtre est écrit
// plus bas, et n'appartient qu'au premier sprite — un seul dos suffit à tous
// les jeux, puisqu'ils chargent tous deck.svg.
const DECKS = [
  { name: 'belote', file: 'deck.svg',      ranks: BELOTE_RANKS, back: true  },
  { name: 'pips',   file: 'deck-pips.svg', ranks: PIP_RANKS,    back: false },
];

/**
 * Le nom qu'il porte est remplacé au chargement par celui du serveur (lib/cards.ts).
 *
 * Our own card back, in the card's own 169.075 × 244.64 frame.
 *
 * Vector all the way down on purpose: these are drawn anywhere from 30 px on an
 * opponent's fan to 190 px in your hand, and a raster would have to be sized for
 * the largest of those and downscaled for the rest. The lattice is one <pattern>
 * defined once in the sprite — every <use href="#back"> resolves the url against
 * the document, so a table of thirty-two backs costs one definition.
 */
const BACK = `
<pattern id="back-weave" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
  <rect width="11" height="11" fill="#262a31"/>
  <path d="M5.5 0v11M0 5.5h11" stroke="#6d5824" stroke-width="1.3"/>
  <circle cx="5.5" cy="5.5" r="1.2" fill="#8f7530"/>
</pattern>
<g id="back">
  <rect x=".6" y=".6" width="167.9" height="243.4" rx="11" fill="#1b1e23"/>
  <rect x="5.5" y="5.5" width="158.1" height="233.6" rx="7" fill="url(#back-weave)"/>
  <rect x="9" y="9" width="151.1" height="226.6" rx="4.5" fill="none"
        stroke="#c8a03a" stroke-width="1.2" stroke-opacity=".8"/>
  <g fill="none" stroke="#d9b455" stroke-width="1.6">
    <path d="M84.5 68 118 106 84.5 144 51 106Z"/>
    <path d="M84.5 83.5 105 106 84.5 128.5 64 106Z"/>
  </g>
  <circle cx="84.5" cy="106" r="4.8" fill="#d9b455"/>
  <text id="back-name" x="84.5" y="180" text-anchor="middle" fill="#d9b455"
        font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif"
        font-size="16" font-weight="700" letter-spacing="3.4">FABELOTE</text>
</g>`;


const src = fs.readFileSync(SRC, 'utf8');

// ── Split the flat <defs> into id -> markup ───────────────────────────────────
const defsStart = src.indexOf('>', src.indexOf('<defs')) + 1;
const defsEnd   = src.lastIndexOf('</defs>');
const defs      = src.slice(defsStart, defsEnd);

const elements = new Map();   // top-level id -> markup
const owner    = new Map();   // any id in the document -> its top-level ancestor
const order    = [];
{
  const tag = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let depth = 0, start = 0, id = null, m;
  const claim = (topId, markup) => {
    elements.set(topId, markup);
    order.push(topId);
    // References can point at ids nested inside a top-level symbol (#lace holds
    // a #g_lace2, for instance), so every id maps back to the block that owns it.
    for (const n of markup.matchAll(/\bid="([^"]+)"/g)) owner.set(n[1], topId);
  };
  while ((m = tag.exec(defs)) !== null) {
    const [, close, , attrs, selfClosing] = m;
    if (close) {
      if (--depth === 0 && id) { claim(id, defs.slice(start, tag.lastIndex)); id = null; }
      continue;
    }
    if (depth === 0) {
      start = m.index;
      id = /\bid="([^"]+)"/.exec(attrs)?.[1] ?? null;
      if (selfClosing && id) { claim(id, defs.slice(start, tag.lastIndex)); id = null; continue; }
    }
    if (!selfClosing) depth++;
  }
}

// ── Un sprite ────────────────────────────────────────────────────────────────
// Clôture transitive sur les <use href="#…">, puis SVGO. Le corps est le même
// pour chaque paquet ; seule la liste de cartes racines change.

function buildDeck({ file, ranks, back }) {
  const roots = SUITS.flatMap((suit) => ranks.map((rank) => `${suit}_${rank}`));

  const keep    = new Set();
  const pending = [...roots];
  while (pending.length) {
    const ref = pending.pop();
    const id  = owner.get(ref);
    if (!id) throw new Error(`build-decks: id introuvable dans svg-cards.svg — ${ref}`);
    if (keep.has(id)) continue;
    keep.add(id);
    for (const m of elements.get(id).matchAll(/(?:xlink:)?href="#([^"]+)"/g)) pending.push(m[1]);
  }

  const missing = roots.filter((id) => !keep.has(id));
  if (missing.length) throw new Error(`build-decks: cartes manquantes — ${missing.join(', ')}`);

  const kept = order.filter((id) => keep.has(id));
  const raw  =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"' +
    ' viewBox="0 0 169.075 244.640"><defs>' +
    kept.map((id) => elements.get(id)).join('') +
    (back ? BACK : '') +
    '</defs></svg>';

  // Les ids sont référencés depuis React à l'exécution, et le fichier EST un
  // <defs> : les plugins qui ramassent les ids ou les defs inutilisés le
  // videraient.
  const { data } = optimize(raw, {
    multipass: true,
    plugins: [{
      name: 'preset-default',
      params: {
        overrides: {
          cleanupIds:       false,
          removeUselessDefs: false,
          removeHiddenElems: false,
          collapseGroups:    false,
          moveGroupAttrsToElems: false,
          convertPathData: { floatPrecision: 2 },
          cleanupNumericValues: { floatPrecision: 2 },
        },
      },
    }],
  });

  const hash = createHash('sha256').update(data).digest('hex').slice(0, 8);
  const out  = path.join(ROOT, 'public', file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, data);

  return { symbols: kept.length + (back ? 1 : 0), bytes: data.length, hash };
}

/**
 * Le sprite du tarot : soixante-dix-huit fenêtres sur UNE planche, plus un dos.
 *
 * Rien à voir avec les deux autres, et pour une raison de fond : les cartes de
 * tarot viennent d'un dessin matriciel, pas de tracés. Le sprite ne contient
 * donc pas de dessin pour elles, seulement des fenêtres — un `<symbol>` par
 * carte, dont le `viewBox` recadre la planche sur la bonne cellule. La planche
 * est téléchargée une fois par scripts/fetch-tarot.mjs et versionnée : elle ne se
 * régénère pas à chaque build, et ce build-ci ne touche qu'à du texte.
 *
 * LE DOS, lui, est vectoriel : c'est celui de Fabelote, et il ne vient pas de la
 * planche — qui en a un, bleu, sans rapport avec le reste du site.
 *
 * Le résultat s'utilise exactement comme les autres : `<use href="#tarot_A21">`.
 */
const TAROT = { file: 'deck-tarot.svg', cell: TAROT_CELL, cols: TAROT_COLS };

/**
 * Le dos de Fabelote, redessiné dans le cadre du tarot.
 *
 * Recopié plutôt que réutilisé, et c'est délibéré. `BACK` est écrit dans le
 * cadre 169 × 244 d'une carte à jouer ordinaire ; une carte de tarot fait
 * 176 × 339, soit un rapport de 1,93 contre 1,45. L'étirer aurait ovalisé le
 * losange et écrasé le tressage. Partager une fonction paramétrée aurait été
 * plus élégant — et aurait touché au sprite de la belote, dont l'empreinte est
 * gelée. Le même dessin, deux cadres, deux écritures.
 */
function tarotBack(w, h) {
  const cx = w / 2;
  const cy = h * 0.44;
  const r = w * 0.20;
  return `
<pattern id="tarot-weave" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
  <rect width="11" height="11" fill="#262a31"/>
  <path d="M5.5 0v11M0 5.5h11" stroke="#6d5824" stroke-width="1.3"/>
  <circle cx="5.5" cy="5.5" r="1.2" fill="#8f7530"/>
</pattern>
<symbol id="tarot_back" viewBox="0 0 ${w} ${h}">
  <rect x=".6" y=".6" width="${w - 1.2}" height="${h - 1.2}" rx="11" fill="#1b1e23"/>
  <rect x="5.5" y="5.5" width="${w - 11}" height="${h - 11}" rx="7" fill="url(#tarot-weave)"/>
  <rect x="9" y="9" width="${w - 18}" height="${h - 18}" rx="4.5" fill="none"
        stroke="#c8a03a" stroke-width="1.2" stroke-opacity=".8"/>
  <g fill="none" stroke="#d9b455" stroke-width="1.6">
    <path d="M${cx} ${cy - r} ${cx + r} ${cy} ${cx} ${cy + r} ${cx - r} ${cy}Z"/>
    <path d="M${cx} ${cy - r * 0.58} ${cx + r * 0.58} ${cy} ${cx} ${cy + r * 0.58} ${cx - r * 0.58} ${cy}Z"/>
  </g>
  <circle cx="${cx}" cy="${cy}" r="4.8" fill="#d9b455"/>
  <text id="tarot-back-name" x="${cx}" y="${h * 0.72}" text-anchor="middle" fill="#d9b455"
        font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif"
        font-size="16" font-weight="700" letter-spacing="3.4">FABELOTE</text>
</symbol>`;
}

function buildTarot() {
  checkSheet();
  const { cell, cols } = TAROT;
  const rows = Math.ceil(TAROT_ORDER.length / cols);
  const sheet = { w: cols * cell.w, h: rows * cell.h };

  // La planche est servie avec un cache d'un an : sans empreinte dans l'URL, la
  // remplacer un jour ne changerait rien pour les navigateurs qui l'ont déjà.
  const image = fs.readFileSync(path.join(ROOT, 'public', 'tarot.webp'));
  const sheetHash = createHash('sha256').update(image).digest('hex').slice(0, 8);

  const symbols = TAROT_ORDER.map((id, i) => {
    const x = -(i % cols) * cell.w;
    const y = -Math.floor(i / cols) * cell.h;
    return `<symbol id="tarot_${id}" viewBox="0 0 ${cell.w} ${cell.h}">`
      + `<image href="/tarot.webp?v=${sheetHash}" x="${x}" y="${y}" `
      + `width="${sheet.w}" height="${sheet.h}"/>`
      + `</symbol>`;
  }).join('');

  const data = `<svg xmlns="http://www.w3.org/2000/svg" `
    + `xmlns:xlink="http://www.w3.org/1999/xlink" style="display:none">`
    + tarotBack(cell.w, cell.h) + symbols
    + `</svg>`;
  const hash = createHash('sha256').update(data).digest('hex').slice(0, 8);
  fs.writeFileSync(path.join(ROOT, 'public', TAROT.file), data);
  return { symbols: TAROT_ORDER.length + 1, bytes: data.length, hash };
}

// ── Tous les paquets ─────────────────────────────────────────────────────────

const versions = {};
const kb = (n) => `${(n / 1024).toFixed(0)} Ko`;

for (const deck of DECKS) {
  const built = buildDeck(deck);
  versions[deck.name] = built.hash;
  console.log(
    `[deck] ${deck.file.padEnd(14)} ${String(built.symbols).padStart(3)} symboles · ` +
    `${kb(built.bytes).padStart(7)} (gzip ~${kb(zlib.gzipSync(fs.readFileSync(path.join(ROOT, 'public', deck.file))).length)}) · v${built.hash}`
  );
}

{
  const built = buildTarot();
  versions.tarot = built.hash;
  console.log(
    `[deck] ${TAROT.file.padEnd(14)} ${String(built.symbols).padStart(3)} symboles · ` +
    `${kb(built.bytes).padStart(7)} + planche ${kb(fs.statSync(path.join(ROOT, 'public', 'tarot.webp')).size)} · v${built.hash}`
  );
}

fs.writeFileSync(
  OUT_TS,
  '// Généré par scripts/build-decks.mjs — ne pas éditer.\n' +
  'export const DECK_VERSIONS: Record<string, string> = ' +
  JSON.stringify(versions, null, 2) + ';\n\n' +
  '/** Le paquet de la belote, pour les appelants qui n\'en demandent pas d\'autre. */\n' +
  `export const DECK_VERSION = '${versions.belote}';\n`,
);

for (const file of ['LICENSE', 'AUTHORS']) {
  const from = path.join(PKG, file);
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(ROOT, 'public', `deck-${file}.txt`));
}
