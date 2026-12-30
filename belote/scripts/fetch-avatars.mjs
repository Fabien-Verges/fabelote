// Fetches the DiceBear avatars once and vendors them under public/avatars/.
//
// Run manually when the roster needs to change:
//     node scripts/fetch-avatars.mjs
//
// Three families ship: "critters" (ids av-NN), "clay" (cl-NN) and "sprouts"
// (sp-NN). The critter prefix stays `av-` for backwards compatibility — it is
// what every player's browser has already stored.
//
// Why vendored rather than called at runtime:
//   - neither style ships in an npm package, so there is nothing to install;
//   - hitting the API from the player's browser would leak every visitor to a
//     third party and break the app whenever that host is down;
//   - fetching during `docker build` would make our build depend on someone
//     else's uptime.
// The output is committed, which CC0 1.0 explicitly allows.
//
// Why one file per avatar rather than a single <use> sprite:
//   The animation is CSS living inside the SVG, keyed off `svg:has(.<p>-medium)`
//   and per-part classes. A <use> reference clones the symbol into a shadow tree
//   that document stylesheets do not select into, so a sprite would render the
//   avatars perfectly — and silently frozen. Standalone files loaded through
//   <img> keep each SVG its own document, which is what DiceBear documents as
//   the supported way to animate.

import { createHash } from 'node:crypto';
import fs   from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'avatars');
const OUT_TS  = path.join(ROOT, 'src', 'avatar-list.ts');

const API = 'https://api.dicebear.com/10.x';

// none | slowest | slow | medium | fast | fastest. Every keyframe is already
// wrapped in a prefers-reduced-motion guard, so this is safe to leave on.
const VARIANT = 'medium';

/** Fixed seeds: the roster must stay stable, or stored avatars change face. */
const SEEDS = [
  'Amande',   'Bergamote', 'Cassis',    'Datte',      'Eglantine', 'Figue',
  'Genievre', 'Houblon',   'Iris',      'Jonquille',  'Kiwi',      'Lavande',
  'Mirabelle','Noisette',  'Olive',     'Pistache',   'Quetsche',  'Romarin',
  'Sureau',   'Thym',      'Ugni',      'Verveine',   'Wasabi',    'Xeres',
  'Yuzu',     'Zeste',     'Abricot',   'Basilic',    'Cerise',    'Estragon',
  'Fenouil',  'Gingembre', 'Hysope',    'Immortelle', 'Jasmin',    'Kumquat',
];

const FAMILIES = [
  { id: 'av', style: 'critters', label: 'Critters' },
  { id: 'cl', style: 'clay',     label: 'Clay' },
  { id: 'sp', style: 'sprouts',  label: 'Sprouts' },
];

// Deterministic spread: the roster must stay identical across regenerations, so
// no randomness. Golden-ratio increments give neighbouring indices very
// different values, which matters because avatars are shown in index order.
const GOLDEN = 0.6180339887;
const frac = (x) => x - Math.floor(x);

/**
 * Gives one avatar its own rhythm.
 *
 * DiceBear ships identical timings in every file, so a row of avatars breathes
 * in perfect lockstep — which reads as mechanical rather than alive. The style's
 * own `--<p>-t` multiplier retimes all its animations coherently, and a negative
 * animation-delay starts each loop part-way through. Without that delay they
 * would still blink on the same frame, only at different speeds.
 *
 * Durations are read back from the file rather than hardcoded, so a retime
 * upstream keeps the phases proportional — and so that the two styles, whose
 * CSS is written differently, are both handled.
 */
function desynchronise(svg, index, prefix) {
  const durations = {};
  const rule = new RegExp(
    `\\.(${prefix}-[a-z]+)\\{[^}]*animation:\\s*\\w+\\s+calc\\(var\\(--${prefix}-t,\\s*1\\)\\*([\\d.]+)s\\)`,
    'g',
  );
  for (const [, cls, secs] of svg.matchAll(rule)) durations[cls] = parseFloat(secs);

  if (Object.keys(durations).length === 0) {
    throw new Error(`fetch-avatars: durées introuvables (${prefix}, avatar ${index})`);
  }

  const speed = +(0.82 + frac((index + 1) * GOLDEN) * 0.42).toFixed(3);   // 0.82 → 1.24

  const delays = Object.entries(durations)
    .map(([cls, seconds], k) => {
      const phase = frac((index + 1) * GOLDEN * (k + 1) + k * 0.37);
      return `.${cls}{animation-delay:${-(phase * seconds * speed).toFixed(2)}s}`;
    })
    .join('');

  // Appended last on purpose: DiceBear sets the animation shorthand, which
  // resets animation-delay, so the override has to come after it in source
  // order. Same specificity as theirs, so later simply wins.
  const style = `<style>svg:has(.${prefix}-${VARIANT}){--${prefix}-t:${speed}}${delays}</style>`;
  return svg.replace(/<\/svg>\s*$/, `${style}</svg>`);
}

const ATTRIBUTION = (label) =>
  `<!-- "${label}" (https://www.dicebear.com) by "DiceBear", licensed under CC0 1.0 ` +
  '(https://creativecommons.org/publicdomain/zero/1.0/). ' +
  'Vendored by scripts/fetch-avatars.mjs — do not edit by hand. -->';

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

let total = 0;
const digest = createHash('sha256');

for (const family of FAMILIES) {
  for (const [index, seed] of SEEDS.entries()) {
    const url = `${API}/${family.style}/svg?seed=${encodeURIComponent(seed)}&animationVariant=${VARIANT}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`fetch-avatars: ${family.style}/${seed} → HTTP ${response.status}`);

    const raw = await response.text();

    const svg = raw
      // ~700 bytes of RDF repeated identically in every file; attribution is
      // kept as a comment instead, and spelled out in the README.
      .replace(/<metadata[\s\S]*?<\/metadata>/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      // Both styles bake an opaque backdrop into every avatar. Drop it so the
      // disc behind it is ours and can follow the felt-and-gold palette. The
      // identically sized rect inside the clipPath carries no fill and stays.
      .replace(/<rect\s+width="100"\s+height="100"\s+fill="[^"]*"\s*\/>/g, '')
      .replace(/^(<svg[^>]*>)/, `$1${ATTRIBUTION(family.label)}`);

    const prefix = /svg:has\(\.([a-z]+)-medium\)/.exec(svg)?.[1];
    if (!prefix || !svg.includes('@keyframes')) {
      throw new Error(`fetch-avatars: ${family.style}/${seed} n'est pas animé`);
    }

    // Deliberately no SVGO pass: preset-default runs `inlineStyles`, which folds
    // the <style> block into style attributes and would destroy the keyframes.
    // These files are a few kB and nginx gzips them to a few hundred bytes.
    const varied = desynchronise(svg, index, prefix);

    const id = `${family.id}-${String(index).padStart(2, '0')}`;
    fs.writeFileSync(path.join(OUT_DIR, `${id}.svg`), varied);
    digest.update(varied);
    total += varied.length;

    process.stdout.write(`\r[avatars] ${family.style} ${index + 1}/${SEEDS.length}   `);
  }
}

const version = digest.digest('hex').slice(0, 8);
const idsOf = (family) =>
  SEEDS.map((_, i) => `'${family.id}-${String(i).padStart(2, '0')}'`);

fs.writeFileSync(
  OUT_TS,
  '// Generated by scripts/fetch-avatars.mjs — do not edit.\n' +
  `export const AVATARS_VERSION = '${version}';\n\n` +
  FAMILIES.map((f) =>
    `export const ${f.id.toUpperCase()}_IDS = [\n  ${idsOf(f).join(',\n  ')},\n] as const;`
  ).join('\n\n') + '\n\n' +
  'export const AVATAR_FAMILIES = [\n' +
  FAMILIES.map((f) => `  { id: '${f.id}', label: '${f.label}', ids: ${f.id.toUpperCase()}_IDS },`).join('\n') +
  '\n] as const;\n\n' +
  `export const AVATAR_IDS = [${FAMILIES.map((f) => `...${f.id.toUpperCase()}_IDS`).join(', ')}] as const;\n\n` +
  'export type AvatarId = (typeof AVATAR_IDS)[number];\n\n' +
  'export function isAvatarId(value: unknown): value is AvatarId {\n' +
  '  return typeof value === \'string\' && (AVATAR_IDS as readonly string[]).includes(value);\n' +
  '}\n\n' +
  '/** A face for a first-time visitor, so nobody starts as the same critter. */\n' +
  'export function randomAvatar(): AvatarId {\n' +
  '  return AVATAR_IDS[Math.floor(Math.random() * AVATAR_IDS.length)];\n' +
  '}\n\n' +
  'export const DEFAULT_AVATAR: AvatarId = AVATAR_IDS[0];\n\n' +
  '// The files are served immutable for a year, so the URL has to carry a\n' +
  '// version: regenerating the roster rewrites the same paths, and without this\n' +
  '// every browser that already holds one would keep the stale copy forever.\n' +
  'export function avatarUrl(id: AvatarId): string {\n' +
  '  return `/avatars/${id}.svg?v=' + version + '`;\n' +
  '}\n'
);

const kb = (n) => `${(n / 1024).toFixed(0)} Ko`;
console.log(
  `\n[avatars] ${FAMILIES.length} familles × ${SEEDS.length} = ` +
  `${FAMILIES.length * SEEDS.length} avatars animés · ${kb(total)} · v${version}`
);
