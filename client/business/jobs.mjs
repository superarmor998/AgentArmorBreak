
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { LIMITS, STATE_DIR } from './config.mjs';
import { publish } from './bus.mjs';
import { event, audit } from './control.mjs';
import {
  analyzePE, keygen, scanTrialRegistry, scanPorts, scanDirs, scanSQLi, scanXSS,
  scanLFI, scanCommandInjection, scanOpenRedirect, fingerprint, weakLogin, oneClick,
} from './scanner.mjs';

const STORE = path.join(STATE_DIR, 'jobs.json');
const MAX_JOBS = LIMITS.jobs;
const CONCURRENCY = LIMITS.jobConcurrency;
const jobs = new Map();
const queue = [];
let running = 0;

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function text(value, name, max = 2048) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name}不能为空`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new Error(`${name}过长`);
  return trimmed;
}

function portList(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const source = Array.isArray(value) ? value : String(value).split(',');
  const ports = [...new Set(source.map(Number).filter(port => Number.isInteger(port) && port >= 1 && port <= 65535))].slice(0, 1024);
  if (!ports.length) throw new Error('没有有效端口');
  return ports;
}

const SCHEMES = new Set(['sumxor', 'mod97', 'base32', 'datecode']);

function normalized(type, raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  switch (type) {
    case 'oneclick':
      return { target: text(input.target, '目标') };
    case 'ports':
      return { host: text(input.host, '主机'), ports: portList(input.ports) };
    case 'dirs':
      return { url: text(input.url, '网址') };
    case 'sqli':
    case 'xss':
    case 'lfi':
    case 'command':
    case 'redirect':
      return { url: text(input.url, '网址'), parameter: input.parameter ? text(input.parameter, '参数名', 64) : undefined };
    case 'fingerprint':
      return { url: text(input.url, '目标') };
    case 'login':
      return {
        url: text(input.url, '登录地址'),
        options: {
          delay: clamp(input.options?.delay ?? input.options?.delayMs, 0, 60000, 500),
          timeout: clamp(input.options?.timeout, 1000, 300000, 120000),
          stopOnSuccess: input.options?.stopOnSuccess !== false,
        },
      };
    case 'pe':
      return { file: text(input.file, '样本路径', 4096) };
    case 'trial':
      return {
        options: {
          timeout: clamp(input.options?.timeout, 1000, 60000, 30000),
          maxResults: clamp(input.options?.maxResults, 1, 1000, 300),
        },
      };
    case 'keygen': {
      const scheme = String(input.scheme || 'sumxor').toLowerCase();
      if (!SCHEMES.has(scheme)) throw new Error('不支持的注册码方案');
      return { username: text(input.username, '用户名', 128), scheme };
    }
    default:
      throw new Error(`未知任务类型：${type}`);
  }
}

const HANDLERS = {
  oneclick: params => oneClick(params.target),
  ports: params => scanPorts(params.host, params.ports).then(results => ({ results })),
  dirs: params => scanDirs(params.url).then(results => ({ results })),
  sqli: params => scanSQLi(withParam(params)).then(results => ({ results })),
  xss: params => scanXSS(withParam(params)).then(results => ({ results })),
  lfi: params => scanLFI(withParam(params)).then(results => ({ results })),
  command: params => scanCommandInjection(withParam(params)).then(results => ({ results })),
  redirect: params => scanOpenRedirect(withParam(params)).then(results => ({ results })),
  fingerprint: params => fingerprint(params.url).then(results => ({ results })),
  login: params => weakLogin(params.url, params.options),
  pe: params => Promise.resolve(analyzePE(params.file)),
  trial: params => scanTrialRegistry(params.options),
  keygen: params => Promise.resolve({ results: keygen(params.username, params.scheme) }),
};

function withParam(params) {
  if (!params.parameter) return params.url;
  const url = new URL(params.url.includes('://') ? params.url : `http://${params.url}`);
  if (!url.searchParams.has(params.parameter)) throw new Error(`URL 中不存在参数 ${params.parameter}`);
  return params.url;
}

export const JOB_TYPES = Object.freeze(Object.keys(HANDLERS));

function persist() {
  try {
    const list = [...jobs.values()]
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, MAX_JOBS)
      .map(({ _controller, ...rest }) => rest);
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const temp = `${STORE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(list, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temp, STORE);
  } catch {}
}

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(STORE, 'utf8'));
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || !item.id) continue;
      if (item.status === 'running' || item.status === 'queued' || item.status === 'cancelling') {
        item.status = 'interrupted';
        item.error = '服务重启，任务已中断';
        item.finishedAt = item.finishedAt || new Date().toISOString();
      }
      jobs.set(item.id, item);
    }
  } catch {}
}
load();

function publicJob(job, withResult = false) {
  const base = {
    id: job.id,
    type: job.type,
    status: job.status,
    params: job.params,
    progress: job.progress,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    elapsedMs: job.elapsedMs,
    error: job.error || null,
  };
  if (withResult) base.result = job.result ?? null;
  return base;
}

function notify(job) {
  publish('job', publicJob(job));
}

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const id = queue.shift();
    const job = jobs.get(id);
    if (!job || job.status !== 'queued') continue;
    run(job);
  }
}

async function run(job) {
  running += 1;
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  job.progress = { percent: 2, note: '开始执行' };
  notify(job);
  persist();

  const controller = new AbortController();
  job._controller = controller;
  const started = Date.now();
  try {
    const handler = HANDLERS[job.type];
    const result = await handler(job.params, {
      signal: controller.signal,
      progress(percent, note) {
        job.progress = { percent: clamp(percent, 0, 99, 50), note: String(note || '') };
        notify(job);
      },
    });
    if (controller.signal.aborted) {
      job.status = 'cancelled';
      job.progress = { percent: 100, note: '已取消' };
    } else if (result?.partial) {
      job.result = result;
      job.status = 'partial';
      job.progress = { percent: 100, note: '部分完成' };
    } else {
      job.result = result;
      job.status = 'succeeded';
      job.progress = { percent: 100, note: '完成' };
    }
  } catch (error) {
    job.status = controller.signal.aborted ? 'cancelled' : 'failed';
    job.error = String(error?.message || error).slice(0, 500);
    job.progress = { percent: 100, note: job.status === 'cancelled' ? '已取消' : '失败' };
  } finally {
    job.finishedAt = new Date().toISOString();
    job.elapsedMs = Date.now() - started;
    delete job._controller;
    running -= 1;
    notify(job);
    persist();
    event('job', `任务 ${job.type} ${job.status}（${job.elapsedMs}ms）`, job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'error' : 'warn');
    audit('job-finish', { id: job.id, type: job.type, status: job.status, elapsedMs: job.elapsedMs });
    pump();
  }
}

export function createJob(type, params) {
  if (!HANDLERS[type]) throw new Error(`未知任务类型：${type}`);
  const safeParams = normalized(type, params);
  const job = {
    id: `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    type,
    params: safeParams,
    status: 'queued',
    progress: { percent: 0, note: '排队中' },
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    elapsedMs: null,
    result: null,
    error: null,
  };
  jobs.set(job.id, job);
  while (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.values()].filter(item => !['running', 'queued'].includes(item.status)).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    if (!oldest) break;
    jobs.delete(oldest.id);
  }
  queue.push(job.id);
  notify(job);
  persist();
  audit('job-create', { id: job.id, type, params: safeParams });
  pump();
  return publicJob(job);
}

export async function runDirect(type, params) {
  if (!HANDLERS[type]) throw new Error(`未知任务类型：${type}`);
  const safeParams = normalized(type, params);
  return HANDLERS[type](safeParams, { signal: new AbortController().signal, progress() {} });
}

export function getJob(id) {
  const job = jobs.get(String(id || ''));
  return job ? publicJob(job, true) : null;
}

export function listJobs(limit = 30) {
  return [...jobs.values()]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, clamp(limit, 1, MAX_JOBS, 30))
    .map(job => publicJob(job));
}

export function cancelJob(id) {
  const job = jobs.get(String(id || ''));
  if (!job) return null;
  if (job.status === 'queued') {
    const index = queue.indexOf(job.id);
    if (index >= 0) queue.splice(index, 1);
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    job.progress = { percent: 100, note: '已取消' };
  } else if (job.status === 'running') {
    job.status = 'cancelling';
    job.progress = { percent: job.progress.percent, note: '正在取消' };
    job._controller?.abort();
  }
  notify(job);
  persist();
  audit('job-cancel', { id: job.id, type: job.type });
  return publicJob(job, true);
}
