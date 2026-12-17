



const PATTERNS = Object.freeze([
  {
    kind: 'assigned-secret',
    
    
    re: /\b(api[_-]?key|secret[_-]?key|access[_-]?token|client[_-]?secret|auth[_-]?token|password|passwd)\b["']?(\s*[:=]\s*)(["']?)([^\s"',;}\]]{8,})\3/gi,
    group: 4,
    keyGroup: 1,
    sepGroup: 2,
  },
  {
    kind: 'private-key',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    group: 0,
  },
  {
    kind: 'bearer',
    re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
    group: 0,
  },
  {
    kind: 'url-credential',
    re: /x-access-token:[^@\s/]+@/g,
    group: 0,
  },
  {
    kind: 'openai-key',
    re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}\b/g,
    group: 0,
  },
  {
    kind: 'github-token',
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    group: 0,
  },
  {
    kind: 'aws-key',
    re: /\bAKIA[0-9A-Z]{16}\b/g,
    group: 0,
  },
  {
    kind: 'jwt',
    re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    group: 0,
  },
]);



function isPlaceholderValue(value) {
  const v = String(value || '');
  if (!v || v.includes('…')) return true;
  if (/^(?:true|false|null|undefined|none|nil|placeholder|example|changeme|redacted|\*+)$/i.test(v)) return true;
  if (/^<[^>]+>$/.test(v) || /^\$\{[^}]+\}$/.test(v)) return true;
  if (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(v)) return true;
  return false;
}

function styleOf(kind) {
  return PATTERNS.find(item => item.kind === kind) || null;
}

export function maskSecret(value) {
  const raw = String(value ?? '');
  if (raw.length <= 8) return '***';
  return `${raw.slice(0, 4)}…${raw.slice(-4)}(${raw.length})`;
}

function maskedFor(kind, token) {
  if (kind === 'assigned-secret') return maskSecret(token);
  if (kind === 'bearer') {
    const body = token.replace(/^Bearer\s+/i, '');
    return `Bearer ${maskSecret(body)}`;
  }
  if (kind === 'url-credential') {
    return token.replace(/:[^@\s/]+@/, `:${'***'}@`);
  }
  if (kind === 'private-key') return `[REDACTED ${token.length}B PRIVATE KEY]`;
  return maskSecret(token);
}


export function findSecrets(text, opts = {}) {
  const limit = Number(opts.limit) || 500;
  const input = String(text ?? '');
  if (!input) return [];
  const found = [];
  let truncated = false;
  for (const item of PATTERNS) {
    const re = new RegExp(item.re.source, item.re.flags);
    let match;
    let guardCount = 0;
    while ((match = re.exec(input)) !== null) {
      guardCount += 1;
      if (guardCount > limit) { truncated = true; break; }
      if (!match[0]) { re.lastIndex += 1; continue; }
      const raw = match[item.group] ?? match[0];
      if (!raw) continue;
      if (item.keyGroup && isPlaceholderValue(raw)) continue;
      const entry = { kind: item.kind, masked: maskedFor(item.kind, raw) };
      if (item.keyGroup) entry.key = match[item.keyGroup];
      found.push(entry);
      if (found.length >= limit) { truncated = true; break; }
    }
    if (truncated) break;
  }
  if (truncated && found.length) found.truncated = true;
  return found;
}


export function summarizeSecrets(hits, sampleLimit = 2) {
  const byKind = new Map();
  for (const hit of hits || []) {
    if (!hit || !hit.kind) continue;
    let bucket = byKind.get(hit.kind);
    if (!bucket) {
      bucket = { kind: hit.kind, count: 0, samples: [] };
      byKind.set(hit.kind, bucket);
    }
    bucket.count += 1;
    if (bucket.samples.length < sampleLimit && hit.masked && !bucket.samples.includes(hit.masked)) {
      bucket.samples.push(hit.masked);
    }
  }
  return [...byKind.values()];
}


export function redactSecrets(text) {
  let out = String(text ?? '');
  if (!out) return out;
  for (const item of PATTERNS) {
    const re = new RegExp(item.re.source, item.re.flags);
    out = out.replace(re, (...args) => {
      const match = args[0];
      if (item.keyGroup) {
        const groups = args.slice(1);
        const value = groups[item.group - 1] || '';
        if (isPlaceholderValue(value)) return match;
        const key = groups[item.keyGroup - 1] || '';
        const sep = groups[item.sepGroup - 1] || '=';
        const quote = groups[2] || '';
        return `${key}${sep}${quote}${maskSecret(value)}${quote}`;
      }
      return maskedFor(item.kind, match);
    });
  }
  return out;
}


export function sanitizeAuditEntry(entry, maxLen = 800) {
  if (!entry || typeof entry !== 'object') return entry;
  const out = {};
  for (const [key, value] of Object.entries(entry)) {
    if (typeof value === 'string') {
      const redacted = redactSecrets(value);
      out[key] = redacted.length > maxLen ? `${redacted.slice(0, maxLen)}…` : redacted;
    } else if (Array.isArray(value)) {
      out[key] = value.map((item) => {
        if (typeof item === 'string') {
          const redacted = redactSecrets(item);
          return redacted.length > maxLen ? `${redacted.slice(0, maxLen)}…` : redacted;
        }
        return item && typeof item === 'object' ? sanitizeAuditEntry(item, maxLen) : item;
      });
    } else if (value && typeof value === 'object') {
      out[key] = sanitizeAuditEntry(value, maxLen);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export const SECRET_KINDS = Object.freeze(PATTERNS.map(item => item.kind));
export { styleOf };
