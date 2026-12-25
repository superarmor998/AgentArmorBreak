import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VERSION } from './config.mjs';
import { configHistory } from './configbundle.mjs';
import { packHistory, packTransactions } from './packs.mjs';
import { acceptanceHistory } from './acceptance.mjs';
import { TARGET_IDS } from './targets.mjs';
import { listSnapshots, verifyHistory as snapshotVerifyHistory } from './snapshots.mjs';
import { structCheckHistory } from './structcheck.mjs';
import { journalHistory } from './journal.mjs';
import { housekeepingHistory } from './backups.mjs';
import { hostConfigHistory } from './hostcfg.mjs';

const SOURCES = ['config', 'pack', 'transaction', 'acceptance', 'snapshot', 'struct', 'journal', 'housekeeping', 'hostcfg'];

function normalizedSource(value) {
  const source = String(value || 'all').toLowerCase();
  if (!['all', ...SOURCES].includes(source)) throw new Error(`审计来源只接受 ${['all', ...SOURCES].join(' / ')}`);
  return source;
}

function normalizedOk(value) {
  if (value === undefined || value === null || value === '') return null;
  if (value === true || value === 'true' || value === 'ok' || value === 'success') return true;
  if (value === false || value === 'false' || value === 'failed') return false;
  throw new Error('审计结果只接受 ok / failed');
}

function normalizedLimit(value) {
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 200) throw new Error('审计条数需为 1..200 的整数');
  return num;
}



const FORMATS = ['json', 'jsonl', 'csv'];
const CSV_COLUMNS = ['at', 'source', 'ok', 'action', 'pack', 'target', 'sha256', 'unresolved', 'summary'];

function normalizedFormat(value) {
  const format = String(value || 'json').trim().toLowerCase();
  if (!FORMATS.includes(format)) throw new Error(`审计导出格式只接受 ${FORMATS.join(' / ')}`);
  return format;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsvRows(rows) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const row of rows) lines.push(CSV_COLUMNS.map(key => csvCell(row[key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}



function buildSummary(rows) {
  const buckets = new Map();
  let ok = 0;
  let failed = 0;
  let unknown = 0;
  let from = null;
  let to = null;
  for (const row of rows) {
    const source = String(row.source || 'unknown');
    const slot = buckets.get(source) || { source, total: 0, ok: 0, failed: 0, unknown: 0, latestAt: null };
    slot.total += 1;
    if (row.ok === true) { slot.ok += 1; ok += 1; } else if (row.ok === false) { slot.failed += 1; failed += 1; } else { slot.unknown += 1; unknown += 1; }
    const at = row.at ? String(row.at) : '';
    if (at) {
      if (!slot.latestAt || at > slot.latestAt) slot.latestAt = at;
      if (!from || at < from) from = at;
      if (!to || at > to) to = at;
    }
    buckets.set(source, slot);
  }
  const bySource = [...buckets.values()].sort((a, b) => b.total - a.total || a.source.localeCompare(b.source));
  return {
    total: rows.length,
    byResult: { ok, failed, unknown },
    bySource,
    span: { from, to },
    
    failing: bySource.filter(item => item.failed > 0).map(item => item.source),
  };
}

function normalizedPack(value) {
  const pack = String(value ?? '').trim();
  if (!pack) return null;
  if (pack.length > 64) throw new Error('审计包筛选最多 64 个字符');
  return pack;
}

function normalizedTarget(value) {
  const target = String(value ?? '').trim().toLowerCase();
  if (!target) return null;
  if (!TARGET_IDS.includes(target)) throw new Error(`审计目标只接受 ${TARGET_IDS.join(' / ')}`);
  return target;
}



function normalizedSince(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === 'all') return null;
  const rel = /^(\d+)([mhd])$/i.exec(raw);
  if (rel) {
    const unit = { m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 }[rel[2].toLowerCase()];
    const ms = Number(rel[1]) * unit;
    if (!Number.isFinite(ms) || ms <= 0) throw new Error('审计窗口需为正数，例如 30m / 12h / 7d');
    return new Date(Date.now() - ms);
  }
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) throw new Error('审计窗口只接受 30m / 12h / 7d 或 ISO 时间');
  return at;
}


function recoveryPointSummary() {
  const snaps = listSnapshots();
  const broken = snaps.snapshots.filter(item => !item.intact).length;
  const latest = snaps.snapshots[0] || null;
  return {
    count: snaps.count,
    intact: snaps.count - broken,
    broken,
    latest: latest ? { id: latest.id, target: latest.target, label: latest.label, at: latest.at } : null,
  };
}

function event(source, item) {
  const ok = typeof item.ok === 'boolean' ? item.ok : null;
  return {
    source,
    at: item.at || item.startedAt || null,
    
    ok: source === 'housekeeping' ? (Number(item.failed) > 0 ? false : true) : ok,
    action: item.action || source,
    pack: item.pack || item.id || null,
    target: item.target || (Array.isArray(item.targets) && item.targets.length === 1 ? item.targets[0] : null),
    sha256: item.sha256 || null,
    summary: source === 'config'
      ? `应用 ${item.appliedCount || 0} 段，${item.diffCount || 0} 处变更，${item.failedCount || 0} 段失败`
      : source === 'snapshot'
        ? `校验 ${item.checked || 0} 个快照，${item.broken || 0} 个损坏${item.mode === 'one' ? '（单点）' : ''}`
          : source === 'struct'
            ? `体检 ${item.files || 0} 个文件，${item.broken || 0} 个不合格${item.codes?.length ? `（${item.codes.join('，')}）` : ''}`
            : source === 'journal'
              ? `收尾 ${item.counts?.total || 0} 个未完成写入：复原 ${item.counts?.restored || 0}，已完成 ${item.counts?.completed || 0}，无法复原 ${item.counts?.unresolved || 0}${item.remaining ? `，仍待处理 ${item.remaining}` : ''}`
              : source === 'hostcfg'
                ? `还原 ${Array.isArray(item.changed) ? item.changed.length : 0} 项宿主配置`
                  + `${Array.isArray(item.changed) && item.changed.length ? '：' + item.changed.slice(0, 3).map(one => `${one.id} ${one.from} → ${one.to}`).join('，') : ''}`
              : source === 'housekeeping'
                ? `${item.action === 'dedupe' ? '合并重复备份' : '按' + (item.mode === 'quota' ? '配额' : item.mode === 'bytes' ? '字节' : '代数') + '清理'} `
                  + `${item.deleted || 0} 项，释放 ${((item.freedBytes || 0) / 1024 / 1024).toFixed(1)} MB`
                  + `${item.failed ? `，${item.failed} 项失败` : ''}`
                  + `${item.quotaReached === false ? '，未压到配额内' : ''}`
                : (item.error || item.hint || (source === 'acceptance' ? `验收 ${item.passed || 0}/${item.total || 0} 步` : `${item.before || '—'} → ${item.after || '—'}`)),
    unresolved: source === 'transaction' && item.ok === false && Array.isArray(item.failed) && item.failed.length > 0,
  };
}

export function auditView(opts = {}) {
  const source = normalizedSource(opts.source);
  const ok = normalizedOk(opts.ok);
  const pack = normalizedPack(opts.pack);
  const target = normalizedTarget(opts.target);
  const limit = normalizedLimit(opts.limit ?? 30);
  const entries = [];
  if (source === 'all' || source === 'config') {
    for (const item of configHistory(200).entries) entries.push(event('config', item));
  }
  if (source === 'all' || source === 'pack') {
    for (const item of packHistory(200).items) entries.push(event('pack', item));
  }
  if (source === 'all' || source === 'transaction') {
    for (const item of packTransactions(200, { status: 'all' }).items) entries.push(event('transaction', item));
  }
  if (source === 'all' || source === 'acceptance') {
    for (const item of acceptanceHistory(200).items) entries.push(event('acceptance', item));
  }
  if (source === 'all' || source === 'snapshot') {
    
    for (const item of snapshotVerifyHistory(200).items) entries.push(event('snapshot', item));
  }
  if (source === 'all' || source === 'struct') {
    
    for (const item of structCheckHistory(200).items) entries.push(event('struct', item));
  }
  if (source === 'all' || source === 'journal') {
    
    for (const item of journalHistory(200).items) entries.push(event('journal', item));
  }
  if (source === 'all' || source === 'hostcfg') {
    
    
    for (const item of hostConfigHistory(200).items) entries.push(event('hostcfg', item));
  }
  if (source === 'all' || source === 'housekeeping') {
    
    for (const item of housekeepingHistory(200).items) entries.push(event('housekeeping', item));
  }
  const since = normalizedSince(opts.since);
  entries.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  const filtered = entries.filter(item => {
    if (ok !== null && item.ok !== ok) return false;
    if (pack && item.pack !== pack) return false;
    if (target && item.target !== target) return false;
    if (since && (!item.at || new Date(item.at) < since)) return false;
    return true;
  });
  const recovery = packTransactions(1, { status: 'unresolved' });
  const recoveryPoints = recoveryPointSummary();
  const result = {
    schema: 'saw-audit/1',
    at: new Date().toISOString(),
    filters: { source, ok: ok === null ? 'all' : (ok ? 'ok' : 'failed'), pack, target, since: since ? since.toISOString() : 'all', format: 'json' },
    count: filtered.length,
    pending: recovery.unresolved > 0,
    unresolved: recovery.unresolved,
    recoveryPoints,
    entries: filtered.slice(0, limit),
    truncated: filtered.length > limit,
  };
  if (opts.summary) result.summary = buildSummary(filtered);
  if (opts.out) {
    const format = normalizedFormat(opts.format);
    result.filters.format = format;
    const payload = { schema: result.schema, product: 'AgentArmorBreak', version: VERSION, capturedAt: result.at, filters: result.filters, count: result.count, pending: result.pending, unresolved: result.unresolved, recoveryPoints: result.recoveryPoints, entries: result.entries, truncated: result.truncated };
    if (result.summary) payload.summary = result.summary;
    let body;
    let sha256;
    if (format === 'csv') {
      body = toCsvRows(payload.entries);
      sha256 = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
    } else if (format === 'jsonl') {
      
      const lines = payload.entries.map(item => JSON.stringify({ ...item, count: payload.count, capturedAt: payload.capturedAt, version: payload.version }));
      body = lines.length ? `${lines.join('\n')}\n` : '';
      sha256 = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
    } else {
      sha256 = crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
      body = `${JSON.stringify({ ...payload, sha256 }, null, 2)}\n`;
    }
    const file = path.resolve(String(opts.out));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, body, 'utf8');
    fs.renameSync(temp, file);
    result.exported = { path: file, bytes: Buffer.byteLength(body, 'utf8'), sha256, format, rows: payload.entries.length };
  } else if (opts.format) {
    
    throw new Error('审计导出格式需要配合 --out <文件>');
  }
  return result;
}
