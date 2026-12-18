import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { MIRROR_RE, WBPS_BLOCK_RE, targetById } from './targets.mjs';

const STATE_FILE = path.join(STATE_DIR, 'mirror.json');

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (raw && typeof raw === 'object' && raw.targets && typeof raw.targets === 'object') return raw;
  } catch { }
  return { targets: {} };
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}

export function mirrorEnabled(targetId = 'wb') {
  return readAll().targets[targetId]?.enabled === true;
}

export function mirrorState(targetId = 'wb') {
  const target = targetById(targetId);
  const enabled = mirrorEnabled(target.id);
  const entry = readAll().targets[target.id];
  const files = [];
  for (const layer of target.layers) {
    if (layer.mode !== 'block') continue;
    const prefix = target.rootPrefix(layer.root);
    for (const rel of layer.files) {
      const relFull = (prefix ? path.join(prefix, rel) : rel).replace(/\\/g, '/');
      const file = path.resolve(target.home(), prefix ? path.join(prefix, rel) : rel);
      let text = null;
      try { text = fs.readFileSync(file, 'utf8'); } catch { }
      files.push({
        rel: relFull,
        exists: text !== null,
        block: text !== null && WBPS_BLOCK_RE.test(text),
        mirror: text !== null && MIRROR_RE.test(text),
      });
    }
  }
  const blocks = files.filter(item => item.block);
  const mirrored = blocks.filter(item => item.mirror);
  const pending = enabled ? blocks.filter(item => !item.mirror).map(item => item.rel) : [];
  const stale = !enabled ? files.filter(item => item.mirror).map(item => item.rel) : [];
  return {
    target: target.id,
    targetName: target.name,
    enabled,
    at: entry?.at || null,
    applied: enabled && blocks.length > 0 && pending.length === 0,
    counts: { files: files.length, blocks: blocks.length, mirrored: mirrored.length, pending: pending.length, stale: stale.length },
    pending,
    stale,
    files,
    note: enabled
      ? (pending.length ? `镜像块已启用，${pending.length} 个受管块待补齐；重新写入后生效。` : (blocks.length ? '镜像块已落在所有现有受管块后。' : '镜像块已启用；下次写入时自动附带。'))
      : (stale.length ? `镜像块已关闭，${stale.length} 个旧镜像待摘除；重新写入或还原后清理。` : '镜像块未启用。'),
    exitCode: pending.length || stale.length ? 1 : 0,
  };
}

export function setMirror(targetId = 'wb', enabled, opts = {}) {
  const target = targetById(targetId);
  const apply = Boolean(opts.apply);
  const before = mirrorEnabled(target.id);
  const want = Boolean(enabled);
  if (apply && before !== want) {
    const state = readAll();
    if (want) state.targets[target.id] = { enabled: true, at: new Date().toISOString() };
    else delete state.targets[target.id];
    writeAll(state);
  }
  return {
    ...mirrorState(target.id),
    dryRun: !apply,
    stateChanged: apply && before !== want,
    previous: before,
    hint: apply ? '设置已保存；重新写入配置后同步到文件，还原会同时摘除主块与镜像块。' : '演练结果：确认后加 --yes 保存设置并重新写入。',
  };
}

export function clearMirror(targetId = 'wb') {
  const had = mirrorEnabled(targetId);
  if (had) setMirror(targetId, false, { apply: true });
  return had;
}
