





import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { passportState, resolveTargetFile } from './injector.mjs';

const ROOT = path.join(STATE_DIR, 'backups');
const SNAP_DIRNAME = 'snapshots';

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

export function rollbackSnapshot(id, opts = {}) {
  const apply = Boolean(opts.apply);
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
