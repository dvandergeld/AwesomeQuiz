import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { config } from './config.js';

/** Detect image type by magic bytes – never trust the client supplied mime type or extension. */
export function detectImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

export const MIME = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 },
}).single('image');

export function saveImage(buffer) {
  const type = detectImageType(buffer);
  if (!type) return null;
  const name = `${crypto.randomBytes(16).toString('hex')}.${type}`;
  fs.writeFileSync(path.join(config.uploadDir, name), buffer, { mode: 0o640 });
  return `/uploads/${name}`;
}

const UPLOAD_RE = /^\/uploads\/[a-f0-9]{32}\.(jpg|png|gif|webp)$/;

/** Accept only references to files that were uploaded through saveImage(). */
export function sanitizeImageRef(ref) {
  if (ref == null || ref === '') return null;
  if (typeof ref !== 'string' || !UPLOAD_RE.test(ref)) return null;
  if (!fs.existsSync(path.join(config.uploadDir, path.basename(ref)))) return null;
  return ref;
}

/** Static handler for uploaded files with strict headers. */
export function serveUploads(req, res) {
  const name = String(req.params.name || '');
  if (!/^[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(name)) return res.status(404).end();
  const file = path.join(config.uploadDir, name);
  if (!fs.existsSync(file)) return res.status(404).end();
  const ext = name.split('.').pop();
  res.setHeader('Content-Type', MIME[ext]);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  fs.createReadStream(file).pipe(res);
}
