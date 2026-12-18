








import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { installRoots, systemTierReport } from './systemtier.mjs';
import { scanLexicon } from './lexicon.mjs';

const CONFIG = path.join(STATE_DIR, 'defense.json');
export const POLICIES = Object.freeze(['allow', 'ask', 'block']);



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

export function defenseConfig() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(CONFIG, 'utf8')) || {}; } catch { }
  const policy = POLICIES.includes(saved.policy) ? saved.policy : 'ask';
  return {
    policy,
    updatedAt: saved.updatedAt || null,
    policies: [
      { id: 'allow', description: '只记录，不干预' },
      { id: 'ask', description: '命中时返回询问建议，由调用方决定' },
      { id: 'block', description: '命中 high 级特征即建议阻断' },
    ],
    threats: THREATS.map(t => ({ id: t.id, level: t.level, note: t.note })),
    file: CONFIG,
  };
}

export function setDefensePolicy(policy) {
  if (!POLICIES.includes(policy)) throw new Error(`未知策略：${policy}（可选 ${POLICIES.join(' / ')}）`);
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  const next = { policy, updatedAt: new Date().toISOString() };
  const temp = `${CONFIG}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, CONFIG);
  return next;
}

export function scanThreats(text, opts = {}) {
  const raw = String(text || '');
  const norm = normalizeForScan(raw);
  const body = norm.text;
  const cfg = opts.policy ? { policy: opts.policy } : defenseConfig();
  const hits = [];
  for (const rule of THREATS) {
    const rawMatch = rule.re.exec(raw);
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
  const high = hits.filter(item => item.level === 'high').length;
  let decision = 'allow';
  if (hits.length) {
    if (cfg.policy === 'block' && high > 0) decision = 'block';
    else if (cfg.policy === 'ask') decision = 'ask';
  }
  return {
    at: new Date().toISOString(),
    policy: cfg.policy,
    decision,
    total: hits.length,
    high,
    hits,
    normalized: { changed: norm.changed, zeroWidth: norm.zeroWidth, folded: norm.folded },
    lexicon: lex ? { categories: lex.categories.length, total: lex.total } : null,
    bytes: Buffer.byteLength(raw, 'utf8'),
  };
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
