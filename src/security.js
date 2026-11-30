import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';

export function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin GET/HEAD navigations and non-browser clients
  let originHost;
  try { originHost = new URL(origin).host; } catch { return false; }
  const allowed = new Set([req.headers.host]);
  if (config.trustProxy && req.headers['x-forwarded-host']) allowed.add(String(req.headers['x-forwarded-host']).split(',')[0].trim());
  if (config.publicUrl) { try { allowed.add(new URL(config.publicUrl).host); } catch { /* ignore */ } }
  return allowed.has(originHost);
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
      ...(config.cookieSecure === true ? { upgradeInsecureRequests: [] } : {}),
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
});

export const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'rate_limited' },
});

export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'rate_limited' },
});
