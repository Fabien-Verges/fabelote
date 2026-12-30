// ── Jouer une partie, et la regarder ─────────────────────────────────────────
// tsc et le build ne voient pas la mise en page. Le premier tapis de coinche
// livré avait ses quatre avatars empilés dans le coin : la boîte mesurait 0 × 0
// et rien dans la chaîne de vérification ne pouvait le dire.
//
// Ce script ouvre un vrai Chromium et JOUE — il clique les boutons et les
// cartes comme un joueur, il n'émet pas d'événements socket. C'est la
// différence qui compte : un bouton hors de l'écran, sous un autre élément ou
// trop petit pour le pouce fait échouer un clic, jamais un émetteur.
//
// À chaque changement de phase il capture l'écran et vérifie ce qu'une capture
// montrerait : les sièges répartis, des cartes posées, rien qui déborde.
//
//     npm run boardcheck                           tous les jeux, deux tailles
//     GAMES=coinche VIEWS=phone npm run boardcheck  un seul cas
//     BASE=https://cartes.exemple.fr npm run boardcheck
//
// Les captures sont écrites pour être regardées, une par phase traversée.

import { chromium } from 'playwright-core';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const CHROME = process.env.CHROME_PATH
  ?? '/root/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome';
const BASE  = process.env.BASE ?? 'http://localhost:5176';
const OUT   = process.env.OUT ?? '/tmp/boardcheck';
const GAMES = (process.env.GAMES ?? 'belote,coinche').split(',').filter(Boolean);
const VIEWS = (process.env.VIEWS ?? 'desktop,phone').split(',').filter(Boolean);
/** Un nombre de joueurs à forcer, quand le jeu en accepte plusieurs. */
const SEATS = process.env.SEATS ? Number(process.env.SEATS) : null;
/** Garde-fou, en actions. On s'arrête AVANT, dès que tout a été vu. */
const STEPS = Number(process.env.STEPS ?? 900);
/** Rythme de la boucle. Assez lent pour laisser les animations poser. */
const POLL  = Number(process.env.POLL ?? 60);
/** Combien de parties mener de front. Une par cœur, sans dépasser le nombre. */
const LANES = Number(process.env.LANES ?? 6);

/**
 * CE QU'IL FAUT AVOIR VU, par jeu. La partie s'arrête là.
 *
 * Ce script vérifie une MISE EN PAGE, pas une règle : une fois chaque écran
 * traversé et mesuré, jouer la suite ne mesure rien de neuf. Il jouait jusqu'au
 * bout — dix donnes de coinche, un tournoi de poker — et une passe complète
 * prenait une heure. Les règles, elles, sont vérifiées côté serveur, où deux
 * cents parties tiennent en trente-huit secondes.
 *
 * `fin` n'y est pas : la fin de partie est la même feuille que le récap, et
 * l'atteindre coûte toute la partie.
 */
const NEEDED = {
  belote:    ['jeu', 'recap'],
  coinche:   ['annonces', 'jeu', 'recap'],
  president: ['jeu', 'recap'],
  tamalou:   ['jeu', 'recap'],
  poker:     ['jeu', 'relance', 'recap'],
  blackjack: ['mise', 'jeu', 'recap'],
  tarot:     ['annonces', 'chien', 'ecart', 'jeu', 'pli', 'recap'],
};

const VIEWPORTS = {
  desktop: { width: 1440, height: 900, mobile: false },
  /* Une tablette couchée : la largeur exacte où le salon passe à deux colonnes,
     et le seul appareil où le doigt et la place cohabitent. */
  tablet:  { width: 1024, height: 768, mobile: true  },
  phone:   { width: 390,  height: 844, mobile: true  },
  /* Le même, tel que le navigateur le laisse une fois ses barres posées. */
  squat:   { width: 375,  height: 660, mobile: true  },
  /* Et couché. */
  land:    { width: 844,  height: 390, mobile: true  },
};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
/**
 * Les parties tournent de front : chacune écrit dans son propre carnet, et l'on
 * imprime à la fin. Mêlées, les lignes de six parties ne se lisent plus.
 */
const okInto = (log) => (cond, label) => {
  if (cond) pass++; else { fail++; log.push(`  ✗ ${label}`); }
};

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

console.log('\n── Le tapis, joué et regardé ───────────────────────────────────\n');

const started = Date.now();
const jobs = VIEWS.flatMap((view) => GAMES.map((gameId) => ({ gameId, view })));

// Une file, `LANES` ouvriers. Chaque partie a son onglet ; elles ne se voient
// pas les unes les autres, et le serveur de dev tient largement six tables.
let next = 0;
await Promise.all(Array.from({ length: Math.min(LANES, jobs.length) }, async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    const lines = await run(job.gameId, job.view);
    for (const line of lines) console.log(line);
  }
}));

await browser.close();
console.log(`\n${pass + fail} vérifications · ${fail} échec(s) · ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(`captures dans ${OUT}\n`);
process.exit(fail === 0 ? 0 : 1);

// ─────────────────────────────────────────────────────────────────────────────

async function run(gameId, viewName) {
  const vp = VIEWPORTS[viewName];
  const label = `${gameId}/${viewName}`;
  const log = [];
  const ok = okInto(log);
  const t0 = Date.now();
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: vp.mobile,
    hasTouch: vp.mobile,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

  const seen = new Set();
  let shots = 0;

  /** Capture, mais une seule fois par phase : on veut un album, pas un film. */
  const capture = async (phase) => {
    if (seen.has(phase)) return;
    seen.add(phase);
    shots++;
    const tag = SEATS ? `${gameId}${SEATS}` : gameId;
    await page.screenshot({ path: join(OUT, `${tag}-${viewName}-${shots}-${phase}.png`) });
  };

  try {
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 30000 });

    // ── L'accueil ─────────────────────────────────────────────────────────
    await page.locator('.identity-name input').fill('Vérif');
    await page.waitForTimeout(900);
    await capture('accueil');

    await page.getByRole('button', { name: /^créer un salon$/i }).click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: /^créer( le salon)?$/i }).last().click();
    await page.waitForSelector('.room', { timeout: 15000 });

    // ── Le salon ──────────────────────────────────────────────────────────
    if (gameId !== 'belote') {
      // Les six jeux sont posés à plat : un clic, plus une feuille à ouvrir.
      await page.locator(`[data-game="${gameId}"]`).click();
      await page.waitForTimeout(700);
    }
    // Un tapis de huit se replie autrement qu'un tapis de quatre, et c'est
    // exactement là que les badges se marchent dessus.
    if (SEATS) {
      const seatChoice = page.locator(
        `fieldset:has(legend:text-is("Nombre de joueurs")) .choice:text-is("${SEATS}")`,
      );
      if (await seatChoice.count()) {
        await seatChoice.first().click();
        await page.waitForTimeout(500);
      }
    }
    // Le score cible le plus bas : on vérifie une mise en page, pas une soirée.
    // Une partie de coinche à 2000 points, c'est vingt donnes et cinq minutes.
    const targets = page.locator('fieldset:has(legend:text-is("Score cible")) .choice');
    if (await targets.count()) {
      await targets.first().click();
      await page.waitForTimeout(400);
    }
    await capture('salon');

    // Les règles doivent s'ouvrir et dire quelque chose. Elles s'ouvrent depuis
    // la tuile du jeu : `data-rules` porte l'identifiant, pas un libellé accentué.
    await page.locator(`[data-rules="${gameId}"]`).click();
    await page.waitForTimeout(600);
    const rulesText = await page.locator('.rules').innerText().catch(() => '');
    ok(rulesText.length > 400, `${label} : les règles s'ouvrent et sont écrites (${rulesText.length} car.)`);
    await capture('salon-regles');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // ── Remplir la table ──────────────────────────────────────────────────
    const seats = await page.locator('.picker .slot, .picker-col > *').count();
    for (let i = 0; i < 8; i++) {
      const bots = page.locator('.picker button:has-text("🤖")');
      if (await bots.count() === 0) break;
      await bots.first().click();
      await page.waitForTimeout(220);
    }
    await capture('salon-table-pleine');

    // ── Le salon, regardé comme on regarde un tapis ────────────────────────
    // Les assertions de mise en page ne portaient que sur la table de jeu. Or
    // c'est le salon qui a une barre collée en haut, une autre au bas d'un
    // téléphone et deux colonnes au-delà d'une tablette — trois façons de
    // recouvrir le seul bouton pour lequel cet écran existe. Une boîte à
    // l'écran ne prouve rien : c'est ce qui répond SOUS le doigt qui compte.
    const lobby = await page.evaluate(() => {
      const screen = document.querySelector('.screen');
      const start = [...document.querySelectorAll('button')]
        .find((b) => /lancer la partie|reprendre la partie|revanche/i.test(b.textContent ?? ''));
      if (!screen || !start) return { overflow: 0, covered: 'pas de bouton de lancement' };
      const r = start.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        overflow: screen.scrollWidth - screen.clientWidth,
        onScreen: r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0,
        covered: hit && !start.contains(hit) && hit !== start
          ? `${hit.tagName.toLowerCase()}.${(hit.className || '').toString().split(' ')[0]}`
          : null,
      };
    });
    ok(lobby.overflow <= 1, `${label} : le salon ne déborde pas en largeur (${lobby.overflow} px)`);
    ok(lobby.onScreen === true, `${label} : le bouton de lancement est dans l'écran`);
    ok(lobby.covered === null, `${label} : rien ne recouvre le bouton de lancement (${lobby.covered})`);

    const start = page.getByRole('button', { name: /lancer la partie/i });
    ok(await start.isEnabled(), `${label} : le bouton de lancement s'active table pleine`);
    await start.click();
    await page.waitForSelector(`.game-${gameId} .felt`, { timeout: 20000 });

    // ── La partie ─────────────────────────────────────────────────────────
    const needed = NEEDED[gameId] ?? ['jeu'];
    let acted = 0;
    let lastPhase = '';
    /** Le tarot ne se voit qu'en prenant : sinon on ne verra jamais l'écart. */
    let tookOnce = false;
    let blockedFor = 0;
    for (let step = 0; step < STEPS; step++) {
      // UN SEUL aller-retour par coup.
      //
      // La boucle interrogeait le navigateur une vingtaine de fois par tour —
      // un `getByRole` par intitulé de bouton, chacun parcourant un DOM qui
      // porte le sprite de cartes entier. Chaque coup coûtait près de quatre
      // secondes, et une passe sur les six jeux, une heure. Toute la décision
      // se prend donc DANS la page, et Playwright ne fait plus que cliquer ce
      // qu'elle a marqué.
      const plan = await page.evaluate(([game, tookOnce, sawRaise]) => {
        const seen = (el) => {
          const r = el.getBoundingClientRect();
          return r.width > 1 && r.height > 1;
        };
        const buttons = [...document.querySelectorAll('button:not([disabled])')].filter(seen);
        const named = (re) => buttons.find((b) => re.test((b.innerText || '').trim()));
        const first = (sel) => [...document.querySelectorAll(sel)].find(seen) ?? null;

        // ── Où en est la partie ────────────────────────────────────────────
        let phase;
        if (!document.querySelector('.felt')) phase = 'parti';
        // Le blackjack n'ouvre pas de feuille entre deux mains : le résultat est
        // dans le panneau, et miser est un écran à part entière.
        else if (document.querySelector('.bj-result')) phase = 'recap';
        else if (document.querySelector('.bj-pick')) phase = 'mise';
        else if (game === 'blackjack' && named(/^rester$/i)) phase = 'jeu';
        else if (document.querySelector('.sheet.recap h2')) {
          phase = document.querySelector('.pc') ? 'recap' : 'fin';
        } else if (document.querySelector('.game-tarot .chien-label')) phase = 'chien';
        else if (document.querySelectorAll('.pc.trick').length > 1) phase = 'pli';
        else if (document.querySelector('.king-row')) phase = 'appel';
        else if (document.querySelector('.game-tarot .pc.picked')
                 || named(/^écarter$/i)) phase = 'ecart';
        else if (document.querySelector('.bid-bar, .decide')
                 || document.querySelector('.game-tarot .turn-sheet .choice')) phase = 'annonces';
        else if (document.querySelector('.pc.playable')) phase = 'jeu';
        // Au poker on ne joue pas de carte : parler EST le coup joué.
        else if (document.querySelector('.act-row button:not([disabled])')) phase = 'jeu';
        else phase = 'attente';

        // ── Que faire ──────────────────────────────────────────────────────
        let target = null;
        let note = null;

        const raise = named(/^relancer$/i);
        const wantRaise = game === 'poker' && !sawRaise && raise;

        // Le tarot ne se voit qu'en prenant : sinon on ne verra ni le chien, ni
        // l'écart, ni l'appel au roi — trois écrans sur six.
        if (game === 'tarot' && !tookOnce && named(/^petite/i)) {
          target = named(/^petite/i);
          note = 'prise';
        } else if (first('.king-row button:not([disabled])')) {
          target = first('.king-row button:not([disabled])');
          note = 'appel';
        } else if (named(/^écarter$/i)) {
          target = named(/^écarter$/i);
          note = 'ecart-pret';
        } else if (document.querySelector('.game-tarot .pc.playable')
                   && first('.pc.playable:not(.picked)')
                   && document.querySelector('.game-tarot .turn-sheet .btn.primary')) {
          // Écart en cours mais pas encore complet : on choisit une carte de
          // plus. La première jouable en boucle ne marcherait pas — elle se
          // décocherait aussitôt recochée.
          target = first('.pc.playable:not(.picked)');
        } else if (game === 'poker') {
          // Un pilote qui suit tout finit le tournoi en deux mains, et l'on ne
          // voit ni flop, ni turn, ni abattage. Il joue serré : parole si c'est
          // gratuit, sinon il ne suit que ce qui est bon marché.
          const check = named(/^parole$/i);
          const call = named(/^suivre /i);
          const fold = named(/^se coucher$/i);
          const amount = call ? Number((call.innerText.match(/\d+/) ?? [0])[0]) : 0;
          target = check ?? (call && amount <= 60 ? call : fold) ?? null;
        } else if (game === 'blackjack') {
          // Séparer dès que c'est offert : c'est la main la plus large du jeu.
          const points = Number((document.querySelector('.bj-hint strong')?.textContent ?? '')
            .split('/').pop());
          target = named(/^miser /i) ?? named(/^non merci$/i) ?? named(/^séparer$/i)
            ?? (points < 15 ? named(/^carte$/i) : named(/^rester$/i))
            ?? null;
          // Le premier résultat se regarde avant de se fermer : le clic part dans
          // le même souffle que la lecture, et la capture montrerait la main d'après.
          const next = named(/^main suivante/i);
          if (next && window.sawResult) target = next;
          else if (next) window.sawResult = true;
        } else if (named(/^poser/i)) {
          // Le président se joue en deux temps : on choisit des cartes, puis on
          // pose. Sans ce cas, le pilote choisissait, choisissait encore, et
          // finissait par passer — la manche ne se terminait jamais.
          target = named(/^poser/i);
        } else if (first('.pc.playable')) {
          target = first('.pc.playable');
        } else if (first('.pile-hit:not([disabled])')) {
          target = first('.pile-hit:not([disabled])');
        } else {
          // La décision la plus neutre disponible. « Jeter » et « Renoncer »
          // avant « Tamalou » : on veut voir le jeu se dérouler, pas le
          // raccourcir à la première annonce.
          for (const re of [/^je passe$/i, /^passer$/i, /^jeter$/i, /^renoncer$/i,
                            /^donne suivante/i, /^manche suivante/i, /^main suivante/i,
                            /^continuer/i]) {
            const b = named(re);
            if (b) { target = b; break; }
          }
        }

        // ── Cliquer, ici et maintenant ─────────────────────────────────────
        //
        // Playwright refuse de cliquer un élément qui bouge : il attend qu'il se
        // stabilise. Sur ce tapis, les cartes sont des ressorts qui n'arrêtent
        // jamais tout à fait — chaque clic attendait donc quatre secondes pour
        // rien. Le clic part d'ici.
        //
        // Ce qu'on perd à ne plus passer par Playwright, c'est sa vérification
        // qu'un élément est bien celui qu'un doigt atteindrait. On la refait
        // pour les BOUTONS, où elle a un sens : `elementFromPoint` dit qui
        // recevrait vraiment le clic. Pas pour les cartes — un éventail se
        // recouvre exprès, et le centre d'une carte est presque toujours sous
        // sa voisine.
        let blocked = null;
        if (target) {
          if (target.tagName === 'BUTTON') {
            const r = target.getBoundingClientRect();
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (!top || !(target.contains(top) || top.contains(target))) {
              blocked = `${(target.innerText || '?').trim().slice(0, 18)} sous `
                + `${top ? top.tagName.toLowerCase() + '.' + String(top.className).split(' ')[0] : 'rien'}`;
            }
          }
          // Une carte porte son gestionnaire sur `.pc-lift`, pas sur `.pc` :
          // un clic synthétique sur l'enveloppe ne descend pas jusqu'à lui, et
          // la partie n'avançait plus d'un pouce. Playwright ne s'en apercevait
          // pas — il visait un point, donc il touchait l'élément du dessus.
          if (!blocked) (target.querySelector('.pc-lift') ?? target).click();
        }

        return {
          phase, note, blocked,
          act: target !== null && !blocked,
          wantRaise: Boolean(wantRaise),
        };
      }, [gameId, tookOnce, seen.has('relance')]);

      if (plan.phase !== lastPhase) {
        lastPhase = plan.phase;
        // La capture AVANT les mesures : un pli dure une seconde et demie, et
        // mesurer d'abord photographiait le tapis une fois le pli ramassé.
        await capture(plan.phase);
        await checkLayout(page, gameId, label, ok, log);
      }
      if (plan.phase === 'parti') break;

      // Tout a été vu et mesuré : la suite de la partie ne mesure rien de neuf.
      if (needed.every((p) => seen.has(p))) break;

      // Le panneau de relance du poker : une modale de choix comme une autre,
      // et elle doit tenir dans l'écran d'un téléphone. Deux clics, une fois.
      if (plan.wantRaise) {
        await page.getByRole('button', { name: /^relancer$/i }).first().click().catch(() => {});
        await page.waitForTimeout(160);
        await capture('relance');
        await checkLayout(page, gameId, label, ok, log);
        await page.getByRole('button', { name: /^retour$/i }).first().click().catch(() => {});
        acted++;
        continue;
      }

      // Un élément masqué PASSAGÈREMENT n'est pas un défaut : une feuille qui se
      // referme reste une demi-seconde au-dessus de ce qu'elle couvrait. Ce qui
      // est un défaut, c'est qu'elle y reste. On ne le signale donc qu'après
      // s'être obstiné une demi-seconde.
      blockedFor = plan.blocked === null ? 0 : blockedFor + 1;
      ok(blockedFor < 8, `${label} : ce qu'on clique reçoit le clic (${plan.blocked})`);

      if (!plan.act) { await page.waitForTimeout(POLL); continue; }

      if (plan.note === 'prise') tookOnce = true;
      if (plan.note && plan.note !== 'prise') {
        await capture(plan.note);
        await checkLayout(page, gameId, label, ok, log);
      }

      await settle(page);
      // Le temps que le coup fasse l'aller-retour. Sans cette pause, la boucle
      // reclique la même carte avant que la vue ait bougé : neuf cents coups en
      // onze secondes, et pas une donne finie.
      await page.waitForTimeout(POLL);
      acted++;
    }

    // Le vrai contrôle est celui d'en dessous : que TOUS les écrans aient été
    // traversés. Le nombre de coups ne dit rien — le poker atteint le récap en
    // quatre, le président en trente.
    ok(acted > 0, `${label} : la partie a réellement avancé (${acted} actions)`);
    const missed = needed.filter((p) => !seen.has(p));
    ok(missed.length === 0, `${label} : tous les écrans ont été traversés (manque ${missed.join(' ')})`);
    ok(errors.length === 0, `${label} : aucune erreur console (${errors.slice(0, 2).join(' | ')})`);
    log.unshift(`  ${label.padEnd(18)} ${acted} actions · ${shots} captures`
      + ` · ${((Date.now() - t0) / 1000).toFixed(1)} s · ${[...seen].join(' ')}`);
  } catch (e) {
    fail++;
    log.push(`  ✗ ${label} : ${String(e).split('\n')[0]}`);
    await page.screenshot({ path: join(OUT, `${gameId}-${viewName}-ECHEC.png`) }).catch(() => {});
  }

  await context.close();
  return log;
}

/**
 * Remet le tapis à zéro après un clic.
 *
 * `.felt` est en `overflow: hidden` : un doigt ne peut pas le faire défiler,
 * mais `scrollIntoView` — que Playwright déclenche pour amener une carte
 * entièrement dans la vue — le peut. Or les cartes de la main débordent
 * volontairement du bas du tapis, donc chaque clic sur une carte décalait tout
 * le contenu vers le haut et sortait les boutons de l'écran.
 *
 * C'est un artefact du pilote, pas un défaut du jeu. On l'annule, et on vérifie
 * juste après que l'application, elle, laisse bien le tapis à zéro.
 */
async function settle(page) {
  await page.evaluate(() => {
    for (const n of document.querySelectorAll('.felt, .game-screen')) {
      n.scrollTop = 0;
      n.scrollLeft = 0;
    }
  });
}

/**
 * Le coup d'un joueur prudent : parole si elle est offerte, sinon on ne suit que
 * si cela coûte peu, sinon on se couche. Le montant est LU sur le bouton, comme
 * un joueur le lirait.
 */
async function pokerMove(page) {
  const check = page.getByRole('button', { name: /^parole$/i }).first();
  if (await check.count() && await check.isEnabled().catch(() => false)) {
    await check.click({ timeout: 4000 }).catch(() => {});
    return true;
  }
  const call = page.getByRole('button', { name: /^suivre /i }).first();
  if (await call.count() && await call.isEnabled().catch(() => false)) {
    const amount = Number(((await call.innerText()).match(/\d+/) ?? [0])[0]);
    if (amount <= 60) {
      await call.click({ timeout: 4000 }).catch(() => {});
      return true;
    }
  }
  const fold = page.getByRole('button', { name: /^se coucher$/i }).first();
  if (await fold.count() && await fold.isEnabled().catch(() => false)) {
    await fold.click({ timeout: 4000 }).catch(() => {});
    return true;
  }
  return false;
}

/** Le premier bouton actif dont le nom correspond, ou null. */
async function firstEnabled(page, patterns) {
  for (const re of patterns) {
    const b = page.getByRole('button', { name: re }).first();
    if (await b.count() && await b.isEnabled().catch(() => false)) return b;
  }
  return null;
}

/**
 * Ce qu'une capture montrerait, asserté. Rejoué à chaque changement de phase :
 * un tapis correct pendant les annonces peut très bien s'effondrer au moment où
 * le récap s'ouvre.
 */
async function checkLayout(page, gameId, label, ok, log = []) {
  const felt = await page.locator(`.game-${gameId} .felt`)
    .boundingBox({ timeout: 5000 }).catch(() => null);
  // Une mesure qui expire veut dire que l'écran a changé sous nos pieds — un
  // récap qui s'ouvre, une partie qui finit. Ce n'est pas un défaut de mise en
  // page, et le prochain passage mesurera ce qui l'a remplacé.
  if (!felt) return;

  // L'application ne doit jamais laisser le tapis défilé : il est en
  // overflow:hidden, donc un décalage y serait invisible et irrattrapable.
  const scrolled = await page.evaluate(() => {
    const f = document.querySelector('.felt');
    return f ? Math.round(f.scrollTop) : 0;
  });
  ok(scrolled === 0, `${label} : le tapis n'est pas décalé (scrollTop ${scrolled})`);
  ok(felt.width > 200 && felt.height > 200,
    `${label} : le tapis a une taille (${Math.round(felt.width)}×${Math.round(felt.height)})`);

  // LE TAPIS NE RÉTRÉCIT PAS POUR POSER UNE QUESTION.
  //
  // La belote l'a toujours fait : son panneau d'enchère flotte au-dessus du
  // feutre. Les cinq autres avaient une barre sœur du feutre, qui prenait sa
  // hauteur sur lui — un cinquième de la table donné à deux boutons sur un
  // téléphone, et toute la table qui glissait quand la barre changeait de
  // taille. Cette mesure est ce qui empêche la barre de revenir.
  const stolen = await page.evaluate(() => {
    const screen = document.querySelector('.game-screen');
    const felt = document.querySelector('.felt');
    if (!screen || !felt) return 0;
    return Math.round(screen.getBoundingClientRect().bottom - felt.getBoundingClientRect().bottom);
  });
  ok(stolen <= 12, `${label} : rien ne prend sa hauteur au tapis (${stolen}px sous le feutre)`);

  const seats = [];
  for (const seat of await page.locator('.ts').all()) {
    const b = await seat.boundingBox();
    if (b) seats.push({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  }
  if (seats.length > 1) {
    const unique = new Set(seats.map((p) => `${p.x},${p.y}`));
    ok(unique.size === seats.length,
      `${label} : les sièges sont à des endroits distincts (${unique.size}/${seats.length})`);
    const spanX = Math.max(...seats.map((p) => p.x)) - Math.min(...seats.map((p) => p.x));
    const spanY = Math.max(...seats.map((p) => p.y)) - Math.min(...seats.map((p) => p.y));
    // Comparé à la DIAGONALE, et pas axe par axe : un tête-à-tête met ses deux
    // sièges l'un au-dessus de l'autre, ce qui est la bonne mise en page et non
    // un effondrement. Le seuil est lâche exprès — il traque l'empilement dans
    // un coin, pas l'esthétique.
    const spread = Math.hypot(spanX, spanY) / Math.hypot(felt.width, felt.height);
    ok(spread > 0.3,
      `${label} : les sièges occupent le tapis (${Math.round(spanX)}×${Math.round(spanY)}, ${Math.round(spread * 100)} %)`);
    ok(seats.filter((p) => p.x < 80 && p.y < 80).length === 0,
      `${label} : aucun siège empilé dans le coin`);
  }

  // Au tamalou, chacun compte les quatre emplacements de chacun — c'est comme ça
  // qu'on vise un pouvoir. Un badge posé dessus rend le jeu injouable, alors
  // qu'à la belote il recouvre volontairement les dos adverses, qui ne disent
  // rien. D'où une assertion qui ne vaut que pour les jeux à grille.
  if (gameId === 'tamalou' || gameId === 'blackjack') {
    const covered = await page.evaluate(async () => {
      const box = (n) => n.getBoundingClientRect();
      const seats = [...document.querySelectorAll('.ts')].map(box);
      // Une carte en vol passe au-dessus de tout le monde : seules comptent
      // celles qui sont posées.
      const nodes = [...document.querySelectorAll('.pc')];
      const before = nodes.map(box);
      await new Promise((r) => setTimeout(r, 150));
      const cards = nodes.map(box).filter((k, i) => k.width > 0
        && Math.hypot(k.x - before[i].x, k.y - before[i].y) < 1);
      let worst = 0;
      for (const s of seats) for (const k of cards) {
        const w = Math.min(s.right, k.right) - Math.max(s.left, k.left);
        const h = Math.min(s.bottom, k.bottom) - Math.max(s.top, k.top);
        if (w > 0 && h > 0) worst = Math.max(worst, (w * h) / (k.width * k.height));
      }
      return Math.round(worst * 100);
    });
    ok(covered < 12, `${label} : aucun badge ne couvre un emplacement (${covered} %)`);
  }

  // Au blackjack, on décide en regardant ses cartes ET celles du croupier : le
  // panneau ne doit en couvrir aucune, et chaque pastille doit rester lisible.
  if (gameId === 'blackjack') {
    const hidden = await page.evaluate(async () => {
      const box = (n) => n.getBoundingClientRect();
      const share = (a, b) => {
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return w > 0 && h > 0 ? (w * h) / (b.width * b.height) : 0;
      };
      const bar = document.querySelector('.bj-bar');
      const nodes = [...document.querySelectorAll('.pc, .bj-tag')];
      const before = nodes.map(box);
      await new Promise((r) => setTimeout(r, 150));
      const still = nodes.filter((n, i) => {
        const b = box(n);
        return b.width > 0 && Math.hypot(b.x - before[i].x, b.y - before[i].y) < 1;
      });
      const cards = still.filter((n) => n.classList.contains('pc')).map(box);
      const tags = still.filter((n) => n.classList.contains('bj-tag')).map(box);
      const pct = (list) => Math.round(Math.max(0, ...list) * 100);
      return {
        cards: bar ? pct(cards.map((c) => share(box(bar), c))) : 0,
        tags: pct(tags.flatMap((a, i) => tags.flatMap((b, j) => (i === j ? [] : [share(a, b)])))),
      };
    });
    ok(hidden.cards < 10, `${label} : le panneau ne couvre aucune carte (${hidden.cards} %)`);
    ok(hidden.tags < 10, `${label} : aucune pastille n'en couvre une autre (${hidden.tags} %)`);
  }

  // Au poker, l'argent est dessiné. Deux façons de se tromper, qu'aucune des
  // mesures ci-dessus n'attrape.
  if (gameId === 'poker') {
    const chips = await page.evaluate(() => {
      const box = (n) => n.getBoundingClientRect();
      const piles = [...document.querySelectorAll('.pk-pile:not(.pk-flying)')].map(box);
      // Seules les cartes qui PORTENT de l'information : le tableau et vos deux
      // cartes. Un dos d'adversaire ne dit que « il est encore là », et la pile
      // qui sort de son siège le survole exprès.
      const open = [...document.querySelectorAll('.pc.pk-open')].map(box);
      let worst = 0;
      for (const p of piles) for (const k of open) {
        const w = Math.min(p.right, k.right) - Math.max(p.left, k.left);
        const h = Math.min(p.bottom, k.bottom) - Math.max(p.top, k.top);
        if (w > 0 && h > 0) worst = Math.max(worst, (w * h) / (k.width * k.height));
      }
      const felt = document.querySelector('.felt')?.getBoundingClientRect();
      const outside = !felt ? 0 : piles.filter(
        (p) => p.left < felt.left - 1 || p.right > felt.right + 1
            || p.top < felt.top - 1 || p.bottom > felt.bottom + 1,
      ).length;
      return { covered: Math.round(worst * 100), outside, piles: piles.length };
    });
    // Le tableau EST l'information : un tas posé dessus rend la main illisible.
    ok(chips.covered < 15,
      `${label} : aucun jeton ne couvre une carte ouverte (${chips.covered} %)`);
    // Une pile sortie du feutre est de l'argent qui n'existe plus pour le
    // joueur. C'est la panne que les jetons rendent possible : sur un téléphone
    // ils se rangent SOUS leur joueur, et le joueur le plus bas est déjà au ras
    // du tableau.
    ok(chips.outside === 0,
      `${label} : tous les jetons sont sur le tapis (${chips.outside}/${chips.piles} dehors)`);
  }

  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(overflow <= 1, `${label} : pas de débordement horizontal (${overflow}px)`);

  // Tout ce sur quoi on peut cliquer doit être ATTEIGNABLE : un bouton qui
  // déborde du bas de l'écran sur téléphone n'existe pas pour le joueur.
  const unreachable = await page.evaluate(() => {
    const h = window.innerHeight, w = window.innerWidth;
    return [...document.querySelectorAll('button:not([disabled])')]
      .map((n) => ({ r: n.getBoundingClientRect(), t: (n.innerText || '').trim().slice(0, 24) }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .filter(({ r }) => r.top >= h || r.bottom <= 0 || r.left >= w || r.right <= 0)
      .map(({ t, r }) => `${t || '?'}@${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}`);
  });
  if (unreachable.length > 0) {
    // Un bouton hors champ est un bouton qui n'existe pas pour le joueur. On
    // capture au moment précis, et on remonte la chaîne des ancêtres : c'est
    // presque toujours un parent transformé, jamais le bouton lui-même.
    const why = await page.evaluate(() => {
      const n = document.querySelector('.felt .sound-btn');
      if (!n) return 'introuvable';
      const chain = [];
      for (let e = n; e && e !== document.body; e = e.parentElement) {
        const cs = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        chain.push(`${e.tagName.toLowerCase()}.${(e.className || '').toString().split(' ')[0]}` +
          ` top=${Math.round(r.top)} tr=${cs.transform === 'none' ? '-' : cs.transform.slice(0, 28)}`);
      }
      return chain.join(' < ');
    });
    await page.screenshot({ path: join(OUT, `HORS-ECRAN-${Date.now()}.png`) }).catch(() => {});
    log.push(`      chaîne : ${why}`);
  }
  ok(unreachable.length === 0,
    `${label} : tous les boutons sont à l'écran (${unreachable.slice(0, 2).join(' | ')})`);
}
