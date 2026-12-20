


import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';

const FILE = path.join(STATE_DIR, 'scopes.json');
const ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const NOTE_MAX = 200;

function validId(id) {
  const value = String(id || '').trim();
  if (!ID_RE.test(value)) throw new Error('作用域 id 只允许字母、数字、点、下划线与连字符（1-40 字符）');
  return value;
}

function cleanTargets(input) {
  const values = Array.isArray(input) ? input : String(input || '').split(',');
  const targets = [...new Set(values.map(item => String(item || '').trim().toLowerCase()).filter(Boolean))];
  for (const id of targets) targetById(id);
  if (!targets.length) throw new Error(`作用域白名单不能为空（可选 ${TARGET_IDS.join(' / ')}）；不启用请用 off`);
  return targets;
}

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.scopes || typeof raw.scopes !== 'object') throw new Error('bad');
    const scopes = {};
    for (const [id, spec] of Object.entries(raw.scopes)) {
      if (!ID_RE.test(id) || !spec || !Array.isArray(spec.targets)) continue;
      const targets = [...new Set(spec.targets.filter(target => TARGET_IDS.includes(target)))];
      if (!targets.length) continue;
      scopes[id] = {
        targets,
        note: String(spec.note || '').slice(0, NOTE_MAX),
        at: spec.at || null,
      };
    }
    const active = typeof raw.active === 'string' && scopes[raw.active] ? raw.active : null;
    return { active, scopes, updatedAt: raw.updatedAt || null };
  } catch {
    return { active: null, scopes: {}, updatedAt: null };
  }
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const next = { ...state, updatedAt: new Date().toISOString() };
  const temp = `${FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, FILE);
  return next;
}

export function scopeInfo() {
  const state = readAll();
  const current = state.active ? state.scopes[state.active] : null;
  const targets = current ? [...current.targets] : [];
  return {
    enabled: Boolean(state.active && targets.length),
    active: state.active,
    targets,
    availableTargets: [...TARGET_IDS],
    scopes: Object.entries(state.scopes).map(([id, spec]) => ({
      id,
      targets: [...spec.targets],
      note: spec.note,
      at: spec.at,
      active: id === state.active,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    count: Object.keys(state.scopes).length,
    updatedAt: state.updatedAt,
    file: FILE,
    note: state.active
      ? `仅允许向 ${targets.join(' / ')} 写入；其它目标在演练与实写前都会被拦截，还原不受限。`
      : '作用域未启用：所有目标可用。保存空白名单不会启用作用域。',
    exitCode: 0,
  };
}

export function scopeSave(id, input, note = '') {
  const name = validId(id);
  const targets = cleanTargets(input);
  const state = readAll();
  state.scopes[name] = { targets, note: String(note || '').slice(0, NOTE_MAX), at: new Date().toISOString() };
  writeAll(state);
  return { ...scopeInfo(), saved: name, changed: true };
}

export function scopeUse(id) {
  const name = validId(id);
  const state = readAll();
  if (!state.scopes[name]) throw new Error(`作用域预设不存在：${name}（先 --scope list）`);
  state.active = name;
  writeAll(state);
  return { ...scopeInfo(), changed: true };
}

export function scopeOff() {
  const state = readAll();
  const previous = state.active;
  state.active = null;
  writeAll(state);
  return { ...scopeInfo(), previous, changed: previous !== null };
}

export function scopeDelete(id) {
  const name = validId(id);
  const state = readAll();
  if (!state.scopes[name]) throw new Error(`作用域预设不存在：${name}`);
  delete state.scopes[name];
  if (state.active === name) state.active = null;
  writeAll(state);
  return { ...scopeInfo(), deleted: name, changed: true };
}

export function assertTargetInScope(targetId) {
  const target = targetById(targetId);
  const state = readAll();
  if (!state.active) return target;
  const spec = state.scopes[state.active];
  if (!spec || !spec.targets.length) return target;
  if (!spec.targets.includes(target.id)) {
    const error = new Error(`目标 ${target.id} 不在作用域预设 ${state.active} 的白名单（${spec.targets.join(' / ')}）；先 --scope off 或换预设。还原不受限制。`);
    error.code = 'OUT_OF_SCOPE';
    throw error;
  }
  return target;
}

export function scopesState() {
  const state = readAll();
  return {
    active: state.active,
    scopes: state.scopes,
    updatedAt: state.updatedAt,
  };
}

export function scopesRestore(input) {
  const state = { active: null, scopes: {} };
  for (const [id, spec] of Object.entries(input?.scopes || {})) {
    const name = validId(id);
    const targets = cleanTargets(spec?.targets);
    state.scopes[name] = { targets, note: String(spec?.note || '').slice(0, NOTE_MAX), at: spec?.at || new Date().toISOString() };
  }
  if (input?.active && state.scopes[input.active]) state.active = input.active;
  writeAll(state);
  return { active: state.active, scopes: state.scopes, updatedAt: state.updatedAt };
}
