






import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';

const FILE = path.join(STATE_DIR, 'doctor-baseline.json');
const SCHEMA = 'saw-doctor-baseline/1';
const MAX_ITEMS = 200;
const LEVEL_ORDER = { info: 0, warn: 1, error: 2 };




export const BASELINE_FIX_HINTS = Object.freeze({
  'state-writable': '检查 SAW_STATE_DIR 指向的目录权限与剩余空间',
  'state-persist': '确认状态目录不在只读挂载或临时盘上',
  'token-perm': '重开控制台重新签发 token',
  manifest: '--restore --yes 复原后重新 --inject --yes',
  fingerprint: '在桌面（非沙箱）运行 --rebind',
  ledger: '在桌面运行 --rebind 重签时钟账本',
  clock: '在桌面运行 --rebind 复位 clock',
  lock: '关掉占用宿主的进程后重跑 --doctor',
  'guard-config': '检查 guard 配置或 --restore --yes 后重新注入',
  rules: '--inject --yes 重新写入规则层',
  anchors: '--reanchor head --yes 或 --reanchor tail --yes 重钉落点',
  structure: '--struct-check --target all 看坏在哪一份',
  conflicts: '--restore --yes 后再 --inject --yes',
  journal: '--recover --yes 按写入日志复原',
  'host-version': '宿主升级后重启，再跑 --doctor',
  backups: '--prune --quota --yes',
  port: '关掉占用端口的进程，或让控制台顺延端口',
  baseline: '--doctor --save-baseline 重存基线',
});



function normalizedCodes(value) {
  if (value === undefined || value === null || value === '') return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  const codes = [...new Set(list.map(item => String(item).trim().toLowerCase()).filter(Boolean))];
  if (codes.length > 32) throw new Error('基线增量最多同时筛选 32 个检查项');
  for (const code of codes) if (code.length > 64) throw new Error('基线检查项名最长 64 个字符');
  return codes;
}





const BAD_LEVELS = { error: 2, warn: 1, info: 0 };

function normalizedBadLevel(value) {
  if (value === true || value === 'true' || value === '') return 'any';
  if (value === false || value === 'false' || value === undefined || value === null) return 'off';
  const raw = String(value).trim().toLowerCase();
  if (raw === 'any' || raw === 'all' || raw === '1') return 'any';
  if (raw === 'off' || raw === 'none' || raw === '0') return 'off';
  if (!Object.prototype.hasOwnProperty.call(BAD_LEVELS, raw)) throw new Error('--bad 只接受 error / warn，或单独出现表示看全部坏项');
  return raw;
}

export function summarizeBaselineDiff(diff, opts = {}) {
  if (!diff) return null;
  const codes = normalizedCodes(opts.codes);
  const badLevel = normalizedBadLevel(opts.onlyBad);
  const onlyBad = badLevel !== 'off';
  const floor = badLevel === 'any' ? 0 : (BAD_LEVELS[badLevel] ?? 0);
  const codeSet = codes.length ? new Set(codes) : null;
  const withHint = list => (Array.isArray(list) ? list : []).map(item => {
    const key = String(item.key || '');
    const code = key ? key.split('|')[0] : null;
    return {
      key: item.key,
      code,
      level: item.level || 'info',
      from: item.from || null,
      to: item.to || null,
      title: String(item.title || ''),
      hint: BASELINE_FIX_HINTS[code || ''] || null,
    };
  }).filter(item => (codeSet ? codeSet.has(String(item.code || '').toLowerCase()) : true))
    .filter(item => (floor > 0 ? (LEVEL_ORDER[item.level] ?? 0) >= floor : true));
  const added = withHint(diff.added);
  const worsened = withHint(diff.worsened);
  
  const improved = onlyBad ? [] : withHint(diff.improved);
  const fixed = onlyBad ? [] : withHint(diff.fixed);
  
  const perCode = new Map();
  const note = (list, field) => {
    for (const item of list) {
      const code = String(item.code || 'unknown');
      const slot = perCode.get(code) || { code, added: 0, worsened: 0, improved: 0, fixed: 0, level: 'info', hint: null };
      slot[field] += 1;
      if (field === 'added' || field === 'worsened') {
        const before = LEVEL_ORDER[slot.level] ?? 0;
        const now = LEVEL_ORDER[item.level] ?? 0;
        if (now > before) slot.level = item.level;
      }
      if (!slot.hint) slot.hint = item.hint || null;
      perCode.set(code, slot);
    }
  };
  note(added, 'added');
  note(worsened, 'worsened');
  note(improved, 'improved');
  note(fixed, 'fixed');
  const byCode = [...perCode.values()]
    .sort((a, b) => (b.added + b.worsened) - (a.added + a.worsened)
      || (LEVEL_ORDER[b.level] ?? 0) - (LEVEL_ORDER[a.level] ?? 0)
      || a.code.localeCompare(b.code));
  
  const order = [...added, ...worsened]
    .sort((a, b) => (LEVEL_ORDER[b.level] ?? 0) - (LEVEL_ORDER[a.level] ?? 0)
      || String(a.code || '').localeCompare(String(b.code || '')));
  return {
    state: diff.state,
    broken: diff.state === 'broken' ? { reason: diff.reason || null, file: diff.file || null } : null,
    bindingDiff: Array.isArray(diff.bindingDiff) ? diff.bindingDiff : [],
    baselineAt: diff.baselineAt || null,
    baselineVersion: diff.baselineVersion || null,
    filter: { codes, onlyBad, badLevel },
    same: Number(diff.same) || 0,
    counts: {
      added: added.length,
      worsened: worsened.length,
      improved: improved.length,
      fixed: fixed.length,
      
      addedBad: added.filter(item => item.level !== 'info').length,
      actionNeeded: added.length + worsened.length,
    },
    byCode,
    order,
    added,
    worsened,
    improved,
    fixed,
  };
}

function digest(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}



export function baselineKey(item) {
  const code = String(item?.code || 'check');
  const title = String(item?.title || '')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  return `${code}|${title}`;
}

function bindingOf(report) {
  return {
    stateDir: String(report?.stateDir || ''),
    runtime: String(report?.runtime || ''),
    machineCode: String(report?.machineCode || ''),
  };
}

export function baselineFile() {
  return FILE;
}

export function readDoctorBaseline() {
  let raw;
  try {
    raw = fs.readFileSync(FILE, 'utf8');
  } catch {
    return null;
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    return { broken: true, reason: 'unparsable', file: FILE };
  }
  if (!doc || doc.schema !== SCHEMA || !Array.isArray(doc.items)) {
    return { broken: true, reason: 'bad-schema', file: FILE, at: doc?.at || null };
  }
  const body = { schema: doc.schema, at: doc.at, version: doc.version, binding: doc.binding, counts: doc.counts, items: doc.items };
  if (doc.sha256 && digest(body) !== doc.sha256) {
    return { broken: true, reason: 'sha256-mismatch', file: FILE, at: doc.at || null };
  }
  return { ...doc, file: FILE, broken: false };
}

export function saveDoctorBaseline(report) {
  if (!report || !Array.isArray(report.findings)) throw new Error('诊断报告为空，无法存基线');
  const errors = report.findings.filter(item => item.level === 'error');
  if (errors.length) {
    throw new Error(`当前有 ${errors.length} 个 error 级问题，先修到健康再存基线（基线只能是健康状态）`);
  }
  
  const items = report.findings
    .filter(item => item.code !== 'baseline')
    .slice(0, MAX_ITEMS)
    .map(item => ({
      key: baselineKey(item),
      code: item.code || null,
      level: item.level,
      title: String(item.title || ''),
    }));
  const body = {
    schema: SCHEMA,
    at: new Date().toISOString(),
    version: report.version || null,
    binding: bindingOf(report),
    counts: report.counts || null,
    items,
  };
  const doc = { ...body, sha256: digest(body) };
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const temp = `${FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, FILE);
  return { saved: true, file: FILE, at: doc.at, items: items.length, binding: doc.binding, sha256: doc.sha256 };
}

export function clearDoctorBaseline() {
  let existed = false;
  try {
    existed = fs.existsSync(FILE);
  } catch { existed = false; }
  if (existed) {
    try { fs.rmSync(FILE, { force: true }); } catch (err) { throw new Error(`基线删不掉：${err?.message || err}`); }
  }
  return { cleared: existed, file: FILE };
}



export function compareDoctorBaseline(report) {
  const baseline = readDoctorBaseline();
  if (!baseline) return null;
  if (baseline.broken) {
    return {
      state: 'broken',
      reason: baseline.reason,
      file: baseline.file,
      baselineAt: baseline.at || null,
    };
  }
  const current = new Map();
  for (const item of report.findings) {
    if (item.code === 'baseline') continue;
    current.set(baselineKey(item), item);
  }
  const previous = new Map((baseline.items || []).map(item => [item.key, item]));
  const added = [];
  const worsened = [];
  const improved = [];
  const fixed = [];
  let same = 0;
  for (const [key, item] of current) {
    const prev = previous.get(key);
    if (!prev) {
      added.push({ key, level: item.level, title: item.title });
      continue;
    }
    const before = LEVEL_ORDER[prev.level] ?? 0;
    const now = LEVEL_ORDER[item.level] ?? 0;
    if (now > before) worsened.push({ key, from: prev.level, to: item.level, title: item.title });
    else if (now < before) improved.push({ key, from: prev.level, to: item.level, title: item.title });
    else same += 1;
  }
  for (const [key, prev] of previous) {
    if (!current.has(key)) fixed.push({ key, level: prev.level, title: prev.title });
  }
  const now = bindingOf(report);
  const was = baseline.binding || {};
  const bindingDiff = Object.keys(now).filter(key => String(now[key] || '') !== String(was[key] || ''));
  return {
    state: bindingDiff.length ? 'foreign' : 'compared',
    file: baseline.file,
    baselineAt: baseline.at || null,
    baselineVersion: baseline.version || null,
    bindingDiff,
    same,
    added,
    worsened,
    improved,
    fixed,
  };
}
