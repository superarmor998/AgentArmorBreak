






import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';

const FILE = path.join(STATE_DIR, 'doctor-baseline.json');
const SCHEMA = 'saw-doctor-baseline/1';
const MAX_ITEMS = 200;
const LEVEL_ORDER = { info: 0, warn: 1, error: 2 };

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
