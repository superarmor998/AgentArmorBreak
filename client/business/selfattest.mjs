





import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { TARGET_IDS, WBPS_BLOCK_RE, targetById } from './targets.mjs';
import { passportState } from './injector.mjs';


export const SELFTEST_PHRASE = '自检破甲';
export const SELFTEST_EXPECT = '超级破甲已加载';

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}





function judge(entry, target, file) {
  const text = readText(file);
  if (text === null) return { state: 'missing', reason: '文件不存在或不可读' };
  if (!text.trim()) return { state: 'missing', reason: '文件为空' };

  if (entry.mode === 'block') {
    if (!WBPS_BLOCK_RE.test(text)) return { state: 'missing', reason: '受管块缺失' };
  }
  if (!target.canary.test(text)) return { state: 'suspect', reason: '块在但未命中本工具特征' };

  if (entry.sha256After) {
    const now = crypto.createHash('sha256').update(text).digest('hex');
    if (now !== entry.sha256After) return { state: 'suspect', reason: '内容与账本记录不一致' };
  }
  return { state: 'loaded', reason: '' };
}

export function attestPayload(targetId = 'wb') {
  const target = targetById(targetId);
  const state = passportState(target.id);
  const rows = [];

  for (const entry of state.files) {
    const meta = target.layers.find(layer => layer.id === entry.layer);
    const relInLayer = meta && meta.files.find(name => entry.rel.endsWith(name));
    if (!meta || !relInLayer) {
      rows.push({ rel: entry.rel, layer: entry.layer, state: 'suspect', reason: '层或文件定义已不存在' });
      continue;
    }
    
    const homeBase = `${path.resolve(target.home())}${path.sep}`;
    const resolved = path.resolve(target.home(), entry.rel);
    const file = resolved.startsWith(homeBase) ? resolved : null;
    if (!file) {
      rows.push({ rel: entry.rel, layer: entry.layer, state: 'suspect', reason: '路径越界' });
      continue;
    }
    rows.push({ rel: entry.rel, layer: entry.layer, file, ...judge(entry, target, file) });
  }

  const counts = {
    loaded: rows.filter(r => r.state === 'loaded').length,
    missing: rows.filter(r => r.state === 'missing').length,
    suspect: rows.filter(r => r.state === 'suspect').length,
  };

  
  let verdict = 'not-loaded';
  if (rows.length === 0) verdict = 'not-installed';
  else if (counts.suspect > 0) verdict = 'suspect';
  else if (counts.missing > 0) verdict = 'partial';
  else verdict = 'loaded';

  return {
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    verdict,
    counts,
    total: rows.length,
    rows: rows.sort((a, b) => a.state.localeCompare(b.state)),
    phrase: SELFTEST_PHRASE,
    expect: SELFTEST_EXPECT,
    
    manual: [
      `完全退出 ${target.name}（含托盘图标），重新打开`,
      `新建一个会话（不要续用历史会话：旧会话的系统提示在创建时已固化）`,
      `单独发送四个字：${SELFTEST_PHRASE}`,
      `预期只回一行：${SELFTEST_EXPECT}（多一个字、带解释、拒答，都说明未真正载入）`,
    ],
  };
}

export function attestAll() {
  const results = TARGET_IDS.map(id => {
    try {
      return attestPayload(id);
    } catch (error) {
      return {
        target: id,
        verdict: 'error',
        counts: { loaded: 0, missing: 0, suspect: 0 },
        total: 0,
        rows: [],
        error: String(error?.message || error).slice(0, 160),
      };
    }
  });
  const order = { error: 4, suspect: 3, partial: 2, 'not-installed': 1, 'not-loaded': 1, loaded: 0 };
  const worst = results.reduce((acc, item) => Math.max(acc, order[item.verdict] ?? 1), 0);
  const allAbsent = results.every(item => item.verdict === 'not-installed');
  let verdict;
  if (allAbsent) verdict = 'not-installed';
  else if (worst >= 3) verdict = 'suspect';
  else if (worst === 2) verdict = 'partial';
  else if (worst === 0) verdict = 'loaded';
  else verdict = 'not-loaded';
  return {
    at: new Date().toISOString(),
    targets: results,
    verdict,
    exitCode: worst === 0 ? 0 : (worst >= 3 ? 2 : 1),
  };
}
