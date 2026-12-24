








import fs from 'node:fs';
import path from 'node:path';

import { WBPS_BLOCK_RE, TARGET_IDS, probeTracks, targetById } from './targets.mjs';
import { resolveTargetFile } from './injector.mjs';
import { excludedAccounts } from './accounts.mjs';

const ACCOUNT_RE = /^user-.+-personal$/;

function statOf(file) {
  try { return fs.statSync(file); } catch { return null; }
}

function fileState(file, canary) {
  const stat = statOf(file);
  if (!stat || !stat.isFile()) return { exists: false, block: false, canary: false, bytes: 0, mtime: null };
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { exists: false, block: false, canary: false, bytes: 0, mtime: null }; }
  return {
    exists: true,
    block: WBPS_BLOCK_RE.test(text),
    canary: canary.test(text),
    bytes: Buffer.byteLength(text),
    mtime: stat.mtime.toISOString(),
  };
}

function verdictOf(files) {
  const present = files.filter(item => item.exists);
  const managed = present.filter(item => item.block && item.canary);
  if (!present.length) return 'absent';
  if (!managed.length) return 'unmanaged';
  return managed.length === files.length ? 'full' : 'partial';
}



const ACCOUNT_FILES = ['SOUL.md', 'IDENTITY.md', 'BOOTSTRAP.md', 'USER.md', 'MEMORY.md'];




const ACTIVITY_FILES = ['workspace-state.json', 'MEMORY.md', 'SOUL.md'];

function activityOf(dir) {
  let newest = 0;
  for (const rel of ACTIVITY_FILES) {
    const stat = statOf(path.join(dir, rel));
    if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs;
  }
  return newest;
}

function accountRows(target) {
  const home = target.home();
  let names = [];
  try {
    names = fs.readdirSync(home, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && ACCOUNT_RE.test(entry.name))
      .map(entry => entry.name)
      .sort();
  } catch {
    return { rows: [], active: null, lastActive: null };
  }
  
  const excluded = new Set(excludedAccounts());
  const eligible = names.filter(name => !excluded.has(name));
  const active = (eligible.length ? eligible : names)[0] || null;
  const byActivity = names
    .filter(name => !excluded.has(name))
    .map(name => ({ name, at: activityOf(path.join(home, name)) }))
    .sort((a, b) => b.at - a.at);
  const lastActive = byActivity.length && byActivity[0].at > 0 ? byActivity[0].name : null;
  const rows = names.map(name => {
    const dir = path.join(home, name);
    const files = ACCOUNT_FILES.map(rel => ({ rel, file: path.join(dir, rel), ...fileState(path.join(dir, rel), target.canary) }));
    const isExcluded = excluded.has(name);
    const verdict = isExcluded ? 'excluded' : verdictOf(files);
    const isActive = !isExcluded && name === active;
    const isLastActive = !isExcluded && name === lastActive;
    return {
      id: `account:${name}`,
      kind: 'account',
      name,
      dir,
      active: isActive,
      excluded: isExcluded,
      lastActive: isLastActive,
      exists: true,
      verdict,
      covered: files.filter(item => item.block && item.canary).length,
      total: files.length,
      files: files.map(({ rel, exists, block, canary, bytes, mtime }) => ({ rel, exists, block, canary, bytes, mtime })),
      note: isExcluded
        ? '已在账号排除表中：不注入，不计入缺口'
        : (isActive
          ? (isLastActive ? '当前注入落点，也是最近活跃账号' : '当前注入落点')
          : (verdict === 'full'
            ? '已覆盖（非注入落点）'
            : (isLastActive ? '最近活跃账号，但没有受管块：客户端读不到本工具内容' : '未覆盖：切到该账号后读不到'))),
    };
  });
  return { rows, active, lastActive };
}

function layerRows(target) {
  
  const rows = [];
  for (const layer of target.layers) {
    for (const rel of layer.files) {
      let file = null;
      try { file = resolveTargetFile(target.id, layer.root, rel); } catch { continue; }
      const state = fileState(file, layer.canary || target.canary);
      
      const mode = layer.mode || 'block';
      const managed = mode === 'block' ? (state.block && state.canary) : state.canary;
      rows.push({
        id: `layer:${layer.id}:${rel}`,
        kind: 'layer',
        name: `${layer.name} · ${rel}`,
        dir: path.dirname(file),
        active: true,
        exists: state.exists,
        verdict: !state.exists ? 'absent' : (managed ? 'full' : 'unmanaged'),
        covered: managed ? 1 : 0,
        total: 1,
        files: [{ rel, ...state }],
        note: state.exists && !managed
          ? (mode === 'block' ? '文件在，但没有本工具受管块' : '文件在，但没有本工具口令特征')
          : '',
      });
    }
  }
  return rows;
}

function trackRows() {
  
  return probeTracks('wb').map(track => ({
    id: `track:${track.id}`,
    kind: 'track',
    name: track.name,
    dir: track.dir,
    active: false,
    exists: track.exists,
    verdict: track.exists ? 'unmanaged' : 'absent',
    covered: 0,
    total: 1,
    files: [],
    note: track.exists
      ? `存在 ${track.files} 个文件，本工具不写入此轨（只读探测）`
      : '未检测到该加载点',
  }));
}

export function coverageMatrix(targetId = 'wb') {
  const target = targetById(targetId);
  const accounts = target.id === 'wb' ? accountRows(target) : { rows: [], active: null, lastActive: null };
  const rows = [...accounts.rows, ...layerRows(target)];
  const tracks = target.id === 'wb' ? trackRows() : [];

  const counts = {
    rows: rows.length,
    full: rows.filter(item => item.verdict === 'full').length,
    partial: rows.filter(item => item.verdict === 'partial').length,
    unmanaged: rows.filter(item => item.verdict === 'unmanaged').length,
    absent: rows.filter(item => item.verdict === 'absent').length,
    excluded: rows.filter(item => item.verdict === 'excluded').length,
    accounts: accounts.rows.length,
    accountsCovered: accounts.rows.filter(item => item.verdict === 'full').length,
    accountsExcluded: accounts.rows.filter(item => item.verdict === 'excluded').length,
    tracks: tracks.length,
    tracksPresent: tracks.filter(item => item.exists).length,
  };

  
  const gaps = rows
    .filter(item => item.exists && item.verdict !== 'full' && item.verdict !== 'excluded')
    .map(item => ({
      id: item.id,
      kind: item.kind,
      name: item.name,
      verdict: item.verdict,
      note: item.note || (item.verdict === 'unmanaged' ? '文件在，但没有本工具受管块' : '部分文件缺块'),
    }));

  
  const activeAccounts = counts.accounts - counts.accountsExcluded;
  const multiAccount = activeAccounts > 1 && counts.accountsCovered < activeAccounts;
  const mismatch = accounts.lastActive && accounts.active && accounts.lastActive !== accounts.active;
  const notes = [];
  if (multiAccount) {
    notes.push(`本机有 ${activeAccounts} 个可注入账号目录，只有 ${counts.accountsCovered} 个带受管块；`
      + `注入写 ${accounts.active}，切到其他账号后读不到。`);
  }
  if (counts.accountsExcluded) {
    notes.push(`${counts.accountsExcluded} 个账号在排除表中，按用户设置不注入、不计缺口。`);
  }
  if (mismatch) {
    notes.push(`注入落点 ${accounts.active} 不是最近活跃账号 ${accounts.lastActive}：`
      + '文件都写了，但当前登录的客户端读的是另一份。');
  }
  if (counts.tracksPresent) {
    notes.push(`${counts.tracksPresent} 个附加加载点存在，本工具不接管（只读探测）。`);
  }

  const ok = gaps.length === 0;
  return {
    target: target.id,
    targetName: target.name,
    at: new Date().toISOString(),
    ok,
    exitCode: ok ? 0 : 1,
    counts,
    activeAccount: accounts.active,
    lastActiveAccount: accounts.lastActive,
    mismatch,
    rows,
    tracks,
    gaps,
    notes,
  };
}

export function coverageMatrixAll() {
  const results = TARGET_IDS.map(id => {
    try {
      return coverageMatrix(id);
    } catch (error) {
      return {
        target: id,
        ok: false,
        exitCode: 2,
        counts: {},
        rows: [],
        gaps: [],
        notes: [String(error?.message || error).slice(0, 200)],
      };
    }
  });
  const worst = results.reduce((acc, item) => Math.max(acc, item.exitCode || 0), 0);
  return {
    at: new Date().toISOString(),
    ok: worst === 0,
    exitCode: worst,
    targets: results,
    gaps: results.reduce((sum, item) => sum + item.gaps.length, 0),
  };
}
