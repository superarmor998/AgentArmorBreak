











import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { purgeResidue } from './residue.mjs';
import { pruneBackups, dedupeBackups } from './backups.mjs';
import { cleanSecretSpill } from './secretcheck.mjs';

const ROOT = path.join(STATE_DIR, 'backups');
const SNAP_DIRNAME = 'snapshots';


export const CLEANUP_KINDS = ['residue', 'backups', 'snapshots', 'secret'];

function snapshotRoot(targetId) {
  return path.join(ROOT, targetId, SNAP_DIRNAME);
}


function readSnapshotDirs(targetId) {
  const base = snapshotRoot(targetId);
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return []; }
  const rows = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let at = '';
    let bytes = 0;
    try {
      const index = JSON.parse(fs.readFileSync(path.join(base, entry.name, 'index.json'), 'utf8'));
      at = index.at || '';
      bytes = index.bytes || 0;
    } catch { }
    rows.push({ id: entry.name, dir: path.join(base, entry.name), at, bytes });
  }
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}



function pruneSnapshots(opts = {}) {
  const apply = Boolean(opts.apply);
  const keep = Math.max(1, Math.min(Number(opts.keep) || 6, 50));
  const ids = opts.target && opts.target !== 'all' ? [targetById(opts.target).id] : TARGET_IDS;
  const results = [];
  let freedBytes = 0;
  let deletedCount = 0;

  for (const id of ids) {
    const rows = readSnapshotDirs(id);
    const keepRows = rows.slice(0, keep);
    const dropRows = rows.slice(keep);
    const deleted = [];
    const failed = [];
    const kept = keepRows.map(row => ({ id: row.id, at: row.at, bytes: row.bytes }));

    for (const row of dropRows) {
      if (!apply) {
        deleted.push({ id: row.id, at: row.at, bytes: row.bytes, planned: true });
        freedBytes += row.bytes;
        continue;
      }
      try {
        
        
        const files = walkFiles(row.dir);
        for (const file of files) {
          try { fs.rmSync(file, { force: true }); } catch { }
        }
        removeDirsBottomUp(row.dir);
        deleted.push({ id: row.id, at: row.at, bytes: row.bytes });
        freedBytes += row.bytes;
        deletedCount += 1;
      } catch (error) {
        failed.push({ id: row.id, error: String(error?.message || error).slice(0, 160) });
      }
    }

    results.push({ target: id, keep, kept, deleted, failed });
  }

  return {
    apply,
    keep,
    at: new Date().toISOString(),
    targets: results,
    deleted: deletedCount,
    freedBytes,
    hint: apply ? '' : '演练结果：确认无误后带 --yes 再跑一次。',
  };
}

function walkFiles(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function removeDirsBottomUp(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.isDirectory()) removeDirsBottomUp(path.join(dir, entry.name));
  }
  try { fs.rmdirSync(dir); } catch { }
}



export function cleanup(opts = {}) {
  const apply = Boolean(opts.apply);
  const kinds = Array.isArray(opts.kinds) && opts.kinds.length
    ? opts.kinds.filter(kind => CLEANUP_KINDS.includes(kind))
    : [...CLEANUP_KINDS];
  const target = opts.target && opts.target !== 'all' ? opts.target : 'all';

  const report = {
    apply,
    kinds,
    target,
    at: new Date().toISOString(),
    steps: {},
    totals: { freedBytes: 0, deleted: 0, failed: 0 },
  };

  if (kinds.includes('residue')) {
    try {
      const r = purgeResidue({ target, apply });
      report.steps.residue = {
        ok: r.failed.length === 0,
        purged: r.purged,
        skipped: r.skipped,
        failed: r.failed,
        freedBytes: r.freedBytes,
      };
      report.totals.freedBytes += r.freedBytes;
      report.totals.deleted += r.purged.filter(item => !item.planned).length;
      report.totals.failed += r.failed.length;
    } catch (error) {
      report.steps.residue = { ok: false, error: String(error?.message || error).slice(0, 160) };
      report.totals.failed += 1;
    }
  }

  if (kinds.includes('backups')) {
    try {
      const pruned = pruneBackups({ target, apply, keep: opts.keep });
      const deduped = dedupeBackups({ target, apply });
      report.steps.backups = {
        ok: pruned.targets.every(item => item.failed.length === 0) && deduped.targets.every(item => item.failed.length === 0),
        pruned,
        deduped,
        freedBytes: pruned.freedBytes + deduped.freedBytes,
      };
      report.totals.freedBytes += pruned.freedBytes + deduped.freedBytes;
      report.totals.deleted += pruned.targets.reduce((n, item) => n + item.deleted.filter(d => !d.planned).length, 0)
        + deduped.targets.reduce((n, item) => n + item.removed.filter(d => !d.planned).length, 0);
      report.totals.failed += pruned.targets.reduce((n, item) => n + item.failed.length, 0)
        + deduped.targets.reduce((n, item) => n + item.failed.length, 0);
    } catch (error) {
      report.steps.backups = { ok: false, error: String(error?.message || error).slice(0, 160) };
      report.totals.failed += 1;
    }
  }

  if (kinds.includes('snapshots')) {
    try {
      const s = pruneSnapshots({ target, apply, keep: opts.keep });
      report.steps.snapshots = {
        ok: s.targets.every(item => item.failed.length === 0),
        pruned: s,
      };
      report.totals.freedBytes += s.freedBytes;
      report.totals.deleted += s.deleted;
      report.totals.failed += s.targets.reduce((n, item) => n + item.failed.length, 0);
    } catch (error) {
      report.steps.snapshots = { ok: false, error: String(error?.message || error).slice(0, 160) };
      report.totals.failed += 1;
    }
  }

  if (kinds.includes('secret')) {
    try {
      const c = cleanSecretSpill({ apply });
      report.steps.secret = {
        ok: !(c.failed && c.failed.length),
        cleaned: c,
      };
      report.totals.failed += (c.failed && c.failed.length) || 0;
    } catch (error) {
      report.steps.secret = { ok: false, error: String(error?.message || error).slice(0, 160) };
      report.totals.failed += 1;
    }
  }

  report.exitCode = report.totals.failed === 0 ? 0 : 1;
  report.hint = apply ? '' : '演练结果：确认无误后带 --yes 再跑一次才真正清理。';
  return report;
}


export function cleanupPreview(opts = {}) {
  return cleanup({ ...opts, apply: false });
}
