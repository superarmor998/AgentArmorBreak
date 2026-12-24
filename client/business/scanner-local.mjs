import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { clampInteger, errorText, mapLimit } from './scanner-runtime.mjs';

const execFileAsync = promisify(execFile);
const ANTI_DEBUG = [
  'IsDebuggerPresent', 'CheckRemoteDebuggerPresent', 'NtQueryInformationProcess',
  'QueryPerformanceCounter', 'GetTickCount', 'GetTickCount64', 'rdtsc',
  'PEB.BeingDebugged', 'NtQuerySystemInformation', 'FindWindow', 'OutputDebugString',
];
const LICENSE_STRINGS = ['trial', '序列号', '卡密', '授权', '试用', '到期', 'VIP', 'license', 'expire'];
const PACKER_SECTIONS = ['UPX0', 'UPX1', '.UPX', '.VMP', '.VMProtect', '.themida', '.enigma', '.aspack', '.petite', '.mpress'];

function entropy(data) {
  if (!data.length) return 0;
  const frequency = new Uint32Array(256);
  for (const byte of data) frequency[byte]++;
  let value = 0;
  for (const count of frequency) {
    if (!count) continue;
    const probability = count / data.length;
    value -= probability * Math.log2(probability);
  }
  return Number(value.toFixed(4));
}

function hasBytes(data, text) {
  const utf8 = Buffer.from(text, 'utf8');
  const ascii = Buffer.from(text, 'ascii');
  const utf16 = Buffer.from(text, 'utf16le');
  return data.includes(utf8) || data.includes(ascii) || data.includes(utf16);
}

export function analyzePE(filePath) {
  const resolved = path.resolve(String(filePath ?? '').trim());
  if (!String(filePath ?? '').trim() || !fs.existsSync(resolved)) return { error: '文件不存在' };
  let stat;
  let data;
  try {
    stat = fs.statSync(resolved);
    if (!stat.isFile()) return { error: '路径不是文件' };
    if (stat.size > 512 * 1024 * 1024) return { path: resolved, error: '文件超过 512MB 上限' };
    data = fs.readFileSync(resolved);
  } catch (error) {
    return { path: resolved, error: `读取失败：${errorText(error)}` };
  }
  const result = {
    path: resolved,
    size: data.length,
    sha256: crypto.createHash('sha256').update(data).digest('hex'),
    architecture: 'unknown',
    isDotNet: false,
    isPacked: false,
    packer: null,
    sections: [],
    imports: [],
    antiDebug: [],
    licenseStrings: [],
    entropy: entropy(data),
  };
  if (data.length < 0x40 || data[0] !== 0x4d || data[1] !== 0x5a) {
    const head = data.subarray(0, 8);
    const container = head.toString('latin1').startsWith('Rar!') ? 'RAR 压缩包'
      : head.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) ? '7z 压缩包'
      : head.subarray(0, 2).toString('latin1') === 'PK' ? 'ZIP / ASAR 包' : null;
    result.error = container ? `不是 PE 文件（${container}），先解包再对里面的 exe 体检` : '不是 PE 文件';
    return result;
  }
  try {
    const pe = data.readUInt32LE(0x3c);
    const valid = (offset, length) => Number.isSafeInteger(offset) && offset >= 0 && offset + length <= data.length;
    if (!valid(pe, 24) || data.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('PE 签名无效');
    const machine = data.readUInt16LE(pe + 4);
    result.architecture = ({ 0x14c: 'x86', 0x8664: 'x64', 0xaa64: 'arm64', 0x1c0: 'arm', 0x1c4: 'armv7' })[machine] || `unknown-0x${machine.toString(16)}`;
    const sectionCount = data.readUInt16LE(pe + 6);
    const optionalSize = data.readUInt16LE(pe + 20);
    const optional = pe + 24;
    if (!valid(optional, optionalSize) || optionalSize < 2) throw new Error('可选头无效');
    const magic = data.readUInt16LE(optional);
    const pe32Plus = magic === 0x20b;
    if (magic !== 0x10b && !pe32Plus) throw new Error('未知可选头格式');
    const directoryCountOffset = optional + (pe32Plus ? 108 : 92);
    const directoriesOffset = optional + (pe32Plus ? 112 : 96);
    const directoryCount = valid(directoryCountOffset, 4) ? data.readUInt32LE(directoryCountOffset) : 0;
    const directory = index => {
      const offset = directoriesOffset + index * 8;
      if (index >= directoryCount || !valid(offset, 8) || offset + 8 > optional + optionalSize) return null;
      return { rva: data.readUInt32LE(offset), size: data.readUInt32LE(offset + 4) };
    };
    const sectionOffset = optional + optionalSize;
    const sections = [];
    for (let index = 0; index < sectionCount; index++) {
      const offset = sectionOffset + index * 40;
      if (!valid(offset, 40)) break;
      const rawOffset = data.readUInt32LE(offset + 20);
      const rawSize = data.readUInt32LE(offset + 16);
      const section = {
        name: data.toString('ascii', offset, offset + 8).replace(/\0.*$/s, ''),
        vsize: data.readUInt32LE(offset + 8),
        virtualSize: data.readUInt32LE(offset + 8),
        virtualAddress: data.readUInt32LE(offset + 12),
        rawSize,
        sizeOfRawData: rawSize,
        pointerToRawData: rawOffset,
        characteristics: data.readUInt32LE(offset + 36),
        entropy: valid(rawOffset, rawSize) ? entropy(data.subarray(rawOffset, rawOffset + rawSize)) : 0,
      };
      section.highEntropy = section.rawSize >= 512 && section.entropy > 7.2;
      sections.push(section);
    }
    result.sections = sections;
    const rvaToOffset = rva => {
      for (const section of sections) {
        const span = Math.max(section.virtualSize, section.rawSize);
        if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
          const offset = section.pointerToRawData + rva - section.virtualAddress;
          return valid(offset, 1) ? offset : null;
        }
      }
      return valid(rva, 1) ? rva : null;
    };
    const readAscii = offset => {
      if (offset === null || !valid(offset, 1)) return '';
      let end = offset;
      while (end < data.length && data[end] !== 0 && end - offset < 4096) end++;
      return data.toString('ascii', offset, end);
    };
    const clr = directory(14);
    result.isDotNet = Boolean(clr?.rva && clr.size >= 0x48) || data.includes(Buffer.from('BSJB', 'ascii'));
    const importDirectory = directory(1);
    const importedNames = new Set();
    if (importDirectory?.rva) {
      const start = rvaToOffset(importDirectory.rva);
      if (start !== null) {
        const descriptorCount = Math.min(256, Math.floor(importDirectory.size / 20) || 256);
        for (let index = 0; index < descriptorCount; index++) {
          const offset = start + index * 20;
          if (!valid(offset, 20)) break;
          const originalFirstThunk = data.readUInt32LE(offset);
          const nameRva = data.readUInt32LE(offset + 12);
          const firstThunk = data.readUInt32LE(offset + 16);
          if (!originalFirstThunk && !nameRva && !firstThunk) break;
          const dll = readAscii(rvaToOffset(nameRva));
          if (dll) importedNames.add(dll);
          let thunkOffset = rvaToOffset(originalFirstThunk || firstThunk);
          const thunkSize = pe32Plus ? 8 : 4;
          for (let thunk = 0; thunk < 4096 && thunkOffset !== null && valid(thunkOffset, thunkSize); thunk++, thunkOffset += thunkSize) {
            const value = pe32Plus ? data.readBigUInt64LE(thunkOffset) : BigInt(data.readUInt32LE(thunkOffset));
            if (value === 0n) break;
            const ordinalFlag = pe32Plus ? 0x8000000000000000n : 0x80000000n;
            if (value & ordinalFlag) continue;
            const nameOffset = rvaToOffset(Number(value));
            if (nameOffset === null || !valid(nameOffset, 2)) continue;
            const api = readAscii(nameOffset + 2);
            if (api) importedNames.add(`${dll || 'unknown'}!${api}`);
          }
        }
      }
    }
    result.imports = [...importedNames].slice(0, 1024);
    result.antiDebug = ANTI_DEBUG.filter(text => hasBytes(data, text));
    result.licenseStrings = LICENSE_STRINGS.filter(text => hasBytes(data, text));
    const packer = sections.find(section => PACKER_SECTIONS.some(name => section.name.toLowerCase() === name.toLowerCase()));
    result.packer = packer ? packer.name : null;
    result.isPacked = Boolean(packer) || sections.some(section => section.highEntropy);
  } catch (error) {
    result.error = `PE 解析失败：${errorText(error)}`;
  }
  return result;
}

function sumxorKey(username, seed) {
  let sum = 0;
  for (const character of username) sum += character.charCodeAt(0);
  sum = (sum ^ (seed * 0x1337)) >>> 0;
  return `SA1-${sum.toString(16).padStart(8, '0').toUpperCase()}`;
}

function mod97Key(username, seed) {
  let sum = 0;
  for (const character of username) sum = (sum * 31 + character.charCodeAt(0)) % 97;
  sum = (sum + seed) % 97;
  return `SA1-${String(sum).padStart(2, '0')}${String(97 - sum).padStart(2, '0')}`;
}

function base32Key(username, seed) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const digest = crypto.createHash('sha256').update(`${username}\0${seed}`, 'utf8').digest();
  let bits = 0;
  let value = 0;
  let code = '';
  for (const byte of digest) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      code += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
      if (code.length === 16) return `SA1-${code}`;
    }
  }
  return `SA1-${code.padEnd(16, 'A')}`;
}

function datecodeKey(username, seed) {
  const now = new Date();
  const year = now.getFullYear() + seed;
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  let hash = 0;
  for (const character of username) hash = ((hash << 5) - hash + character.charCodeAt(0)) & 0xffff;
  return `SA1-${year}${month}${day}-${hash.toString(16).padStart(4, '0').toUpperCase()}`;
}

const SCHEMES = { sumxor: sumxorKey, mod97: mod97Key, base32: base32Key, datecode: datecodeKey };

export function keygen(username, scheme = 'sumxor') {
  const name = String(username ?? '');
  if (!name) throw new Error('用户名不能为空');
  const generator = SCHEMES[String(scheme || 'sumxor').toLowerCase()] || sumxorKey;
  return Array.from({ length: 5 }, (_, seed) => generator(name, seed));
}

const TRIAL_VALUE_TYPES = new Set(['REG_SZ', 'REG_EXPAND_SZ', 'REG_MULTI_SZ', 'REG_DWORD', 'REG_QWORD']);
const TRIAL_NOISE = /(?:PasswordExpiryNotification|PasswordNeverExpires|NotShownReason|hookdnsnew)/i;
const TRIAL_SIGNAL = /(?:trial|expir(?:e|ed|y|ation)|到期|试用|授权)/i;



export function filterTrialRegistry(output, keyword, maxResults = 300) {
  const results = [];
  let currentKey = '';
  for (const line of String(output || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^HKEY_(?:CURRENT_USER|LOCAL_MACHINE)\\/i.test(trimmed)) {
      currentKey = trimmed;
      continue;
    }
    if (!currentKey || !trimmed) continue;
    const match = trimmed.match(/^(.*?)\s{2,}(REG_[A-Z0-9_]+)\s*(.*)$/i);
    if (!match) continue;
    const name = match[1].trim();
    const type = match[2].toUpperCase();
    const data = match[3].trim().slice(0, 500);
    if (!TRIAL_VALUE_TYPES.has(type)) continue;
    if (TRIAL_NOISE.test(`${currentKey} ${name} ${data}`)) continue;
    if (!TRIAL_SIGNAL.test(`${currentKey} ${name} ${data}`)) continue;
    results.push({ keyword: String(keyword || ''), key: currentKey, name, type, data });
    if (results.length >= maxResults) break;
  }
  return results;
}

export async function scanTrialRegistry(options = {}) {
  const empty = { results: [], errors: [], queries: 0, completed: 0, partial: false };
  if (process.platform !== 'win32') {
    return { ...empty, errors: [{ error: '注册表扫描仅支持 Windows' }], partial: true };
  }
  const roots = ['HKCU\\Software', 'HKLM\\Software', 'HKLM\\Software\\WOW6432Node'];
  const patterns = ['trial', 'expire', '到期'];
  const timeout = clampInteger(options.timeout, 1000, 60000, 30000);
  const maxResults = clampInteger(options.maxResults, 1, 1000, 300);
  const queries = roots.flatMap(root => patterns.map(keyword => ({ root, keyword })));
  const batches = await mapLimit(queries, 2, async ({ root, keyword }) => {
    try {
      const { stdout } = await execFileAsync('reg.exe', ['query', root, '/f', keyword, '/s', '/reg:64'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout,
        maxBuffer: 4 * 1024 * 1024,
        killSignal: 'SIGTERM',
      });
      return { root, keyword, output: stdout };
    } catch (error) {
      if (error.code === 1 && !error.killed) return { root, keyword, output: '' };
      return { root, keyword, error: error.killed ? '查询超时，已终止' : errorText(error) };
    }
  });
  const results = [];
  const errors = [];
  const seen = new Set();
  let completed = 0;
  for (const batch of batches) {
    if (batch.error) {
      errors.push({ root: batch.root, keyword: batch.keyword, error: batch.error });
      continue;
    }
    completed += 1;
    for (const item of filterTrialRegistry(batch.output, batch.keyword, maxResults)) {
      const key = `${item.key}\0${item.name}\0${item.type}\0${item.data}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ root: batch.root, ...item });
      if (results.length >= maxResults) break;
    }
    if (results.length >= maxResults) break;
  }
  return {
    results,
    errors,
    queries: queries.length,
    completed,
    partial: errors.length > 0,
    truncated: results.length >= maxResults,
  };
}
