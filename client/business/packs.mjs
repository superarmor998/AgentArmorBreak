


import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR, VERSION } from './config.mjs';
import { targetById } from './targets.mjs';
import { personaApply, personaRead, personaWrite } from './personas.mjs';
import { setBoost } from './boost.mjs';
import { assertTargetInScope } from './scopes.mjs';
import { resolveTargetFile } from './injector.mjs';

const FILE = path.join(STATE_DIR, 'packs.json');
const ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const NOTE_MAX = 200;
const HISTORY_MAX = 30;
const TRANSACTION_FILE = path.join(STATE_DIR, 'pack-transactions.json');
const TRANSACTION_MAX = 30;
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

function captureFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { file, other: true };
    return { file, content: fs.readFileSync(file), mode: stat.mode };
  } catch {
    return { file, content: null, mode: null };
  }
}

function packCheckpoint(targetId) {
  const target = targetById(targetId);
  const files = new Set([
    FILE,
    path.join(STATE_DIR, 'boost.json'),
    path.join(STATE_DIR, 'passport', `${target.id}.json`),
  ]);
  for (const layer of target.layers) {
    for (const rel of layer.files) {
      try { files.add(resolveTargetFile(target.id, layer.root, rel)); } catch { }
    }
  }
  return [...files].map(captureFile);
}

function restorePackCheckpoint(checkpoint) {
  const failed = [];
  let restored = 0;
  for (const entry of [...checkpoint].reverse()) {
    if (entry.other) continue;
    try {
      if (entry.content === null) {
        if (fs.existsSync(entry.file)) fs.rmSync(entry.file, { force: true });
      } else {
        fs.mkdirSync(path.dirname(entry.file), { recursive: true });
        const temp = `${entry.file}.pack-rollback-${process.pid}-${Date.now()}`;
        fs.writeFileSync(temp, entry.content, { mode: entry.mode || 0o600 });
        fs.renameSync(temp, entry.file);
        if (entry.mode) fs.chmodSync(entry.file, entry.mode);
      }
      restored += 1;
    } catch (error) {
      failed.push({ file: entry.file, error: String(error?.message || error).slice(0, 200) });
    }
  }
  return { ok: failed.length === 0, restored, failed };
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

function readTransactions() {
  try {
    const raw = JSON.parse(fs.readFileSync(TRANSACTION_FILE, 'utf8'));
    return Array.isArray(raw.items) ? raw.items.filter(item => item && typeof item === 'object').slice(0, TRANSACTION_MAX) : [];
  } catch {
    return [];
  }
}

function saveTransaction(entry) {
  const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  try {
    const items = [{ id, at: new Date().toISOString(), ...entry }, ...readTransactions()].slice(0, TRANSACTION_MAX);
    const temp = `${TRANSACTION_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, `${JSON.stringify({ items }, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, TRANSACTION_FILE);
    return { saved: true, id };
  } catch (error) {
    return { saved: false, id, error: String(error?.message || error).slice(0, 200) };
  }
}

export function packTransactions(limit = 20) {
  const all = readTransactions();
  const max = Math.max(1, Math.min(Number(limit) || 20, TRANSACTION_MAX));
  const items = all.slice(0, max);
  return {
    count: items.length,
    total: all.length,
    failed: all.filter(item => !item.ok).length,
    compensated: all.filter(item => !item.ok && item.rolledBack).length,
    unresolved: all.filter(item => !item.ok && item.failed?.length).length,
    items,
    file: TRANSACTION_FILE,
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
  const checkpoint = dryRun ? null : packCheckpoint(target);
  const boostWriter = typeof opts.boostWriter === 'function' ? opts.boostWriter : setBoost;

  let personaResult = null;
  let boostResult = null;
  const fail = (base, hint) => {
    const rollback = dryRun ? { ok: true, restored: 0, failed: [] } : restorePackCheckpoint(checkpoint);
    const errorText = String(
      base.error || base.boost?.error || base.persona?.error
      || (base.boost?.failed ? '强化段写后复核失败' : '')
      || (base.persona && base.persona.success === false ? '人设投递失败' : ''),
    ).slice(0, 240);
    const journal = dryRun ? { saved: false, reason: 'dry-run' } : saveTransaction({
      action: opts.action === 'rollback' ? 'rollback' : 'apply',
      pack: id,
      target,
      ok: false,
      exitCode: rollback.ok ? (base.exitCode || 2) : 3,
      before: state.active,
      after: state.active,
      stage: base.boost ? 'boost' : 'persona',
      error: errorText || null,
      checkpointFiles: checkpoint ? checkpoint.length : 0,
      rolledBack: rollback.ok,
      restored: rollback.restored,
      failed: rollback.failed,
      version: VERSION,
    });
    return {
      pack: id,
      target,
      dryRun,
      ok: false,
      active: state.active,
      ...base,
      transaction: {
        enabled: !dryRun,
        rolledBack: !dryRun && rollback.ok,
        checkpointFiles: checkpoint ? checkpoint.length : 0,
        restored: rollback.restored,
        failed: rollback.failed,
        journal,
      },
      exitCode: rollback.ok ? (base.exitCode || 2) : 3,
      hint: dryRun
        ? hint
        : `${hint}${rollback.ok ? ` 已补偿恢复 ${rollback.restored} 个状态与文件项。` : ` 补偿恢复仍有 ${rollback.failed.length} 项失败，请按 transaction.failed 处理。`}${journal.saved ? ` 事务记录 ${journal.id} 已保存。` : ' 事务记录保存失败。'}`,
    };
  };

  try {
    if (spec.persona) {
      try {
        personaResult = personaApply(spec.persona, { dryRun, targets: [target] });
      } catch (error) {
        return fail({
          persona: { success: false, error: String(error?.message || error).slice(0, 200) },
          boost: null,
          exitCode: 3,
        }, '人设投递异常，强化段未改动。');
      }
      if (!personaResult.success) {
        return fail({ persona: personaResult, boost: null, exitCode: 2 }, '人设投递失败，强化段未改动。');
      }
    }

    if (spec.boost !== null && spec.boost !== undefined) {
      try {
        boostResult = boostWriter(target, Boolean(spec.boost), { apply: !dryRun });
      } catch (error) {
        return fail({
          persona: personaResult,
          boost: { error: String(error?.message || error).slice(0, 200), code: error?.code || null },
          exitCode: error?.code === 'PAUSED' ? 1 : 3,
        }, '强化段切换被拒绝，当前生效包未变化。');
      }
      if (boostResult.failed) {
        return fail({
          persona: personaResult,
          boost: {
            enabled: boostResult.enabled,
            changed: boostResult.changed.length,
            stateChanged: boostResult.stateChanged,
            failed: true,
          },
          exitCode: 2,
        }, boostResult.hint || '强化段写后复核失败。');
      }
    }

    const beforeActive = state.active;
    let active = beforeActive;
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

    const journal = dryRun ? { saved: false, reason: 'dry-run' } : saveTransaction({
      action: opts.action === 'rollback' ? 'rollback' : 'apply',
      pack: id,
      target,
      ok: true,
      exitCode: 0,
      before: beforeActive,
      after: id,
      stage: 'commit',
      error: null,
      checkpointFiles: checkpoint ? checkpoint.length : 0,
      rolledBack: false,
      restored: 0,
      failed: [],
      version: VERSION,
    });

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
      transaction: {
        enabled: !dryRun,
        rolledBack: false,
        checkpointFiles: checkpoint ? checkpoint.length : 0,
        restored: 0,
        failed: [],
        journal,
      },
      exitCode: 0,
      hint: dryRun ? '演练结果：确认无误后加 --yes 再执行一次。' : `已切换。重启客户端并新开会话后生效。${journal.saved ? ` 事务记录 ${journal.id} 已保存。` : ' 事务记录保存失败。'}`,
    };
  } catch (error) {
    return fail({
      persona: personaResult,
      boost: boostResult,
      error: String(error?.message || error).slice(0, 240),
      exitCode: 3,
    }, '提示词包事务执行异常，当前生效包未变化。');
  }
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
