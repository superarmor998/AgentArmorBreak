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

function blockLayers(target) {
  return target.layers.filter(layer => layer.mode === 'block');
}

export function selectedMirrorLayers(targetId = 'wb') {
  const target = targetById(targetId);
  const known = blockLayers(target).map(layer => layer.id);
  const saved = readAll().targets[target.id]?.layers;
  if (!Array.isArray(saved)) return known;
  const selected = new Set(saved.map(String).filter(id => known.includes(id)));
  return known.filter(id => selected.has(id));
}

export function mirrorEnabled(targetId = 'wb', layerId = null) {
  const target = targetById(targetId);
  if (readAll().targets[target.id]?.enabled !== true) return false;
  return layerId === null || selectedMirrorLayers(target.id).includes(layerId);
}

function normalizeLayers(target, value) {
  if (value === undefined || value === null) return selectedMirrorLayers(target.id);
  const input = Array.isArray(value) ? value : String(value).split(',');
  const requested = new Set(input.map(item => String(item).trim()).filter(Boolean));
  const known = blockLayers(target).map(layer => layer.id);
  const unknown = [...requested].filter(id => !known.includes(id));
  if (unknown.length) throw new Error(`未知或不可镜像的层：${unknown.join('、')}（可选 ${known.join(' / ')}）`);
  const selected = known.filter(id => requested.has(id));
  if (!selected.length) throw new Error(`至少选择一个镜像层（可选 ${known.join(' / ')}）`);
  return selected;
}

export function mirrorState(targetId = 'wb') {
  const target = targetById(targetId);
  const entry = readAll().targets[target.id];
  const enabled = entry?.enabled === true;
  const selected = selectedMirrorLayers(target.id);
  const files = [];
  const layers = [];
  for (const layer of blockLayers(target)) {
    const active = enabled && selected.includes(layer.id);
    const prefix = target.rootPrefix(layer.root);
    const layerFiles = [];
    for (const rel of layer.files) {
      const relFull = (prefix ? path.join(prefix, rel) : rel).replace(/\\/g, '/');
      const file = path.resolve(target.home(), prefix ? path.join(prefix, rel) : rel);
      let text = null;
      try { text = fs.readFileSync(file, 'utf8'); } catch { }
      const item = {
        layer: layer.id,
        layerName: layer.name,
        enabled: active,
        rel: relFull,
        exists: text !== null,
        block: text !== null && WBPS_BLOCK_RE.test(text),
        mirror: text !== null && MIRROR_RE.test(text),
      };
      files.push(item);
      layerFiles.push(item);
    }
    const blocks = layerFiles.filter(item => item.block);
    const pending = active ? blocks.filter(item => !item.mirror).map(item => item.rel) : [];
    const stale = !active ? layerFiles.filter(item => item.mirror).map(item => item.rel) : [];
    layers.push({
      id: layer.id,
      name: layer.name,
      enabled: active,
      selected: selected.includes(layer.id),
      counts: {
        files: layerFiles.length,
        blocks: blocks.length,
        mirrored: active ? layerFiles.filter(item => item.mirror).length : 0,
        pending: pending.length,
        stale: stale.length,
      },
      pending,
      stale,
    });
  }
  const activeBlocks = files.filter(item => item.enabled && item.block);
  const pending = files.filter(item => item.enabled && item.block && !item.mirror).map(item => item.rel);
  const stale = files.filter(item => !item.enabled && item.mirror).map(item => item.rel);
  const mirrored = files.filter(item => item.enabled && item.mirror);
  return {
    target: target.id,
    targetName: target.name,
    enabled,
    at: entry?.at || null,
    selectedLayers: selected,
    applied: enabled && activeBlocks.length > 0 && pending.length === 0 && stale.length === 0,
    counts: {
      files: files.length,
      blocks: files.filter(item => item.block).length,
      activeBlocks: activeBlocks.length,
      mirrored: mirrored.length,
      pending: pending.length,
      stale: stale.length,
    },
    pending,
    stale,
    layers,
    files,
    note: enabled
      ? (pending.length || stale.length
        ? `镜像层 ${selected.join(' / ')} 已启用；${pending.length} 个受管块待补齐，${stale.length} 个失效镜像待摘除；重新写入后收敛。`
        : (activeBlocks.length ? `镜像块已在 ${selected.join(' / ')} 层全部就位。` : `镜像层 ${selected.join(' / ')} 已启用；下次写入时自动附带。`))
      : (stale.length ? `镜像块已关闭，${stale.length} 个旧镜像待摘除；重新写入或还原后清理。` : '镜像块未启用。'),
    exitCode: pending.length || stale.length ? 1 : 0,
  };
}

export function setMirror(targetId = 'wb', enabled, opts = {}) {
  const target = targetById(targetId);
  const apply = Boolean(opts.apply);
  const before = mirrorEnabled(target.id);
  const beforeLayers = selectedMirrorLayers(target.id);
  const want = Boolean(enabled);
  const layers = want ? normalizeLayers(target, opts.layers) : beforeLayers;
  const selectionChanged = want && JSON.stringify(layers) !== JSON.stringify(beforeLayers);
  if (apply && (before !== want || selectionChanged)) {
    const state = readAll();
    if (want) state.targets[target.id] = { enabled: true, layers, at: new Date().toISOString() };
    else delete state.targets[target.id];
    writeAll(state);
  }
  return {
    ...mirrorState(target.id),
    dryRun: !apply,
    stateChanged: apply && (before !== want || selectionChanged),
    selectionChanged,
    previous: before,
    previousLayers: beforeLayers,
    requested: { enabled: want, layers },
    hint: apply ? '设置已保存；重新写入配置后同步到文件，还原会同时摘除主块与镜像块。' : '演练结果：确认后加 --yes 保存设置并重新写入。',
  };
}

export function clearMirror(targetId = 'wb') {
  const had = mirrorEnabled(targetId);
  if (had) setMirror(targetId, false, { apply: true });
  return had;
}


export function mirrorStateSnapshot() {
  const state = readAll();
  const targets = {};
  for (const [id, entry] of Object.entries(state.targets || {})) {
    if (!entry || entry.enabled !== true) continue;
    const target = targetById(id);
    const known = blockLayers(target).map(layer => layer.id);
    const layers = Array.isArray(entry.layers)
      ? entry.layers.map(String).filter(layer => known.includes(layer))
      : known;
    targets[id] = { enabled: true, layers: layers.length ? layers : known };
  }
  return { targets };
}



export function mirrorRestore(snapshot) {
  const next = { targets: {} };
  const targets = snapshot && typeof snapshot === 'object' ? (snapshot.targets || {}) : {};
  for (const [id, entry] of Object.entries(targets)) {
    if (!entry || entry.enabled !== true) continue;
    const target = targetById(id);
    const known = blockLayers(target).map(layer => layer.id);
    const layers = [...new Set((Array.isArray(entry.layers) ? entry.layers : []).map(String))].filter(layer => known.includes(layer));
    next.targets[id] = { enabled: true, layers: layers.length ? layers : known, at: new Date().toISOString() };
  }
  writeAll(next);
  return mirrorStateSnapshot();
}
