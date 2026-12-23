




import { injectLayer } from './injector.mjs';
import { targetById, TARGET_IDS } from './targets.mjs';

const CONTEXT = 3;
const MAX_LINES = 800;
const MAX_LINE_CHARS = 400;

const LCS_LIMIT = 900;

function splitLines(text) {
  if (!text) return [];
  return String(text).replace(/\r\n/g, '\n').split('\n');
}

function clip(line) {
  const text = String(line);
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text;
}



function trimCommon(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tailA = a.length - 1;
  let tailB = b.length - 1;
  while (tailA >= head && tailB >= head && a[tailA] === b[tailB]) {
    tailA -= 1;
    tailB -= 1;
  }
  return { head, aMid: a.slice(head, tailA + 1), bMid: b.slice(head, tailB + 1), tail: a.length - 1 - tailA };
}

function lcsOps(aMid, bMid) {
  const n = aMid.length;
  const m = bMid.length;
  if (n === 0 || m === 0) {
    return [
      ...aMid.map(text => ({ type: '-', text })),
      ...bMid.map(text => ({ type: '+', text })),
    ];
  }
  if (n * m > LCS_LIMIT * LCS_LIMIT) {
    return [
      { type: '-', text: `…（中间段 ${n} 行，规模超出逐行比对上限，按整段替换显示）` },
      ...aMid.map(text => ({ type: '-', text })),
      ...bMid.map(text => ({ type: '+', text })),
    ];
  }
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i * width + j] = aMid[i] === bMid[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (aMid[i] === bMid[j]) { ops.push({ type: ' ', text: aMid[i] }); i += 1; j += 1; }
    else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) { ops.push({ type: '-', text: aMid[i] }); i += 1; }
    else { ops.push({ type: '+', text: bMid[j] }); j += 1; }
  }
  while (i < n) { ops.push({ type: '-', text: aMid[i] }); i += 1; }
  while (j < m) { ops.push({ type: '+', text: bMid[j] }); j += 1; }
  return ops;
}

function toHunks(ops) {
  const hunks = [];
  let index = 0;
  while (index < ops.length) {
    const firstChange = ops.findIndex((op, at) => at >= index && op.type !== ' ');
    if (firstChange < 0) break;
    const start = Math.max(index, firstChange - CONTEXT);
    let end = firstChange;
    let gap = 0;
    for (let at = firstChange; at < ops.length; at += 1) {
      if (ops[at].type !== ' ') { end = at; gap = 0; }
      else if (++gap > CONTEXT * 2) break;
    }
    end = Math.min(ops.length - 1, end + CONTEXT);
    hunks.push(ops.slice(start, end + 1));
    index = end + 1;
  }
  return hunks;
}


function numbered(ops) {
  let a = 1;
  let b = 1;
  return ops.map(op => {
    if (op.type === '+') return { type: '+', text: op.text, b: b++ };
    if (op.type === '-') return { type: '-', text: op.text, a: a++ };
    return { type: ' ', text: op.text, a: a++, b: b++ };
  });
}

export function lineDiff(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  const { head, aMid, bMid, tail } = trimCommon(a, b);
  const ops = [
    ...a.slice(0, head).map(text => ({ type: ' ', text })),
    ...lcsOps(aMid, bMid),
    ...a.slice(a.length - tail).map(text => ({ type: ' ', text })),
  ];
  const added = ops.filter(op => op.type === '+').length;
  const removed = ops.filter(op => op.type === '-').length;
  const numberedOps = numbered(ops);
  const trimmed = numberedOps.length > MAX_LINES;
  const visible = trimmed ? numberedOps.slice(0, MAX_LINES) : numberedOps;
  const hunks = toHunks(visible).map(lines => {
    const first = lines[0];
    const last = lines[lines.length - 1];
    const aCount = lines.filter(line => line.type !== '+').length;
    const bCount = lines.filter(line => line.type !== '-').length;
    const aStart = first.a ?? (last.a !== undefined ? last.a - aCount + 1 : 0);
    const bStart = first.b ?? (last.b !== undefined ? last.b - bCount + 1 : 0);
    return {
      header: `@@ -${aStart},${aCount} +${bStart},${bCount} @@`,
      lines: lines.map(line => ({ type: line.type, text: clip(line.text), ...(line.a !== undefined ? { a: line.a } : {}), ...(line.b !== undefined ? { b: line.b } : {}) })),
    };
  });
  return { added, removed, identical: added === 0 && removed === 0, truncated: trimmed, hunks };
}

function normalizeLayer(value, target) {
  const layer = String(value || 'all').toLowerCase();
  if (layer !== 'all' && !target.layers.some(item => item.id === layer)) {
    throw new Error(`未知注入层：${layer}（${['all', ...target.layers.map(item => item.id)].join(' / ')}）`);
  }
  return layer;
}

export function changePreview(opts = {}) {
  const targetId = String(opts.target || 'wb').toLowerCase();
  if (!TARGET_IDS.includes(targetId)) throw new Error(`变更预览只接受目标 ${TARGET_IDS.join(' / ')}`);
  const target = targetById(targetId);
  const layer = normalizeLayer(opts.layer, target);
  const content = typeof opts.content === 'string' && opts.content.trim() ? opts.content : undefined;
  const plan = injectLayer(layer, content, { target: targetId, dryRun: true, collect: true });
  const files = [];
  let added = 0;
  let removed = 0;
  for (const item of plan.details) {
    const diff = lineDiff(item.textBefore || '', item.textAfter || '');
    added += diff.added;
    removed += diff.removed;
    files.push({
      rel: item.rel,
      layer: item.layer,
      mode: item.mode,
      mirror: item.mirror,
      bytes: item.bytes,
      added: diff.added,
      removed: diff.removed,
      hunks: diff.hunks,
      truncated: diff.truncated,
    });
  }
  const encoding = (plan.skippedEncoding || []).map(item => ({ rel: item.rel, reason: item.reason }));
  return {
    schema: 'saw-diff/1',
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    layer,
    dryRun: true,
    counts: {
      files: files.length,
      changed: files.length,
      skipped: (plan.skipped || []).length,
      added,
      removed,
      conflicts: (plan.conflicts || []).length,
      outsideEdits: (plan.outsideEdits || []).length,
      encoding: encoding.length,
    },
    files,
    skipped: plan.skipped || [],
    encoding,
    conflicts: plan.conflicts || [],
    outsideEdits: plan.outsideEdits || [],
    
    effect: { kind: 'restart-required', note: '落盘后需重启客户端并新开会话生效；正在运行的客户端与旧会话不会自动刷新。' },
    hint: files.length === 0
      ? '现场已是目标状态，本次注入不会改动任何字节。'
      : (plan.conflicts || []).length > 0
        ? '存在冲突：这些文件在上次写入后被改过，落盘前建议先 --diff 确认或先备份。'
        : '预览完成：确认无误后执行注入（--yes 落盘）。',
  };
}

export function formatDiff(preview) {
  const head = `变更预览：${preview.targetName} / ${preview.layer} · ${preview.counts.changed} 个文件 · +${preview.counts.added} / -${preview.counts.removed}${preview.counts.conflicts ? ` · ${preview.counts.conflicts} 处冲突` : ''}`;
  const blocks = [head];
  for (const file of preview.files) {
    blocks.push(`\n=== ${file.rel} (+${file.added} / -${file.removed})${file.truncated ? ' [已截断]' : ''}`);
    for (const hunk of file.hunks) {
      blocks.push(hunk.header);
      for (const line of hunk.lines) blocks.push(`${line.type === ' ' ? ' ' : line.type}${line.text}`);
    }
  }
  for (const item of preview.encoding) blocks.push(`\n[跳过] ${item.rel}：${item.reason}`);
  for (const item of preview.conflicts) blocks.push(`\n[冲突] ${item.rel}：${item.kind}`);
  blocks.push(`\n${preview.hint}`);
  blocks.push(preview.effect.note);
  return blocks.join('\n');
}
