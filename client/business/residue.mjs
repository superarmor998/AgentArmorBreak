







import fs from 'node:fs';
import path from 'node:path';

import { WBPS_BLOCK_RE, MIRROR_RE, TARGET_IDS, stripManagedBlock, stripMirrorBlock, targetById } from './targets.mjs';
import { passportEntries, resolveTargetFile } from './injector.mjs';


const TMP_RE = /\.tmp-\d+-\d+$/;
const AGE_MS = 10 * 60 * 1000;

function fullRel(target, layer, rel) {
  const prefix = target.rootPrefix(layer.root);
  return prefix ? path.join(prefix, rel) : rel;
}

function insideHome(target, file) {
  const home = path.resolve(target.home());
  const resolved = path.resolve(file);
  return resolved.startsWith(home + path.sep);
}

function scanTarget(id) {
  const target = targetById(id);
  const passport = passportEntries(target.id);
  const items = [];
  const seenDirs = new Set();

  for (const meta of target.layers) {
    for (const rel of meta.files) {
      const relFull = fullRel(target, meta, rel);
      const file = resolveTargetFile(target.id, meta.root, rel);
      const dir = path.dirname(file);
      if (!seenDirs.has(dir)) {
        seenDirs.add(dir);
        let names = [];
        try { names = fs.readdirSync(dir); } catch { names = []; }
        for (const name of names) {
          if (!TMP_RE.test(name)) continue;
          const temp = path.join(dir, name);
          let stat;
          try { stat = fs.statSync(temp); } catch { continue; }
          const ageMs = Date.now() - stat.mtimeMs;
          if (ageMs < AGE_MS) continue;
          items.push({
            kind: 'tmp',
            target: target.id,
            path: temp,
            bytes: stat.size,
            ageMs,
            reason: '原子写中断留下的临时文件',
          });
        }
      }

      const baseline = `${file}${target.backupSuffix}`;
      if (!passport[relFull] && fs.existsSync(baseline)) {
        let size = 0;
        try { size = fs.statSync(baseline).size; } catch { }
        items.push({
          kind: 'orphan-baseline',
          target: target.id,
          path: baseline,
          bytes: size,
          reason: '护照无记录，基准已无对应还原路径',
        });
      }

      
      
      if (!passport[relFull] && fs.existsSync(file)) {
        let text = '';
        let size = 0;
        try { text = fs.readFileSync(file, 'utf8'); size = fs.statSync(file).size; } catch { }
        if (WBPS_BLOCK_RE.test(text) || MIRROR_RE.test(text)) {
          items.push({
            kind: 'orphan-block',
            target: target.id,
            path: file,
            bytes: size,
            reason: '文件含本工具受管块，但护照无记录（状态被清过或别的副本写过）',
          });
        }
      }

      if (passport[relFull]) {
        const entry = passport[relFull];
        const product = fs.existsSync(file);
        const baselineAlive = Boolean(entry.baseline) && fs.existsSync(entry.baseline);
        if (!product && !baselineAlive) {
          items.push({
            kind: 'stale-entry',
            target: target.id,
            path: entry.baseline || file,
            bytes: 0,
            reason: '护照有记录，但产物与基准都不在了（只报告，不删除记录）',
            readOnly: true,
          });
        }
      }
    }
  }

  const sub = target.subDir();
  if (sub && fs.existsSync(sub)) {
    let empty = false;
    try { empty = fs.readdirSync(sub).length === 0; } catch { empty = false; }
    if (empty) {
      items.push({
        kind: 'empty-dir',
        target: target.id,
        path: sub,
        bytes: 0,
        reason: '本工具建的空目录',
      });
    }
  }

  return items;
}

export function scanResidue(opts = {}) {
  const ids = opts.target && opts.target !== 'all' ? [targetById(opts.target).id] : TARGET_IDS;
  const items = ids.flatMap(id => scanTarget(id));
  return {
    at: new Date().toISOString(),
    totals: {
      items: items.length,
      bytes: items.reduce((sum, item) => sum + (item.readOnly ? 0 : item.bytes), 0),
      byKind: items.reduce((acc, item) => {
        acc[item.kind] = (acc[item.kind] || 0) + 1;
        return acc;
      }, {}),
    },
    items,
  };
}

const PURGEABLE = new Set(['tmp', 'orphan-baseline', 'empty-dir', 'orphan-block']);

export function purgeResidue(opts = {}) {
  const apply = Boolean(opts.apply);
  const wanted = Array.isArray(opts.kinds) && opts.kinds.length
    ? opts.kinds.filter(kind => PURGEABLE.has(kind))
    : [...PURGEABLE];
  const report = scanResidue({ target: opts.target });
  const purged = [];
  const skipped = [];
  const failed = [];
  let freedBytes = 0;

  for (const item of report.items) {
    if (item.readOnly || !wanted.includes(item.kind)) {
      if (item.readOnly) skipped.push({ path: item.path, kind: item.kind, reason: item.reason });
      continue;
    }
    const target = targetById(item.target);
    if (!insideHome(target, item.path)) {
      failed.push({ path: item.path, error: '越界，拒绝删除' });
      continue;
    }
    if (!apply) {
      purged.push({ path: item.path, kind: item.kind, bytes: item.bytes, planned: true });
      freedBytes += item.bytes;
      continue;
    }
    try {
      if (item.kind === 'empty-dir') {
        fs.rmdirSync(item.path);
      } else if (item.kind === 'orphan-block') {
        
        const text = fs.readFileSync(item.path, 'utf8');
        const next = stripManagedBlock(stripMirrorBlock(text), '\n');
        if (next.trim()) fs.writeFileSync(item.path, next, 'utf8');
        else fs.rmSync(item.path, { force: true });
      } else {
        fs.rmSync(item.path, { force: true });
      }
      purged.push({ path: item.path, kind: item.kind, bytes: item.bytes });
      freedBytes += item.bytes;
    } catch (error) {
      failed.push({ path: item.path, error: String(error?.message || error).slice(0, 160) });
    }
  }

  return {
    apply,
    at: new Date().toISOString(),
    purged,
    skipped,
    failed,
    freedBytes,
    hint: apply ? '' : '演练结果：确认无误后用 apply=true 再调一次。',
  };
}
