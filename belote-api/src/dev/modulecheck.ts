// ── Conformité des modules de jeu ────────────────────────────────────────────
// Tourne contre CHAQUE jeu enregistré, donc un jeu neuf est testé dès la ligne
// qui l'ajoute au registre — sans que personne ait à penser à écrire ces
// vérifications-là une deuxième fois.
//
// Ce qu'on vérifie ne dépend d'aucune règle : qu'une partie finit, qu'un réglage
// venu du fil est rejeté quand il doit l'être, qu'un aller-retour par le disque
// ne perd rien, et — la seule qui ne doit JAMAIS céder — qu'aucune main ne fuit
// vers la chaise d'à côté.
//
//     DATA_PATH=./data-check npm run modulecheck

import { catalogue, moduleById } from '../games';
import {
  GameCtx, GameModule, PhaseTimer, SeatFacts, Settings, Step, emptyClock,
} from '../games/types';

let pass = 0, fail = 0;
const ok = (cond: boolean, label: string) => {
  if (cond) pass++; else { fail++; console.log(`  ✗ ${label}`); }
};

/**
 * Les jeux qui ne projettent JAMAIS de main, pas même la vôtre.
 *
 * C'est une décision de conception, pas une propriété qu'on peut déduire : au
 * tamalou, se souvenir de ses propres cartes EST le jeu, et les poser dans la
 * vue le supprimerait sans rien casser d'autre. Au blackjack, c'est l'inverse :
 * toutes les mains sont posées face visible, donc aucune n'est « la vôtre ». La
 * liste est écrite ici, et l'y retirer doit être un geste délibéré.
 *
 * Pour ces jeux, l'invariant est plus fort qu'une absence de fuite : tous les
 * sièges doivent voir EXACTEMENT les mêmes cartes.
 */
const HAND_LESS = new Set(['tamalou', 'blackjack']);

/** Les cartes qu'un jeu déclare montrer exprès. Voir le contrôle plus bas. */
function publicOf(view: unknown): string[] {
  const list = (view as { publicCards?: unknown }).publicCards;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

console.log('\n── Conformité des modules de jeu ───────────────────────────────\n');

/** Une table de bots, telle qu'un module la voit. */
function seatsOf(count: number): SeatFacts[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `Ordi ${i}`, avatar: `av-3${i}`, isBot: true, standIn: false, connected: true,
  }));
}

function ctxOf<S>(state: S, settings: Settings, count: number, ready: number[] = []): GameCtx<S> {
  return {
    state, settings, seats: seatsOf(count), clock: emptyClock(),
    ready, peeking: null, now: 1_700_000_000_000,
  };
}

/**
 * Une chaîne qui ressemble à l'identifiant d'une carte : une hauteur puis une
 * couleur, comme « JS » ou « TH ». Sert à mesurer ce qu'une vue laisse voir sans
 * rien savoir du jeu qui l'a produite.
 */
function looksLikeCard(s: string): boolean {
  // Deux familles d'identifiants, et elles ne se recouvrent pas.
  //
  //   hauteur puis couleur   '7S', '10H', 'KD'   belote, coinche, 52 cartes
  //   couleur puis hauteur   'S1', 'H10', 'CR'   tarot, plus 'A1'..'A21' et 'EX'
  //
  // Le tarot met la couleur devant pour que 'CD' se lise « dame de trèfle » et
  // non « carreau quelque chose ». Reconnaître les deux ici plutôt que dans
  // chaque jeu : ce fichier est le seul à devoir parler de tous les paquets à
  // la fois.
  return /^(?:[2-9]|10|[TJQKA])[SHDC]$/.test(s)
    || /^[SHDC](?:10|[1-9]|[VCDR])$/.test(s)
    || /^A(?:1[0-9]|2[01]|[1-9])$/.test(s)
    || s === 'EX';
}

/** Toutes les chaînes d'un objet, si profond soit-il. Sert au test de confidentialité. */
function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') { out.push(value); return out; }
  if (Array.isArray(value)) { for (const v of value) allStrings(v, out); return out; }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) allStrings(v, out);
  }
  return out;
}

/**
 * Joue une partie entière en ne s'appuyant que sur le contrat : turnOf pour
 * savoir qui parle, autoAction pour décider, advance pour les temps morts. Rien
 * du jeu lui-même n'est connu ici — c'est le but.
 */
function drive<S>(
  mod: GameModule<S>,
  count: number,
  settings: Settings,
  watch?: (ctx: GameCtx<S>) => void,
): { state: S; steps: number; finished: boolean } {
  const created = mod.createMatch(count, settings);
  let state = created.state;
  let pending: PhaseTimer | null | undefined = created.phase;

  const consume = (step: Step) => {
    if (step.phase !== undefined) pending = step.phase;
  };
  consume(created);

  let steps = 0;
  for (; steps < 20_000; steps++) {
    const ctx = ctxOf(state, settings, count);
    if (mod.isFinished(ctx)) break;
    watch?.(ctx);

    const turn = mod.turnOf(ctx);
    if (turn) {
      const action = mod.autoAction(ctx, turn.seat, 'bot');
      if (action === null || action === undefined) break;
      const result = mod.applyAction(ctx, turn.seat, action);
      if (!result.ok) {
        console.log(`  ✗ ${mod.id} : action refusée en cours de partie — ${result.error}`);
        fail++;
        break;
      }
      consume(result);
      continue;
    }

    // Personne au tapis : c'est une minuterie de phase qui fait avancer…
    if (pending) {
      const token = pending.token;
      pending = null;
      consume(mod.advance(ctx, token));
      continue;
    }

    // …ou bien le récapitulatif, qui n'a plus de minuterie derrière lui et
    // attend que la table dise d'enchaîner. Ici la table est faite de bots, et
    // le banc d'essai répond oui pour eux.
    if (mod.awaitsConsent(ctx)) {
      const step = mod.onConsensus(ctx);
      if (!step) break;
      consume(step);
      continue;
    }

    break;
  }

  const ctx = ctxOf(state, settings, count);
  return { state, steps, finished: mod.isFinished(ctx) };
}

for (const entry of catalogue()) {
  const mod = moduleById(entry.id) as GameModule<unknown>;
  console.log(`  ${entry.icon} ${entry.label}`);

  // ── Le catalogue se tient debout ──────────────────────────────────────────
  ok(entry.seats.allowed.length > 0, `${mod.id} : au moins une taille de table`);
  ok(entry.seats.allowed.includes(entry.seats.preferred),
    `${mod.id} : la taille préférée est une taille permise`);
  ok(entry.label.length > 0 && entry.blurb.length > 0, `${mod.id} : nom et description`);
  ok(entry.icon.length > 0, `${mod.id} : une icône pour le sélecteur`);

  for (const count of entry.seats.allowed) {
    const defaults = mod.defaultSettings(count);

    // ── Les défauts se valident eux-mêmes ───────────────────────────────────
    const self = mod.validateSettings(defaults, count);
    ok(self.ok, `${mod.id}/${count} : ses propres défauts sont valides`);
    ok(mod.settingsLine(defaults, count).length > 0,
      `${mod.id}/${count} : une ligne de réglages lisible`);
    ok(mod.canStart(count, defaults).ok, `${mod.id}/${count} : une table pleine peut commencer`);

    // ── Ce qui vient du fil n'est pas cru ───────────────────────────────────
    const junk: unknown[] = [
      null, [], 'nope', 42,
      { __proto__: { polluted: true } },
      { inconnu: 1 },
      ...mod.settings.map((spec) => ({ [spec.id]: { objet: true } })),
      ...mod.settings.map((spec) => ({ [spec.id]: 'pas une valeur' })),
      ...mod.settings.filter((s) => s.kind === 'choice').map((spec) => ({ [spec.id]: -999 })),
    ];
    let leaked = 0;
    for (const bad of junk) {
      const verdict = mod.validateSettings(bad, count);
      // Un objet vide ou nul veut dire « laisse les défauts » : c'est accepté,
      // mais alors ce qui en sort doit être valide.
      if (verdict.ok) {
        const values = Object.values(verdict.settings);
        if (values.some((v) => typeof v === 'object' || v === null || v === undefined)) leaked++;
        if (Object.keys(verdict.settings).some((k) => !mod.settings.some((s) => s.id === k))) leaked++;
      }
    }
    ok(leaked === 0, `${mod.id}/${count} : aucune saleté ne traverse validateSettings`);
    ok(({}).hasOwnProperty.call({}, 'polluted') === false,
      `${mod.id}/${count} : le prototype d'Object est intact`);

    // ── Une partie va jusqu'au bout ─────────────────────────────────────────
    let turnsSeen = 0;
    let badTurn = 0;
    let lastTurnId = -1;
    let idWentBack = 0;
    let hands = 0;

    const run = drive(mod, count, defaults, (ctx) => {
      const turn = mod.turnOf(ctx);
      if (!turn) return;
      turnsSeen++;
      if (!Number.isInteger(turn.seat) || turn.seat < 0 || turn.seat >= count) badTurn++;
      if (turn.budget <= 0) badTurn++;
      // Le turnId est un jeton anti-double-tap, remis à zéro à CHAQUE nouvelle
      // main : il est monotone à l'intérieur d'une donne, pas sur toute la
      // partie. Un retour en arrière n'est donc légitime que s'il repart de
      // zéro ; reculer en cours de donne serait un vrai bug.
      //
      // Faille connue, étroite et non corrigée ici : sur un paquet retardé au
      // travers d'une frontière de donne, un jeton peut coïncider par hasard
      // avec celui d'une main ultérieure. Il faudrait alors que le siège, le
      // tour ET la légalité de la carte coïncident aussi, et socket.io livre
      // dans l'ordre sur une connexion vivante — mais un compteur croissant sur
      // toute la partie fermerait la porte pour de bon. Ça change la valeur
      // envoyée par la belote, donc ça attend une décision.
      if (turn.turnId < lastTurnId) {
        // Une nouvelle main repart d'un jeton neuf : la belote a déjà consommé
        // le sien pour ouvrir les enchères et démarre observée à 2, la coinche à
        // 1. Mesuré, pas supposé — au-delà, c'est un recul en cours de donne.
        if (turn.turnId <= 3) hands++; else idWentBack++;
      }
      lastTurnId = turn.turnId;
    });

    ok(run.finished, `${mod.id}/${count} : la partie se termine (${run.steps} étapes)`);
    ok(turnsSeen > 0, `${mod.id}/${count} : quelqu'un a réellement eu la main`);
    ok(badTurn === 0, `${mod.id}/${count} : turnOf reste dans les sièges de la table`);
    ok(idWentBack === 0, `${mod.id}/${count} : le turnId ne recule jamais en cours de donne`);
    // Pas une assertion : un tournoi de poker peut se jouer en une seule main
    // si les tapis partent d'un coup, et l'exiger rendrait le contrôle
    // intermittent. Le nombre est imprimé pour qu'un jeu qui ne rejoue JAMAIS se
    // voie à la lecture.
    const endCtx = ctxOf(run.state, defaults, count);
    const summary = mod.summary(endCtx);
    // Un jeu dont le jeton continue d'une main à l'autre — le blackjack — ne se
    // compte pas à ses remises à zéro : c'est son résumé qui le dit.
    if (hands === 0 && summary.round <= 1) {
      console.log(`    ${mod.id}/${count} : une seule donne dans cette partie`);
    }
    ok(summary.line.length > 0, `${mod.id}/${count} : un résumé lisible en fin de partie`);
    ok(summary.round > 0, `${mod.id}/${count} : le résumé compte les manches jouées`);

    // ── Aller-retour par le disque ──────────────────────────────────────────
    // C'est ce qui rend pause et reprise sûres pour tout jeu, gratuitement.
    const wire = JSON.parse(JSON.stringify(mod.serialise(run.state)));
    const back = mod.deserialise(wire, defaults, count);
    ok(back !== null, `${mod.id}/${count} : un instantané se relit`);
    if (back) {
      const before = ctxOf(run.state, defaults, count);
      const after  = ctxOf(back, defaults, count);
      let same = true;
      for (let seat = 0; seat < count; seat++) {
        const a = JSON.stringify(mod.viewFor(before, seat));
        const b = JSON.stringify(mod.viewFor(after, seat));
        if (a !== b) same = false;
      }
      ok(same, `${mod.id}/${count} : la vue de chaque siège survit à l'aller-retour`);
    }
    ok(mod.deserialise({ n_importe: 'quoi' } as never, defaults, count) === null,
      `${mod.id}/${count} : un instantané illisible est refusé, pas deviné`);

    // ── LA frontière : aucune main ne fuit ──────────────────────────────────
    // Rejouée sur une partie complète, à chaque étape, pour chaque paire de
    // sièges. C'est la seule assertion de ce fichier qui ne doit jamais céder,
    // dans aucun jeu : elle généralise en contrôle automatique la raison d'être
    // entière de view.ts.
    let leaks = 0;
    let checked = 0;
    let asymmetric = 0;
    let handsSeen = 0;

    drive(mod, count, defaults, (ctx) => {
      const views = Array.from({ length: count }, (_, s) => mod.viewFor(ctx, s));

      // La confidentialité ne se juge que PENDANT le jeu.
      //
      // À l'abattage du poker, les cartes des joueurs encore en lice sont
      // montrées à toute la table : c'est la règle, et les compter comme une
      // fuite reviendrait à interdire de montrer son jeu. Une fois que plus
      // personne n'a la parole, la donne est jouée et tout peut se retourner.
      //
      // Première tentative, écartée : « une carte est privée si elle
      // n'apparaît pas ailleurs dans la vue de son propriétaire ». Elle se
      // sabotait elle-même — un module qui publie les mains dans sa liste de
      // joueurs les rendait « déjà publiques » chez leur propriétaire aussi, et
      // le contrôle ne comparait plus rien. Vérifié : la mutation passait.
      const live = mod.turnOf(ctx) !== null;

      for (let a = 0; a < count && live; a++) {
        // Ce qui est privé, c'est ce que le module met dans `you` — quel que
        // soit le nom qu'il lui donne. La belote dit `hand`, le poker dit
        // `hole`, un jeu à venir dira autre chose : chercher un nom précis
        // aurait laissé passer le suivant sans rien dire.
        const mine = (views[a] as { you?: unknown }).you;
        if (!mine) continue;
        const secret = new Set(allStrings(mine).filter(looksLikeCard));

        // Certaines cartes sont PUBLIQUES PAR RÈGLE alors qu'elles sont encore
        // dans une main. Au tarot, le chien est retourné devant tout le monde
        // avant d'être ramassé par le preneur, et le roi appelé est annoncé à
        // voix haute alors que personne ne sait qui le détient. Les compter
        // comme des fuites reviendrait à interdire au jeu ses propres règles.
        //
        // Un module les déclare dans `publicCards`, sur sa vue, où tout le monde
        // les lit — client compris. C'est le même arbitrage que HAND_LESS : une
        // exception EXPLICITE et lisible vaut mieux qu'un contrôle qu'on
        // desserre en silence, et un module qui abuserait de cette liste le
        // dirait dans sa propre vue.
        for (const id of publicOf(views[a])) secret.delete(id);

        if (secret.size === 0) continue;
        handsSeen++;

        for (let b = 0; b < count; b++) {
          if (a === b) continue;
          checked++;
          for (const s of allStrings(views[b])) if (secret.has(s)) leaks++;
        }
      }

      // Un jeu qui n'expose AUCUNE main — le tamalou cache jusqu'aux vôtres,
      // parce que s'en souvenir EST le jeu — ne peut pas être vérifié par
      // comparaison de mains. L'invariant devient alors plus fort : si personne
      // ne reçoit de main, tout le monde doit voir exactement les mêmes cartes.
      // Une seule asymétrie serait la trace de quelque chose de privé qui a
      // fuité dans la vue.
      //
      // Mesuré pendant le jeu seulement, et n'est ASSERTÉ qu'à la fin, si aucune
      // main n'a jamais été projetée de toute la partie — sans quoi il se
      // déclencherait sur la belote, où chacun voit légitimement la sienne.
      if (live) {
        const seen = views.map((v) => [...new Set(allStrings(v).filter(looksLikeCard))].sort().join(','));
        if (new Set(seen).size > 1) asymmetric++;
        checked++;
      }

      // Un spectateur ne reçoit aucune main du tout.
      const watcher = mod.viewFor(ctx, null) as { you?: unknown };
      if (watcher.you !== null && watcher.you !== undefined) leaks++;
    });

    ok(checked > 0, `${mod.id}/${count} : la confidentialité a réellement été mise à l'épreuve`);
    ok(leaks === 0, `${mod.id}/${count} : AUCUNE carte en main ne paraît chez un autre joueur`);
    if (HAND_LESS.has(mod.id)) {
      ok(handsSeen === 0,
        `${mod.id}/${count} : ce jeu ne projette aucune main, pas même la vôtre (${handsSeen})`);
      ok(asymmetric === 0,
        `${mod.id}/${count} : tous les sièges voient exactement les mêmes cartes (${asymmetric})`);
    } else {
      ok(handsSeen > 0, `${mod.id}/${count} : des mains ont réellement été comparées`);
    }
  }
}

console.log(`\n${pass + fail} vérifications · ${fail} échec(s)\n`);
process.exit(fail === 0 ? 0 : 1);
