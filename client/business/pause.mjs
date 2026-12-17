





import { TARGET_IDS, targetById } from './targets.mjs';
import { getInjectionStatus } from './injector.mjs';
import { rearmTarget } from './rearm.mjs';
import {
  allPauseInfo, pauseInfo, pauseTargetState, resumeTargetState,
} from './pause-state.mjs';

function statusSummary(targetId) {
  try {
    const status = getInjectionStatus(targetId);
    return {
      injected: status.counts.injected,
      ready: status.counts.ready,
      total: status.counts.total,
    };
  } catch (error) {
    return { injected: 0, ready: 0, total: 0, error: String(error?.message || error).slice(0, 120) };
  }
}

export function pauseStatus(targetId = 'wb') {
  const target = targetById(targetId);
  const info = pauseInfo(target.id);
  return {
    ...info,
    targetName: target.name,
    counts: statusSummary(target.id),
    note: info.paused
      ? `已暂停写入与重打（${info.reason || '未填原因'}）；还原与卸载不受影响，恢复用 --resume ${target.id}。`
      : '未暂停：写入与重打按正常流程执行。',
    exitCode: 0,
  };
}

export function pauseAll() {
  const targets = TARGET_IDS.map(id => {
    try { return pauseStatus(id); }
    catch (error) { return { target: id, paused: false, error: String(error?.message || error).slice(0, 120), exitCode: 3 }; }
  });
  return {
    at: new Date().toISOString(),
    targets,
    paused: targets.filter(item => item.paused).map(item => item.target),
    exitCode: targets.some(item => item.exitCode === 3) ? 3 : 0,
  };
}

export function pauseTarget(targetId = 'wb', reason = '') {
  const target = targetById(targetId);
  const before = pauseStatus(target.id);
  pauseTargetState(target.id, reason);
  const after = pauseStatus(target.id);
  return {
    ...after,
    changed: !before.paused,
    note: before.paused
      ? `目标 ${target.name} 原本就处于暂停状态，已更新原因。`
      : after.note,
  };
}



export function resumeTarget(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const apply = Boolean(opts.apply);
  const before = pauseInfo(target.id);
  const cleared = resumeTargetState(target.id);
  const preview = rearmTarget(target.id, { dryRun: true });
  const pending = (preview.missing || []).map(item => ({ rel: item.rel, layer: item.layer, reason: item.reason }));

  let rearmed = [];
  let failed = [];
  if (apply && pending.length) {
    const result = rearmTarget(target.id, { dryRun: false });
    rearmed = result.rearmed || [];
    failed = result.failed || [];
  }

  const remaining = apply ? (rearmTarget(target.id, { dryRun: true }).missing || []).map(item => item.rel) : pending.map(item => item.rel);
  const incomplete = remaining.length > 0;
  const status = pauseStatus(target.id);

  return {
    target: target.id,
    targetName: target.name,
    wasPaused: before.paused || cleared.wasPaused,
    paused: false,
    apply,
    pending,
    rearmed,
    failed,
    remaining,
    incomplete,
    counts: status.counts,
    applied: apply && pending.length > 0 && !incomplete,
    success: failed.length === 0,
    exitCode: failed.length || remaining.length ? 1 : 0,
    note: !pending.length
      ? `已恢复 ${target.name}：暂停期间没有文件被改坏，无需重打。`
      : (apply
        ? (incomplete
          ? `已恢复并重打，但仍有 ${remaining.length} 个文件未补齐：${remaining.slice(0, 4).join('、')}。看 --attest 或 --diagnose。`
          : `已恢复并重打 ${pending.length} 个缺失文件，复核通过。`)
        : `已恢复 ${target.name}，但暂停期间有 ${pending.length} 个文件缺块（${remaining.slice(0, 4).join('、')}）。加 --yes 立即重打，或下次写入时补齐。`),
  };
}

export function resumeAll(opts = {}) {
  const results = TARGET_IDS.map(id => {
    try { return resumeTarget(id, opts); }
    catch (error) {
      return {
        target: id, success: false, incomplete: true, exitCode: 3,
        pending: [], rearmed: [], failed: [], remaining: [],
        note: String(error?.message || error).slice(0, 160),
      };
    }
  });
  const worst = results.reduce((acc, item) => Math.max(acc, item.exitCode || 0), 0);
  return {
    at: new Date().toISOString(),
    apply: Boolean(opts.apply),
    targets: results,
    incomplete: results.some(item => item.incomplete),
    exitCode: worst,
  };
}

export { allPauseInfo };
