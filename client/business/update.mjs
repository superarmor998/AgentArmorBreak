










import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

import { STATE_DIR, VERSION } from './config.mjs';
import { IS_SEA, exePath, setExeOverride } from '../runtime.mjs';

const DEFAULT_API = 'https://api.github.com/repos/superarmor998/AgentArmorBreak/releases/latest';
const ALLOW_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
const UA = `AgentArmorBreak/${VERSION} updater`;
const META_MAX = 2 * 1024 * 1024;
const EXE_MAX = 400 * 1024 * 1024;
const INACTIVITY_MS = 45000;
const CHECK_TTL_MS = 15 * 60 * 1000;
const STATE_FILE = path.join(STATE_DIR, 'update.json');

const state = {
  phase: 'idle',
  current: VERSION,
  latest: null,
  available: false,
  message: '本地稳定版；点「检查更新」拉取最新发布',
  channel: customSource() ? 'custom' : 'github',
  source: displaySource(),
  asset: null,
  notes: '',
  error: null,
  checkedAt: null,
  etag: null,
  progress: null,
  target: null,
};
let busy = false;
let installing = false;

function customSource() {
  return String(process.env.SAW_UPDATE_URL || '').trim();
}


function displaySource() {
  const raw = customSource() || DEFAULT_API;
  try {
    const url = new URL(raw);
    return `${url.origin}${url.pathname}`;
  } catch {
    return raw;
  }
}

function isLocalHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

function proxyUrl() {
  const raw = process.env.SAW_UPDATE_PROXY
    || process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy
    || '';
  const value = raw.trim();
  if (!value || /^(none|off|0)$/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

function persist() {
  try {
    const payload = {
      at: new Date().toISOString(),
      current: VERSION,
      latest: state.latest,
      available: state.available,
      message: state.message,
      checkedAt: state.checkedAt,
      etag: state.etag,
      notes: state.notes,
      asset: state.asset,
    };
    const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, STATE_FILE);
  } catch { }
}

function restore() {
  try {
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (saved && saved.latest) {
      state.latest = saved.latest;
      state.available = Boolean(saved.available) && compareVersion(saved.latest, VERSION) > 0;
      state.checkedAt = saved.checkedAt || null;
      state.etag = saved.etag || null;
      state.notes = saved.notes || '';
      state.asset = saved.asset || null;
      state.message = state.available ? `发现 v${state.latest}（上次检查 ${saved.checkedAt || '未知时间'}）` : '已是最新版本';
    }
  } catch { }
}
restore();

export function updateSnapshot() {
  return {
    ...state,
    busy,
    installing,
    mode: IS_SEA ? 'sea' : 'source',
    proxy: proxyUrl() ? 'configured' : 'direct',
  };
}

function compareVersion(a, b) {
  const parse = (value) => String(value || '').replace(/^v/i, '').split(/[.+-]/).map(part => {
    const n = Number(part);
    return Number.isFinite(n) ? n : 0;
  });
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] || 0;
    const y = right[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}



function tunnel(proxy, host, port) {
  return new Promise((resolve, reject) => {
    const headers = { Host: `${host}:${port}` };
    if (proxy.username) {
      const auth = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password || '')}`).toString('base64');
      headers['Proxy-Authorization'] = `Basic ${auth}`;
    }
    const req = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: 'CONNECT',
      path: `${host}:${port}`,
      headers,
      timeout: 15000,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`代理拒绝 CONNECT：HTTP ${res.statusCode}`));
        return;
      }
      resolve(socket);
    });
    req.on('timeout', () => req.destroy(new Error('代理连接超时')));
    req.on('error', reject);
    req.end();
  });
}

async function open(url, opts = {}) {
  const target = new URL(url);
  const secure = target.protocol === 'https:';
  if (!secure && !isLocalHost(target.hostname)) throw new Error('更新源必须是 https');
  if (!customSource() && !ALLOW_HOSTS.has(target.hostname) && !isLocalHost(target.hostname)) {
    throw new Error(`更新源主机不在白名单：${target.hostname}`);
  }
  const port = Number(target.port) || (secure ? 443 : 80);
  const proxy = isLocalHost(target.hostname) ? null : proxyUrl();
  const headers = { 'User-Agent': UA, Accept: '*/*', ...(opts.headers || {}) };
  const socket = proxy && secure ? await tunnel(proxy, target.hostname, port) : null;

  return new Promise((resolve, reject) => {
    const options = {
      method: opts.method || 'GET',
      host: target.hostname,
      port,
      path: `${target.pathname}${target.search}`,
      headers,
      timeout: INACTIVITY_MS,
    };
    if (secure && socket) {
      options.createConnection = () => tls.connect({ socket, servername: target.hostname });
    } else if (secure) {
      options.agent = false;
    }
    const req = (secure ? https : http).request(options, res => resolve({ req, res, url: target.href }));
    req.on('timeout', () => req.destroy(new Error('连接超时')));
    req.on('error', reject);
    req.end();
  });
}

async function readBody(res, max) {
  const chunks = [];
  let size = 0;
  return new Promise((resolve, reject) => {
    res.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) {
        res.destroy();
        reject(new Error('响应体超过上限'));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

async function getJson(url, opts = {}, depth = 0) {
  if (depth > 5) throw new Error('跳转次数过多');
  const { res, req } = await open(url, {
    headers: { Accept: 'application/vnd.github+json, application/json', ...(opts.headers || {}) },
  });
  try {
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      res.resume();
      res.destroy();
      return getJson(new URL(res.headers.location, url).href, opts, depth + 1);
    }
    const etag = res.headers.etag || '';
    if (res.statusCode === 304) {
      res.resume();
      res.destroy();
      return { notModified: true, etag };
    }
    if (res.statusCode !== 200) {
      
      let detail = '';
      try { detail = (await readBody(res, 8192)).slice(0, 300); } catch { }
      res.destroy();
      if (res.statusCode === 403 && /rate limit/i.test(detail)) {
        const reset = Number(res.headers['x-ratelimit-reset']) || 0;
        const at = reset ? new Date(reset * 1000).toLocaleTimeString('zh-CN', { hour12: false }) : '稍后';
        throw new Error(`GitHub API 限流（60 次/小时），${at} 后重试；或配置 SAW_UPDATE_URL 指向自建更新源`);
      }
      throw new Error(`更新源返回 HTTP ${res.statusCode}${detail ? `：${detail.slice(0, 120)}` : ''}`);
    }
    const text = await readBody(res, META_MAX);
    try {
      return { json: JSON.parse(text), etag };
    } catch {
      throw new Error('更新源返回的不是 JSON');
    }
  } finally {
    try { req.destroy(); } catch { }
  }
}

function pickAsset(json) {
  const assets = Array.isArray(json.assets) ? json.assets : [];
  
  const exe = assets.find(asset => /^(AgentArmorBreak|WorkBuddyPromptSuite)-v?[\d.]+\.exe$/i.test(asset.name || ''));
  if (!exe) throw new Error('该版本没有 AgentArmorBreak exe 资产');
  const digest = String(exe.digest || '');
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(digest)?.[1]?.toLowerCase() || '';
  const size = Number(exe.size) || 0;
  if (!sha256) throw new Error('该资产没有提供 SHA-256 摘要，拒绝下载');
  if (!(size > 0 && size < EXE_MAX)) throw new Error(`资产大小异常：${size}`);
  return {
    name: exe.name,
    size,
    sha256,
    url: exe.browser_download_url || exe.url,
    version: String(json.tag_name || '').replace(/^v/i, ''),
    notes: String(json.body || '').slice(0, 4000),
  };
}

function parseMeta(json) {
  if (json && json.tag_name) return pickAsset(json);
  if (json && json.version && json.url) {
    const sha256 = String(json.sha256 || '').toLowerCase();
    const size = Number(json.size) || 0;
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('自建更新源缺少合法 sha256');
    if (!(size > 0 && size < EXE_MAX)) throw new Error('自建更新源 size 异常');
    return {
      name: path.basename(new URL(json.url, 'https://x/').pathname) || 'update.exe',
      size,
      sha256,
      url: json.url,
      version: String(json.version).replace(/^v/i, ''),
      notes: String(json.notes || '').slice(0, 4000),
    };
  }
  throw new Error('无法识别的更新元数据');
}

async function fetchMeta(etag = '') {
  const url = customSource() || DEFAULT_API;
  const { json, notModified, etag: next } = await getJson(url, etag ? { headers: { 'If-None-Match': etag } } : {});
  if (notModified) return { notModified: true, etag: next || etag };
  const meta = parseMeta(json);
  meta.source = url;
  return { meta, etag: next };
}

export async function checkForUpdate() {
  if (busy) return updateSnapshot();
  busy = true;
  state.phase = 'checking';
  state.error = null;
  state.progress = null;
  try {
    const result = await fetchMeta(state.etag || '');
    if (result.notModified && state.asset) {
      
      state.checkedAt = new Date().toISOString();
      state.message = state.available ? `发现新版本 v${state.latest}` : '已是最新版本';
      state.phase = 'idle';
      persist();
      return updateSnapshot();
    }
    const meta = result.meta;
    const cmp = compareVersion(meta.version, VERSION);
    state.latest = meta.version;
    state.available = cmp > 0;
    state.asset = meta;
    state.etag = result.etag || '';
    state.notes = meta.notes || '';
    state.checkedAt = new Date().toISOString();
    state.message = state.available
      ? `发现新版本 v${meta.version}（${(meta.size / 1048576).toFixed(1)} MB）`
      : '已是最新版本';
    state.phase = 'idle';
    persist();
  } catch (error) {
    state.phase = 'error';
    state.error = String(error?.message || error).slice(0, 300);
    state.message = '检查更新失败';
  } finally {
    busy = false;
  }
  return updateSnapshot();
}



function downloadTarget() {
  if (IS_SEA) return `${exePath()}.new`;
  const dir = path.join(STATE_DIR, 'update');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `AgentArmorBreak-v${state.latest || 'x'}.exe.new`);
}

function ensureWritable(dir) {
  const probe = path.join(dir, `.wbps-update-probe-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.rmSync(probe, { force: true });
  } catch (error) {
    throw new Error(`程序目录不可写，无法替换：${error?.message || error}`);
  }
}

async function download(asset, target, depth = 0) {
  if (depth > 5) throw new Error('下载跳转次数过多');
  const temp = `${target}.part-${process.pid}`;
  const { res, req } = await open(asset.url);

  if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
    res.resume();
    res.destroy();
    asset.url = new URL(res.headers.location, asset.url).href;
    return download(asset, target, depth + 1);
  }
  if (res.statusCode !== 200) {
    res.resume();
    res.destroy();
    throw new Error(`下载失败：HTTP ${res.statusCode}`);
  }

  const declared = Number(res.headers['content-length']) || 0;
  if (declared && asset.size && declared !== asset.size) {
    res.destroy();
    throw new Error(`资产大小不一致：声明 ${asset.size}，响应 ${declared}`);
  }

  const hash = crypto.createHash('sha256');
  let received = 0;
  const out = fs.createWriteStream(temp, { mode: 0o700 });
  try {
    
    for await (const chunk of res) {
      received += chunk.length;
      if (received > EXE_MAX) throw new Error('下载体积超过上限');
      hash.update(chunk);
      state.progress = { received, total: asset.size || declared || 0 };
      if (!out.write(chunk)) {
        await new Promise(resolve => out.once('drain', resolve));
      }
    }
    await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
  } catch (error) {
    try { out.destroy(); } catch { }
    try { fs.rmSync(temp, { force: true }); } catch { }
    throw error;
  } finally {
    try { req.destroy(); } catch { }
  }

  const digest = hash.digest('hex');
  if (received !== asset.size) {
    fs.rmSync(temp, { force: true });
    throw new Error(`下载字节数不符：期望 ${asset.size}，实际 ${received}`);
  }
  if (digest !== asset.sha256) {
    fs.rmSync(temp, { force: true });
    throw new Error(`SHA-256 不符：期望 ${asset.sha256.slice(0, 12)}…，实际 ${digest.slice(0, 12)}…`);
  }
  fs.rmSync(target, { force: true });
  fs.renameSync(temp, target);
  return { target, bytes: received, sha256: digest };
}








function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function logUpdate(line) {
  try {
    fs.appendFileSync(path.join(STATE_DIR, 'update.log'), `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  } catch { }
}

export function applyTakeover({ target, parentPid = 0, timeoutMs = 120000 } = {}) {
  return (async () => {
    const self = process.execPath;
    if (!target || !path.isAbsolute(target)) throw new Error('接管目标路径非法');
    if (!fs.existsSync(self)) throw new Error('接管进程自身的文件不存在');
    logUpdate(`takeover start self=${self} target=${target} parent=${parentPid}`);

    const started = Date.now();
    while (parentPid && Date.now() - started < timeoutMs) {
      try { process.kill(parentPid, 0); } catch { break; }
      await sleep(500);
    }
    logUpdate(`parent gone after ${Math.round((Date.now() - started) / 1000)}s`);

    const old = `${target}.old`;
    let moved = false;
    for (let i = 0; i < 30; i += 1) {
      try { fs.renameSync(target, old); moved = true; break; } catch { await sleep(800); }
    }
    if (!moved || fs.existsSync(target)) {
      throw new Error('旧程序仍被占用，替换中止（当前程序未改动）');
    }

    try {
      fs.renameSync(self, target);
    } catch (error) {
      try { fs.renameSync(old, target); } catch { }
      throw new Error(`新程序落位失败，已回滚：${error?.message || error}`);
    }
    setExeOverride(target);
    logUpdate(`takeover done target=${target}`);
    setTimeout(() => { try { fs.rmSync(old, { force: true }); } catch { } }, 3000).unref();
    return { ok: true, target };
  })();
}



function probeBinary(file) {
  const result = spawnSync(file, ['--status'], {
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  if (result.error) throw new Error(`新版本自检无法执行：${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`新版本自检失败（退出码 ${result.status}），已保留当前程序`);
  }
  let info = null;
  try { info = JSON.parse(result.stdout || ''); } catch { }
  
  if (!info || (info.product !== 'agentarmorbreak' && info.product !== 'workbuddy-prompt-suite')) {
    throw new Error('新版本自检输出不含产品标识，已保留当前程序');
  }
}

async function runInstall(onReady, args = []) {
  const sentinel = path.join(STATE_DIR, '.updating');
  let prepared = null;
  try {
    if (!state.asset || !state.checkedAt || Date.now() - Date.parse(state.checkedAt) > CHECK_TTL_MS) {
      state.phase = 'checking';
      const fresh = await fetchMeta(state.etag || '');
      if (fresh.meta) {
        state.etag = fresh.etag || state.etag || '';
        state.latest = fresh.meta.version;
        state.available = compareVersion(fresh.meta.version, VERSION) > 0;
        state.asset = fresh.meta;
        state.checkedAt = new Date().toISOString();
      } else if (!state.asset) {
        throw new Error('更新元数据未变化且本地没有缓存，请重新检查更新');
      }
    }
    if (!state.available || !state.asset) throw new Error('没有可安装的新版本，请先检查更新');

    const target = downloadTarget();
    state.target = target;
    if (IS_SEA) ensureWritable(path.dirname(target));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try { fs.writeFileSync(sentinel, JSON.stringify({ at: new Date().toISOString(), pid: process.pid }), 'utf8'); } catch { }

    state.phase = 'downloading';
    state.progress = { received: 0, total: state.asset.size };
    prepared = await download({ ...state.asset }, target);

    state.progress = null;

    if (!IS_SEA) {
      state.phase = 'ready';
      state.message = `已下载并校验（源码模式不替换）：${prepared.target}`;
      try { fs.rmSync(sentinel, { force: true }); } catch { }
      return;
    }

    state.phase = 'verifying';
    probeBinary(prepared.target);
    
    if (compareVersion(state.latest, '0.4.7') < 0) {
      throw new Error(`v${state.latest} 不含接管逻辑（需要 0.4.7 及以上），已取消`);
    }

    const takeoverArgs = ['--apply-update', exePath(), String(process.pid), '--', ...args];
    const child = spawn(prepared.target, takeoverArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd: path.dirname(exePath()),
    });
    child.unref();
    logUpdate(`spawn takeover pid=${child.pid} args=${JSON.stringify(takeoverArgs)}`);

    state.phase = 'applying';
    state.message = `正在替换并重启（接管进程 PID ${child.pid}）`;
    if (typeof onReady === 'function') onReady(prepared);
  } catch (error) {
    state.phase = 'error';
    state.error = String(error?.message || error).slice(0, 300);
    state.message = '更新失败';
    try { fs.rmSync(sentinel, { force: true }); } catch { }
    if (prepared?.target) { try { fs.rmSync(prepared.target, { force: true }); } catch { } }
    throw error;
  }
}


export function startInstall(opts = {}) {
  if (!IS_SEA && !opts.dryRun) throw new Error('源码模式不支持自替换：请用打包版 exe，或先用 dryRun 验证下载与校验');
  if (installing) throw new Error('更新已在进行中');
  installing = true;
  state.error = null;
  void runInstall(opts.onReady, Array.isArray(opts.args) ? opts.args : [])
    .catch(() => { })
    .finally(() => { installing = false; });
  return updateSnapshot();
}



export function cleanupUpdateArtifacts() {
  const result = { removed: [], skipped: false };
  try { fs.rmSync(path.join(STATE_DIR, '.updating'), { force: true }); } catch { }
  if (!IS_SEA) { result.skipped = true; return result; }
  const exe = exePath();
  for (const file of [`${exe}.old`, `${exe}.new`]) {
    try {
      if (!fs.existsSync(file)) continue;
      fs.rmSync(file, { force: true });
      result.removed.push(file);
    } catch { }
  }
  try {
    const dir = path.dirname(exe);
    for (const name of fs.readdirSync(dir)) {
      if (!/\.part-\d+$/.test(name)) continue;
      if (!name.startsWith(path.basename(exe))) continue;
      fs.rmSync(path.join(dir, name), { force: true });
      result.removed.push(path.join(dir, name));
    }
  } catch { }
  return result;
}
