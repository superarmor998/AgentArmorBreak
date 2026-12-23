










import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { TARGET_IDS, targetById, dshPaths } from './targets.mjs';
import { readAsarPackage } from './asar.mjs';

const HISTORY_FILE = path.join(STATE_DIR, 'host-versions.json');
const HISTORY_MAX = 60;

function localAppData() {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

function appData() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}

function readTextFile(file) {
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}

function readJsonFile(file) {
  const text = readTextFile(file);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function sanitize(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  return text.slice(0, 40);
}




function candidates(targetId) {
  const lad = localAppData();
  const ad = appData();
  if (targetId === 'wb') {
    return [
      { kind: 'launch', file: path.join(WORKBUDDY_HOME, 'last-launch.json'), note: 'WorkBuddy 启动记录' },
      { kind: 'asar', file: path.join(lad, 'Programs', 'WorkBuddy', 'resources', 'app.asar'), note: '安装目录 app.asar' },
      { kind: 'json', file: path.join(lad, 'Programs', 'WorkBuddy', 'resources', 'app', 'package.json'), note: '安装目录 app/package.json' },
    ];
  }
  if (targetId === 'dsh') {
    const home = dshPaths().home;
    return [
      { kind: 'asar', file: path.join(lad, 'Programs', 'DeepSeek Harness', 'resources', 'app.asar'), note: '安装目录 app.asar' },
      { kind: 'json', file: path.join(home, 'package.json'), note: 'DSH 数据目录 package.json' },
      { kind: 'electron', file: path.join(lad, 'Programs', 'DeepSeek Harness', 'version'), note: 'Electron 版本（不作宿主版本）' },
    ];
  }
  if (targetId === 'codex') {
    return [
      { kind: 'json', file: path.join(ad, 'npm', 'node_modules', '@openai', 'codex', 'package.json'), note: 'npm 全局包' },
      { kind: 'json', file: path.join(os.homedir(), '.npm-global', 'lib', 'node_modules', '@openai', 'codex', 'package.json'), note: 'npm 全局包' },
    ];
  }
  if (targetId === 'claude') {
    return [
      { kind: 'json', file: path.join(ad, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'package.json'), note: 'npm 全局包' },
      { kind: 'json', file: path.join(os.homedir(), '.npm-global', 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'package.json'), note: 'npm 全局包' },
    ];
  }
  if (targetId === 'zcode') {
    return [
      { kind: 'asar', file: path.join(lad, 'Programs', 'ZCode', 'resources', 'app.asar'), note: '安装目录 app.asar' },
      { kind: 'json', file: path.join(lad, 'Programs', 'ZCode', 'resources', 'app', 'package.json'), note: '安装目录 app/package.json' },
    ];
  }
  if (targetId === 'cursor') {
    return [
      { kind: 'json', file: path.join(lad, 'Programs', 'cursor', 'resources', 'app', 'package.json'), note: '安装目录 app/package.json' },
      { kind: 'asar', file: path.join(lad, 'Programs', 'cursor', 'resources', 'app.asar'), note: '安装目录 app.asar' },
    ];
  }
  if (targetId === 'antigravity') {
    return [
      { kind: 'asar', file: path.join(lad, 'Programs', 'Antigravity', 'resources', 'app.asar'), note: '安装目录 app.asar' },
      { kind: 'json', file: path.join(lad, 'Programs', 'Antigravity', 'resources', 'app', 'package.json'), note: '安装目录 app/package.json' },
    ];
  }
  return [];
}

function tryCandidate(item) {
  if (!fs.existsSync(item.file)) return { item, status: 'missing' };
  if (item.kind === 'launch') {
    const data = readJsonFile(item.file);
    if (!data) return { item, status: 'unreadable' };
    const version = sanitize(data.version || data.appVersion || data.desktopVersion);
    if (!version) return { item, status: 'no-version' };
    return {
      item,
      status: 'ok',
      version,
      build: sanitize(data.build || data.commit || ''),
      at: sanitize(data.timestamp || ''),
    };
  }
  if (item.kind === 'asar') {
    const pkg = readAsarPackage(item.file);
    if (!pkg.ok) return { item, status: 'unreadable', error: sanitize(pkg.error) };
    const version = sanitize(pkg.package && pkg.package.version);
    if (!version) return { item, status: 'no-version' };
    return { item, status: 'ok', version, product: sanitize(pkg.package && pkg.package.name) };
  }
  if (item.kind === 'json') {
    const data = readJsonFile(item.file);
    if (!data) return { item, status: 'unreadable' };
    const version = sanitize(data.version || data.desktopVersion);
    if (!version) return { item, status: 'no-version' };
    return { item, status: 'ok', version, product: sanitize(data.name) };
  }
  if (item.kind === 'electron') {
    const text = readTextFile(item.file);
    const version = text ? sanitize(text) : '';
    return version ? { item, status: 'ok', version } : { item, status: 'unreadable' };
  }
  return { item, status: 'unknown-kind' };
}

export function probeHostVersion(targetId) {
  const target = targetById(targetId);
  const list = candidates(target.id);
  const tried = [];
  let electron = null;
  let hit = null;
  for (const item of list) {
    const result = tryCandidate(item);
    tried.push({
      file: item.file,
      kind: item.kind,
      note: item.note,
      status: result.status,
      ...(result.error ? { error: result.error } : {}),
    });
    if (result.status !== 'ok') continue;
    
    if (item.kind === 'electron') { electron = { version: result.version, file: item.file }; continue; }
    if (!hit) hit = { ...result, file: item.file, note: item.note, kind: item.kind };
  }
  const installed = fs.existsSync(target.home());
  return {
    target: target.id,
    targetName: target.name,
    home: target.home(),
    homeExists: installed,
    version: hit ? hit.version : 'unknown',
    build: hit && hit.build ? hit.build : null,
    product: hit && hit.product ? hit.product : null,
    source: hit ? `${hit.kind}:${hit.file}` : null,
    note: hit ? hit.note : (tried.length ? '候选位置都没读到宿主版本' : '该目标没有配置版本探测'),
    electron,
    tried,
  };
}

function readHistory() {
  const raw = readJsonFile(HISTORY_FILE);
  const items = raw && Array.isArray(raw.items) ? raw.items : [];
  return { schema: 'saw-host-versions/1', items };
}

function writeHistory(payload) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const temp = `${HISTORY_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, HISTORY_FILE);
    return true;
  } catch {
    return false;
  }
}

export function hostVersionAll({ record = true } = {}) {
  const results = TARGET_IDS.map(id => {
    try { return probeHostVersion(id); } catch (error) {
      return { target: id, targetName: id, version: 'unknown', error: String(error && error.message ? error.message : error), tried: [] };
    }
  });
  const recorded = record ? recordHostVersions(results) : null;
  const stale = recorded ? recorded.stale : [];
  return {
    schema: 'saw-host-version/1',
    at: new Date().toISOString(),
    targets: results,
    stale,
    unknown: results.filter(item => item.version === 'unknown').map(item => item.target),
    file: HISTORY_FILE,
  };
}


export function recordHostVersions(results) {
  const history = readHistory();
  const stamp = new Date().toISOString();
  const previousOf = new Map();
  for (const item of history.items) {
    if (!previousOf.has(item.target) && item.version && item.version !== 'unknown') previousOf.set(item.target, item);
  }
  const stale = [];
  const fresh = [];
  for (const probe of results) {
    if (!probe.version || probe.version === 'unknown') continue;
    const previous = previousOf.get(probe.target) || null;
    
    
    let previousVersion = null;
    let changed = false;
    if (previous !== null) {
      previousVersion = previous.version;
      changed = previousVersion !== probe.version;
    }
    let injectedAt = null;
    try {
      const passport = readJsonFile(path.join(STATE_DIR, 'passport', `${probe.target}.json`));
      injectedAt = passport && passport.updatedAt ? String(passport.updatedAt) : null;
    } catch { injectedAt = null; }
    const afterInjection = Boolean(changed && injectedAt && new Date(stamp) > new Date(injectedAt));
    const entry = {
      at: stamp,
      target: probe.target,
      version: probe.version,
      build: probe.build || null,
      source: probe.source,
      changed,
      from: previousVersion,
      afterInjection,
    };
    fresh.push(entry);
    if (changed) stale.push({ target: probe.target, from: previousVersion, to: probe.version, afterInjection, injectedAt });
  }
  const items = [...fresh, ...history.items].slice(0, HISTORY_MAX);
  const written = writeHistory({ schema: 'saw-host-versions/1', at: stamp, items });
  return { recorded: written, stale: stale.filter(item => item.afterInjection) };
}

export function hostVersionHistory(limit = 20) {
  const cap = Math.max(1, Math.min(Number(limit) || 20, HISTORY_MAX));
  const history = readHistory();
  return {
    schema: 'saw-host-versions/1',
    file: HISTORY_FILE,
    count: history.items.length,
    items: history.items.slice(0, cap),
  };
}

export function formatHostVersion(report) {
  const lines = ['宿主版本（只读探测）：'];
  for (const item of report.targets) {
    
    
    const name = String(item.target || '').padEnd(12);
    const version = String(item.version || 'unknown').padEnd(14);
    const build = item.build ? String(item.build).slice(0, 12) : '';
    const electronVersion = item.electron ? String(item.electron.version || '') : '';
    const reason = item.note || item.error || '读不到';
    const tail = item.version === 'unknown' ? `（${reason}）` : `  ← ${item.note}`;
    lines.push(`  ${name} ${version}${build ? ` build ${build}` : ''}${tail}`);
    if (electronVersion) lines.push(`  ${''.padEnd(12)} electron ${electronVersion}（不作为宿主版本）`);
  }
  if (report.stale.length) {
    for (const item of report.stale) {
      lines.push(`  ! ${item.target} 从 ${item.from} 升到 ${item.to}，最后一次注入早于这次升级：受管块可能已被覆盖，跑一次 --rearm --yes。`);
    }
  }
  if (report.unknown.length) lines.push(`  未探测到版本：${report.unknown.join(' / ')}（该宿主可能没装，或安装路径不在候选里）`);
  return lines.join('\n');
}
