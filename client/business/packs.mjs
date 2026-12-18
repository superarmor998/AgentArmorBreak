


import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR, VERSION } from './config.mjs';
import { targetById } from './targets.mjs';
import { personaApply, personaRead, personaWrite } from './personas.mjs';
import { setBoost } from './boost.mjs';
import { assertTargetInScope } from './scopes.mjs';

const FILE = path.join(STATE_DIR, 'packs.json');
const ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const NOTE_MAX = 200;
const HISTORY_MAX = 30;
export const PACK_SCHEMA = 'saw-pack/1';

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (raw && typeof raw === 'object' && raw.packs && typeof raw.packs === 'object') {
      return {
        packs: raw.packs,
        active: typeof raw.active === 'string' ? raw.active : null,
        appliedAt: raw.appliedAt || null,
        updatedAt: raw.updatedAt || null,
        history: Array.isArray(raw.history) ? raw.history.filter(item => item && typeof item === 'object').slice(0, HISTORY_MAX) : [],
      };
    }
  } catch { }
  return { packs: {}, active: null, appliedAt: null, updatedAt: null, history: [] };
}

function recordHistory(state, entry) {
  const list = Array.isArray(state.history) ? state.history : [];
  list.unshift({ at: new Date().toISOString(), ...entry });
  state.history = list.slice(0, HISTORY_MAX);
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

function normalizeSpec(spec = {}, opts = {}) {
  const target = spec.target ? targetById(spec.target).id : 'wb';
  let persona = null;
  if (spec.persona) {
    persona = validId(spec.persona);
    if (opts.checkPersona !== false) personaRead(persona);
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
    history: (state.history || []).slice(0, 10),
    historyCount: (state.history || []).length,
    file: FILE,
  };
}



export function packHistory(limit = 20) {
  const state = readAll();
  const max = Math.max(1, Math.min(Number(limit) || 20, HISTORY_MAX));
  const items = (state.history || []).slice(0, max);
  return {
    active: state.active,
    count: items.length,
    total: (state.history || []).length,
    items,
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
  const spec = state.packs[id];
  delete state.packs[id];
  if (state.active === id) {
    recordHistory(state, { action: 'delete', id, ok: true, before: id, after: null, target: spec.target || 'wb' });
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
  assertTargetInScope(target);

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
    recordHistory(state, {
      action: opts.action === 'rollback' ? 'rollback' : 'apply',
      id,
      ok: true,
      before: state.active,
      after: id,
      target,
      persona: spec.persona || null,
      boost: spec.boost === null || spec.boost === undefined ? null : Boolean(spec.boost),
      version: VERSION,
    });
    state.active = id;
    state.appliedAt = new Date().toISOString();
    writeAll(state);
    active = id;
  }

  return {
    pack: id,
    target,
    dryRun,
    action: opts.action === 'rollback' ? 'rollback' : 'apply',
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



export function packRollback(opts = {}) {
  const state = readAll();
  const current = state.active;
  const entry = (state.history || []).find(item => (
    (item.action === 'apply' || item.action === 'rollback')
      && item.ok === true && item.after === current && item.before && item.before !== current
  ));
  if (!current || !entry) {
    return {
      ok: false,
      dryRun: Boolean(opts.dryRun),
      active: current,
      from: current,
      to: null,
      reason: current ? '当前生效包没有可回滚的上一个包' : '当前没有生效包，无法回滚',
      exitCode: 2,
    };
  }
  const previous = String(entry.before);
  if (!state.packs[previous]) {
    return {
      ok: false,
      dryRun: Boolean(opts.dryRun),
      active: current,
      from: current,
      to: previous,
      missing: previous,
      reason: `上一个提示词包已被删除：${previous}，未自动跳到更早历史`,
      exitCode: 2,
    };
  }
  const result = packApply(previous, { dryRun: Boolean(opts.dryRun), action: 'rollback' });
  return {
    ...result,
    rollback: true,
    from: current,
    to: previous,
    hint: result.ok
      ? (result.dryRun ? `演练通过：将从 ${current} 回滚到 ${previous}；确认加 --yes。` : `已从 ${current} 回滚到 ${previous}。`)
      : result.hint,
  };
}




function packDigest(pack, personaText) {
  return crypto.createHash('sha256').update(`${JSON.stringify(pack)}|${personaText || ''}`, 'utf8').digest('hex');
}

export function packExport(id) {
  validId(id);
  const state = readAll();
  const spec = state.packs[id];
  if (!spec) throw new Error(`提示词包不存在：${id}（先 --pack list）`);
  const pack = {
    id,
    persona: spec.persona || null,
    boost: spec.boost === null || spec.boost === undefined ? null : Boolean(spec.boost),
    target: spec.target || 'wb',
    note: spec.note || '',
  };
  let persona = null;
  if (pack.persona) {
    const content = personaRead(pack.persona).text;
    persona = { id: pack.persona, text: content, bytes: Buffer.byteLength(content, 'utf8') };
  }
  return {
    schema: PACK_SCHEMA,
    product: 'AgentArmorBreak',
    version: VERSION,
    exportedAt: new Date().toISOString(),
    pack,
    persona,
    sha256: packDigest(pack, persona ? persona.text : ''),
  };
}

export function packImport(bundle, opts = {}) {
  let doc = bundle;
  if (typeof doc === 'string') {
    try { doc = JSON.parse(doc); } catch { throw new Error('提示词包不是合法 JSON'); }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('提示词包格式错误：顶层必须是对象');
  if (doc.schema !== PACK_SCHEMA) throw new Error(`不支持的提示词包格式：${String(doc.schema)}（需要 ${PACK_SCHEMA}）`);
  const raw = doc.pack;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('提示词包缺少 pack 字段');
  const id = validId(raw.id);
  if (raw.boost !== null && raw.boost !== undefined && typeof raw.boost !== 'boolean') {
    throw new Error('boost 只接受 true / false / null');
  }
  let persona = null;
  if (doc.persona !== null && doc.persona !== undefined) {
    if (typeof doc.persona !== 'object' || Array.isArray(doc.persona)) throw new Error('persona 字段格式错误');
    const pid = validId(doc.persona.id);
    if (!raw.persona || pid !== raw.persona) throw new Error('人设 id 与提示词包记录不一致');
    const text = String(doc.persona.text || '');
    if (!text.trim()) throw new Error('人设正文为空，拒绝导入');
    persona = { id: pid, text };
  }
  if (raw.persona && !persona) throw new Error('包内缺少人设正文（该包引用了人设但没有随包导出）');

  const spec = normalizeSpec({
    persona: raw.persona || null,
    boost: raw.boost === null || raw.boost === undefined ? null : raw.boost,
    target: raw.target || 'wb',
    note: raw.note || '',
  }, { checkPersona: false });
  const canonical = { id, persona: spec.persona, boost: spec.boost, target: spec.target, note: spec.note };
  const expected = packDigest(canonical, persona ? persona.text : '');
  if (doc.sha256 !== expected) throw new Error('提示词包校验和不符：内容被改过或传输损坏');

  const state = readAll();
  const exists = Boolean(state.packs[id]);
  if (exists && !opts.force) {
    return {
      ok: false,
      conflict: true,
      id,
      reason: '同名提示词包已存在（确认覆盖加 --force）',
      exitCode: 2,
    };
  }
  let personaAction = 'none';
  if (persona) {
    let had = false;
    try { personaRead(persona.id); had = true; } catch { }
    personaAction = had ? 'update' : 'create';
  }
  const normalized = { ...spec, at: new Date().toISOString() };
  const personaInfo = persona
    ? { id: persona.id, bytes: Buffer.byteLength(persona.text, 'utf8'), action: personaAction }
    : null;
  if (!opts.apply) {
    return {
      ok: true,
      dryRun: true,
      id,
      replaced: exists,
      sha256: expected,
      persona: personaInfo,
      pack: normalized,
      hint: '演练结果：校验通过，确认无误后加 --yes 再执行一次。',
      exitCode: 0,
    };
  }
  
  if (persona) personaWrite(persona.id, persona.text);
  const nextState = readAll();
  nextState.packs[id] = normalized;
  recordHistory(nextState, {
    action: 'import',
    id,
    ok: true,
    before: nextState.active,
    after: nextState.active,
    replaced: exists,
    target: normalized.target,
    sha256: expected,
    version: VERSION,
  });
  const saved = writeAll(nextState);
  return {
    ok: true,
    dryRun: false,
    id,
    replaced: exists,
    sha256: expected,
    persona: personaInfo,
    pack: normalized,
    active: saved.active,
    exitCode: 0,
  };
}
