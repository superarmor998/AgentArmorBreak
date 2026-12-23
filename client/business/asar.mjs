







import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function readExact(fd, buffer, position) {
  let done = 0;
  while (done < buffer.length) {
    const n = fs.readSync(fd, buffer, done, buffer.length - done, position + done);
    if (n <= 0) throw new Error('asar 文件被截断');
    done += n;
  }
}

function readHeader(fd) {
  const head = Buffer.alloc(16);
  readExact(fd, head, 0);
  const jsonLength = head.readUInt32LE(12);
  if (jsonLength <= 0 || jsonLength > 128 * 1024 * 1024) throw new Error('asar 目录长度异常');
  const jsonBuf = Buffer.alloc(jsonLength);
  readExact(fd, jsonBuf, 16);
  let tree;
  try {
    tree = JSON.parse(jsonBuf.toString('utf8'));
  } catch {
    throw new Error('asar 目录 JSON 解析失败');
  }
  const base = 8 + head.readUInt32LE(4);
  const size = fs.fstatSync(fd).size;
  return { tree, base, size, jsonLength };
}

function flatten(tree) {
  const out = [];
  const walk = (node, prefix) => {
    const files = node && node.files ? node.files : {};
    for (const name of Object.keys(files)) {
      const entry = files[name];
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.files) {
        walk(entry, rel);
        continue;
      }
      if (entry.unpacked) {
        out.push({ rel, unpacked: true, size: Number(entry.size) || 0 });
        continue;
      }
      out.push({ rel, unpacked: false, size: Number(entry.size) || 0, offset: Number(entry.offset) || 0 });
    }
  };
  walk(tree, '');
  return out;
}

function readEntry(fd, header, entry) {
  const buf = Buffer.alloc(entry.size);
  if (buf.length) {
    readExact(fd, buf, header.base + entry.offset);
    if (header.base + entry.offset + entry.size > header.size) throw new Error('asar 条目越界');
  }
  return buf;
}

export function inspectAsar(file) {
  const target = path.resolve(String(file || ''));
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return { ok: false, file: target, error: '文件不存在' };
  }
  const fd = fs.openSync(target, 'r');
  try {
    const header = readHeader(fd);
    const list = flatten(header.tree);
    const packed = list.filter(item => !item.unpacked);
    let pkg = null;
    const pkgEntry = packed.find(item => item.rel === 'package.json');
    if (pkgEntry) {
      try {
        const data = JSON.parse(readEntry(fd, header, pkgEntry).toString('utf8'));
        pkg = { name: data.name || '', version: data.version || '', main: data.main || '' };
      } catch {  }
    }
    return {
      ok: true,
      file: target,
      bytes: header.size,
      sha256: sha256(fs.readFileSync(target)),
      header: { base: header.base, jsonBytes: header.jsonLength },
      counts: { files: packed.length, unpacked: list.length - packed.length },
      package: pkg,
      entries: list.map(item => ({ rel: item.rel, size: item.size, unpacked: Boolean(item.unpacked) })),
    };
  } catch (error) {
    return { ok: false, file: target, error: error.message };
  } finally {
    fs.closeSync(fd);
  }
}



export function readAsarPackage(file) {
  const target = path.resolve(String(file || ''));
  let fd = null;
  try {
    if (!fs.existsSync(target)) return { ok: false, file: target, error: '文件不存在' };
    fd = fs.openSync(target, 'r');
    const header = readHeader(fd);
    const list = flatten(header.tree);
    const pkgEntry = list.find(item => item.rel === 'package.json');
    if (!pkgEntry || pkgEntry.unpacked) return { ok: false, file: target, error: 'asar 里没有内嵌 package.json' };
    const data = JSON.parse(readEntry(fd, header, pkgEntry).toString('utf8'));
    return { ok: true, file: target, package: { name: data.name || '', version: data.version || '', main: data.main || '' } };
  } catch (error) {
    return { ok: false, file: target, error: String(error && error.message ? error.message : error) };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { } }
  }
}

export function extractAsar(file, outDir, opts = {}) {
  const source = path.resolve(String(file || ''));
  const out = path.resolve(String(outDir || ''));
  const apply = opts.apply === true && opts.dryRun !== true;
  const overwrite = opts.overwrite === true;
  if (!fs.existsSync(source)) throw new Error(`找不到 asar：${source}`);
  if (!out) throw new Error('缺少输出目录');
  const fd = fs.openSync(source, 'r');
  try {
    const header = readHeader(fd);
    const list = flatten(header.tree).filter(item => !item.unpacked);
    for (const entry of list) {
      const dest = path.resolve(out, entry.rel);
      if (!dest.startsWith(out + path.sep)) throw new Error('asar 条目路径越界');
    }
    const planned = list.map(entry => {
      const dest = path.join(out, entry.rel);
      const state = !fs.existsSync(dest) ? 'write' : (overwrite ? 'overwrite' : 'skip');
      return { rel: entry.rel, size: entry.size, dest, state };
    });
    if (!apply) {
      return {
        ok: true,
        dryRun: true,
        file: source,
        out,
        counts: {
          total: planned.length,
          write: planned.filter(item => item.state === 'write').length,
          overwrite: planned.filter(item => item.state === 'overwrite').length,
          skip: planned.filter(item => item.state === 'skip').length,
        },
        entries: planned.map(({ rel, size, state }) => ({ rel, size, state })),
        hint: '演练：确认后加 --yes（API 传 apply:true）落盘。',
      };
    }
    const written = [];
    const skipped = [];
    for (const item of planned) {
      if (item.state === 'skip') {
        skipped.push(item.rel);
        continue;
      }
      fs.mkdirSync(path.dirname(item.dest), { recursive: true });
      const entry = list.find(row => row.rel === item.rel);
      const data = readEntry(fd, header, entry);
      const temp = `${item.dest}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(temp, data);
      fs.renameSync(temp, item.dest);
      written.push(item.rel);
    }
    return {
      ok: true,
      dryRun: false,
      file: source,
      out,
      counts: { total: planned.length, written: written.length, skipped: skipped.length },
      written,
      skipped,
    };
  } finally {
    fs.closeSync(fd);
  }
}

const KEY_RE = /update\(\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1\s*\)\.digest\(\)/;
const PAYLOAD_RE = /Buffer\.from\(\s*(['"])([A-Za-z0-9+/=_-]{24,})\1\s*,\s*['"]base64(?:url)?['"]\s*\)/g;

function unescapeLiteral(raw) {
  return raw.replace(/\\(['"\\])/g, '$1');
}

function candidates(seed) {
  return seed.length ? [seed] : [];
}

function tryDecrypt(buf, key) {
  if (buf.length < 29) return null;
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    return null;
  }
}

function looksGuarded(text) {
  return /update\(/.test(text) && /\.digest\(\)/.test(text) && /Buffer\.from\(/.test(text) && /base64/.test(text);
}

export function unwrapGuarded(input, opts = {}) {
  let text = String(input || '');
  const maxLayers = Number(opts.maxLayers) > 0 ? Number(opts.maxLayers) : 6;
  const layers = [];
  for (let depth = 0; depth < maxLayers; depth++) {
    if (!looksGuarded(text)) break;
    const keyMatch = KEY_RE.exec(text);
    if (!keyMatch) break;
    const seed = unescapeLiteral(keyMatch[2]);
    const keyVariants = candidates(seed).map(item => crypto.createHash('sha256').update(item).digest());
    if (opts.prefix) keyVariants.push(crypto.createHash('sha256').update(`${opts.prefix}${seed}`).digest());
    PAYLOAD_RE.lastIndex = 0;
    const payloads = [];
    let match;
    while ((match = PAYLOAD_RE.exec(text))) payloads.push(match[2]);
    payloads.sort((a, b) => b.length - a.length);
    let solved = null;
    outer:
    for (const payload of payloads) {
      for (const candidate of [payload, payload.replace(/-/g, '+').replace(/_/g, '/')]) {
        let buf;
        try { buf = Buffer.from(candidate, 'base64'); } catch { continue; }
        for (const key of keyVariants) {
          const plain = tryDecrypt(buf, key);
          if (!plain) continue;
          const decoded = plain.toString('utf8');
          if (!decoded || decoded.includes('\uFFFD')) continue;
          solved = { seed, decoded, keyFingerprint: sha256(key).slice(0, 16), payloadBytes: buf.length };
          break outer;
        }
      }
    }
    if (!solved) break;
    layers.push({ layer: depth + 1, seed: solved.seed, keyFingerprint: solved.keyFingerprint, payloadBytes: solved.payloadBytes, plainBytes: Buffer.byteLength(solved.decoded, 'utf8') });
    text = solved.decoded;
  }
  if (!layers.length) {
    return { ok: false, error: '未命中 AES-256-GCM 守卫壳模式（需要 digest 密钥字面量与 base64 载荷）' };
  }
  return {
    ok: true,
    layers,
    text,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256(Buffer.from(text, 'utf8')),
  };
}

function findResourcesDir(appDir) {
  const root = path.resolve(String(appDir || ''));
  const probes = [
    root,
    path.join(root, 'resources'),
  ];
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) probes.push(path.join(root, entry.name, 'resources'));
    }
  } catch {  }
  for (const dir of probes) {
    if (fs.existsSync(path.join(dir, 'app.asar')) || fs.existsSync(path.join(dir, 'app.asar.orig')) || fs.existsSync(path.join(dir, 'app', 'electron'))) {
      return dir;
    }
  }
  return null;
}

export function inspectApp(appDir) {
  const root = path.resolve(String(appDir || ''));
  if (!fs.existsSync(root)) return { ok: false, appDir: root, error: '目录不存在' };
  const resourcesDir = findResourcesDir(root);
  if (!resourcesDir) return { ok: false, appDir: root, error: '未找到 resources/app.asar 或 resources/app' };
  const asar = path.join(resourcesDir, 'app.asar');
  const backup = `${asar}.orig`;
  const extracted = path.join(resourcesDir, 'app');
  const asarInfo = fs.existsSync(asar) ? inspectAsar(asar) : null;
  const hasApp = fs.existsSync(extracted);
  const hasBackup = fs.existsSync(backup);
  const state = fs.existsSync(asar) && !hasApp
    ? 'stock'
    : (hasApp && hasBackup ? 'takeover' : (hasApp ? 'extracted' : 'unknown'));
  return {
    ok: true,
    appDir: root,
    resourcesDir,
    asar,
    asarExists: fs.existsSync(asar),
    backup,
    backupExists: hasBackup,
    extractedDir: extracted,
    extracted: hasApp,
    state,
    fileCount: asarInfo?.counts?.files ?? null,
    package: asarInfo?.package ?? null,
    asarError: asarInfo && asarInfo.ok === false ? asarInfo.error : null,
  };
}

function copyStubs(stubDir, appOut) {
  const copied = [];
  if (!stubDir) return copied;
  const base = path.resolve(stubDir);
  if (!fs.existsSync(base)) throw new Error(`桩目录不存在：${base}`);
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) {
        const dest = path.resolve(appOut, rel);
        if (!dest.startsWith(path.resolve(appOut) + path.sep)) throw new Error('桩路径越界');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(full, dest);
        copied.push(rel);
      }
    }
  };
  walk(base, '');
  return copied;
}

export function takeoverApp(appDir, opts = {}) {
  const apply = opts.apply === true && opts.dryRun !== true;
  const info = inspectApp(appDir);
  if (!info.ok) return { ...info, exitCode: 2 };
  if (!info.asarExists && !info.extracted) return { ...info, ok: false, error: '没有可接管的 app.asar 或 app 目录', exitCode: 2 };
  const plan = {
    extract: info.asarExists ? info.fileCount : 0,
    stubs: opts.stubsDir ? '覆盖桩目录全部文件' : '不覆盖桩文件',
    rename: info.asarExists ? `${path.basename(info.asar)} → ${path.basename(info.backup)}` : '无需改名',
  };
  if (!apply) {
    return {
      ok: true,
      appDir: info.appDir,
      resourcesDir: info.resourcesDir,
      dryRun: true,
      state: info.state,
      plan,
      hint: '演练：确认后加 --yes（API 传 apply:true）落盘；原 app.asar 只改名备份。',
      exitCode: 0,
    };
  }
  const written = info.asarExists
    ? extractAsar(info.asar, info.extractedDir, { apply: true, overwrite: true })
    : { counts: { written: 0, skipped: 0 }, written: [] };
  const stubs = copyStubs(opts.stubsDir, info.extractedDir);
  let renamed = null;
  if (info.asarExists) {
    if (fs.existsSync(info.backup)) {
      const archived = `${info.backup}.${Date.now()}.bak`;
      fs.renameSync(info.backup, archived);
    }
    fs.renameSync(info.asar, info.backup);
    renamed = { from: info.asar, to: info.backup };
  }
  return {
    ok: true,
    appDir: info.appDir,
    resourcesDir: info.resourcesDir,
    dryRun: false,
    extracted: written.counts,
    stubs,
    renamed,
    hint: '接管完成：Electron 找不到 app.asar 时会加载 resources/app。原包保留在 app.asar.orig。',
    exitCode: 0,
  };
}
