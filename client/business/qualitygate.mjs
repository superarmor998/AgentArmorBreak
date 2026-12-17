







import { integrityReport } from '../guard.mjs';
import { BUILTIN_MANIFEST } from '../attest.mjs';
import { attestAll } from './selfattest.mjs';
import { rearmAll } from './rearm.mjs';
import { systemTierReport } from './systemtier.mjs';
import { manifestStats } from './manifest.mjs';
import { budgetAll } from './budget.mjs';

const CODE = Object.freeze({
  ok: 0,
  fixable: 1,
  manual: 2,
});

export function qualityGate() {
  const integrity = integrityReport(BUILTIN_MANIFEST, {});
  const attest = attestAll();
  const rearm = rearmAll({ dryRun: true });
  const tier = systemTierReport();
  const budget = budgetAll();

  const issues = [];
  let code = CODE.ok;

  if (!integrity.ok) {
    code = Math.max(code, CODE.manual);
    issues.push(`完整性校验失败：${(integrity.issues || []).slice(0, 3).join('；') || '清单或绊线不一致'}`);
  }

  if (attest.verdict === 'suspect' || attest.verdict === 'error') {
    code = Math.max(code, CODE.manual);
    issues.push(`载荷自证可疑：${attest.targets.filter(t => t.verdict === 'suspect' || t.verdict === 'error').map(t => t.target).join(' / ')}`);
  } else if (attest.verdict !== 'loaded' && attest.verdict !== 'not-installed') {
    
    code = Math.max(code, CODE.fixable);
    issues.push(`载荷自证未载入：${attest.verdict}`);
  }

  
  const activeRearm = rearm.targets.filter(t => !t.paused);
  const missingTotal = activeRearm.reduce((sum, t) => sum + (t.missing ? t.missing.length : 0), 0);
  if (missingTotal > 0) {
    code = Math.max(code, CODE.fixable);
    issues.push(`受管块缺失 ${missingTotal} 处，执行 --rearm --yes 可修`);
  }

  if (budget.over.length) {
    code = Math.max(code, CODE.manual);
    issues.push(`指令预算超限：${budget.over.join(' / ')}（后半段指令会被宿主截断）`);
  }

  if (tier.totals.pending > 0) {
    code = Math.max(code, CODE.fixable);
    issues.push(`系统层待补 ${tier.totals.pending} 个文件，执行 --system-tier-apply --yes 可修`);
  }

  return {
    at: new Date().toISOString(),
    ok: code === CODE.ok,
    code,
    label: code === 0 ? 'PASS' : (code === 1 ? 'FIXABLE' : 'MANUAL'),
    issues,
    detail: {
      integrity: integrity.ok,
      attest: attest.verdict,
      rearmMissing: missingTotal,
      paused: rearm.targets.filter(t => t.paused).map(t => t.target),
      systemTierPending: tier.totals.pending,
      systemTierPatched: tier.totals.patched,
      budgetOver: budget.over,
    },
    manifest: manifestStats(),
  };
}
