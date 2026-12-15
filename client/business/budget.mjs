








import fs from 'node:fs';

import { TARGET_IDS, WBPS_BLOCK_RE, targetById } from './targets.mjs';
import { resolveTargetFile } from './injector.mjs';



export const BUDGETS = Object.freeze({
  wb: 0,
  dsh: 65536,
  codex: 0,
  claude: 0,
  zcode: 0,
  cursor: 0,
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
      return budgetReport(id);
    } catch (error) {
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
