






import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { BUILTIN_SKILLS, builtinSkillFiles, skillMarkdown } from './skills-builtin.mjs';
import { STATE_DIR } from './config.mjs';
import { TARGETS, targetById, TARGET_IDS } from './targets.mjs';

const STATE_FILE = path.join(STATE_DIR, 'skills-state.json');
const BACKUP_ROOT = path.join(STATE_DIR, 'backups', 'skills');
const MANIFEST_NAME = '.agentarmor-skills.json';
const MANIFEST_SOURCE = 'AgentArmorBreak/skills';
const SCHEMA = 'agentarmor-skills/1';
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function normalizeNames(only) {
  if (only === undefined || only === null || only === '') return [];
  const raw = Array.isArray(only) ? only : String(only).split(',');
  return [...new Set(raw.map(item => String(item).trim()).filter(Boolean))];
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

let catalogCache = null;
function buildCatalog() {
  const filesByName = builtinSkillFiles();
  const skills = [];
  const map = {};
  for (const meta of BUILTIN_SKILLS) {
    const files = filesByName[meta.name];
    const rels = Object.keys(files).sort();
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    for (const rel of rels) {
      const buf = Buffer.from(files[rel], 'utf8');
      bytes += buf.length;
      hash.update(rel);
      hash.update('\0');
      hash.update(buf);
      hash.update('\0');
    }
    const entry = {
      name: meta.name,
      title: meta.title || meta.name,
      description: meta.description || '',
      files: rels,
      bytes,
      sha256: hash.digest('hex'),
    };
    skills.push(entry);
    map[meta.name] = { ...entry, content: files };
  }
  catalogCache = { skills, map, filesByName };
  return catalogCache;
}

function catalog() {
  return catalogCache || buildCatalog();
}

function catalogMap() {
  return catalog().map;
}

export function skillCatalog() {
  const c = catalog();
  return {
    schema: SCHEMA,
    source: 'AgentArmorBreak 内置技能库',
    count: c.skills.length,
    bytes: c.skills.reduce((sum, item) => sum + item.bytes, 0),
    skills: c.skills.map(item => ({
      name: item.name,
      title: item.title,
      description: item.description,
      files: item.files.length,
      bytes: item.bytes,
      sha256: item.sha256,
    })),
  };
}

export function skillRead(name) {
  const key = String(name || '').trim();
  if (!SKILL_NAME_RE.test(key)) throw new Error('技能名不合法');
  const entry = catalogMap()[key];
  if (!entry) throw new Error(`未知技能：${key}`);
  const text = entry.content['SKILL.md'];
  return {
    ok: true,
    schema: SCHEMA,
    name: key,
    title: entry.title,
    description: entry.description,
    files: entry.files,
    bytes: entry.bytes,
    sha256: entry.sha256,
    skillMd: text,
  };
}

function skillDirOf(target) {
  const dir = typeof target.skillsDir === 'function' ? target.skillsDir() : null;
  if (!dir) {
    const error = new Error(`${target.name} 没有技能库落点（技能库支持：${TARGET_IDS.filter(id => typeof TARGETS[id].skillsDir === 'function' && TARGETS[id].skillsDir()).join(' / ')}）`);
    error.code = 'NO_SKILL_TARGET';
    throw error;
  }
  return path.resolve(dir);
}

function hashDir(dir) {
  const entries = [];
  const walk = (current, base) => {
    let list = [];
    try { list = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const item of list.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, item.name);
      const rel = base ? `${base}/${item.name}` : item.name;
      if (item.isDirectory()) walk(full, rel);
      else if (item.isFile()) entries.push({ rel, full });
    }
  };
  if (!fs.existsSync(dir)) return null;
  walk(dir, '');
  entries.sort((a, b) => a.rel.localeCompare(b.rel));
  const hash = crypto.createHash('sha256');
  for (const item of entries) {
    hash.update(item.rel.replace(/\\/g, '/'));
    hash.update('\0');
    hash.update(fs.readFileSync(item.full));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readState() {
  const raw = readJson(STATE_FILE);
  if (raw && typeof raw === 'object' && raw.targets && typeof raw.targets === 'object') return raw;
  return { targets: {} };
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}

function readManifest(dir) {
  const raw = readJson(path.join(dir, MANIFEST_NAME));
  if (raw && raw.source === MANIFEST_SOURCE && raw.skills && typeof raw.skills === 'object') return raw;
  return null;
}

export function skillTargets() {
  const state = readState();
  return TARGET_IDS.map(id => {
    const target = TARGETS[id];
    let dir = null;
    let supported = false;
    try {
      dir = skillDirOf(target);
      supported = true;
    } catch {  }
    let installed = 0;
    if (supported) {
      const manifest = readManifest(dir);
      installed = manifest ? Object.keys(manifest.skills).length : 0;
    }
    return {
      id,
      name: target.name,
      supported,
      dir,
      exists: Boolean(dir) && fs.existsSync(dir),
      installed: Boolean(state.targets?.[id]),
      installedCount: installed,
    };
  });
}

function inspectFiles(dir, selected) {
  const map = catalogMap();
  const items = [];
  for (const name of selected) {
    const meta = map[name];
    const dest = path.join(dir, name);
    const exists = fs.existsSync(dest);
    let status = 'missing';
    if (exists) status = hashDir(dest) === meta.sha256 ? 'installed' : 'modified';
    items.push({ name, dest, exists, status });
  }
  return items;
}

export function skillState(targetId = 'wb') {
  const target = targetById(targetId);
  const dir = skillDirOf(target);
  const names = catalog().skills.map(item => item.name);
  const files = inspectFiles(dir, names);
  const counts = {
    total: names.length,
    installed: files.filter(item => item.status === 'installed').length,
    modified: files.filter(item => item.status === 'modified').length,
    missing: files.filter(item => item.status === 'missing').length,
  };
  let otherDirs = 0;
  try {
    const known = new Set(names);
    otherDirs = fs.readdirSync(dir, { withFileTypes: true })
      .filter(item => item.isDirectory() && !known.has(item.name))
      .length;
  } catch {  }
  const manifest = readManifest(dir);
  return {
    ok: true,
    target: target.id,
    targetName: target.name,
    dir,
    dirExists: fs.existsSync(dir),
    schema: SCHEMA,
    manifest: fs.existsSync(path.join(dir, MANIFEST_NAME)),
    manifestSource: manifest ? manifest.source : null,
    counts,
    otherDirs,
    files: files.map(item => ({ name: item.name, exists: item.exists, status: item.status })),
    backupDir: path.join(BACKUP_ROOT, target.id),
    hint: counts.missing === 0 && counts.modified === 0
      ? '技能库已完整安装。'
      : `可安装 ${counts.missing} 个；${counts.modified} 个已存在且内容不同（加 --force 备份替换）。`,
  };
}

function writeSkillFiles(dest, content) {
  const base = path.resolve(dest);
  for (const [rel, text] of Object.entries(content)) {
    const file = path.resolve(base, rel);
    if (!file.startsWith(base + path.sep)) throw new Error('技能文件路径越界');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  }
}

function movePath(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.renameSync(src, dst);
  } catch (error) {
    throw new Error(`搬移失败（${error.code || error.message}）：${src} → ${dst}`);
  }
}

function manifestBody(map, at) {
  const skills = {};
  for (const [name, meta] of Object.entries(map)) skills[name] = { sha256: meta.sha256, title: meta.title };
  return { schema: SCHEMA, source: MANIFEST_SOURCE, installedAt: at, skills };
}

export function skillInstall(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const dir = skillDirOf(target);
  const map = catalogMap();
  const apply = opts.apply === true && opts.dryRun !== true;
  const force = Boolean(opts.force);
  const only = normalizeNames(opts.only);
  if (only.length) {
    const unknown = only.filter(name => !map[name]);
    if (unknown.length) throw new Error(`未知技能：${unknown.join('、')}`);
  }
  const selected = only.length ? only : catalog().skills.map(item => item.name);
  const inspected = inspectFiles(dir, selected);
  const conflicts = [];
  const unchanged = [];
  const planned = [];
  for (const item of inspected) {
    if (item.status === 'installed') {
      unchanged.push(item.name);
      continue;
    }
    if (item.status === 'modified' && !force) {
      conflicts.push({ name: item.name, reason: '目录已存在且内容不同（加 --force 先备份再替换）' });
      continue;
    }
    planned.push({ name: item.name, action: item.status === 'modified' ? 'replace' : 'install' });
  }
  const base = {
    ok: conflicts.length === 0,
    action: 'install',
    target: target.id,
    targetName: target.name,
    dir,
    schema: SCHEMA,
    total: selected.length,
    unchanged: unchanged.length,
    wouldInstall: planned.filter(item => item.action === 'install').length,
    wouldReplace: planned.filter(item => item.action === 'replace').length,
    conflicts,
    planned,
    exitCode: conflicts.length ? 1 : 0,
  };
  if (!apply) {
    return {
      ...base,
      dryRun: true,
      hint: '演练：确认后加 --yes（API 传 apply:true）落盘；冲突项不会被覆盖。',
    };
  }

  const at = new Date().toISOString();
  const runStamp = stamp();
  const backupDir = path.join(BACKUP_ROOT, target.id);
  const backups = [];
  fs.mkdirSync(dir, { recursive: true });

  const manifestFile = path.join(dir, MANIFEST_NAME);
  if (fs.existsSync(manifestFile)) {
    const existing = readJson(manifestFile);
    if (!existing || existing.source !== MANIFEST_SOURCE) {
      const bak = path.join(backupDir, `manifest.${runStamp}.json`);
      fs.mkdirSync(backupDir, { recursive: true });
      fs.copyFileSync(manifestFile, bak);
      backups.push(bak);
    }
  }

  const state = readState();
  const prev = state.targets?.[target.id] && state.targets[target.id].dir === dir
    ? (state.targets[target.id].skills || {})
    : {};
  const merged = { ...prev };

  for (const step of planned) {
    const meta = map[step.name];
    const dest = path.join(dir, step.name);
    if (step.action === 'replace') {
      const bak = path.join(backupDir, 'replaced', runStamp, step.name);
      movePath(dest, bak);
      backups.push(bak);
    }
    writeSkillFiles(dest, meta.content);
    merged[step.name] = { sha256: meta.sha256, at };
  }
  for (const name of unchanged) {
    if (!merged[name]) merged[name] = { sha256: map[name].sha256, at };
  }

  const manifest = manifestBody(
    Object.fromEntries(Object.keys(merged).filter(name => map[name]).map(name => [name, map[name]])),
    at,
  );
  const tempManifest = `${manifestFile}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tempManifest, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  fs.renameSync(tempManifest, manifestFile);

  state.targets = state.targets || {};
  state.targets[target.id] = { dir, at, skills: merged };
  writeState(state);

  return {
    ...base,
    dryRun: false,
    installed: planned.filter(item => item.action === 'install').map(item => item.name),
    replaced: planned.filter(item => item.action === 'replace').map(item => item.name),
    unchangedNames: unchanged,
    backups,
    manifest: manifestFile,
    hint: '已写入技能目录并生成清单；客户端重启或新开会话后加载技能。',
  };
}

export function skillUninstall(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const dir = skillDirOf(target);
  const apply = opts.apply === true && opts.dryRun !== true;
  const only = normalizeNames(opts.only);
  const state = readState();
  const entry = state.targets?.[target.id];
  let recorded = entry && entry.dir === dir ? Object.keys(entry.skills || {}) : [];
  if (!recorded.length) {
    const manifest = readManifest(dir);
    if (manifest) recorded = Object.keys(manifest.skills).filter(name => mapHas(name));
  }
  function mapHas(name) { return Boolean(catalogMap()[name]); }
  if (only.length) {
    const unknown = only.filter(name => !mapHas(name));
    if (unknown.length) throw new Error(`未知技能：${unknown.join('、')}`);
    recorded = recorded.filter(name => only.includes(name));
  }
  const targets = recorded.filter(name => SKILL_NAME_RE.test(name)).map(name => ({
    name,
    dest: path.join(dir, name),
    exists: fs.existsSync(path.join(dir, name)),
  }));
  const planned = targets.filter(item => item.exists);
  if (!apply) {
    return {
      ok: true,
      action: 'uninstall',
      target: target.id,
      targetName: target.name,
      dir,
      dryRun: true,
      recorded: recorded.length,
      planned: planned.map(item => item.name),
      missing: targets.filter(item => !item.exists).map(item => item.name),
      hint: '演练：确认后加 --yes（API 传 apply:true）把清单内技能目录移入状态目录备份。',
    };
  }
  const runStamp = stamp();
  const removed = [];
  const moved = [];
  for (const item of planned) {
    const dest = path.join(BACKUP_ROOT, target.id, 'removed', runStamp, item.name);
    movePath(item.dest, dest);
    removed.push(item.name);
    moved.push({ name: item.name, backup: dest });
  }
  const remaining = { ...(entry && entry.dir === dir ? entry.skills || {} : {}) };
  for (const name of removed) delete remaining[name];
  for (const name of targets.filter(item => !item.exists).map(item => item.name)) delete remaining[name];

  const manifestFile = path.join(dir, MANIFEST_NAME);
  let manifestMoved = null;
  if (fs.existsSync(manifestFile)) {
    const current = readManifest(dir);
    if (current) {
      const left = Object.keys(current.skills).filter(name => remaining[name]);
      if (!left.length) {
        manifestMoved = path.join(BACKUP_ROOT, target.id, 'removed', runStamp, MANIFEST_NAME);
        movePath(manifestFile, manifestMoved);
      } else {
        const next = manifestBody(
          Object.fromEntries(left.filter(mapHas).map(name => [name, catalogMap()[name]])),
          new Date().toISOString(),
        );
        fs.writeFileSync(manifestFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
      }
    }
  }

  if (Object.keys(remaining).length) state.targets[target.id] = { dir, at: new Date().toISOString(), skills: remaining };
  else delete state.targets[target.id];
  writeState(state);

  return {
    ok: true,
    action: 'uninstall',
    target: target.id,
    targetName: target.name,
    dir,
    dryRun: false,
    recorded: recorded.length,
    removed,
    moved,
    missing: targets.filter(item => !item.exists).map(item => item.name),
    manifestMoved,
    hint: '技能目录已移入状态目录备份，可从 backups/skills 恢复；未登记的目录未触碰。',
  };
}
