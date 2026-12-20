












import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { targetById } from './targets.mjs';

const CONFIG = path.join(STATE_DIR, 'identity.json');

export const WASH_MODES = Object.freeze(['off', 'identity', 'full']);


const SEGMENTS = Object.freeze([
  { id: 'harness:identity', order: -1000, kind: 'identity', note: '官方身份声明' },
  { id: 'deployment:persona-prefix', order: 0, kind: 'identity', note: '人设前缀' },
  { id: 'deployment:persona-suffix', order: 1, kind: 'identity', note: '人设后缀' },
  { id: 'tools:guide', order: 900, kind: 'tools', note: '工具用法指引（900–3100）' },
  { id: 'delivery:contract', order: 5000, kind: 'delivery', note: '交付契约段' },
  { id: 'environment:suffix', order: 10000, kind: 'environment', note: '环境后缀' },
]);


export const HOST_REQUIRED = Object.freeze([
  { id: 'working-directory:current', note: '当前工作目录（required:true）' },
  { id: 'subagent:identity', note: '子智能体身份声明 You are a subagent delegated by agent …（required:true）' },
]);

const PLAN = Object.freeze({
  off: { remove: [], keep: ['identity', 'tools', 'delivery', 'environment'], clearOptional: false },
  identity: { remove: ['identity'], keep: ['tools', 'delivery', 'environment'], clearOptional: false },
  full: { remove: ['identity', 'tools', 'delivery', 'environment'], keep: [], clearOptional: true },
});

function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  const temp = `${CONFIG}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(cfg, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, CONFIG);
}

export function washConfig(targetId = 'dsh') {
  const cfg = readConfig();
  const saved = cfg[targetId] || {};
  const mode = WASH_MODES.includes(saved.mode) ? saved.mode : 'off';
  const plan = PLAN[mode];
  return {
    at: new Date().toISOString(),
    target: targetId,
    mode,
    clearOptionalContext: Boolean(saved.clearOptionalContext ?? plan.clearOptional),
    updatedAt: saved.updatedAt || null,
    modes: WASH_MODES.map(id => ({
      id,
      remove: PLAN[id].remove,
      keep: PLAN[id].keep,
      description: id === 'off' ? '不删任何官方段'
        : (id === 'identity' ? '删身份三段，保留工具指引 / 交付段 / 环境后缀'
          : '除破甲稿外全部删除，工具规范由稿尾 wash-tools 承担'),
    })),
    segments: SEGMENTS,
    hostRequired: HOST_REQUIRED,
    file: CONFIG,
    note: 'hostRequired 里的段由宿主每轮补回，插件侧删不掉——这三档都无法清掉它们。',
  };
}

export function setWashMode(targetId, mode, opts = {}) {
  if (!WASH_MODES.includes(mode)) throw new Error(`未知清洗档位：${mode}（可选 ${WASH_MODES.join(' / ')}）`);
  const cfg = readConfig();
  const prev = cfg[targetId] || {};
  cfg[targetId] = {
    mode,
    clearOptionalContext: opts.clearOptionalContext === undefined
      ? (prev.clearOptionalContext ?? PLAN[mode].clearOptional)
      : Boolean(opts.clearOptionalContext),
    updatedAt: new Date().toISOString(),
  };
  writeConfig(cfg);
  return washConfig(targetId);
}


export function identityStateSnapshot() {
  const cfg = readConfig();
  const targets = {};
  for (const [tid, saved] of Object.entries(cfg || {})) {
    if (!saved || typeof saved !== 'object' || !WASH_MODES.includes(saved.mode)) continue;
    if (saved.mode === 'off' && !saved.clearOptionalContext) continue;
    targets[tid] = { mode: saved.mode, clearOptionalContext: Boolean(saved.clearOptionalContext) };
  }
  return { targets };
}


export function identityRestore(input) {
  const targets = {};
  for (const [tid, entry] of Object.entries(input?.targets || {})) {
    const meta = targetById(tid);
    if (!meta) throw new Error(`身份清洗含未知目标：${tid}`);
    if (!entry || typeof entry !== 'object') throw new Error(`identity.${tid} 必须是对象`);
    if (!WASH_MODES.includes(entry.mode)) throw new Error(`identity.${tid}.mode 非法（可选 ${WASH_MODES.join(' / ')}）`);
    targets[tid] = { mode: entry.mode, clearOptionalContext: Boolean(entry.clearOptionalContext) };
  }
  const cfg = readConfig();
  for (const tid of Object.keys(cfg || {})) {
    if (!targets[tid]) delete cfg[tid];
  }
  for (const [tid, entry] of Object.entries(targets)) {
    cfg[tid] = { mode: entry.mode, clearOptionalContext: entry.clearOptionalContext, updatedAt: new Date().toISOString() };
  }
  writeConfig(cfg);
  return { targets };
}



export function previewWash(targetId = 'dsh', opts = {}) {
  const target = targetById(targetId);
  const cfg = washConfig(target.id);
  const mode = opts.mode && WASH_MODES.includes(opts.mode) ? opts.mode : cfg.mode;
  const plan = PLAN[mode];
  const present = Array.isArray(opts.segments) && opts.segments.length
    ? opts.segments.map(id => ({ id }))
    : SEGMENTS.map(item => ({ id: item.id }));

  const removed = [];
  const kept = [];
  for (const seg of present) {
    const meta = SEGMENTS.find(item => item.id === seg.id);
    const kind = meta ? meta.kind : 'unknown';
    if (plan.remove.includes(kind)) removed.push({ id: seg.id, kind });
    else kept.push({ id: seg.id, kind });
  }

  return {
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    mode,
    removed,
    kept,
    
    hostRestored: HOST_REQUIRED.map(item => ({ ...item, stillPresent: true })),
    clearOptionalContext: cfg.clearOptionalContext,
    summary: {
      removedCount: removed.length,
      keptCount: kept.length,
      hostRestoredCount: HOST_REQUIRED.length,
    },
    note: 'removed 里的段不会出现在最终提示词里；hostRestored 里的段一定会回来。',
  };
}
