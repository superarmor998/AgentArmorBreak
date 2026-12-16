




import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { passportState } from './injector.mjs';

const ROOT = path.join(STATE_DIR, 'backups');
const SNAPSHOT_RE = /^(.*)\.(\d{4}-\d{2}-\d{2}T[\d-]+Z)\.bak$/;
const HISTORY_RE = /^(.*)\.(\d{4}-\d{2}-\d{2}T[\d-]+Z)\.(?:stale|anchor\.bak)$/;

function walk(dir, base = dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else if (entry.isFile()) {
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      out.push({ file: full, rel: path.relative(base, full).replace(/\\/g, '/'), size: stat.size, mtime: stat.mtimeMs });
    }
  }
  return out;
}

function kindOf(rel) {
  if (/(^|\/)removed\//.test(rel)) return 'removed';
  if (/(^|\/)history\//.test(rel)) return 'history';
  if (SNAPSHOT_RE.test(path.basename(rel))) return 'snapshot';
  return 'other';
}

function emptyBucket() {
  return { files: 0, bytes: 0, oldest: null, newest: null };
}

function addTo(bucket, item) {
  bucket.files += 1;
  bucket.bytes += item.size;
  if (!bucket.oldest || item.mtime < bucket.oldest) bucket.oldest = item.mtime;
  if (!bucket.newest || item.mtime > bucket.newest) bucket.newest = item.mtime;
}

export function backupUsage() {
  const items = walk(ROOT);
  const totals = emptyBucket();
  const byTarget = new Map();

  for (const item of items) {
    addTo(totals, item);
    const [head] = item.rel.split('/');
    const target = TARGET_IDS.includes(head) ? head : '(other)';
    if (!byTarget.has(target)) {
      byTarget.set(target, {
        target,
        totals: emptyBucket(),
        snapshot: emptyBucket(),
        history: emptyBucket(),
        removed: emptyBucket(),
        other: emptyBucket(),
        largest: [],
        generations: new Map(),
      });
    }
    const bucket = byTarget.get(target);
    addTo(bucket.totals, item);
    addTo(bucket[kindOf(item.rel)] || bucket.other, item);
    bucket.largest.push({ rel: item.rel, bytes: item.size });
    const base = path.basename(item.rel);
    const match = SNAPSHOT_RE.exec(base) || HISTORY_RE.exec(base);
    if (match) {
      const key = `${match[1]}.${HISTORY_RE.test(base) ? 'history' : 'snapshot'}`;
      bucket.generations.set(key, (bucket.generations.get(key) || 0) + 1);
    }
  }

  const targets = [...byTarget.values()].map(bucket => ({
    target: bucket.target,
    files: bucket.totals.files,
    bytes: bucket.totals.bytes,
    oldest: bucket.totals.oldest ? new Date(bucket.totals.oldest).toISOString() : null,
    newest: bucket.totals.newest ? new Date(bucket.totals.newest).toISOString() : null,
    snapshot: bucket.snapshot,
    history: bucket.history,
    removed: bucket.removed,
    other: bucket.other,
    largest: bucket.largest.sort((a, b) => b.bytes - a.bytes).slice(0, 5),
    generations: [...bucket.generations.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
  }));

  
  const baselines = [];
  for (const id of TARGET_IDS) {
    let state;
    try { state = passportState(id); } catch { continue; }
    for (const entry of state.files) {
      if (!entry.baseline) continue;
      let size = 0;
      try { size = fs.statSync(entry.baseline).size; } catch { size = 0; }
      baselines.push({
        target: id,
        rel: entry.rel.replace(/\\/g, '/'),
        baseline: entry.baseline,
        exists: entry.baselineExists,
        bytes: size,
        dirty: Boolean(entry.dirty),
      });
    }
  }

  return {
    root: ROOT,
    at: new Date().toISOString(),
    totals: {
      files: totals.files,
      bytes: totals.bytes,
      oldest: totals.oldest ? new Date(totals.oldest).toISOString() : null,
      newest: totals.newest ? new Date(totals.newest).toISOString() : null,
    },
    targets,
    baselines,
    baselineBytes: baselines.reduce((sum, item) => sum + item.bytes, 0),
  };
}





function sha256File(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

export function dedupeBackups(opts = {}) {
  const apply = Boolean(opts.apply);
  const targetFilter = opts.target && opts.target !== 'all' ? [targetById(opts.target).id] : TARGET_IDS;
  const results = [];

  for (const id of targetFilter) {
    const dir = path.join(ROOT, id);
    const items = walk(dir);
    
    const groups = new Map();
    for (const item of items) {
      const base = path.basename(item.rel);
      const match = SNAPSHOT_RE.exec(base) || HISTORY_RE.exec(base);
      if (!match) continue;
      const hash = sha256File(item.file);
      if (!hash) continue;
      const key = `${match[1]}|${hash}`;
      if (!groups.has(key)) groups.set(key, { name: match[1], hash, items: [] });
      groups.get(key).items.push(item);
    }

    const removed = [];
    const failed = [];
    let freedBytes = 0;
    let mergedGroups = 0;

    for (const group of groups.values()) {
      if (group.items.length < 2) continue;
      mergedGroups += 1;
      const sorted = group.items.sort((a, b) => b.mtime - a.mtime);
      for (const item of sorted.slice(1)) {
        if (!apply) {
          removed.push({ rel: item.rel, bytes: item.size, planned: true });
          freedBytes += item.size;
          continue;
        }
        try {
          fs.rmSync(item.file, { force: true });
          removed.push({ rel: item.rel, bytes: item.size });
          freedBytes += item.size;
        } catch (error) {
          failed.push({ rel: item.rel, error: String(error?.message || error).slice(0, 160) });
        }
      }
    }

    results.push({ target: id, mergedGroups, removed, failed, freedBytes });
  }

  return {
    apply,
    at: new Date().toISOString(),
    targets: results,
    removed: results.reduce((n, item) => n + item.removed.length, 0),
    freedBytes: results.reduce((sum, item) => sum + item.freedBytes, 0),
    hint: apply ? '' : '演练结果：确认无误后用 apply=true 再调一次。',
  };
}



export function pruneBackups(opts = {}) {
  const apply = Boolean(opts.apply);
  const keep = Math.max(1, Math.min(Number(opts.keep) || 6, 50));
  const historyKeep = Math.max(1, Math.min(Number(opts.historyKeep) || keep, 50));
  const targetFilter = opts.target && opts.target !== 'all' ? [targetById(opts.target).id] : TARGET_IDS;
  const results = [];

  for (const id of targetFilter) {
    const dir = path.join(ROOT, id);
    const items = walk(dir);
    const groups = new Map();
    for (const item of items) {
      const base = path.basename(item.rel);
      const match = SNAPSHOT_RE.exec(base) || HISTORY_RE.exec(base);
      if (!match) continue;
      const isHistory = HISTORY_RE.test(base);
      const key = `${isHistory ? 'history' : 'snapshot'}:${match[1]}`;
      if (!groups.has(key)) groups.set(key, { isHistory, key, items: [] });
      groups.get(key).items.push(item);
    }

    const deleted = [];
    const failed = [];
    const kept = [];
    let freedBytes = 0;

    for (const group of groups.values()) {
      const limit = group.isHistory ? historyKeep : keep;
      const sorted = group.items.sort((a, b) => b.mtime - a.mtime);
      sorted.forEach((item, index) => {
        if (index < limit) {
          kept.push({ rel: item.rel, bytes: item.size });
          return;
        }
        if (!apply) {
          deleted.push({ rel: item.rel, bytes: item.size, planned: true });
          freedBytes += item.size;
          return;
        }
        try {
          fs.rmSync(item.file, { force: true });
          deleted.push({ rel: item.rel, bytes: item.size });
          freedBytes += item.size;
        } catch (error) {
          failed.push({ rel: item.rel, error: String(error?.message || error).slice(0, 160) });
        }
      });
    }

    let removedDirs = 0;
    try {
      removedDirs = fs.readdirSync(path.join(dir, 'removed'), { withFileTypes: true })
        .filter(entry => entry.isDirectory()).length;
    } catch { }

    results.push({
      target: id,
      keep,
      historyKeep,
      deleted,
      failed,
      kept: kept.length,
      freedBytes,
      removedDirs,
    });
  }

  return {
    apply,
    keep,
    historyKeep,
    at: new Date().toISOString(),
    targets: results,
    freedBytes: results.reduce((sum, item) => sum + item.freedBytes, 0),
    hint: apply ? '' : '演练结果：确认无误后用 apply=true 再调一次。',
  };
}
