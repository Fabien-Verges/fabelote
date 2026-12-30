// ── Le thème d'un jeu ne peut pas déborder sur un autre ──────────────────────
// Chaque sélecteur d'un src/games/<id>/theme.css doit commencer par .game-<id>.
//
// C'est ce contrôle, et non une convention, qui fait de « modifier la coinche ne
// peut pas casser la belote » une garantie : sans lui, un `.felt { … }` posé
// dans le thème de la coinche repeindrait le tapis de tout le monde, et
// personne ne s'en apercevrait avant de rouvrir une partie de belote.

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../src/games', import.meta.url).pathname;

if (!existsSync(ROOT)) process.exit(0);

let bad = 0;

for (const id of readdirSync(ROOT, { withFileTypes: true })) {
  if (!id.isDirectory()) continue;
  const file = join(ROOT, id.name, 'theme.css');
  if (!existsSync(file)) continue;

  const css = readFileSync(file, 'utf8')
    // Les commentaires peuvent contenir n'importe quoi, y compris des exemples.
    .replace(/\/\*[\s\S]*?\*\//g, '');

  const scope = `.game-${id.name}`;

  // Les sélecteurs sont ce qui précède chaque `{` de premier niveau. Pas un
  // parseur CSS : un theme.css est une poignée de règles plates, et une
  // dépendance de plus pour ça serait mal payée.
  let depth = 0;
  let buffer = '';
  for (const ch of css) {
    if (ch === '{') {
      if (depth === 0) {
        for (const selector of buffer.split(',')) {
          const trimmed = selector.trim();
          if (!trimmed || trimmed.startsWith('@')) continue;
          if (!trimmed.startsWith(scope)) {
            console.error(`  ✗ ${id.name}/theme.css : « ${trimmed} » sort de ${scope}`);
            bad++;
          }
        }
      }
      buffer = '';
      depth++;
    } else if (ch === '}') {
      depth = Math.max(0, depth - 1);
      buffer = '';
    } else if (depth === 0) {
      buffer += ch;
    }
  }
}

if (bad > 0) {
  console.error(`\n  ${bad} sélecteur(s) hors de leur jeu. Un thème ne repeint que son propre tapis.\n`);
  process.exit(1);
}
