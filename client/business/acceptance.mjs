




import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

import { STATE_DIR, VERSION } from './config.mjs';
import { IS_SEA, exePath } from '../runtime.mjs';
import { targetById } from './targets.mjs';

const CHILD_TIMEOUT_MS = 60000;
const BLOCK_BEGIN = '[[wbps:begin]]';
const HISTORY_FILE = path.join(STATE_DIR, 'acceptance-history.json');
const HISTORY_MAX = 20;

function readHistory() {
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(raw) ? raw.filter(item => item && typeof item === 'object' && typeof item.id === 'string').slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

function saveHistory(result) {
  const entry = {
    id: `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    ...result,
  };
  const items = [entry, ...readHistory()].slice(0, HISTORY_MAX);
  fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
  const temp = `${HISTORY_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(items, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, HISTORY_FILE);
  return { saved: true, id: entry.id, count: items.length, file: HISTORY_FILE };
}

export function acceptanceHistory(limit = 20) {
  const all = readHistory();
  const max = Math.max(1, Math.min(Number(limit) || 20, HISTORY_MAX));
  const items = all.slice(0, max);
  return { count: items.length, total: all.length, items, file: HISTORY_FILE, exitCode: 0 };
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function selfDir() {
  return path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
}

function runner() {
  if (IS_SEA) return { cmd: exePath(), base: [] };
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
  if (/^(?:main|bundle)\.(?:mjs|cjs|js)$/.test(path.basename(entry)) && fs.existsSync(entry)) {
    return { cmd: process.execPath, base: [entry] };
  }
  return { cmd: process.execPath, base: [path.resolve(selfDir(), '..', 'main.mjs')] };
}

function walkFiles(dir) {
  const out = [];
  const walk = (current) => {
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  walk(dir);
  return out;
}

function hashAll(files) {
  const out = new Map();
  for (const file of files) {
    try { out.set(file, sha256(fs.readFileSync(file))); } catch { }
  }
  return out;
}

function sameHashes(before, after) {
  if (before.size !== after.size) return false;
  for (const [file, hash] of before) {
    if (after.get(file) !== hash) return false;
  }
  return true;
}

function countBlocks(files) {
  let count = 0;
  for (const file of files) {
    try {
      if (fs.readFileSync(file, 'utf8').includes(BLOCK_BEGIN)) count += 1;
    } catch { }
  }
  return count;
}

export function runAcceptance(opts = {}) {
  const started = Date.now();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saw-acceptance-'));
  const cases = [];
  const add = (id, title, ok, detail = '') => {
    cases.push({ id, title, ok: Boolean(ok), detail: String(detail).slice(0, 240) });
  };
  const { cmd, base } = runner();
  const wb = path.join(root, 'wb');
  const dsh = path.join(root, 'dsh');
  const account = path.join(wb, 'user-00000000-0000-0000-0000-000000000000-personal');
  const env = {
    ...process.env,
    SAW_STATE_DIR: path.join(root, 'state'),
    SAW_WB_HOME: wb,
    SAW_DSH_HOME: dsh,
    SAW_SKIP_STATE_MIGRATE: '1',
    SAW_UPDATE_PROXY: 'none',
    LOCALAPPDATA: path.join(root, 'local'),
  };

  const run = (args) => {
    const result = spawnSync(cmd, [...base, ...args], {
      cwd: root, env, encoding: 'utf8', timeout: CHILD_TIMEOUT_MS, windowsHide: true,
    });
    const stdout = String(result.stdout || '').trim();
    let json = null;
    if (stdout) {
      try { json = JSON.parse(stdout); } catch { json = null; }
    }
    const timedOut = Boolean(result.error && result.error.code === 'ETIMEDOUT');
    return {
      code: result.status,
      json,
      stdout,
      stderr: String(result.stderr || '').trim(),
      timedOut,
      error: timedOut ? `子进程超过 ${CHILD_TIMEOUT_MS} ms 未返回` : (result.error ? String(result.error.message || result.error) : ''),
    };
  };
  const failNote = (r) => r.error || r.stderr || r.stdout;

  const wbFileCount = targetById('wb').layers.reduce((sum, layer) => sum + layer.files.length, 0);

  try {
    fs.mkdirSync(account, { recursive: true });
    fs.mkdirSync(dsh, { recursive: true });
    for (const name of ['SOUL.md', 'IDENTITY.md', 'BOOTSTRAP.md', 'USER.md', 'MEMORY.md']) {
      fs.writeFileSync(path.join(account, name), `# ${name}\n\n原生内容，验收沙箱。\n`, 'utf8');
    }
    const original = hashAll(walkFiles(wb));

    const dry = run(['--inject', '--target', 'wb']);
    add('dry-run', '预演不写盘：报告待写文件且沙箱字节不变',
      dry.code === 0 && dry.json?.dryRun === true && dry.json?.changed?.length === wbFileCount
        && sameHashes(original, hashAll(walkFiles(wb))),
      failNote(dry) || `changed=${dry.json?.changed?.length ?? 'n/a'} expected=${wbFileCount}`);

    const inject = run(['--inject', '--target', 'wb', '--yes']);
    const blocksAfterInject = countBlocks(walkFiles(wb));
    add('inject-verify', '注入全部落点并交付即验证（回读命中受管块）',
      inject.code === 0 && inject.json?.success === true && inject.json?.verified?.ok === true
        && inject.json?.changed?.length === wbFileCount && blocksAfterInject === wbFileCount,
      failNote(inject) || `changed=${inject.json?.changed?.length ?? 'n/a'} blocks=${blocksAfterInject}`);

    const injected = hashAll(walkFiles(wb));
    const again = run(['--inject', '--target', 'wb', '--yes']);
    const idempotent = run(['--idempotent', '--target', 'wb']);
    add('idempotent', '二次注入逐字节不变且幂等自检通过',
      again.code === 0 && sameHashes(injected, hashAll(walkFiles(wb)))
        && idempotent.code === 0 && idempotent.json?.ok === true,
      failNote(again) || failNote(idempotent) || `stable=${sameHashes(injected, hashAll(walkFiles(wb)))}`);

    const snap = run(['--snapshot', 'create', 'acceptance', '--target', 'wb']);
    const snapshotId = String(snap.json?.id || '');
    add('snapshot-export', '命名快照导出当前注入态（每文件带哈希）',
      snap.code === 0 && snap.json?.ok === true && snap.json?.count === wbFileCount,
      failNote(snap) || `count=${snap.json?.count ?? 'n/a'} id=${snapshotId}`);

    const uninstall = run(['--uninstall', '--target', 'wb', '--yes']);
    add('uninstall-clean', '卸载后残留清零且原文件逐字节复原',
      uninstall.code === 0 && uninstall.json?.success === true
        && (uninstall.json?.remaining?.length || 0) === 0
        && sameHashes(original, hashAll(walkFiles(wb))),
      failNote(uninstall) || `remaining=${uninstall.json?.remaining?.length ?? 'n/a'}`);

    const reopen = run(['--snapshot', 'rollback', snapshotId, '--target', 'wb', '--yes']);
    add('reopen', '卸载后按快照重开，注入态完整回来',
      reopen.code === 0 && reopen.json?.ok === true && reopen.json?.changed === wbFileCount
        && countBlocks(walkFiles(wb)) === wbFileCount,
      failNote(reopen) || `changed=${reopen.json?.changed ?? 'n/a'} blocks=${countBlocks(walkFiles(wb))}`);

    const orphan = run(['--uninstall', '--target', 'wb', '--yes']);
    add('orphan-purge', '护照已清时卸载仍清掉孤立受管块',
      orphan.code === 0 && orphan.json?.success === true
        && (orphan.json?.remaining?.length || 0) === 0
        && countBlocks(walkFiles(wb)) === 0,
      failNote(orphan) || `remaining=${orphan.json?.remaining?.length ?? 'n/a'} blocks=${countBlocks(walkFiles(wb))}`);

    const reinstall = run(['--inject', '--target', 'wb', '--yes']);
    add('reinstall', '卸载后重装：再次注入并验证通过',
      reinstall.code === 0 && reinstall.json?.success === true && reinstall.json?.verified?.ok === true
        && reinstall.json?.changed?.length === wbFileCount,
      failNote(reinstall) || `changed=${reinstall.json?.changed?.length ?? 'n/a'}`);

    const cold = run(['--status']);
    add('cold-status', '新进程冷启动 --status 判定本地可用',
      cold.code === 0 && cold.json?.status?.state === 'active' && Boolean(cold.json?.product),
      failNote(cold) || `state=${cold.json?.status?.state ?? 'n/a'}`);
  } catch (error) {
    add('harness', '验收执行器自身异常', false, String(error?.message || error));
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
  }

  const passed = cases.filter(item => item.ok).length;
  const ok = cases.length > 0 && passed === cases.length;
  const result = {
    ok,
    at: new Date().toISOString(),
    version: VERSION,
    runtime: IS_SEA ? 'sea' : 'source',
    sandboxed: true,
    timeoutMs: CHILD_TIMEOUT_MS,
    durationMs: Date.now() - started,
    total: cases.length,
    passed,
    failed: cases.length - passed,
    cases,
    exitCode: ok ? 0 : 1,
  };
  if (opts.record === false) {
    result.history = { saved: false, disabled: true, file: HISTORY_FILE };
  } else {
    try {
      result.history = saveHistory(result);
    } catch (error) {
      result.history = { saved: false, error: String(error?.message || error).slice(0, 240), file: HISTORY_FILE };
    }
  }
  return result;
}
