import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

const dataDir = path.resolve(env.DATA_DIR || './data');

// Version: release images get it from the Git tag (Docker build arg), so the version shown in
// the app always equals the GitHub release and the Docker tag. Local runs use package.json.
const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));
const version = env.AQ_VERSION && env.AQ_VERSION !== 'dev' ? env.AQ_VERSION.replace(/^v/, '') : pkg.version;
const revision = /^[0-9a-f]{7,40}$/.test(env.AQ_REVISION || '') ? env.AQ_REVISION.slice(0, 7) : null;

export const config = {
  version,
  revision,
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  dataDir,
  dbFile: path.join(dataDir, 'awesomequiz.db'),
  uploadDir: path.join(dataDir, 'uploads'),
  // Public base URL used for join links / QR codes, e.g. https://quiz.example.com
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  // Number of reverse proxy hops to trust (for correct client IPs / secure cookies)
  trustProxy: env.TRUST_PROXY ? (isNaN(Number(env.TRUST_PROXY)) ? env.TRUST_PROXY : Number(env.TRUST_PROXY)) : false,
  // Session cookie 'Secure' flag:
  //   'auto' (default) - Secure when the request arrived over HTTPS (behind a proxy: set TRUST_PROXY)
  //   true             - always Secure + __Host- cookie prefix + HSTS (HTTPS-only deployments)
  //   false            - never Secure (plain HTTP on a local network)
  cookieSecure: ['', 'auto', undefined].includes(env.COOKIE_SECURE?.toLowerCase()) ? 'auto' : bool(env.COOKIE_SECURE, false),
  sessionTtlHours: Number(env.SESSION_TTL_HOURS || 12),
  initialAdmin: {
    username: env.ADMIN_USERNAME || 'admin',
    password: env.ADMIN_PASSWORD || '',
  },
  maxUploadBytes: Number(env.MAX_UPLOAD_MB || 5) * 1024 * 1024,
  maxPlayersPerGame: Number(env.MAX_PLAYERS || 200),
  isProd: env.NODE_ENV === 'production',
};
