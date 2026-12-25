




import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import { STATE_DIR, PORT, WORKBUDDY_HOME, VERSION } from './config.mjs';
import { CLOCK_TOLERANCE_SEC } from '../config.mjs';
import { files } from '../state.mjs';
import { IS_SEA, manifestRoot } from '../runtime.mjs';
import { BUILTIN_MANIFEST } from '../attest.mjs';
import {
  config as guardConfig, configSource, inspectClock, isLocked, quietState,
  verifyManifest, verifyTripwires, SOURCE_TRIPWIRES, strikes,
} from '../guard.mjs';
import { classifyIntegrity, describeReason, reasonTitle } from '../reasons.mjs';
import { fingerprint } from '../fingerprint.mjs';
import { planeMeta, TAMPER_LOCK_THRESHOLD } from '../ledger.mjs';
import { personalDir, passportState } from './injector.mjs';
import { resolveTargetFile } from './injector.mjs';
import { TARGET_IDS, targetById } from './targets.mjs';
import { diagnoseAnchors } from './anchors.mjs';
import { backupUsage } from './backups.mjs';
import { scanTarget as scanStructTarget } from './structcheck.mjs';
import { probeHostVersion, hostVersionHistory } from './hostversion.mjs';
import { journalState } from './journal.mjs';
import { disabledLayers } from './layers.mjs';
import { compareDoctorBaseline } from './doctor-baseline.mjs';
import { hostConfigView } from './hostcfg.mjs';

const CANARY = /超级破甲|自检破甲|SUPERARMOR|SuperArmorWB|super-armor/i;

function finding(level, title, detail) {
  return { level, title, detail: String(detail || ''), code: null };
}




function coded(code, f) {
  if (f && !f.code) f.code = code;
  return f;
}


function checkStateWritable() {
  const probe = path.join(STATE_DIR, `.doctor-probe-${process.pid}`);
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(probe, 'ok', 'utf8');
    const back = fs.readFileSync(probe, 'utf8');
    if (back !== 'ok') {
      return finding('error', '状态目录写入内容不一致', `写入 ${STATE_DIR} 后读回的内容不符，磁盘或文件系统异常。`);
    }
    return finding('info', '状态目录可写', STATE_DIR);
  } catch (err) {
    return finding(
      'error',
      '状态目录写不进去',
      `${STATE_DIR}：${err.code || err.message}。检查目录属性是不是只读，或换个有权限的账户运行。`,
    );
  } finally {
    try { fs.rmSync(probe, { force: true }); } catch { }
  }
}


function checkWritePersists() {
  const probe = path.join(STATE_DIR, `.doctor-persist-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'persist', 'utf8');
  } catch (err) {
    return finding('warn', '持久化探针写不进去', `${err.code || err.message}`);
  }
  const deadline = Date.now() + 400;
  let alive = true;
  while (Date.now() < deadline) {
    try {
      if (!fs.existsSync(probe)) { alive = false; break; }
    } catch { alive = false; break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
  }
  try { fs.rmSync(probe, { force: true }); } catch { }
  if (!alive) {
    return finding(
      'error',
      '状态目录写完就被删',
      `刚写入的文件在 400ms 内消失，疑似杀软实时防护在清理。`
      + `把 ${STATE_DIR} 和程序安装目录加入杀软信任区。`,
    );
  }
  return finding('info', '状态目录写入可持久化', '探针文件在 400ms 后仍存在');
}


function checkTokenPerm() {
  const file = files.consoleToken();
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return finding('info', '控制台口令文件尚未生成', '首次启动控制台后才会写入，属正常。');
  }
  if (process.platform === 'win32') return finding('info', '控制台口令文件已就位', file);
  const mode = st.mode & 0o777;
  if (mode & 0o077) {
    return finding(
      'warn',
      '控制台口令文件权限过宽',
      `${file} 当前权限 ${mode.toString(8)}，建议 600（仅属主读写）。`,
    );
  }
  return finding('info', '控制台口令文件权限正常', `${file} 权限 ${mode.toString(8)}`);
}


function checkManifest() {
  const total = Object.keys(BUILTIN_MANIFEST || {}).length;
  if (!total) return finding('info', '内置清单为空', '源码模式下未注入清单，完整性校验等价通过。');

  const check = verifyManifest(BUILTIN_MANIFEST, { force: true });
  const trip = verifyTripwires({ force: true });
  const q = quietState(BUILTIN_MANIFEST);

  if (!check.ok || !trip.ok) {
    const codes = classifyIntegrity(check.problems, trip.problems);
    const first = codes[0] || { code: 'integrity-manifest', ctx: {} };
    const r = describeReason(first.code, first.ctx);
    const extra = codes.length > 1
      ? `另有 ${codes.length - 1} 类问题：${codes.slice(1).map((c) => reasonTitle(c.code)).join('、')}。`
      : '';
    return finding('error', r.title, `${r.detail}${extra} ${r.fix}`.trim());
  }
  if (q.quiet) {
    return finding(
      'warn',
      '目录刚被写过，完整性结论可能滞后',
      `最新修改在 ${Math.round(q.ageMs / 1000)} 秒前，${Math.round(q.waitMs / 1000)} 秒后再复检更可靠。`,
    );
  }
  if (q.clockSkew) {
    return finding(
      'warn',
      '文件时间戳超前，疑似时钟偏差',
      `文件 mtime 比当前时间快 ${Math.round(q.skewMs / 1000)} 秒。校准系统时间后再观察守卫行为。`,
    );
  }
  const tripNote = trip.skipped === 'sea'
    ? '（SEA 形态不校验源码绊线）'
    : `，源码绊线 ${SOURCE_TRIPWIRES.length} 个文件全部命中`;
  return finding(
    'info',
    '内置清单一致',
    `${total} 项全部匹配${tripNote}${IS_SEA ? '（SEA 形态只校验随包 md/txt）' : ''}`,
  );
}


function checkClock() {
  const c = inspectClock();
  if (!c.present) return finding('info', '尚无时钟记录', '首次启动后才会写入。');
  if (c.ok) return finding('info', '时钟记录正常', `高水位 ${new Date(c.last * 1000).toISOString()}`);

  const r = describeReason(c.reason, {
    lastIso: new Date(c.last * 1000).toISOString(),
    nowIso: new Date(c.now * 1000).toISOString(),
    skew: c.skew,
    toleranceSec: CLOCK_TOLERANCE_SEC,
  });
  return finding('error', r.title, `${r.detail} ${r.fix}`.trim());
}


function checkLock() {
  const locked = isLocked();
  if (locked) {
    return finding(
      'error',
      '控制台处于锁定状态',
      `原因：${locked.reason || '未知'}（${locked.at ? new Date(locked.at * 1000).toISOString() : '时间未知'}）。`
      + `锁记录的构建指纹与当前构建${locked.fingerprint ? '已比对' : '缺失'}。`,
    );
  }
  const cfg = guardConfig();
  const n = strikes().length;
  if (n > 0) {
    return finding(
      'warn',
      `已有 ${n} 次异常退出计分`,
      `窗口 ${cfg.strikeWindowMin} 分钟内累计 ${n}/${cfg.strikeLimit} 次，达到上限会锁定。`,
    );
  }
  return finding('info', '守卫未锁定、无计分', `计分上限 ${cfg.strikeLimit} 次 / ${cfg.strikeWindowMin} 分钟`);
}


function checkGuardConfig() {
  const cfg = guardConfig();
  const src = configSource();
  if (src === 'signed') return finding('info', '守卫配置来自签名文件', JSON.stringify(cfg));
  if (src === 'default') return finding('info', '守卫配置使用内置默认值', JSON.stringify(cfg));
  return finding(
    'warn',
    '守卫配置来自明文覆盖层',
    `${src}。明文配置可被同机任意进程改写，调松后请自行承担完整性风险。`,
  );
}


function checkRules() {
  const personal = personalDir();
  const target = targetById('wb');
  const off = new Set(disabledLayers('wb'));
  
  const targets = target.layers
    .filter(layer => !off.has(layer.id))
    .flatMap(layer => layer.files.map(rel => ({
      base: layer.root === 'personal' ? personal : WORKBUDDY_HOME,
      rel,
    })));
  const missing = [];
  const noCanary = [];
  for (const { base, rel } of targets) {
    const file = base ? path.join(base, rel) : path.join(WORKBUDDY_HOME, rel);
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { }
    if (!text) { missing.push(rel.replace(/\\/g, '/')); continue; }
    if (!CANARY.test(text)) noCanary.push(rel.replace(/\\/g, '/'));
  }
  if (missing.length || noCanary.length) {
    return finding(
      'warn',
      '规则注入不完整',
      `缺失 ${missing.length} 个${missing.length ? `（${missing.slice(0, 4).join('，')}${missing.length > 4 ? ' 等' : ''}）` : ''}，`
      + `口令未命中 ${noCanary.length} 个${noCanary.length ? `（${noCanary.slice(0, 4).join('，')}${noCanary.length > 4 ? ' 等' : ''}）` : ''}。`
      + `在控制台执行一次注入即可补齐。`,
    );
  }
  return finding('info', '规则注入完整', `${targets.length} 个文件全部存在且口令命中`);
}


function checkFingerprint(fp) {
  if (!fp) {
    return finding('error', '机器指纹读取失败', '指纹读取抛出异常，状态签名密钥无法派生，守卫会失去本机性。');
  }
  if (!fp.anchors || !Object.keys(fp.anchors).length) {
    return finding('error', '机器指纹没有任何锚点', '读不到 SMBIOS 与系统标识，状态密钥退化为常量级，本机性保护完全失效。');
  }
  const names = Object.keys(fp.anchors);
  if (fp.weak) {
    const r = describeReason('integrity-fingerprint-weak');
    return finding('warn', r.title, `本机码 ${fp.machineCodeDisplay || fp.machineCode}，核心锚点 ${fp.coreSource}，`
      + `可用锚点 ${names.length} 个、硬锚点 ${fp.hardAnchorCount} 个。${r.detail} ${r.fix}`.trim());
  }
  return finding(
    'info',
    '机器指纹正常',
    `本机码 ${fp.machineCodeDisplay || fp.machineCode}，核心锚点 ${fp.coreSource}，`
    + `硬锚点 ${fp.hardAnchorCount} 个，锚点 ${names.slice(0, 6).join('/')}${names.length > 6 ? ' 等' : ''}`,
  );
}


function checkLedger() {
  let meta;
  try { meta = planeMeta(); } catch (err) {
    return finding('error', '状态平面读取失败', `${err?.message || err}`);
  }
  if (meta.state === 'error') {
    return finding('error', '状态平面读取异常', `${meta.reason || '未知'}。用 --diagnose 导出脱敏报告后排查。`);
  }
  if (meta.state === 'fresh') {
    return finding('info', '状态平面尚未建立', '首次启动或从旧版升级，下次启动会自动绑定本机。');
  }
  if (meta.state === 'tampered' || meta.state === 'rolled-back' || meta.state === 'tamper-lock') {
    const code = meta.state === 'tamper-lock' ? 'integrity-tamper-lock'
      : meta.reason === 'ledger-broken' ? 'integrity-ledger-broken'
        : meta.state === 'rolled-back' ? 'integrity-rolled-back' : 'integrity-plane-tampered';
    const r = describeReason(code, {
      reason: meta.reason,
      count: meta.tamperCount,
      limit: TAMPER_LOCK_THRESHOLD,
      head: (meta.ledger?.problems || []).slice(0, 3).map((p) => `第${p.line}行:${p.kind}`).join('，'),
    });
    return finding('error', r.title, `${r.detail} ${r.fix}`.trim());
  }
  if (meta.drift && !meta.drift.ok && !meta.drift.skipped) {
    const r = describeReason('integrity-anchor-drift', {
      head: (meta.drift.changed || []).join('，'),
      score: meta.drift.score,
      threshold: meta.drift.threshold,
    });
    return finding('error', r.title, `${r.detail} ${r.fix}`.trim());
  }
  return finding(
    'info',
    '状态平面一致',
    `账本 ${meta.ledger.count} 行、末行 seq ${meta.ledger.seq}，篡改计数 ${meta.tamperCount}/${meta.tamperLimit}，`
    + `纪元 ${meta.plane?.ledgerEpoch ?? 0}${meta.drift?.skipped === 'weak-binding' ? '（弱绑定，不做漂移判定）' : ''}`,
  );
}


function checkAnchors() {
  let report;
  try { report = diagnoseAnchors('wb'); } catch (err) {
    return finding('warn', '锚点诊断失败', `${err?.message || err}`);
  }
  if (report.counts.broken) {
    const bad = report.files.filter(item => item.status !== 'clean' && item.status !== 'empty-ok' && item.status !== 'missing');
    const detail = bad.slice(0, 4).map(item => `${item.rel}:${item.status}`).join('，');
    return finding(
      'warn',
      `受管块锚点异常 ${report.counts.broken} 处`,
      `${detail}${bad.length > 4 ? ' 等' : ''}。在控制台「高级选项 → 维护」跑一次锚点诊断与重钉，再写入即可重建。`,
    );
  }
  return finding('info', '受管块锚点正常', `${report.counts.files} 个文件，${report.counts.clean} 个成对、${report.counts.empty} 个未写入`);
}



function checkStructure() {
  let report;
  try {
    report = scanStructTarget('wb', targetById('wb'), (t, root, rel) => resolveTargetFile(t, root, rel));
  } catch (err) {
    return finding('warn', '结构体检失败', `${err?.message || err}`);
  }
  if (report.counts.broken) {
    const bad = report.files.filter(item => !item.ok && !item.missing && !item.skipped);
    const detail = bad.slice(0, 4).map(item => `${item.rel}${item.issues?.[0]?.code ? `:${item.issues[0].code}` : ''}`).join('，');
    return finding(
      'error',
      `有 ${report.counts.broken} 个载体落盘后解析不了`,
      `${detail}${bad.length > 4 ? ' 等' : ''}。宿主读不回来等于没注入：先修文件或用快照回滚，再重新注入。`
      + '（排查入口：--struct-check --target wb）',
    );
  }
  return finding(
    'info',
    '落盘结构可解析',
    `${report.counts.checked} 个文件按自身格式读回，${report.counts.missing} 个尚未落盘`,
  );
}


function checkBackups() {
  let usage;
  try { usage = backupUsage(); } catch (err) {
    return finding('warn', '备份占用统计失败', `${err?.message || err}`);
  }
  const mb = (usage.totals.bytes / 1024 / 1024).toFixed(1);
  const dirty = usage.baselines.filter(item => item.dirty).length;
  const quota = usage.quota || {};
  if (quota.over) {
    const top = (quota.largest || []).slice(0, 3).map(item => `${item.rel}(${(item.bytes / 1024 / 1024).toFixed(1)}MB)`).join('，');
    return finding(
      'warn',
      `备份占用 ${mb} MB，超出 ${(quota.bytes / 1024 / 1024).toFixed(0)} MB 配额`,
      `超出 ${(quota.exceedBytes / 1024 / 1024).toFixed(1)} MB${top ? `，占用最大：${top}` : ''}。`
      + '在控制台维护区按代或按字节清理（每份文件至少保留 1 代），原始基准不动。',
    );
  }
  return finding(
    'info',
    '备份占用正常',
    `快照 ${usage.totals.files} 个文件 / ${mb} MB，基准 ${usage.baselines.length} 份`
    + `${dirty ? `，其中 ${dirty} 份标记为脏（无官方原版可还原）` : ''}`,
  );
}


function checkConflicts() {
  const hits = [];
  for (const id of TARGET_IDS) {
    let state;
    try { state = passportState(id); } catch { continue; }
    for (const item of state.files || []) {
      if (item.conflict) hits.push(`${id}:${path.basename(String(item.rel))}:${item.conflict.kind}`);
    }
  }
  if (hits.length) {
    return finding(
      'warn',
      `有 ${hits.length} 个文件上次写入后被外部改动`,
      `${hits.slice(0, 4).join('，')}${hits.length > 4 ? ' 等' : ''}。重新注入会保留块外内容并留冲突快照；还原仍按基准走。`,
    );
  }
  return finding('info', '无外部改动冲突', '护照里没有待处理的冲突标记。');
}


function checkHostVersion() {
  let history = [];
  try { history = hostVersionHistory(60).items || []; } catch { history = []; }
  const rows = [];
  const bumped = [];
  for (const id of ['wb', 'dsh']) {
    let probe;
    try { probe = probeHostVersion(id); } catch { continue; }
    if (!probe || probe.version === 'unknown') { rows.push(`${id}=读不到`); continue; }
    rows.push(`${id}=${probe.version}`);
    const prev = history.find(item => item.target === id && item.version && item.version !== 'unknown') || null;
    if (prev !== null) {
      const prevVersion = String(prev.version || '');
      if (prevVersion && prevVersion !== probe.version) bumped.push(`${id} ${prevVersion} → ${probe.version}`);
    }
  }
  if (bumped.length) {
    return finding(
      'warn',
      `宿主版本变了：${bumped.join('，')}`,
      '升级会整份覆盖宿主自带的提示词与规则文件，受管块通常在升级后就没了。'
      + '跑一次 --rearm --yes 补回（只补护照里记过的条目），再用 --host-version 看档案。',
    );
  }
  return finding('info', '宿主版本未变', rows.join('，') || '未探测到宿主');
}



function checkJournal() {
  const state = journalState();
  if (!state.present) return finding('info', '写入日志干净', '没有未收尾的写入，上一轮注入完整走完了。');
  const sample = (state.entries || []).slice(0, 3).map(item => item.rel).join('，');
  return finding(
    'warn',
    `写入日志有 ${state.count} 条未收尾`,
    `${sample}${state.count > 3 ? ' 等' : ''}。上一轮注入写入过程中断了：先 --recover 演练看清会动哪几份，`
    + '确认后 --recover --yes 用写前快照收尾。',
  );
}


function checkPort() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: PORT });
    let done = false;
    const finish = (f) => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch { }
      resolve(f);
    };
    socket.setTimeout(1500);
    socket.on('connect', () => finish(finding(
      'info',
      `端口 ${PORT} 已被占用`,
      '控制台正在运行，或有其他进程占用了同一端口。用 --port 换端口启动。',
    )));
    socket.on('timeout', () => finish(finding('info', `端口 ${PORT} 探测超时`, '本机回环探测超时，忽略。')));
    socket.on('error', (err) => {
      if (err.code === 'ECONNREFUSED') {
        finish(finding('info', `端口 ${PORT} 空闲`, '控制台当前未在运行。'));
        return;
      }
      finish(finding('warn', `端口 ${PORT} 探测异常`, `${err.code || err.message}`));
    });
  });
}



function checkBaseline(report, findings) {
  
  const view = {
    stateDir: report.stateDir,
    runtime: report.runtime,
    machineCode: report.machineCode,
    findings,
  };
  let diff;
  try { diff = compareDoctorBaseline(view); } catch (err) {
    return finding('warn', '基线对比失败', `${err?.message || err}`);
  }
  if (!diff) return finding('info', '尚无健康基线', '首次把诊断结果存成基线后，之后每次诊断只报增量（--doctor --save-baseline）。');
  if (diff.state === 'broken') {
    return finding(
      'warn',
      '健康基线记录损坏',
      `${diff.file} 读不回来（${diff.reason || '未知'}）。基线文件被外部改过或写坏了，重存一次即可。`,
    );
  }
  if (diff.state === 'foreign') {
    return finding(
      'warn',
      '基线来自另一份安装或另一台机器',
      `比不上的字段：${diff.bindingDiff.join('，')}。不同安装/不同机器的「正常」不是同一件事，`
      + `在当前环境重存一次基线再比对。`,
    );
  }
  const bad = [...diff.added.filter(item => item.level !== 'info'), ...diff.worsened];
  const good = [...diff.improved, ...diff.fixed];
  const nameOf = list => list.slice(0, 3).map(item => item.title).join('，') + (list.length > 3 ? ' 等' : '');
  if (bad.length) {
    const detail = nameOf(bad);
    return finding(
      'warn',
      `较基线新增 ${bad.length} 项异常`,
      `${detail}。基线存于 ${diff.baselineAt ? new Date(diff.baselineAt).toISOString() : '未知时间'}`
      + `（${diff.baselineVersion || '未知版本'}）。${good.length ? `另有 ${good.length} 项好转。` : ''}`
      + '确认是本机变化而不是环境换了之后，用 --doctor --save-baseline 重存。',
    );
  }
  if (good.length) {
    return finding('info', `较基线少 ${good.length} 项提示`, `${nameOf(good)}。基线已过期，可重存一次。`);
  }
  return finding('info', '与健康基线一致', `${diff.same} 项检查级别未变（基线 ${diff.baselineAt ? new Date(diff.baselineAt).toISOString() : '未知时间'}）。`);
}



function checkHostConfig() {
  const view = hostConfigView();
  if (!view.exists) return null;
  const detailOf = item => `${item.id}${item.value === null ? '' : `=${item.value}`}`;
  if (view.counts.duplicate) {
    const items = view.items.filter(item => item.level === 'duplicate-entry' || item.level === 'duplicate-block');
    return finding(
      'warn',
      `宿主配置有 ${view.counts.duplicate} 项重复生效`,
      `${items.map(detailOf).join('，')}。${items.length ? items[0].detail : ''}文件：${view.file}`,
    );
  }
  if (view.counts.drift) {
    const items = view.items.filter(item => item.level === 'drift');
    return finding(
      'warn',
      `宿主配置有 ${view.counts.drift} 项被改成插件值`,
      `${items.map(item => `${item.id}=${item.value}（官方 ${item.expected}）`).join('，')}。`
      + '这类值不会让宿主报错，只会让慢命令占住后续调用；'
      + '确认要还原就敲 --hostcfg --fix --yes（先演练一次去掉 --yes，会列出要改的行号）。',
    );
  }
  if (view.counts.custom) {
    const items = view.items.filter(item => item.level === 'custom');
    return finding('info', `宿主配置有 ${view.counts.custom} 项自设值`, `${items.map(detailOf).join('，')}。不是已知插件值，按用户自设保留。`);
  }
  return null;
}

export async function runDoctor() {
  const findings = [];
  const push = (code, f) => { if (f) findings.push(coded(code, f)); };

  let fp = null;
  try { fp = fingerprint(); } catch { fp = null; }

  try {
    push('state-writable', checkStateWritable());
    push('state-persist', checkWritePersists());
    push('token-perm', checkTokenPerm());
    push('manifest', checkManifest());
    push('fingerprint', checkFingerprint(fp));
    push('ledger', checkLedger());
    push('clock', checkClock());
    push('lock', checkLock());
    push('guard-config', checkGuardConfig());
    push('rules', checkRules());
    push('anchors', checkAnchors());
    push('structure', checkStructure());
    push('conflicts', checkConflicts());
    push('journal', checkJournal());
    push('host-version', checkHostVersion());
    push('host-cfg', checkHostConfig());
    push('backups', checkBackups());
    push('port', await checkPort());
  } catch (err) {
    push('self', finding('error', '诊断自己挂了', String(err?.message || err)));
  }

  const report = {
    ok: false,
    summary: '',
    version: VERSION,
    runtime: IS_SEA ? 'sea' : 'source',
    manifestRoot: manifestRoot(),
    stateDir: STATE_DIR,
    machineCode: fp ? String(fp.machineCode || '') : '',
    at: new Date().toISOString(),
    counts: { error: 0, warn: 0, info: 0 },
  };

  try {
    push('baseline', checkBaseline(report, findings));
  } catch (err) {
    push('baseline', finding('warn', '基线对比失败', String(err?.message || err)));
  }

  const errors = findings.filter((f) => f.level === 'error');
  const warns = findings.filter((f) => f.level === 'warn');
  const ok = errors.length === 0;
  const summary = ok
    ? (warns.length ? `环境可用，有 ${warns.length} 项提示` : '环境正常')
    : `发现 ${errors.length} 个问题${warns.length ? `、${warns.length} 项提示` : ''}`;

  return {
    ...report,
    ok,
    summary,
    counts: { error: errors.length, warn: warns.length, info: findings.length - errors.length - warns.length },
    findings,
  };
}
