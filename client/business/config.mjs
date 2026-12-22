

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { stateDir } from '../state.mjs';
import { DEFAULT_TARGET, PRODUCT_TITLE as VARIANT_TITLE } from '../config.mjs';

export { DEFAULT_TARGET };
export const PRODUCT_NAME = DEFAULT_TARGET === 'dsh' ? 'AgentArmorBreak-DSH' : (DEFAULT_TARGET === 'wb' ? 'AgentArmorBreak-WB' : 'AgentArmorBreak');
export const PRODUCT_TITLE = VARIANT_TITLE;



const SOURCE_VERSION = '1.38.0';
function injectedVersion() {
  
  if (typeof __SAW_VERSION__ !== 'undefined') return __SAW_VERSION__;
  return SOURCE_VERSION;
}
export const VERSION = injectedVersion();
export const BUILD_ID = (() => {
  
  if (typeof __SAW_BUILD__ !== 'undefined') return __SAW_BUILD__;
  return 'dev';
})();
export const CHANNEL = 'stable';

export const HOST = '127.0.0.1';
export const PORT = Number(process.env.SAW_PORT) || (DEFAULT_TARGET === 'dsh' ? 7814 : 7813);
export const STATE_DIR = stateDir();
export const WORKBUDDY_HOME = path.resolve(process.env.SAW_WB_HOME || path.join(os.homedir(), '.workbuddy'));

export const STARTED_AT = Date.now();

export const LIMITS = Object.freeze({
  bodyBytes: 256 * 1024,
  events: 200,
  jobs: 80,
  jobConcurrency: 3,
  archiveFiles: 600,
  archiveFileBytes: 4 * 1024 * 1024,
  scannedFileBytes: 1024 * 1024,
  quarantineFileBytes: 16 * 1024 * 1024,
  peFileBytes: 128 * 1024 * 1024,
  rateWindowMs: 60 * 1000,
  rateMax: 300,
  loginRateMax: 12,
  sseHeartbeatMs: 20 * 1000,
});

export const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
});

export const STATIC_ALLOW = new Set(Object.keys(MIME));

for (const dir of [
  STATE_DIR,
  path.join(STATE_DIR, 'quarantine'),
  path.join(STATE_DIR, 'archive'),
  path.join(STATE_DIR, 'backups'),
  path.join(STATE_DIR, 'logs'),
]) {
  fs.mkdirSync(dir, { recursive: true });
}
