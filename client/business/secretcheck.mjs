



import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { findSecrets, summarizeSecrets } from './redact.mjs';

const SPILL_NAME_RE = /^acc-product-config-v[0-9]+-.*\.json$/i;
const MAX_SPILL_BYTES = 4 * 1024 * 1024;
const MAX_DEEP_BYTES = 512 * 1024;
const DEEP_FILE_CAP = 300;
const DEEP_DIRS = ['projects', 'sessions'];
const DEEP_EXT_RE = /\.(jsonl?|log)$/i;
const SETTINGS_FILE = path.join(STATE_DIR, 'secretcheck.json');

function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    return { deepDefault: raw?.deepDefault === true, at: raw?.at || null };
  } catch {
    return { deepDefault: false, at: null };
  }
}




export function secretDeepDefault() {
  const settings = readSettings();
  return {
    deepDefault: settings.deepDefault,
    at: settings.at,
    file: SETTINGS_FILE,
    note: settings.deepDefault
      ? '深扫默认开启：不带参数也会扫个人层的 projects / sessions 会话文件。'
      : '深扫默认关闭：只扫快照层；需要时加 --deep（或 deep=1）单次开启。',
  };
}

export function setSecretDeepDefault(enabled) {
  const flag = Boolean(enabled);
  const previous = readSettings().deepDefault;
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  const temp = `${SETTINGS_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify({ deepDefault: flag, at: new Date().toISOString() }, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, SETTINGS_FILE);
  return { ...secretDeepDefault(), changed: flag !== previous };
}

function normRel(home, file) {
  return path.relative(home, file).split(path.sep).join('/');
}

export function spillDir(home = WORKBUDDY_HOME) {
  return path.join(home, 'cache', 'conversation-product-spill');
}



const DSH_CACHE_DIRS = [['storages', 'remote_config'], ['storages', 'session_projcache']];

function listDshCacheFiles(home) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth < 0 || out.length >= DEEP_FILE_CAP) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (out.length >= DEEP_FILE_CAP) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full, depth - 1); continue; }
      if (entry.isFile() && /\.json$/i.test(entry.name)) out.push(full);
    }
  };
  for (const parts of DSH_CACHE_DIRS) walk(path.join(home, ...parts), 4);
  return out.sort();
}

function credentialFile(home) {
  const file = path.join(home, '.credentials.yaml');
  try { return fs.statSync(file).isFile() ? file : null; } catch { return null; }
}

function listSpillFiles(home) {
  const dir = spillDir(home);
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const entry of entries) {
    if (!entry.isFile() || !SPILL_NAME_RE.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    out.push(file);
  }
  return out.sort();
}

function listDeepFiles(home) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth < 0 || out.length >= DEEP_FILE_CAP) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (out.length >= DEEP_FILE_CAP) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full, depth - 1); continue; }
      if (entry.isFile() && DEEP_EXT_RE.test(entry.name)) out.push(full);
    }
  };
  for (const name of DEEP_DIRS) walk(path.join(home, name), 3);
  return out;
}

function statOf(file) {
  try {
    const st = fs.statSync(file);
    return { exists: true, size: st.size, mtime: st.mtime.toISOString() };
  } catch {
    return { exists: false, size: 0, mtime: null };
  }
}

function scanOne(home, file, limit, maxBytes) {
  const stat = statOf(file);
  if (!stat.exists) return { skipped: 'missing' };
  if (stat.size > maxBytes) return { skipped: 'too-large', size: stat.size };
  let buffer;
  try { buffer = fs.readFileSync(file); } catch (error) {
    return { skipped: `unreadable:${error?.code || error?.message || 'error'}` };
  }
  const text = buffer.toString('utf8');
  const hits = findSecrets(text, { limit });
  const kinds = summarizeSecrets(hits, 2);
  return {
    skipped: null,
    size: stat.size,
    mtime: stat.mtime,
    hits: kinds.reduce((sum, item) => sum + item.count, 0),
    kinds,
    truncated: Boolean(hits.truncated),
  };
}

export function scanSecretLeaks(opts = {}) {
  const home = path.resolve(opts.home || WORKBUDDY_HOME);
  const deep = opts.deep === undefined || opts.deep === null ? readSettings().deepDefault : Boolean(opts.deep);
  const limit = Math.max(10, Math.min(Number(opts.limit) || 200, 2000));
  const spillRoots = [spillDir(home), ...DSH_CACHE_DIRS.map(parts => path.join(home, ...parts))];
  const spillFiles = [...listSpillFiles(home), ...listDshCacheFiles(home)];
  const credential = credentialFile(home);
  const files = [...spillFiles, ...(credential ? [credential] : [])];
  if (deep) files.push(...listDeepFiles(home));
  const findings = [];
  const skipped = { large: 0, unreadable: 0, missing: 0 };
  let scannedFiles = 0;
  let scannedBytes = 0;
  for (const file of files) {
    const isCredential = file === credential;
    const isSpill = !isCredential && spillRoots.some(root => file.startsWith(root + path.sep));
    const result = scanOne(home, file, limit, isSpill ? MAX_SPILL_BYTES : MAX_DEEP_BYTES);
    if (result.skipped) {
      if (result.skipped === 'too-large') skipped.large += 1;
      else if (result.skipped === 'missing') skipped.missing += 1;
      else skipped.unreadable += 1;
      continue;
    }
    scannedFiles += 1;
    scannedBytes += result.size;
    if (!result.hits) continue;
    findings.push({
      rel: normRel(home, file),
      file,
      scope: isCredential ? 'credential' : isSpill ? 'spill' : 'session',
      ...(isCredential ? { protected: true, note: '凭据文件只读体检，清理不会搬移' } : {}),
      size: result.size,
      mtime: result.mtime,
      hits: result.hits,
      kinds: result.kinds,
      truncated: result.truncated,
    });
  }
  const kindTotals = {};
  for (const item of findings) {
    for (const kind of item.kinds) {
      kindTotals[kind.kind] = (kindTotals[kind.kind] || 0) + kind.count;
    }
  }
  const totalHits = findings.reduce((sum, item) => sum + item.hits, 0);
  return {
    at: new Date().toISOString(),
    home,
    spillDir: spillDir(home),
    deep,
    deepDefault: readSettings().deepDefault,
    scanned: {
      files: scannedFiles,
      bytes: scannedBytes,
      candidates: files.length,
      spillFiles: spillFiles.length,
      skipped,
      limit,
    },
    findings,
    totals: {
      filesWithHits: findings.length,
      hits: totalHits,
      spillFilesWithHits: findings.filter(item => item.scope === 'spill').length,
      kinds: kindTotals,
    },
    note: totalHits
      ? '命中的密钥一律以脱敏片段展示；清理只针对快照文件，且默认只演练。'
      : '未在快照里发现密钥形态的字符串。',
  };
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sha256File(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function moveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
    return 'rename';
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error;
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true });
    return 'copy';
  }
}

export function cleanSecretSpill(opts = {}) {
  const home = path.resolve(opts.home || WORKBUDDY_HOME);
  const apply = Boolean(opts.apply);
  const report = scanSecretLeaks({ home, deep: false });
  const candidates = report.findings.filter(item => !item.protected);
  const bytes = candidates.reduce((sum, item) => sum + item.size, 0);
  if (!apply) {
    return {
      apply: false,
      home,
      count: candidates.length,
      bytes,
      candidates: candidates.map(item => ({ rel: item.rel, size: item.size, hits: item.hits, kinds: item.kinds })),
      hint: candidates.length
        ? '默认演练，未移动任何文件；确认后加 apply（或命令行 --yes）把命中的快照挪进隔离目录。'
        : '没有需要隔离的快照。',
    };
  }
  if (!candidates.length) {
    return {
      apply: true,
      home,
      moved: [],
      failed: [],
      count: 0,
      bytes: 0,
      quarantineDir: null,
      hint: '没有需要隔离的快照。',
    };
  }
  const quarantineDir = path.join(STATE_DIR, 'spill-quarantine', stamp());
  fs.mkdirSync(quarantineDir, { recursive: true });
  const moved = [];
  const failed = [];
  const manifest = [];
  for (const item of candidates) {
    const dest = path.join(quarantineDir, path.basename(item.file));
    const sha256 = sha256File(item.file);
    try {
      const how = moveFile(item.file, dest);
      moved.push({ rel: item.rel, to: dest, size: item.size, hits: item.hits });
      manifest.push({
        from: item.file,
        to: dest,
        rel: item.rel,
        size: item.size,
        sha256,
        kinds: item.kinds.map(kind => ({ kind: kind.kind, count: kind.count })),
        how,
      });
    } catch (error) {
      failed.push({ rel: item.rel, error: String(error?.code || error?.message || error).slice(0, 160) });
    }
  }
  if (manifest.length) {
    fs.writeFileSync(
      path.join(quarantineDir, 'manifest.json'),
      `${JSON.stringify({ at: new Date().toISOString(), home, items: manifest }, null, 2)}\n`,
      'utf8',
    );
  }
  const after = scanSecretLeaks({ home, deep: false });
  const afterOpen = after.findings.filter(item => !item.protected);
  return {
    apply: true,
    home,
    moved,
    failed,
    count: moved.length,
    bytes: moved.reduce((sum, item) => sum + item.size, 0),
    quarantineDir,
    manifest: path.join(quarantineDir, 'manifest.json'),
    remaining: afterOpen.length,
    remainingHits: afterOpen.reduce((sum, item) => sum + item.hits, 0),
    hint: '快照已挪进隔离目录（原文件名与 sha256 记在 manifest.json），需要时可原样搬回。',
  };
}
