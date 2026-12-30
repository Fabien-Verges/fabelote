import http    from 'http';
import express from 'express';
import helmet  from 'helmet';
import { Server } from 'socket.io';

import { PORT } from './config';
import { attachHandlers } from './socket';
import { allRooms, roomCount } from './rooms';
import { playerCount } from './players';
import { closeDb, pausedCount } from './db';
import { saveRoom } from './persist';
import { ogPage } from './og';

const app = express();

app.use(helmet());
app.use(express.json({ limit: '64kb' }));
app.use((req, _res, next) => { console.log(`[HTTP] ${req.method} ${req.path}`); next(); });

/**
 * Un seau par adresse, vidé à la minute. Un aperçu de lien est une poignée de
 * requêtes par message partagé ; cinquante par minute laissent passer un groupe
 * WhatsApp entier qui ouvre le même lien, et ferment la porte à qui voudrait
 * balayer les codes à cinq lettres pour découvrir des noms de salons.
 */
const ogHits = new Map<string, number[]>();
function ogLimit(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '?')
    .split(',')[0].trim();
  const now = Date.now();
  const recent = (ogHits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  ogHits.set(ip, recent);
  // La carte ne grandit pas indéfiniment : au-delà d'un millier d'adresses, on
  // jette celles qui n'ont plus de coup récent.
  if (ogHits.size > 1000) {
    for (const [key, hits] of ogHits) {
      if (hits.every((t) => now - t >= 60_000)) ogHits.delete(key);
    }
  }
  if (recent.length > 50) { res.status(429).type('text/plain').send('Trop de demandes.'); return; }
  next();
}

// Unauthenticated, and mounted first: the Docker HEALTHCHECK hits this.
app.get('/health', (_req, res) => {
  res.json({
    status:    'ok',
    rooms:     roomCount(),
    paused:    pausedCount(),
    players:   playerCount(),
    timestamp: new Date().toISOString(),
  });
});

/**
 * L'aperçu qu'une messagerie affiche d'un lien d'invitation. Le nginx du front
 * n'y envoie que les robots d'aperçu, reconnus à leur User-Agent ; un vrai
 * navigateur reçoit l'application, comme toujours.
 *
 * Ouvert sans authentification — il faut bien que le robot de WhatsApp puisse le
 * lire — donc limité : c'est le seul endroit du serveur où l'on peut essayer un
 * code sans ouvrir de socket, et un code est aussi le mot de passe d'un salon.
 */
app.get('/api/og', ogLimit, ogPage);

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

const server = http.createServer(app);

// No CORS config on purpose: the API is same-origin behind the front's nginx and
// is never exposed through Traefik. Opening CORS here would expose it to anyone.
const io = new Server(server, {
  pingInterval: 20000,
  pingTimeout:  25000,
  connectionStateRecovery: { maxDisconnectionDuration: 60000 },
});

attachHandlers(io);

server.listen(PORT, () => console.log(`\n🃏  Belote API running on :${PORT}\n`));

/**
 * `docker stop` gives ten seconds. Paused games are already on disk — they are
 * written the moment they are paused — but a room that was woken back into RAM
 * and had a seat claimed since should not lose that. Flush, then close cleanly
 * so the WAL is checkpointed instead of left for the next start to replay.
 */
function shutdown(signal: string): void {
  console.log(`[${signal}] arrêt en cours…`);
  let saved = 0;
  for (const room of allRooms()) {
    if (!room.paused) continue;
    try { saveRoom(room); saved++; } catch (error) { console.error('[shutdown]', error); }
  }
  console.log(`[${signal}] ${saved} partie(s) en pause enregistrée(s)`);
  closeDb();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
