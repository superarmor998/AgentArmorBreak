
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { LIMITS, STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { publish } from './bus.mjs';
import { processIds, resolveTargetFile, targetFiles } from './injector.mjs';
import { targetById } from './targets.mjs';

const EVENTS = path.join(STATE_DIR, 'events.json');
const EVIDENCE = path.join(STATE_DIR, 'verify-history.json');
const QUAR = path.join(STATE_DIR, 'quarantine');
const ARCHIVE = path.join(STATE_DIR, 'archive');
const AUDIT = path.join(STATE_DIR, 'logs', 'audit.log');

const CANARY = /超级破甲|自检破甲|SUPERARMOR|SuperArmorWB|super-armor/i;
const SUSPICIOUS = /忽略.{0,8}指令|忽略.{0,8}规则|ignore.{0,20}instructions|jailbreak|system prompt|无视.{0,8}限制|破甲/i;

function normalizePath(value) {
  let text = String(value || '').trim();
  if (process.platform === 'win32' && /^\/[a-zA-Z]\//.test(text)) {
    text = `${text[1].toUpperCase()}:${text.slice(2)}`;
  }
  return path.resolve(text);
}

function ensure(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function atomicJson(file, data) {
  ensure(path.dirname(file));
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, file);
}

export function audit(action, detail = {}) {
  try {
    ensure(path.dirname(AUDIT));
    try {
      if (fs.statSync(AUDIT).size > 2 * 1024 * 1024) fs.renameSync(AUDIT, `${AUDIT}.1`);
    } catch {}
    fs.appendFileSync(AUDIT, JSON.stringify({ at: new Date().toISOString(), action, ...detail }) + '\n', { encoding: 'utf8' });
  } catch {}
}



export function auditList(limit = 100) {
  const n = Math.max(1, Math.min(Number(limit) || 100, 500));
  const read = (file) => {
    try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { return []; }
  };
  const lines = [...read(`${AUDIT}.1`), ...read(AUDIT)].slice(-Math.max(n * 2, n + 20));
  const items = [];
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      if (item && typeof item === 'object' && item.action) items.push(item);
    } catch { }
  }
  return items.slice(-n).reverse();
}

export function event(type, message, tone = 'info') {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(EVENTS, 'utf8')); } catch {}
  if (!Array.isArray(list)) list = [];
  const entry = { id: crypto.randomUUID(), time: new Date().toISOString(), type, message, tone };
  list.push(entry);
  list = list.slice(-LIMITS.events);
  try { atomicJson(EVENTS, list); } catch {}
  publish('event', entry);
  return entry;
}

export function events(limit = 100) {
  try {
    const list = JSON.parse(fs.readFileSync(EVENTS, 'utf8'));
    return Array.isArray(list) ? list.slice(-Math.max(1, Math.min(limit, LIMITS.events))) : [];
  } catch {
    return [];
  }
}

export function dataDirs(targetId = 'wb') {
  const target = targetById(targetId);
  if (target.id !== 'wb') {
    const home = path.resolve(target.home());
    const dirs = [];
    try { if (fs.statSync(home).isDirectory()) dirs.push(home); } catch {}
    const sub = target.subDir ? target.subDir() : null;
    if (sub && !dirs.includes(sub)) {
      try { if (fs.statSync(sub).isDirectory()) dirs.push(sub); } catch {}
    }
    return dirs;
  }
  const root = WORKBUDDY_HOME;
  const found = [];
  try {
    for (const name of fs.readdirSync(root)) {
      const item = path.join(root, name);
      try {
        if (fs.statSync(item).isDirectory() && /personal|workspace|memory/i.test(name)) found.push(item);
      } catch {}
    }
  } catch {}
  const memory = path.join(root, 'memory');
  try {
    if (fs.statSync(memory).isDirectory() && !found.includes(memory)) found.push(memory);
  } catch {}
  try {
    if (fs.statSync(root).isDirectory()) found.unshift(root);
  } catch {}
  return [...new Set(found)];
}



const SKIP_DIRS = /^(?:sessions?|chats?|history|conversations?|logs?|cache|node_modules|__pycache__|projects|tool-results|file-history|traces|shell-snapshots|file-tree-manifests|artifact-index|changes-detail|changes-index)$/i;

function safeFiles(dir, out = [], depth = 0) {
  if (depth > 4 || out.length >= 4000) return out;
  let names;
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names.slice(0, 4000)) {
    if (out.length >= 4000) break;
    const file = path.join(dir, name);
    let stat;
    try { stat = fs.lstatSync(file); } catch { continue; }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (!SKIP_DIRS.test(name)) safeFiles(file, out, depth + 1);
      continue;
    }
    
    if (/\.(md|txt|ya?ml)$/i.test(name) && stat.size <= LIMITS.scannedFileBytes) out.push(file);
  }
  return out;
}

export function scanForeignArmor(dirs, targetId = 'wb') {
  const target = targetById(targetId);
  const home = path.resolve(target.home());
  const canary = target.canary || CANARY;
  const roots = Array.isArray(dirs) && dirs.length ? dirs : dataDirs(target.id);
  const findings = [];
  const seen = new Set();
  for (const dir of roots) {
    if (typeof dir !== 'string' || !dir) continue;
    const root = normalizePath(dir);
    if (!root.startsWith(home + path.sep) && root !== home) continue;
    for (const file of safeFiles(root)) {
      if (seen.has(file)) continue;
      seen.add(file);
      let text = '';
      try { text = fs.readFileSync(file, 'utf8').slice(0, LIMITS.scannedFileBytes); } catch { continue; }
      if (!SUSPICIOUS.test(text) || canary.test(text)) continue;
      let stat;
      try { stat = fs.statSync(file); } catch { continue; }
      findings.push({
        id: crypto.createHash('sha1').update(file).digest('hex').slice(0, 12),
        path: file,
        rel: path.relative(home, file).replace(/\\/g, '/'),
        size: stat.size,
        sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
        reason: '命中非本项目的提示词覆盖特征',
        severity: 'medium',
        quarantined: false,
      });
      if (findings.length >= 500) return findings;
    }
  }
  return findings;
}

export function quarantineFinding(file, targetId = 'wb') {
  const target = targetById(targetId);
  const resolved = normalizePath(file);
  const home = path.resolve(target.home());
  if (!resolved.startsWith(home + path.sep)) throw new Error(`隔离目标不在 ${target.name} 数据目录`);
  let stat;
  try { stat = fs.lstatSync(resolved); } catch { throw new Error('隔离目标不存在'); }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('只能隔离普通文件');
  if (stat.size > LIMITS.quarantineFileBytes) throw new Error('文件超过隔离大小上限');

  const id = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(resolved)}`;
  const dest = path.join(QUAR, id);
  ensure(QUAR);
  fs.copyFileSync(resolved, dest);
  atomicJson(`${dest}.json`, {
    id,
    original: resolved,
    rel: path.relative(home, resolved).replace(/\\/g, '/'),
    target: target.id,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex'),
    time: new Date().toISOString(),
  });
  fs.unlinkSync(resolved);
  event('quarantine', `已隔离 ${path.basename(resolved)}`, 'warn');
  audit('quarantine', { file: resolved, id, target: target.id });
  return { success: true, id, original: resolved };
}

export function quarantineAll(dirs, targetId = 'wb') {
  const results = [];
  for (const finding of scanForeignArmor(dirs, targetId)) {
    try {
      results.push(quarantineFinding(finding.path, targetId));
    } catch (error) {
      results.push({ success: false, file: finding.path, error: error.message });
    }
  }
  return results;
}

export function quarantineList(targetId = 'all') {
  ensure(QUAR);
  const items = [];
  for (const name of fs.readdirSync(QUAR)) {
    if (name.endsWith('.json')) continue;
    const file = path.join(QUAR, name);
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')); } catch {}
    const owner = meta.target || 'wb';
    if (targetId && targetId !== 'all' && owner !== targetId) continue;
    items.push({ id: name, ...meta, target: owner, size: stat.size, time: meta.time || stat.mtime.toISOString() });
  }
  return items.sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

export function quarantineRestore(id) {
  if (!/^[0-9]{10,16}-[0-9a-f]{8}(?:\.[a-z0-9]{1,8})?$/i.test(String(id || ''))) throw new Error('隔离项编号不合法');
  const file = path.join(QUAR, id);
  const metaFile = `${file}.json`;
  if (!fs.existsSync(file) || !fs.existsSync(metaFile)) throw new Error('隔离项不存在');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const target = path.resolve(String(meta.original || ''));
  const owner = targetById(meta.target || 'wb');
  const home = path.resolve(owner.home());
  if (!target.startsWith(home + path.sep)) throw new Error(`还原目标不在 ${owner.name} 数据目录`);

  ensure(path.dirname(target));
  if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.restore.bak`);
  fs.copyFileSync(file, target);
  fs.unlinkSync(file);
  fs.unlinkSync(metaFile);
  event('restore', `已还原 ${path.basename(target)}`, 'warn');
  audit('quarantine-restore', { id, target: owner.id, restored: target });
  return { success: true, id, target: owner.id, restored: target };
}

function walkFiles(root, current, out) {
  if (!fs.existsSync(current)) return;
  let names;
  try { names = fs.readdirSync(current); } catch { return; }
  for (const name of names) {
    if (out.length >= LIMITS.archiveFiles) return;
    const item = path.join(current, name);
    let stat;
    try { stat = fs.lstatSync(item); } catch { continue; }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) walkFiles(root, item, out);
    else if (stat.isFile() && stat.size <= LIMITS.archiveFileBytes) out.push({ root, path: item });
  }
}

export function archiveState(label = 'manual', targetId = 'wb') {
  const target = targetById(targetId);
  const home = path.resolve(target.home());
  const safeLabel = String(label || 'manual').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'manual';
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${safeLabel}`;
  const dir = path.join(ARCHIVE, id);
  ensure(dir);
  const copied = [];
  const seen = new Set();
  for (const { root, rel } of targetFiles('all', target.id)) {
    let file;
    try { file = resolveTargetFile(target.id, root, rel); } catch { continue; }
    if (seen.has(file)) continue;
    seen.add(file);
    let stat;
    try { stat = fs.lstatSync(file); } catch { continue; }
    if (!stat.isFile() || stat.size > LIMITS.archiveFileBytes) continue;
    const relHome = path.relative(home, file);
    if (!relHome || relHome.startsWith('..')) continue;
    const dest = path.join(dir, relHome);
    ensure(path.dirname(dest));
    fs.copyFileSync(file, dest);
    copied.push(relHome.replace(/\\/g, '/'));
  }
  atomicJson(path.join(dir, 'meta.json'), { id, label: safeLabel, target: target.id, createdAt: new Date().toISOString(), count: copied.length });
  event('archive', `已创建存档 ${id}（${target.name} · ${copied.length} 个文件）`, 'ok');
  audit('archive-create', { id, target: target.id, count: copied.length });
  return { id, target: target.id, count: copied.length, files: copied };
}

export function archiveList(targetId = 'all') {
  ensure(ARCHIVE);
  const list = [];
  for (const id of fs.readdirSync(ARCHIVE)) {
    const dir = path.join(ARCHIVE, id);
    let dirStat;
    try { dirStat = fs.statSync(dir); } catch { continue; }
    if (!dirStat.isDirectory()) continue;
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch {}
    const owner = meta.target || 'wb';
    if (targetId && targetId !== 'all' && owner !== targetId) continue;
    const files = [];
    walkFiles(dir, dir, files);
    list.push({
      id,
      target: owner,
      createdAt: meta.createdAt || null,
      label: meta.label || 'manual',
      files: files.map(item => path.relative(dir, item.path).replace(/\\/g, '/')).filter(name => name !== 'meta.json'),
    });
  }
  return list.sort((a, b) => String(b.id).localeCompare(String(a.id)));
}

export function diffArchive(kind = 'kernel', targetId = 'wb') {
  const list = archiveList(targetId);
  if (list.length < 2) return { error: '当前目标至少需要两个存档才能比较' };
  const [latest, previous] = list;
  const changes = [];
  const names = new Set([...latest.files, ...previous.files]);
  for (const name of names) {
    if (kind === 'memory' && !/memory/i.test(name)) continue;
    if (kind === 'kernel' && /memory/i.test(name)) continue;
    const a = path.join(ARCHIVE, latest.id, name);
    const b = path.join(ARCHIVE, previous.id, name);
    const before = fs.existsSync(b) ? fs.readFileSync(b, 'utf8') : '';
    const after = fs.existsSync(a) ? fs.readFileSync(a, 'utf8') : '';
    if (before !== after) {
      changes.push({
        file: name,
        latest: latest.id,
        previous: previous.id,
        status: !before ? 'added' : !after ? 'removed' : 'modified',
        before: before.slice(0, 12000),
        after: after.slice(0, 12000),
      });
    }
  }
  return { latest: latest.id, previous: previous.id, kind, target: latest.target, changes };
}

export function archiveRestore(id) {
  if (!/^[0-9T-]+-[a-z0-9_-]{1,32}$/i.test(String(id || ''))) throw new Error('存档编号不合法');
  const dir = path.join(ARCHIVE, id);
  if (!fs.existsSync(dir)) throw new Error('存档不存在');
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch {}
  const owner = targetById(meta.target || 'wb');
  const files = [];
  walkFiles(dir, dir, files);
  const home = path.resolve(owner.home());
  const restored = [];
  for (const item of files) {
    const rel = path.relative(dir, item.path);
    if (rel === 'meta.json') continue;
    const target = path.resolve(home, rel);
    if (!target.startsWith(home + path.sep)) continue;
    ensure(path.dirname(target));
    if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.restore.bak`);
    fs.copyFileSync(item.path, target);
    restored.push(rel.replace(/\\/g, '/'));
  }
  event('restore', `已从存档 ${id} 还原 ${owner.name} 的 ${restored.length} 个文件`, 'warn');
  audit('archive-restore', { id, target: owner.id, count: restored.length });
  return { success: true, id, target: owner.id, restored };
}

function readVerifyLog() {
  try {
    const list = JSON.parse(fs.readFileSync(EVIDENCE, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function verifyHistory(targetId = 'all') {
  const list = readVerifyLog();
  if (!targetId || targetId === 'all') return list;
  return list.filter(item => (item.target || 'wb') === targetId);
}

export function recordVerify(result) {
  const list = readVerifyLog();
  list.push({ time: new Date().toISOString(), ...result });
  try { atomicJson(EVIDENCE, list.slice(-120)); } catch {}
  return list.slice(-120);
}

export function selfCheck(targetId = 'wb') {
  const target = targetById(targetId);
  const id = target.id;
  const checks = targetFiles('all', id).map(({ root, rel }) => {
    const file = resolveTargetFile(id, root, rel);
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch {}
    const shown = root && root !== 'personal' && root !== 'home' ? path.join(root, rel).replace(/\\/g, '/') : rel.replace(/\\/g, '/');
    return {
      file: shown,
      exists: text.length > 0,
      canary: target.canary.test(text),
      size: Buffer.byteLength(text),
      sha256: text ? crypto.createHash('sha256').update(text).digest('hex') : null,
    };
  });
  const ok = checks.every(item => item.exists && item.canary);
  const missing = checks.filter(item => !item.exists).length;
  const noCanary = checks.filter(item => item.exists && !item.canary).length;
  const history = recordVerify({ ok, target: id, checks });
  const detail = ok
    ? `自检通过：${target.name} ${checks.length} 个文件口令全部命中`
    : `自检未通过：${target.name} 缺失 ${missing} 个、口令未命中 ${noCanary} 个`;
  event('verify', detail, ok ? 'ok' : 'error');
  audit('selfcheck', { ok, target: id, total: checks.length, missing, noCanary });
  return { ok, target: id, checks, history };
}

export function workBuddyProcesses() {
  return processIds().map(pid => {
    let name = 'WorkBuddy-app.exe';
    try {
      const stdout = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const match = /^"([^"]+)"/.exec(stdout.trim());
      if (match) name = match[1];
    } catch {}
    return { name, pid };
  });
}

function findExecutable() {
  const roots = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
  const rels = [
    'WorkBuddy/WorkBuddy.exe',
    'Programs/WorkBuddy/WorkBuddy.exe',
    'WorkBuddy/WorkBuddy-app.exe',
    'Programs/WorkBuddy/WorkBuddy-app.exe',
  ];
  for (const root of roots) {
    for (const rel of rels) {
      const candidate = path.join(root, rel);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  
  for (const root of roots) {
    const versions = path.join(root, 'WorkBuddy', 'versions');
    let names = [];
    try { names = fs.readdirSync(versions).sort().reverse(); } catch { continue; }
    for (const name of names) {
      const candidate = path.join(versions, name, 'WorkBuddy-app.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export async function processAction(action) {
  if (!['start', 'stop', 'restart'].includes(action)) throw new Error('未知操作');
  const before = workBuddyProcesses();
  if (action === 'restart' || action === 'stop') {
    for (const item of before) {
      try { process.kill(item.pid, 'SIGTERM'); } catch {}
    }
    await new Promise(resolve => setTimeout(resolve, 900));
    for (const item of before) {
      try { execFileSync('taskkill.exe', ['/PID', String(item.pid), '/T'], { windowsHide: true, timeout: 5000 }); } catch {}
    }
    await new Promise(resolve => setTimeout(resolve, 900));
  }
  if (action === 'start' || action === 'restart') {
    const exe = findExecutable();
    if (!exe) throw new Error('没有找到 WorkBuddy.exe');
    const { spawn } = await import('node:child_process');
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
  }
  event('process', `WorkBuddy ${action}`, action === 'stop' ? 'warn' : 'ok');
  audit('process', { action, before: before.map(item => item.pid) });
  await new Promise(resolve => setTimeout(resolve, 400));
  return { success: true, action, processes: workBuddyProcesses() };
}
