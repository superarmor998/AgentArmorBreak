





import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { passportState, resolveTargetFile } from './injector.mjs';

const ROOT = path.join(STATE_DIR, 'backups');
const SNAP_DIRNAME = 'snapshots';


const VERIFY_LOG = path.join(STATE_DIR, 'snapshot-verify.json');
const VERIFY_KEEP = 20;

function snapStamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}



function absoluteMap(target) {
  const map = new Map();
  for (const layer of target.layers) {
    const prefix = target.rootPrefix(layer.root);
    for (const rel of layer.files) {
      const logical = (prefix ? path.join(prefix, rel) : rel).replace(/\\/g, '/');
      try { map.set(logical, resolveTargetFile(target.id, layer.root, rel)); } catch { }
    }
  }
  return map;
}

function snapshotRoot(targetId) {
  return path.join(ROOT, targetId, SNAP_DIRNAME);
}

function readIndexes(targetId) {
  const base = snapshotRoot(targetId);
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const index = JSON.parse(fs.readFileSync(path.join(base, entry.name, 'index.json'), 'utf8'));
      out.push({ ...index, dir: path.join(base, entry.name) });
    } catch { }
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export function createSnapshot(targetId = 'wb', label = '') {
  const target = targetById(targetId);
  const map = absoluteMap(target);
  let passport;
  try { passport = passportState(target.id); } catch { passport = { files: [] }; }

  const id = snapStamp();
  const dir = path.join(snapshotRoot(target.id), id);
  const files = [];
  let bytes = 0;
  let skipped = 0;

  for (const entry of passport.files) {
    const logical = entry.rel.replace(/\\/g, '/');
    const abs = map.get(logical);
    if (!abs) { skipped += 1; continue; }
    let content;
    try { content = fs.readFileSync(abs); } catch { skipped += 1; continue; }
    const name = logical.replace(/[^\w.-]+/g, '_');
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), content, { mode: 0o600 });
    } catch (error) {
      return { ok: false, id, error: String(error?.message || error).slice(0, 160) };
    }
    files.push({ rel: logical, name, sha256: sha256(content), size: content.length });
    bytes += content.length;
  }

  if (!files.length) {
    return { ok: false, target: target.id, id, reason: '没有可快照的已注入文件（先注入再拍快照）' };
  }

  const index = { id, target: target.id, label: label || '', at: new Date().toISOString(), bytes, files };
  try {
    fs.writeFileSync(path.join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  } catch (error) {
    return { ok: false, id, error: String(error?.message || error).slice(0, 160) };
  }
  return { ok: true, target: target.id, id, dir, label: index.label, bytes, count: files.length, skipped };
}

export function listSnapshots(targetId = null) {
  const ids = targetId ? [targetById(targetId).id] : TARGET_IDS;
  const rows = [];
  for (const id of ids) {
    for (const index of readIndexes(id)) {
      const missing = index.files.filter(file => !fs.existsSync(path.join(index.dir, file.name))).length;
      rows.push({
        id: index.id,
        target: index.target,
        label: index.label,
        at: index.at,
        bytes: index.bytes,
        files: index.files.length,
        intact: missing === 0,
        missing,
      });
    }
  }
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { snapshots: rows, count: rows.length };
}



function verifyOne(index) {
  const files = [];
  let bytes = 0;
  for (const file of Array.isArray(index.files) ? index.files : []) {
    const stored = path.join(index.dir, file.name);
    let content;
    try { content = fs.readFileSync(stored); } catch {
      files.push({ rel: file.rel, name: file.name, state: 'missing', reason: '快照文件缺失' });
      continue;
    }
    if (content.length !== file.size) {
      files.push({ rel: file.rel, name: file.name, state: 'corrupt', reason: `字节数不符（记 ${file.size}，实 ${content.length}）` });
      continue;
    }
    if (sha256(content) !== file.sha256) {
      files.push({ rel: file.rel, name: file.name, state: 'corrupt', reason: '哈希不符' });
      continue;
    }
    files.push({ rel: file.rel, name: file.name, state: 'ok', size: content.length, sha256: file.sha256 });
    bytes += content.length;
  }
  const missing = files.filter(item => item.state === 'missing').length;
  const corrupt = files.filter(item => item.state === 'corrupt').length;
  return {
    id: index.id,
    target: index.target,
    label: index.label || '',
    at: index.at,
    dir: index.dir,
    ok: files.length > 0 && missing === 0 && corrupt === 0,
    files: files.length,
    bytes,
    counts: { ok: files.length - missing - corrupt, missing, corrupt },
    details: files.filter(item => item.state !== 'ok'),
  };
}

function readVerifyLog() {
  try {
    const raw = JSON.parse(fs.readFileSync(VERIFY_LOG, 'utf8'));
    if (raw && Array.isArray(raw.entries)) return raw.entries.filter(item => item && typeof item === 'object');
  } catch { }
  return [];
}

function recordVerification(summary) {
  const entries = readVerifyLog();
  entries.push({
    at: summary.at,
    id: summary.id || null,
    target: summary.target || null,
    mode: summary.mode || 'one',
    ok: Boolean(summary.ok),
    checked: Number(summary.checked) || 0,
    broken: Number(summary.broken) || 0,
    missing: Number(summary.missing) || 0,
    corrupt: Number(summary.corrupt) || 0,
  });
  const kept = entries.slice(-VERIFY_KEEP);
  try {
    fs.mkdirSync(path.dirname(VERIFY_LOG), { recursive: true });
    const temp = `${VERIFY_LOG}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, `${JSON.stringify({ schema: 'saw-snapshot-verify/1', keep: VERIFY_KEEP, entries: kept }, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, VERIFY_LOG);
  } catch { }
  return kept.length;
}

export function verifySnapshot(id, opts = {}) {
  const wanted = String(id || '').trim();
  if (!wanted) throw new Error('缺少快照 id');
  const ids = opts.target ? [targetById(opts.target).id] : TARGET_IDS;
  let index = null;
  for (const targetId of ids) {
    index = readIndexes(targetId).find(item => item.id === wanted);
    if (index) break;
  }
  if (!index) throw new Error(`找不到快照：${wanted}（先 --snapshot list）`);
  const summary = { ...verifyOne(index), mode: 'one', checked: 1, broken: 0 };
  summary.broken = summary.ok ? 0 : 1;
  summary.at = new Date().toISOString();
  summary.recorded = recordVerification(summary);
  summary.hint = summary.ok ? '快照完整，可直接回滚。' : '快照已损坏，回滚会被拒绝；重新注入后再拍一份。';
  return summary;
}


export function verifySnapshots(opts = {}) {
  const ids = opts.target ? [targetById(opts.target).id] : TARGET_IDS;
  const results = [];
  for (const targetId of ids) {
    for (const index of readIndexes(targetId)) results.push(verifyOne(index));
  }
  const brokenRows = results.filter(item => !item.ok);
  const summary = {
    at: new Date().toISOString(),
    mode: 'all',
    target: opts.target || null,
    checked: results.length,
    broken: brokenRows.length,
    ok: brokenRows.length === 0,
    missing: results.reduce((sum, item) => sum + item.counts.missing, 0),
    corrupt: results.reduce((sum, item) => sum + item.counts.corrupt, 0),
    intact: results.length - brokenRows.length,
    brokenPoints: brokenRows.map(item => ({
      id: item.id,
      target: item.target,
      label: item.label,
      counts: item.counts,
      details: item.details,
    })),
  };
  summary.recorded = recordVerification(summary);
  return summary;
}

export function verifyHistory(limit = 10) {
  const num = Number(limit);
  const take = Number.isInteger(num) && num > 0 ? Math.min(num, VERIFY_KEEP) : 10;
  const entries = readVerifyLog();
  return {
    file: VERIFY_LOG,
    keep: VERIFY_KEEP,
    total: entries.length,
    items: entries.slice(-take).reverse(),
  };
}

export function rollbackSnapshot(id, opts = {}) {  const apply = Boolean(opts.apply);
  if (!id) throw new Error('缺少快照 id');
  const ids = opts.target ? [targetById(opts.target).id] : TARGET_IDS;
  let index = null;
  for (const targetId of ids) {
    index = readIndexes(targetId).find(item => item.id === id);
    if (index) break;
  }
  if (!index) throw new Error(`找不到快照：${id}（先 --snapshot list）`);

  const target = targetById(index.target);
  const map = absoluteMap(target);

  
  const corrupt = [];
  for (const file of index.files) {
    const stored = path.join(index.dir, file.name);
    let content;
    try { content = fs.readFileSync(stored); } catch { corrupt.push({ rel: file.rel, reason: '快照文件缺失' }); continue; }
    if (sha256(content) !== file.sha256) corrupt.push({ rel: file.rel, reason: '快照文件哈希不符' });
  }
  if (corrupt.length) {
    return {
      ok: false, id, target: target.id, dryRun: !apply, corrupt,
      hint: '快照已损坏，拒绝回滚；换一个快照或重新注入。',
    };
  }

  const stampNow = snapStamp();
  const restored = [];
  const failed = [];
  for (const file of index.files) {
    const abs = map.get(file.rel);
    if (!abs) { failed.push({ rel: file.rel, reason: '当前目标没有这个落点（版本或目标变了）' }); continue; }
    const content = fs.readFileSync(path.join(index.dir, file.name));
    const current = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
    const currentHash = current ? sha256(current) : null;
    const action = currentHash === file.sha256 ? 'unchanged' : (current ? 'overwrite' : 'create');
    if (!apply || action === 'unchanged') {
      restored.push({ rel: file.rel, action, sha256: file.sha256 });
      continue;
    }
    try {
      if (current) {
        
        const keep = path.join(path.dirname(abs), `${path.basename(abs)}.${stampNow}.pre-rollback.bak`);
        fs.copyFileSync(abs, keep);
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const temp = `${abs}.wbps-rollback.tmp`;
      fs.writeFileSync(temp, content, { mode: 0o600 });
      fs.renameSync(temp, abs);
      restored.push({ rel: file.rel, action, sha256: file.sha256 });
    } catch (error) {
      failed.push({ rel: file.rel, reason: String(error?.message || error).slice(0, 160) });
    }
  }

  return {
    ok: failed.length === 0,
    id,
    target: target.id,
    label: index.label,
    dryRun: !apply,
    created: index.at,
    restored,
    failed,
    changed: restored.filter(item => item.action !== 'unchanged').length,
    hint: apply ? '' : '演练结果：确认无误后带 --yes 再跑一次。',
  };
}
