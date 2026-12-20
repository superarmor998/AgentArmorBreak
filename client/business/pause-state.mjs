




import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';

const STATE_FILE = path.join(STATE_DIR, 'pauses.json');

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return raw && typeof raw === 'object' && raw.targets && typeof raw.targets === 'object'
      ? raw
      : { targets: {} };
  } catch {
    return { targets: {} };
  }
}

function writeAll(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}

export function pauseInfo(targetId = 'wb') {
  const entry = readAll().targets[targetId];
  if (!entry || entry.paused !== true) {
    return { target: targetId, paused: false, reason: '', at: null };
  }
  return {
    target: targetId,
    paused: true,
    reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 200) : '',
    at: entry.at || null,
  };
}

export function isPaused(targetId = 'wb') {
  return pauseInfo(targetId).paused;
}

export function allPauseInfo(targetIds = []) {
  const state = readAll();
  const ids = targetIds.length ? targetIds : Object.keys(state.targets);
  return ids.map(id => pauseInfo(id));
}

export function pauseTargetState(targetId, reason = '') {
  const state = readAll();
  state.targets[targetId] = {
    paused: true,
    reason: typeof reason === 'string' ? reason.slice(0, 200) : '',
    at: new Date().toISOString(),
  };
  writeAll(state);
  return pauseInfo(targetId);
}

export function resumeTargetState(targetId) {
  const state = readAll();
  const had = Boolean(state.targets[targetId]);
  if (had) {
    delete state.targets[targetId];
    writeAll(state);
  }
  return { target: targetId, wasPaused: Boolean(had && had.paused === true), at: new Date().toISOString() };
}

export function clearPause(targetId) {
  return resumeTargetState(targetId).wasPaused;
}

export function pausedTargetIds(targetIds = []) {
  const state = readAll();
  const ids = targetIds.length ? targetIds : Object.keys(state.targets);
  return ids.filter(id => state.targets[id]?.paused === true);
}


export function pauseStateSnapshot() {
  const state = readAll();
  const targets = {};
  for (const [id, entry] of Object.entries(state.targets || {})) {
    if (entry && entry.paused === true) {
      targets[id] = { paused: true, reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 200) : '' };
    }
  }
  return { targets };
}


export function pausesRestore(snapshot) {
  const state = readAll();
  for (const id of Object.keys(state.targets)) {
    if (state.targets[id]?.paused === true) delete state.targets[id];
  }
  const targets = snapshot && typeof snapshot === 'object' ? (snapshot.targets || {}) : {};
  for (const [id, entry] of Object.entries(targets)) {
    if (entry && entry.paused === true) {
      state.targets[id] = {
        paused: true,
        reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 200) : '',
        at: new Date().toISOString(),
      };
    }
  }
  writeAll(state);
  return pauseStateSnapshot();
}
