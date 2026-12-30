// ── Les licences des bibliothèques livrées dans la page ──────────────────────
// Le bundle contient du code de React, Motion, socket.io… Leurs licences (MIT
// pour l'essentiel) demandent toutes la même chose : que leur texte voyage avec
// le code. Vite le retire en compressant ; ce fichier-ci le remet, d'après ce qui
// est réellement installé.
//
//     node scripts/build-licenses.mjs     → public/licences.txt (non versionné)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages;

const blocks = [];
const silent = [];
for (const [key, entry] of Object.entries(lock)) {
  if (!key || entry.dev) continue;
  const dir = path.join(ROOT, key);
  if (!fs.existsSync(dir)) continue;   // facultatif, et absent de cette plateforme
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  if (!file) silent.push(pkg.name);
  const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
  blocks.push([
    `${pkg.name} ${pkg.version} — ${pkg.license ?? 'voir ci-dessous'}`,
    '-'.repeat(72),
    file ? fs.readFileSync(path.join(dir, file), 'utf8').trim()
      : `Licence ${pkg.license}${author ? `, ${author}` : ''}. Texte non fourni par le paquet.`,
  ].join('\n'));
}

fs.writeFileSync(
  path.join(ROOT, 'public', 'licences.txt'),
  `Bibliothèques intégrées à cette application, et leurs licences\n${'='.repeat(72)}\n\n`
  + blocks.join('\n\n\n') + '\n',
);
console.log(`[licences] ${blocks.length} bibliothèques${silent.length ? ` · sans texte : ${silent.join(', ')}` : ''}`);
