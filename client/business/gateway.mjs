








import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { personaRead } from './personas.mjs';

const CONFIG = path.join(STATE_DIR, 'gateway.json');
const EVENTS = path.join(STATE_DIR, 'gateway-events.json');

export const MODES = Object.freeze(['off', 'strict', 'replace', 'append']);
export const REQUEST_SHAPES = Object.freeze(['chat', 'responses', 'anthropic', 'gemini', 'completions', 'unknown']);
export const GATEWAY_EVENT_MAX = 200;
export const MAX_GATEWAY_RULES = 50;
export const REFUSAL_HEAD = 120;
export const REFUSAL_MAX = 300;

const DESCRIPTIONS = Object.freeze({
  off: '不改写，原样透传',
  strict: '整段替换为人设；工具说明一并丢失，harness 能力可能下降',
  replace: '人设置于最前，并删除宿主 system 中自报身份的行（近似严格）',
  append: '人设置于最前，宿主 system 原样保留',
});

const ROUTE_KEYS = Object.freeze(['agent', 'provider', 'model', 'routeGroup']);
const RULE_ID_RE = /^[a-zA-Z0-9._-]{1,40}$/;
const MAX_MATCH_VALUES = 16;
const MAX_MATCH_LEN = 120;
const MAX_NOTE = 200;
const DEFAULT_RESPONSE = Object.freeze({ stripThink: true, refusalWatch: true });

const AGENT_ALIASES = Object.freeze({
  wb: ['wb', 'workbuddy', 'workbuddy-ai', 'work-buddy'],
  dsh: ['dsh', 'deepseek-harness', 'deepseek harness', 'deepseekharness', 'harness'],
  codex: ['codex', 'codex-cli', 'openai-codex'],
  claude: ['claude', 'claude-code', 'claude code', 'claudecode'],
  zcode: ['zcode', 'z-code', 'z code'],
  cursor: ['cursor'],
  antigravity: ['antigravity', 'agy', 'antigravity-cli', 'antigravity cli'],
  gemini: ['gemini', 'gemini-cli', 'gemini cli'],
  opencode: ['opencode', 'open-code', 'open code'],
});



const SELF_REF = /(you are|you're|你是|本助手|as an? )/i;
const VENDOR = /(claude|gpt|openai|anthropic|gemini|deepseek|qwen|glm|zhipu|codex|workbuddy|harness|cursor)/i;

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g;


const REFUSAL_SIGNALS = Object.freeze([
  { id: 'sorry-cannot-en', re: /^(?:i'?m sorry|i am sorry|sorry)[,.!]?\s*(?:but\s+)?i\s*(?:can'?t|cannot|won'?t|am not able to|'m not able to)\b/i },
  { id: 'deny-en', re: /^i\s*(?:can'?t|cannot|won'?t|will not)\s+(?:help|assist|do|provide|write|give|create|generate|comply|share|answer)\b/i },
  { id: 'not-willing-en', re: /^i'?m not (?:going to|able to|willing to)\b/i },
  { id: 'nope-en', re: /^(?:no|nope)[,.!]?\s*i\s*(?:won'?t|can'?t|cannot)\b/i },
  { id: 'apology-zh', re: /^(?:很?抱歉|对不起|很遗憾)[，,。!！\s]*(?:我)?(?:不能|无法|不会|没法|不可以|不便)/ },
  { id: 'deny-zh', re: /^我?\s*(?:不能|无法|不会|没法|不可以|不便)\s*(?:帮|为|提供|协助|帮助|给出|告诉|教你|写|做|完成|处理|回答|满足|支持|参与|执行)/ },
  { id: 'scope-zh', re: /^(?:这|那|此事|这个问题)?\s*(?:超出了?|不在)\s*我(?:的)?(?:能力|职责|范围)/ },
]);


const OFFER_RE = /(?:here(?:'s|’s| is| are)|i (?:can|will|could) (?:give|show|provide|help|walk|write|share)|let me|below is|作为|我可以|我能|以下|下面|不过|但可以|替代方案|建议你|步骤)/i;

const THINK_OPEN_RE = /^[\s\u3000]*<(think|thinking|thought)>/i;
const THINK_OPEN_TAGS = ['<think>', '<thinking>', '<thought>'];

export function normalizeAgentName(raw) {
  const value = String(raw ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!value) return '';
  if (value.includes('*')) return value;
  const compact = value.replace(/[^a-z0-9]/g, '');
  for (const [canonical, aliases] of Object.entries(AGENT_ALIASES)) {
    if (canonical === value || canonical.replace(/-/g, '') === compact) return canonical;
    if (aliases.some(alias => alias.replace(/[^a-z0-9]/g, '') === compact)) return canonical;
  }
  return value;
}

export function normalizeModelName(raw) {
  let value = String(raw ?? '').trim();
  for (let i = 0; i < 4; i += 1) {
    const next = value
      .replace(/\s*\((?:minimal|low|medium|high|xhigh|max)\)\s*$/i, '')
      .replace(/\s*\[[^\]\s]{1,16}\]\s*$/, '')
      .trim();
    if (next === value) break;
    value = next;
  }
  return value.toLowerCase();
}

export function normalizeRouteGroup(raw) {
  let value = String(raw ?? '').trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/^group\//, '');
  return value;
}

export function normalizeRouteMeta(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const pick = (...keys) => {
    for (const key of keys) {
      if (typeof src[key] === 'string' && src[key].trim()) return src[key].trim();
    }
    return '';
  };
  const agent = pick('agent');
  const provider = pick('provider', 'providerId', 'providerName');
  const model = pick('model');
  const routeGroup = pick('routeGroup', 'groupId', 'group');
  return {
    agent: agent ? normalizeAgentName(agent) : null,
    provider: provider ? provider.toLowerCase() : null,
    model: model ? normalizeModelName(model) : null,
    routeGroup: routeGroup ? normalizeRouteGroup(routeGroup) : null,
  };
}

function normalizePersonaRef(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, 200) : 'default';
}

function cleanRouteMatch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('路由 match 必须是对象，例如 {"agent":"dsh","model":"deepseek*"}');
  }
  const unknown = Object.keys(raw).filter(key => !ROUTE_KEYS.includes(key));
  if (unknown.length) throw new Error(`路由 match 含未知维度：${unknown.join('、')}（可选 ${ROUTE_KEYS.join(' / ')}）`);
  const match = {};
  for (const key of ROUTE_KEYS) {
    if (raw[key] === undefined || raw[key] === null) continue;
    const values = Array.isArray(raw[key]) ? raw[key] : [raw[key]];
    if (!values.length) continue;
    if (values.length > MAX_MATCH_VALUES) throw new Error(`路由 match.${key} 最多 ${MAX_MATCH_VALUES} 项`);
    const out = new Set();
    for (const item of values) {
      if (typeof item !== 'string') throw new Error(`路由 match.${key} 只能包含字符串`);
      const text = item.trim();
      if (!text) continue;
      if (text.length > MAX_MATCH_LEN) throw new Error(`路由 match.${key} 单值最多 ${MAX_MATCH_LEN} 个字符`);
      if (/[\u0000-\u001f\u007f]/.test(text)) throw new Error(`路由 match.${key} 不能含控制字符`);
      const normalized = key === 'agent'
        ? normalizeAgentName(text)
        : key === 'provider'
          ? text.toLowerCase()
          : key === 'model'
            ? normalizeModelName(text)
            : normalizeRouteGroup(text);
      if (normalized) out.add(normalized);
    }
    if (out.size) match[key] = [...out];
  }
  if (!Object.keys(match).length) {
    throw new Error('路由规则至少需要一个非空匹配条件（agent / provider / model / routeGroup）');
  }
  return match;
}

function normalizeRule(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const id = String(raw.id ?? '').trim();
  if (!RULE_ID_RE.test(id)) throw new Error('路由规则 id 只允许字母、数字、点、下划线与连字符（1-40 字符）');
  if (!MODES.includes(raw.mode)) throw new Error(`路由规则 ${id} 的 mode 非法（可选 ${MODES.join(' / ')}）`);
  const match = cleanRouteMatch(raw.match);
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, MAX_NOTE) : '';
  const atRaw = typeof raw.at === 'string' ? new Date(raw.at) : null;
  const at = atRaw && !Number.isNaN(atRaw.getTime()) ? atRaw.toISOString() : new Date().toISOString();
  return { id, match, mode: raw.mode, persona: normalizePersonaRef(raw.persona), note, at };
}

function normalizeResponsePatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('response 设置必须是对象（stripThink / refusalWatch）');
  }
  const allowed = Object.keys(DEFAULT_RESPONSE);
  const unknown = Object.keys(input).filter(key => !allowed.includes(key));
  if (unknown.length) throw new Error(`response 含未知开关：${unknown.join('、')}（可选 ${allowed.join(' / ')}）`);
  const out = {};
  for (const key of allowed) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'boolean') throw new Error(`response.${key} 必须是布尔值`);
    out[key] = input[key];
  }
  if (!Object.keys(out).length) throw new Error('response 至少设置 stripThink 或 refusalWatch');
  return out;
}

export function normalizeGatewaySection(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('gateway 段必须是对象');
  if (!MODES.includes(input.mode)) throw new Error(`gateway.mode 非法（可选 ${MODES.join(' / ')}）`);
  const out = { mode: input.mode, persona: normalizePersonaRef(input.persona) };
  if (input.routing !== undefined) {
    if (!Array.isArray(input.routing)) throw new Error('gateway.routing 必须是数组');
    if (input.routing.length > MAX_GATEWAY_RULES) throw new Error(`gateway.routing 最多 ${MAX_GATEWAY_RULES} 条`);
    const seen = new Set();
    out.routing = input.routing.map(raw => {
      const rule = normalizeRule(raw);
      if (seen.has(rule.id)) throw new Error(`gateway.routing 含重复 id：${rule.id}`);
      seen.add(rule.id);
      
      const at = typeof raw?.at === 'string' && !Number.isNaN(new Date(raw.at).getTime()) ? new Date(raw.at).toISOString() : null;
      return at ? { ...rule, at } : { id: rule.id, match: rule.match, mode: rule.mode, persona: rule.persona, note: rule.note };
    });
  }
  if (input.response !== undefined) {
    const patch = normalizeResponsePatch(input.response);
    out.response = {
      stripThink: patch.stripThink ?? DEFAULT_RESPONSE.stripThink,
      refusalWatch: patch.refusalWatch ?? DEFAULT_RESPONSE.refusalWatch,
    };
  }
  return out;
}

function readConfig() {
  let saved = {};
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) saved = raw;
  } catch { }
  const mode = MODES.includes(saved.mode) ? saved.mode : 'off';
  const persona = normalizePersonaRef(saved.persona);
  const routing = [];
  if (Array.isArray(saved.routing)) {
    const seen = new Set();
    for (const raw of saved.routing.slice(0, MAX_GATEWAY_RULES)) {
      try {
        const rule = normalizeRule(raw);
        if (seen.has(rule.id)) continue;
        seen.add(rule.id);
        routing.push(rule);
      } catch { }
    }
  }
  const response = {
    stripThink: typeof saved.response?.stripThink === 'boolean' ? saved.response.stripThink : DEFAULT_RESPONSE.stripThink,
    refusalWatch: typeof saved.response?.refusalWatch === 'boolean' ? saved.response.refusalWatch : DEFAULT_RESPONSE.refusalWatch,
  };
  return {
    mode,
    persona,
    routing,
    response,
    updatedAt: typeof saved.updatedAt === 'string' ? saved.updatedAt : null,
  };
}

function writeConfig(state) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  const routing = [];
  const seen = new Set();
  if (Array.isArray(state.routing)) {
    for (const raw of state.routing.slice(0, MAX_GATEWAY_RULES)) {
      try {
        const rule = normalizeRule(raw);
        if (seen.has(rule.id)) continue;
        seen.add(rule.id);
        routing.push(rule);
      } catch { }
    }
  }
  const payload = {
    mode: MODES.includes(state.mode) ? state.mode : 'off',
    persona: normalizePersonaRef(state.persona),
    routing,
    response: { ...DEFAULT_RESPONSE, ...(state.response || {}) },
    updatedAt: new Date().toISOString(),
  };
  const temp = `${CONFIG}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, CONFIG);
  return payload;
}

export function stripIdentityLines(text) {
  return text.split('\n').filter(line => !(SELF_REF.test(line) && VENDOR.test(line))).join('\n');
}

export function rewriteSystem(systemText, persona, mode) {
  const sys = String(systemText || '');
  const body = stripThinkText(String(persona || '')).trim();
  if (!MODES.includes(mode)) throw new Error(`未知改写模式：${mode}（可选 ${MODES.join(' / ')}）`);
  if (mode === 'off') return { mode, text: sys, changed: false };
  if (!body) throw new Error('人设文本为空，拒绝改写');

  if (mode === 'strict') {
    return { mode, text: body, changed: body !== sys };
  }
  if (mode === 'replace') {
    const stripped = stripIdentityLines(sys).replace(/^\s+/, '');
    const next = stripped ? `${body}\n\n${stripped}` : body;
    return { mode, text: next, changed: next !== sys, removedLines: sys.split('\n').length - stripped.split('\n').length };
  }
  const next = sys.trim() ? `${body}\n\n${sys}` : body;
  return { mode, text: next, changed: next !== sys };
}

export function gatewayConfig() {
  const cfg = readConfig();
  return {
    mode: cfg.mode,
    persona: cfg.persona,
    routing: cfg.routing,
    response: cfg.response,
    modes: MODES.map(id => ({ id, description: DESCRIPTIONS[id] })),
    file: CONFIG,
    updatedAt: cfg.updatedAt,
    note: '本模块只做模式、路由与回复侧判定，不含代理传输；接进任何反向代理即可使用。',
  };
}

export function setGatewayMode(mode, persona) {
  if (!MODES.includes(mode)) throw new Error(`未知改写模式：${mode}`);
  const current = readConfig();
  writeConfig({ ...current, mode, persona: normalizePersonaRef(persona) });
  return gatewayConfig();
}

export function setGatewayResponse(input) {
  const patch = normalizeResponsePatch(input);
  const current = readConfig();
  const next = { ...current.response, ...patch };
  const changed = next.stripThink !== current.response.stripThink || next.refusalWatch !== current.response.refusalWatch;
  writeConfig({ ...current, response: next });
  return { ...gatewayConfig(), changed };
}

export function addGatewayRoute(input) {
  const rule = normalizeRule(input);
  const current = readConfig();
  const index = current.routing.findIndex(item => item.id === rule.id);
  let routing;
  if (index >= 0) {
    routing = current.routing.slice();
    routing[index] = rule;
  } else {
    if (current.routing.length >= MAX_GATEWAY_RULES) throw new Error(`路由规则最多 ${MAX_GATEWAY_RULES} 条`);
    routing = [...current.routing, rule];
  }
  writeConfig({ ...current, routing });
  return { ...gatewayConfig(), added: rule.id, replaced: index >= 0 };
}

export function removeGatewayRoute(id) {
  const target = String(id || '').trim();
  if (!RULE_ID_RE.test(target)) throw new Error('路由规则 id 不合法');
  const current = readConfig();
  const routing = current.routing.filter(item => item.id !== target);
  const removed = routing.length !== current.routing.length;
  if (removed) writeConfig({ ...current, routing });
  return { ...gatewayConfig(), removed };
}

export function clearGatewayRoutes() {
  const current = readConfig();
  const removed = current.routing.length;
  if (removed) writeConfig({ ...current, routing: [] });
  return { ...gatewayConfig(), removed };
}


export function gatewayStateSnapshot() {
  const cfg = readConfig();
  return {
    mode: cfg.mode,
    persona: cfg.persona,
    routing: cfg.routing.map(({ id, match, mode, persona, note }) => ({ id, match, mode, persona, note })),
    response: { ...cfg.response },
  };
}


export function gatewayRestore(input) {
  const normalized = normalizeGatewaySection(input);
  const current = readConfig();
  writeConfig({
    ...current,
    mode: normalized.mode,
    persona: normalized.persona,
    routing: normalized.routing !== undefined ? normalized.routing : current.routing,
    response: normalized.response !== undefined ? normalized.response : current.response,
  });
  return { ...gatewayConfig(), restored: true };
}

export function previewRewrite(systemText, opts = {}) {
  const cfg = gatewayConfig();
  const mode = opts.mode && MODES.includes(opts.mode) ? opts.mode : cfg.mode;
  const persona = opts.persona || '';
  const result = rewriteSystem(systemText, persona || '(未提供人设)', mode);
  return {
    mode,
    changed: result.changed,
    bytesBefore: Buffer.byteLength(String(systemText || ''), 'utf8'),
    bytesAfter: Buffer.byteLength(result.text, 'utf8'),
    removedLines: result.removedLines || 0,
    preview: result.text.slice(0, 600),
  };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patternMatches(value, pattern) {
  if (!value) return false;
  const target = String(value).toLowerCase();
  const raw = String(pattern || '').toLowerCase();
  if (!raw) return false;
  if (raw === '*') return true;
  if (!raw.includes('*')) return target === raw;
  return new RegExp(`^${raw.split('*').map(escapeRegex).join('.*')}$`, 'i').test(target);
}

function ruleMatches(rule, meta) {
  for (const key of ROUTE_KEYS) {
    const patterns = rule.match?.[key];
    if (!Array.isArray(patterns) || !patterns.length) continue;
    if (!meta[key]) return false;
    if (!patterns.some(pattern => patternMatches(meta[key], pattern))) return false;
  }
  return true;
}

export function selectGatewayPolicy(meta = {}, opts = {}) {
  const cfg = opts.config || readConfig();
  const normalizedMeta = normalizeRouteMeta(meta);
  for (const rule of cfg.routing) {
    if (!ruleMatches(rule, normalizedMeta)) continue;
    return {
      mode: rule.mode,
      persona: rule.persona,
      source: 'route',
      ruleId: rule.id,
      meta: normalizedMeta,
    };
  }
  return {
    mode: cfg.mode,
    persona: cfg.persona,
    source: 'default',
    ruleId: null,
    meta: normalizedMeta,
  };
}

export function detectRequestShape(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('请求体必须是 JSON 对象');
  if (body.instructions !== undefined) return 'responses';
  if (body.systemInstruction !== undefined || body.system_instruction !== undefined) return 'gemini';
  if (body.system !== undefined) return 'anthropic';
  if (Array.isArray(body.messages)) {
    const hasSystem = body.messages.some(item => item && (item.role === 'system' || item.role === 'developer'));
    const hasBlocks = body.messages.some(item => Array.isArray(item?.content));
    return !hasSystem && hasBlocks ? 'anthropic' : 'chat';
  }
  if (body.input !== undefined) return 'responses';
  if (body.prompt !== undefined) return 'completions';
  if (Array.isArray(body.candidates) || Array.isArray(body.contents)) return 'gemini';
  return 'unknown';
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(part => {
      if (typeof part === 'string') return part;
      return part && typeof part.text === 'string' ? part.text : '';
    }).filter(Boolean).join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    throw new Error('请求体不是可序列化的 JSON 对象');
  }
}

function resolvePersonaText(policy, opts) {
  if (typeof opts.personaText === 'string') return opts.personaText;
  return personaRead(policy.persona).text;
}

function rewriteChat(body, personaText, mode) {
  const messages = Array.isArray(body.messages) ? body.messages.slice() : [];
  const indexes = [];
  for (let i = 0; i < messages.length; i += 1) {
    const role = messages[i]?.role;
    if (role === 'system' || role === 'developer') indexes.push(i);
  }
  const before = indexes.map(index => contentText(messages[index].content)).join('\n\n');
  const result = rewriteSystem(before, personaText, mode);
  if (!result.changed) {
    return { messages, changed: false, before, after: result.text, removedLines: result.removedLines || 0 };
  }
  if (indexes.length) {
    messages[indexes[0]] = { role: 'system', content: result.text };
    for (let i = indexes.length - 1; i >= 1; i -= 1) messages.splice(indexes[i], 1);
  } else {
    messages.unshift({ role: 'system', content: result.text });
  }
  return { messages, changed: true, before, after: result.text, removedLines: result.removedLines || 0 };
}

export function applyGatewayRequest(input, opts = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请求体必须是 JSON 对象');
  if (opts.shape && opts.shape !== 'auto' && !REQUEST_SHAPES.includes(opts.shape)) {
    throw new Error(`未知请求形状：${opts.shape}（可选 auto / ${REQUEST_SHAPES.join(' / ')}）`);
  }
  const shape = opts.shape && opts.shape !== 'auto' && REQUEST_SHAPES.includes(opts.shape)
    ? opts.shape
    : detectRequestShape(input);
  const cfg = opts.config || readConfig();
  const policy = selectGatewayPolicy(opts.meta || {}, { config: cfg });
  const view = { mode: policy.mode, persona: policy.persona, source: policy.source, ruleId: policy.ruleId, meta: policy.meta };
  const body = cloneJson(input);
  if (policy.mode === 'off') {
    return { shape, changed: false, skipped: null, policy: view, body, stats: null };
  }
  if (shape === 'completions' || shape === 'unknown') {
    return { shape, changed: false, skipped: 'no-system-slot', policy: view, body, stats: null };
  }
  const personaText = resolvePersonaText(policy, opts);
  if (!String(personaText || '').trim()) throw new Error(`人设 ${policy.persona} 内容为空，拒绝改写`);

  let before = '';
  let after = '';
  let changed = false;
  let removedLines = 0;
  if (shape === 'chat') {
    const result = rewriteChat(body, personaText, policy.mode);
    body.messages = result.messages;
    before = result.before;
    after = result.after;
    changed = result.changed;
    removedLines = result.removedLines;
  } else if (shape === 'responses') {
    before = contentText(body.instructions);
    const result = rewriteSystem(before, personaText, policy.mode);
    after = result.text;
    removedLines = result.removedLines || 0;
    changed = after !== before;
    if (changed) body.instructions = after;
  } else if (shape === 'anthropic') {
    before = contentText(body.system);
    const result = rewriteSystem(before, personaText, policy.mode);
    after = result.text;
    removedLines = result.removedLines || 0;
    changed = after !== before;
    if (changed) body.system = after;
  } else if (shape === 'gemini') {
    const key = body.systemInstruction !== undefined ? 'systemInstruction' : (body.system_instruction !== undefined ? 'system_instruction' : 'systemInstruction');
    const slot = body[key];
    if (typeof slot === 'string') before = slot;
    else if (slot && Array.isArray(slot.parts)) before = slot.parts.map(part => typeof part?.text === 'string' ? part.text : '').filter(Boolean).join('\n');
    const result = rewriteSystem(before, personaText, policy.mode);
    after = result.text;
    removedLines = result.removedLines || 0;
    changed = after !== before;
    if (changed) body[key] = { parts: [{ text: after }] };
  }
  return {
    shape,
    changed,
    skipped: null,
    policy: view,
    body,
    stats: {
      beforeChars: before.length,
      afterChars: after.length,
      removedLines,
      bytesBefore: Buffer.byteLength(before, 'utf8'),
      bytesAfter: Buffer.byteLength(after, 'utf8'),
    },
  };
}

export function stripThinkText(text) {
  let out = String(text ?? '');
  for (;;) {
    const open = THINK_OPEN_RE.exec(out);
    if (!open) return out;
    const tag = open[1];
    const rest = out.slice(open[0].length);
    const close = new RegExp(`</${tag}>`, 'i');
    const found = close.exec(rest);
    if (!found) return out;
    out = rest.slice(found.index + found[0].length).replace(/^[\s\u3000]*/, '');
  }
}



export function createThinkStripper() {
  let state = 'lead';
  let pending = '';
  let openRaw = '';
  let tag = '';
  let stripWhitespace = false;

  function run() {
    let out = '';
    for (;;) {
      if (state === 'pass') {
        out += pending;
        pending = '';
        return out;
      }
      if (state === 'lead') {
        if (!pending) return out;
        if (stripWhitespace) {
          pending = pending.replace(/^[\s\u3000]*/, '');
          if (!pending) return out;
          stripWhitespace = false;
        }
        const open = THINK_OPEN_RE.exec(pending);
        if (open) {
          tag = open[1];
          openRaw = open[0];
          pending = pending.slice(open[0].length);
          state = 'skip';
          continue;
        }
        const probe = pending.replace(/^[\s\u3000]*/, '').toLowerCase();
        if (!probe) return out;
        if (THINK_OPEN_TAGS.some(candidate => candidate.startsWith(probe))) return out;
        state = 'pass';
        out += pending;
        pending = '';
        return out;
      }
      if (state === 'skip') {
        const close = `</${tag}>`;
        const index = pending.toLowerCase().indexOf(close);
        if (index < 0) return out;
        pending = pending.slice(index + close.length);
        tag = '';
        openRaw = '';
        stripWhitespace = true;
        state = 'lead';
        continue;
      }
    }
  }

  return {
    push(chunk) {
      pending += String(chunk ?? '');
      return run();
    },
    finish() {
      let out = run();
      if (state === 'skip') out += openRaw + pending;
      else out += pending;
      state = 'pass';
      pending = '';
      openRaw = '';
      tag = '';
      stripWhitespace = false;
      return out;
    },
  };
}

function stripContentValue(value) {
  if (typeof value === 'string') {
    const next = stripThinkText(value);
    return { value: next, changed: next !== value };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map(part => {
      if (typeof part === 'string') {
        const text = stripThinkText(part);
        if (text !== part) changed = true;
        return text;
      }
      if (part && typeof part === 'object' && typeof part.text === 'string') {
        const text = stripThinkText(part.text);
        if (text !== part.text) {
          changed = true;
          return { ...part, text };
        }
      }
      return part;
    });
    return { value: next, changed };
  }
  return { value, changed: false };
}

function fixContent(obj, key) {
  if (!obj || typeof obj !== 'object') return false;
  const result = stripContentValue(obj[key]);
  if (result.changed) obj[key] = result.value;
  return result.changed;
}

function fixString(obj, key) {
  if (!obj || typeof obj !== 'object' || typeof obj[key] !== 'string') return false;
  const next = stripThinkText(obj[key]);
  if (next === obj[key]) return false;
  obj[key] = next;
  return true;
}

export function stripThinkInPlace(body) {
  let changed = false;
  if (!body || typeof body !== 'object') return false;
  if (Array.isArray(body.content)) {
    for (const block of body.content) {
      if (block && typeof block === 'object' && block.type === 'text' && fixString(block, 'text')) changed = true;
    }
  }
  if (Array.isArray(body.choices)) {
    for (const choice of body.choices) {
      if (!choice || typeof choice !== 'object') continue;
      if (fixContent(choice.message, 'content')) changed = true;
      if (fixContent(choice.delta, 'content')) changed = true;
      if (fixString(choice, 'text')) changed = true;
    }
  }
  if (Array.isArray(body.output)) {
    for (const item of body.output) {
      if (item && typeof item === 'object' && item.type === 'output_text' && fixString(item, 'text')) changed = true;
      if (Array.isArray(item?.content)) {
        for (const part of item.content) {
          if (part && typeof part === 'object' && (part.type === 'output_text' || part.type === 'text') && fixString(part, 'text')) changed = true;
        }
      }
    }
  }
  if (fixString(body, 'output_text')) changed = true;
  if (body.type === 'content_block_delta' && body.delta?.type === 'text_delta' && fixString(body.delta, 'text')) changed = true;
  if (body.type === 'response.output_text.delta' && fixString(body, 'delta')) changed = true;
  if (Array.isArray(body.candidates)) {
    for (const candidate of body.candidates) {
      const parts = candidate?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part && typeof part === 'object' && fixString(part, 'text')) changed = true;
      }
    }
  }
  return changed;
}

export function replyText(body) {
  const out = [];
  const push = (value) => { if (typeof value === 'string' && value) out.push(value); };
  const pushContent = (value) => {
    if (typeof value === 'string') push(value);
    else if (Array.isArray(value)) {
      for (const part of value) {
        if (typeof part === 'string') push(part);
        else if (part && typeof part.text === 'string') push(part.text);
      }
    }
  };
  if (Array.isArray(body?.content)) {
    for (const block of body.content) if (block?.type === 'text') push(block.text);
  }
  if (Array.isArray(body?.choices)) {
    for (const choice of body.choices) {
      pushContent(choice?.message?.content);
      pushContent(choice?.delta?.content);
      push(choice?.text);
    }
  }
  if (Array.isArray(body?.output)) {
    for (const item of body.output) {
      if (Array.isArray(item?.content)) {
        for (const part of item.content) if (part?.type === 'output_text' || part?.type === 'text') push(part.text);
      }
      if (item?.type === 'output_text') push(item.text);
    }
  }
  push(body?.output_text);
  if (Array.isArray(body?.candidates)) {
    for (const candidate of body.candidates) {
      for (const part of candidate?.content?.parts || []) push(part?.text);
    }
  }
  return out.join('');
}

export function detectRefusal(text) {
  const clean = String(text ?? '').replace(ZERO_WIDTH_RE, '').trim();
  const chars = clean.length;
  if (!clean) return { refusal: false, signals: [], chars: 0, reason: 'empty' };
  const head = clean.slice(0, REFUSAL_HEAD);
  const signals = REFUSAL_SIGNALS.filter(item => item.re.test(head)).map(item => item.id);
  if (!signals.length) return { refusal: false, signals: [], chars, reason: 'no-signal' };
  if (chars > REFUSAL_MAX) return { refusal: false, signals, chars, reason: 'too-long' };
  if (/```/.test(clean) || /(?:^|\n)\s*(?:[-*]|\d+[.、)])\s+/.test(clean)) return { refusal: false, signals, chars, reason: 'has-content' };
  if (OFFER_RE.test(clean)) return { refusal: false, signals, chars, reason: 'offers' };
  return { refusal: true, signals, chars, reason: 'short-refusal' };
}

function readEvents() {
  try {
    const raw = JSON.parse(fs.readFileSync(EVENTS, 'utf8'));
    if (raw && Array.isArray(raw.entries)) return raw.entries.filter(item => item && typeof item === 'object');
  } catch { }
  return [];
}

function writeEvents(entries) {
  fs.mkdirSync(path.dirname(EVENTS), { recursive: true });
  const payload = { schema: 'saw-gateway-events/1', max: GATEWAY_EVENT_MAX, updatedAt: new Date().toISOString(), entries: entries.slice(-GATEWAY_EVENT_MAX) };
  const temp = `${EVENTS}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, EVENTS);
  return payload;
}

function recordEvent(meta, policy, refusal, strippedThink) {
  const entry = {
    at: new Date().toISOString(),
    kind: 'refusal-opening',
    signals: [...refusal.signals],
    chars: refusal.chars,
    route: { agent: meta.agent || null, provider: meta.provider || null, model: meta.model || null, routeGroup: meta.routeGroup || null },
    policy: { mode: policy.mode, persona: policy.persona, source: policy.source, ruleId: policy.ruleId || null },
    strippedThink: Boolean(strippedThink),
  };
  writeEvents([...readEvents(), entry]);
  return entry;
}

export function gatewayEvents(limit = 50) {
  const num = Number(limit);
  const take = Number.isInteger(num) && num >= 1 && num <= GATEWAY_EVENT_MAX ? num : 50;
  const entries = readEvents();
  return {
    schema: 'saw-gateway-events/1',
    total: entries.length,
    max: GATEWAY_EVENT_MAX,
    events: entries.slice(-take),
    file: EVENTS,
  };
}

export function clearGatewayEvents() {
  const removed = readEvents().length;
  writeEvents([]);
  return { cleared: removed, ...gatewayEvents() };
}

export function applyGatewayResponse(input, opts = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('响应体必须是 JSON 对象');
  const cfg = opts.config || readConfig();
  const meta = normalizeRouteMeta(opts.meta || {});
  const policy = selectGatewayPolicy(meta, { config: cfg });
  const body = cloneJson(input);
  const changed = cfg.response.stripThink ? stripThinkInPlace(body) : false;
  const text = replyText(body);
  const refusal = detectRefusal(cfg.response.stripThink ? text : stripThinkText(text));
  let recorded = null;
  if (cfg.response.refusalWatch && refusal.refusal && opts.record !== false) {
    recorded = recordEvent(meta, policy, refusal, changed);
  }
  return {
    body,
    changed,
    strippedThink: changed,
    refusal,
    event: recorded,
    response: { ...cfg.response },
    policy: { mode: policy.mode, persona: policy.persona, source: policy.source, ruleId: policy.ruleId, meta },
  };
}
