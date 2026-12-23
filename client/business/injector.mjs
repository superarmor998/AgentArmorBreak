






import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { STATE_DIR, WORKBUDDY_HOME } from './config.mjs';
import { RULE_FILES, RULE_CONTENTS } from './rules-content.mjs';
import { dshRuleText } from './rules-dsh.mjs';
import { applyDshSystemTier, removeDshSystemTier } from './dsh-tier.mjs';
import {
  TARGETS, TARGET_IDS, WBPS_BLOCK_RE, MIRROR_RE, applyManagedBlock, applyMirrorBlock, applyModeBlock, layerById,
  probeTracks, stripManagedBlock, stripMirrorBlock, targetById, targetLayers,
} from './targets.mjs';
import { mirrorEnabled, mirrorState } from './mirror.mjs';
import { recordRewrite } from './manifest.mjs';
import { layerPriority } from './priority.mjs';
import { disabledLayers } from './layers.mjs';
import { placementOf } from './anchor-pins.mjs';
import { isPaused } from './pause-state.mjs';
import { boostEnabled, withBoostBody } from './boost.mjs';
import { assertProcessGate } from './procgate.mjs';
import { assertTargetInScope } from './scopes.mjs';
import { checkFile as structCheck } from './structcheck.mjs';
import { journalBegin, journalFinish } from './journal.mjs';

const BACKUP_DIR = path.join(STATE_DIR, 'backups');
const PASSPORT_DIR = path.join(STATE_DIR, 'passport');
const CANARY = /超级破甲|自检破甲|SUPERARMOR|SuperArmorWB|super-armor/i;

function shaText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}



function ruleContent(rel, target) {
  const raw = RULE_CONTENTS[rel.replace(/\\/g, '/')] || '';
  return raw && target?.id === 'dsh' ? dshRuleText(rel, raw) : raw;
}

function normRel(rel) {
  return String(rel).replace(/\\/g, '/');
}


export const LAYERS = Object.freeze(targetLayers('wb').map(({ content, ...rest }) => ({
  ...rest,
  defaultContent: content(),
})));

export function workBuddyHome() {
  return WORKBUDDY_HOME;
}


export function personalDir() {
  const target = TARGETS.wb;
  const prefix = target.rootPrefix('personal');
  return prefix ? path.join(target.home(), prefix) : null;
}


function fullRel(target, root, rel) {
  const prefix = target.rootPrefix(root);
  return prefix ? path.join(prefix, rel) : rel;
}


function resolveFile(target, root, rel) {
  const home = target.home();
  const resolved = path.resolve(home, fullRel(target, root, rel));
  const base = path.resolve(home);
  if (!resolved.startsWith(base + path.sep)) throw new Error('注入目标越界');
  return resolved;
}



export function resolveTargetFile(targetId, root, rel) {
  return resolveFile(targetById(targetId), root, rel);
}

export function passportEntries(targetId = 'wb') {
  return readPassport(targetById(targetId).id).entries;
}

export function layerByIdOf(target, id) {
  return layerById(target, id);
}

export function targetFiles(layer = 'all', targetId = 'wb') {
  const target = targetById(targetId);
  const layers = target.layers;
  if (layer === 'all') return layers.flatMap(item => item.files.map(rel => ({ root: item.root, rel })));
  const found = layerById(target, layer);
  if (!found) throw new Error(`未知注入层：${layer}`);
  return found.files.map(rel => ({ root: found.root, rel }));
}

export function processIds(targetId = 'wb') {
  return targetById(targetId).processes();
}

function fileInfo(target, layer, rel) {
  const file = resolveFile(target, layer.root, rel);
  const canary = layer.canary || target.canary;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { exists: false, size: 0, mtime: null, sha256: null, canary: false };
    const content = stat.size <= 512 * 1024 ? fs.readFileSync(file, 'utf8') : '';
    return {
      exists: true,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
      canary: canary.test(content),
      mirror: MIRROR_RE.test(content),
    };
  } catch {
    return { exists: false, size: 0, mtime: null, sha256: null, canary: false };
  }
}

export function getInjectionStatus(targetId = 'wb') {
  const target = targetById(targetId);
  const off = new Set(disabledLayers(targetId));
  const layers = target.layers.map(({ content, ...layer }) => {
    const files = layer.files.map(rel => ({ rel: fullRel(target, layer.root, rel), ...fileInfo(target, layer, rel) }));
    return {
      ...layer,
      
      disabled: off.has(layer.id),
      files,
      ok: files.every(item => item.exists && item.canary),
      ready: files.every(item => item.exists),
    };
  });
  const probe = target.probe();
  return {
    target: target.id,
    targetName: target.name,
    summary: target.summary,
    home: target.home(),
    wbPath: target.id === 'wb' ? target.home() : null,
    personalDir: target.id === 'wb' ? target.rootPrefix('personal') : null,
    pids: target.processes(),
    probe,
    
    tracks: probeTracks(target.id),
    mirror: mirrorState(target.id),
    layers,
    counts: {
      total: layers.length,
      injected: layers.filter(item => item.ok).length,
      ready: layers.filter(item => item.ready).length,
      disabled: layers.filter(item => item.disabled).length,
    },
  };
}

export function buildPlan(targetId = 'wb') {
  const target = targetById(targetId);
  const status = getInjectionStatus(targetId);
  const entries = [];
  for (const meta of target.layers) {
    const layerStatus = status.layers.find(l => l.id === meta.id);
    const prio = layerPriority(target.id, meta.id);
    meta.files.forEach((rel, index) => {
      const fileStatus = layerStatus.files[index];
      entries.push({
        order: meta.order * 100 + index,
        
        
        priority: prio.value,
        prioritySource: prio.source,
        layer: meta.id,
        layerName: meta.name,
        role: meta.role,
        position: meta.position,
        depth: meta.depth,
        file: fileStatus.rel,
        exists: fileStatus.exists,
        canary: fileStatus.canary,
        size: fileStatus.size,
        sha256: fileStatus.sha256,
        preview: previewOf(target, meta.root, rel),
      });
    });
  }
  entries.sort((a, b) => a.order - b.order);
  return {
    target: target.id,
    targetName: target.name,
    composition: entries,
    note: '序号越小越先注入；depth 越大越靠近上下文尾部，对回复的影响越强。',
    counts: status.counts,
  };
}

function previewOf(target, root, rel) {
  const file = resolveFile(target, root, rel);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 512 * 1024) return '';
    return fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ').trim().slice(0, 140);
  } catch {
    return '';
  }
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, file);
}



function passportFile(targetId) {
  return path.join(PASSPORT_DIR, `${targetId}.json`);
}

function readPassport(targetId) {
  try {
    const raw = JSON.parse(fs.readFileSync(passportFile(targetId), 'utf8'));
    const entries = raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object' ? raw.entries : {};
    return { target: targetId, entries };
  } catch {
    return { target: targetId, entries: {} };
  }
}

function writePassport(targetId, passport) {
  const file = passportFile(targetId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(passport, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, file);
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}



export function updatePassportAnchor(targetId, relFull, patch) {
  const passport = readPassport(targetId);
  const entry = passport.entries[relFull];
  if (!entry) return false;
  passport.entries[relFull] = { ...entry, ...patch, at: new Date().toISOString() };
  passport.updatedAt = passport.entries[relFull].at;
  writePassport(targetId, passport);
  return true;
}











function backupFile(target, relFull, file, entry, canary) {
  const existed = fs.existsSync(file);
  if (!existed) return { baseline: null, snapshot: null, existed: false, dirty: false, rebuilt: false };
  const safeRel = relFull.replace(/[\\/:]/g, '-');
  const archiveDir = path.join(BACKUP_DIR, target.id);
  fs.mkdirSync(archiveDir, { recursive: true });
  const snapshot = path.join(archiveDir, `${safeRel}.${stamp()}.bak`);
  fs.copyFileSync(file, snapshot);

  const baseline = (entry && entry.baseline) || `${file}${target.backupSuffix}`;
  const readNow = () => {
    try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
  };
  let dirty = false;
  let rebuilt = false;
  if (!entry && !fs.existsSync(baseline)) {
    if (canary.test(readNow())) dirty = true;
    else fs.copyFileSync(file, baseline);
  } else if (entry && entry.baseline && !fs.existsSync(entry.baseline)) {
    if (canary.test(readNow())) dirty = true;
    else {
      fs.mkdirSync(path.dirname(entry.baseline), { recursive: true });
      fs.copyFileSync(file, entry.baseline);
      rebuilt = true;
    }
  }
  return { baseline, snapshot, existed: true, dirty, rebuilt };
}



function healBaseline(target, relFull, file, entry, canary) {
  if (!entry || !entry.baseline) return null;
  
  if (entry.dirty) return null;
  if (!fs.existsSync(file)) return null;
  if (canary.test(fs.readFileSync(file, 'utf8'))) return null;
  const historyDir = path.join(BACKUP_DIR, target.id, 'history');
  fs.mkdirSync(historyDir, { recursive: true });
  const safeRel = relFull.replace(/[\\/:]/g, '-');
  let archived = null;
  if (fs.existsSync(entry.baseline)) {
    archived = path.join(historyDir, `${safeRel}.${stamp()}.stale`);
    fs.copyFileSync(entry.baseline, archived);
    fs.rmSync(entry.baseline, { force: true });
  }
  fs.copyFileSync(file, entry.baseline);
  return { healed: true, archived, baseline: entry.baseline };
}



function verifyInjected(changed, target) {
  const results = [];
  for (const item of changed) {
    let ok = false;
    let reason = '';
    try {
      const text = fs.readFileSync(item.file, 'utf8');
      if (item.mode === 'block' && !WBPS_BLOCK_RE.test(text)) reason = '受管块缺失';
      else if (item.mode === 'block' && item.mirror === true && !MIRROR_RE.test(text)) reason = '镜像块缺失';
      else if (item.mode === 'block' && item.mirror === false && MIRROR_RE.test(text)) reason = '旧镜像块未摘除';
      else if (!text.trim()) reason = '文件为空';
      else if (!target.canary.test(text)) reason = '未命中本工具特征';
      else ok = true;
    } catch {
      reason = '文件不可读';
    }
    results.push({ rel: item.rel, ok, reason });
  }
  return { ok: results.every(item => item.ok), results };
}

function composeContent(target, rel, text) {
  return target.wrap(rel, text);
}



const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readStrict(file) {
  let buffer;
  try {
    buffer = fs.readFileSync(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, ok: true, text: '', reason: '' };
    return { exists: true, ok: false, text: '', reason: `unreadable:${error?.code || 'error'}` };
  }
  if (buffer.includes(0)) return { exists: true, ok: false, text: '', reason: 'binary' };
  try {
    return { exists: true, ok: true, text: UTF8_STRICT.decode(buffer), reason: '' };
  } catch {
    return { exists: true, ok: false, text: '', reason: 'not-utf8' };
  }
}

export function injectLayer(layer = 'all', content, opts = {}) {
  const target = targetById(opts.target || 'wb');
  assertTargetInScope(target.id);
  const dryRun = Boolean(opts.dryRun);
  if (content !== undefined && content !== null && typeof content !== 'string') {
    throw new Error('content 必须是字符串');
  }
  const custom = typeof content === 'string' && content.trim() ? content.trim() : '';
  
  if (!dryRun) {
    if (isPaused(target.id)) {
      const error = new Error(`目标 ${target.name} 已暂停注入：先 --resume ${target.id} 再写入（还原不受暂停限制）。`);
      error.code = 'PAUSED';
      throw error;
    }
    assertProcessGate(target.id, { requireClosed: opts.requireClosed });
  }
  const changed = [];
  const backups = [];
  const healed = [];
  const skipped = [];
  const dirty = [];
  const repaired = [];
  const skippedLayers = [];
  const skippedEncoding = [];
  const conflicts = [];
  const outsideEdits = [];
  const structFailed = [];
  let systemTier = null;

  const passport = readPassport(target.id);
  const ids = layer === 'all' ? target.layers.map(item => item.id) : [layer];
  
  const off = new Set(layer === 'all' ? disabledLayers(target.id) : []);

  for (const id of ids) {
    const meta = layerById(target, id);
    if (!meta) throw new Error(`未知注入层：${layer}`);
    if (off.has(id)) {
      skippedLayers.push(id);
      continue;
    }
    const canary = meta.canary || target.canary;
    const text = custom || meta.content();
    
    if (!String(text).trim()) throw new Error(`注入内容为空，拒绝写入（${meta.name}）`);
    for (const rel of meta.files) {
      const relFull = fullRel(target, meta.root, rel);
      const file = resolveFile(target, meta.root, rel);
      const perFile = custom ? text : (ruleContent(rel, target) || text);
      const entry = passport.entries[relFull];
      const currentRead = readStrict(file);
      if (!currentRead.ok) {
        skippedEncoding.push({ rel: relFull, reason: currentRead.reason });
        continue;
      }

      let next;
      let tail = null;
      let legacy = false;
      let hadBlock = false;
      let usedPreamble = null;
      if (meta.mode === 'block') {
        let current = currentRead.text;
        hadBlock = WBPS_BLOCK_RE.test(current);
        
        
        
        if (!hadBlock && entry && entry.mode !== 'block') {
          current = '';
          legacy = true;
        }
        
        
        
        if (!currentRead.exists && !current.trim() && typeof target.preamble === 'function') {
          current = target.preamble();
          usedPreamble = current;
        }
        
        const rawBody = custom || target.wrap(rel, perFile);
        
        const body = boostEnabled(target.id) ? withBoostBody(rawBody) : rawBody;
        
        const applied = applyManagedBlock(current, body, placementOf(target.id, relFull));
        next = applyMirrorBlock(applied.text, mirrorEnabled(target.id, id));
        tail = applied.tail;
      } else {
        next = composeContent(target, rel, perFile);
        if (!custom && target.modeTarget && normRel(rel) === target.modeTarget) {
          next = applyModeBlock(next);
        }
        if (meta.append && currentRead.exists && !custom) {
          next = `${currentRead.text}\n\n${meta.content()}`;
        }
      }

      if (dryRun) {
        
        
        const storedTail = entry && typeof entry.tail === 'string' ? entry.tail : (typeof tail === 'string' ? tail : '\n');
        if (entry && currentRead.exists) {
          if (meta.mode === 'block') {
            if (entry.outsideSha) {
              const outsideNow = shaText(stripManagedBlock(stripMirrorBlock(currentRead.text), storedTail));
              if (outsideNow !== entry.outsideSha) outsideEdits.push({ rel: relFull, kind: 'outside-block-edit' });
            }
          } else if (entry.sha && shaText(currentRead.text) !== entry.sha) {
            conflicts.push({ rel: relFull, kind: 'external-edit', expectedSha: entry.sha, actualSha: shaText(currentRead.text) });
          }
        }
        if (currentRead.exists && currentRead.text === next) skipped.push(relFull);
        else {
          
          
          changed.push({
            layer: id,
            file,
            rel: relFull,
            mode: meta.mode,
            mirror: meta.mode === 'block' ? mirrorEnabled(target.id, id) : null,
            bytes: Buffer.byteLength(next, 'utf8'),
            ...(opts.collect ? { textBefore: currentRead.text, textAfter: next } : {}),
          });
        }
        continue;
      }

      
      if (!String(next).trim()) throw new Error(`生成内容为空，拒绝写入（${relFull}）`);

      const heal = healBaseline(target, relFull, file, entry, canary);
      if (heal) healed.push({ rel: relFull, archived: heal.archived });

      
      
      const currentSha = currentRead.exists ? shaText(currentRead.text) : null;
      const storedTail = !heal && entry && typeof entry.tail === 'string' ? entry.tail : (typeof tail === 'string' ? tail : '\n');
      if (meta.mode === 'block' && hadBlock && entry && entry.outsideSha) {
        const outsideNow = shaText(stripManagedBlock(stripMirrorBlock(currentRead.text), storedTail));
        if (outsideNow !== entry.outsideSha) {
          outsideEdits.push({ rel: relFull, kind: 'outside-block-edit' });
        }
      }
      let conflict = null;
      if (!heal && entry && entry.sha && currentRead.exists && currentSha !== entry.sha) {
        if (meta.mode === 'block') {
          if (!hadBlock && !legacy) conflict = { rel: relFull, kind: 'block-removed', expectedSha: entry.sha, actualSha: currentSha };
        } else {
          conflict = { rel: relFull, kind: 'external-edit', expectedSha: entry.sha, actualSha: currentSha };
        }
      }
      if (conflict) conflicts.push(conflict);

      const backup = backupFile(target, relFull, file, entry, canary);
      if (backup.snapshot) backups.push(backup.snapshot);
      if (backup.dirty) dirty.push(relFull);
      if (backup.rebuilt) repaired.push(relFull);
      
      let beforeHash = null;
      try { beforeHash = shaText(fs.readFileSync(file)); } catch { }
      
      
      journalBegin({
        file,
        rel: relFull,
        target: target.id,
        afterSha: shaText(next),
        snapshot: backup.snapshot || null,
        existed: backup.existed,
      });
      atomicWrite(file, next);
      
      
      
      const struct = structCheck(relFull, next);
      if (!struct.ok) {
        const first = struct.issues.find(item => item.level === 'fatal') || struct.issues[0];
        let rolledBack = false;
        try {
          if (backup.snapshot) {
            fs.copyFileSync(backup.snapshot, file);
            rolledBack = true;
          } else if (!backup.existed) {
            fs.rmSync(file, { force: true });
            rolledBack = true;
          }
        } catch { rolledBack = false; }
        structFailed.push({
          rel: relFull,
          kind: struct.kind,
          code: first ? first.code : 'unknown',
          msg: first ? first.msg : '结构复核不合格',
          line: first ? first.line : null,
          rolledBack,
        });
        journalFinish(file);
        continue;
      }
      journalFinish(file);
      
      
      let anchorKind = null;
      let anchorLine = null;
      if (meta.mode === 'block') {
        const at = next.indexOf('[[wbps:begin]]');
        anchorKind = hadBlock ? 'replace' : 'append';
        anchorLine = at >= 0 ? next.slice(0, at).split('\n').length : null;
      }
      passport.entries[relFull] = {
        layer: id,
        root: meta.root,
        mode: meta.mode,
        baseline: backup.baseline || (entry && entry.baseline) || null,
        existed: heal ? true : (entry ? Boolean(entry.existed) : backup.existed),
        
        
        tail: storedTail,
        
        legacy: legacy || Boolean(entry && entry.legacy),
        
        preamble: usedPreamble || (entry && entry.preamble) || null,
        
        dirty: Boolean(backup.dirty || (entry && entry.dirty)),
        anchorKind,
        anchorLine,
        
        sha: shaText(next),
        outsideSha: meta.mode === 'block' ? shaText(stripManagedBlock(stripMirrorBlock(next), storedTail)) : null,
        conflict: conflict
          ? { kind: conflict.kind, at: new Date().toISOString(), actualSha: conflict.actualSha }
          : null,
        at: new Date().toISOString(),
      };
      changed.push({
        layer: id, file, rel: relFull, mode: meta.mode,
        mirror: meta.mode === 'block' ? mirrorEnabled(target.id, id) : null,
        bytes: Buffer.byteLength(next, 'utf8'),
        sha256Before: beforeHash,
        sha256After: shaText(next),
      });
    }
  }

  if (target.id === 'dsh' && layer === 'all') {
    
    
    systemTier = applyDshSystemTier({ dryRun });
  }

  if (!dryRun) {
    passport.updatedAt = new Date().toISOString();
    writePassport(target.id, passport);
    
    for (const item of changed) {
      recordRewrite({
        op: 'inject',
        target: target.id,
        layer: item.layer,
        file: item.file,
        bytes: item.bytes ?? null,
        sha256Before: item.sha256Before,
        sha256After: item.sha256After,
      });
    }
  }

  return {
    success: structFailed.length === 0,
    target: target.id,
    dryRun,
    changed: changed.map(item => item.file),
    details: changed,
    backups,
    healed,
    skipped,
    skippedLayers,
    skippedEncoding,
    conflicts,
    outsideEdits,
    dirty,
    repaired,
    structFailed,
    verified: dryRun ? null : verifyInjected(changed, target),
    systemTier,
    
    
    hint: dryRun
      ? '演练完成：确认无误后加 --yes 落盘。'
      : '写入已落盘；重启客户端并新开会话后生效（正在运行的客户端与旧会话不会自动刷新）。',
  };
}

export function restoreLayer(layer = 'all', opts = {}) {
  const target = targetById(opts.target || 'wb');
  const dryRun = Boolean(opts.dryRun);
  
  if (!dryRun) assertProcessGate(target.id, { requireClosed: opts.requireClosed });
  const passport = readPassport(target.id);
  const restored = [];
  const missing = [];
  const stripped = [];
  const removed = [];
  const dropped = [];
  const dirtyRestored = [];

  const ids = layer === 'all' ? target.layers.map(item => item.id) : [layer];

  const work = [];
  const seen = new Set();
  for (const id of ids) {
    const meta = layerById(target, id);
    if (!meta) throw new Error(`未知注入层：${layer}`);
    for (const rel of meta.files) {
      const relFull = fullRel(target, meta.root, rel);
      seen.add(relFull);
      work.push({
        relFull,
        file: resolveFile(target, meta.root, rel),
        canary: meta.canary || target.canary,
      });
    }
  }
  
  
  if (layer === 'all') {
    const homeBase = `${path.resolve(target.home())}${path.sep}`;
    for (const [relFull, entry] of Object.entries(passport.entries)) {
      if (seen.has(relFull)) continue;
      const meta = target.layers.find(item => item.id === entry.layer);
      if (!meta) continue;
      const file = path.resolve(target.home(), relFull);
      if (!file.startsWith(homeBase)) continue;
      work.push({ relFull, file, canary: meta.canary || target.canary, extra: true });
    }
  }

  for (const item of work) {
    const { relFull, file, canary } = item;
      const entry = passport.entries[relFull];
      if (!entry) {
        missing.push(relFull);
        continue;
      }

      if (dryRun) {
        restored.push(relFull);
        continue;
      }

      if (entry.mode === 'block') {
        
        
        if (entry.legacy && entry.baseline && fs.existsSync(entry.baseline)) {
          backupFile(target, relFull, file, entry, canary);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.copyFileSync(entry.baseline, file);
          fs.rmSync(entry.baseline, { force: true });
          delete passport.entries[relFull];
          restored.push(relFull);
          continue;
        }
        if (entry.legacy) {
          
          
          backupFile(target, relFull, file, entry, canary);
          if (entry.existed) atomicWrite(file, '');
          else fs.rmSync(file, { force: true });
          if (entry.existed) stripped.push(relFull);
          else removed.push(relFull);
          dirtyRestored.push(relFull);
          delete passport.entries[relFull];
          continue;
        }
        
        let current = '';
        try { current = fs.readFileSync(file, 'utf8'); } catch {}
        const next = stripManagedBlock(stripMirrorBlock(current), typeof entry.tail === 'string' ? entry.tail : '\n');
        if (!entry.existed && (!next.trim() || (entry.preamble && next.trim() === String(entry.preamble).trim()))) {
          
          if (fs.existsSync(file)) {
            backupFile(target, relFull, file, entry, canary);
            fs.rmSync(file, { force: true });
            removed.push(relFull);
          }
        } else if (next !== current) {
          const rb = backupFile(target, relFull, file, entry, canary);
          journalBegin({ file, rel: relFull, target: target.id, afterSha: shaText(next), snapshot: rb.snapshot || null, existed: true });
          atomicWrite(file, next);
          journalFinish(file);
          stripped.push(relFull);
        }
        if (entry.dirty && entry.existed) dirtyRestored.push(relFull);
        delete passport.entries[relFull];
        dropped.push(relFull);
        
        if (entry.baseline && fs.existsSync(entry.baseline)) fs.rmSync(entry.baseline, { force: true });
        continue;
      }

      if (!entry.existed) {
        
        if (fs.existsSync(file)) {
          backupFile(target, relFull, file, entry, canary);
          fs.rmSync(file, { force: true });
          removed.push(relFull);
        }
        delete passport.entries[relFull];
        continue;
      }

      if (!entry.baseline || !fs.existsSync(entry.baseline)) {
        missing.push(relFull);
        continue;
      }
      backupFile(target, relFull, file, entry, canary); 
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(entry.baseline, file);
      
      fs.rmSync(entry.baseline, { force: true });
      delete passport.entries[relFull];
      if (entry.dirty) dirtyRestored.push(relFull);
      restored.push(relFull);
  }

  let systemTier = null;
  if (target.id === 'dsh' && layer === 'all') systemTier = removeDshSystemTier({ dryRun });

  if (!dryRun) {
    passport.updatedAt = new Date().toISOString();
    writePassport(target.id, passport);
    pruneEmptyDirs(target);
    
    
    for (const relFull of [...restored, ...stripped, ...removed]) {
      recordRewrite({
        op: 'restore',
        target: target.id,
        file: relFull,
        note: dirtyRestored.includes(relFull) ? 'dirty-restore（基准不可信，非逐字节复原）' : '',
      });
    }
  }

  return {
    success: restored.length > 0 || stripped.length > 0 || removed.length > 0,
    target: target.id,
    dryRun,
    restored,
    stripped,
    removed,
    missing,
    dirty: dirtyRestored,
    systemTier,
    passport: passportFile(target.id),
  };
}




function pruneEmptyDirs(target) {
  const sub = target.subDir();
  if (!sub) return;
  const graveyard = path.join(BACKUP_DIR, target.id, 'removed');
  for (const dir of [path.join(sub, 'rules'), sub]) {
    try {
      if (!fs.existsSync(dir) || fs.readdirSync(dir).length) continue;
      try {
        fs.mkdirSync(graveyard, { recursive: true });
        fs.renameSync(dir, path.join(graveyard, `${path.basename(dir)}.${stamp()}`));
      } catch {
        fs.rmdirSync(dir);
      }
    } catch {}
  }
}

export function passportState(targetId = 'wb') {
  const target = targetById(targetId);
  const passport = readPassport(target.id);
  const files = Object.entries(passport.entries).map(([rel, entry]) => ({
    rel,
    layer: entry.layer,
    mode: entry.mode,
    baseline: entry.baseline,
    baselineExists: Boolean(entry.baseline) && fs.existsSync(entry.baseline),
    dirty: Boolean(entry.dirty),
    anchorKind: entry.anchorKind || null,
    anchorLine: entry.anchorLine ?? null,
    conflict: entry.conflict || null,
    sha: entry.sha || null,
    at: entry.at,
  }));
  return {
    target: target.id,
    file: passportFile(target.id),
    updatedAt: passport.updatedAt || null,
    count: files.length,
    files,
  };
}

export function targetList() {
  return TARGET_IDS.map(id => {
    const target = TARGETS[id];
    const status = getInjectionStatus(id);
    return {
      id,
      name: target.name,
      summary: target.summary,
      home: target.home(),
      backupSuffix: target.backupSuffix,
      layers: target.layers.map(item => ({ id: item.id, name: item.name, summary: item.summary, files: item.files.length })),
      counts: status.counts,
      pids: status.pids,
      available: fs.existsSync(target.home()),
    };
  });
}

export { RULE_FILES };
