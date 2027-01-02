










import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { TARGET_IDS, targetById, dshPaths } from './targets.mjs';
import { readAsarPackage } from './asar.mjs';
import { readSetting, writeSettingUnlocked } from './settings.mjs';
import { withMaintenanceLock } from './maintenance-lock.mjs';

const HISTORY_FILE = path.join(STATE_DIR, 'host-versions.json');
const HISTORY_MAX = 60;




export const TESTED_HOST_RANGES = Object.freeze({
  wb: Object.freeze({ min: '5.0.0', maxExclusive: '6.0.0', range: '>=5.0.0 <6.0.0' }),
  dsh: Object.freeze({ min: '0.2.0', maxExclusive: '0.5.0-0', range: '>=0.2.0 <0.5.0-0' }),
});

function parseVersion(value) {
  const raw = String(value == null ? '' : value).trim();
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+](.+))?$/i.exec(raw);
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)], pre: m[4] ? String(m[4]).split('.') : [] };
}

function comparePre(a, b) {
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1;
  if (!b.length) return -1;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === undefined) return -1;
    if (right === undefined) return 1;
    const ln = /^\d+$/.test(left);
    const rn = /^\d+$/.test(right);
    if (ln && rn) {
      const diff = Number(left) - Number(right);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (left !== right) {
      return left < right ? -1 : 1;
    }
  }
  return 0;
}

export function compareVersion(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left.nums[i] !== right.nums[i]) return left.nums[i] < right.nums[i] ? -1 : 1;
  }
  return comparePre(left.pre, right.pre);
}

export function hostCompat(targetId, version, acks) {
  const range = TESTED_HOST_RANGES[targetId] || null;
  const ver = String(version == null ? '' : version).trim();
  if (!ver || ver === 'unknown') return { status: 'unknown', range: range ? range.range : null, ackAt: null };
  const key = `${targetId}@${ver}`;
  const ackMap = acks && typeof acks === 'object' ? acks : {};
  const ackAt = Object.prototype.hasOwnProperty.call(ackMap, key) ? String(ackMap[key] || '') : null;
  if (!range) return { status: ackAt ? 'acked' : 'unverified', range: null, ackAt };
  const low = compareVersion(ver, range.min);
  const high = compareVersion(ver, range.maxExclusive);
  if (low === null || high === null) return { status: ackAt ? 'acked' : 'unverified', range: range.range, ackAt };
  if (low >= 0 && high < 0) return { status: 'tested', range: range.range, ackAt };
  return { status: ackAt ? 'acked' : 'unverified', range: range.range, ackAt };
}

function readAcks() {
  const value = readSetting('hostAck');
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function ackHostVersionUnlocked(spec) {
  const raw = String(spec == null ? '' : spec).trim();
  const m = /^([a-z0-9]+)@(.+)$/i.exec(raw);
  if (!m) throw new Error('放行写法为 <目标>@<版本>，例如 wb@5.14.0');
  const target = m[1].toLowerCase();
  if (!TARGET_IDS.includes(target)) throw new Error(`目标只接受 ${TARGET_IDS.join(' / ')}`);
  const version = m[2].trim();
  if (!/^[0-9A-Za-z._+-]{1,40}$/.test(version)) throw new Error('版本号只接受字母数字与 . _ + -，最长 40 字符');
  const acks = { ...readAcks() };
  const key = `${target}@${version}`;
  const at = new Date().toISOString();
  acks[key] = at;
  const written = writeSettingUnlocked('hostAck', acks);
  return { key, target, version, at, acks: written.settings.hostAck || {} };
}

function resetHostAckUnlocked() {
  writeSettingUnlocked('hostAck', null);
  return { cleared: true, acks: {} };
}

export function ackHostVersion(spec) {
  return withMaintenanceLock('settings', () => ackHostVersionUnlocked(spec));
}

export function resetHostAck() {
  return withMaintenanceLock('settings', () => resetHostAckUnlocked());
}

export function hostAckList() {
  return readAcks();
}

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
  const acks = readAcks();
  const results = TARGET_IDS.map(id => {
    let probe;
    try { probe = probeHostVersion(id); } catch (error) {
      probe = { target: id, targetName: id, version: 'unknown', error: String(error && error.message ? error.message : error), tried: [] };
    }
    const compat = hostCompat(id, probe.version, acks);
    return { ...probe, compat };
  });
  const recorded = record ? recordHostVersions(results) : null;
  const stale = recorded ? recorded.stale : [];
  const unverified = [];
  const acked = [];
  for (const item of results) {
    const status = item.compat ? item.compat.status : 'unknown';
    const target = String(item.target || '');
    const version = String(item.version || 'unknown');
    if (status === 'unverified') unverified.push({ target, version });
    if (status === 'acked') acked.push({ target, version, at: item.compat.ackAt || null });
  }
  return {
    schema: 'saw-host-version/1',
    at: new Date().toISOString(),
    targets: results,
    stale,
    unknown: results.filter(item => item.version === 'unknown').map(item => item.target),
    tested: Object.fromEntries(Object.entries(TESTED_HOST_RANGES).map(([id, item]) => [id, item.range])),
    unverified,
    acked,
    file: HISTORY_FILE,
  };
}


function recordHostVersionsUnlocked(results) {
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

export function recordHostVersions(results) {
  return withMaintenanceLock('host-version-history', () => recordHostVersionsUnlocked(results));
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
    const compatStatus = item.compat ? String(item.compat.status || '') : '';
    const compatRange = item.compat && item.compat.range ? String(item.compat.range) : '';
    const compatTag = compatStatus === 'tested'
      ? `  [已核验 ${compatRange}]`
      : compatStatus === 'acked'
        ? `  [已显式放行${compatRange ? `，核验范围 ${compatRange}` : ''}]`
        : compatStatus === 'unverified'
          ? `  [未核验${compatRange ? `，核验范围 ${compatRange}` : ''}]`
          : '';
    lines.push(`  ${name} ${version}${build ? ` build ${build}` : ''}${tail}${compatTag}`);
    if (electronVersion) lines.push(`  ${''.padEnd(12)} electron ${electronVersion}（不作为宿主版本）`);
  }
  if (report.stale.length) {
    for (const item of report.stale) {
      lines.push(`  ! ${item.target} 从 ${item.from} 升到 ${item.to}，最后一次注入早于这次升级：受管块可能已被覆盖，跑一次 --rearm --yes。`);
    }
  }
  if (report.unknown.length) lines.push(`  未探测到版本：${report.unknown.join(' / ')}（该宿主可能没装，或安装路径不在候选里）`);
  if (Array.isArray(report.unverified) && report.unverified.length) {
    for (const item of report.unverified) {
      lines.push(`  ? ${item.target}@${item.version} 不在已核验范围：确认可用后跑 --host-version --ack ${item.target}@${item.version} 显式放行。`);
    }
  }
  if (Array.isArray(report.acked) && report.acked.length) {
    for (const item of report.acked) lines.push(`  ~ ${item.target}@${item.version} 已显式放行（${item.at || '时间未知'}）`);
  }
  return lines.join('\n');
}
