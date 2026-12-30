# belote

Frontend du jeu de belote. React 18 + Vite 5 + TypeScript,
servi par nginx qui proxifie `/api` et `/socket.io` vers `belote-api`.

```bash
npm install
npm run dev      # http://localhost:5176
npm run build    # lance prebuild (deck) puis vite build
```

## Assets tiers

Deux jeux d'assets vectoriels, tous deux traités hors ligne pour que
l'application ne dépende d'aucun hôte tiers à l'exécution.

### Cartes — `svg-cards` (LGPL-2.1)

Portrait officiel français de David Bellot, via le paquet npm
[`svg-cards`](https://github.com/htdebeer/SVG-cards). `npm run prebuild` exécute
`scripts/build-decks.mjs`, qui sous-ensemble les 32 cartes de belote plus le dos,
passe SVGO et écrit `public/deck.svg` (gitignoré, régénéré à chaque build).
`LICENSE` et `AUTHORS` sont copiés à côté.

Le sprite est **injecté dans le DOM** au boot : `<use href="fichier.svg#id">`
cross-document n'est supporté que par Firefox.

### Réactions — Noto Animated Emoji (CC BY 4.0)

Quatre animations dans `public/emoji/*.json` (rire `1f602`, pleurs `1f62d`,
colère `1f621`, tada `1f389`), récupérées depuis
`fonts.gstatic.com/s/e/notoemoji/latest/<codepoint>/lottie.json` et **commitées**,
pour la même raison que les avatars.

Format Lottie et non WebP : le WebP animé de Google n'existe qu'en 512 px et pèse
~600 Ko par face, contre **41 Ko gzip pour les quatre** en Lottie — et un vecteur
se joue une fois puis s'arrête, ce qu'une image animée ne sait pas faire. Le
lecteur (`lottie-web`, build *light*) est chargé par import dynamique : une table
où personne ne réagit ne le télécharge jamais.

Licence **CC BY 4.0** : redistribution autorisée moyennant attribution. Voir
`public/emoji-LICENSE.txt` ; le crédit est également affiché au pied du sélecteur
de réactions dans le jeu.

### Avatars — DiceBear « critters » (CC0 1.0)

36 avatars **animés** dans `public/avatars/av-NN.svg`, récupérés une fois par
`node scripts/fetch-avatars.mjs` depuis `api.dicebear.com/10.x`. Contrairement au
deck, ces fichiers sont **commités** : critters n'est publié dans aucun paquet
npm, et on ne veut pas qu'un `docker build` dépende de la disponibilité d'un
service tiers. CC0 l'autorise explicitement.

Trois précisions qui expliquent le code :

- L'animation vient du paramètre **`animationVariant`** (`none` par défaut, d'où
  des avatars statiques si on l'oublie). On utilise `medium`. Les keyframes
  vivent dans le SVG, déjà encapsulées dans `prefers-reduced-motion`.
- **Un fichier par avatar, rendu en `<img>`** — surtout pas un sprite `<use>`.
  L'animation repose sur le sélecteur `svg:has(.dbcr-medium)` et sur les classes
  `.dbcr-c` / `.dbcr-eb` / `.dbcr-t` ; or `<use>` clone le symbole dans un shadow
  tree où les feuilles de style du document ne pénètrent pas. Le sprite
  afficherait les critters parfaitement — et parfaitement figés.
- **Aucun passage SVGO** sur ces fichiers : le plugin `inlineStyles` du
  preset par défaut replie le bloc `<style>` dans des attributs `style` et
  détruirait les keyframes. Ils font 3 Ko et nginx les gzippe à ~1 Ko.

**Chaque avatar a son propre tempo et sa propre phase.** DiceBear livre des
durées identiques dans tous les fichiers, si bien qu'une rangée de critters
respire et cligne des yeux au même instant — ce qui fait mécanique plutôt que
vivant. `desynchronise()` surcharge donc le multiplicateur `--dbcr-t` (0,82 à
1,24 selon l'avatar) et injecte un `animation-delay` négatif par animation, qui
démarre la boucle en cours de route. Sans ce décalage, 36 critters cligneraient
encore sur la même image, seulement à des vitesses différentes. La répartition
est déterministe (incréments en nombre d'or, pas d'aléatoire) pour que le
catalogue reste identique d'une régénération à l'autre.

Le fond ardoise opaque que DiceBear cuit dans chaque avatar est retiré au
téléchargement : la pastille derrière le critter est la nôtre, pour qu'elle suive
la palette vert-et-or plutôt que de la contrarier.

Les ids d'avatar sont validés **côté serveur** (`sanitizeAvatar`) : un id est
réémis vers les autres joueurs, une chaîne libre serait une injection.
