// ── Le nom de ce serveur ─────────────────────────────────────────────────────
// Lu dans la page et non compilé dans le bundle : le conteneur l'y écrit à son
// démarrage (docker/40-app-name.sh), et changer de nom ne demande donc qu'un
// redémarrage. En développement, c'est vite.config.ts qui s'en charge.

function meta(name: string, fallback: string): string {
  const value = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content.trim();
  // Un marqueur resté tel quel : la page est servie sans être passée par là.
  return value && !value.startsWith('__') ? value : fallback;
}

export const APP_NAME    = meta('application-name', 'Fabelote');
export const APP_TAGLINE = meta('app-tagline', 'C’est comme la belote, mais en pareil.');
/** L'image du dos des cartes, ou vide pour le dos d'origine. */
export const CARD_BACK   = meta('app-card-back', '');
