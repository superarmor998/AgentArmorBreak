







import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';

const DIR = path.join(STATE_DIR, 'manifest');
const FILE = path.join(DIR, 'rewrites.jsonl');
const MAX_LINES = 5000;
const KEEP_LINES = 3000;

function ensure() {
  fs.mkdirSync(DIR, { recursive: true });
}


function rotateIfNeeded() {
  try {
    const stat = fs.statSync(FILE);
    if (stat.size < 2 * 1024 * 1024) return;
    const lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
    if (lines.length <= MAX_LINES) return;
    const kept = lines.slice(-KEEP_LINES);
    const temp = `${FILE}.tmp-${process.pid}`;
    fs.writeFileSync(temp, `${kept.join('\n')}\n`, 'utf8');
    fs.renameSync(temp, FILE);
  } catch { }
}

export function recordRewrite(entry) {
  try {
    ensure();
    const row = {
      at: new Date().toISOString(),
      op: entry.op || 'inject',
      target: entry.target || 'wb',
      layer: entry.layer || null,
      file: entry.file || null,
      bytes: Number.isFinite(entry.bytes) ? entry.bytes : null,
      sha256Before: entry.sha256Before || null,
      sha256After: entry.sha256After || null,
      verified: entry.verified === undefined ? null : Boolean(entry.verified),
      dryRun: Boolean(entry.dryRun),
      note: entry.note || '',
    };
    fs.appendFileSync(FILE, `${JSON.stringify(row)}\n`, 'utf8');
    rotateIfNeeded();
    return row;
  } catch {
    
    return null;
  }
}

export function manifestList(limit = 100) {
  const max = Math.max(1, Math.min(Number(limit) || 100, 2000));
  try {
    const lines = fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-max).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean).reverse();
  } catch {
    return [];
  }
}

export function manifestStats() {
  const all = manifestList(2000);
  const byOp = {};
  const byTarget = {};
  const byFile = new Map();
  let dryRuns = 0;

  for (const row of all) {
    byOp[row.op] = (byOp[row.op] || 0) + 1;
    byTarget[row.target] = (byTarget[row.target] || 0) + 1;
    if (row.dryRun) dryRuns += 1;
    if (!row.file) continue;
    const prev = byFile.get(row.file) || { file: row.file, count: 0, lastAt: null, lastOp: null };
    prev.count += 1;
    if (!prev.lastAt || row.at > prev.lastAt) {
      prev.lastAt = row.at;
      prev.lastOp = row.op;
    }
    byFile.set(row.file, prev);
  }

  return {
    at: new Date().toISOString(),
    file: FILE,
    total: all.length,
    dryRuns,
    byOp,
    byTarget,
    files: [...byFile.values()].sort((a, b) => b.count - a.count).slice(0, 50),
    oldest: all.length ? all[all.length - 1].at : null,
    newest: all.length ? all[0].at : null,
  };
}
