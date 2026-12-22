import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { nowSec } from '../shared/crypto.mjs';
import { APP_DIR_NAME, DEFAULT_TARGET, LEGACY_APP_DIR_NAMES } from './config.mjs';
import { sanitizeAuditEntry } from './business/redact.mjs';

export const GUARD_SALT = 'wb-prompt-suite-guard-v1';

let migrateChecked = false;

export function stateDir() {
  
  if (process.env.SAW_STATE_DIR) return path.resolve(process.env.SAW_STATE_DIR);
  if (DEFAULT_TARGET) return path.join(process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')), APP_DIR_NAME);
  if (!migrateChecked) {
    migrateChecked = true;
    migrateLegacyStateDir();
  }
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'));
  return path.join(base, APP_DIR_NAME);
}

export function migrateLegacyStateDir() {
  if (process.env.SAW_SKIP_STATE_MIGRATE === '1') return { migrated: false, reason: 'skipped' };
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'));
  const target = path.join(base, APP_DIR_NAME);
  if (fs.existsSync(target)) return { migrated: false, reason: 'target-exists' };
  for (const legacyName of LEGACY_APP_DIR_NAMES) {
    const source = path.join(base, legacyName);
    if (!fs.existsSync(source)) continue;
    try {
      fs.renameSync(source, target);
      return { migrated: true, from: source, to: target };
    } catch (err) {
      return { migrated: false, reason: `rename-failed: ${err?.code || err?.message || err}`, from: source, to: target };
    }
  }
  return { migrated: false, reason: 'no-legacy' };
}

export const files = {
  guardConfig: () => path.join(stateDir(), 'guard.config.json'),
  guardManifest: () => path.join(stateDir(), 'guard.manifest.json'),
  guardStrikes: () => path.join(stateDir(), 'guard-strikes.json'),
  guardLast: () => path.join(stateDir(), 'guard-last.json'),
  
  guardPlane: () => path.join(stateDir(), 'guard.plane.json'),
  guardLedger: () => path.join(stateDir(), 'guard.ledger.jsonl'),
  locked: () => path.join(stateDir(), 'locked.json'),
  cleanExit: () => path.join(stateDir(), 'clean-exit.json'),
  integrity: () => path.join(stateDir(), 'integrity.json'),
  clock: () => path.join(stateDir(), 'clock.json'),
  mode: () => path.join(stateDir(), 'mode.json'),
  consoleToken: () => path.join(stateDir(), 'console-token.txt'),
  termsAck: () => path.join(stateDir(), 'terms-ack.json'),
  
  launchLog: () => path.join(stateDir(), '启动日志.txt'),
  auditDir: () => path.join(stateDir(), 'audit'),
};

export function ensureStateDir() {
  fs.mkdirSync(stateDir(), { recursive: true });
  return stateDir();
}

export function appendAudit(entry) {
  try {
    const dir = files.auditDir();
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    
    const safe = sanitizeAuditEntry(entry);
    const line = `${JSON.stringify({ at: nowSec(), ...safe })}\n`;
    fs.appendFileSync(path.join(dir, `console-${day}.jsonl`), line, 'utf8');
  } catch { }
}
