







import fs from 'node:fs';
import path from 'node:path';

function selfDir() {
  
  
  if (typeof __dirname !== 'undefined' && __dirname) return __dirname;

  
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      return path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    }
  } catch { }

  return process.cwd();
}


export const IS_SEA = (() => {
  if (globalThis.__SAW_SEA__ === true) return true;
  try {
    
    if (typeof require === 'function') {
      
      const sea = require('node:sea');
      if (sea && typeof sea.isSea === 'function' && sea.isSea()) return true;
    }
  } catch { }
  
  if (typeof __filename === 'undefined') return false;
  try {
    
    return path.resolve(__filename) === path.resolve(process.execPath);
  } catch {
    return false;
  }
})();

export function runtimeDir() {
  return IS_SEA ? path.dirname(exePath()) : selfDir();
}







export function exePath() {
  return process.env.SAW_EXE_OVERRIDE || process.execPath;
}

export function setExeOverride(file) {
  if (file) process.env.SAW_EXE_OVERRIDE = file;
}







export function manifestRoot() {
  if (IS_SEA) return path.dirname(exePath());
  const start = selfDir();
  let dir = start;
  for (let i = 0; i < 6; i += 1) {
    try {
      if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
    } catch { }
    const up = path.dirname(dir);
    if (!up || up === dir) break;
    dir = up;
  }
  return path.resolve(start, '..');
}


export function buildVersion() {
  
  if (typeof __SAW_VERSION__ !== 'undefined') return __SAW_VERSION__;
  return null;
}
