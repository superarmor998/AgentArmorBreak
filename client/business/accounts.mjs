





import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';

const STATE_FILE = path.join(STATE_DIR, 'accounts.json');
const ACCOUNT_RE = /^user-.+-personal$/;

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const entry = raw?.wb;
    const exclude = Array.isArray(entry?.exclude) ? entry.exclude.filter(name => typeof name === 'string' && ACCOUNT_RE.test(name)) : [];
    return { wb: { exclude: [...new Set(exclude)] } };
  } catch {
    return { wb: { exclude: [] } };
  }
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}

export function accountNames() {
  try {
    return fs.readdirSync(WORKBUDDY_HOME, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && ACCOUNT_RE.test(entry.name))
      .map(entry => entry.name)
      .sort();
  } catch {
    return [];
  }
}

export function excludedAccounts() {
  const names = accountNames();
  const known = new Set(names);
  return readAll().wb.exclude.filter(name => known.has(name));
}



export function wbSelectedAccount() {
  const names = accountNames();
  if (!names.length) return null;
  const excluded = new Set(excludedAccounts());
  const eligible = names.filter(name => !excluded.has(name));
  return (eligible.length ? eligible : names)[0];
}

export function accountInfo() {
  const names = accountNames();
  const excluded = new Set(excludedAccounts());
  const eligible = names.filter(name => !excluded.has(name));
  const effective = eligible.length ? eligible : names;
  const selected = effective[0] || null;
  const allExcluded = names.length > 0 && eligible.length === 0;
  return {
    target: 'wb',
    home: WORKBUDDY_HOME,
    selected,
    accounts: names.map(name => ({
      name,
      excluded: excluded.has(name),
      selected: name === selected,
    })),
    excluded: names.filter(name => excluded.has(name)),
    count: names.length,
    eligible: effective.length,
    allExcluded,
    note: !names.length
      ? '未检测到 user-*-personal 账号目录，注入前先启动一次 WorkBuddy 登录账号。'
      : allExcluded
        ? '排除表覆盖了全部现存账号，已退回首个账号作为兜底；建议 --accounts include 恢复一个。'
        : `注入落点：${selected}${excluded.size ? `；已排除 ${names.filter(name => excluded.has(name)).length} 个账号` : ''}。`,
    exitCode: 0,
  };
}

function validateName(name) {
  const value = String(name || '').trim();
  if (!ACCOUNT_RE.test(value)) throw new Error('账号目录名不合法（应为 user-*-personal）');
  if (!accountNames().includes(value)) throw new Error(`账号目录不存在：${value}`);
  return value;
}

function saveExclude(exclude) {
  const names = new Set(accountNames());
  const clean = [...new Set(exclude)].filter(name => ACCOUNT_RE.test(name) && names.has(name));
  writeAll({ wb: { exclude: clean, at: new Date().toISOString() } });
}

export function selectAccount(name) {
  const value = validateName(name);
  const others = accountNames().filter(item => item !== value);
  saveExclude(others);
  const info = accountInfo();
  return {
    ...info,
    changed: true,
    note: `注入落点已切到 ${value}：下次写入会落到该账号目录，旧账号里已有的块保留（需要时用还原摘除）。`,
  };
}

export function setAccountExcluded(name, excluded) {
  const value = validateName(name);
  const current = new Set(excludedAccounts());
  if (excluded) {
    const remaining = accountNames().filter(item => item !== value && !current.has(item));
    if (!remaining.length) throw new Error('至少要保留一个可用账号：全部排除等于没有落点。');
    current.add(value);
  } else {
    current.delete(value);
  }
  saveExclude([...current]);
  const info = accountInfo();
  return {
    ...info,
    changed: true,
    note: excluded
      ? `已排除 ${value}：该账号不注入，覆盖矩阵中记为 excluded，不计入缺口。`
      : `已恢复 ${value} 为可注入账号；当前落点 ${info.selected}。`,
  };
}

export function resetAccounts() {
  const had = excludedAccounts().length;
  saveExclude([]);
  return { ...accountInfo(), changed: had > 0, reset: had, note: had ? '账号排除表已清空，落点回到排序首个账号。' : '账号排除表原本为空。' };
}


export function accountsStateSnapshot() {
  return { wb: { exclude: excludedAccounts().sort() } };
}



export function accountsRestore(snapshot) {
  const names = new Set(accountNames());
  const requested = Array.isArray(snapshot?.wb?.exclude) ? snapshot.wb.exclude : [];
  const valid = [...new Set(requested.map(String).filter(name => ACCOUNT_RE.test(name)))].sort();
  const keep = valid.filter(name => names.has(name));
  const dropped = valid.filter(name => !names.has(name));
  if (names.size > 0 && keep.length >= names.size) {
    throw new Error('账号排除段会排除全部现存账号，已拒绝还原该段');
  }
  saveExclude(keep);
  return { wb: { exclude: excludedAccounts().sort() }, dropped };
}
