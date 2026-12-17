
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { LIMITS, MIME, STATIC_ALLOW } from './config.mjs';

export class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; '),
};

export function applySecurityHeaders(res) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}

export function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function sendError(res, status, message, code = '') {
  sendJson(res, { error: message, ...(code ? { code } : {}) }, status);
}

export function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '');
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', chunk => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > LIMITS.bodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(new HttpError(413, `请求体超过 ${Math.round(LIMITS.bodyBytes / 1024)}KB 上限`, 'BODY_TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      if (!chunks.length) {
        resolve({});
        return;
      }
      if (type && !type.includes('application/json')) {
        reject(new HttpError(415, '请求体必须是 application/json', 'UNSUPPORTED_MEDIA_TYPE'));
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, '请求体必须是 JSON 对象', 'BAD_JSON'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'JSON 解析失败', 'BAD_JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function clientIp(req) {
  return req.socket?.remoteAddress || 'local';
}

const buckets = new Map();

export function rateLimit(req, max = LIMITS.rateMax, windowMs = LIMITS.rateWindowMs, scope = 'global') {
  const key = `${scope}:${clientIp(req)}`;
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.start >= windowMs) {
    buckets.set(key, { start: now, count: 1 });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (now - bucket.start > LIMITS.rateWindowMs * 2) buckets.delete(key);
  }
}, 5 * 60 * 1000);
sweeper.unref();

export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; 
  try {
    const host = String(req.headers.host || '');
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}




export function isLoopbackAddress(address) {
  const addr = String(address || '').toLowerCase();
  if (!addr) return false;
  if (addr === '::1') return true;
  if (addr.startsWith('::ffff:')) return isLoopbackAddress(addr.slice(7));
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(addr);
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function hostHeaderAllowed(req) {
  const raw = req.headers.host;
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let hostname;
  try {
    hostname = new URL(`http://${raw.trim()}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  return LOOPBACK_HOSTS.has(hostname);
}

export function tokenMatches(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function readToken(req) {
  const header = req.headers['x-console-token'];
  if (typeof header === 'string' && header) return header;
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7);
  return '';
}

export function safeRelPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return null;
  const segments = normalized.split('/');
  if (segments.some(segment => !segment || segment.startsWith('.'))) return null;
  return normalized;
}

export function serveStatic(req, res, root, pathname) {
  const rel = safeRelPath(pathname);
  if (!rel) return false;
  const ext = path.extname(rel).toLowerCase();
  if (!STATIC_ALLOW.has(ext)) return false;

  const candidate = path.resolve(root, rel);
  const rootResolved = path.resolve(root);
  if (candidate !== rootResolved && !candidate.startsWith(rootResolved + path.sep)) return false;

  let stat;
  let real = candidate;
  try {
    stat = fs.statSync(candidate);
  } catch {
    
    return serveEmbedded(req, res, rel, ext);
  }
  if (!stat.isFile()) return false;
  
  
  try {
    const rootReal = fs.realpathSync(rootResolved);
    const resolved = fs.realpathSync(candidate);
    if (resolved !== rootReal && !resolved.startsWith(rootReal + path.sep)) return false;
    real = resolved;
  } catch {
    try {
      if (fs.lstatSync(candidate).isSymbolicLink()) return false;
    } catch {
      return false;
    }
  }

  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
    res.end();
    return true;
  }

  const body = fs.readFileSync(real);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    ETag: etag,
  });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
  return true;
}




function serveEmbedded(req, res, rel, ext) {
  const lookup = globalThis.__SAW_ASSET__;
  if (typeof lookup !== 'function') return false;
  const asset = lookup(rel);
  if (!asset) return false;
  const body = Buffer.isBuffer(asset) ? asset : Buffer.from(String(asset), 'base64');
  const etag = `W/"embedded-${body.length.toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' });
    res.end();
    return true;
  }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    ETag: etag,
  });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
  return true;
}

export function readTextFile(file, limit = LIMITS.scannedFileBytes) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > limit) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}
