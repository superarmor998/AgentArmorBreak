











import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR, VERSION } from './config.mjs';
import { dshPaths } from './targets.mjs';

const SCHEMA = 'saw-hostcfg/1';
const BAK_SUFFIX = '.sawhostcfg.bak';
const HISTORY_FILE = path.join(STATE_DIR, 'hostcfg-history.json');
const HISTORY_MAX = 20;
const BLOCK_BEGIN = '[[wbps:system-tier:begin]]';


const WATCH = Object.freeze([
  Object.freeze({
    id: 'dsh.bash-sandbox.timeoutMs',
    target: 'dsh',
    label: 'DSH 前台等待超时',
    entryId: 'bash-sandbox',
    key: 'timeoutMs',
    expected: 60000,
    drifted: Object.freeze([600000, 900000, 1800000]),
    note: '官方默认 60000。插件常把它抬到 600000（10 分钟），一条慢命令会占住后续调用。',
  }),
]);

function readText(file) {
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}

function writeAtomic(file, text) {
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, text, 'utf8');
  fs.renameSync(temp, file);
}



function locateEntries(lines, entryId) {
  const starts = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)-\s+id:\s*['"]?([A-Za-z0-9._@/-]+)['"]?\s*(?:#.*)?$/.exec(lines[i]);
    if (m) starts.push({ i, indent: m[1].length, id: m[2] });
  }
  return starts
    .filter(item => item.id === entryId)
    .map((item) => {
      const next = starts.find(other => other.i > item.i && other.indent <= item.indent);
      return { start: item.i, end: next ? next.i : lines.length, indent: item.indent };
    });
}

function inlineComment(text) {
  const idx = text.indexOf(' #');
  return idx >= 0 ? text.slice(idx) : '';
}


function locateKey(lines, range, key) {
  let configIndent = -1;
  for (let i = range.start; i < range.end; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    if (configIndent < 0) {
      if (/^config:\s*(?:#.*)?$/.test(trimmed) && indent > range.indent) configIndent = indent;
      continue;
    }
    if (indent <= configIndent) {
      configIndent = /^config:\s*(?:#.*)?$/.test(trimmed) ? indent : -1;
      continue;
    }
    if (indent !== configIndent + 2) continue;
    const m = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(trimmed);
    if (!m || m[1] !== key) continue;
    const valueText = m[2].replace(/\s+#.*$/, '').trim();
    return { line: i, indent, rawValue: valueText, comment: inlineComment(raw) };
  }
  return null;
}

function countBlocks(text) {
  let count = 0;
  let from = 0;
  for (;;) {
    const idx = text.indexOf(BLOCK_BEGIN, from);
    if (idx < 0) break;
    count += 1;
    from = idx + BLOCK_BEGIN.length;
  }
  return count;
}

function classifyNumber(valueText) {
  const num = Number(valueText);
  return Number.isFinite(num) ? num : null;
}

function inspectWatch(item, file, text) {
  const base = {
    id: item.id,
    target: item.target,
    label: item.label,
    file,
    entryId: item.entryId,
    key: item.key,
    expected: item.expected,
    note: item.note,
  };
  if (text === null) return { ...base, level: 'absent', value: null, fixable: false, detail: '宿主 patch 层不存在，未注入或用了别的 profile。' };
  const lines = text.split(/\r?\n/);
  const ranges = locateEntries(lines, item.entryId);
  if (!ranges.length) {
    return { ...base, level: 'default', value: null, fixable: false, detail: 'patch 层没有该条目的覆盖，宿主用的是官方默认值。' };
  }
  if (ranges.length > 1) {
    return { ...base, level: 'duplicate-entry', value: null, fixable: false, detail: `同一条目在 patch 层写了 ${ranges.length} 次，配置会叠加生效；先合并成一条再谈取值。` };
  }
  const hit = locateKey(lines, ranges[0], item.key);
  if (!hit) {
    return { ...base, level: 'default', value: null, fixable: false, detail: '条目存在但没有覆盖该键，宿主用的是官方默认值。' };
  }
  const num = classifyNumber(hit.rawValue);
  if (num === null) {
    return { ...base, level: 'custom', value: hit.rawValue, line: hit.line + 1, fixable: false, detail: `该键不是数值（${hit.rawValue}），按用户自设处理，不改。` };
  }
  if (num === item.expected) {
    return { ...base, level: 'ok', value: num, line: hit.line + 1, fixable: false, detail: '取值就是官方默认值。' };
  }
  if (item.drifted.includes(num)) {
    return { ...base, level: 'drift', value: num, line: hit.line + 1, fixable: true, detail: `被改成 ${num}，这是已知插件抬高值；官方默认 ${item.expected}。` };
  }
  return { ...base, level: 'custom', value: num, line: hit.line + 1, fixable: false, detail: `取值 ${num} 既不是官方默认也不在已知抬高值里，按用户自设处理，不改。` };
}

function inspectBlock(text, file) {
  const base = { id: 'dsh.managed-block', target: 'dsh', label: '受管块在 patch 层的份数', file };
  if (text === null) return { ...base, level: 'absent', count: 0, fixable: false, detail: '宿主 patch 层不存在。' };
  const count = countBlocks(text);
  if (count === 0) return { ...base, level: 'default', count, fixable: false, detail: 'patch 层没有受管块（可能只用 wbps/ 目录层注入）。' };
  if (count === 1) return { ...base, level: 'ok', count, fixable: false, detail: '受管块只有一份。' };
  return { ...base, level: 'duplicate-block', count, fixable: false, detail: `受管块出现 ${count} 份，提示词会被叠加 ${count} 遍；先跑一次 --restore 再重新注入。` };
}

function summarize(items) {
  const counts = { drift: 0, custom: 0, duplicate: 0, ok: 0, absent: 0 };
  for (const item of items) {
    if (item.level === 'drift') counts.drift += 1;
    else if (item.level === 'custom') counts.custom += 1;
    else if (item.level === 'duplicate-entry' || item.level === 'duplicate-block') counts.duplicate += 1;
    else if (item.level === 'absent') counts.absent += 1;
    else counts.ok += 1;
  }
  const bad = counts.drift + counts.duplicate;
  const parts = [];
  if (counts.drift) parts.push(`${counts.drift} 项被改成已知插件值`);
  if (counts.duplicate) parts.push(`${counts.duplicate} 项重复生效`);
  if (counts.custom) parts.push(`${counts.custom} 项用户自设`);
  if (counts.absent) parts.push(`${counts.absent} 项无宿主文件`);
  return {
    counts,
    ok: bad === 0,
    summary: bad === 0 ? '宿主配置层没有已知漂移' : parts.join('，'),
  };
}

export function hostConfigView() {
  const p = dshPaths();
  const file = p.patch;
  const text = readText(file);
  const items = WATCH.filter(item => item.target === 'dsh').map(item => inspectWatch(item, file, text));
  items.push(inspectBlock(text, file));
  const { counts, ok, summary } = summarize(items);
  return {
    schema: SCHEMA,
    at: new Date().toISOString(),
    version: VERSION,
    file,
    exists: text !== null,
    items,
    counts,
    ok,
    summary,
    fixable: items.filter(item => item.fixable).length,
  };
}

function writeHistory(record) {
  let doc = null;
  const text = readText(HISTORY_FILE);
  if (text) { try { doc = JSON.parse(text); } catch { doc = null; } }
  const items = Array.isArray(doc?.items) ? doc.items : [];
  items.unshift(record);
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    writeAtomic(HISTORY_FILE, `${JSON.stringify({ schema: 'saw-hostcfg-history/1', max: HISTORY_MAX, items: items.slice(0, HISTORY_MAX) }, null, 2)}\n`);
  } catch {  }
}

export function hostConfigHistory(limit = 20) {
  const text = readText(HISTORY_FILE);
  let doc = null;
  if (text) { try { doc = JSON.parse(text); } catch { doc = null; } }
  const items = Array.isArray(doc?.items) ? doc.items : [];
  const list = items.slice(0, Math.max(1, Math.min(200, Number(limit) || 20)));
  return { file: HISTORY_FILE, count: items.length, items: list, at: doc?.at || null };
}


export function fixHostConfig(opts = {}) {
  const apply = opts.apply === true;
  const only = String(opts.id || '').trim();
  const view = hostConfigView();
  if (!view.exists) {
    return { schema: SCHEMA, apply, changed: [], planned: [], skipped: 'no-host-file', view };
  }
  const wanted = view.items.filter(item => item.fixable && (!only || item.id === only));
  const planned = wanted.map(item => ({ id: item.id, line: item.line, from: item.value, to: item.expected }));
  if (!wanted.length) {
    return { schema: SCHEMA, apply, changed: [], planned, skipped: only ? 'no-fixable-item' : 'nothing-to-fix', view };
  }
  if (!apply) {
    return { schema: SCHEMA, apply: false, changed: [], planned, backup: null, view };
  }
  const file = view.file;
  const original = readText(file);
  if (original === null) {
    return { schema: SCHEMA, apply: true, changed: [], planned, skipped: 'unreadable', view };
  }
  const backup = `${file}${BAK_SUFFIX}`;
  try {
    fs.writeFileSync(backup, original, 'utf8');
  } catch (err) {
    throw new Error(`宿主配置备份失败，未做任何修改：${err?.message || err}`);
  }
  const lines = original.split(/\r?\n/);
  const eol = /\r\n/.test(original) ? '\r\n' : '\n';
  const changed = [];
  for (const item of wanted) {
    const idx = item.line - 1;
    if (idx < 0 || idx >= lines.length) continue;
    const before = lines[idx];
    const indent = before.length - before.trimStart().length;
    const comment = inlineComment(before);
    lines[idx] = `${' '.repeat(indent)}${item.key}: ${item.expected}${comment}`;
    changed.push({ id: item.id, line: item.line, from: item.value, to: item.expected, before, after: lines[idx] });
  }
  if (!changed.length) {
    return { schema: SCHEMA, apply: true, changed, planned, backup, skipped: 'nothing-changed', view };
  }
  writeAtomic(file, lines.join(eol));
  
  const after = hostConfigView();
  const bad = after.items.filter(item => changed.some(c => c.id === item.id) && item.level !== 'ok');
  if (bad.length) {
    try { writeAtomic(file, original); } catch {  }
    throw new Error(`还原后复核不通过（${bad.map(item => `${item.id}=${item.value}`).join('，')}），已写回原文件`);
  }
  const record = {
    at: new Date().toISOString(),
    ok: true,
    file,
    backup,
    changed: changed.map(item => ({ id: item.id, from: item.from, to: item.to })),
  };
  writeHistory(record);
  return { schema: SCHEMA, apply: true, changed, planned, backup, view: after, at: record.at };
}
