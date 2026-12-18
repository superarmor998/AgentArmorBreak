


import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { targetById } from './targets.mjs';
import { personaApply, personaRead } from './personas.mjs';
import { setBoost } from './boost.mjs';

const FILE = path.join(STATE_DIR, 'packs.json');
const ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const NOTE_MAX = 200;

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (raw && typeof raw === 'object' && raw.packs && typeof raw.packs === 'object') {
      return {
        packs: raw.packs,
        active: typeof raw.active === 'string' ? raw.active : null,
        appliedAt: raw.appliedAt || null,
        updatedAt: raw.updatedAt || null,
      };
    }
  } catch { }
  return { packs: {}, active: null, appliedAt: null, updatedAt: null };
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const next = { ...state, updatedAt: new Date().toISOString() };
  const temp = `${FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, FILE);
  return next;
}

function validId(id) {
  if (!ID_RE.test(String(id || ''))) throw new Error('提示词包 id 只允许字母、数字、点、下划线与连字符');
  return String(id);
}

function normalizeSpec(spec = {}) {
  const target = spec.target ? targetById(spec.target).id : 'wb';
  let persona = null;
  if (spec.persona) {
    persona = validId(spec.persona);
    personaRead(persona);
  }
  let boost = null;
  if (spec.boost === true || spec.boost === 'on') boost = true;
  else if (spec.boost === false || spec.boost === 'off') boost = false;
  else if (spec.boost !== null && spec.boost !== undefined && spec.boost !== '') {
    throw new Error('boost 只接受 on / off（或留空表示不改强化段）');
  }
  if (!persona && boost === null) throw new Error('提示词包至少要指定 --persona 或 --boost 之一');
  return {
    persona,
    boost,
    target,
    note: String(spec.note || '').slice(0, NOTE_MAX),
  };
}

export function packList() {
  const state = readAll();
  const packs = Object.entries(state.packs)
    .map(([id, spec]) => ({
      id,
      persona: spec.persona || null,
      boost: spec.boost === null || spec.boost === undefined ? null : Boolean(spec.boost),
      target: spec.target || 'wb',
      note: spec.note || '',
      at: spec.at || null,
      active: state.active === id,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    active: state.active,
    appliedAt: state.appliedAt || null,
    count: packs.length,
    packs,
    file: FILE,
  };
}

export function packSave(id, spec = {}) {
  validId(id);
  const normalized = normalizeSpec(spec);
  const state = readAll();
  state.packs[id] = { ...normalized, at: new Date().toISOString() };
  writeAll(state);
  return { ...packList(), saved: id };
}

export function packDelete(id) {
  validId(id);
  const state = readAll();
  if (!state.packs[id]) throw new Error(`提示词包不存在：${id}`);
  delete state.packs[id];
  if (state.active === id) {
    state.active = null;
    state.appliedAt = null;
  }
  writeAll(state);
  return { ...packList(), deleted: id };
}


export function packApply(id, opts = {}) {
  validId(id);
  const state = readAll();
  const spec = state.packs[id];
  if (!spec) throw new Error(`提示词包不存在：${id}（先 --pack list）`);
  const dryRun = Boolean(opts.dryRun);
  const target = spec.target || 'wb';

  let personaResult = null;
  let boostResult = null;

  if (spec.persona) {
    personaResult = personaApply(spec.persona, { dryRun, targets: [target] });
    if (!personaResult.success) {
      return {
        pack: id,
        target,
        dryRun,
        ok: false,
        persona: personaResult,
        boost: null,
        active: state.active,
        exitCode: 2,
        hint: '人设投递失败，强化段未改动。',
      };
    }
  }

  if (spec.boost !== null && spec.boost !== undefined) {
    try {
      boostResult = setBoost(target, Boolean(spec.boost), { apply: !dryRun });
    } catch (error) {
      return {
        pack: id,
        target,
        dryRun,
        ok: false,
        persona: personaResult,
        boost: { error: String(error?.message || error).slice(0, 200), code: error?.code || null },
        active: state.active,
        exitCode: error?.code === 'PAUSED' ? 1 : 3,
        hint: '强化段切换被拒绝，当前生效包未变化。',
      };
    }
    if (boostResult.failed) {
      return {
        pack: id,
        target,
        dryRun,
        ok: false,
        persona: personaResult,
        boost: {
          enabled: boostResult.enabled,
          changed: boostResult.changed.length,
          stateChanged: boostResult.stateChanged,
          failed: true,
        },
        active: state.active,
        exitCode: 2,
        hint: boostResult.hint,
      };
    }
  }

  let active = state.active;
  if (!dryRun) {
    state.active = id;
    state.appliedAt = new Date().toISOString();
    writeAll(state);
    active = id;
  }

  return {
    pack: id,
    target,
    dryRun,
    ok: true,
    persona: personaResult
      ? { success: true, persona: personaResult.persona, changed: personaResult.results?.[0]?.changed ?? 0 }
      : null,
    boost: boostResult
      ? {
        enabled: boostResult.enabled,
        changed: boostResult.changed.length,
        stateChanged: boostResult.stateChanged,
        failed: false,
      }
      : null,
    active,
    exitCode: 0,
    hint: dryRun ? '演练结果：确认无误后加 --yes 再执行一次。' : '已切换。重启客户端并新开会话后生效。',
  };
}
