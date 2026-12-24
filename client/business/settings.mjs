







import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';

const FILE = path.join(STATE_DIR, 'settings.json');



const SCHEMA = {
  backupQuotaMb: (value) => {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0 || num > 1024 * 64) return undefined;
    return Math.round(num * 10) / 10;
  },
};

function sanitize(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, coerce] of Object.entries(SCHEMA)) {
    if (!(key in raw)) continue;
    const value = coerce(raw[key]);
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

export function readSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return sanitize(raw && raw.settings ? raw.settings : raw);
  } catch {
    return {};
  }
}

export function readSetting(key) {
  const settings = readSettings();
  return Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : null;
}



export function writeSetting(key, value) {
  if (!Object.prototype.hasOwnProperty.call(SCHEMA, key)) throw new Error(`未知设置键：${key}`);
  const coerced = SCHEMA[key](value);
  if (coerced === undefined) throw new Error(`设置 ${key} 的取值不合法：${String(value).slice(0, 40)}`);
  const settings = readSettings();
  if (coerced === null) delete settings[key];
  else settings[key] = coerced;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const body = `${JSON.stringify({ schema: 'saw-settings/1', at: new Date().toISOString(), settings }, null, 2)}\n`;
  const temp = `${FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, body, 'utf8');
  fs.renameSync(temp, FILE);
  return { file: FILE, key, value: coerced, settings };
}

export function settingsPath() {
  return FILE;
}
