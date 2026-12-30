// ── Mesurer, plutôt que regarder ─────────────────────────────────────────────
// boardcheck dit qu'une mise en page tient ; il ne dit pas de combien. Quand un
// badge se pose sur une carte, la question n'est pas « est-ce moche » mais
// « combien fait ce badge, exactement, et où commence-t-il ».
//
// Ce script ouvre une partie et vide les rectangles réels : le tapis, les
// badges, les pastilles, les bulles, les cartes. C'est ce qui a montré que
// `--avatar-size: 9vmin` se mesure sur la FENÊTRE et pas sur le tapis, et que la
// géométrie du poker se trompait donc de vingt pixels sur chaque badge.
//
//     GAME=poker SEATS=6 node scripts/rects.mjs

import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME_PATH
  ?? '/root/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const BASE  = process.env.BASE ?? 'http://localhost:5176';
const GAME  = process.env.GAME ?? 'poker';
const SEATS = process.env.SEATS ? Number(process.env.SEATS) : null;

const VIEWPORTS = [
  { width: 1440, height: 900, mobile: false },
  { width: 390,  height: 844, mobile: true  },
];

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

for (const vp of VIEWPORTS) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('.identity-name input').fill('Sonde');
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: /^créer un salon$/i }).click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /^créer( le salon)?$/i }).last().click();
  await page.waitForSelector('.room');

  if (GAME !== 'belote') {
    await page.locator(`[data-game="${GAME}"]`).click();
    await page.waitForTimeout(500);
  }
  if (SEATS) {
    const choice = page.locator(
      `fieldset:has(legend:text-is("Nombre de joueurs")) .choice:text-is("${SEATS}")`,
    );
    if (await choice.count()) { await choice.first().click(); await page.waitForTimeout(400); }
  }
  for (let i = 0; i < 8; i++) {
    const bots = page.locator('.picker button:has-text("🤖")');
    if (await bots.count() === 0) break;
    await bots.first().click();
    await page.waitForTimeout(180);
  }
  await page.getByRole('button', { name: /lancer la partie/i }).click();
  await page.waitForSelector(`.game-${GAME} .felt`);
  await page.waitForTimeout(2500);

  const info = await page.evaluate(() => {
    const r = (n) => {
      const b = n.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const seat = document.querySelector('.ts');
    return {
      felt:   r(document.querySelector('.felt')),
      avatar: seat ? getComputedStyle(seat).getPropertyValue('--avatar-size').trim() : '—',
      seats:  [...document.querySelectorAll('.ts')].map((n) => ({ qui: n.innerText.split('\n')[0], ...r(n) })),
      tags:   [...document.querySelectorAll('.seat-tag')].map((n) => ({ t: n.innerText, ...r(n) })),
      bulles: [...document.querySelectorAll('.ts-bubble')].map((n) => ({ t: n.innerText, ...r(n) })),
      cartes: [...document.querySelectorAll('.pc')].map(r),
      jetons: [...document.querySelectorAll('.pk-pile')].map((n) => ({ t: n.innerText, ...r(n) })),
      pot:    document.querySelector('.pot') ? r(document.querySelector('.pot')) : null,
    };
  });

  console.log(`\n═══ ${GAME} · ${vp.width}×${vp.height}${SEATS ? ` · ${SEATS} joueurs` : ''} ═══`);
  console.log('tapis      ', JSON.stringify(info.felt), '· --avatar-size', info.avatar);
  console.log('badges     ', JSON.stringify(info.seats));
  console.log('pastilles  ', JSON.stringify(info.tags));
  console.log('bulles     ', JSON.stringify(info.bulles));
  console.log('cartes     ', JSON.stringify(info.cartes));
  console.log('jetons     ', JSON.stringify(info.jetons));
  console.log('pot        ', JSON.stringify(info.pot));

  await context.close();
}

await browser.close();
