// ── L'aperçu d'un lien d'invitation ──────────────────────────────────────────
// Ce que WhatsApp, Signal, Telegram ou Discord affichent quand on colle
// « cartes.exemple.fr/?code=ABCDE » dans une conversation.
//
// Ils affichaient le domaine, et rien d'autre. Ces aperçus se fabriquent en
// lisant le HTML de la page — sans exécuter une ligne de JavaScript : une
// application qui construit sa page dans le navigateur n'a, pour eux, aucun
// contenu. Le titre doit donc être écrit dans le HTML par le serveur, avant
// qu'aucun script ne tourne.
//
// D'où cette page-là : un HTML minuscule, servi aux seuls robots d'aperçu (le
// nginx du front les reconnaît à leur User-Agent), qui ne contient que les
// balises Open Graph et un chemin de secours vers l'application pour l'humain
// qui y atterrirait par erreur.

import type { Request, Response } from 'express';
import { findRoom } from './rooms';
import { moduleOf } from './games';
import { pausedByCode } from './persist';
import { APP_NAME, PUBLIC_URL, RETAIN_PAUSED_DAYS } from './config';

const RETENTION_MS = RETAIN_PAUSED_DAYS * 24 * 60 * 60_000;

/** Ce qu'un aperçu dit d'un salon. Rien de plus que ce que le lien donne déjà. */
interface Preview {
  title:       string;
  description: string;
  /** L'identifiant du jeu, qui nomme l'image. */
  gameId:      string;
}

const DEFAULT: Preview = {
  title:       APP_NAME,
  description: 'Belote, coinche, tarot, poker, blackjack, président, tamalou. À plusieurs, dans le navigateur, sans compte à créer.',
  gameId:      'default',
};

/**
 * Un nom de salon est écrit par un joueur : il ne va pas dans du HTML sans être
 * échappé. `sanitizeRoomName` le nettoie déjà à la création, mais un seul de ces
 * deux filets qui cède suffirait à injecter une balise dans la page.
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Ce qu'on a envie de savoir d'une table avant de cliquer : reste-t-il de la
 * place, et pour quoi. Pas les réglages — la ligne du module (« à 4 · 8 donnes »)
 * répétait le nombre de joueurs déjà dit ici, et personne n'ouvre un lien pour
 * un score cible.
 */
function tableLine(seated: number, total: number): string {
  if (seated >= total) return 'La table est au complet, la partie va commencer.';
  const left = total - seated;
  const places = left === 1 ? 'une place' : `${left} places`;
  return `Il reste ${places} à cette table. Rejoignez-la dans le navigateur, sans compte à créer.`;
}

/**
 * Ce qu'on peut dire d'un code, sans réveiller quoi que ce soit : un salon
 * vivant se lit en mémoire, un salon en pause se lit sur le disque SANS être
 * remis en RAM — un aperçu est une lecture, il ne doit rien changer à l'état du
 * serveur, ni faire revivre une table que personne n'a rouverte.
 */
function previewOf(code: string | undefined): Preview {
  if (!code) return DEFAULT;

  const room = findRoom(code);
  if (room) {
    const mod = moduleOf(room.gameId);
    const seated = room.seats.filter((s) => s !== null).length;
    // Chaque état porte sa phrase entière : « la table est au complet, rejoignez-la »
    // invitait à une partie qui n'attendait plus personne.
    const state = room.paused
      ? 'Partie en pause : elle reprendra là où elle s’est arrêtée.'
      : room.phase === 'playing'
        ? 'Partie en cours.'
        : tableLine(seated, room.seats.length);
    return {
      title:       `${room.name} — ${mod?.label ?? APP_NAME}`,
      description: state,
      gameId:      room.gameId,
    };
  }

  const asleep = pausedByCode(code.trim().toUpperCase(), RETENTION_MS);
  if (asleep) {
    return {
      title:       `${asleep.name} — ${asleep.gameLabel}`,
      description: 'Partie en pause : elle reprendra là où elle s’est arrêtée.',
      gameId:      asleep.gameId,
    };
  }

  // Code inconnu : on ne dit pas qu'il est inconnu. Un aperçu qui répond
  // « ce salon n'existe pas » est un oracle qui laisse essayer les codes un par
  // un ; celui-ci répond la même chose que pour la page d'accueil.
  return DEFAULT;
}

/** Les sept jeux, plus l'image par défaut. Une image inconnue serait un 404. */
const KNOWN_IMAGES = new Set([
  'belote', 'coinche', 'president', 'tamalou', 'poker', 'tarot', 'blackjack', 'default',
]);

export function ogPage(req: Request, res: Response): void {
  const code = typeof req.query.code === 'string'
    ? req.query.code.trim().toUpperCase().slice(0, 8)
    : undefined;

  const preview = previewOf(code);
  const image = KNOWN_IMAGES.has(preview.gameId) ? preview.gameId : 'default';

  // Derrière le nginx du front, puis Traefik : c'est l'en-tête transmis qui
  // porte le vrai schéma, jamais la socket, qui est en clair sur le réseau
  // Docker. Une og:image en http sur une page https n'est pas chargée.
  const proto = String(req.headers['x-forwarded-proto'] ?? 'https').split(',')[0].trim();
  const host  = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost')
    .split(',')[0].trim();
  const origin = PUBLIC_URL || escapeHtml(`${proto}://${host}`);

  // `app=1` dit au nginx du front de ne PAS repasser par ici : sans lui, un
  // navigateur pris pour un robot rebondirait de cette page vers elle-même.
  const target = code ? `${origin}/?code=${encodeURIComponent(code)}&app=1` : `${origin}/?app=1`;

  const title = escapeHtml(preview.title);
  const description = escapeHtml(preview.description);

  res.set('Cache-Control', 'public, max-age=60');
  res.type('html').send(`<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${escapeHtml(APP_NAME)}">
<meta property="og:locale" content="fr_FR">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${escapeHtml(target)}">
<meta property="og:image" content="${origin}/og/${image}.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${title}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${origin}/og/${image}.jpg">
<meta name="theme-color" content="#0d3b2e">
<meta http-equiv="refresh" content="0; url=${escapeHtml(target)}">
<link rel="canonical" href="${escapeHtml(target)}">
</head>
<body style="background:#0d3b2e;color:#f2ede2;font-family:system-ui,sans-serif;text-align:center;padding:3rem 1rem">
<p>${title}</p>
<p><a href="${escapeHtml(target)}" style="color:#d4af37">Ouvrir la table</a></p>
<script>location.replace(${JSON.stringify(target)})</script>
</body>
</html>`);
}
