import crypto from 'node:crypto';
import fs from 'node:fs';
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
// ---------- static assets ----------
// Scripts, styles and images are served under a versioned path (/assets/<build>/...). Every release
// gets new URLs, so browsers can never combine cached files of an old version with a new one, and
// within a version they may cache them for a year. Relative imports inside the JS modules resolve
// under the same versioned path automatically.
// <build> = version + fingerprint of the frontend files, so any code change gets new URLs, even in
// self-built images where the version number was not bumped.
function fingerprint(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else hash.update(entry.name).update(fs.readFileSync(full));
    }
  };
  walk(dir);
  return hash.digest('hex').slice(0, 10);
}
const build = encodeURIComponent(`${config.version}-${config.isProd ? fingerprint(pub) : Date.now().toString(36)}`);
const ASSETS = `/assets/${build}`;
app.use('/assets/:build', (req, res, next) => {
  const current = req.params.build === build;
  express.static(pub, {
    index: false,
    // Only the current build is immutable; an outdated build path still works but is revalidated.
    setHeaders: (r) => r.setHeader('Cache-Control', current ? 'public, max-age=31536000, immutable' : 'no-cache'),
  })(req, res, next);
});
app.use('/fonts', express.static(path.join(root, 'node_modules/@fontsource-variable/nunito/files'), { maxAge: '30d' }));
// Unversioned paths keep working (revalidated on every load), e.g. for bookmarks or old pages.
app.use(express.static(pub, { index: false, setHeaders: (r) => r.setHeader('Cache-Control', 'no-cache') }));

// HTML pages are never cached and point to the versioned assets.
const pages = new Map();
const renderPage = (file) => {
  if (!pages.has(file) || !config.isProd) {
    const html = fs.readFileSync(path.join(pub, file), 'utf8')
      .replace(/(href|src)="\/(css|js|img)\//g, `$1="${ASSETS}/$2/`);
    pages.set(file, html);
  }
  return pages.get(file);
};
const page = (file, status = 200) => (_req, res) => {
  res.status(status).setHeader('Cache-Control', 'no-store');
  res.type('html').send(renderPage(file));
};
app.get('/', page('play.html'));
app.get('/play', page('play.html'));
app.get('/admin', page('admin.html'));
app.get('/host/:gameId', page('host.html'));

app.use(page('404.html', 404));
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
