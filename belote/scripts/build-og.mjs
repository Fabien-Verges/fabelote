// ── Les images d'aperçu, une par jeu ─────────────────────────────────────────
// Ce qu'une messagerie affiche à côté du titre quand on partage un lien
// d'invitation. Huit images fixes — sept jeux plus la page d'accueil — dessinées
// ici en HTML puis photographiées, parce qu'un aperçu ne se calcule pas à la
// demande : le robot de WhatsApp veut un JPEG à une URL, tout de suite.
//
//     node scripts/build-og.mjs        → belote/public/og/*.jpg
//
// Les images sont VERSIONNÉES, contrairement à deck.svg : l'image du serveur
// n'embarque pas de Chromium, donc elles ne peuvent pas être régénérées au
// build. À relancer à la main quand le jeu de couleurs ou les libellés bougent.
//
// Elles ne portent PAS le nom du site : il se règle au démarrage, elles non. Il
// est dans le titre de l'aperçu, juste à côté.
//
// Pas d'emoji dans le dessin : le Chromium sans interface graphique n'a pas de
// police qui les rende, et un 🃏 y sort en carré. Les pièces sont donc dessinées
// avec ce que toute police a — les quatre couleurs de cartes — et du texte.

import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const CHROME = process.env.CHROME_PATH
  ?? '/root/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const OUT = new URL('../public/og/', import.meta.url).pathname;

/** Ce que chaque image raconte. Les phrases sont celles du catalogue serveur. */
const CARDS = {
  belote:    { titre: 'Belote',    ligne: 'À quatre, en deux équipes',      pips: ['♠', '♥'], accent: '#d4af37' },
  coinche:   { titre: 'Coinche',   ligne: 'La belote qui s’annonce',        pips: ['♣', '♦'], accent: '#e0b64a' },
  tarot:     { titre: 'Tarot',     ligne: 'Le preneur contre les autres',   pips: ['♠', '♛'], accent: '#c9a227' },
  poker:     { titre: 'Poker',     ligne: 'Texas hold’em, dernier debout',  pips: ['♠', '♦'], accent: '#cf9f3c' },
  blackjack: { titre: 'Blackjack', ligne: 'Tous contre le croupier',        pips: ['♠', '♥'], accent: '#dcb25a' },
  president: { titre: 'Président', ligne: 'Se défausser le premier',        pips: ['♥', '♣'], accent: '#dcae3e' },
  tamalou:   { titre: 'Tamalou',   ligne: 'Le plus petit total gagne',      pips: ['♦', '♠'], accent: '#d6a93a' },
  default:   { titre: 'À table !', ligne: 'Sept jeux de cartes, à plusieurs', pips: ['♠', '♥'], accent: '#d4af37' },
};

/** Le tapis, deux cartes posées dessus, et le nom du jeu. */
function page({ titre, ligne, pips, accent }, estAccueil) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    width: 1200px; height: 630px; overflow: hidden;
    font-family: Georgia, 'Times New Roman', serif;
    color: #f2ede2;
    background:
      radial-gradient(ellipse at 28% 22%, rgba(212,175,55,.16) 0%, rgba(212,175,55,0) 58%),
      radial-gradient(ellipse at 78% 82%, rgba(110,231,168,.10) 0%, rgba(110,231,168,0) 55%),
      radial-gradient(ellipse at 50% 24%, #1a6b4f 0%, #0f4a37 46%, #0a3427 100%);
    position: relative;
  }
  /* La trame du feutre, la même qu'au tapis : deux hachures croisées. */
  .weave {
    position: absolute; inset: 0; opacity: .5;
    background-image:
      repeating-linear-gradient(45deg,  rgba(255,255,255,.035) 0 2px, transparent 2px 5px),
      repeating-linear-gradient(-45deg, rgba(0,0,0,.05) 0 2px, transparent 2px 5px);
  }
  .frame { position: absolute; inset: 26px; border: 2px solid rgba(212,175,55,.30); border-radius: 22px; }
  .wrap { position: relative; height: 100%; display: flex; align-items: center; padding: 0 88px; gap: 56px; }
  .texte { flex: 1; min-width: 0; }
  h1 {
    font-size: ${estAccueil ? 128 : 116}px; line-height: .96; font-weight: 700;
    color: ${accent}; letter-spacing: -.015em;
    text-shadow: 0 5px 26px rgba(0,0,0,.42);
  }
  .ligne {
    margin-top: 26px; font-size: 38px; line-height: 1.3; white-space: nowrap;
    color: rgba(242,237,226,.90); font-family: system-ui, sans-serif; font-weight: 300;
  }
  /* Deux cartes posées de biais, l'une derrière l'autre. */
  .cartes { position: relative; width: 340px; height: 470px; flex: none; }
  .carte {
    position: absolute; top: 50%; left: 50%;
    width: 244px; height: 350px; margin: -175px 0 0 -122px;
    background: linear-gradient(160deg, #fbf8f0 0%, #ece5d6 100%);
    border-radius: 20px;
    box-shadow: 0 26px 54px rgba(0,0,0,.46), inset 0 0 0 2px rgba(0,0,0,.07);
    display: grid; place-items: center;
    /* Un glyphe de 170 px dépasse de sa boîte selon la police qui le rend : la
       carte le recadre plutôt que de le laisser flotter sur le tapis. */
    overflow: hidden;
  }
  .carte.dessous { transform: rotate(-13deg) translate(-52px, 16px); }
  .carte.dessus  { transform: rotate(9deg) translate(46px, -10px); }
  .pip { font-size: 170px; line-height: 1; }
  .rouge { color: #a8202f; }
  .noir  { color: #17202a; }
  .coin {
    position: absolute; top: 16px; left: 20px;
    font-size: 40px; line-height: 1; font-weight: 700;
  }
  </style></head><body>
    <div class="weave"></div><div class="frame"></div>
    <div class="wrap">
      <div class="texte">
        <h1>${titre}</h1>
        <p class="ligne">${ligne}</p>
      </div>
      <div class="cartes">
        ${pips.map((pip, i) => {
          const rouge = ['♥', '♦', '♛'].includes(pip);
          const classe = i === 0 ? 'dessous' : 'dessus';
          const couleur = rouge ? 'rouge' : 'noir';
          return `<div class="carte ${classe}">
            <span class="coin ${couleur}">${pip}</span>
            <span class="pip ${couleur}">${pip}</span>
          </div>`;
        }).join('')}
      </div>
    </div>
  </body></html>`;
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
const page_ = await ctx.newPage();

for (const [id, carte] of Object.entries(CARDS)) {
  await page_.setContent(page(carte, id === 'default'), { waitUntil: 'load' });
  await page_.waitForTimeout(120);
  // JPEG plutôt que PNG : un dégradé plein écran pèse dix fois moins, et une
  // messagerie recompresse de toute façon ce qu'on lui donne.
  await page_.screenshot({ path: join(OUT, `${id}.jpg`), type: 'jpeg', quality: 90 });
  console.log(`  ${id}.jpg`);
}

await browser.close();
console.log(`\nimages d'aperçu écrites dans public/og/\n`);
