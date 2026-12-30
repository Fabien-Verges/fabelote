import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Ce que docker/40-app-name.sh fait en production, pour le serveur de développement. */
function appName(env: Record<string, string>): Plugin {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return {
    name: 'app-name',
    apply: 'serve',
    transformIndexHtml: (html) => html
      .replaceAll('__APP_NAME__', escape(env.APP_NAME || 'Fabelote'))
      .replaceAll('__APP_TAGLINE__', escape(env.APP_TAGLINE || 'C’est comme la belote, mais en pareil.'))
      .replaceAll('__CARD_BACK__', '')
      .replaceAll('__PUBLIC_URL__', ''),
  };
}

export default defineConfig(({ mode }) => ({
  // Le .env est celui de la racine du dépôt, le même que lit docker compose.
  plugins: [react(), appName(loadEnv(mode, '..', 'APP_'))],
  server: {
    port: 5176,
    // Local dev: proxy both the REST surface and the socket.io endpoint to the
    // belote-api process, mirroring what nginx does in production.
    proxy: {
      '/api':       { target: 'http://localhost:3000', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:3000', changeOrigin: true, ws: true },
    },
  },
}));
