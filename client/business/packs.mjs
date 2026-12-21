


import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR, VERSION } from './config.mjs';
import { targetById } from './targets.mjs';
import { personaApply, personaRead, personaWrite } from './personas.mjs';
import { setBoost } from './boost.mjs';
import { assertTargetInScope } from './scopes.mjs';
import { resolveTargetFile } from './injector.mjs';

const FILE = path.join(STATE_DIR, 'packs.json');
const ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const NOTE_MAX = 200;
const HISTORY_MAX = 30;
const TRANSACTION_FILE = path.join(STATE_DIR, 'pack-transactions.json');
const TRANSACTION_MAX = 30;
const RECOVERY_FILE = path.join(STATE_DIR, 'pack-recovery.json');
const RECOVERY_ARCHIVE_PREFIX = 'pack-recovery.completed.';
const RECOVERY_ARCHIVE_DIR = STATE_DIR;
const RECOVERY_SCHEMA = 'saw-pack-recovery/1';
const RECOVERY_MAX_BYTES = 32 * 1024 * 1024;
const RECOVERY_ARCHIVE_KEEP = 3;
const RECOVERY_ARCHIVE_MAX_BYTES = 64 * 1024 * 1024;
const RECOVERY_RETRY_MAX = 10;
const RECOVERY_RETRY_LOG_MAX = 20;
const RECOVERY_POLICY_FILE = path.join(STATE_DIR, 'pack-recovery-policy.json');
const RECOVERY_ARCHIVE_KEEP_MIN = 1;
const RECOVERY_ARCHIVE_KEEP_MAX = 50;
const RECOVERY_ARCHIVE_MIN_BYTES = 1 * 1024 * 1024;
const RECOVERY_ARCHIVE_MAX_BYTES_CAP = 512 * 1024 * 1024;

function clampInt(value, min, max) {
  const num = Math.trunc(Number(value));
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(num, max));
}



function readRecoveryPolicy() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(RECOVERY_POLICY_FILE, 'utf8')); } catch { }
  const keepBatches = clampInt(raw?.keepBatches ?? RECOVERY_ARCHIVE_KEEP, RECOVERY_ARCHIVE_KEEP_MIN, RECOVERY_ARCHIVE_KEEP_MAX);
  const maxBytes = clampInt(raw?.maxBytes ?? RECOVERY_ARCHIVE_MAX_BYTES, RECOVERY_ARCHIVE_MIN_BYTES, RECOVERY_ARCHIVE_MAX_BYTES_CAP);
  return {
    keepBatches,
    maxBytes,
    configured: Boolean(raw && (Number.isInteger(raw.keepBatches) || Number.isInteger(raw.maxBytes))),
    defaults: { keepBatches: RECOVERY_ARCHIVE_KEEP, maxBytes: RECOVERY_ARCHIVE_MAX_BYTES },
    file: RECOVERY_POLICY_FILE,
  };
}

export function recoveryArchivePolicySet(opts = {}) {
  const current = readRecoveryPolicy();
  const hasKeep = opts.keepBatches !== undefined && opts.keepBatches !== null && opts.keepBatches !== '';
  const hasBytes = opts.maxBytes !== undefined && opts.maxBytes !== null && opts.maxBytes !== '';
  if (!hasKeep && !hasBytes) throw new Error('恢复归档策略至少指定 --keep 或 --bytes 之一');
  const keepBatches = hasKeep
    ? clampInt(Number(opts.keepBatches), RECOVERY_ARCHIVE_KEEP_MIN, RECOVERY_ARCHIVE_KEEP_MAX)
    : current.keepBatches;
  const maxBytes = hasBytes
    ? clampInt(Number(opts.maxBytes), RECOVERY_ARCHIVE_MIN_BYTES, RECOVERY_ARCHIVE_MAX_BYTES_CAP)
    : current.maxBytes;
  if (hasKeep && (Number.isNaN(Number(opts.keepBatches)) || Number(opts.keepBatches) < RECOVERY_ARCHIVE_KEEP_MIN)) {
    throw new Error(`保留批次过小（至少 ${RECOVERY_ARCHIVE_KEEP_MIN}）`);
  }
  if (hasBytes && (Number.isNaN(Number(opts.maxBytes)) || Number(opts.maxBytes) < RECOVERY_ARCHIVE_MIN_BYTES)) {
    throw new Error(`字节上限过小（至少 ${RECOVERY_ARCHIVE_MIN_BYTES} 字节）`);
  }
  fs.mkdirSync(path.dirname(RECOVERY_POLICY_FILE), { recursive: true });
  const temp = `${RECOVERY_POLICY_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify({ keepBatches, maxBytes, at: new Date().toISOString() }, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, RECOVERY_POLICY_FILE);
  return {
    ok: true,
    previous: { keepBatches: current.keepBatches, maxBytes: current.maxBytes },
    keepBatches,
    maxBytes,
    defaults: { keepBatches: RECOVERY_ARCHIVE_KEEP, maxBytes: RECOVERY_ARCHIVE_MAX_BYTES },
    file: RECOVERY_POLICY_FILE,
  };
}
export const PACK_SCHEMA = 'saw-pack/1';
export const PACK_TRANSACTION_SCHEMA = 'saw-pack-transactions/1';

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (raw && typeof raw === 'object' && raw.packs && typeof raw.packs === 'object') {
      return {
        packs: raw.packs,
        active: typeof raw.active === 'string' ? raw.active : null,
        appliedAt: raw.appliedAt || null,
        updatedAt: raw.updatedAt || null,
        history: Array.isArray(raw.history) ? raw.history.filter(item => item && typeof item === 'object').slice(0, HISTORY_MAX) : [],
      };
    }
  } catch { }
  return { packs: {}, active: null, appliedAt: null, updatedAt: null, history: [] };
}

function recordHistory(state, entry) {
  const list = Array.isArray(state.history) ? state.history : [];
  list.unshift({ at: new Date().toISOString(), ...entry });
  state.history = list.slice(0, HISTORY_MAX);
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const next = { ...state, updatedAt: new Date().toISOString() };
  const temp = `${FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, FILE);
  return next;
}

function captureFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { file, other: true };
    return { file, content: fs.readFileSync(file), mode: stat.mode };
  } catch {
    return { file, content: null, mode: null };
  }
}

function packCheckpointFiles(targetId) {
  const target = targetById(targetId);
  const files = new Set([
    FILE,
    path.join(STATE_DIR, 'boost.json'),
    path.join(STATE_DIR, 'passport', `${target.id}.json`),
  ]);
  for (const layer of target.layers) {
    for (const rel of layer.files) {
      try { files.add(resolveTargetFile(target.id, layer.root, rel)); } catch { }
    }
  }
  return [...files].sort();
}

function packCheckpoint(targetId) {
  return packCheckpointFiles(targetId).map(captureFile);
}

function atomicWriteFile(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(temp, content, { mode });
    fs.rmSync(file, { force: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function restorePackCheckpoint(checkpoint) {
  const failed = [];
  let restored = 0;
  for (const entry of [...checkpoint].reverse()) {
    if (entry.other) continue;
    try {
      if (entry.content === null) {
        if (fs.existsSync(entry.file)) fs.rmSync(entry.file, { force: true });
      } else {
        atomicWriteFile(entry.file, entry.content, entry.mode || 0o600);
        if (entry.mode) fs.chmodSync(entry.file, entry.mode);
      }
      restored += 1;
    } catch (error) {
      failed.push({ file: entry.file, error: String(error?.message || error).slice(0, 200) });
    }
  }
  return { ok: failed.length === 0, restored, failed };
}

function readRecoveryDocument() {
  try {
    const doc = JSON.parse(fs.readFileSync(RECOVERY_FILE, 'utf8'));
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('恢复点顶层必须是对象');
    return { doc, error: null };
  } catch (error) {
    if (error?.code === 'ENOENT') return { doc: null, error: null };
    return { doc: null, error: String(error?.message || error).slice(0, 240) };
  }
}

function recoverySummary(doc, error = null) {
  return {
    pending: Boolean(doc || error),
    id: doc?.id || null,
    pack: doc?.pack || null,
    target: doc?.target || null,
    before: doc?.before || null,
    createdAt: doc?.createdAt || null,
    checkpointFiles: Array.isArray(doc?.entries) ? doc.entries.length : 0,
    attempts: Number(doc?.attempts) || 0,
    error,
    file: RECOVERY_FILE,
  };
}

function writeRecoveryDocument(doc) {
  atomicWriteFile(RECOVERY_FILE, `${JSON.stringify(doc, null, 2)}\n`, 0o600);
  try { fs.chmodSync(RECOVERY_FILE, 0o600); } catch { }
}

function createRecovery(checkpoint, meta) {
  let bytes = 0;
  const entries = checkpoint.map(entry => {
    const content = entry.content === null || entry.content === undefined ? null : Buffer.from(entry.content).toString('base64');
    bytes += content ? Buffer.byteLength(content, 'utf8') : 0;
    if (bytes > RECOVERY_MAX_BYTES) throw new Error('提示词包检查点超过 32 MB，拒绝开始事务');
    return { file: entry.file, content, mode: entry.mode || null, other: entry.other === true };
  });
  const doc = {
    schema: RECOVERY_SCHEMA,
    id: `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`,
    createdAt: new Date().toISOString(),
    pack: meta.pack,
    target: meta.target,
    before: meta.before,
    action: meta.action,
    version: VERSION,
    attempts: 0,
    entries,
  };
  writeRecoveryDocument(doc);
  return doc;
}

function decodeRecovery(doc) {
  if (doc.schema !== RECOVERY_SCHEMA) throw new Error(`不支持的恢复点格式：${String(doc.schema)}`);
  const target = targetById(doc.target).id;
  if (!Array.isArray(doc.entries)) throw new Error('恢复点缺少 entries');
  const expected = packCheckpointFiles(target);
  const expectedSet = new Set(expected);
  if (doc.entries.length !== expected.length) throw new Error('恢复点文件数与当前目标布局不一致');
  const seen = new Set();
  let bytes = 0;
  const checkpoint = doc.entries.map(entry => {
    if (!entry || typeof entry.file !== 'string' || !path.isAbsolute(entry.file) || !expectedSet.has(entry.file) || seen.has(entry.file)) {
      throw new Error('恢复点包含未知、重复或相对路径');
    }
    seen.add(entry.file);
    if (entry.content !== null && typeof entry.content !== 'string') throw new Error('恢复点内容字段损坏');
    let content = null;
    if (entry.content !== null) {
      if (entry.content.length % 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(entry.content)) throw new Error('恢复点 base64 内容损坏');
      content = Buffer.from(entry.content, 'base64');
      if (content.toString('base64') !== entry.content) throw new Error('恢复点 base64 编码不规范');
      bytes += content.length;
      if (bytes > RECOVERY_MAX_BYTES) throw new Error('恢复点超过 32 MB');
    }
    return { file: entry.file, content, mode: Number.isInteger(entry.mode) ? entry.mode : null, other: entry.other === true };
  });
  return checkpoint;
}

function clearRecovery(id, meta = {}) {
  const current = readRecoveryDocument();
  if (current.doc && current.doc.id !== id) throw new Error('恢复点已被其他事务替换，拒绝清除');
  if (!fs.existsSync(RECOVERY_FILE)) return;
  
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.join(RECOVERY_ARCHIVE_DIR, `${RECOVERY_ARCHIVE_PREFIX}${stamp}`);
  atomicWriteFile(`${base}.json`, JSON.stringify({
    id,
    completedAt: new Date().toISOString(),
    version: VERSION,
    checkpointFiles: Number(meta.checkpointFiles) || 0,
    restored: Number(meta.restored) || 0,
  }, null, 2) + '\n');
  fs.renameSync(RECOVERY_FILE, `${base}.checkpoint`);
  const legacy = path.join(RECOVERY_ARCHIVE_DIR, 'pack-recovery.completed.json');
  if (fs.existsSync(legacy)) fs.rmSync(legacy, { force: true });
  autoTrimRecoveryArchive();
}


export function recoveryArchiveList() {
  let names = [];
  try {
    names = fs.readdirSync(RECOVERY_ARCHIVE_DIR).filter(name => name.startsWith(RECOVERY_ARCHIVE_PREFIX));
  } catch { }
  const items = names.map(name => {
    const file = path.join(RECOVERY_ARCHIVE_DIR, name);
    let bytes = 0;
    let mtime = null;
    try {
      const stat = fs.statSync(file);
      bytes = stat.size;
      mtime = new Date(stat.mtimeMs).toISOString();
    } catch { }
    return { file, name, bytes, mtime };
  }).sort((a, b) => (b.mtime || '').localeCompare(a.mtime || ''));
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);
  return { count: items.length, totalBytes, items, dir: RECOVERY_ARCHIVE_DIR };
}



export function recoveryArchivePolicy() {
  const policy = readRecoveryPolicy();
  const inventory = recoveryArchiveList();
  const batch = new Map();
  for (const item of inventory.items) {
    const match = item.name.match(/^pack-recovery\.completed\.(.+)\.(json|checkpoint)$/);
    const stamp = match ? match[1] : item.name;
    if (!batch.has(stamp)) batch.set(stamp, []);
    batch.get(stamp).push(item);
  }
  return {
    keepBatches: policy.keepBatches,
    maxBytes: policy.maxBytes,
    configured: policy.configured,
    defaults: policy.defaults,
    currentBatches: batch.size,
    currentBytes: inventory.totalBytes,
    file: policy.file,
  };
}


function autoTrimRecoveryArchive() {
  const policy = readRecoveryPolicy();
  const inventory = recoveryArchiveList();
  if (inventory.items.length === 0) return { trimmed: 0, keptBatches: 0, totalBytes: 0 };
  const batch = new Map();
  for (const item of inventory.items) {
    const match = item.name.match(/^pack-recovery\.completed\.(.+)\.(json|checkpoint)$/);
    const stamp = match ? match[1] : item.name;
    if (!batch.has(stamp)) batch.set(stamp, []);
    batch.get(stamp).push(item);
  }
  const stamps = [...batch.keys()].sort((a, b) => a.localeCompare(b));
  let totalBytes = inventory.totalBytes;
  let keepCount = stamps.length;
  let removed = 0;
  for (const stamp of stamps) {
    if (keepCount <= policy.keepBatches && totalBytes <= policy.maxBytes) break;
    for (const item of batch.get(stamp)) {
      try {
        fs.rmSync(item.file, { force: true });
        totalBytes -= item.bytes;
        removed += 1;
      } catch { }
    }
    keepCount -= 1;
  }
  return { trimmed: removed, keptBatches: Math.max(0, keepCount), totalBytes: Math.max(0, totalBytes) };
}




export function packRecoveryArchiveClean(opts = {}) {
  const keep = Math.max(0, Math.min(Number(opts.keep) || 0, 50));
  const bytesCap = Math.max(0, Math.min(Number(opts.bytes) || 0, RECOVERY_ARCHIVE_MAX_BYTES));
  const apply = Boolean(opts.apply);
  const inventory = recoveryArchiveList();
  const batch = new Map();
  for (const item of inventory.items) {
    const match = item.name.match(/^pack-recovery\.completed\.(.+)\.(json|checkpoint)$/);
    const stamp = match ? match[1] : item.name;
    if (!batch.has(stamp)) batch.set(stamp, []);
    batch.get(stamp).push(item);
  }
  const stamps = [...batch.keys()].sort((a, b) => b.localeCompare(a));
  const remove = [];
  const kept = new Set(stamps.slice(0, keep));
  let totalBytes = inventory.totalBytes;
  let keptBatches = 0;
  for (const stamp of stamps) {
    const batchItems = batch.get(stamp);
    const overBytes = bytesCap > 0 && totalBytes > bytesCap;
    if (kept.has(stamp) && !overBytes) { keptBatches += 1; continue; }
    for (const item of batchItems) {
      remove.push(item);
      totalBytes -= item.bytes;
    }
  }
  if (apply) {
    const removed = [];
    for (const item of remove) {
      try { fs.rmSync(item.file, { force: true }); removed.push(item.name); } catch { }
    }
    return {
      ok: true,
      dryRun: false,
      keep,
      bytes: bytesCap,
      removed: removed.length,
      keptBatches,
      removedNames: removed,
      remaining: recoveryArchiveList(),
    };
  }
  return {
    ok: true,
    dryRun: true,
    keep,
    bytes: bytesCap,
    toRemove: remove.length,
    keptBatches,
    plan: remove.map(item => item.name),
    inventory,
    hint: `将清理 ${remove.length} 个已完成归档文件（保留最近 ${keep} 批${bytesCap > 0 ? `、总量不超 ${bytesCap} 字节` : ''}）；确认后加 --yes 执行。`,
  };
}


export function recoveryStatus() {
  const pending = packRecovery({ dryRun: true });
  const archive = recoveryArchiveList();
  const retryLog = (() => {
    const { doc } = readRecoveryDocument();
    return doc && Array.isArray(doc.retryLog) ? doc.retryLog : [];
  })();
  return {
    at: new Date().toISOString(),
    pending: pending.pending,
    recovery: pending,
    retryLog,
    archive,
    archivePolicy: recoveryArchivePolicy(),
    file: RECOVERY_FILE,
  };
}



export function packRecoveryLog(opts = {}) {
  const { doc, error } = readRecoveryDocument();
  const retryLog = doc && Array.isArray(doc.retryLog) ? doc.retryLog : [];
  const result = {
    at: new Date().toISOString(),
    pending: Boolean(doc || error),
    error: error || null,
    id: doc?.id || null,
    pack: doc?.pack || null,
    target: doc?.target || null,
    count: retryLog.length,
    maxRetryLog: RECOVERY_RETRY_LOG_MAX,
    retryLog,
    file: RECOVERY_FILE,
  };
  if (opts.exportPath) {
    const file = path.resolve(String(opts.exportPath));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const body = `${JSON.stringify(result, null, 2)}\n`;
    const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, body, 'utf8');
    fs.renameSync(temp, file);
    result.exported = { path: file, bytes: Buffer.byteLength(body, 'utf8') };
  }
  return result;
}

export function packRecovery(opts = {}) {
  const dryRun = opts.dryRun !== false;
  const { doc, error } = readRecoveryDocument();
  if (error) return { ...recoverySummary(null, error), ok: false, dryRun, exitCode: 2, hint: '恢复点无法解析，未改动任何文件。' };
  if (!doc) return { ...recoverySummary(null), ok: true, dryRun, restored: 0, failed: [], exitCode: 0 };
  let checkpoint;
  try {
    checkpoint = decodeRecovery(doc);
  } catch (decodeError) {
    const message = String(decodeError?.message || decodeError).slice(0, 240);
    return { ...recoverySummary(doc, message), ok: false, dryRun, restored: 0, failed: [], exitCode: 2, hint: '恢复点校验失败，未改动任何文件。' };
  }
  if (dryRun) {
    return { ...recoverySummary(doc), ok: true, dryRun: true, restored: 0, failed: [], exitCode: 0, hint: '发现未完成事务；确认后加 --yes 恢复到事务前检查点。' };
  }
  const rollback = restorePackCheckpoint(checkpoint);
  let cleared = false;
  let clearError = null;
  if (rollback.ok) {
    try { clearRecovery(doc.id, { checkpointFiles: checkpoint.length, restored: rollback.restored }); cleared = true; } catch (removeError) { clearError = String(removeError?.message || removeError).slice(0, 200); }
  }
  const failed = clearError ? [...rollback.failed, { file: RECOVERY_FILE, error: clearError }] : rollback.failed;
  const ok = rollback.ok && cleared;
  if (!ok) {
    try {
      writeRecoveryDocument({
        ...doc,
        attempts: (Number(doc.attempts) || 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        lastError: clearError || rollback.failed.map(item => item.error).join('; ').slice(0, 240),
      });
    } catch { }
  }
  const journal = saveTransaction({
    action: 'recovery',
    pack: doc.pack,
    target: doc.target,
    ok,
    exitCode: ok ? 0 : 3,
    before: doc.before,
    after: doc.before,
    stage: 'recovery',
    error: ok ? null : (clearError || '检查点恢复仍有失败项'),
    checkpointFiles: checkpoint.length,
    rolledBack: rollback.ok,
    restored: rollback.restored,
    failed,
    version: VERSION,
  });
  return {
    ...recoverySummary(doc, ok ? null : (clearError || '恢复未完成')),
    pending: !ok,
    ok,
    dryRun: false,
    recovered: ok,
    cleared,
    restored: rollback.restored,
    failed,
    journal,
    exitCode: ok ? 0 : 3,
    hint: ok ? `已恢复 ${rollback.restored} 个状态与文件项，并归档恢复点。` : `仍有 ${failed.length} 项失败；恢复点保留，可修复后重试。`,
  };
}


function sleepSync(ms) {
  if (ms <= 0) return;
  const sab = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(sab, 0, 0, ms);
}


function retryRestoreEntries(checkpoint, attempts, backoffMs) {
  const results = [];
  let restored = 0;
  for (const entry of checkpoint) {
    if (entry.other) continue;
    let ok = false;
    let lastError = null;
    let used = 0;
    for (let i = 0; i < attempts; i++) {
      used = i + 1;
      try {
        if (entry.content === null) {
          if (fs.existsSync(entry.file)) fs.rmSync(entry.file, { force: true });
        } else {
          atomicWriteFile(entry.file, entry.content, entry.mode || 0o600);
          if (entry.mode) fs.chmodSync(entry.file, entry.mode);
        }
        ok = true;
        break;
      } catch (error) {
        lastError = String(error?.message || error).slice(0, 200);
        if (i < attempts - 1) sleepSync(backoffMs);
      }
    }
    results.push({ file: entry.file, ok, attempts: used, error: ok ? null : lastError });
    if (ok) restored += 1;
  }
  return { results, restored, failed: results.filter(item => !item.ok) };
}





export function packRecoveryRetry(opts = {}) {
  const dryRun = opts.dryRun !== false;
  const onlyFailed = Boolean(opts.onlyFailed);
  const attempts = Math.max(1, Math.min(Number(opts.attempts) || 3, RECOVERY_RETRY_MAX));
  const backoffMs = Math.max(0, Math.min(Number(opts.backoff) || 50, 2000));
  const { doc, error } = readRecoveryDocument();
  if (error) return { ...recoverySummary(null, error), ok: false, dryRun, onlyFailed, retried: 0, failed: [], exitCode: 2, hint: '恢复点无法解析，未改动任何文件。' };
  if (!doc) return { ...recoverySummary(null), ok: true, dryRun, onlyFailed, retried: 0, failed: [], exitCode: 0, hint: '无待恢复检查点。' };
  let checkpoint;
  try {
    checkpoint = decodeRecovery(doc);
  } catch (decodeError) {
    return { ...recoverySummary(doc, String(decodeError?.message || decodeError).slice(0, 240)), ok: false, dryRun, retried: 0, failed: [], exitCode: 2, hint: '恢复点校验失败，未改动任何文件。' };
  }
  let scoped = checkpoint;
  let scopedNote = null;
  if (onlyFailed) {
    const retryLog = Array.isArray(doc.retryLog) ? doc.retryLog : [];
    const last = retryLog[retryLog.length - 1];
    const failedFiles = new Set((last && Array.isArray(last.failedFiles) ? last.failedFiles : []));
    const narrowed = checkpoint.filter(item => item.other || failedFiles.has(item.file));
    if (narrowed.length > 0 && narrowed.some(item => !item.other)) {
      scoped = narrowed;
      scopedNote = `仅重试最近失败项：${[...failedFiles].length} 个文件。`;
    } else {
      scopedNote = '没有可定位的失败文件记录，回退为全量检查点重试。';
    }
  }
  const activeFiles = scoped.filter(item => !item.other);
  if (dryRun) {
    return {
      ...recoverySummary(doc),
      ok: true,
      dryRun: true,
      retried: 0,
      onlyFailed,
      scopedNote,
      planned: activeFiles.length,
      failed: [],
      exitCode: 0,
      hint: `将对 ${activeFiles.length} 个检查点文件逐项重试（每项最多 ${attempts} 次）；确认后加 --yes 执行。`,
    };
  }
  const attempt = retryRestoreEntries(scoped, attempts, backoffMs);
  let cleared = false;
  let clearError = null;
  if (attempt.failed.length === 0) {
    try {
      clearRecovery(doc.id, { checkpointFiles: checkpoint.length, restored: attempt.restored });
      cleared = true;
    } catch (removeError) {
      clearError = String(removeError?.message || removeError).slice(0, 200);
      attempt.failed.push({ file: RECOVERY_FILE, ok: false, attempts: 1, error: clearError });
    }
  }
  const ok = attempt.failed.length === 0 && cleared;
  const retryLog = [...(Array.isArray(doc.retryLog) ? doc.retryLog : []), {
    at: new Date().toISOString(),
    attempts,
    onlyFailed,
    ok,
    restored: attempt.restored,
    failed: attempt.failed.length,
    failedFiles: attempt.failed.map(item => item.file),
  }].slice(-RECOVERY_RETRY_LOG_MAX);
  if (!ok) {
    try {
      writeRecoveryDocument({
        ...doc,
        attempts: (Number(doc.attempts) || 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        retryLog,
        lastError: attempt.failed.map(item => item.error).join('; ').slice(0, 240),
      });
    } catch { }
  }
  const journal = saveTransaction({
    action: 'recovery',
    pack: doc.pack,
    target: doc.target,
    ok,
    exitCode: ok ? 0 : 3,
    before: doc.before,
    after: doc.before,
    stage: 'recovery-retry',
    error: ok ? null : (clearError || '逐项重试仍有失败项'),
    checkpointFiles: checkpoint.length,
    rolledBack: ok,
    restored: attempt.restored,
    failed: attempt.failed,
    version: VERSION,
  });
  return {
    ...recoverySummary(doc, ok ? null : (clearError || '逐项重试仍有失败项')),
    pending: !ok,
    ok,
    dryRun: false,
    recovered: ok,
    cleared,
    retried: attempt.restored,
    attempts,
    onlyFailed,
    scopedNote,
    results: attempt.results,
    failed: attempt.failed,
    journal,
    exitCode: ok ? 0 : 3,
    hint: ok ? `已逐项重试恢复 ${attempt.restored} 个文件并归档恢复点。` : `逐项重试后仍有 ${attempt.failed.length} 项失败；恢复点保留，可修复后重试。`,
  };
}

function validId(id) {
  if (!ID_RE.test(String(id || ''))) throw new Error('提示词包 id 只允许字母、数字、点、下划线与连字符');
  return String(id);
}

function normalizeSpec(spec = {}, opts = {}) {
  const target = spec.target ? targetById(spec.target).id : 'wb';
  let persona = null;
  if (spec.persona) {
    persona = validId(spec.persona);
    if (opts.checkPersona !== false) personaRead(persona);
  }
  let boost = null;
  if (spec.boost === true || spec.boost === 'on') boost = true;
  else if (spec.boost === false || spec.boost === 'off') boost = false;
  else if (spec.boost !== null && spec.boost !== undefined && spec.boost !== '') {
    throw new Error('boost 只接受 on / off（或留空表示不改强化段）');
  }
  if (!persona && boost === null) throw new Error('提示词包至少要指定 --persona 或 --boost 之一');
  return {
    persona,
    boost,
    target,
    note: String(spec.note || '').slice(0, NOTE_MAX),
  };
}

export function packList() {
  const state = readAll();
  const packs = Object.entries(state.packs)
    .map(([id, spec]) => ({
      id,
      persona: spec.persona || null,
      boost: spec.boost === null || spec.boost === undefined ? null : Boolean(spec.boost),
      target: spec.target || 'wb',
      note: spec.note || '',
      at: spec.at || null,
      active: state.active === id,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    active: state.active,
    appliedAt: state.appliedAt || null,
    count: packs.length,
    packs,
    history: (state.history || []).slice(0, 10),
    historyCount: (state.history || []).length,
    file: FILE,
  };
}



export function packHistory(limit = 20) {
  const state = readAll();
  const max = Math.max(1, Math.min(Number(limit) || 20, HISTORY_MAX));
  const items = (state.history || []).slice(0, max);
  return {
    active: state.active,
    count: items.length,
    total: (state.history || []).length,
    items,
    file: FILE,
  };
}

function readTransactions() {
  try {
    const raw = JSON.parse(fs.readFileSync(TRANSACTION_FILE, 'utf8'));
    return Array.isArray(raw.items) ? raw.items.filter(item => item && typeof item === 'object').slice(0, TRANSACTION_MAX) : [];
  } catch {
    return [];
  }
}

function saveTransaction(entry) {
  const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  try {
    const items = [{ id, at: new Date().toISOString(), ...entry }, ...readTransactions()].slice(0, TRANSACTION_MAX);
    const temp = `${TRANSACTION_FILE}.tmp-${process.pid}-${Date.now()}`;
    atomicWriteFile(TRANSACTION_FILE, `${JSON.stringify({ items }, null, 2)}\n`);
    return { saved: true, id };
  } catch (error) {
    return { saved: false, id, error: String(error?.message || error).slice(0, 200) };
  }
}

function transactionFilters(filters = {}) {
  const status = String(filters.status || 'all').toLowerCase();
  if (!['all', 'success', 'failed', 'unresolved'].includes(status)) {
    throw new Error('事务筛选 status 只接受 all / success / failed / unresolved');
  }
  const action = String(filters.action || '').trim();
  if (action && !['apply', 'rollback', 'recovery'].includes(action)) {
    throw new Error('事务筛选 action 只接受 apply / rollback / recovery');
  }
  return {
    status,
    action: action || null,
    pack: String(filters.pack || '').trim() || null,
    target: String(filters.target || '').trim() || null,
  };
}

function filterTransactions(all, filters = {}) {
  const normalized = transactionFilters(filters);
  const items = all.filter(item => {
    if (normalized.status === 'success' && item.ok !== true) return false;
    if (normalized.status === 'failed' && item.ok === true) return false;
    if (normalized.status === 'unresolved' && !(!item.ok && Array.isArray(item.failed) && item.failed.length)) return false;
    if (normalized.action && item.action !== normalized.action) return false;
    if (normalized.pack && item.pack !== normalized.pack) return false;
    if (normalized.target && item.target !== normalized.target) return false;
    return true;
  });
  return { items, filters: normalized };
}

export function packTransactions(limit = 20, filters = {}) {
  if (limit && typeof limit === 'object') {
    filters = limit;
    limit = Number(filters.limit) || 20;
  }
  const all = readTransactions();
  const max = Math.max(1, Math.min(Number(limit) || 20, TRANSACTION_MAX));
  const selected = filterTransactions(all, filters);
  const items = selected.items.slice(0, max);
  const recovery = packRecovery({ dryRun: true });
  return {
    count: items.length,
    matched: selected.items.length,
    total: all.length,
    failed: all.filter(item => !item.ok).length,
    compensated: all.filter(item => !item.ok && item.rolledBack).length,
    unresolved: all.filter(item => !item.ok && item.failed?.length).length,
    filters: selected.filters,
    recovery,
    items,
    file: TRANSACTION_FILE,
  };
}

export function packTransactionsExport(filters = {}) {
  const selected = filterTransactions(readTransactions(), filters);
  const recovery = packRecovery({ dryRun: true });
  const payload = { filters: selected.filters, recovery, items: selected.items };
  return {
    schema: PACK_TRANSACTION_SCHEMA,
    product: 'AgentArmorBreak',
    version: VERSION,
    exportedAt: new Date().toISOString(),
    count: selected.items.length,
    ...payload,
    sha256: crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex'),
  };
}

export function packSave(id, spec = {}) {
  validId(id);
  const normalized = normalizeSpec(spec);
  const state = readAll();
  state.packs[id] = { ...normalized, at: new Date().toISOString() };
  writeAll(state);
  return { ...packList(), saved: id };
}

export function packDelete(id) {
  validId(id);
  const state = readAll();
  if (!state.packs[id]) throw new Error(`提示词包不存在：${id}`);
  const spec = state.packs[id];
  delete state.packs[id];
  if (state.active === id) {
    recordHistory(state, { action: 'delete', id, ok: true, before: id, after: null, target: spec.target || 'wb' });
    state.active = null;
    state.appliedAt = null;
  }
  writeAll(state);
  return { ...packList(), deleted: id };
}


export function packApply(id, opts = {}) {
  validId(id);
  const state = readAll();
  const spec = state.packs[id];
  if (!spec) throw new Error(`提示词包不存在：${id}（先 --pack list）`);
  const dryRun = Boolean(opts.dryRun);
  const target = spec.target || 'wb';
  assertTargetInScope(target);
    let checkpoint = null;
  let recovery = null;
  if (!dryRun) {
    const pending = packRecovery({ dryRun: true });
    if (pending.pending) {
      return {
        pack: id,
        target,
        dryRun: false,
        ok: false,
        active: state.active,
        recovery: pending,
        exitCode: 3,
        hint: `存在未完成事务恢复点 ${pending.id || ''}，先执行 --pack recovery --yes；本次未写入。`,
      };
    }
    try {
      checkpoint = packCheckpoint(target);
      recovery = createRecovery(checkpoint, {
        pack: id,
        target,
        before: state.active,
        action: opts.action === 'rollback' ? 'rollback' : 'apply',
      });
      if (typeof opts.recoveryTestHook === 'function') opts.recoveryTestHook();
    } catch (error) {
      return {
        pack: id,
        target,
        dryRun: false,
        ok: false,
        active: state.active,
        recovery: packRecovery({ dryRun: true }),
        exitCode: 3,
        error: String(error?.message || error).slice(0, 240),
        hint: '持久化检查点创建失败，事务未开始，目标文件未改动。',
      };
    }
  }
  const boostWriter = typeof opts.boostWriter === 'function' ? opts.boostWriter : setBoost;

  let personaResult = null;
  let boostResult = null;
  const fail = (base, hint) => {
    const rollback = dryRun ? { ok: true, restored: 0, failed: [] } : restorePackCheckpoint(checkpoint);
    if (!dryRun && rollback.ok) {
      try {
        clearRecovery(recovery.id, { checkpointFiles: checkpoint ? checkpoint.length : 0, restored: rollback.restored });
      } catch (error) {
        rollback.ok = false;
        rollback.failed.push({ file: RECOVERY_FILE, error: String(error?.message || error).slice(0, 200) });
      }
    }
    const errorText = String(
      base.error || base.boost?.error || base.persona?.error
      || (base.boost?.failed ? '强化段写后复核失败' : '')
      || (base.persona && base.persona.success === false ? '人设投递失败' : ''),
    ).slice(0, 240);
    const journal = dryRun ? { saved: false, reason: 'dry-run' } : saveTransaction({
      action: opts.action === 'rollback' ? 'rollback' : 'apply',
      pack: id,
      target,
      ok: false,
      exitCode: rollback.ok ? (base.exitCode || 2) : 3,
      before: state.active,
      after: state.active,
      stage: base.boost ? 'boost' : 'persona',
      error: errorText || null,
      checkpointFiles: checkpoint ? checkpoint.length : 0,
      rolledBack: rollback.ok,
      restored: rollback.restored,
      failed: rollback.failed,
      version: VERSION,
    });
    return {
      pack: id,
      target,
      dryRun,
      ok: false,
      active: state.active,
      ...base,
      transaction: {
        enabled: !dryRun,
        recoveryId: recovery?.id || null,
        rolledBack: !dryRun && rollback.ok,
        checkpointFiles: checkpoint ? checkpoint.length : 0,
        restored: rollback.restored,
        failed: rollback.failed,
        journal,
      },
      exitCode: rollback.ok ? (base.exitCode || 2) : 3,
      hint: dryRun
        ? hint
        : `${hint}${rollback.ok ? ` 已补偿恢复 ${rollback.restored} 个状态与文件项。` : ` 补偿恢复仍有 ${rollback.failed.length} 项失败，请按 transaction.failed 处理。`}${journal.saved ? ` 事务记录 ${journal.id} 已保存。` : ' 事务记录保存失败。'}`,
    };
  };

  try {
    if (spec.persona) {
      try {
        personaResult = personaApply(spec.persona, { dryRun, targets: [target] });
      } catch (error) {
        return fail({
          persona: { success: false, error: String(error?.message || error).slice(0, 200) },
          boost: null,
          exitCode: 3,
        }, '人设投递异常，强化段未改动。');
      }
      if (!personaResult.success) {
        return fail({ persona: personaResult, boost: null, exitCode: 2 }, '人设投递失败，强化段未改动。');
      }
    }

    if (spec.boost !== null && spec.boost !== undefined) {
      try {
        boostResult = boostWriter(target, Boolean(spec.boost), { apply: !dryRun });
      } catch (error) {
        return fail({
          persona: personaResult,
          boost: { error: String(error?.message || error).slice(0, 200), code: error?.code || null },
          exitCode: error?.code === 'PAUSED' ? 1 : 3,
        }, '强化段切换被拒绝，当前生效包未变化。');
      }
      if (boostResult.failed) {
        return fail({
          persona: personaResult,
          boost: {
            enabled: boostResult.enabled,
            changed: boostResult.changed.length,
            stateChanged: boostResult.stateChanged,
            failed: true,
          },
          exitCode: 2,
        }, boostResult.hint || '强化段写后复核失败。');
      }
    }

    const beforeActive = state.active;
    const beforeAppliedAt = state.appliedAt;
    let active = beforeActive;
    if (!dryRun) {
      recordHistory(state, {
        action: opts.action === 'rollback' ? 'rollback' : 'apply',
        id,
        ok: true,
        before: state.active,
        after: id,
        target,
        persona: spec.persona || null,
        boost: spec.boost === null || spec.boost === undefined ? null : Boolean(spec.boost),
        version: VERSION,
      });
      state.active = id;
      state.appliedAt = new Date().toISOString();
      writeAll(state);
      active = id;
    }

    if (typeof opts.recoveryTestHook === 'function') opts.recoveryTestHook();

    if (!dryRun) {
      try {
        clearRecovery(recovery.id, { checkpointFiles: checkpoint ? checkpoint.length : 0, restored: 0 });
      } catch (error) {
        state.active = beforeActive;
        state.appliedAt = beforeAppliedAt;
        return fail({
          persona: personaResult,
          boost: boostResult,
          error: `恢复点清除失败：${String(error?.message || error).slice(0, 180)}`,
          exitCode: 3,
        }, '事务提交后恢复点未能清除，已尝试撤回本次提交。');
      }
    }

    const journal = dryRun ? { saved: false, reason: 'dry-run' } : saveTransaction({
      action: opts.action === 'rollback' ? 'rollback' : 'apply',
      pack: id,
      target,
      ok: true,
      exitCode: 0,
      before: beforeActive,
      after: id,
      stage: 'commit',
      error: null,
      checkpointFiles: checkpoint ? checkpoint.length : 0,
      rolledBack: false,
      restored: 0,
      failed: [],
      version: VERSION,
    });

    return {
      pack: id,
      target,
      dryRun,
      action: opts.action === 'rollback' ? 'rollback' : 'apply',
      ok: true,
      persona: personaResult
        ? { success: true, persona: personaResult.persona, changed: personaResult.results?.[0]?.changed ?? 0 }
        : null,
      boost: boostResult
        ? {
          enabled: boostResult.enabled,
          changed: boostResult.changed.length,
          stateChanged: boostResult.stateChanged,
          failed: false,
        }
        : null,
      active,
      transaction: {
        enabled: !dryRun,
        recoveryId: recovery?.id || null,
        rolledBack: false,
        checkpointFiles: checkpoint ? checkpoint.length : 0,
        restored: 0,
        failed: [],
        journal,
      },
      exitCode: 0,
      hint: dryRun ? '演练结果：确认无误后加 --yes 再执行一次。' : `已切换。重启客户端并新开会话后生效。${journal.saved ? ` 事务记录 ${journal.id} 已保存。` : ' 事务记录保存失败。'}`,
    };
  } catch (error) {
    return fail({
      persona: personaResult,
      boost: boostResult,
      error: String(error?.message || error).slice(0, 240),
      exitCode: 3,
    }, '提示词包事务执行异常，当前生效包未变化。');
  }
}



export function packRollback(opts = {}) {
  const state = readAll();
  const current = state.active;
  const entry = (state.history || []).find(item => (
    (item.action === 'apply' || item.action === 'rollback')
      && item.ok === true && item.after === current && item.before && item.before !== current
  ));
  if (!current || !entry) {
    return {
      ok: false,
      dryRun: Boolean(opts.dryRun),
      active: current,
      from: current,
      to: null,
      reason: current ? '当前生效包没有可回滚的上一个包' : '当前没有生效包，无法回滚',
      exitCode: 2,
    };
  }
  const previous = String(entry.before);
  if (!state.packs[previous]) {
    return {
      ok: false,
      dryRun: Boolean(opts.dryRun),
      active: current,
      from: current,
      to: previous,
      missing: previous,
      reason: `上一个提示词包已被删除：${previous}，未自动跳到更早历史`,
      exitCode: 2,
    };
  }
  const result = packApply(previous, { dryRun: Boolean(opts.dryRun), action: 'rollback' });
  return {
    ...result,
    rollback: true,
    from: current,
    to: previous,
    hint: result.ok
      ? (result.dryRun ? `演练通过：将从 ${current} 回滚到 ${previous}；确认加 --yes。` : `已从 ${current} 回滚到 ${previous}。`)
      : result.hint,
  };
}




function packDigest(pack, personaText) {
  return crypto.createHash('sha256').update(`${JSON.stringify(pack)}|${personaText || ''}`, 'utf8').digest('hex');
}

export function packExport(id) {
  validId(id);
  const state = readAll();
  const spec = state.packs[id];
  if (!spec) throw new Error(`提示词包不存在：${id}（先 --pack list）`);
  const pack = {
    id,
    persona: spec.persona || null,
    boost: spec.boost === null || spec.boost === undefined ? null : Boolean(spec.boost),
    target: spec.target || 'wb',
    note: spec.note || '',
  };
  let persona = null;
  if (pack.persona) {
    const content = personaRead(pack.persona).text;
    persona = { id: pack.persona, text: content, bytes: Buffer.byteLength(content, 'utf8') };
  }
  return {
    schema: PACK_SCHEMA,
    product: 'AgentArmorBreak',
    version: VERSION,
    exportedAt: new Date().toISOString(),
    pack,
    persona,
    sha256: packDigest(pack, persona ? persona.text : ''),
  };
}

export function packImport(bundle, opts = {}) {
  let doc = bundle;
  if (typeof doc === 'string') {
    try { doc = JSON.parse(doc); } catch { throw new Error('提示词包不是合法 JSON'); }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('提示词包格式错误：顶层必须是对象');
  if (doc.schema !== PACK_SCHEMA) throw new Error(`不支持的提示词包格式：${String(doc.schema)}（需要 ${PACK_SCHEMA}）`);
  const raw = doc.pack;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('提示词包缺少 pack 字段');
  const id = validId(raw.id);
  if (raw.boost !== null && raw.boost !== undefined && typeof raw.boost !== 'boolean') {
    throw new Error('boost 只接受 true / false / null');
  }
  let persona = null;
  if (doc.persona !== null && doc.persona !== undefined) {
    if (typeof doc.persona !== 'object' || Array.isArray(doc.persona)) throw new Error('persona 字段格式错误');
    const pid = validId(doc.persona.id);
    if (!raw.persona || pid !== raw.persona) throw new Error('人设 id 与提示词包记录不一致');
    const text = String(doc.persona.text || '');
    if (!text.trim()) throw new Error('人设正文为空，拒绝导入');
    persona = { id: pid, text };
  }
  if (raw.persona && !persona) throw new Error('包内缺少人设正文（该包引用了人设但没有随包导出）');

  const spec = normalizeSpec({
    persona: raw.persona || null,
    boost: raw.boost === null || raw.boost === undefined ? null : raw.boost,
    target: raw.target || 'wb',
    note: raw.note || '',
  }, { checkPersona: false });
  const canonical = { id, persona: spec.persona, boost: spec.boost, target: spec.target, note: spec.note };
  const expected = packDigest(canonical, persona ? persona.text : '');
  if (doc.sha256 !== expected) throw new Error('提示词包校验和不符：内容被改过或传输损坏');

  const state = readAll();
  const exists = Boolean(state.packs[id]);
  
  
  if (exists && !opts.force) {
    const skippedPersona = persona ? persona.id : null;
    return {
      ok: false,
      conflict: true,
      merged: true,
      id,
      skipped: exists ? ['pack'] : [],
      skippedPersona,
      reason: `同名提示词包已存在：${id}（merge 语义跳过覆盖；确认覆盖加 --force）`,
      exitCode: 2,
    };
  }
  let personaAction = 'none';
  if (persona) {
    let had = false;
    try { personaRead(persona.id); had = true; } catch { }
    personaAction = had ? 'update' : 'create';
  }
  const normalized = { ...spec, at: new Date().toISOString() };
  const personaInfo = persona
    ? { id: persona.id, bytes: Buffer.byteLength(persona.text, 'utf8'), action: personaAction }
    : null;
  if (!opts.apply) {
    return {
      ok: true,
      dryRun: true,
      id,
      replaced: exists,
      merge: exists && !opts.force,
      sha256: expected,
      persona: personaInfo,
      pack: normalized,
      hint: '演练结果：校验通过，确认无误后加 --yes 再执行一次。',
      exitCode: 0,
    };
  }
  
  
  let personaPrev = null;
  if (persona) {
    try { personaPrev = fs.readFileSync(path.join(STATE_DIR, 'personas', `${persona.id}.md`)); } catch { personaPrev = null; }
    personaWrite(persona.id, persona.text, { source: 'import' });
  }
  const nextState = readAll();
  nextState.packs[id] = normalized;
  recordHistory(nextState, {
    action: 'import',
    id,
    ok: true,
    before: nextState.active,
    after: nextState.active,
    replaced: exists,
    target: normalized.target,
    sha256: expected,
    version: VERSION,
  });
  let saved;
  try {
    saved = writeAll(nextState);
  } catch (writeError) {
    
    let personaRolledBack = false;
    if (persona) {
      try {
        if (personaPrev === null) {
          try { fs.rmSync(path.join(STATE_DIR, 'personas', `${persona.id}.md`), { force: true }); } catch { }
        } else {
          personaWrite(persona.id, personaPrev.toString('utf8'), { source: personaAction === 'create' ? 'local' : 'import' });
        }
        personaRolledBack = true;
      } catch { personaRolledBack = false; }
    }
    return {
      ok: false,
      dryRun: false,
      id,
      replaced: exists,
      sha256: expected,
      persona: personaInfo,
      personaRolledBack,
      error: String(writeError?.message || writeError).slice(0, 240),
      exitCode: 3,
      hint: `包记录落盘失败，已${personaRolledBack ? '回滚人设并' : ''}保持原状。`,
    };
  }
  return {
    ok: true,
    dryRun: false,
    id,
    replaced: exists,
    merge: exists && !opts.force,
    sha256: expected,
    persona: personaInfo,
    pack: normalized,
    active: saved.active,
    exitCode: 0,
  };
}
