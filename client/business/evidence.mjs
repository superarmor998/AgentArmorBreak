





import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { targetById } from './targets.mjs';
import { getInjectionStatus, passportState } from './injector.mjs';

const CACHE_MS = 20000;
const PROCESS_TTL_MS = 60000;
const memo = new Map();
const processMemo = new Map();

function cachedProcessStart(image) {
  const key = image.toLowerCase();
  const hit = processMemo.get(key);
  if (hit && Date.now() - hit.at < PROCESS_TTL_MS) return hit.value;
  if (process.platform !== 'win32') {
    const value = { available: false, at: null, reason: '非 Windows 平台' };
    processMemo.set(key, { at: Date.now(), value });
    return value;
  }
  const name = image.replace(/\.exe$/i, '');
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    `$p = Get-Process -Name '${name.replace(/'/g, "''")}' | Sort-Object StartTime | Select-Object -First 1`,
    'if ($p) { $p.StartTime.ToUniversalTime().ToString("o") }',
  ].join('; ');
  let value;
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
    }).trim();
    value = { available: true, at: out || null, reason: out ? '' : '进程未运行' };
  } catch (error) {
    value = { available: false, at: null, reason: String(error?.message || error).slice(0, 120) };
  }
  processMemo.set(key, { at: Date.now(), value });
  return value;
}




function newestSession(home) {
  const roots = ['projects', 'sessions'].map(name => path.join(home, name));
  let newest = null;
  let newestFile = '';
  let count = 0;
  const walk = (dir, depth) => {
    if (depth < 0 || count >= 4000) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (count >= 4000) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth - 1);
        continue;
      }
      if (!/\.jsonl$/i.test(entry.name)) continue;
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      count += 1;
      const at = Math.max(stat.birthtimeMs || 0, stat.mtimeMs || 0);
      if (!newest || at > newest) {
        newest = at;
        newestFile = full;
      }
    }
  };
  for (const root of roots) walk(root, 2);
  return {
    available: roots.some(root => fs.existsSync(root)),
    newestAt: newest ? new Date(newest).toISOString() : null,
    newestFile,
    count,
  };
}

function layerEvidence(status, passport) {
  const atByRel = new Map(passport.files.map(item => [item.rel.replace(/\\/g, '/'), item.at]));
  return (status.layers || []).map(layer => {
    const files = layer.files.map(file => {
      const rel = file.rel.replace(/\\/g, '/');
      return {
        rel,
        exists: file.exists,
        canary: file.canary,
        size: file.size,
        mtime: file.mtime,
        writtenAt: atByRel.get(rel) || null,
      };
    });
    const stamps = files.map(file => file.writtenAt || file.mtime).filter(Boolean).sort();
    return {
      id: layer.id,
      name: layer.name,
      ok: layer.ok,
      ready: layer.ready,
      files,
      lastWrite: stamps.length ? stamps[stamps.length - 1] : null,
      evidence: layer.ok
        ? `${files.length} 个文件命中口令`
        : `${files.filter(item => !item.exists).length} 个缺失 / ${files.filter(item => item.exists && !item.canary).length} 个未命中`,
    };
  });
}

const VERDICT_TEXT = {
  'not-injected': '尚未写入：没有任何一层命中本工具口令',
  'not-running': '已写入，客户端未运行：启动后会读入当前文件',
  'restart-required': '文件比进程新：客户端内存里还是旧模板，需要完全退出后重启',
  'new-session-required': '写入后没开过新会话：系统提示在会话创建时已固化，新建一个会话',
  ready: '文件、进程、会话三层都满足生效前提',
};

export function injectionEvidence(targetId = 'wb') {
  const target = targetById(targetId);
  const hit = memo.get(target.id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const status = getInjectionStatus(target.id);
  let passport = { files: [] };
  try { passport = passportState(target.id); } catch { }
  const layers = layerEvidence(status, passport);

  const writeStamps = passport.files.map(item => item.at).filter(Boolean).sort();
  const injectedAt = writeStamps.length ? writeStamps[writeStamps.length - 1] : null;

  const pids = status.pids || [];
  const proc = pids.length ? cachedProcessStart(target.processImage) : { available: true, at: null, reason: '进程未运行' };
  const processStale = Boolean(
    pids.length && injectedAt && proc.at && Date.parse(proc.at) < Date.parse(injectedAt) - 2000,
  );

  const session = newestSession(target.home());
  const sessionAfter = session.newestAt && injectedAt
    ? Date.parse(session.newestAt) >= Date.parse(injectedAt)
    : null;

  let verdict = 'ready';
  if (!status.counts.injected) verdict = 'not-injected';
  else if (!pids.length) verdict = 'not-running';
  else if (processStale) verdict = 'restart-required';
  else if (sessionAfter === false) verdict = 'new-session-required';

  const notes = [];
  if (processStale) {
    notes.push(`进程启动于 ${proc.at}，晚于该时间的写入才可能生效。`);
  }
  if (sessionAfter === false) {
    notes.push(`最近会话创建于 ${session.newestAt}，早于写入时间 ${injectedAt}。`);
  }
  if (pids.length && !proc.available) {
    notes.push(`进程启动时间不可读（${proc.reason}），进程层结论按未知处理。`);
  }

  const value = {
    target: target.id,
    targetName: target.name,
    at: new Date().toISOString(),
    verdict,
    verdictText: VERDICT_TEXT[verdict],
    counts: status.counts,
    injectedAt,
    layers,
    process: {
      pids,
      startAt: proc.at,
      available: proc.available,
      stale: processStale,
      reason: proc.reason || '',
    },
    session: {
      ...session,
      afterInjection: sessionAfter,
    },
    notes,
  };
  memo.set(target.id, { at: Date.now(), value });
  return value;
}

export function clearEvidenceCache() {
  memo.clear();
  processMemo.clear();
}
