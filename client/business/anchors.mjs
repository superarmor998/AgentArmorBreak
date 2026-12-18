





import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import {
  WBPS_BEGIN, WBPS_END, MIRROR_BEGIN, MIRROR_END, applyManagedBlock, managedBlockBody,
  stripManagedBlock, stripMirrorBlock, targetById,
} from './targets.mjs';
import { passportEntries, resolveTargetFile, updatePassportAnchor } from './injector.mjs';
import { dropPin, dropPins, normalizePlacement, pinsOf, setPin } from './anchor-pins.mjs';

const BACKUP_DIR = path.join(STATE_DIR, 'backups');
const CANARY = /超级破甲|自检破甲|SUPERARMOR|SuperArmorWB|super-armor/i;


const BROKEN = new Set([
  'inline', 'nested', 'multi-block', 'orphan-begin', 'orphan-end', 'orphan-both',
  'trailing-marker', 'drift',
]);

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function fullRel(target, layer, rel) {
  const prefix = target.rootPrefix(layer.root);
  return prefix ? path.join(prefix, rel) : rel;
}

function markerScan(text) {
  const lines = text.split(/\r?\n/);
  const begins = [];
  const ends = [];
  const other = [];
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === WBPS_BEGIN) begins.push(index + 1);
    else if (trimmed === WBPS_END) ends.push(index + 1);
    else if (trimmed.includes(WBPS_BEGIN) || trimmed.includes(WBPS_END)) other.push(index + 1);
  });
  const totalBegins = text.split(WBPS_BEGIN).length - 1;
  const totalEnds = text.split(WBPS_END).length - 1;
  const inline = (totalBegins - begins.length) + (totalEnds - ends.length);

  
  const events = [
    ...begins.map(line => ({ line, kind: 'begin' })),
    ...ends.map(line => ({ line, kind: 'end' })),
  ].sort((a, b) => a.line - b.line);
  const stack = [];
  const pairs = [];
  const orphanBegins = [];
  const orphanEnds = [];
  let nested = 0;
  for (const event of events) {
    if (event.kind === 'begin') {
      stack.push(event.line);
      continue;
    }
    if (!stack.length) {
      orphanEnds.push(event.line);
      continue;
    }
    const begin = stack.pop();
    if (stack.length) nested += 1;
    pairs.push({ begin, end: event.line, nested: stack.length > 0 });
  }
  orphanBegins.push(...stack);

  return {
    lines: lines.length,
    begins,
    ends,
    pairs,
    orphanBegins,
    orphanEnds,
    nested,
    inline,
    inlineLines: other.slice(0, 8),
    blocks: pairs.length,
  };
}

function statusOf(scan, { exists, tracked, expected, canaryHit }) {
  if (!exists) return 'missing';
  if (scan.inline) return 'inline';
  if (scan.nested) return 'nested';
  if (scan.blocks > 1) return 'multi-block';
  if (scan.blocks === 1 && (scan.orphanBegins.length || scan.orphanEnds.length)) return 'trailing-marker';
  if (scan.blocks === 0 && scan.orphanBegins.length && scan.orphanEnds.length) return 'orphan-both';
  if (scan.blocks === 0 && scan.orphanBegins.length) return 'orphan-begin';
  if (scan.blocks === 0 && scan.orphanEnds.length) return 'orphan-end';
  if (scan.blocks === 1) return 'clean';
  if (expected === 'block' && tracked && canaryHit) return 'drift';
  return 'empty-ok';
}

const NOTES = {
  inline: '定界符不在独立行，块识别会失准',
  nested: '块内又开了一块，正则只能配到第一对',
  'multi-block': '同一文件有多块，只有一块该存活',
  'trailing-marker': '有完整块，但还留着孤立定界符',
  'orphan-both': '只有孤立的开始/结束标记，没有完整块',
  'orphan-begin': '只有孤立的开始标记',
  'orphan-end': '只有孤立的结束标记',
  drift: '护照记录写过块，现场已经找不到块',
  clean: '锚点唯一且成对',
  'empty-ok': '没有块，也没有残留标记',
  missing: '文件不存在',
};

export function diagnoseAnchors(targetId = 'wb') {
  const target = targetById(targetId);
  const passport = passportEntries(target.id);
  const files = [];

  for (const meta of target.layers) {
    for (const rel of meta.files) {
      const relFull = fullRel(target, meta, rel);
      const file = resolveTargetFile(target.id, meta.root, rel);
      let text = '';
      let exists = false;
      try {
        text = fs.readFileSync(file, 'utf8');
        exists = true;
      } catch {
        exists = false;
      }
      const scan = markerScan(text);
      const entry = passport[relFull];
      const expected = entry?.mode === 'block' ? 'block' : null;
      const status = statusOf(scan, {
        exists,
        tracked: Boolean(entry),
        expected,
        canaryHit: CANARY.test(text),
      });
      files.push({
        rel: relFull.replace(/\\/g, '/'),
        file,
        layer: meta.id,
        layerName: meta.name,
        exists,
        status,
        note: NOTES[status] || '',
        blocks: scan.blocks,
        begins: scan.begins,
        ends: scan.ends,
        orphanBegins: scan.orphanBegins,
        orphanEnds: scan.orphanEnds,
        nested: scan.nested,
        inlineLines: scan.inlineLines,
        lines: scan.lines,
        tracked: Boolean(entry),
        trackedAt: entry?.at || null,
        anchorKind: entry?.anchorKind || null,
        anchorLine: entry?.anchorLine ?? null,
        bytes: Buffer.byteLength(text),
        
        candidates: exists ? [Math.max(1, scan.lines), 1] : [1],
      });
    }
  }

  const counts = {
    files: files.length,
    clean: files.filter(item => item.status === 'clean').length,
    empty: files.filter(item => item.status === 'empty-ok').length,
    missing: files.filter(item => item.status === 'missing').length,
    broken: files.filter(item => BROKEN.has(item.status)).length,
    drift: files.filter(item => item.status === 'drift').length,
  };

  return {
    target: target.id,
    targetName: target.name,
    ok: counts.broken === 0,
    at: new Date().toISOString(),
    counts,
    files,
  };
}



export function cleanAnchors(text) {
  let out = stripMirrorBlock(String(text)).replace(/\[\[wbps:begin\]\][\s\S]*?\[\[wbps:end\]\]/g, '');
  out = out.replace(/^[ \t]*(?:\[\[wbps:begin\]\]|\[\[wbps:end\]\]|\[\[wbps:mirror:begin\]\]|\[\[wbps:mirror:end\]\])[ \t]*\r?\n?/gm, '');
  out = out.replace(/\r\n/g, '\n');
  out = out.replace(/\n{3,}/g, '\n\n');
  if (out.trim()) return `${out.replace(/\s+$/, '')}\n`;
  return '';
}

function snapshot(target, relFull, file) {
  const dir = path.join(BACKUP_DIR, target.id, 'history');
  fs.mkdirSync(dir, { recursive: true });
  const safe = relFull.replace(/[\\/:]/g, '-');
  const dest = path.join(dir, `${safe}.${stamp()}.anchor.bak`);
  try {
    fs.copyFileSync(file, dest);
    return dest;
  } catch {
    return null;
  }
}

export function repairAnchors(opts = {}) {
  const target = targetById(opts.target || 'wb');
  const apply = Boolean(opts.apply);
  const diagnosis = diagnoseAnchors(target.id);
  const passport = passportEntries(target.id);
  const repaired = [];
  const skipped = [];

  for (const item of diagnosis.files) {
    if (!BROKEN.has(item.status)) continue;
    let current = '';
    try { current = fs.readFileSync(item.file, 'utf8'); } catch { }
    const next = cleanAnchors(current);
    const entry = passport[item.rel.replace(/\//g, path.sep)] || passport[item.rel];
    const shouldRemove = !next.trim() && entry && entry.existed === false;
    const plan = {
      rel: item.rel,
      file: item.file,
      status: item.status,
      before: { blocks: item.blocks, begins: item.begins.length, ends: item.ends.length },
      after: { bytes: Buffer.byteLength(next), removed: shouldRemove },
      snapshot: null,
    };
    if (!apply) {
      repaired.push(plan);
      continue;
    }
    try {
      plan.snapshot = snapshot(target, item.rel, item.file);
      if (shouldRemove) {
        fs.rmSync(item.file, { force: true });
      } else {
        fs.mkdirSync(path.dirname(item.file), { recursive: true });
        const temp = `${item.file}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(temp, next, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(temp, item.file);
      }
      repaired.push(plan);
    } catch (error) {
      skipped.push({ rel: item.rel, error: String(error?.message || error).slice(0, 160) });
    }
  }

  return {
    target: target.id,
    apply,
    at: new Date().toISOString(),
    repaired,
    skipped,
    remaining: diagnoseAnchors(target.id).counts.broken,
    hint: repaired.length && apply ? '锚点已清空，点一次「写入配置」重新钉块。' : '',
  };
}



export function anchorPinState(targetId = 'wb') {
  const target = targetById(targetId);
  const live = new Map(diagnoseAnchors(target.id).files.map(item => [item.rel, item]));
  const pins = pinsOf(target.id).map((pin) => {
    const item = live.get(pin.rel);
    const currentLine = item?.begins?.[0] ?? null;
    return {
      ...pin,
      exists: Boolean(item?.exists),
      status: item?.status || 'missing',
      currentLine,
      
      drifted: pin.line === null || currentLine === null ? null : pin.line !== currentLine,
    };
  });
  return {
    target: target.id,
    targetName: target.name,
    count: pins.length,
    pins,
    note: 'pin 过落点的文件，后续写入按该落点放块；没 pin 的一律追加末尾。',
  };
}



export function reanchor(opts = {}) {
  const target = targetById(opts.target || 'wb');
  const apply = Boolean(opts.apply);
  const reset = opts.placement === 'reset';
  const mode = reset ? 'tail' : normalizePlacement(opts.placement);
  const only = opts.rel ? String(opts.rel).replace(/\\/g, '/') : null;
  const plans = [];
  const skipped = [];

  for (const meta of target.layers) {
    if (meta.mode !== 'block') continue;
    for (const rel of meta.files) {
      const relFull = fullRel(target, meta, rel).replace(/\\/g, '/');
      if (only && relFull !== only) continue;
      const file = resolveTargetFile(target.id, meta.root, rel);
      let text = '';
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const body = managedBlockBody(text);
      if (!body) {
        skipped.push({ rel: relFull, reason: '没有受管块' });
        continue;
      }
      const entry = passportEntries(target.id)[relFull];
      const cleaned = stripManagedBlock(text, entry?.tail ?? '\n');
      const next = applyManagedBlock(cleaned, body, mode).text;
      const beginAt = next.indexOf(WBPS_BEGIN);
      const line = beginAt >= 0 ? next.slice(0, beginAt).split('\n').length : null;
      const plan = {
        rel: relFull,
        file,
        placement: mode,
        moved: next !== text,
        line,
        bytes: Buffer.byteLength(next),
      };
      if (!apply) {
        plans.push(plan);
        continue;
      }
      try {
        snapshot(target, relFull, file);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(temp, next, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(temp, file);
        if (reset) dropPin(target.id, relFull);
        else setPin(target.id, relFull, mode, { line, source: 'reanchor' });
        updatePassportAnchor(target.id, relFull, { anchorKind: 'replace', anchorLine: line });
        plans.push(plan);
      } catch (error) {
        skipped.push({ rel: relFull, reason: String(error?.message || error).slice(0, 160) });
      }
    }
  }

  if (apply && reset && !only) dropPins(target.id);

  return {
    target: target.id,
    targetName: target.name,
    apply,
    placement: mode,
    reset,
    at: new Date().toISOString(),
    plans,
    skipped,
    pins: anchorPinState(target.id).pins,
  };
}
