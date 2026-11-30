import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';

export function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin GET/HEAD navigations and non-browser clients
  let url;
  try { url = new URL(origin); } catch { return false; }
  const allowed = new Set([req.headers.host]);
  if (config.trustProxy && req.headers['x-forwarded-host']) allowed.add(String(req.headers['x-forwarded-host']).split(',')[0].trim());
  if (config.publicUrl) { try { allowed.add(new URL(config.publicUrl).host); } catch { /* ignore */ } }
  if (allowed.has(url.host)) return true;
  warnOriginMismatch(url, req);
  return false;
}

// ---------- deployment hints (logged once, so misconfigurations are easy to diagnose) ----------
const warnedOrigins = new Set();

/** A refused origin is usually a reverse proxy that rewrites the Host header, not an attack. */
function warnOriginMismatch(url, req) {
  if (warnedOrigins.has(url.origin) || warnedOrigins.size >= 20) return;
  warnedOrigins.add(url.origin);
  const behindProxy = !!(req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']);
  console.warn([
    `[awesomequiz] Refused a request from ${JSON.stringify(url.origin)}: this server is reached as ${JSON.stringify(req.headers.host || '')}.`,
    behindProxy
      ? `[awesomequiz] You are behind a reverse proxy. Set PUBLIC_URL=${url.origin} and TRUST_PROXY=1 (or let the proxy pass the original Host header).`
      : `[awesomequiz] If ${url.origin} is your own address, set PUBLIC_URL=${url.origin}. Otherwise this was a blocked cross-site request.`,
  ].join('\n'));
}

let warnedInsecure = false;
/** Warn once when COOKIE_SECURE=true but the app is reached over plain HTTP (login would not stick). */
export function insecureHint(req, _res, next) {
  if (!warnedInsecure && config.cookieSecure === true && !req.secure) {
    warnedInsecure = true;
    console.warn('[awesomequiz] COOKIE_SECURE=true, but a request arrived over plain HTTP. Browsers will not keep the login cookie.\n'
      + '[awesomequiz] Serve the app over HTTPS (behind a proxy: set TRUST_PROXY=1 and forward X-Forwarded-Proto), or use COOKIE_SECURE=auto.');
  }
  next();
}

let warnedProxy = false;
/** Warn once when requests arrive through a reverse proxy while TRUST_PROXY is not set. */
export function proxyHint(req, _res, next) {
  if (!warnedProxy && !config.trustProxy && req.headers['x-forwarded-for']) {
    warnedProxy = true;
    console.warn('[awesomequiz] Requests arrive through a reverse proxy (X-Forwarded-For is set) but TRUST_PROXY is not set.\n'
      + '[awesomequiz] Set TRUST_PROXY=1 so client IP addresses, HTTPS detection and rate limits work correctly.');
  }
  next();
}

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      mediaSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  strictTransportSecurity: config.cookieSecure === true ? { maxAge: 15552000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'same-origin' },
});

/** CSRF protection for the JSON API: same origin + custom header (cannot be set cross-site without CORS). */
export function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!isSameOrigin(req) || req.get('X-Requested-With') !== 'AwesomeQuiz') {
    return res.status(403).json({ error: 'csrf_failed' });
  }
  next();
}

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'rate_limited' },
  validate: { xForwardedForHeader: false },
});

export const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'rate_limited' },
  validate: { xForwardedForHeader: false },
});

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'rate_limited' },
  validate: { xForwardedForHeader: false },
});
