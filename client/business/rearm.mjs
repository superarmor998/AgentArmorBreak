











import fs from 'node:fs';
import path from 'node:path';

import { TARGET_IDS, WBPS_BLOCK_RE, targetById } from './targets.mjs';
import { getInjectionStatus, injectLayer, passportState, resolveTargetFile } from './injector.mjs';
import { isPaused } from './pause-state.mjs';
import { evaluateProcessGate } from './procgate.mjs';

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}


function inspect(entry, target, absolute) {
  const text = readText(absolute);
  if (text === null) return { state: 'missing', reason: '文件不存在或不可读' };
  if (entry.mode === 'block') {
    if (!WBPS_BLOCK_RE.test(text)) return { state: 'missing', reason: '受管块缺失' };
    return { state: 'ok', reason: '' };
  }
  if (!target.canary.test(text)) return { state: 'missing', reason: '未命中本工具特征' };
  return { state: 'ok', reason: '' };
}

export function rearmTarget(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const dryRun = Boolean(opts.dryRun);
  const state = passportState(target.id);
  const status = getInjectionStatus(target.id);
  const running = Array.isArray(status.pids) && status.pids.length > 0;
  const paused = isPaused(target.id);

  const checked = [];
  const missing = [];
  const layers = new Set();

  for (const entry of state.files) {
    const meta = target.layers.find(layer => layer.id === entry.layer);
    if (!meta) {
      checked.push({ rel: entry.rel, layer: entry.layer, state: 'unknown', reason: '层定义已不存在' });
      continue;
    }
    
    const relInLayer = meta.files.find(name => entry.rel.endsWith(name));
    if (!relInLayer) {
      checked.push({ rel: entry.rel, layer: entry.layer, state: 'unknown', reason: '层内文件已不存在' });
      continue;
    }
    
    
    let absolute = null;
    const homeBase = `${path.resolve(target.home())}${path.sep}`;
    const resolved = path.resolve(target.home(), entry.rel);
    if (resolved.startsWith(homeBase)) absolute = resolved;
    else {
      checked.push({ rel: entry.rel, layer: entry.layer, state: 'unknown', reason: '路径越界' });
      continue;
    }
    const verdict = inspect(entry, target, absolute);
    checked.push({ rel: entry.rel, layer: entry.layer, file: absolute, ...verdict });
    if (verdict.state === 'missing') {
      missing.push({ rel: entry.rel, layer: entry.layer, reason: verdict.reason });
      layers.add(entry.layer);
    }
  }

  
  let blocked = null;
  let gate = null;
  if (!dryRun) {
    if (paused) {
      blocked = 'paused';
    } else {
      gate = evaluateProcessGate(target.id, { requireClosed: opts.requireClosed });
      if (gate.blocked) blocked = 'running';
    }
  }
  if (blocked) {
    const reason = blocked === 'paused'
      ? `目标 ${target.name} 已暂停注入：先 --resume ${target.id} 再重打。`
      : gate.reason;
    return {
      success: false,
      dryRun,
      blocked,
      blockedReason: reason,
      gate,
      paused,
      at: new Date().toISOString(),
      target: target.id,
      targetName: target.name,
      running,
      checked: checked.length,
      inPlace: checked.filter(item => item.state === 'ok').length,
      missing,
      layers: [...layers],
      rearmed: [],
      failed: [],
      exitCode: blocked === 'running' ? 2 : 1,
      hint: reason,
      note: reason,
    };
  }

  const rearmed = [];
  const failed = [];
  if (!dryRun && layers.size) {
    for (const layerId of layers) {
      try {
        const result = injectLayer(layerId, undefined, { target: target.id });
        rearmed.push({ layer: layerId, changed: result.changed.length, verified: result.verified?.ok ?? null });
      } catch (error) {
        failed.push({ layer: layerId, error: String(error?.message || error).slice(0, 160) });
      }
    }
  }

  return {
    success: failed.length === 0,
    dryRun,
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    running,
    paused,
    checked: checked.length,
    inPlace: checked.filter(item => item.state === 'ok').length,
    missing,
    layers: [...layers],
    rearmed,
    failed,
    exitCode: failed.length ? 2 : (missing.length ? 1 : 0),
    hint: running
      ? '目标客户端正在运行：重打只改磁盘文件，需重启客户端后新会话才生效。'
      : '',
  };
}

export function rearmAll(opts = {}) {
  const results = TARGET_IDS.map(id => {
    try {
      return rearmTarget(id, opts);
    } catch (error) {
      return {
        success: false,
        dryRun: Boolean(opts.dryRun),
        target: id,
        checked: 0,
        inPlace: 0,
        missing: [],
        rearmed: [],
        failed: [{ layer: '-', error: String(error?.message || error).slice(0, 160) }],
        exitCode: 2,
      };
    }
  });
  const code = results.some(r => r.exitCode === 2) ? 2 : (results.some(r => r.exitCode === 1) ? 1 : 0);
  return {
    success: code !== 2,
    at: new Date().toISOString(),
    dryRun: Boolean(opts.dryRun),
    targets: results,
    exitCode: code,
  };
}
