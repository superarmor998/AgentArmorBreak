





import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import {
  getInjectionStatus, passportState,
} from './injector.mjs';
import { backupUsage } from './backups.mjs';

const TREE_DEPTH = 3;
const TREE_FILE_CAP = 3000;

function walkTree(root, depth, acc) {
  if (depth < 0 || acc.length >= TREE_FILE_CAP) return acc;
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return acc; }
  for (const entry of entries) {
    if (acc.length >= TREE_FILE_CAP) return acc;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) { walkTree(full, depth - 1, acc); continue; }
    if (!entry.isFile()) continue;
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    acc.push(`${full}\u0000${stat.size}\u0000${Math.round(stat.mtimeMs)}`);
  }
  return acc;
}


export function treeFingerprint(targetId = 'wb') {
  const target = targetById(targetId);
  const roots = [target.home(), path.join(STATE_DIR, 'backups')];
  const acc = [];
  for (const root of roots) walkTree(root, TREE_DEPTH, acc);
  const normalized = acc.sort();
  return {
    entries: normalized.length,
    bytes: normalized.reduce((sum, item) => sum + Number(item.split('\u0000')[1] || 0), 0),
    digest: crypto.createHash('sha256').update(normalized.join('\n')).digest('hex').slice(0, 24),
  };
}




function entryCheck(status, passport) {
  const lockRel = new Map(passport.files.map(item => [item.rel.replace(/\\/g, '/'), item]));
  const rows = [];
  for (const layer of status.layers) {
    for (const file of layer.files) {
      const rel = file.rel.replace(/\\/g, '/');
      const locked = lockRel.get(rel);
      rows.push({
        rel,
        exists: file.exists,
        locked: Boolean(locked),
        
        drifted: Boolean(locked) && !file.exists,
        healthy: file.exists && Boolean(locked),
      });
    }
  }
  const drifted = rows.filter(item => item.drifted).map(item => item.rel);
  const unmanaged = rows.filter(item => item.exists && !item.locked).map(item => item.rel);
  return {
    ok: drifted.length === 0,
    rows,
    drifted,
    unmanaged,
    note: drifted.length
      ? `${drifted.length} 个文件在护照里有记录但当前路径下不存在：客户端改了目录结构或换了账号目录。`
      : '护照路径与现场解析一致。',
  };
}



function runtimeSection(status, target) {
  const pids = status.pids || [];
  const applicable = process.platform === 'win32';
  return {
    applicable,
    pids,
    running: pids.length > 0,
    processImage: target.processImage,
    reason: applicable ? '' : '非 Windows 平台，不读取进程表',
  };
}

function layoutSection(status) {
  return status.layers.map(layer => ({
    id: layer.id,
    name: layer.name,
    disabled: layer.disabled,
    ok: layer.ok,
    files: layer.files.map(file => ({
      rel: file.rel,
      exists: file.exists,
      size: file.size,
      mtime: file.mtime,
      sha256: file.exists ? (file.sha256 || null) : null,
      canary: file.canary,
    })),
  }));
}

export function hostStatus(targetId = 'wb') {
  const target = targetById(targetId);
  const before = treeFingerprint(target.id);

  const status = getInjectionStatus(target.id);
  let passport = { files: [], updatedAt: null, count: 0 };
  try { passport = passportState(target.id); } catch { }

  let usage = null;
  try {
    const all = backupUsage();
    usage = (all.targets || []).find(item => item.target === target.id) || { files: 0, bytes: 0 };
  } catch { }

  const home = target.home();
  const layout = layoutSection(status);
  const entry = entryCheck(status, passport);
  const runtime = runtimeSection(status, target);

  const after = treeFingerprint(target.id);
  const readonly = before.entries === after.entries
    && before.bytes === after.bytes
    && before.digest === after.digest;

  const notApplicable = [];
  if (!runtime.applicable) notApplicable.push('进程启动时间（非 Windows）');
  if (!status.probe?.exists) notApplicable.push(`宿主目录不存在：${home}`);
  if (!(usage && usage.files)) notApplicable.push('备份占用为空（还没注入过）');

  return {
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    home,
    homeExists: fs.existsSync(home),
    entry,
    runtime,
    layout,
    passport: { file: passport.file, count: passport.count, updatedAt: passport.updatedAt },
    backups: usage,
    notApplicable,
    readonly: { ok: readonly, before, after, writes: after.entries - before.entries },
    counts: status.counts,
    exitCode: (entry.ok && readonly) ? 0 : 1,
  };
}

export function hostStatusAll() {
  const targets = TARGET_IDS.map(id => {
    try { return hostStatus(id); } catch (error) {
      return { target: id, error: String(error?.message || error).slice(0, 160), exitCode: 3 };
    }
  });
  return {
    at: new Date().toISOString(),
    targets,
    bad: targets.filter(item => item.exitCode !== 0).map(item => item.target),
    exitCode: targets.some(item => item.exitCode === 3) ? 3 : (targets.some(item => item.exitCode === 1) ? 1 : 0),
  };
}
