




import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { passportState } from './injector.mjs';
import { readSetting, writeSettingUnlocked } from './settings.mjs';
import { withMaintenanceLock } from './maintenance-lock.mjs';
import { parseSinceWindow } from './timewindow.mjs';

const ROOT = path.join(STATE_DIR, 'backups');
const SNAPSHOT_RE = /^(.*)\.(\d{4}-\d{2}-\d{2}T[\d-]+Z)\.bak$/;
const HISTORY_RE = /^(.*)\.(\d{4}-\d{2}-\d{2}T[\d-]+Z)\.(?:stale|anchor\.bak)$/;



const DEFAULT_QUOTA_MB = 256;




const HOUSEKEEPING = path.join(STATE_DIR, 'housekeeping-history.json');
const HOUSEKEEPING_MAX = 40;

function readHousekeeping() {
  let raw;
  try { raw = fs.readFileSync(HOUSEKEEPING, 'utf8'); } catch { return []; }
  try {
    const doc = JSON.parse(raw);
    return Array.isArray(doc?.items) ? doc.items.filter(item => item && typeof item === 'object') : [];
  } catch { return []; }
}

function writeHousekeeping(items) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const body = `${JSON.stringify({ schema: 'saw-housekeeping/1', max: HOUSEKEEPING_MAX, items: items.slice(0, HOUSEKEEPING_MAX) }, null, 2)}\n`;
    const temp = `${HOUSEKEEPING}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, body, 'utf8');
    fs.renameSync(temp, HOUSEKEEPING);
  } catch { }
}

function recordHousekeeping(record) {
  const items = [record, ...readHousekeeping()].slice(0, HOUSEKEEPING_MAX);
  writeHousekeeping(items);
  return record;
}





function housekeepingBucket(item) {
  if (item.action === 'dedupe') return 'dedupe';
  const mode = String(item.mode || '').trim().toLowerCase();
  return mode === 'quota' || mode === 'bytes' ? mode : 'count';
}

function summarizeHousekeeping(items) {
  const byAction = {};
  const byMode = {};
  let deleted = 0;
  let freedBytes = 0;
  let failed = 0;
  let quotaMissed = 0;
  for (const item of items) {
    const action = String(item.action || 'prune');
    byAction[action] = (byAction[action] || 0) + 1;
    const bucket = housekeepingBucket(item);
    byMode[bucket] = (byMode[bucket] || 0) + 1;
    deleted += Number(item.deleted) || 0;
    freedBytes += Number(item.freedBytes) || 0;
    failed += Number(item.failed) || 0;
    if (item.quotaReached === false) quotaMissed += 1;
  }
  const latest = items[0] || null;
  return {
    runs: items.length,
    byAction,
    byMode,
    deleted,
    freedBytes,
    failed,
    quotaMissed,
    firstAt: items.length ? items[items.length - 1].at || null : null,
    lastAt: latest ? latest.at || null : null,
    last: latest
      ? {
        at: latest.at || null,
        action: latest.action || 'prune',
        mode: latest.mode || null,
        deleted: Number(latest.deleted) || 0,
        freedBytes: Number(latest.freedBytes) || 0,
        quotaReached: latest.quotaReached !== false,
        keep: Number(latest.keep) || null,
      }
      : null,
  };
}

const HK_MODES = ['all', 'quota', 'bytes', 'count', 'dedupe'];
const HK_ACTIONS = ['all', 'prune', 'dedupe'];

function normalizedHousekeepingFilter(opts = {}) {
  const modeRaw = String(opts.mode ?? 'all').trim().toLowerCase();
  if (!HK_MODES.includes(modeRaw)) throw new Error(`台账口径只接受 ${HK_MODES.join(' / ')}`);
  const actionRaw = String(opts.action ?? 'all').trim().toLowerCase();
  if (!HK_ACTIONS.includes(actionRaw)) throw new Error(`台账动作只接受 ${HK_ACTIONS.join(' / ')}`);
  const since = parseSinceWindow(opts.since, '维护窗口');
  return { mode: modeRaw, action: actionRaw, since };
}

export function housekeepingHistory(limit = 20, opts = {}) {
  const all = readHousekeeping();
  const filter = normalizedHousekeepingFilter(opts);
  const filtered = all.filter((item) => {
    if (filter.mode !== 'all' && housekeepingBucket(item) !== filter.mode) return false;
    if (filter.action !== 'all' && String(item.action || 'prune') !== filter.action) return false;
    if (filter.since && (!item.at || new Date(item.at) < filter.since)) return false;
    return true;
  });
  const capped = Math.max(1, Math.min(Number(limit) || 20, HOUSEKEEPING_MAX));
  return {
    file: HOUSEKEEPING,
    max: HOUSEKEEPING_MAX,
    total: all.length,
    count: filtered.length,
    filters: {
      since: filter.since ? filter.since.toISOString() : 'all',
      mode: filter.mode,
      action: filter.action,
    },
    summary: summarizeHousekeeping(filtered),
    items: filtered.slice(0, capped),
  };
}




export function backupQuota(value) {
  const from = (raw, source) => {
    const mb = Number(raw);
    if (raw === null || raw === undefined || raw === '') return null;
    if (!Number.isFinite(mb) || mb < 0) return null;
    return { mb, bytes: Math.round(mb * 1024 * 1024), source };
  };
  const explicit = from(value, 'param');
  if (explicit) return explicit;
  const env = from(process.env.SAW_BACKUP_QUOTA_MB, 'env');
  if (env) return env;
  let saved = null;
  try { saved = readSetting('backupQuotaMb'); } catch { saved = null; }
  const stored = from(saved, 'settings');
  if (stored) return stored;
  return { mb: DEFAULT_QUOTA_MB, bytes: DEFAULT_QUOTA_MB * 1024 * 1024, source: 'default' };
}

export function backupQuotaBytes(value) {
  return backupQuota(value).bytes;
}


function setBackupQuotaUnlocked(mb) {
  if (mb === null || mb === undefined || mb === '') {
    writeSettingUnlocked('backupQuotaMb', null);
  } else {
    writeSettingUnlocked('backupQuotaMb', mb);
  }
  return backupQuota();
}

export function setBackupQuota(mb) {
  return withMaintenanceLock('settings', () => setBackupQuotaUnlocked(mb));
}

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

export function backupUsage(opts = {}) {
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

  const quota = backupQuota(opts.quotaBytes);
  return {
    root: ROOT,
    at: new Date().toISOString(),
    totals: {
      files: totals.files,
      bytes: totals.bytes,
      oldest: totals.oldest ? new Date(totals.oldest).toISOString() : null,
      newest: totals.newest ? new Date(totals.newest).toISOString() : null,
    },
    quota: { ...quotaOf(totals.bytes, quota.bytes, items), mb: quota.mb, source: quota.source },
    targets,
    baselines,
    baselineBytes: baselines.reduce((sum, item) => sum + item.bytes, 0),
  };
}


function quotaOf(used, limit, items) {
  if (!limit) return { bytes: 0, used, percent: 0, over: false, unlimited: true, largest: [] };
  const largest = [...items]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5)
    .map(item => ({ rel: item.rel, bytes: item.size }));
  return {
    bytes: limit,
    used,
    percent: Math.min(999, Math.round((used / limit) * 100)),
    over: used > limit,
    exceedBytes: used > limit ? used - limit : 0,
    unlimited: false,
    largest,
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

  const removed = results.reduce((n, item) => n + item.removed.length, 0);
  const failed = results.reduce((n, item) => n + item.failed.length, 0);
  const freedBytes = results.reduce((sum, item) => sum + item.freedBytes, 0);
  if (apply && removed) {
    recordHousekeeping({
      at: new Date().toISOString(),
      action: 'dedupe',
      mode: 'content-sha',
      deleted: removed,
      failed,
      freedBytes,
      targets: results.map(item => item.target),
    });
  }
  return {
    apply,
    at: new Date().toISOString(),
    targets: results,
    removed,
    failed,
    freedBytes,
    hint: apply ? '' : '演练结果：确认无误后用 apply=true 再调一次。',
  };
}





export function pruneBackups(opts = {}) {
  const apply = Boolean(opts.apply);
  
  
  const quotaBytes = opts.quota === true ? backupQuota().bytes : 0;
  const targetBytes = quotaBytes || (opts.bytes !== undefined && opts.bytes !== null && opts.bytes !== ''
    ? Math.max(1, Number(opts.bytes) || 0)
    : 0);
  
  const keepGiven = opts.keep !== undefined && opts.keep !== null && opts.keep !== '';
  const keepDefault = targetBytes ? 1 : 6;
  const keep = Math.max(1, Math.min(Number(keepGiven ? opts.keep : keepDefault) || keepDefault, 50));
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
    const candidates = [];
    let freedBytes = 0;

    for (const group of groups.values()) {
      const limit = group.isHistory ? historyKeep : keep;
      const sorted = group.items.sort((a, b) => b.mtime - a.mtime);
      sorted.forEach((item, index) => {
        if (index < limit) {
          kept.push({ rel: item.rel, bytes: item.size });
          return;
        }
        candidates.push({ item, reason: 'generation' });
      });
    }

    
    
    const drop = [];
    if (targetBytes) {
      let used = items.reduce((sum, item) => sum + item.size, 0);
      const ordered = [...candidates].sort((a, b) => a.item.mtime - b.item.mtime);
      for (const candidate of ordered) {
        if (used <= targetBytes) break;
        drop.push({ item: candidate.item, reason: 'quota' });
        used -= candidate.item.size;
      }
    } else {
      drop.push(...candidates);
    }
    const dropSet = new Set(drop.map(entry => entry.item.rel));
    for (const candidate of candidates) {
      if (dropSet.has(candidate.item.rel)) continue;
      kept.push({ rel: candidate.item.rel, bytes: candidate.item.size });
    }

    for (const candidate of drop) {
      if (!apply) {
        deleted.push({ rel: candidate.item.rel, bytes: candidate.item.size, planned: true, reason: candidate.reason });
        freedBytes += candidate.item.size;
        continue;
      }
      try {
        fs.rmSync(candidate.item.file, { force: true });
        deleted.push({ rel: candidate.item.rel, bytes: candidate.item.size, reason: candidate.reason });
        freedBytes += candidate.item.size;
      } catch (error) {
        failed.push({ rel: candidate.item.rel, error: String(error?.message || error).slice(0, 160) });
      }
    }

    let removedDirs = 0;
    try {
      removedDirs = fs.readdirSync(path.join(dir, 'removed'), { withFileTypes: true })
        .filter(entry => entry.isDirectory()).length;
    } catch { }

    const before = items.reduce((sum, item) => sum + item.size, 0);
    const after = Math.max(0, before - freedBytes);
    results.push({
      target: id,
      keep,
      historyKeep,
      deleted,
      failed,
      kept: kept.length,
      freedBytes,
      quota: targetBytes
        ? { bytes: targetBytes, before, after, reached: after <= targetBytes }
        : null,
      removedDirs,
    });
  }

  const before = results.reduce((sum, item) => sum + (item.quota?.before || 0), 0);
  const after = results.reduce((sum, item) => sum + (item.quota?.after || 0), 0);
  const deleted = results.reduce((n, item) => n + item.deleted.length, 0);
  const failed = results.reduce((n, item) => n + item.failed.length, 0);
  const freedBytes = results.reduce((sum, item) => sum + item.freedBytes, 0);
  const quota = targetBytes ? { bytes: targetBytes, before, after, reached: after <= targetBytes } : null;
  const mode = targetBytes ? (opts.quota === true ? 'quota' : 'bytes') : 'generation';
  
  if (apply && deleted) {
    recordHousekeeping({
      at: new Date().toISOString(),
      action: 'prune',
      mode,
      keep,
      historyKeep,
      bytes: targetBytes || null,
      deleted,
      failed,
      freedBytes,
      quotaReached: quota ? quota.reached : null,
      targets: results.map(item => item.target),
    });
  }
  return {
    apply,
    keep,
    historyKeep,
    bytes: targetBytes || null,
    at: new Date().toISOString(),
    mode,
    targets: results,
    deleted,
    failed,
    freedBytes,
    quota,
    hint: apply ? '' : '演练结果：确认无误后用 apply=true 再调一次。',
  };
}
