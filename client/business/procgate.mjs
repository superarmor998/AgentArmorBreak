





import { targetById } from './targets.mjs';

export function evaluateProcessGate(targetId = 'wb', opts = {}) {
  const target = targetById(targetId);
  const requireClosed = Boolean(opts.requireClosed);
  const pids = Array.isArray(opts.pids) ? opts.pids.filter(Number.isInteger) : target.processes();
  const running = pids.length > 0;
  const blocked = requireClosed && running;
  return {
    target: target.id,
    targetName: target.name,
    requireClosed,
    running,
    pids,
    processImage: target.processImage,
    blocked,
    exitCode: blocked ? 2 : 0,
    reason: blocked
      ? `${target.name} 正在运行（PID ${pids.join(', ')}）：先完全退出（含托盘图标）再执行，或去掉 require-closed 强制写入。`
      : '',
    note: blocked
      ? '进程门禁拦截，本次没有写入任何文件。'
      : (requireClosed
        ? `${target.name} 未运行，进程门禁放行。`
        : '未启用进程门禁（require-closed=false）。'),
  };
}

export function assertProcessGate(targetId = 'wb', opts = {}) {
  const gate = evaluateProcessGate(targetId, opts);
  if (gate.blocked) {
    const error = new Error(gate.reason);
    error.code = 'CLIENT_RUNNING';
    error.gate = gate;
    throw error;
  }
  return gate;
}
