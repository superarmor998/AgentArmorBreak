






import fs from 'node:fs';
import path from 'node:path';

import { WBPS_BLOCK_RE, applyManagedBlock, applyMirrorBlock, managedBlockBody, stripManagedBlock, stripMirrorBlock, targetById } from './targets.mjs';
import { mirrorEnabled } from './mirror.mjs';
import { passportEntries, resolveTargetFile } from './injector.mjs';
import { placementOf } from './anchor-pins.mjs';

export function checkIdempotency(targetId = 'wb') {
  const target = targetById(targetId);
  const passport = passportEntries(target.id);
  const rows = [];
  const skipped = [];

  for (const meta of target.layers) {
    if (meta.mode !== 'block') continue;
    const prefix = target.rootPrefix(meta.root);
    for (const rel of meta.files) {
      const relFull = (prefix ? path.join(prefix, rel) : rel).replace(/\\/g, '/');
      const file = resolveTargetFile(target.id, meta.root, rel);
      let text = '';
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        skipped.push({ rel: relFull, reason: '文件不存在' });
        continue;
      }
      if (!WBPS_BLOCK_RE.test(text)) {
        skipped.push({ rel: relFull, reason: '没有受管块' });
        continue;
      }
      const body = managedBlockBody(text) || '';
      const tail = passport[relFull]?.tail ?? '\n';
      const placement = placementOf(target.id, relFull);
      const cleaned = stripManagedBlock(stripMirrorBlock(text), tail);
      const once = applyMirrorBlock(applyManagedBlock(cleaned, body, placement).text, mirrorEnabled(target.id, meta.id));
      const twice = applyMirrorBlock(applyManagedBlock(once, body, placement).text, mirrorEnabled(target.id, meta.id));
      const back = stripManagedBlock(stripMirrorBlock(once), tail);
      rows.push({
        rel: relFull,
        placement,
        
        stable: once === twice,
        
        reversible: back === cleaned,
        bytes: {
          cleaned: Buffer.byteLength(cleaned),
          once: Buffer.byteLength(once),
          back: Buffer.byteLength(back),
        },
      });
    }
  }

  const failed = rows.filter(item => !item.stable || !item.reversible);
  return {
    target: target.id,
    targetName: target.name,
    ok: failed.length === 0,
    counts: { checked: rows.length, failed: failed.length, skipped: skipped.length },
    rows,
    failed,
    skipped,
    note: failed.length
      ? '幂等或可逆性被破坏：先看 failed 里的 bytes 差了几个字节，再排查块边界正则。'
      : '全部文件连写两次一致且摘块可回到原文。',
  };
}
