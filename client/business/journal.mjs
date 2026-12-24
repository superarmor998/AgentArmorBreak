









import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';

const JOURNAL_FILE = path.join(STATE_DIR, 'write-journal.json');
const HISTORY_FILE = path.join(STATE_DIR, 'journal-history.json');
const MAX_ENTRIES = 64;
const MAX_HISTORY = 40;
const STALE_MS = 24 * 60 * 60 * 1000;

function shaFile(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
}

function emptyJournal() {
  return { schema: 'saw-write-journal/1', at: null, run: null, entries: [] };
}

function readJournal() {
  try {
    const raw = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8'));
    const entries = Array.isArray(raw && raw.entries) ? raw.entries : [];
    return {
      schema: 'saw-write-journal/1',
      at: raw && raw.at ? String(raw.at) : null,
      run: raw && raw.run ? String(raw.run) : null,
      entries: entries.filter(item => item && typeof item.file === 'string'),
    };
  } catch {
    return emptyJournal();
  }
}

function writeJournal(journal) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    if (!journal.entries.length) {
      fs.rmSync(JOURNAL_FILE, { force: true });
      return true;
    }
    const temp = `${JOURNAL_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, `${JSON.stringify(journal, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, JOURNAL_FILE);
    return true;
  } catch {
    
    return false;
  }
}

function newRunId() {
  return `${new Date().toISOString()}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
}

export function journalBegin({ file, rel, target, afterSha, snapshot, existed }) {
  const journal = readJournal();
  const run = journal.run || newRunId();
  const entries = journal.entries.filter(item => item.file !== file);
  entries.push({
    file,
    rel: rel || path.basename(file),
    target: target || null,
    afterSha: afterSha || null,
    snapshot: snapshot || null,
    existed: Boolean(existed),
    phase: 'writing',
    at: new Date().toISOString(),
  });
  const ok = writeJournal({ schema: 'saw-write-journal/1', at: new Date().toISOString(), run, entries: entries.slice(-MAX_ENTRIES) });
  return { ok, run, pending: entries.length };
}




function appendHistory(record) {
  let items = [];
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    items = Array.isArray(raw && raw.items) ? raw.items.filter(item => item && typeof item === 'object') : [];
  } catch { items = []; }
  items.push(record);
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const body = `${JSON.stringify({ schema: 'saw-journal-history/1', max: MAX_HISTORY, items: items.slice(-MAX_HISTORY) }, null, 2)}\n`;
    const temp = `${HISTORY_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, body, 'utf8');
    fs.renameSync(temp, HISTORY_FILE);
  } catch {
    
  }
}

export function journalHistory(limit = 20) {
  let items = [];
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    items = Array.isArray(raw && raw.items) ? raw.items.filter(item => item && typeof item === 'object') : [];
  } catch { items = []; }
  const num = Number(limit);
  const take = Number.isInteger(num) && num > 0 ? Math.min(num, MAX_HISTORY) : 20;
  return {
    schema: 'saw-journal-history/1',
    file: HISTORY_FILE,
    max: MAX_HISTORY,
    total: items.length,
    items: items.slice(-take).reverse(),
  };
}

export function journalFinish(file) {
  const journal = readJournal();
  const entries = journal.entries.filter(item => item.file !== file);
  if (entries.length === journal.entries.length) return { ok: true, pending: entries.length };
  const ok = writeJournal({ schema: 'saw-write-journal/1', at: new Date().toISOString(), run: journal.run, entries });
  return { ok, pending: entries.length };
}

export function journalState() {
  const journal = readJournal();
  let historyTotal = 0;
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    historyTotal = Array.isArray(raw && raw.items) ? raw.items.length : 0;
  } catch { historyTotal = 0; }
  return {
    schema: 'saw-write-journal/1',
    file: JOURNAL_FILE,
    present: journal.entries.length > 0,
    run: journal.run,
    at: journal.at,
    count: journal.entries.length,
    historyTotal,
    entries: journal.entries.map(item => ({
      rel: item.rel,
      target: item.target,
      phase: item.phase,
      at: item.at,
      hasSnapshot: Boolean(item.snapshot),
    })),
  };
}



export function recoverJournal({ dryRun = true } = {}) {
  const journal = readJournal();
  if (!journal.entries.length) {
    return { schema: 'saw-write-recovery/1', at: new Date().toISOString(), present: false, dryRun, counts: { total: 0, completed: 0, restored: 0, cleared: 0, unresolved: 0 }, items: [], remaining: 0, exitCode: 0 };
  }
  const items = [];
  const keep = [];
  for (const entry of journal.entries) {
    const current = shaFile(entry.file);
    const exists = current !== null;
    const stale = entry.at ? (Date.now() - new Date(entry.at).getTime() > STALE_MS) : true;
    if (entry.afterSha && current === entry.afterSha) {
      
      items.push({ rel: entry.rel, file: entry.file, action: 'completed', note: '现场哈希与日志一致，写入其实已完成' });
      continue;
    }
    if (!exists && !entry.existed) {
      items.push({ rel: entry.rel, file: entry.file, action: 'cleared', note: '文件本就不存在且当前也不存在，无需处理' });
      continue;
    }
    if (entry.snapshot && fs.existsSync(entry.snapshot)) {
      if (!dryRun) {
        try {
          fs.mkdirSync(path.dirname(entry.file), { recursive: true });
          fs.copyFileSync(entry.snapshot, entry.file);
        } catch (error) {
          keep.push(entry);
          items.push({ rel: entry.rel, file: entry.file, action: 'unresolved', note: `复原失败：${String(error && error.message ? error.message : error).slice(0, 120)}` });
          continue;
        }
      }
      items.push({ rel: entry.rel, file: entry.file, action: 'restored', note: dryRun ? '演练：会用写前快照复原' : '已用写前快照复原' });
      continue;
    }
    keep.push({ ...entry, phase: 'unresolved', stale });
    items.push({
      rel: entry.rel,
      file: entry.file,
      action: 'unresolved',
      note: entry.existed ? '没有写前快照，无法自动复原' : '新建文件的半成品且无快照',
    });
  }
  let remaining = journal.entries.length;
  if (!dryRun) {
    writeJournal({ schema: 'saw-write-journal/1', at: new Date().toISOString(), run: journal.run, entries: keep });
    remaining = keep.length;
  }
  const count = (action) => items.filter(item => item.action === action).length;
  const counts = {
    total: items.length,
    completed: count('completed'),
    restored: count('restored'),
    cleared: count('cleared'),
    unresolved: count('unresolved'),
  };
  const at = new Date().toISOString();
  
  if (!dryRun && items.length) {
    appendHistory({
      at,
      run: journal.run,
      counts,
      remaining,
      ok: counts.unresolved === 0,
      items: items.map(item => ({ rel: item.rel, action: item.action, note: String(item.note || '').slice(0, 120) })),
    });
  }
  return {
    schema: 'saw-write-recovery/1',
    at,
    present: true,
    dryRun,
    run: journal.run,
    counts,
    items,
    remaining,
    exitCode: counts.unresolved ? 2 : 0,
  };
}

export function formatRecovery(report) {
  if (!report.present) return '写入日志为空：上一轮注入完整收尾了。';
  const head = report.dryRun ? '写入日志有未收尾条目（演练，不改盘）：' : '写入日志有未收尾条目，已按快照复原：';
  const lines = [head];
  for (const item of report.items) {
    const mark = item.action === 'unresolved' ? '✗' : (item.action === 'completed' ? '=' : '✓');
    lines.push(`  ${mark} ${item.rel} — ${item.note}`);
  }
  if (report.counts.unresolved) lines.push(`结论：${report.counts.unresolved} 个文件无法自动复原，需要人看一眼（快照缺失或写入前本就没有副本）。`);
  else lines.push(report.dryRun ? '结论：可全部收尾，执行 --recover --yes 生效。' : '结论：本轮残留已收尾。');
  return lines.join('\n');
}
