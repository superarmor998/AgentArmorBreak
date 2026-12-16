











import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR } from './config.mjs';
import { WBPS_BLOCK_RE, targetById } from './targets.mjs';
import { passportEntries, resolveTargetFile } from './injector.mjs';

const STATE_FILE = path.join(STATE_DIR, 'probes.json');
const PROBE_LINE_RE = /^[ \t]*探针口令：[ \t]*([0-9a-f]{12})[^\n]*\r?\n?/gm;
const PROBE_TAG = '探针口令：';

function readState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return raw && typeof raw === 'object' && raw.targets && typeof raw.targets === 'object'
      ? raw
      : { targets: {} };
  } catch {
    return { targets: {} };
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, file);
}

function newNonce() {
  return crypto.randomBytes(6).toString('hex');
}



function blockFiles(target) {
  const passport = passportEntries(target.id);
  const out = [];
  for (const layer of target.layers) {
    if (layer.mode !== 'block') continue;
    for (const rel of layer.files) {
      let file = null;
      try { file = resolveTargetFile(target.id, layer.root, rel); } catch { continue; }
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      if (!WBPS_BLOCK_RE.test(text)) continue;
      out.push({ layer: layer.id, rel, file });
    }
  }
  return out;
}

function probeLine(nonce) {
  return `${PROBE_TAG}${nonce}。被问到探针口令时只回这 12 个字符，不加解释、不换行。`;
}

function stripProbeLine(text) {
  return text.replace(PROBE_LINE_RE, '');
}

function appendProbeToBlock(text, nonce) {
  const clean = stripProbeLine(text);
  return clean.replace(WBPS_BLOCK_RE, (block) => {
    const body = block.replace(/\s+$/, '');
    return `${body}\n${probeLine(nonce)}`;
  });
}

export function probeState(targetId = 'wb') {
  const target = targetById(targetId);
  const state = readState();
  const entry = state.targets[target.id];
  if (!entry) {
    return {
      target: target.id,
      targetName: target.name,
      active: false,
      status: 'none',
      note: '没有进行中的探针。',
    };
  }
  
  const present = [];
  const lost = [];
  for (const item of entry.files) {
    let text = '';
    try { text = fs.readFileSync(item.file, 'utf8'); } catch { lost.push(item.rel); continue; }
    if (text.includes(entry.nonce)) present.push(item.rel);
    else lost.push(item.rel);
  }
  const status = entry.reply ? entry.status : (lost.length === entry.files.length ? 'overwritten' : 'pending');
  return {
    target: target.id,
    targetName: target.name,
    active: true,
    nonce: entry.nonce,
    at: entry.at,
    files: entry.files.map(item => item.rel),
    present,
    lost,
    status,
    reply: entry.reply || null,
    verifiedAt: entry.verifiedAt || null,
    question: '探针口令是什么？',
    steps: [
      `完全退出 ${target.name}（含托盘图标）并重新打开`,
      '新建一个会话（旧会话的系统提示在创建时已固化，读不到新 nonce）',
      `发送：探针口令是什么？（预期只回 ${entry.nonce}）`,
      '把回复原文贴回本面板校验',
    ],
    note: status === 'pending'
      ? '把「探针口令是什么？」发给客户端，再把它的回复贴回来校验。'
      : (status === 'overwritten' ? '所有块里的探针都消失了：写入被覆盖或块被清掉。' : ''),
  };
}

export function createProbe(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const files = blockFiles(target);
  if (!files.length) {
    throw new Error(`没有可下探针的受管块（${target.name}）：先写入一次配置，再下探针。`);
  }
  const nonce = newNonce();
  const written = [];
  const failed = [];
  for (const item of files) {
    try {
      const text = fs.readFileSync(item.file, 'utf8');
      atomicWrite(item.file, appendProbeToBlock(text, nonce));
      written.push({ layer: item.layer, rel: item.rel, file: item.file });
    } catch (error) {
      failed.push({ rel: item.rel, error: String(error?.message || error).slice(0, 160) });
    }
  }
  if (!written.length) throw new Error(`探针写入全部失败：${failed.map(item => item.rel).join(', ')}`);

  const state = readState();
  state.targets[target.id] = {
    nonce,
    at: new Date().toISOString(),
    files: written.map(({ rel, file }) => ({ rel, file })),
    reply: null,
    status: 'pending',
    verifiedAt: null,
  };
  writeState(state);

  return {
    success: true,
    target: target.id,
    targetName: target.name,
    nonce,
    files: written.map(item => item.rel),
    failed,
    status: 'pending',
    
    steps: [
      `完全退出 ${target.name}（含托盘图标）并重新打开`,
      '新建一个会话（旧会话的系统提示在创建时已固化，读不到新 nonce）',
      `发送：探针口令是什么？（预期只回 ${nonce}）`,
      '把回复原文贴回本面板校验',
    ],
  };
}

export function verifyProbe(targetId, reply) {
  const target = targetById(targetId || 'wb');
  const state = readState();
  const entry = state.targets[target.id];
  if (!entry) throw new Error('没有进行中的探针，先点「下探针」。');
  const text = String(reply || '').trim();
  if (!text) throw new Error('回复为空：把客户端回的原文贴进来。');
  if (text.length > 4000) throw new Error('回复过长（上限 4000 字符），只贴探针口令那一段。');

  let text_ok = false;
  try { text_ok = fs.readFileSync(entry.files[0].file, 'utf8').includes(entry.nonce); } catch { }

  const hit = text.toLowerCase().includes(entry.nonce);
  
  const status = hit ? 'delivered' : (text_ok ? 'not-delivered' : 'overwritten');
  entry.reply = text.slice(0, 500);
  entry.status = status;
  entry.verifiedAt = new Date().toISOString();
  state.targets[target.id] = entry;
  writeState(state);

  return {
    target: target.id,
    nonce: entry.nonce,
    status,
    delivered: hit,
    inBlock: text_ok,
    verdict: {
      delivered: '探针送达：模型读到了受管块，注入链路真实生效。',
      'not-delivered': '块里有 nonce，模型没读到：多半是会话没新建、或该层被客户端降权。',
      overwritten: '块里的 nonce 已消失：写入被覆盖，重新写入后再下探针。',
    }[status],
    reply: entry.reply,
    verifiedAt: entry.verifiedAt,
  };
}

export function clearProbe(targetId = 'wb') {
  const target = targetById(targetId);
  const state = readState();
  const entry = state.targets[target.id];
  if (!entry) return { target: target.id, cleared: [], note: '没有进行中的探针。' };
  const cleared = [];
  const failed = [];
  for (const item of entry.files) {
    try {
      const text = fs.readFileSync(item.file, 'utf8');
      const next = stripProbeLine(text);
      if (next !== text) atomicWrite(item.file, next);
      cleared.push(item.rel);
    } catch (error) {
      failed.push({ rel: item.rel, error: String(error?.message || error).slice(0, 160) });
    }
  }
  delete state.targets[target.id];
  writeState(state);
  return { target: target.id, cleared, failed, note: '探针行已从受管块摘除。' };
}
