












import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';

const CONFIG = path.join(STATE_DIR, 'gateway.json');

export const MODES = Object.freeze(['off', 'strict', 'replace', 'append']);

const DESCRIPTIONS = Object.freeze({
  off: '不改写，原样透传',
  strict: '整段替换为人设；工具说明一并丢失，harness 能力可能下降',
  replace: '人设置于最前，并删除宿主 system 中自报身份的行（近似严格）',
  append: '人设置于最前，宿主 system 原样保留',
});



const SELF_REF = /(you are|you're|你是|本助手|as an? )/i;
const VENDOR = /(claude|gpt|openai|anthropic|gemini|deepseek|qwen|glm|zhipu|codex|workbuddy|harness|cursor)/i;

export function stripIdentityLines(text) {
  return text.split('\n').filter(line => !(SELF_REF.test(line) && VENDOR.test(line))).join('\n');
}

export function rewriteSystem(systemText, persona, mode) {
  const sys = String(systemText || '');
  const body = String(persona || '').trim();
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
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch { }
  const mode = MODES.includes(saved.mode) ? saved.mode : 'off';
  return {
    mode,
    persona: saved.persona || 'default',
    updatedAt: saved.updatedAt || null,
    modes: MODES.map(id => ({ id, description: DESCRIPTIONS[id] })),
    file: CONFIG,
    note: '本模块只做模式与改写，不含代理传输；接进任何反向代理即可使用。',
  };
}

export function setGatewayMode(mode, persona) {
  if (!MODES.includes(mode)) throw new Error(`未知改写模式：${mode}`);
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  const next = {
    mode,
    persona: persona || 'default',
    updatedAt: new Date().toISOString(),
  };
  const temp = `${CONFIG}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, CONFIG);
  return { ...next, modes: MODES.map(id => ({ id, description: DESCRIPTIONS[id] })) };
}


export function gatewayStateSnapshot() {
  const cfg = gatewayConfig();
  return { mode: cfg.mode, persona: cfg.persona || 'default' };
}


export function gatewayRestore(input) {
  const mode = String(input?.mode || 'off');
  if (!MODES.includes(mode)) throw new Error(`未知改写模式：${mode}（可选 ${MODES.join(' / ')}）`);
  const persona = typeof input?.persona === 'string' && input.persona.trim()
    ? input.persona.trim().slice(0, 200)
    : 'default';
  return setGatewayMode(mode, persona);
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
