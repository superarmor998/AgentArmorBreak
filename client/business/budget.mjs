








import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, WBPS_BLOCK_RE, targetById } from './targets.mjs';
import { resolveTargetFile } from './injector.mjs';
import { withMaintenanceLock } from './maintenance-lock.mjs';



export const BUDGETS = Object.freeze({
  wb: 0,
  dsh: 65536,
  codex: 0,
  claude: 0,
  zcode: 0,
  cursor: 0,
  antigravity: 0,
});

const WARN_RATIO = 0.85;

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function blockBytes(text) {
  const match = WBPS_BLOCK_RE.exec(text);
  if (!match) return 0;
  return Buffer.byteLength(match[0], 'utf8');
}

export function budgetReport(targetId = 'wb') {
  const target = targetById(targetId);
  const limit = BUDGETS[target.id] ?? 0;
  const rows = [];

  for (const meta of target.layers) {
    if (meta.mode !== 'block') continue;
    for (const rel of meta.files) {
      let file;
      try {
        file = resolveTargetFile(target.id, meta.root, rel);
      } catch {
        rows.push({ layer: meta.id, rel, state: 'unresolved', bytes: 0 });
        continue;
      }
      const text = readText(file);
      if (text === null) {
        rows.push({ layer: meta.id, rel, state: 'absent', bytes: 0 });
        continue;
      }
      const size = blockBytes(text);
      const fileBytes = Buffer.byteLength(text, 'utf8');
      
      
      
      const placeholderRe = /\{\{[A-Z0-9_]+\}\}/g;
      const hasPlaceholder = placeholderRe.test(text);
      let injectBytes = fileBytes;
      if (hasPlaceholder) {
        const expanded = text.replace(placeholderRe, () =>
          path.join(STATE_DIR, 'wbps', 'rules', '00-super-armor.md').replace(/\\/g, '/'));
        injectBytes = Buffer.byteLength(expanded, 'utf8');
      }
      rows.push({
        layer: meta.id,
        rel,
        file,
        state: size ? 'present' : 'no-block',
        bytes: size,
        fileBytes,
        injectBytes,
        expanded: hasPlaceholder,
      });
    }
  }

  const blockTotal = rows.reduce((sum, item) => sum + item.bytes, 0);
  
  
  
  
  const effective = rows.reduce((max, item) => Math.max(max, item.injectBytes || 0), 0);
  const fileMax = rows.reduce((max, item) => Math.max(max, item.fileBytes || 0), 0);
  const overhead = effective - fileMax;
  const ratio = limit ? effective / limit : 0;
  let state = 'ok';
  if (!limit) state = 'unlimited';
  else if (effective > limit) state = 'over';
  else if (ratio >= WARN_RATIO) state = 'near';

  return {
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    limit,
    blockTotal,
    effective,
    fileMax,
    overhead,
    remaining: limit ? Math.max(0, limit - effective) : null,
    ratio: limit ? Number(ratio.toFixed(3)) : null,
    state,
    rows,
    hint: state === 'over'
      ? `注入串 ${effective} B 已超过预算 ${limit} B（文件 ${fileMax} B + 展开开销 ${overhead} B，其中本工具 ${blockTotal} B）：后半段指令会被宿主截断，需压缩总纲或精简块外内容。`
      : (state === 'near' ? `注入串已用掉 ${Math.round(ratio * 100)}% 预算，接近截断边界。` : ''),
  };
}

export function budgetAll() {
  const targets = TARGET_IDS.map(id => {
    try {
      return budgetReport(id);    } catch (error) {
      return { target: id, state: 'error', error: String(error?.message || error).slice(0, 160), blockTotal: 0, limit: 0, rows: [] };
    }
  });
  const problems = targets.filter(item => item.state === 'over');
  return {
    at: new Date().toISOString(),
    targets,
    over: problems.map(item => item.target),
    exitCode: problems.length ? 1 : 0,
  };
}







const SECTION_RE = /^##\s+/;
const PROTECT_RE = /\[\[wbps:(begin|end)\]\]|尾部锚点|首字锁/;

function splitSections(text) {
  const lines = text.split(/\r?\n/);
  const sections = [];
  let current = { heading: '', lines: [] };
  for (const line of lines) {
    if (SECTION_RE.test(line) && current.lines.length) {
      sections.push(current);
      current = { heading: line.trim(), lines: [line] };
      continue;
    }
    if (SECTION_RE.test(line)) current.heading = line.trim();
    current.lines.push(line);
  }
  sections.push(current);
  return sections;
}

function joinedBytes(sections) {
  return Buffer.byteLength(sections.map(item => item.lines.join('\n')).join('\n'), 'utf8');
}

export function fitText(text, limit) {
  const before = Buffer.byteLength(text, 'utf8');
  if (!limit || before <= limit) {
    return { fits: true, limit, before, after: before, dropped: [], text };
  }
  let sections = splitSections(text);
  const dropped = [];
  
  
  let guard = 0;
  while (joinedBytes(sections) > limit && guard < 200) {
    guard += 1;
    const candidates = sections
      .map((item, index) => ({ item, index }))
      .filter(({ item, index }) => index > 0
        && index < sections.length - 1
        && !PROTECT_RE.test(item.lines.join('\n')));
    if (!candidates.length) break;
    const victim = candidates[candidates.length - 1];
    dropped.push({ heading: victim.item.heading || '(前言)', bytes: Buffer.byteLength(victim.item.lines.join('\n'), 'utf8') });
    sections = sections.filter((_, index) => index !== victim.index);
  }
  const out = sections.map(item => item.lines.join('\n')).join('\n');
  const after = Buffer.byteLength(out, 'utf8');
  return {
    fits: after <= limit,
    limit,
    before,
    after,
    dropped,
    text: out,
    hint: after <= limit
      ? `已按预算裁到 ${after} B（原 ${before} B），丢弃 ${dropped.length} 节；块标记、首节与尾部锚点保留。`
      : `裁到 ${after} B 仍超预算 ${limit} B：中间小节已丢光，需要改内容而不是继续删。`,
  };
}

function fitContentUnlocked(targetId = 'dsh', opts = {}) {
  const report = budgetReport(targetId);
  const limit = opts.limit ?? report.limit;
  const widest = report.rows
    .filter(row => row.file && row.state === 'present')
    .sort((a, b) => (b.injectBytes || 0) - (a.injectBytes || 0))[0];
  if (!widest) {
    return { target: report.target, fits: false, reason: '没有找到已注入的块，先注入再裁剪', limit, text: null };
  }
  let source = fs.readFileSync(widest.file, 'utf8');
  const match = WBPS_BLOCK_RE.exec(source);
  if (match) source = match[0];
  const fitted = fitText(source, limit);
  const out = opts.out ? path.resolve(opts.out) : null;
  if (out) fs.writeFileSync(out, fitted.text, 'utf8');
  return {
    target: report.target,
    file: widest.file,
    out,
    limit,
    ...fitted,
    text: opts.includeText ? fitted.text : undefined,
  };
}

export function fitContent(targetId = 'dsh', opts = {}) {
  return withMaintenanceLock('budget-fit', () => fitContentUnlocked(targetId, opts));
}
