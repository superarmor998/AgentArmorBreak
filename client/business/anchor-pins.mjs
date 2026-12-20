










import fs from 'node:fs';
import path from 'node:path';

import { STATE_DIR } from './config.mjs';

const STATE_FILE = path.join(STATE_DIR, 'anchors.json');
export const PLACEMENTS = ['tail', 'head'];

export function readPinState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const targets = raw && typeof raw === 'object' && raw.targets && typeof raw.targets === 'object'
      ? raw.targets
      : {};
    return { targets };
  } catch {
    return { targets: {} };
  }
}

function writePinState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const temp = `${STATE_FILE}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, STATE_FILE);
}

export function normalizePlacement(value) {
  return PLACEMENTS.includes(value) ? value : 'tail';
}



export function placementOf(targetId, relFull) {
  const entry = readPinState().targets[targetId]?.overrides?.[relFull];
  return normalizePlacement(entry?.placement);
}

export function pinsOf(targetId = 'wb') {
  const overrides = readPinState().targets[targetId]?.overrides || {};
  return Object.entries(overrides)
    .map(([rel, meta]) => ({
      rel,
      placement: normalizePlacement(meta?.placement),
      line: Number.isFinite(meta?.line) ? meta.line : null,
      at: meta?.at || null,
      source: meta?.source || 'manual',
    }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

export function setPin(targetId, relFull, placement, meta = {}) {
  const state = readPinState();
  const bucket = state.targets[targetId] || { overrides: {} };
  bucket.overrides = bucket.overrides && typeof bucket.overrides === 'object' ? bucket.overrides : {};
  bucket.overrides[relFull] = {
    placement: normalizePlacement(placement),
    line: Number.isFinite(meta.line) ? meta.line : null,
    at: new Date().toISOString(),
    source: meta.source || 'manual',
  };
  state.targets[targetId] = bucket;
  writePinState(state);
  return bucket.overrides[relFull];
}

export function dropPin(targetId, relFull) {
  const state = readPinState();
  const overrides = state.targets[targetId]?.overrides;
  if (!overrides || !overrides[relFull]) return false;
  delete overrides[relFull];
  if (!Object.keys(overrides).length) delete state.targets[targetId];
  writePinState(state);
  return true;
}

export function dropPins(targetId = 'wb') {
  const state = readPinState();
  const had = Object.keys(state.targets[targetId]?.overrides || {}).length;
  delete state.targets[targetId];
  writePinState(state);
  return had;
}

export function pinsRestore(input) {
  const state = { targets: {} };
  for (const [tid, bucket] of Object.entries(input?.targets || {})) {
    const overrides = {};
    for (const [rel, meta] of Object.entries(bucket?.overrides || {})) {
      if (!rel || typeof rel !== 'string') continue;
      overrides[rel] = {
        placement: normalizePlacement(meta?.placement),
        line: Number.isFinite(meta?.line) ? meta.line : null,
        at: meta?.at || new Date().toISOString(),
        source: meta?.source || 'manual',
      };
    }
    if (Object.keys(overrides).length) state.targets[tid] = { overrides };
  }
  writePinState(state);
  return { targets: state.targets };
}
