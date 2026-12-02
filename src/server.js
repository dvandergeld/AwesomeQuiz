import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config.js';
import './db.js';
import { ensureInitialAdmin, loadUser, purgeExpiredSessions } from './auth.js';
import { securityHeaders, csrfGuard, apiLimiter, proxyHint, insecureHint } from './security.js';
import { api } from './routes/api.js';
import { serveUploads } from './uploads.js';
import { attachSockets } from './game/sockets.js';
import { sweepGames } from './game/manager.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');

ensureInitialAdmin();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.use(securityHeaders);
app.use(proxyHint);
app.use(insecureHint);

app.get('/healthz', (_req, res) => res.json({ ok: true, version: config.version }));

app.use('/api', apiLimiter, csrfGuard, loadUser, api);
app.get('/uploads/:name', serveUploads);

// Scripts and styles are revalidated on every load (ETag -> 304 when unchanged): after an update
// browsers never combine old and new JavaScript modules. Uploaded images have unique names and are
// cached for a year (see uploads.js).
const staticOpts = { index: false, maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') };
app.use('/fonts', express.static(path.join(root, 'node_modules/@fontsource-variable/nunito/files'), { maxAge: '30d' }));
app.use(express.static(pub, staticOpts));

const page = (file) => (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(pub, file));
};
app.get('/', page('play.html'));
app.get('/play', page('play.html'));
app.get('/admin', page('admin.html'));
app.get('/host/:gameId', page('host.html'));

app.use((_req, res) => res.status(404).sendFile(path.join(pub, '404.html')));
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  // Client errors (malformed JSON, body too large, ...) get a clean 4xx without internals.
  const status = Number(err.status || err.statusCode);
  if (status >= 400 && status < 500) {
    return res.status(status).json({ error: status === 413 ? 'payload_too_large' : 'bad_request' });
  }
  console.error(err);
  res.status(500).json({ error: 'server_error' });
});

const server = http.createServer(app);
attachSockets(server);

setInterval(sweepGames, 60 * 1000).unref();
setInterval(purgeExpiredSessions, 60 * 60 * 1000).unref();

server.listen(config.port, config.host, () => {
  console.log(`[awesomequiz] v${config.version}${config.revision ? ` (${config.revision})` : ''} listening on http://${config.host}:${config.port}`);
  if (!config.publicUrl) console.log('[awesomequiz] Tip: set PUBLIC_URL so QR codes point to an address phones can reach.');
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
