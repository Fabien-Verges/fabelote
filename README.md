# Fabelote

**Votre propre site de jeux de cartes, à jouer entre amis dans le navigateur.**
Sans compte à créer, sur ordinateur comme sur téléphone.

![Une belote sur ordinateur, un blackjack sur téléphone](docs/apercu.jpg)

- **Sept jeux** : belote, coinche, tarot, poker, blackjack, président, tamalou.
- **Un lien suffit** : on ouvre un salon, on l'envoie, chacun s'assoit.
- **Il manque du monde ?** L'ordinateur prend les chaises vides.
- **Un salon vocal** pour se parler en jouant.
- **À votre nom** : le titre du site et le dos des cartes se règlent.

**Sommaire** · [Essayer](#essayer-en-cinq-minutes) · [Personnaliser](#personnaliser) ·
[Mettre en ligne](#mettre-en-ligne) · [Salon vocal](#le-salon-vocal) ·
[Au quotidien](#au-quotidien) · [Ça ne marche pas](#ça-ne-marche-pas) ·
[Développer](#développer) · [Licence](#licence)

## Essayer en cinq minutes

Il vous faut [Docker](https://docs.docker.com/get-started/get-docker/) et
[Git](https://git-scm.com/downloads). Puis, dans un terminal :

```bash
git clone https://github.com/Fabien-Verges/fabelote.git cartes
cd cartes
cp .env.example .env
docker compose up -d
```

Le premier lancement prend quelques minutes. Ouvrez ensuite
**<http://localhost:8080>** : c'est prêt.

Pour jouer avec quelqu'un sur le même wifi, donnez-lui l'adresse de votre machine,
par exemple `http://192.168.1.50:8080`.

## Personnaliser

Tous les réglages sont dans le fichier **`.env`**. Modifiez-le, puis relancez :

```bash
docker compose up -d
```

| Réglage | À quoi il sert | Exemple |
|---|---|---|
| `APP_NAME` | le nom du site | `"Chez Zoé"` |
| `APP_TAGLINE` | la phrase sous le nom | `"On coupe et on discute."` |
| `CARD_BACK` | l'image au dos des cartes | `mon-dos.png` |
| `HTTP_PORT` | le port du site sur votre machine | `8080` |
| `PUBLIC_URL` | l'adresse du site sur Internet | `https://cartes.exemple.fr` |
| `VOICE_ENABLED` | proposer ou non le salon vocal | `true` ou `false` |

Les autres concernent la mise en ligne et le vocal, expliqués plus bas.

### Le dos des cartes

1. Déposez votre image dans le dossier `custom/`. En png, jpg, webp ou svg, en
   hauteur, idéalement 700 × 1010 pixels.
2. Écrivez son nom dans le `.env` : `CARD_BACK=mon-dos.png`
3. Relancez : `docker compose up -d`

L'image est recadrée toute seule. Si vous la remplacez plus tard par une autre du
même nom : `docker compose restart belote`.

### Les images des liens partagés

<details>
<summary>Remplacer les images affichées par WhatsApp, Discord, Signal…</summary>

Copiez le dossier `belote/public/og` sous le nom `mes-images`, et remplacez les
images en gardant leurs noms (JPEG, 1200 × 630). Créez ensuite un fichier
`docker-compose.override.yml` :

```yaml
services:
  belote:
    volumes:
      - ./mes-images:/usr/share/nginx/html/og:ro
```

Et relancez : `docker compose up -d`.

</details>

## Mettre en ligne

Pour jouer depuis n'importe où, il faut un **nom de domaine** qui pointe vers
votre adresse publique. Ensuite, deux cas.

### Vous partez de zéro

1. Sur votre box, redirigez les ports **80** et **443** (TCP) vers votre machine.
2. Dans le `.env` :

   ```ini
   PUBLIC_URL=https://cartes.exemple.fr
   COMPOSE_PROFILES=https
   ```
3. `docker compose up -d`

Le certificat HTTPS est obtenu et renouvelé automatiquement.

### Vous avez déjà un proxy (Traefik, nginx…)

Dirigez-le vers le port `HTTP_PORT` et remplissez `PUBLIC_URL`. Il doit laisser
passer les **WebSockets** et transmettre l'en-tête `X-Forwarded-Proto`.

## Le salon vocal

Il fonctionne sans rien régler, à une condition : le site doit être en
**HTTPS**, sinon les navigateurs bloquent le micro.

Les voix vont directement d'un joueur à l'autre. Certaines box et la plupart des
réseaux mobiles l'empêchent : deux joueurs ne s'entendent alors pas. **Le relais**
règle ce problème. Il est fourni, mais facultatif, et ne marche que sous Linux.

<details>
<summary>Activer le relais</summary>

1. Sur votre box, redirigez vers votre machine :
   - le port **3478**, en TCP et en UDP ;
   - les ports **49160 à 49200**, en UDP.
2. Fabriquez une clé secrète :

   ```bash
   openssl rand -hex 32
   ```
3. Dans le `.env` :

   ```ini
   # « turn » seul si vous avez déjà un proxy
   COMPOSE_PROFILES=https,turn

   # Le domaine de votre site convient, sauf s'il passe par Cloudflare
   TURN_HOST=cartes.exemple.fr
   TURN_SECRET=collez-la-clé-ici

   # L'adresse de votre machine chez vous ; vide sur un serveur loué
   TURN_LOCAL_IP=192.168.1.50
   ```
4. `docker compose up -d`

</details>

## Au quotidien

| Pour… | Commande |
|---|---|
| mettre à jour | `git pull` puis `docker compose up -d --build` |
| voir ce qui se passe | `docker compose logs -f` |
| arrêter | `docker compose down` |
| redémarrer | `docker compose up -d` |

Une mise à jour interrompt les parties en cours ; celles mises **en pause** sont
conservées. Attention : `docker compose down -v` efface tout, y compris ces
parties.

## Ça ne marche pas

| Ce que vous voyez | Ce qu'il faut regarder |
|---|---|
| `port is already allocated` au lancement | Le port est déjà pris : changez `HTTP_PORT` dans le `.env`. |
| « Hors ligne » sur la page d'accueil | Le site ne joint pas le serveur de jeu. Regardez `docker compose logs belote-api`. Derrière un proxy, vérifiez les WebSockets. Un pare-feu réglé à la main peut aussi bloquer les échanges entre conteneurs. |
| Mes réglages ne changent rien | Le fichier doit s'appeler `.env`, à la racine du projet. Relancez `docker compose up -d`, puis rechargez la page. |
| « Le micro n'est pas disponible » | Le site n'est pas en HTTPS. |
| Deux joueurs ne s'entendent pas | Il leur faut [le relais](#le-salon-vocal). |
| Le dos des cartes n'a pas changé | `docker compose logs belote` dit pourquoi, le plus souvent un nom mal écrit. |
| L'ancien nom reste sur mon téléphone | Désinstallez l'application puis réinstallez-la. |

Autre chose ? [Ouvrez un ticket](https://github.com/Fabien-Verges/fabelote/issues).

## Développer

Avec Node 20, dans deux terminaux :

```bash
# le serveur de jeu
cd belote-api
npm install
DATA_PATH=./data npm run dev
```

```bash
# l'interface, sur http://localhost:5176
cd belote
npm install
npm run prebuild
npm run dev
```

`npm run checkall`, dans `belote-api`, vérifie les règles de tous les jeux. Pour
comprendre le code : [`belote-api/README.md`](belote-api/README.md) pour le
serveur, [`belote/README.md`](belote/README.md) pour l'interface.

## Licence

Le code est sous licence [MIT](LICENSE). Ce qui vient d'autres projets garde la
sienne, qui s'applique aussi à vous si vous le redistribuez :

| | auteur | licence |
|---|---|---|
| cartes à jouer | David Bellot et les [contributeurs](belote/public/deck-AUTHORS.txt) de [svg-cards](https://github.com/htdebeer/SVG-cards) | [LGPL 2.1](belote/public/deck-LICENSE.txt), [modifiées](belote/public/deck-NOTICE.txt) |
| cartes de tarot | [« Deck of french tarot playing cards »](https://freesvg.org/deck-of-french-tarot-playing-cards), freesvg.org | [domaine public](belote/public/tarot-LICENSE.txt) |
| émojis animés | Google, [Noto Animated Emoji](https://googlefonts.github.io/noto-emoji-animation/) | [CC BY 4.0](belote/public/emoji-LICENSE.txt) |
| avatars | [DiceBear](https://www.dicebear.com/), « Critters » | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| bibliothèques | React, Motion, socket.io, lottie-web, Express, better-sqlite3… | MIT et assimilées ; textes rassemblés dans `/licences.txt` à la construction |

Sur le site, ces crédits sont dans la page « À propos & crédits ». Gardez-la si
vous modifiez l'application : la CC BY et la LGPL demandent que les auteurs
restent cités.
