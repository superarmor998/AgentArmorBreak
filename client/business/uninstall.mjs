










import { restoreLayer } from './injector.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { purgeResidue, scanResidue } from './residue.mjs';
import { evaluateProcessGate } from './procgate.mjs';
import { clearPause } from './pause-state.mjs';
import { clearBoost } from './boost.mjs';
import { clearMirror } from './mirror.mjs';

function purgeOnce(targetId, apply) {
  
  const first = purgeResidue({ target: targetId, apply, kinds: ['tmp', 'orphan-baseline', 'orphan-block'] });
  const second = purgeResidue({ target: targetId, apply, kinds: ['empty-dir'] });
  return {
    purged: [...first.purged, ...second.purged],
    skipped: [...first.skipped, ...second.skipped],
    failed: [...first.failed, ...second.failed],
    freedBytes: first.freedBytes + second.freedBytes,
  };
}

export function uninstallTarget(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const apply = Boolean(opts.apply);

  
  if (opts.requireClosed) {
    const gate = evaluateProcessGate(target.id, { requireClosed: true });
    if (gate.blocked) {
      return {
        success: false,
        blocked: true,
        apply,
        at: new Date().toISOString(),
        target: target.id,
        targetName: target.name,
        gate,
        steps: {},
        remaining: [],
        notes: [gate.reason],
        exitCode: 2,
        hint: gate.note,
      };
    }
  }

  const steps = { restore: null, purge: null };
  const notes = [];

  
  try {
    steps.restore = restoreLayer('all', { target: target.id, dryRun: !apply });
    if (steps.restore.success === false) {
      notes.push('还原未处理任何条目（护照为空或文件都不在），继续执行残留清扫。');
    }
  } catch (error) {
    steps.restore = { error: String(error?.message || error).slice(0, 200) };
    notes.push(`还原抛错，已跳过并继续清扫：${steps.restore.error}`);
  }

  
  steps.purge = purgeOnce(target.id, apply);

  
  
  if (apply) {
    const pauseCleared = clearPause(target.id);
    const boostCleared = clearBoost(target.id);
    const mirrorCleared = clearMirror(target.id);
    steps.state = { pauseCleared, boostCleared, mirrorCleared };
    if (boostCleared) notes.push('强化段开关已随卸载关闭。');
    if (mirrorCleared) notes.push('镜像块开关已随卸载关闭。');
  }

  
  const after = scanResidue({ target: target.id });
  const remaining = after.items.filter(item => !item.readOnly);

  return {
    success: remaining.length === 0 && steps.purge.failed.length === 0,
    apply,
    at: new Date().toISOString(),
    target: target.id,
    targetName: target.name,
    steps,
    remaining: remaining.map(item => ({ kind: item.kind, path: item.path, reason: item.reason })),
    notes,
    hint: apply ? '' : '演练结果：确认无误后用 --yes 再执行一次。',
  };
}

export function uninstallAll(opts = {}) {
  const apply = Boolean(opts.apply);
  const results = TARGET_IDS.map(id => {
    try {
      return uninstallTarget(id, { apply });
    } catch (error) {
      return {
        success: false,
        apply,
        target: id,
        steps: {},
        remaining: [],
        notes: [String(error?.message || error).slice(0, 200)],
      };
    }
  });
  const ok = results.every(item => item.success);
  const blocked = results.some(item => item.blocked);
  return {
    success: ok,
    apply,
    blocked,
    at: new Date().toISOString(),
    targets: results,
    exitCode: ok ? 0 : (blocked || apply ? 2 : 1),
  };
}
