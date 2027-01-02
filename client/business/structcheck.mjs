










import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { withMaintenanceLock } from './maintenance-lock.mjs';

const WBPS_BEGIN = '[[wbps:begin]]';
const WBPS_END = '[[wbps:end]]';
const MAX_SCAN_BYTES = 1024 * 1024;
const HISTORY_FILE = path.join(STATE_DIR, 'structcheck.json');
const HISTORY_MAX = 40;

export function detectKind(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.yml' || ext === '.yaml') return 'yaml';
  if (ext === '.toml') return 'toml';
  if (ext === '.md' || ext === '.mdc' || ext === '.markdown') return 'markdown';
  return 'text';
}

function issue(level, code, msg, line) {
  return { level, code, msg, line: typeof line === 'number' ? line : null };
}



const MARKER_FAMILIES = [
  { name: '主块', begin: WBPS_BEGIN, end: WBPS_END },
  { name: '镜像块', begin: '[[wbps:mirror:begin]]', end: '[[wbps:mirror:end]]' },
  { name: '系统层块', begin: '[[wbps:system-tier:begin]]', end: '[[wbps:system-tier:end]]' },
];

function checkMarkers(text) {
  const issues = [];
  const lines = text.split('\n');
  for (const family of MARKER_FAMILIES) {
    const begins = [];
    const ends = [];
    lines.forEach((line, index) => {
      if (line.includes(family.begin)) begins.push(index + 1);
      if (line.includes(family.end)) ends.push(index + 1);
    });
    if (!begins.length && !ends.length) continue;
    if (begins.length > 1) {
      issues.push(issue('fatal', 'marker.duplicate', `${family.name}出现 ${begins.length} 个起始标记（应只有 1 个）`, begins[1]));
    }
    if (ends.length > 1) {
      issues.push(issue('fatal', 'marker.duplicate', `${family.name}出现 ${ends.length} 个结束标记（应只有 1 个）`, ends[1]));
    }
    if (begins.length && !ends.length) {
      issues.push(issue('fatal', 'marker.unclosed', `${family.name}有起始标记但没有结束标记，块会吃掉后面的正文`, begins[0]));
    }
    if (!begins.length && ends.length) {
      issues.push(issue('fatal', 'marker.orphan', `${family.name}有结束标记但没有起始标记`, ends[0]));
    }
    if (begins.length && ends.length && ends[0] < begins[0]) {
      issues.push(issue('fatal', 'marker.order', `${family.name}的结束标记在起始标记之前`, ends[0]));
    }
  }
  return issues;
}

function checkFrontmatter(text) {
  const issues = [];
  const lines = text.split('\n');
  if (lines[0] !== undefined && lines[0].trim() === '---') {
    let closed = -1;
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].trim() === '---') { closed = i; break; }
    }
    if (closed < 0) {
      
      issues.push(issue('fatal', 'frontmatter.unclosed', 'frontmatter 开了 --- 却没有闭合，规则字段不会生效', 1));
    } else if (closed === 1) {
      issues.push(issue('warn', 'frontmatter.empty', 'frontmatter 为空段（只有两行 ---）', 1));
    }
  }
  return issues;
}

function stripQuoted(line) {
  
  return line.replace(/'[^']*'|"[^"]*"/g, '""');
}

function checkFlowBalance(text) {
  const issues = [];
  let square = 0;
  let curly = 0;
  let firstSquareLine = null;
  let firstCurlyLine = null;
  text.split('\n').forEach((raw, index) => {
    const body = stripQuoted(raw);
    const hash = body.indexOf('#');
    const line = hash >= 0 ? body.slice(0, hash) : body;
    for (const ch of line) {
      if (ch === '[') { square += 1; if (firstSquareLine === null) firstSquareLine = index + 1; }
      else if (ch === ']') square -= 1;
      else if (ch === '{') { curly += 1; if (firstCurlyLine === null) firstCurlyLine = index + 1; }
      else if (ch === '}') curly -= 1;
    }
    if (square < 0) {
      issues.push(issue('fatal', 'flow.square', '出现了多余的 ]', index + 1));
      square = 0;
    }
    if (curly < 0) {
      issues.push(issue('fatal', 'flow.curly', '出现了多余的 }', index + 1));
      curly = 0;
    }
  });
  if (square > 0) issues.push(issue('fatal', 'flow.square', `[ 没有闭合（差 ${square} 个）`, firstSquareLine));
  if (curly > 0) issues.push(issue('fatal', 'flow.curly', `{ 没有闭合（差 ${curly} 个）`, firstCurlyLine));
  return issues;
}



function checkQuotes(text) {
  const issues = [];
  text.split('\n').forEach((raw, index) => {
    const body = raw.trim();
    if (!body || body.startsWith('#')) return;
    if (!/^[A-Za-z0-9_.\-"[\]/]+\s*[:=]/.test(body)) return;
    const double = (body.match(/"/g) || []).length;
    if (double % 2 === 1) {
      issues.push(issue('fatal', 'quote.double', '键值行里的双引号数量为奇数，疑似未闭合', index + 1));
    }
  });
  return issues;
}


const BLOCK_SCALAR_RE = /(?:\||>)[+-]?\s*(?:#.*)?$/;

function checkYaml(text) {
  const issues = [];
  let inBlockScalar = false;
  let scalarIndent = -1;
  text.split('\n').forEach((raw, index) => {
    const leading = /^[ \t]*/.exec(raw)[0];
    if (leading.includes('\t')) {
      issues.push(issue('fatal', 'yaml.tab', 'YAML 缩进里出现 Tab，解析器会直接报错', index + 1));
    }
    const indent = leading.length;
    const body = raw.trim();
    if (!body || body.startsWith('#')) return;
    if (inBlockScalar) {
      
      if (indent > scalarIndent) return;
      inBlockScalar = false;
    }
    if (BLOCK_SCALAR_RE.test(body)) {
      inBlockScalar = true;
      scalarIndent = indent;
    }
  });
  issues.push(...checkFlowBalance(text));
  issues.push(...checkQuotes(text));
  return issues;
}

function checkToml(text) {
  const issues = [];
  let tableCount = 0;
  text.split('\n').forEach((raw, index) => {
    const leading = /^[ \t]*/.exec(raw)[0];
    if (leading.includes('\t')) {
      issues.push(issue('fatal', 'toml.tab', 'TOML 的缩进里出现 Tab', index + 1));
    }
    const body = raw.trim();
    if (!body || body.startsWith('#')) return;
    const header = /^\[\[?(.+?)\]\]?$/.exec(body);
    if (header) {
      tableCount += 1;
      if (!body.endsWith(']')) {
        issues.push(issue('fatal', 'toml.header', '表头缺少闭合的 ]', index + 1));
      }
      return;
    }
    if (body.startsWith('[') || body.startsWith('{')) return;
    if (!body.includes('=')) {
      issues.push(issue('fatal', 'toml.line', `既不是表头也不是键值行：${body.slice(0, 40)}`, index + 1));
    }
  });
  if (tableCount === 0 && text.trim() && !/=/.test(text)) {
    issues.push(issue('warn', 'toml.empty', 'TOML 里既没有表头也没有键值对'));
  }
  issues.push(...checkFlowBalance(text));
  return issues;
}

function checkJson(text) {
  try {
    JSON.parse(text);
    return [];
  } catch (error) {
    const msg = String(error && error.message ? error.message : error);
    const pos = /position (\d+)/.exec(msg);
    let line = null;
    if (pos) {
      const offset = Number(pos[1]);
      line = text.slice(0, offset).split('\n').length;
    }
    return [issue('fatal', 'json.parse', `JSON 解析失败：${msg}`, line)];
  }
}



function checkDuplicateKeys(text, kind) {
  const issues = [];
  const seen = new Map();
  text.split('\n').forEach((raw, index) => {
    const body = raw.trim();
    if (!body || body.startsWith('#') || body.startsWith('-')) return;
    const indent = /^[ \t]*/.exec(raw)[0].length;
    const m = kind === 'toml' ? /^([A-Za-z0-9_.-]+)\s*=/.exec(body) : /^([^:#]+):(\s|$)/.exec(body);
    if (!m) return;
    const key = `${indent}:${m[1].trim()}`;
    if (seen.has(key)) {
      issues.push(issue('warn', 'key.duplicate', `同层重复键 ${m[1].trim()}（首次在第 ${seen.get(key)} 行）`, index + 1));
    } else seen.set(key, index + 1);
  });
  return issues;
}

export function checkStructure(text, kind) {
  const source = String(text == null ? '' : text);
  const issues = [];
  if (kind === 'json') issues.push(...checkJson(source));
  else if (kind === 'yaml') issues.push(...checkYaml(source));
  else if (kind === 'toml') issues.push(...checkToml(source));
  else if (kind === 'markdown') {
    issues.push(...checkFrontmatter(source));
    issues.push(...checkQuotes(source));
  } else {
    issues.push(...checkQuotes(source));
  }
  issues.push(...checkMarkers(source));
  if (kind === 'yaml' || kind === 'toml') issues.push(...checkDuplicateKeys(source, kind));
  const fatal = issues.filter(item => item.level === 'fatal');
  return { ok: fatal.length === 0, kind, issues, fatal: fatal.length };
}

export function checkFile(file, text) {
  const kind = detectKind(file);
  const result = checkStructure(text, kind);
  return { file, kind, ...result };
}

export function readForCheck(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { file, skipped: '不是文件' };
    if (stat.size > MAX_SCAN_BYTES) return { file, skipped: `超过 ${MAX_SCAN_BYTES} 字节，跳过` };
    return { file, text: fs.readFileSync(file, 'utf8') };
  } catch {
    return { file, missing: true };
  }
}


export function scanTarget(targetId, target, resolveFile) {
  const files = [];
  for (const layer of target.layers) {
    for (const rel of layer.files) {
      let abs;
      try { abs = resolveFile(target, layer.root, rel); } catch { continue; }
      if (!abs) continue;
      files.push({ layer: layer.id, rel, abs });
    }
  }
  const results = [];
  for (const item of files) {
    const read = readForCheck(item.abs);
    if (read.missing) { results.push({ ...item, kind: detectKind(item.abs), ok: true, issues: [], missing: true }); continue; }
    if (read.skipped) { results.push({ ...item, kind: detectKind(item.abs), ok: true, issues: [], skipped: read.skipped }); continue; }
    results.push({ ...item, ...checkFile(item.rel, read.text) });
  }
  const broken = results.filter(item => !item.ok);
  return {
    schema: 'saw-struct/1',
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    counts: {
      files: results.length,
      checked: results.filter(item => !item.missing && !item.skipped).length,
      missing: results.filter(item => item.missing).length,
      broken: broken.length,
      warn: results.reduce((n, item) => n + item.issues.filter(i => i.level === 'warn').length, 0),
    },
    files: results,
    ok: broken.length === 0,
  };
}

export function formatScan(report) {
  const lines = [`结构体检：${report.targetName} · 检查 ${report.counts.checked} 个文件 · 不合格 ${report.counts.broken} · 提示 ${report.counts.warn}`];
  for (const file of report.files) {
    if (file.missing || file.skipped) continue;
    const marks = (file.issues || []).map(item => `  ${item.level === 'fatal' ? '✗' : '!'} ${item.msg}${item.line ? `（第 ${item.line} 行）` : ''}`);
    lines.push(`${file.ok ? '✓' : '✗'} ${file.rel} [${file.kind}]${marks.length ? '\n' + marks.join('\n') : ''}`);
  }
  if (report.counts.missing) lines.push(`（${report.counts.missing} 个文件尚未落盘，跳过）`);
  lines.push(report.ok ? '结论：所有已落盘载体都能按自身格式读回。' : '结论：有载体解析不合格，需先修再注入——宿主读不到等于没注入。');
  return lines.join('\n');
}



export function scanPath(file) {
  const abs = path.resolve(String(file));
  const read = readForCheck(abs);
  if (read.missing) {
    return { schema: 'saw-struct-file/1', at: new Date().toISOString(), file: abs, kind: detectKind(abs), ok: false, issues: [issue('fatal', 'file.missing', '文件不存在或读不到', null)], fatal: 1 };
  }
  if (read.skipped) {
    return { schema: 'saw-struct-file/1', at: new Date().toISOString(), file: abs, kind: detectKind(abs), ok: false, issues: [issue('fatal', 'file.skipped', read.skipped, null)], fatal: 1 };
  }
  const checked = checkFile(abs, read.text);
  return {
    schema: 'saw-struct-file/1',
    at: new Date().toISOString(),
    file: abs,
    kind: checked.kind,
    bytes: Buffer.byteLength(read.text),
    ok: checked.ok,
    fatal: checked.fatal,
    issues: checked.issues,
  };
}

export function formatPathScan(result) {
  const lines = [`结构体检：${result.file} [${result.kind}] ${result.ok ? '合格' : '不合格'}`];
  for (const item of result.issues || []) {
    lines.push(`  ${item.level === 'fatal' ? '✗' : '!'} ${item.msg}${item.line ? `（第 ${item.line} 行）` : ''}`);
  }
  return lines.join('\n');
}




const TREE_MAX_FILES = 200;
const TREE_MAX_DEPTH = 6;
const TREE_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build-out', 'release', 'backups', '.cache']);
const TREE_EXTS = new Set(['.json', '.yml', '.yaml', '.toml', '.md', '.mdc', '.markdown']);

function collectTree(dir, depth, acc, skipped) {
  if (depth > TREE_MAX_DEPTH || acc.length >= TREE_MAX_FILES) return acc;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const entry of entries) {
    if (acc.length >= TREE_MAX_FILES) break;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (TREE_SKIP_DIRS.has(entry.name)) { skipped.push(`${full}（目录跳过）`); continue; }
      collectTree(full, depth + 1, acc, skipped);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!TREE_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    acc.push(full);
  }
  return acc;
}

export function scanPathTree(dir) {
  const abs = path.resolve(String(dir));
  let isDir = false;
  try { isDir = fs.statSync(abs).isDirectory(); } catch { isDir = false; }
  if (!isDir) {
    return {
      schema: 'saw-struct-tree/1',
      at: new Date().toISOString(),
      dir: abs,
      ok: false,
      counts: { files: 0, broken: 0, warn: 0, truncated: false },
      files: [],
      issues: [issue('fatal', 'dir.missing', '目录不存在或不是目录', null)],
    };
  }
  const skipped = [];
  const paths = collectTree(abs, 0, [], skipped);
  const files = paths.map(item => scanPath(item));
  const broken = files.filter(item => !item.ok);
  const truncated = paths.length >= TREE_MAX_FILES;
  return {
    schema: 'saw-struct-tree/1',
    at: new Date().toISOString(),
    dir: abs,
    ok: broken.length === 0,
    counts: {
      files: files.length,
      broken: broken.length,
      warn: files.reduce((n, item) => n + (item.issues || []).filter(i => i.level === 'warn').length, 0),
      truncated,
      skipped: skipped.length,
    },
    files,
    issues: [],
  };
}

export function formatTreeScan(report) {
  const lines = [`结构体检：${report.dir} · ${report.counts.files} 个载体 · 不合格 ${report.counts.broken} · 提示 ${report.counts.warn}`];
  for (const file of report.files) {
    if (file.ok && !(file.issues || []).length) continue;
    lines.push(`${file.ok ? '!' : '✗'} ${file.file} [${file.kind}]`);
    for (const item of file.issues || []) {
      lines.push(`    ${item.level === 'fatal' ? '✗' : '!'} ${item.msg}${item.line ? `（第 ${item.line} 行）` : ''}`);
    }
  }
  if (report.counts.truncated) lines.push(`（文件数已达上限 ${TREE_MAX_FILES}，其余未扫；缩小目录再跑一次）`);
  lines.push(report.ok ? '结论：目录内结构化载体都能按自身格式读回。' : '结论：目录内有载体解析不合格。');
  return lines.join('\n');
}



function readHistoryFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    const items = Array.isArray(raw?.items) ? raw.items : [];
    return { schema: 'saw-struct-history/1', items };
  } catch {
    return { schema: 'saw-struct-history/1', items: [] };
  }
}

function recordStructCheckUnlocked(report, scope = 'target') {
  const history = readHistoryFile();
  const files = Array.isArray(report.files) ? report.files : [];
  const entry = {
    at: report.at || new Date().toISOString(),
    scope,
    target: report.target || null,
    ok: Boolean(report.ok),
    files: files.length || (report.file ? 1 : 0),
    broken: files.length ? files.filter(item => !item.ok).length : (report.ok ? 0 : 1),
    warns: files.reduce((n, item) => n + (item.issues || []).filter(i => i.level === 'warn').length, 0)
      + (Array.isArray(report.issues) ? report.issues.filter(i => i.level === 'warn').length : 0),
    codes: [...new Set([
      ...files.flatMap(item => (item.issues || []).filter(i => i.level === 'fatal').map(i => i.code)),
      ...(Array.isArray(report.issues) ? report.issues.filter(i => i.level === 'fatal').map(i => i.code) : []),
    ])].slice(0, 8),
  };
  const items = [entry, ...history.items].slice(0, HISTORY_MAX);
  const payload = { schema: 'saw-struct-history/1', at: new Date().toISOString(), items };
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const temp = `${HISTORY_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, HISTORY_FILE);
  } catch {
    return { recorded: false, entry, items };
  }
  return { recorded: true, entry, items };
}

export function recordStructCheck(report, scope = 'target') {
  return withMaintenanceLock('structcheck-history', () => recordStructCheckUnlocked(report, scope));
}

export function structCheckHistory(limit = 20) {
  const cap = Math.max(1, Math.min(Number(limit) || 20, HISTORY_MAX));
  const history = readHistoryFile();
  return {
    schema: 'saw-struct-history/1',
    file: HISTORY_FILE,
    count: history.items.length,
    items: history.items.slice(0, cap),
  };
}
