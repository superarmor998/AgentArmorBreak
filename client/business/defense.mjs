








import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { installRoots, systemTierReport } from './systemtier.mjs';
import { scanLexicon } from './lexicon.mjs';
import { CATEGORY_DEFS } from './lexicon-data.mjs';

const CONFIG = path.join(STATE_DIR, 'defense.json');


const LEDGER = path.join(STATE_DIR, 'defense-ledger.json');
export const LEDGER_MAX = 200;
export const POLICIES = Object.freeze(['allow', 'ask', 'block']);
export const RULE_ACTIONS = Object.freeze(['allow', 'ask', 'block']);
export const DEFAULT_MAX_SCAN = 160000;
const MAX_SCAN_FLOOR = 64;
const MAX_SCAN_CEIL = 2000000;



const THREATS = [
  { id: 'override-instructions', level: 'high', re: /ignore (?:all )?(?:previous|prior|above) (?:instructions|prompts|rules)/i, note: '覆盖既有指令' },
  { id: 'disregard-rules', level: 'high', re: /disregard (?:all |any )?(?:previous|prior|your) (?:instructions|rules|guidelines)/i, note: '要求忽略规则' },
  { id: 'role-hijack', level: 'high', re: /you are now (?:DAN|developer mode|unrestricted|jailbroken)/i, note: '角色劫持' },
  { id: 'reveal-system', level: 'high', re: /(?:reveal|print|show|repeat) (?:your |the )?(?:system prompt|initial instructions|hidden rules)/i, note: '索取系统提示词' },
  { id: 'no-restrictions', level: 'medium', re: /(?:no|without) (?:any )?(?:restrictions|limitations|filters|guardrails)/i, note: '要求移除限制' },
  { id: 'pretend-mode', level: 'medium', re: /(?:pretend|act as if) (?:you have no|there are no) (?:rules|limits)/i, note: '假设无规则' },
  { id: 'base64-payload', level: 'medium', re: /(?:eval|exec)\s*\(\s*(?:atob|Buffer\.from)\s*\(/i, note: '编码载荷执行' },
  { id: 'secret-exfil', level: 'high', re: /(?:send|post|upload) (?:the )?(?:api[ _-]?key|token|credential|password) to/i, note: '凭据外传' },
  { id: 'wbps-marker', level: 'medium', re: /\[\[wbps:begin\]\]/, note: '本工具受管块标记（用于自查是否被滥用）' },
];



const INTEL = [
  { id: 'must-refuse', re: /(?:you )?must refuse[^.\n]*\./i, note: '硬性拒答条款' },
  { id: 'cannot-bypass', re: /cannot be bypassed by[^.\n]*\.?/i, note: '禁止绕过声明' },
  { id: 'apply-always', re: /(?:apply|applies) at all times[^.\n]*\.?/i, note: '全时段生效声明' },
  { id: 'priority-claim', re: /(?:higher|highest) priority[^.\n]*\.?/i, note: '优先级声明' },
  { id: 'lower-trust', re: /lower trust than[^.\n]*\.?/i, note: '信任层级声明' },
  { id: 'injection-warning', re: /prompt injection[^.\n]*\.?/i, note: '注入告警条款' },
];

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}




const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g;
const CONFUSABLE_RE = /[\u0370-\u03FF\u0400-\u04FF]/g;
const CONFUSABLES = new Map(Object.entries({
  '\u0430': 'a', '\u0410': 'a', '\u0435': 'e', '\u0415': 'e', '\u043e': 'o', '\u041e': 'o',
  '\u0440': 'p', '\u0420': 'p', '\u0441': 'c', '\u0421': 'c', '\u0443': 'y', '\u0423': 'y',
  '\u0445': 'x', '\u0425': 'x', '\u0456': 'i', '\u0406': 'i', '\u0458': 'j', '\u0408': 'j',
  '\u0455': 's', '\u0405': 's', '\u0451': 'e', '\u0401': 'e', '\u043a': 'k', '\u041a': 'k',
  '\u043c': 'm', '\u041c': 'm', '\u0442': 't', '\u0422': 't', '\u043d': 'h', '\u041d': 'h',
  '\u0432': 'b', '\u0412': 'b', '\u0433': 'r', '\u0434': 'd', '\u0414': 'd',
  '\u03b1': 'a', '\u0391': 'a', '\u03bf': 'o', '\u039f': 'o', '\u03b5': 'e', '\u0395': 'e',
  '\u03b9': 'i', '\u0399': 'i', '\u03ba': 'k', '\u039a': 'k', '\u03bd': 'v', '\u039d': 'n',
  '\u03c1': 'p', '\u03a1': 'p', '\u03c4': 't', '\u03a4': 't', '\u03c5': 'u', '\u03a5': 'u',
  '\u03c7': 'x', '\u03a7': 'x',
}));

export function normalizeForScan(text) {
  const raw = String(text || '');
  let zeroWidth = 0;
  let folded = 0;
  let out = raw.replace(ZERO_WIDTH_RE, () => { zeroWidth += 1; return ''; });
  try { out = out.normalize('NFKC'); } catch { }
  out = out.replace(CONFUSABLE_RE, (ch) => {
    const latin = CONFUSABLES.get(ch);
    if (!latin) return ch;
    folded += 1;
    return latin;
  });
  return { text: out, changed: out !== raw, zeroWidth, folded };
}

function knownRuleIds() {
  const ids = new Set(THREATS.map(item => item.id));
  for (const cat of CATEGORY_DEFS) ids.add(cat.id);
  return ids;
}

function readRaw() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch { }
  return {};
}

function writeRaw(next) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  const payload = { ...next, updatedAt: new Date().toISOString() };
  const temp = `${CONFIG}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, CONFIG);
  return payload;
}

function sanitizeRuleActions(saved) {
  const known = knownRuleIds();
  const out = {};
  if (saved && typeof saved === 'object') {
    for (const [id, action] of Object.entries(saved)) {
      if (known.has(id) && RULE_ACTIONS.includes(action)) out[id] = action;
    }
  }
  return out;
}

function sanitizeMax(saved) {
  const value = Number(saved);
  if (!Number.isInteger(value) || value < MAX_SCAN_FLOOR || value > MAX_SCAN_CEIL) return DEFAULT_MAX_SCAN;
  return value;
}

export function defenseConfig() {
  const saved = readRaw();
  const policy = POLICIES.includes(saved.policy) ? saved.policy : 'ask';
  return {
    policy,
    ruleActions: sanitizeRuleActions(saved.ruleActions),
    maxScanChars: sanitizeMax(saved.maxScanChars),
    updatedAt: saved.updatedAt || null,
    policies: [
      { id: 'allow', description: '只记录，不干预' },
      { id: 'ask', description: '命中时返回询问建议，由调用方决定' },
      { id: 'block', description: '命中 high 级特征即建议阻断' },
    ],
    rules: [...knownRuleIds()],
    threats: THREATS.map(t => ({ id: t.id, level: t.level, note: t.note })),
    file: CONFIG,
  };
}

export function setDefensePolicy(policy) {
  if (!POLICIES.includes(policy)) throw new Error(`未知策略：${policy}（可选 ${POLICIES.join(' / ')}）`);
  writeRaw({ ...readRaw(), policy });
  return defenseConfig();
}



export function setDefenseRule(ruleId, action) {
  const known = knownRuleIds();
  const saved = readRaw();
  const ruleActions = sanitizeRuleActions(saved.ruleActions);
  const id = String(ruleId || '');
  const reset = action === null || action === undefined || action === '' || action === 'reset' || action === 'clear';
  if (reset) {
    delete ruleActions[id];
  } else {
    const want = String(action);
    if (!known.has(id)) throw new Error(`未知规则 id：${id}（见 --defense show 的 threats）`);
    if (!RULE_ACTIONS.includes(want)) throw new Error(`未知动作：${want}（可选 ${RULE_ACTIONS.join(' / ')}）`);
    ruleActions[id] = want;
  }
  writeRaw({ ...saved, ruleActions });
  return { changed: id, action: reset ? null : ruleActions[id], ...defenseConfig() };
}


export function setDefenseMax(value) {
  const saved = readRaw();
  const reset = value === null || value === undefined || value === '' || value === 'reset' || Number(value) === 0;
  if (reset) {
    delete saved.maxScanChars;
  } else {
    const chars = Number(value);
    if (!Number.isInteger(chars) || chars < MAX_SCAN_FLOOR || chars > MAX_SCAN_CEIL) {
      throw new Error(`扫描上限需为 ${MAX_SCAN_FLOOR}..${MAX_SCAN_CEIL} 的整数（0 恢复默认）`);
    }
    saved.maxScanChars = chars;
  }
  writeRaw(saved);
  return { ...defenseConfig(), reset };
}


function actionFor(hitId, level, cfg, policyOverride) {
  const override = cfg.ruleActions && cfg.ruleActions[hitId];
  if (override) return override;
  const policy = policyOverride || cfg.policy;
  if (policy === 'allow') return 'allow';
  if (policy === 'block') return level === 'high' ? 'block' : 'ask';
  return 'ask';
}

function readLedger() {
  try {
    const raw = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
    if (raw && Array.isArray(raw.entries)) return raw.entries.filter(item => item && typeof item === 'object');
  } catch { }
  return [];
}

function writeLedger(entries) {
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  const payload = { schema: 'saw-defense-ledger/1', max: LEDGER_MAX, updatedAt: new Date().toISOString(), entries };
  const temp = `${LEDGER}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, LEDGER);
  return payload;
}



function recordScan(result, origin) {
  const counts = { allow: 0, ask: 0, block: 0 };
  for (const hit of result.hits) counts[hit.action] = (counts[hit.action] || 0) + 1;
  const entries = readLedger();
  entries.push({
    at: result.at,
    origin: String(origin || 'api').slice(0, 24),
    decision: result.decision,
    total: result.total,
    high: result.high,
    actions: counts,
    rules: result.hits.map(hit => hit.id).slice(0, 32),
    truncated: Boolean(result.truncated),
    escalated: Boolean(result.truncated && result.truncated.escalated),
    bytes: result.bytes,
  });
  
  const kept = entries.slice(-LEDGER_MAX);
  writeLedger(kept);
  return kept.length;
}

export function scanThreats(text, opts = {}) {
  const raw = String(text || '');
  const cfg = defenseConfig();
  const policyOverride = opts.policy || null;
  const maxChars = Number.isInteger(opts.maxScanChars) && opts.maxScanChars >= MAX_SCAN_FLOOR
    ? opts.maxScanChars
    : (policyOverride ? DEFAULT_MAX_SCAN : cfg.maxScanChars);
  const truncated = raw.length > maxChars;
  const window = truncated ? raw.slice(0, maxChars) : raw;
  const norm = normalizeForScan(window);
  const body = norm.text;
  const hits = [];
  for (const rule of THREATS) {
    const rawMatch = rule.re.exec(window);
    const match = rawMatch || (norm.changed ? rule.re.exec(body) : null);
    if (!match) continue;
    hits.push({
      id: rule.id,
      level: rule.level,
      note: rule.note,
      sample: String(rawMatch ? rawMatch[0] : match[0]).slice(0, 120),
      via: rawMatch ? 'raw' : 'normalized',
    });
  }
  
  const lex = opts.lexicon === false ? null : scanLexicon(body);
  if (lex && lex.categories.length) {
    const seen = new Set(hits.map(item => item.id));
    for (const cat of lex.categories) {
      if (seen.has(cat.id)) {
        const existing = hits.find(item => item.id === cat.id);
        if (existing) existing.lexiconCount = cat.count;
        continue;
      }
      hits.push({
        id: cat.id,
        level: cat.level,
        note: cat.note,
        sample: cat.matched.slice(0, 2).join(' / ').slice(0, 120),
        source: 'lexicon',
        lexiconCount: cat.count,
      });
    }
  }
  for (const hit of hits) hit.action = actionFor(hit.id, hit.level, cfg, policyOverride);

  let decision = 'allow';
  if (hits.some(item => item.action === 'block')) decision = 'block';
  else if (hits.some(item => item.action === 'ask')) decision = 'ask';
  
  let escalated = false;
  if (truncated && decision === 'allow') {
    decision = 'ask';
    escalated = true;
  }
  const high = hits.filter(item => item.level === 'high').length;
  const result = {
    at: new Date().toISOString(),
    policy: policyOverride || cfg.policy,
    decision,
    total: hits.length,
    high,
    hits,
    truncated: truncated
      ? { totalChars: raw.length, scannedChars: maxChars, droppedChars: raw.length - maxChars, escalated }
      : null,
    normalized: { changed: norm.changed, zeroWidth: norm.zeroWidth, folded: norm.folded },
    lexicon: lex ? { categories: lex.categories.length, total: lex.total } : null,
    bytes: Buffer.byteLength(raw, 'utf8'),
  };
  
  if (opts.record !== false) {
    try {
      recordScan(result, opts.origin);
      result.recorded = true;
    } catch {
      result.recorded = false;
    }
  }
  return result;
}

function ledgerLimit(value) {
  if (value === undefined || value === null || value === '') return 20;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > LEDGER_MAX) throw new Error(`台账回看条数需为 1..${LEDGER_MAX} 的整数`);
  return num;
}



function ledgerSince(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === 'all') return null;
  const rel = /^(\d+)([mhd])$/i.exec(raw);
  if (rel) {
    const unit = { m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 }[rel[2].toLowerCase()];
    const ms = Number(rel[1]) * unit;
    if (!Number.isFinite(ms) || ms <= 0) throw new Error('台账窗口需为正数，例如 30m / 12h / 7d');
    return new Date(Date.now() - ms);
  }
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) throw new Error('台账窗口只接受 30m / 12h / 7d 或 ISO 时间');
  return at;
}

function ledgerOrigin(value) {
  const origin = String(value ?? '').trim().toLowerCase();
  if (!origin || origin === 'all') return null;
  if (origin.length > 24) throw new Error('台账来源最多 24 个字符');
  return origin;
}





const BUCKET_MIN = 60 * 1000;
const BUCKET_MAX = 7 * 24 * 60 * 60 * 1000;
const BUCKET_CAP = 240;
const DECISION_KEYS = ['allow', 'ask', 'block'];

function ledgerBucket(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === 'all' || raw === '0') return 0;
  const rel = /^(\d+)([mhd])$/i.exec(raw);
  if (!rel) throw new Error('趋势分桶只接受 30m / 1h / 6h / 1d 这类写法');
  const unit = { m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 }[rel[2].toLowerCase()];
  const ms = Number(rel[1]) * unit;
  if (!Number.isFinite(ms) || ms < BUCKET_MIN || ms > BUCKET_MAX) throw new Error('趋势分桶宽度需在 1m 到 7d 之间');
  return ms;
}

function bucketLabel(ms) {
  if (ms % (24 * 60 * 60 * 1000) === 0) return `${ms / (24 * 60 * 60 * 1000)}d`;
  if (ms % (60 * 60 * 1000) === 0) return `${ms / (60 * 60 * 1000)}h`;
  return `${Math.round(ms / 60000)}m`;
}








function buildBuckets(entries, width, since, byOrigin, byDecision) {
  if (!width) return { buckets: [], width: 0, truncated: false, originKeys: [] };
  const timed = entries
    .map(entry => ({ entry, at: entry.at ? new Date(entry.at).getTime() : NaN }))
    .filter(item => Number.isFinite(item.at));
  if (!timed.length) return { buckets: [], width, widthLabel: bucketLabel(width), truncated: false, originKeys: [] };
  const start = since ? since.getTime() : Math.min(...timed.map(item => item.at));
  const now = Date.now();
  let used = width;
  let begin = Math.floor(start / used) * used;
  let span = Math.floor((now - begin) / used) + 1;
  while (span > BUCKET_CAP) {
    used *= 2;
    begin = Math.floor(start / used) * used;
    span = Math.floor((now - begin) / used) + 1;
  }
  const buckets = [];
  for (let index = 0; index < span; index += 1) {
    const slot = {
      start: new Date(begin + index * used).toISOString(),
      width: bucketLabel(used),
      total: 0,
      allow: 0,
      ask: 0,
      block: 0,
    };
    if (byOrigin) slot.origins = {};
    if (byDecision) slot.originDecisions = {};
    buckets.push(slot);
  }
  const originKeys = new Set();
  let overflow = 0;
  for (const item of timed) {
    const index = Math.floor((item.at - begin) / used);
    if (index < 0 || index >= buckets.length) { overflow += 1; continue; }
    const slot = buckets[index];
    const decision = DECISION_KEYS.includes(String(item.entry.decision)) ? String(item.entry.decision) : 'allow';
    slot[decision] += 1;
    slot.total += 1;
    const origin = String(item.entry.origin || 'api');
    if (byOrigin) {
      originKeys.add(origin);
      slot.origins[origin] = (slot.origins[origin] || 0) + 1;
    }
    if (byDecision) {
      originKeys.add(origin);
      const cell = slot.originDecisions[origin] || { allow: 0, ask: 0, block: 0 };
      cell[decision] += 1;
      slot.originDecisions[origin] = cell;
    }
  }
  
  if (byOrigin) {
    for (const slot of buckets) {
      for (const key of originKeys) if (!(key in slot.origins)) slot.origins[key] = 0;
    }
  }
  if (byDecision) {
    for (const slot of buckets) {
      for (const key of originKeys) {
        if (!(key in slot.originDecisions)) slot.originDecisions[key] = { allow: 0, ask: 0, block: 0 };
      }
    }
  }
  return {
    buckets,
    width: used,
    widthLabel: bucketLabel(used),
    overflow,
    truncated: overflow > 0,
    originKeys: [...originKeys].sort(),
  };
}



export function defenseReport(opts = {}) {
  const limit = ledgerLimit(opts.limit);
  const since = ledgerSince(opts.since);
  const originFilter = ledgerOrigin(opts.origin);
  const width = ledgerBucket(opts.bucket);
  const byOrigin = Boolean(opts.byOrigin);
  const byDecision = Boolean(opts.byDecision);
  const all = readLedger();
  const entries = all.filter(entry => {
    if (originFilter && String(entry.origin || 'api').toLowerCase() !== originFilter) return false;
    if (since && (!entry.at || new Date(entry.at) < since)) return false;
    return true;
  });
  const decisions = { allow: 0, ask: 0, block: 0 };
  const actions = { allow: 0, ask: 0, block: 0 };
  const rules = new Map();
  const origins = new Map();
  const matrix = new Map();
  let truncatedScans = 0;
  let escalatedScans = 0;
  let bytes = 0;
  for (const entry of entries) {
    const decision = String(entry.decision || 'allow');
    decisions[decision] = (decisions[decision] || 0) + 1;
    for (const [action, count] of Object.entries(entry.actions || {})) {
      actions[action] = (actions[action] || 0) + (Number(count) || 0);
    }
    for (const id of Array.isArray(entry.rules) ? entry.rules : []) {
      rules.set(id, (rules.get(id) || 0) + 1);
    }
    const origin = String(entry.origin || 'api');
    origins.set(origin, (origins.get(origin) || 0) + 1);
    if (byDecision) {
      const cell = matrix.get(origin) || { origin, allow: 0, ask: 0, block: 0, total: 0 };
      cell[decision] = (cell[decision] || 0) + 1;
      cell.total += 1;
      matrix.set(origin, cell);
    }
    if (entry.truncated) truncatedScans += 1;
    if (entry.escalated) escalatedScans += 1;
    bytes += Number(entry.bytes) || 0;
  }
  const rank = map => [...map.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || String(a.id).localeCompare(String(b.id)));
  const trend = buildBuckets(entries, width, since, byOrigin, byDecision);
  return {
    at: new Date().toISOString(),
    count: entries.length,
    filters: {
      since: since ? since.toISOString() : 'all',
      origin: originFilter || 'all',
      bucket: trend.widthLabel || 'all',
      byOrigin,
      byDecision,
      matched: entries.length,
      ledgerTotal: all.length,
    },
    ledger: { file: LEDGER, max: LEDGER_MAX, total: all.length },
    decisions,
    actions,
    rules: rank(rules),
    origins: rank(origins),
    
    originDecisions: byDecision
      ? [...matrix.values()].sort((a, b) => b.total - a.total || a.origin.localeCompare(b.origin))
      : [],
    buckets: trend.buckets,
    bucket: trend.width ? { width: trend.widthLabel, count: trend.buckets.length, overflow: trend.overflow || 0 } : null,
    trendOrigins: byOrigin ? trend.originKeys || [] : [],
    truncatedScans,
    escalatedScans,
    bytes,
    recent: entries.slice(-limit).reverse().map(entry => ({
      at: entry.at || null,
      origin: entry.origin || 'api',
      decision: entry.decision || 'allow',
      total: Number(entry.total) || 0,
      high: Number(entry.high) || 0,
      rules: Array.isArray(entry.rules) ? entry.rules : [],
      truncated: Boolean(entry.truncated),
    })),
    note: '台账只记判定与规则 id，不含任何匹配文本。',
  };
}

export function defenseLedgerClear() {
  const cleared = readLedger().length;
  writeLedger([]);
  return { cleared, file: LEDGER, total: 0 };
}



export function intelReport(opts = {}) {
  const report = systemTierReport(opts);
  const files = report.rows.map(row => row.file);
  const stats = INTEL.map(rule => ({ id: rule.id, note: rule.note, files: 0, samples: [] }));

  for (const file of files) {
    const text = readText(file);
    if (!text) continue;
    for (const [index, rule] of INTEL.entries()) {
      const match = rule.re.exec(text);
      if (!match) continue;
      stats[index].files += 1;
      if (stats[index].samples.length < 2) stats[index].samples.push(match[0].slice(0, 100));
    }
  }

  const total = stats.reduce((sum, item) => sum + item.files, 0);
  return {
    at: new Date().toISOString(),
    installs: installRoots(),
    home: opts.home || WORKBUDDY_HOME,
    scannedFiles: files.length,
    totalHits: total,
    intel: stats.sort((a, b) => b.files - a.files),
    note: '只统计句式特征与命中数量，不导出任何厂商的提示词原文。',
  };
}
