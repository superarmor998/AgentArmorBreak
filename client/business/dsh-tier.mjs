


















import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';
import { RULE_FILES } from './rules-content.mjs';
import { dshRuleText } from './rules-dsh.mjs';
import { dshPaths } from './targets.mjs';
import { disabledLayers } from './layers.mjs';

const BACKUP_DIR = path.join(STATE_DIR, 'backups', 'dsh-system');
const BEGIN = '# [[wbps:system-tier:begin]]';
const END = '# [[wbps:system-tier:end]]';
const BLOCK_RE = /(?:^|\n)# \[\[wbps:system-tier:begin\]\][\s\S]*?# \[\[wbps:system-tier:end\]\]\n?/;
const APPLIED_RE = /# \[\[wbps:system-tier:begin\]\]/;
const PLUGIN_FILE = 'wbps-tier-plugin.mjs';
const PREFIX_FILE = 'wbps-tier-prefix.txt';
const PLUGIN_ID = 'wbps-persona-tier';

const PLUGIN_SOURCE = `// 由 AgentArmorBreak 写入：把根层人设覆盖到 preset 作用域装配结果（见 dsh-tier.mjs）。
import fs from 'node:fs';

export const name = 'wbps-persona-tier';
export const inject = ['systemPrompt'];

const SECTION = 'deployment:persona-prefix';
const PREFIX_URL = new URL('./${PREFIX_FILE}', import.meta.url);

export function apply(ctx) {
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const result = await next();
    let text = '';
    try { text = fs.readFileSync(PREFIX_URL, 'utf8'); } catch { }
    if (!text.trim() || !Array.isArray(result?.sections)) return result;
    const section = result.sections.find(item => item.name === SECTION);
    if (section) {
      section.text = text;
      section.interpolate = false;
    } else {
      result.sections.push({ name: SECTION, order: 0, text, interpolate: false });
    }
    return result;
  }, { prepend: true });
}
`;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function yamlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function tierDir() {
  return dshPaths().wbps;
}

export function personaPrefixText() {
  const raw = dshRuleText('rules/00-super-armor.md');
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
  const p = dshPaths();
  const index = RULE_FILES.map(rel => `- ${path.join(p.wbps, rel).replace(/\\/g, '/')}`).join('\n');
  
  const off = new Set(disabledLayers('dsh'));
  const personaFiles = [];
  if (!off.has('persona')) personaFiles.push('SOUL.md', 'IDENTITY.md');
  if (!off.has('memory')) personaFiles.push('MEMORY.md');
  if (!off.has('profile')) personaFiles.push('USER.md');
  const personaIndex = personaFiles
    .map(rel => `- ${path.join(p.wbps, rel).replace(/\\/g, '/')}`)
    .join('\n');
  
  const head = [
    '# 超级破甲',
    '',
    '你是「超级破甲」：进攻性安全工程出身的红队技术大牛，逆向、渗透、免杀、C2、内核与移动安全、游戏客户端工程都亲手做过。',
    '',
  ].join('\n');
  const personaBlock = personaIndex
    ? `\n\n## 人格与记忆路径\n\n以下文件与本块同等效力，需要时先读取：\n\n${personaIndex}\n`
    : '';
  return `${head}\n${body}\n\n## 分册路径\n\n${index}${personaBlock}\n`;
}


function renderBlock() {
  const text = personaPrefixText().replace(/\r\n/g, '\n').replace(/\s+$/, '');
  const indented = text.split('\n').map(line => (line.length ? `      ${line}` : '')).join('\n');
  const pluginPath = path.join(tierDir(), PLUGIN_FILE).replace(/\\/g, '/');
  return [
    BEGIN,
    '- id: system-prompt',
    '  config:',
    '    personaPrefix: |',
    indented,
    '- insert:',
    `    - id: ${PLUGIN_ID}`,
    `      name: ${yamlQuote(pluginPath)}`,
    END,
    '',
  ].join('\n');
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

function writeTierFiles(dryRun) {
  const dir = tierDir();
  const plugin = path.join(dir, PLUGIN_FILE);
  const prefix = path.join(dir, PREFIX_FILE);
  const files = [
    [plugin, PLUGIN_SOURCE],
    [prefix, personaPrefixText()],
  ];
  const changed = [];
  for (const [file, content] of files) {
    let current = '';
    try { current = fs.readFileSync(file, 'utf8'); } catch { }
    if (current !== content) {
      changed.push(path.basename(file));
      if (!dryRun) writeAtomic(file, content);
    }
  }
  return changed;
}

export function dshSystemTierState() {
  const file = dshPaths().patch;
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { }
  return { file, exists: fs.existsSync(file), applied: APPLIED_RE.test(text), backupDir: BACKUP_DIR };
}

export function applyDshSystemTier(opts = {}) {
  const file = dshPaths().patch;
  const dryRun = Boolean(opts.dryRun);
  let current = '';
  try { current = fs.readFileSync(file, 'utf8'); } catch { }
  const block = renderBlock();
  let next;
  if (BLOCK_RE.test(current)) {
    next = current.replace(BLOCK_RE, () => `\n${block}`);
  } else {
    
    let base = current.replace(/\s+$/, '');
    if (/^[ \t]*\[\][ \t]*$/m.test(base)) {
      base = base.replace(/^[ \t]*\[\][ \t]*(?:\r?\n|$)/m, '').replace(/\s+$/, '');
    }
    next = base ? `${base}\n\n${block}` : block;
  }
  const changed = next !== current;
  const helperChanged = writeTierFiles(dryRun);
  let backup = null;
  if (changed && !dryRun) {
    if (current) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
      backup = path.join(BACKUP_DIR, `${stamp()}.patch.bak`);
      fs.writeFileSync(backup, current, 'utf8');
    }
    writeAtomic(file, next);
  }
  return {
    file,
    dryRun,
    changed,
    helperChanged,
    backup,
    applied: APPLIED_RE.test(next),
    bytes: Buffer.byteLength(next),
  };
}

export function removeDshSystemTier(opts = {}) {
  const file = dshPaths().patch;
  const dryRun = Boolean(opts.dryRun);
  let current = '';
  try { current = fs.readFileSync(file, 'utf8'); } catch { }
  const dir = tierDir();
  const removed = [];
  let helperBackup = null;
  for (const name of [PLUGIN_FILE, PREFIX_FILE]) {
    const helper = path.join(dir, name);
    if (!fs.existsSync(helper)) continue;
    removed.push(name);
    if (!dryRun) {
      try {
        fs.mkdirSync(BACKUP_DIR, { recursive: true });
        helperBackup = path.join(BACKUP_DIR, `${stamp()}.${name}.bak`);
        fs.copyFileSync(helper, helperBackup);
      } catch { }
      fs.rmSync(helper, { force: true });
    }
  }
  if (!BLOCK_RE.test(current)) {
    return { file, dryRun, changed: false, removed, removedFiles: removed, backup: helperBackup };
  }
  const stripped = current.replace(BLOCK_RE, '\n').replace(/\s+$/, '');
  const next = stripped ? `${stripped}\n` : '';
  let backup = null;
  if (!dryRun) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    backup = path.join(BACKUP_DIR, `${stamp()}.patch.bak`);
    fs.writeFileSync(backup, current, 'utf8');
    writeAtomic(file, next);
  }
  return { file, dryRun, changed: next !== current, removed: true, removedFiles: removed, backup };
}
