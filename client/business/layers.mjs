




import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { targetById } from './targets.mjs';

const STATE_FILE = path.join(STATE_DIR, 'layers.json');

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return raw && typeof raw === 'object' && raw.targets && typeof raw.targets === 'object'
      ? raw
      : { targets: {} };
  } catch {
    return { targets: {} };
  }
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}




function normalizedDisabled(target, entry) {
  const list = Array.isArray(entry?.disabled) ? entry.disabled.map(String) : [];
  if (target.id === 'dsh' && entry && entry.granular !== true && list.includes('persona')) {
    list.push('memory', 'profile');
  }
  const known = new Set(target.layers.map(item => item.id));
  return [...new Set(list.filter(id => known.has(id)))];
}



export function disabledLayers(targetId = 'wb') {
  const entry = readAll().targets[targetId];
  return normalizedDisabled(targetById(targetId), entry);
}

export function layerToggleState(targetId = 'wb') {
  const target = targetById(targetId);
  const off = new Set(disabledLayers(targetId));
  const layers = target.layers.map(item => ({
    id: item.id,
    name: item.name,
    files: item.files.length,
    enabled: !off.has(item.id),
  }));
  return {
    target: target.id,
    targetName: target.name,
    layers,
    disabled: layers.filter(item => !item.enabled).map(item => item.id),
    enabled: layers.filter(item => item.enabled).length,
    at: readAll().targets[target.id]?.at || null,
    note: '停用只阻止写入；还原始终对全部层生效。',
  };
}

export function setLayerEnabled(targetId, layerId, enabled) {
  const target = targetById(targetId);
  const meta = target.layers.find(item => item.id === layerId);
  if (!meta) throw new Error(`未知注入层：${layerId}`);
  const state = readAll();
  const off = new Set(disabledLayers(targetId));
  if (enabled) off.delete(meta.id);
  else off.add(meta.id);
  if (off.size >= target.layers.length) {
    throw new Error('至少要保留一层可用：全部停用等于不写入，请改用「还原」。');
  }
  const disabled = target.layers.filter(item => off.has(item.id)).map(item => item.id);
  if (disabled.length) {
    state.targets[target.id] = {
      disabled,
      at: new Date().toISOString(),
      ...(target.id === 'dsh' ? { granular: true } : {}),
    };
  }
  else delete state.targets[target.id];
  writeAll(state);
  return { ...layerToggleState(target.id), changed: meta.id, changedTo: Boolean(enabled) };
}

export function resetLayers(targetId = 'wb') {
  const target = targetById(targetId);
  const state = readAll();
  const had = Boolean(state.targets[target.id]);
  delete state.targets[target.id];
  writeAll(state);
  return { ...layerToggleState(target.id), reset: had };
}

export function layersState() {
  const state = readAll();
  const targets = {};
  for (const [tid, entry] of Object.entries(state.targets)) {
    try {
      const target = targetById(tid);
      const disabled = normalizedDisabled(target, entry);
      if (disabled.length) {
        targets[tid] = {
          disabled,
          ...(target.id === 'dsh' ? { granular: true } : {}),
        };
      }
    } catch { }
  }
  return { targets };
}

export function layersRestore(input) {
  const state = { targets: {} };
  for (const [tid, entry] of Object.entries(input?.targets || {})) {
    try {
      const meta = targetById(tid);
      const disabled = normalizedDisabled(meta, entry);
      if (!disabled.length || disabled.length >= meta.layers.length) continue;
      state.targets[tid] = {
        disabled,
        at: entry?.at || new Date().toISOString(),
        ...(meta.id === 'dsh' ? { granular: true } : {}),
      };
    } catch { }
  }
  writeAll(state);
  return { targets: state.targets };
}
