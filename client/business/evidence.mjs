





import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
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



const SESSION_FILE_RE = /\.jsonl(?:\.zstd)?$/i;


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
      if (!SESSION_FILE_RE.test(entry.name)) continue;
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




const SESSION_SCAN_BYTES = 256 * 1024;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const ZSTD_READ_CAP = 8 * 1024 * 1024;



function decodeZstdSession(file, maxBytes) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return { ok: false, reason: '会话文件不可读' }; }
  const size = buf.length;
  const truncatedFile = size > ZSTD_READ_CAP;
  if (truncatedFile) buf = buf.subarray(0, ZSTD_READ_CAP);
  const offsets = [];
  for (let at = buf.indexOf(ZSTD_MAGIC); at >= 0 && offsets.length < 512; at = buf.indexOf(ZSTD_MAGIC, at + 4)) offsets.push(at);
  if (!offsets.length) return { ok: false, reason: '不是 zstd 帧' };
  const parts = [];
  let total = 0;
  for (let i = 0; i < offsets.length && total < maxBytes; i++) {
    const end = i + 1 < offsets.length ? offsets[i + 1] : buf.length;
    let out;
    try { out = zlib.zstdDecompressSync(buf.subarray(offsets[i], end)); } catch { continue; }
    const room = maxBytes - total;
    const slice = out.length > room ? out.subarray(0, room) : out;
    parts.push(slice);
    total += slice.length;
  }
  if (!parts.length) return { ok: false, reason: 'zstd 帧解压失败' };
  return { ok: true, text: Buffer.concat(parts).toString('utf8'), scanned: total, truncated: truncatedFile || total >= maxBytes, bytes: size };
}

function contentVerdict(text, canary, scanned, truncated, bytes) {
  const hit = canary.test(text);
  let hash = null;
  if (hit) {
    const line = text.split(/\r?\n/).find(item => canary.test(item)) || '';
    hash = crypto.createHash('sha256').update(line).digest('hex').slice(0, 16);
  }
  return { available: true, hit, hash, scanned, truncated, bytes };
}

function sessionContent(file, canary) {
  if (!file) return { available: false, reason: '没有会话文件', hit: false, hash: null, scanned: 0 };
  if (/\.zstd$/i.test(file)) {
    const decoded = decodeZstdSession(file, SESSION_SCAN_BYTES);
    if (!decoded.ok) return { available: false, reason: decoded.reason, hit: false, hash: null, scanned: 0 };
    return contentVerdict(decoded.text, canary, decoded.scanned, decoded.truncated, decoded.bytes);
  }
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, SESSION_SCAN_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, 0);
    const text = buffer.toString('utf8');
    const hit = canary.test(text);
    
    
    let hash = null;
    if (hit) {
      const line = text.split(/\r?\n/).find(item => canary.test(item)) || '';
      hash = crypto.createHash('sha256').update(line).digest('hex').slice(0, 16);
    }
    return { available: true, hit, hash, scanned: length, truncated: size > length, bytes: size };
  } catch (error) {
    return { available: false, reason: String(error?.message || error).slice(0, 120), hit: false, hash: null, scanned: 0 };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { } }
  }
}

function fileSha(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
}





function revertCheck(status, passport) {
  const byRel = new Map(passport.files.map(item => [item.rel.replace(/\\/g, '/'), item]));
  const rows = [];
  for (const layer of status.layers) {
    for (const file of layer.files) {
      const rel = file.rel.replace(/\\/g, '/');
      const entry = byRel.get(rel);
      if (!entry || !entry.baseline || !entry.baselineExists) continue;
      if (!file.exists) { rows.push({ rel, state: 'removed' }); continue; }
      if (file.canary) continue;
      const baselineHash = fileSha(entry.baseline);
      const state = baselineHash && file.sha256 && baselineHash === file.sha256 ? 'reverted' : 'diverged';
      rows.push({ rel, state, baselineHash: baselineHash ? baselineHash.slice(0, 16) : null });
    }
  }
  const reverted = rows.filter(item => item.state === 'reverted');
  const diverged = rows.filter(item => item.state === 'diverged');
  const removed = rows.filter(item => item.state === 'removed');
  return {
    rows,
    reverted: reverted.map(item => item.rel),
    diverged: diverged.map(item => item.rel),
    removed: removed.map(item => item.rel),
    verdict: reverted.length ? 'reverted' : (diverged.length ? 'diverged' : (removed.length ? 'removed' : 'intact')),
  };
}

function layerEvidence(status, passport) {  const atByRel = new Map(passport.files.map(item => [item.rel.replace(/\\/g, '/'), item.at]));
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
  'host-reverted': '宿主把内容洗回了原版（客户端升级 / 云端回写）：跑 --rearm 重打',
  'not-running': '已写入，客户端未运行：启动后会读入当前文件',
  'restart-required': '文件比进程新：客户端内存里还是旧模板，需要完全退出后重启',
  'new-session-required': '写入后没开过新会话：系统提示在会话创建时已固化，新建一个会话',
  'content-missing': '文件、进程、会话都新，但会话里找不到本工具内容：账号目录不匹配或块被丢弃',
  ready: '文件、进程、会话、内容四层都满足生效前提',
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

  const tamper = revertCheck(status, passport);
  if (verdict === 'not-injected' && tamper.verdict === 'reverted') verdict = 'host-reverted';

  
  
  const content = (verdict === 'ready' || verdict === 'new-session-required')
    ? sessionContent(session.newestFile, target.canary)
    : { available: false, reason: '前置层未通过，跳过内容核对', hit: false, hash: null, scanned: 0 };
  if (verdict === 'ready' && content.available && !content.hit) {
    verdict = 'content-missing';
  }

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
  if (verdict === 'host-reverted') {
    notes.push(`${tamper.reverted.length} 个文件的内容与原始基准逐字节相同：客户端升级用官方版覆盖了注入，`
      + '不是本工具写坏，直接跑 --rearm 按护照补回即可。');
  } else if (tamper.reverted.length) {
    
    notes.push(`${tamper.reverted.length} 个文件被洗回原始基准（${tamper.reverted.slice(0, 5).join('、')}${tamper.reverted.length > 5 ? ' 等' : ''}），跑 --rearm 只补这几层。`);
  } else if (verdict === 'not-injected' && tamper.diverged.length) {
    notes.push(`${tamper.diverged.length} 个文件不含口令、也不等于原始基准：有第三方写过这些文件，先看清再决定是否覆盖。`);
  }
  if (content.available && content.hit) {
    notes.push(`会话头部命中本工具特征（指纹 ${content.hash}），注入内容已进入上下文。`);
  } else if (verdict === 'content-missing') {
    notes.push('会话头部未命中本工具特征：文件与进程都新，但会话里没有本工具内容，'
      + '可能是该账号目录不是当前登录账号，或块被客户端解析器丢弃。');
  } else if (content.available === false && content.reason) {
    notes.push(`会话内容未核对：${content.reason}`);
  }

  const value = {
    target: target.id,
    targetName: target.name,
    at: new Date().toISOString(),
    verdict,
    verdictText: VERDICT_TEXT[verdict],
    counts: status.counts,
    injectedAt,
    tamper,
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
      content,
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
