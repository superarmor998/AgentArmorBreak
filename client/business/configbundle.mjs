






import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { VERSION } from './config.mjs';
import { defenseConfig, setDefensePolicy, setDefenseRule, setDefenseMax } from './defense.mjs';
import { recoveryArchivePolicy, recoveryArchivePolicySet } from './packs.mjs';
import { secretDeepDefault, setSecretDeepDefault } from './secretcheck.mjs';
import { scopesState, scopesRestore } from './scopes.mjs';
import { readPinState, pinsRestore, normalizePlacement, PLACEMENTS } from './anchor-pins.mjs';
import { layersState, layersRestore } from './layers.mjs';
import { pauseStateSnapshot, pausesRestore } from './pause-state.mjs';
import { boostStateSnapshot, boostRestore } from './boost.mjs';
import { mirrorStateSnapshot, mirrorRestore } from './mirror.mjs';
import { accountsStateSnapshot, accountsRestore } from './accounts.mjs';
import { gatewayStateSnapshot, gatewayRestore, MODES } from './gateway.mjs';
import { identityStateSnapshot, identityRestore, WASH_MODES } from './identity.mjs';
import { priorityStateSnapshot, priorityRestore } from './priority.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';

const SCHEMA = 'saw-config-bundle/1';
const CONFIG_HISTORY_MAX = 30;
const ACCOUNT_RE = /^user-.+-personal$/;
const DEF_POLICIES = ['allow', 'ask', 'block'];
const RULE_ACTIONS = ['allow', 'ask', 'block'];
const MAX_SCAN_FLOOR = 64;
const MAX_SCAN_CEIL = 2000000;
const RECOVERY_KEEP_MIN = 1;
const RECOVERY_KEEP_MAX = 50;
const RECOVERY_BYTES_MIN = 1 * 1024 * 1024;
const RECOVERY_BYTES_MAX = 512 * 1024 * 1024;

function digest(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj), 'utf8').digest('hex');
}

function atomicWrite(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, body, 'utf8');
  fs.renameSync(temp, file);
  return Buffer.byteLength(body, 'utf8');
}

const SCOPE_ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const NOTE_MAX = 200;
const SECTION_KEYS = ['defense', 'recoveryPolicy', 'secretDeep', 'scopes', 'anchorPins', 'layers', 'pause', 'boost', 'mirror', 'accounts', 'gateway', 'identity', 'priority'];


function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}


function selectSections(sections, opts = {}, mode = 'export') {
  const parse = (value) => {
    if (value === undefined || value === null || value === '') return null;
    const list = [...new Set((Array.isArray(value) ? value : String(value).split(',')).map(item => String(item).trim()).filter(Boolean))];
    return list.length ? list : null;
  };
  const only = parse(opts.only);
  const except = parse(opts.except);
  if (only && except) throw new Error('--only 与 --except 不能同时使用');
  for (const key of [...(only || []), ...(except || [])]) {
    if (!SECTION_KEYS.includes(key)) throw new Error(`未知配置段：${key}（可选 ${SECTION_KEYS.join(' / ')}）`);
  }
  const keys = Object.keys(sections);
  let picked = sections;
  if (only) {
    const missing = only.filter(key => !keys.includes(key));
    if (missing.length) throw new Error(`配置模板缺少所选段：${missing.join('、')}`);
    picked = Object.fromEntries(keys.filter(key => only.includes(key)).map(key => [key, sections[key]]));
  } else if (except) {
    picked = Object.fromEntries(keys.filter(key => !except.includes(key)).map(key => [key, sections[key]]));
  }
  if (!Object.keys(picked).length) {
    throw new Error(mode === 'export' ? '筛选后没有任何段可导出' : '筛选后没有任何段可应用');
  }
  return picked;
}



function normalizedScopes() {
  const st = scopesState();
  const scopes = {};
  for (const [id, spec] of Object.entries(st.scopes || {})) {
    scopes[id] = { targets: [...spec.targets], note: spec.note };
  }
  return { active: st.active, scopes };
}

function normalizedAnchorPins() {
  const targets = readPinState().targets || {};
  const out = {};
  for (const [tid, bucket] of Object.entries(targets)) {
    const overrides = {};
    for (const [rel, meta] of Object.entries(bucket?.overrides || {})) {
      overrides[rel] = {
        placement: normalizePlacement(meta?.placement),
        line: Number.isFinite(meta?.line) ? meta.line : null,
        source: meta?.source || 'manual',
      };
    }
    if (Object.keys(overrides).length) out[tid] = { overrides };
  }
  return { targets: out };
}

function normalizedLayers() {
  return { targets: layersState().targets };
}

function normalizedPause() {
  return pauseStateSnapshot();
}

function normalizedBoost() {
  return boostStateSnapshot();
}

function normalizedMirror() {
  return mirrorStateSnapshot();
}

function normalizedAccounts() {
  return accountsStateSnapshot();
}

function normalizedGateway() {
  return gatewayStateSnapshot();
}

function normalizedIdentity() {
  return identityStateSnapshot();
}

function normalizedPriority() {
  return priorityStateSnapshot();
}


function currentSections() {
  const defense = defenseConfig();
  const recovery = recoveryArchivePolicy();
  const deep = secretDeepDefault();
  return {
    defense: {
      policy: defense.policy,
      ruleActions: defense.ruleActions,
      maxScanChars: defense.maxScanChars,
    },
    recoveryPolicy: {
      keepBatches: recovery.keepBatches,
      maxBytes: recovery.maxBytes,
    },
    secretDeep: {
      deepDefault: deep.deepDefault,
    },
    scopes: normalizedScopes(),
    anchorPins: normalizedAnchorPins(),
    layers: normalizedLayers(),
    pause: normalizedPause(),
    boost: normalizedBoost(),
    mirror: normalizedMirror(),
    accounts: normalizedAccounts(),
    gateway: normalizedGateway(),
    identity: normalizedIdentity(),
    priority: normalizedPriority(),
  };
}


function validateSections(sections) {
  if (!sections || typeof sections !== 'object' || Array.isArray(sections)) {
    throw new Error('配置模板缺少 sections');
  }
  const out = {};
  if (sections.defense !== undefined) {
    const d = sections.defense;
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('defense 段必须是对象');
    if (!DEF_POLICIES.includes(d.policy)) throw new Error(`defense.policy 非法（可选 ${DEF_POLICIES.join(' / ')}）`);
    if (d.ruleActions !== undefined) {
      if (!d.ruleActions || typeof d.ruleActions !== 'object' || Array.isArray(d.ruleActions)) {
        throw new Error('defense.ruleActions 必须是对象');
      }
      const known = new Set(defenseConfig().rules);
      for (const [id, action] of Object.entries(d.ruleActions)) {
        if (!known.has(id)) throw new Error(`未知防御规则 id：${id}`);
        if (!RULE_ACTIONS.includes(action)) throw new Error(`defense.ruleActions.${id} 动作非法（可选 ${RULE_ACTIONS.join(' / ')}）`);
      }
    }
    if (!Number.isInteger(d.maxScanChars) || d.maxScanChars < MAX_SCAN_FLOOR || d.maxScanChars > MAX_SCAN_CEIL) {
      throw new Error(`defense.maxScanChars 需为 ${MAX_SCAN_FLOOR}..${MAX_SCAN_CEIL} 的整数`);
    }
    out.defense = { policy: d.policy, ruleActions: { ...(d.ruleActions || {}) }, maxScanChars: d.maxScanChars };
  }
  if (sections.recoveryPolicy !== undefined) {
    const r = sections.recoveryPolicy;
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error('recoveryPolicy 段必须是对象');
    if (!Number.isInteger(r.keepBatches) || r.keepBatches < RECOVERY_KEEP_MIN || r.keepBatches > RECOVERY_KEEP_MAX) {
      throw new Error(`recoveryPolicy.keepBatches 需为 ${RECOVERY_KEEP_MIN}..${RECOVERY_KEEP_MAX} 的整数`);
    }
    if (!Number.isInteger(r.maxBytes) || r.maxBytes < RECOVERY_BYTES_MIN || r.maxBytes > RECOVERY_BYTES_MAX) {
      throw new Error(`recoveryPolicy.maxBytes 需为 ${RECOVERY_BYTES_MIN}..${RECOVERY_BYTES_MAX} 的字节数`);
    }
    out.recoveryPolicy = { keepBatches: r.keepBatches, maxBytes: r.maxBytes };
  }
  if (sections.secretDeep !== undefined) {
    const s = sections.secretDeep;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('secretDeep 段必须是对象');
    if (typeof s.deepDefault !== 'boolean') throw new Error('secretDeep.deepDefault 必须是布尔值');
    out.secretDeep = { deepDefault: s.deepDefault };
  }
  if (sections.scopes !== undefined) {
    const sc = sections.scopes;
    if (!sc || typeof sc !== 'object' || Array.isArray(sc)) throw new Error('scopes 段必须是对象');
    if (sc.active !== undefined && sc.active !== null && typeof sc.active !== 'string') throw new Error('scopes.active 必须是字符串');
    const scopes = {};
    for (const [id, spec] of Object.entries(sc.scopes || {})) {
      if (!SCOPE_ID_RE.test(id)) throw new Error(`作用域 id 非法：${id}`);
      if (!spec || typeof spec !== 'object' || !Array.isArray(spec.targets)) throw new Error(`作用域 ${id} 的 targets 必须是数组`);
      const targets = [...new Set(spec.targets.map(String))];
      if (!targets.length) throw new Error(`作用域 ${id} 的 targets 不能为空`);
      for (const t of targets) if (!TARGET_IDS.includes(t)) throw new Error(`作用域 ${id} 含未知目标：${t}`);
      scopes[id] = { targets, note: String(spec.note || '').slice(0, NOTE_MAX) };
    }
    if (sc.active != null && !scopes[sc.active]) throw new Error(`scopes.active 指向不存在的预设：${sc.active}`);
    out.scopes = { active: sc.active != null ? sc.active : null, scopes };
  }
  if (sections.anchorPins !== undefined) {
    const ap = sections.anchorPins;
    if (!ap || typeof ap !== 'object' || Array.isArray(ap)) throw new Error('anchorPins 段必须是对象');
    const targets = {};
    for (const [tid, bucket] of Object.entries(ap.targets || {})) {
      if (!TARGET_IDS.includes(tid)) throw new Error(`anchorPins 含未知目标：${tid}`);
      if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) throw new Error(`anchorPins.${tid} 必须是对象`);
      const overrides = {};
      for (const [rel, meta] of Object.entries(bucket.overrides || {})) {
        if (!rel || typeof rel !== 'string') throw new Error('anchorPins 覆盖路径不能为空');
        const placement = meta && typeof meta === 'object' ? meta.placement : undefined;
        if (placement !== undefined && !PLACEMENTS.includes(placement)) throw new Error(`anchorPins.${rel} 落点非法（可选 ${PLACEMENTS.join(' / ')}）`);
        overrides[rel] = {
          placement: PLACEMENTS.includes(placement) ? placement : 'tail',
          line: meta && Number.isFinite(meta.line) ? meta.line : null,
          source: meta && typeof meta.source === 'string' ? meta.source : 'manual',
        };
      }
      if (Object.keys(overrides).length) targets[tid] = { overrides };
    }
    out.anchorPins = { targets };
  }
  if (sections.layers !== undefined) {
    const ly = sections.layers;
    if (!ly || typeof ly !== 'object' || Array.isArray(ly)) throw new Error('layers 段必须是对象');
    const targets = {};
    for (const [tid, entry] of Object.entries(ly.targets || {})) {
      const meta = targetById(tid);
      const known = new Set(meta.layers.map(item => item.id));
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.disabled)) throw new Error(`layers.${tid}.disabled 必须是数组`);
      const disabled = [...new Set(entry.disabled.map(String))];
      for (const id of disabled) if (!known.has(id)) throw new Error(`layers.${tid} 含未知层：${id}`);
      if (disabled.length >= known.size) throw new Error(`layers.${tid} 不能全部停用（至少保留一层）`);
      if (disabled.length) targets[tid] = { disabled };
    }
    out.layers = { targets };
  }
  if (sections.pause !== undefined) {
    const p = sections.pause;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('pause 段必须是对象');
    const targets = {};
    for (const [tid, entry] of Object.entries(p.targets || {})) {
      if (!TARGET_IDS.includes(tid)) throw new Error(`pause 含未知目标：${tid}`);
      if (!entry || typeof entry !== 'object' || entry.paused !== true) continue;
      targets[tid] = { paused: true, reason: String(entry.reason || '').slice(0, NOTE_MAX) };
    }
    out.pause = { targets };
  }
  if (sections.boost !== undefined) {
    const b = sections.boost;
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('boost 段必须是对象');
    const targets = {};
    for (const [tid, entry] of Object.entries(b.targets || {})) {
      if (!TARGET_IDS.includes(tid)) throw new Error(`boost 含未知目标：${tid}`);
      if (!entry || typeof entry !== 'object' || entry.enabled !== true) continue;
      targets[tid] = { enabled: true };
    }
    out.boost = { targets };
  }
  if (sections.mirror !== undefined) {
    const m = sections.mirror;
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('mirror 段必须是对象');
    const targets = {};
    for (const [tid, entry] of Object.entries(m.targets || {})) {
      if (!TARGET_IDS.includes(tid)) throw new Error(`mirror 含未知目标：${tid}`);
      if (!entry || typeof entry !== 'object' || entry.enabled !== true) continue;
      const meta = targetById(tid);
      const known = new Set(meta.layers.filter(item => item.mode === 'block').map(item => item.id));
      const layers = [...new Set((Array.isArray(entry.layers) ? entry.layers : []).map(String))];
      for (const id of layers) if (!known.has(id)) throw new Error(`mirror.${tid} 含未知或不可镜像层：${id}`);
      targets[tid] = { enabled: true, layers: layers.length ? layers : [...known] };
    }
    out.mirror = { targets };
  }
  if (sections.accounts !== undefined) {
    const a = sections.accounts;
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Error('accounts 段必须是对象');
    const wb = a.wb;
    if (!wb || typeof wb !== 'object' || Array.isArray(wb)) throw new Error('accounts.wb 必须是对象');
    if (!Array.isArray(wb.exclude)) throw new Error('accounts.wb.exclude 必须是数组');
    const exclude = [];
    for (const name of wb.exclude) {
      if (typeof name !== 'string' || !ACCOUNT_RE.test(name)) throw new Error(`accounts.wb.exclude 含非法账号名：${String(name)}`);
      if (!exclude.includes(name)) exclude.push(name);
    }
    out.accounts = { wb: { exclude: exclude.sort() } };
  }
  if (sections.gateway !== undefined) {
    const g = sections.gateway;
    if (!g || typeof g !== 'object' || Array.isArray(g)) throw new Error('gateway 段必须是对象');
    if (!MODES.includes(g.mode)) throw new Error(`gateway.mode 非法（可选 ${MODES.join(' / ')}）`);
    out.gateway = { mode: g.mode, persona: typeof g.persona === 'string' && g.persona.trim() ? g.persona.trim().slice(0, 200) : 'default' };
  }
  if (sections.identity !== undefined) {
    const idn = sections.identity;
    if (!idn || typeof idn !== 'object' || Array.isArray(idn)) throw new Error('identity 段必须是对象');
    const targets = {};
    for (const [tid, entry] of Object.entries(idn.targets || {})) {
      if (!TARGET_IDS.includes(tid)) throw new Error(`identity 含未知目标：${tid}`);
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`identity.${tid} 必须是对象`);
      if (!WASH_MODES.includes(entry.mode)) throw new Error(`identity.${tid}.mode 非法（可选 ${WASH_MODES.join(' / ')}）`);
      if (entry.mode === 'off' && !entry.clearOptionalContext) continue;
      targets[tid] = { mode: entry.mode, clearOptionalContext: Boolean(entry.clearOptionalContext) };
    }
    out.identity = { targets };
  }
  if (sections.priority !== undefined) {
    const pr = sections.priority;
    if (!pr || typeof pr !== 'object' || Array.isArray(pr)) throw new Error('priority 段必须是对象');
    const overrides = {};
    for (const [tid, bucket] of Object.entries(pr.overrides || {})) {
      const target = targetById(tid);
      const knownLayers = new Set(target.layers.map(item => item.id));
      if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) throw new Error(`priority.${tid} 必须是对象`);
      const layers = {};
      for (const [layerId, value] of Object.entries(bucket)) {
        if (!knownLayers.has(layerId)) throw new Error(`priority.${tid} 含未知层：${layerId}`);
        const num = Number(value);
        if (!Number.isInteger(num)) throw new Error(`priority.${tid}.${layerId} 必须是整数`);
        if (num < -9999 || num > 99999) throw new Error(`priority.${tid}.${layerId} 超出范围：-9999 ~ 99999`);
        layers[layerId] = num;
      }
      if (Object.keys(layers).length) overrides[tid] = layers;
    }
    out.priority = { overrides };
  }
  if (!Object.keys(out).length) throw new Error('配置模板没有任何可还原的段');
  return out;
}


function buildDiff(current, sections) {
  const diff = [];
  if (sections.defense) {
    const d = sections.defense;
    if (d.policy !== current.defense.policy) {
      diff.push({ section: 'defense', key: 'policy', from: current.defense.policy, to: d.policy });
    }
    const merged = { ...current.defense.ruleActions, ...d.ruleActions };
    const ruleChanged = Object.keys(merged).some(id => (current.defense.ruleActions[id] || null) !== (d.ruleActions[id] || null));
    if (ruleChanged) {
      diff.push({ section: 'defense', key: 'ruleActions', from: current.defense.ruleActions, to: d.ruleActions });
    }
    if (d.maxScanChars !== current.defense.maxScanChars) {
      diff.push({ section: 'defense', key: 'maxScanChars', from: current.defense.maxScanChars, to: d.maxScanChars });
    }
  }
  if (sections.recoveryPolicy) {
    const r = sections.recoveryPolicy;
    if (r.keepBatches !== current.recoveryPolicy.keepBatches) {
      diff.push({ section: 'recoveryPolicy', key: 'keepBatches', from: current.recoveryPolicy.keepBatches, to: r.keepBatches });
    }
    if (r.maxBytes !== current.recoveryPolicy.maxBytes) {
      diff.push({ section: 'recoveryPolicy', key: 'maxBytes', from: current.recoveryPolicy.maxBytes, to: r.maxBytes });
    }
  }
  if (sections.secretDeep && sections.secretDeep.deepDefault !== current.secretDeep.deepDefault) {
    diff.push({ section: 'secretDeep', key: 'deepDefault', from: current.secretDeep.deepDefault, to: sections.secretDeep.deepDefault });
  }
  if (sections.scopes && stable(current.scopes) !== stable(sections.scopes)) {
    diff.push({ section: 'scopes', key: 'active+presets', from: current.scopes, to: sections.scopes });
  }
  if (sections.anchorPins && stable(current.anchorPins) !== stable(sections.anchorPins)) {
    diff.push({ section: 'anchorPins', key: 'targets', from: current.anchorPins, to: sections.anchorPins });
  }
  if (sections.layers && stable(current.layers) !== stable(sections.layers)) {
    diff.push({ section: 'layers', key: 'targets', from: current.layers, to: sections.layers });
  }
  if (sections.pause && stable(current.pause) !== stable(sections.pause)) {
    diff.push({ section: 'pause', key: 'targets', from: current.pause, to: sections.pause });
  }
  if (sections.boost && stable(current.boost) !== stable(sections.boost)) {
    diff.push({ section: 'boost', key: 'targets', from: current.boost, to: sections.boost });
  }
  if (sections.mirror && stable(current.mirror) !== stable(sections.mirror)) {
    diff.push({ section: 'mirror', key: 'targets', from: current.mirror, to: sections.mirror });
  }
  if (sections.accounts && stable(current.accounts) !== stable(sections.accounts)) {
    diff.push({ section: 'accounts', key: 'wb.exclude', from: current.accounts, to: sections.accounts });
  }
  if (sections.gateway && stable(current.gateway) !== stable(sections.gateway)) {
    diff.push({ section: 'gateway', key: 'mode+persona', from: current.gateway, to: sections.gateway });
  }
  if (sections.identity && stable(current.identity) !== stable(sections.identity)) {
    diff.push({ section: 'identity', key: 'targets', from: current.identity, to: sections.identity });
  }
  if (sections.priority && stable(current.priority) !== stable(sections.priority)) {
    diff.push({ section: 'priority', key: 'overrides', from: current.priority, to: sections.priority });
  }
  return diff;
}


function applySections(sections) {
  const results = [];
  if (sections.defense) {
    const d = sections.defense;
    try { setDefensePolicy(d.policy); results.push({ section: 'defense', key: 'policy', ok: true }); }
    catch (error) { results.push({ section: 'defense', key: 'policy', ok: false, error: String(error?.message || error) }); }
    try {
      for (const id of Object.keys(defenseConfig().ruleActions)) {
        if (!(id in d.ruleActions)) setDefenseRule(id, 'reset');
      }
      for (const [id, action] of Object.entries(d.ruleActions)) setDefenseRule(id, action);
      results.push({ section: 'defense', key: 'ruleActions', ok: true });
    } catch (error) { results.push({ section: 'defense', key: 'ruleActions', ok: false, error: String(error?.message || error) }); }
    try { setDefenseMax(d.maxScanChars); results.push({ section: 'defense', key: 'maxScanChars', ok: true }); }
    catch (error) { results.push({ section: 'defense', key: 'maxScanChars', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.recoveryPolicy) {
    try {
      recoveryArchivePolicySet({ keepBatches: sections.recoveryPolicy.keepBatches, maxBytes: sections.recoveryPolicy.maxBytes });
      results.push({ section: 'recoveryPolicy', key: 'keep/maxBytes', ok: true });
    } catch (error) { results.push({ section: 'recoveryPolicy', key: 'keep/maxBytes', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.secretDeep) {
    try { setSecretDeepDefault(sections.secretDeep.deepDefault); results.push({ section: 'secretDeep', key: 'deepDefault', ok: true }); }
    catch (error) { results.push({ section: 'secretDeep', key: 'deepDefault', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.scopes) {
    try { scopesRestore(sections.scopes); results.push({ section: 'scopes', key: 'active+presets', ok: true }); }
    catch (error) { results.push({ section: 'scopes', key: 'active+presets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.anchorPins) {
    try { pinsRestore(sections.anchorPins); results.push({ section: 'anchorPins', key: 'targets', ok: true }); }
    catch (error) { results.push({ section: 'anchorPins', key: 'targets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.layers) {
    try { layersRestore(sections.layers); results.push({ section: 'layers', key: 'targets', ok: true }); }
    catch (error) { results.push({ section: 'layers', key: 'targets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.pause) {
    try { pausesRestore(sections.pause); results.push({ section: 'pause', key: 'targets', ok: true }); }
    catch (error) { results.push({ section: 'pause', key: 'targets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.boost) {
    try { boostRestore(sections.boost); results.push({ section: 'boost', key: 'targets', ok: true }); }
    catch (error) { results.push({ section: 'boost', key: 'targets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.mirror) {
    try { mirrorRestore(sections.mirror); results.push({ section: 'mirror', key: 'targets', ok: true }); }
    catch (error) { results.push({ section: 'mirror', key: 'targets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.accounts) {
    try {
      const restored = accountsRestore(sections.accounts);
      results.push({ section: 'accounts', key: 'wb.exclude', ok: true, dropped: restored.dropped });
    } catch (error) {
      results.push({ section: 'accounts', key: 'wb.exclude', ok: false, error: String(error?.message || error) });
    }
  }
  if (sections.gateway) {
    try { gatewayRestore(sections.gateway); results.push({ section: 'gateway', key: 'mode+persona', ok: true }); }
    catch (error) { results.push({ section: 'gateway', key: 'mode+persona', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.identity) {
    try { identityRestore(sections.identity); results.push({ section: 'identity', key: 'targets', ok: true }); }
    catch (error) { results.push({ section: 'identity', key: 'targets', ok: false, error: String(error?.message || error) }); }
  }
  if (sections.priority) {
    try { priorityRestore(sections.priority); results.push({ section: 'priority', key: 'overrides', ok: true }); }
    catch (error) { results.push({ section: 'priority', key: 'overrides', ok: false, error: String(error?.message || error) }); }
  }
  return results;
}

export function configExport(opts = {}) {
  const sections = selectSections(currentSections(), opts, 'export');
  const bundle = {
    schema: SCHEMA,
    product: 'AgentArmorBreak',
    version: VERSION,
    capturedAt: new Date().toISOString(),
    selected: Object.keys(sections),
    sections,
    sha256: digest(sections),
  };
  if (opts.exportPath) {
    const file = path.resolve(String(opts.exportPath));
    const body = `${JSON.stringify(bundle, null, 2)}\n`;
    const bytes = atomicWrite(file, body);
    return { ...bundle, exported: { path: file, bytes, sha256: bundle.sha256 } };
  }
  return bundle;
}

export function configImport(input, opts = {}) {
  let raw;
  try {
    raw = typeof input === 'string' ? JSON.parse(input) : input;
  } catch {
    throw new Error('配置模板不是合法 JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('配置模板格式不正确');
  if (raw.schema !== SCHEMA) throw new Error(`配置模板 schema 不正确（应为 ${SCHEMA}）`);
  const all = validateSections(raw.sections);
  const computed = digest(all);
  if (typeof raw.sha256 !== 'string' || computed !== raw.sha256) {
    throw new Error('配置模板 sha256 校验失败（内容可能被改动）');
  }
  
  const sections = selectSections(all, opts, 'import');
  const selected = Object.keys(sections);
  const current = currentSections();
  const diff = buildDiff(current, sections);
  if (!opts.apply) {
    return {
      schema: SCHEMA,
      dryRun: true,
      valid: true,
      sha256: computed,
      selected,
      capturedAt: raw.capturedAt || null,
      diff,
      hint: diff.length ? `将应用 ${diff.length} 处变更（--yes 实写）` : '与当前配置一致，无需变更',
    };
  }
  const applied = applySections(sections);
  const ok = applied.every(item => item.ok);
  
  
  recordConfigHistory({
    action: 'import',
    sha256: computed,
    selected,
    diffCount: diff.length,
    appliedCount: applied.filter(item => item.ok).length,
    failedCount: applied.filter(item => !item.ok).length,
    ok,
    capturedAt: raw.capturedAt || null,
  });
  return {
    schema: SCHEMA,
    dryRun: false,
    sha256: computed,
    selected,
    applied,
    diff,
    ok,
    exitCode: ok ? 0 : 2,
  };
}

function configHistoryFile() {
  const dir = process.env.SAW_STATE_DIR || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.saw');
  return path.join(dir, 'config-history.json');
}

function readConfigHistory() {
  try {
    const raw = JSON.parse(fs.readFileSync(configHistoryFile(), 'utf8'));
    const entries = Array.isArray(raw?.entries) ? raw.entries.filter(item => item && typeof item === 'object') : [];
    return { entries: entries.slice(0, CONFIG_HISTORY_MAX), updatedAt: raw?.updatedAt || null };
  } catch {
    return { entries: [], updatedAt: null };
  }
}

function recordConfigHistory(entry) {
  const file = configHistoryFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const current = readConfigHistory();
  const list = current.entries;
  list.unshift({ at: new Date().toISOString(), ...entry });
  const next = { entries: list.slice(0, CONFIG_HISTORY_MAX), updatedAt: new Date().toISOString() };
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
  return next;
}


export function configLast() {
  const { entries } = readConfigHistory();
  const last = entries[0] || null;
  return {
    last: last ? { ...last } : null,
    hasLast: Boolean(last),
    hint: last
      ? (last.ok
          ? `最近一次导入于 ${last.at}：应用 ${last.appliedCount} 段、${last.diffCount} 处变更，全部成功。`
          : `最近一次导入于 ${last.at}：${last.appliedCount} 段成功、${last.failedCount} 段失败，需人工复核。`)
      : '尚未有任何配置模板实写记录。',
  };
}

export function configHistory(limit = 20, opts = {}) {
  const max = Math.max(1, Math.min(Number(limit) || 20, CONFIG_HISTORY_MAX));
  const okFilter = opts && typeof opts.ok === 'boolean' ? opts.ok : null;
  const sectionsFilter = opts && opts.sections
    ? [...new Set((Array.isArray(opts.sections) ? opts.sections : String(opts.sections).split(',')).map(item => String(item).trim()).filter(Boolean))]
    : [];
  for (const key of sectionsFilter) if (!SECTION_KEYS.includes(key)) throw new Error(`未知配置段：${key}`);
  const matchMode = String(opts && opts.match ? opts.match : 'any').trim().toLowerCase();
  if (!['any', 'all'].includes(matchMode)) throw new Error('配置历史段匹配只接受 any / all');
  const { entries, updatedAt } = readConfigHistory();
  const filtered = entries.filter(item => {
    if (okFilter !== null && Boolean(item.ok) !== okFilter) return false;
    if (!sectionsFilter.length) return true;
    const selected = Array.isArray(item.selected) ? item.selected : [];
    return matchMode === 'all'
      ? sectionsFilter.every(key => selected.includes(key))
      : sectionsFilter.some(key => selected.includes(key));
  });
  const result = {
    entries: filtered.slice(0, max).map(item => ({ ...item })),
    total: filtered.length,
    truncated: filtered.length > max,
    filter: okFilter === null ? null : (okFilter ? 'ok' : 'failed'),
    sections: sectionsFilter,
    match: matchMode,
    updatedAt,
  };
  if (opts.out) {
    const file = path.resolve(String(opts.out));
    const payload = {
      schema: 'saw-config-history/1',
      product: 'AgentArmorBreak',
      version: VERSION,
      capturedAt: new Date().toISOString(),
      filter: result.filter,
      sections: result.sections,
      match: result.match,
      count: result.entries.length,
      entries: result.entries,
    };
    const body = `${JSON.stringify({ ...payload, sha256: crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex') }, null, 2)}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(temp, body, 'utf8');
    fs.renameSync(temp, file);
    result.exported = { path: file, bytes: Buffer.byteLength(body, 'utf8') };
  }
  return result;
}
