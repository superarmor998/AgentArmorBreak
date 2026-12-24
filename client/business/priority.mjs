











import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';

const CONFIG = path.join(STATE_DIR, 'priority.json');


export const HOST_ANCHORS = Object.freeze([
  { id: 'harness:identity', order: -1000, note: '官方身份段' },
  { id: 'deployment:persona-prefix', order: 0, note: '人设前缀' },
  { id: 'tools:guide', order: 900, note: '工具用法指引起始' },
  { id: 'tools:guide-end', order: 3100, note: '工具用法指引结束' },
  { id: 'environment:suffix', order: 10000, note: '环境后缀起始' },
]);

export const PRESETS = Object.freeze([
  { id: 'standard', value: -100, note: '默认：身份段之后、人设前缀之前' },
  { id: 'extreme', value: -999, note: '极限：抢在官方身份段之前，成为第一段指令' },
  { id: 'after-persona', value: 50, note: '人设前缀之后、工具指引之前' },
  { id: 'after-tools', value: 3200, note: '全部工具指引之后' },
]);



const DEFAULTS = Object.freeze({
  dsh: { prompt: -100, persona: 50, memory: 70, profile: 80, sections: 100 },
  wb: { template: 100, bootstrap: 150, rules: 200, memory: 300, profile: 400 },
  codex: { prompt: 100 },
  claude: { prompt: 100 },
  zcode: { prompt: 100 },
  cursor: { prompt: 100 },
  antigravity: { prompt: 100 },
});


const CLAIMABLE = Object.freeze({ dsh: ['prompt'] });

const MIN = -9999;
const MAX = 99999;

function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    return raw && typeof raw === 'object' && raw.overrides ? raw : { overrides: {} };
  } catch {
    return { overrides: {} };
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  const temp = `${CONFIG}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, CONFIG);
}

function defaultOf(targetId, layerId) {
  const table = DEFAULTS[targetId] || {};
  return Object.prototype.hasOwnProperty.call(table, layerId) ? table[layerId] : null;
}

export function layerPriority(targetId, layerId) {
  const cfg = readConfig();
  const override = cfg.overrides?.[targetId]?.[layerId];
  if (typeof override === 'number') return { value: override, source: 'override' };
  const base = defaultOf(targetId, layerId);
  return base === null ? { value: null, source: 'none' } : { value: base, source: 'default' };
}


function bracketOf(value) {
  if (value === null) return null;
  let before = null;
  let after = null;
  for (const anchor of HOST_ANCHORS) {
    if (anchor.order <= value) before = anchor;
    else if (!after) after = anchor;
  }
  return { after: before, before: after };
}

export function priorityReport(targetId = 'dsh') {
  const target = targetById(targetId);
  const claimable = CLAIMABLE[target.id] || [];
  const rows = target.layers.map(meta => {
    const { value, source } = layerPriority(target.id, meta.id);
    return {
      layer: meta.id,
      layerName: meta.name,
      priority: value,
      source,
      claimable: claimable.includes(meta.id),
      bracket: bracketOf(value),
    };
  });
  const claimRows = rows.filter(row => row.claimable);
  return {
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    rows,
    claimable: claimRows.map(row => ({ layer: row.layer, priority: row.priority })),
    anchors: HOST_ANCHORS,
    presets: PRESETS,
    file: CONFIG,
    note: claimable.length
      ? '只有 claimable 的层会真正改变宿主侧拼接位次；其余层的 priority 仅作标注。'
      : '本目标未暴露宿主位次机制，priority 仅作标注，不产生抢占效果。',
  };
}

export function setPriority(targetId, layerId, value) {
  const target = targetById(targetId);
  const meta = target.layers.find(layer => layer.id === layerId);
  if (!meta) throw new Error(`未知层：${layerId}（可选 ${target.layers.map(l => l.id).join(' / ')}）`);
  const num = Number(value);
  if (!Number.isInteger(num)) throw new Error('priority 必须是整数');
  if (num < MIN || num > MAX) throw new Error(`priority 超出范围：${MIN} ~ ${MAX}`);

  const cfg = readConfig();
  if (!cfg.overrides[target.id]) cfg.overrides[target.id] = {};
  cfg.overrides[target.id][layerId] = num;
  cfg.updatedAt = new Date().toISOString();
  writeConfig(cfg);

  return {
    target: target.id,
    layer: layerId,
    priority: num,
    claimable: (CLAIMABLE[target.id] || []).includes(layerId),
    bracket: bracketOf(num),
    updatedAt: cfg.updatedAt,
  };
}

export function setPreset(targetId, layerId, presetId) {
  const preset = PRESETS.find(item => item.id === presetId);
  if (!preset) throw new Error(`未知预设：${presetId}（可选 ${PRESETS.map(p => p.id).join(' / ')}）`);
  return setPriority(targetId, layerId, preset.value);
}

export function resetPriority(targetId, layerId) {
  const target = targetById(targetId);
  const cfg = readConfig();
  if (cfg.overrides?.[target.id]) {
    if (layerId) delete cfg.overrides[target.id][layerId];
    else delete cfg.overrides[target.id];
  }
  cfg.updatedAt = new Date().toISOString();
  writeConfig(cfg);
  return { target: target.id, layer: layerId || 'all', reset: true, updatedAt: cfg.updatedAt };
}

export function priorityAll() {
  return {
    at: new Date().toISOString(),
    targets: TARGET_IDS.map(id => {
      try {
        return priorityReport(id);
      } catch (error) {
        return { target: id, rows: [], error: String(error?.message || error).slice(0, 160) };
      }
    }),
  };
}


export function priorityStateSnapshot() {
  const cfg = readConfig();
  const overrides = {};
  for (const [tid, bucket] of Object.entries(cfg.overrides || {})) {
    if (!bucket || typeof bucket !== 'object') continue;
    const layers = {};
    for (const [layerId, value] of Object.entries(bucket)) {
      if (Number.isInteger(value)) layers[layerId] = value;
    }
    if (Object.keys(layers).length) overrides[tid] = layers;
  }
  return { overrides };
}


export function priorityRestore(input) {
  const overrides = {};
  for (const [tid, bucket] of Object.entries(input?.overrides || {})) {
    const target = targetById(tid);
    const knownLayers = new Set(target.layers.map(item => item.id));
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) throw new Error(`priority.${tid} 必须是对象`);
    const layers = {};
    for (const [layerId, value] of Object.entries(bucket)) {
      if (!knownLayers.has(layerId)) throw new Error(`priority.${tid} 含未知层：${layerId}`);
      const num = Number(value);
      if (!Number.isInteger(num)) throw new Error(`priority.${tid}.${layerId} 必须是整数`);
      if (num < MIN || num > MAX) throw new Error(`priority.${tid}.${layerId} 超出范围：${MIN} ~ ${MAX}`);
      layers[layerId] = num;
    }
    if (Object.keys(layers).length) overrides[tid] = layers;
  }
  writeConfig({ overrides, updatedAt: new Date().toISOString() });
  return { overrides };
}
