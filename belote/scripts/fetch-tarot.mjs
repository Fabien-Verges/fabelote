// ── Le paquet de tarot, une fois pour toutes ─────────────────────────────────
// Les 78 cartes viennent de « Deck of french tarot playing cards », versé dans
// le domaine public sur freesvg.org (fiche 197045, 2022).
//
// UN AVERTISSEMENT, PARCE QUE LE NOM DU FICHIER MENT. Le fichier amont s'appelle
// `frenchtatotcards.svg` et n'est PAS du vectoriel : c'est un unique PNG de
// 2522 × 3866 encodé en base64 dans une balise `<image>`, elle-même enveloppée
// dans un `<svg>`. Découper « chaque carte au format SVG » ne donnerait donc pas
// des tracés mais soixante-dix-huit fichiers enveloppant chacun un morceau de
// bitmap — plus lourd que ce qu'on fait ici, et pas plus net.
//
// Ce qu'on fait à la place : on découpe la planche, on la recompose en une seule
// image, et le sprite en donne une fenêtre par carte. Chaque carte est donc bien
// adressable une par une — `<use href="#tarot_A21">` — ce qui est le besoin réel.
//
// Le DOS ne vient pas de la planche : c'est celui de Fabelote, vectoriel, dessiné
// dans build-decks.mjs. La planche en a un, bleu, qui n'a rien à faire là.
//
//     npm install --no-save sharp
//     node scripts/fetch-tarot.mjs
//
// `sharp` s'installe à la demande et n'est PAS une dépendance du projet : il ne
// sert qu'ici, il pèse une dizaine de mégaoctets, et le build de l'image Docker
// n'a aucune raison de le porter. Le build ne fait que découper la planche en
// symboles — voir buildTarot() dans build-decks.mjs, qui ne touche qu'à du texte.
//
// Sortie : public/tarot.webp (la planche) et public/tarot-LICENSE.txt.

import sharp from 'sharp';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CELL, COLS, ORDER, SHEET, checkSheet } from './tarot-sheet.mjs';

const PUBLIC = new URL('../public/', import.meta.url).pathname;
const CACHE  = new URL('../.tarot-cache/', import.meta.url).pathname;
const AGENT  = 'Mozilla/5.0 (X11; Linux x86_64) fabelote-deck-build/2.0';

const PAGE = 'https://freesvg.org/deck-of-french-tarot-playing-cards';
const FILE = 'https://freesvg.org/download/197045';

/*
 * La cellule et la qualité d'encodage.
 *
 * La source donne 250 × 481 par carte. Mesuré sur les 78, planche entière :
 *
 *     250 × 481, q80          1605 Ko
 *     190 × 366, q68 effort 6  804 Ko
 *     176 × 339, q72 effort 6  747 Ko   ← CELL, dans tarot-sheet.mjs
 *     160 × 308, q72 effort 6  638 Ko
 *
 * 176 de large, c'est une fois et demie la taille d'affichage sur un écran
 * d'ordinateur et deux fois et demie sur un téléphone. En dessous, les scènes
 * des atouts — des gravures fines, pas des aplats — commencent à baver.
 */
const QUALITY = 72;
const EFFORT = 6;


async function main() {
  console.log('\n── Le tarot français, domaine public ───────────────────────────\n');

  checkSheet();

  const png = await source();
  const meta = await sharp(png).metadata();
  const cw = meta.width / COLS;
  const ch = meta.height / SHEET.length;
  console.log(`  planche amont ${meta.width}×${meta.height} · cellule ${Math.round(cw)}×${Math.round(ch)}`);

  const cells = [];
  for (const [i, id] of ORDER.entries()) {
    const [r, c] = locate(id);
    // Un filet noir d'un pixel sépare les cartes : on le laisse dehors.
    const crop = await sharp(png)
      .extract({
        left: Math.round(c * cw) + 1, top: Math.round(r * ch) + 1,
        width: Math.floor(cw) - 2,   height: Math.floor(ch) - 2,
      })
      .resize(CELL.w, CELL.h, { fit: 'fill' })
      // La source est en RGBA et ses marges sont transparentes ; aplati sur du
      // blanc, sans quoi le bord des cartes devient noir sur la planche opaque.
      .flatten({ background: '#ffffff' })
      .toBuffer();
    cells.push({ input: crop, left: (i % COLS) * CELL.w, top: Math.floor(i / COLS) * CELL.h });
  }

  const rows = Math.ceil(ORDER.length / COLS);
  const atlas = await sharp({
    create: {
      width: COLS * CELL.w, height: rows * CELL.h,
      channels: 3, background: '#ffffff',
    },
  }).composite(cells).webp({ quality: QUALITY, effort: EFFORT }).toBuffer();

  mkdirSync(PUBLIC, { recursive: true });
  writeFileSync(join(PUBLIC, 'tarot.webp'), atlas);
  writeFileSync(join(PUBLIC, 'tarot-LICENSE.txt'), LICENCE);

  console.log(`  ${ORDER.length} cartes · planche ${COLS * CELL.w}×${rows * CELL.h} · ${Math.round(atlas.length / 1024)} Ko`);
  console.log('  public/tarot.webp et public/tarot-LICENSE.txt écrits\n');
}

function locate(id) {
  for (const [r, row] of SHEET.entries()) {
    const c = row.indexOf(id);
    if (c >= 0) return [r, c];
  }
  throw new Error(`carte absente de la planche : ${id}`);
}

/**
 * L'image amont, mise en cache.
 *
 * freesvg.org sert son fichier derrière un cookie de session et vérifie le
 * référent : télécharger l'URL nue rend zéro octet. On passe donc par la fiche.
 */
async function source() {
  mkdirSync(CACHE, { recursive: true });
  const png = join(CACHE, 'frenchtarotcards.png');
  if (existsSync(png)) return readFileSync(png);

  const svg = join(CACHE, 'frenchtarotcards.svg');
  let markup;
  if (existsSync(svg)) {
    markup = readFileSync(svg, 'utf8');
  } else {
    const jar = await (await fetch(PAGE, { headers: { 'User-Agent': AGENT } })).headers.get('set-cookie');
    const res = await fetch(FILE, {
      headers: {
        'User-Agent': AGENT,
        Referer: PAGE,
        Accept: 'image/svg+xml,image/*,*/*;q=0.8',
        ...(jar ? { Cookie: jar.split(';')[0] } : {}),
      },
    });
    markup = await res.text();
    if (!markup.includes('<image')) {
      throw new Error(`freesvg.org n'a pas rendu l'image (${res.status}, ${markup.length} octets)`);
    }
    writeFileSync(svg, markup);
  }

  const m = /xlink:href="data:image\/png;base64,([\s\S]*?)"/.exec(markup);
  if (!m) throw new Error('pas de PNG encodé dans le fichier amont');
  const raw = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
  writeFileSync(png, raw);
  return raw;
}

const LICENCE = `Cartes de tarot français — domaine public
=========================================

Les 78 cartes du tapis de tarot de Fabelote viennent du dessin « Deck of french
tarot playing cards », versé dans le domaine public.

  Source      freesvg.org, fiche 197045, publiée le 25 septembre 2022
              https://freesvg.org/deck-of-french-tarot-playing-cards
  Licence     Domaine public (CC0), telle que déclarée par freesvg.org

Le fichier amont porte l'extension .svg mais ne contient pas de tracés : c'est un
PNG de 2522 × 3866 encodé en base64 dans une balise <image>. Les cartes ont été
découpées de cette image, redimensionnées et assemblées en une planche unique
(public/tarot.webp) par scripts/fetch-tarot.mjs ; rien d'autre n'a été modifié.

Le DOS des cartes n'en vient pas : c'est celui de Fabelote, dessiné en vectoriel
dans scripts/build-decks.mjs.
`;

if (import.meta.url === `file://${process.argv[1]}`) await main();
