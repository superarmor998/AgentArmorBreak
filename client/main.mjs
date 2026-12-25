
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { PRODUCT } from './config.mjs';
import { VERSION } from './business/config.mjs';
import {
  files, ensureStateDir, appendAudit, stateDir,
} from './state.mjs';
import { status as localStatus } from './license-client.mjs';
import * as guard from './guard.mjs';
import { createConsoleServer } from './console-server.mjs';
import { evaluateGate, diagnose } from './gate.mjs';
import { IS_SEA, exePath } from './runtime.mjs';
import { BUILTIN_MANIFEST } from './attest.mjs';
import { startTray } from '../shared/tray.mjs';
import { sessionConsentedNow } from './terms-gate.mjs';
import { runDoctor } from './business/doctor.mjs';
import { clearDoctorBaseline, compareDoctorBaseline, readDoctorBaseline, saveDoctorBaseline, summarizeBaselineDiff } from './business/doctor-baseline.mjs';
import { injectLayer, resolveTargetFile, restoreLayer } from './business/injector.mjs';
import { targetById, TARGET_IDS } from './business/targets.mjs';
import { formatPathScan, formatScan as formatStructScan, recordStructCheck, scanPath as scanStructPath, scanPathTree as scanStructTree, formatTreeScan, scanTarget as scanStructTarget } from './business/structcheck.mjs';
import { coverageMatrix, coverageMatrixAll } from './business/matrix.mjs';
import { clearProbe, createProbe, probeHistory, probeState, verifyProbe } from './business/probe.mjs';
import { hostVersionAll, probeHostVersion, recordHostVersions, formatHostVersion } from './business/hostversion.mjs';
import { recoverJournal, formatRecovery } from './business/journal.mjs';
import { layerToggleState, resetLayers, setLayerEnabled } from './business/layers.mjs';
import { anchorPinState, reanchor } from './business/anchors.mjs';
import { checkIdempotency } from './business/idempotent.mjs';
import { backupUsage, dedupeBackups, pruneBackups, backupQuota, setBackupQuota, housekeepingHistory } from './business/backups.mjs';
import { fixHostConfig, hostConfigView } from './business/hostcfg.mjs';
import { rearmAll, rearmTarget } from './business/rearm.mjs';
import { attestAll, attestPayload } from './business/selfattest.mjs';
import { qualityGate } from './business/qualitygate.mjs';
import { manifestList, manifestStats } from './business/manifest.mjs';
import { uninstallAll, uninstallTarget } from './business/uninstall.mjs';
import {
  personaApply, personaDelete, personaHistory, personaList, personaManifest, personaPin,
  personaRead, personaRestore, personaTargets, personaUnpin, personaWrite,
} from './business/personas.mjs';
import {
  packApply, packDelete, packExport, packHistory, packImport, packList, packRecovery,
  packRecoveryArchiveClean, packRecoveryLog, packRecoveryRetry, packRollback, packSave, packTransactions,
  packTransactionsExport, recoveryArchivePolicySet, recoveryStatus,
} from './business/packs.mjs';
import { acceptanceHistory, runAcceptance } from './business/acceptance.mjs';
import { budgetAll, budgetReport, fitContent } from './business/budget.mjs';
import { hostStatus, hostStatusAll } from './business/hoststatus.mjs';
import { createSnapshot, listSnapshots, rollbackSnapshot, verifyHistory, verifySnapshot, verifySnapshots } from './business/snapshots.mjs';
import {
  MODES, addGatewayRoute, applyGatewayRequest, applyGatewayResponse, clearGatewayEvents, clearGatewayRoutes,
  gatewayConfig, gatewayEvents, previewRewrite, removeGatewayRoute, selectGatewayPolicy, setGatewayMode,
  setGatewayResponse,
} from './business/gateway.mjs';
import {
  POLICIES, defenseConfig, defenseLedgerClear, defenseReport, intelReport, normalizeForScan,
  scanThreats, setDefenseMax, setDefensePolicy, setDefenseRule,
} from './business/defense.mjs';
import {
  PRESETS, priorityAll, priorityReport, resetPriority, setPreset, setPriority,
} from './business/priority.mjs';
import {
  WASH_MODES, previewWash, setWashMode, washConfig,
} from './business/identity.mjs';
import {
  applySystemTier, restoreSystemTier, systemTierReport,
} from './business/systemtier.mjs';
import { applyTakeover, checkForUpdate, cleanupUpdateArtifacts } from './business/update.mjs';
import { pauseAll, pauseTarget, resumeTarget } from './business/pause.mjs';
import { boostState, setBoost } from './business/boost.mjs';
import { mirrorState, setMirror } from './business/mirror.mjs';
import { skillCatalog, skillInstall, skillRead, skillState, skillTargets, skillUninstall } from './business/skills.mjs';
import { extractAsar, inspectApp, inspectAsar, takeoverApp, unwrapGuarded } from './business/asar.mjs';
import {
  accountInfo, resetAccounts, selectAccount, setAccountExcluded,
} from './business/accounts.mjs';
import { evaluateProcessGate } from './business/procgate.mjs';
import { scopeDelete, scopeInfo, scopeOff, scopeSave, scopeUse } from './business/scopes.mjs';
import { cleanSecretSpill, scanSecretLeaks, secretDeepDefault, setSecretDeepDefault } from './business/secretcheck.mjs';
import { configExport, configImport, configHistory, configLast } from './business/configbundle.mjs';
import { auditView } from './business/audit.mjs';
import { changePreview, formatDiff } from './business/diffview.mjs';
import { cleanup } from './business/cleanup.mjs';


function logLine(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try {
    ensureStateDir();
    fs.appendFileSync(files.launchLog(), `${line}\n`, 'utf8');
    const st = fs.statSync(files.launchLog());
    if (st.size > 512 * 1024) {
      const tail = fs.readFileSync(files.launchLog(), 'utf8').split('\n').slice(-500).join('\n');
      fs.writeFileSync(files.launchLog(), `${tail}\n`, 'utf8');
    }
  } catch { }
  process.stdout.write(`${line}\n`);
}

function die(reason, detail = '') {
  logLine(`启动中止：${reason}${detail ? ` — ${detail}` : ''}`);
  appendAudit({ action: 'launch.abort', result: 'deny', detail: `${reason} ${detail}` });
  return { ok: false, reason, detail };
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
        detached: true, stdio: 'ignore', windowsHide: true,
      });
      child.unref();
    } else {
      execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { windowsHide: true }, () => { });
    }
  } catch (err) {
    logLine(`自动打开浏览器失败，请手动打开控制台链接：${err.message}`);
  }
}



function acquireSingleInstance() {
  const lockFile = path.join(stateDir(), 'instance.lock');
  try {
    const prev = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (prev && Number.isInteger(prev.pid) && prev.pid !== process.pid) {
      try {
        process.kill(prev.pid, 0);
        return { ok: false, pid: prev.pid };
      } catch {  }
    }
  } catch {  }
  try {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
  } catch {  }
  return { ok: true };
}

export async function bootstrap(opts = {}) {
  ensureStateDir();
  const instance = acquireSingleInstance();
  if (!instance.ok) {
    return die(
      '已在运行',
      `另一个实例正在使用本状态目录（PID ${instance.pid}）。从托盘图标打开已有窗口，或结束该进程后再启动。`,
    );
  }
  
  const cleaned = cleanupUpdateArtifacts();
  if (cleaned.removed.length) logLine(`清理更新残留 ${cleaned.removed.length} 项`);
  logLine(`启动 product=${PRODUCT} home=${stateDir()}`);

  
  
  const gate = evaluateGate({
    strictAntidebug: opts.strictAntidebug,
    resetClock: opts.resetClock,
    rebind: opts.rebind,
    builtin: BUILTIN_MANIFEST,
  });
  const recovery = packRecovery({ dryRun: true });
  if (recovery.pending) {
    logLine(`发现未完成提示词包事务 ${recovery.id || '损坏恢复点'}，先尝试检查点恢复`);
    const restored = packRecovery({ dryRun: false });
    logLine(restored.ok
      ? `提示词包事务恢复完成 ${restored.restored} 项`
      : `提示词包事务恢复未完成：${restored.hint || '请查看事务记录'}`);
  }

  if (!gate.allowed) {
    return die(gate.abort?.reason || '启动中止', gate.abort?.detail || '');
  }
  for (const f of gate.findings) {
    if (f.level === 'info' || f.level === 'warn') logLine(`${f.title}${f.detail ? ` — ${f.detail}` : ''}`);
  }
  const readOnly = gate.readOnly;
  if (readOnly) logLine(`进入只读降级：${readOnly.reason} — ${readOnly.detail}`);

  
  
  let relaunchArgs = [];
  const consoleSrv = createConsoleServer({
    port: opts.port || undefined,
    readOnly,
    relaunchArgs: () => relaunchArgs,
  });
  let url;
  try {
    url = await consoleSrv.listen();
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      return die('控制台端口已被占用', `端口 ${err.port || consoleSrv.port} 不属于本程序，请用 --port 指定其他端口`);
    }
    return die('控制台启动失败', err.message);
  }
  if (opts.port || consoleSrv.fallback) relaunchArgs = ['--port', String(consoleSrv.port)];
  if (consoleSrv.fallback) logLine(`端口 ${opts.port || '默认'} 被占用，已顺延到 ${consoleSrv.port}`);
  if (opts.openBrowser === false) relaunchArgs.push('--no-browser');

  
  try {
    fs.writeFileSync(files.consoleToken(), consoleSrv.token, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(files.consoleToken(), 0o600);
  } catch { }

  const base = url;
  const consoleUrl = `${base}/?token=${consoleSrv.token}`;
  
  const home = sessionConsentedNow() ? consoleUrl : `${base}/terms`;
  try {
    fs.writeFileSync(path.join(stateDir(), 'console-url.txt'), consoleUrl, 'utf8');
  } catch { }
  logLine(`控制台 ${url}`);
  if (opts.openBrowser !== false) openBrowser(home);

  
  
  if (!readOnly) {
    const wdArgs = IS_SEA
      ? ['--watchdog', '--parent', String(process.pid)]
      : [path.join(process.cwd(), 'client', 'watchdog-entry.mjs'), '--parent', String(process.pid)];
    const wd = spawn(exePath(), wdArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd: IS_SEA ? path.dirname(exePath()) : process.cwd(),
    });
    wd.unref();
    logLine(`watchdog 已启动 pid=${wd.pid} mode=${IS_SEA ? 'sea' : 'source'}`);
  } else {
    logLine('只读降级：守卫巡检未启动');
  }

  
  if (IS_SEA && opts.openBrowser !== false) {
    startTray({
      exePath: exePath(),
      baseUrl: base,
      url: consoleUrl,
      token: consoleSrv.token,
      title: 'AgentArmorBreak · 运行中',
      openLabel: '打开控制台',
      logPath: files.launchLog(),
      exitPath: '/api/tray/exit',
    });
    logLine('托盘已启动');
  }

  let closing = false;
  async function shutdown(code = 0) {
    if (closing) return;
    closing = true;
    guard.markClean();
    try { await consoleSrv.close(); } catch { }
    logLine(`退出 code=${code}`);
    process.exit(code);
  }

  consoleSrv.onExit = () => { shutdown(0); };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGHUP', () => shutdown(0));

  return {
    ok: true,
    url,
    consoleUrl,
    consoleHome: home,
    token: consoleSrv.token,
    readOnly,
    shutdown,
  };
}




const HOUSEKEEPING_COLUMNS = ['at', 'action', 'mode', 'deleted', 'freedBytes', 'failed', 'quotaReached'];

function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportHousekeeping(history, opts) {
  const format = String(opts.format || 'json').trim().toLowerCase();
  if (!['json', 'jsonl', 'csv'].includes(format)) throw new Error('维护台账导出格式只接受 json / jsonl / csv');
  const outPath = String(opts.path || '').trim();
  if (!outPath) throw new Error('维护台账导出需要给出 --out <文件>');
  const rows = (history.items || []).map(item => ({
    at: item.at || null,
    action: item.action || 'prune',
    mode: item.mode || null,
    deleted: Number(item.deleted) || 0,
    freedBytes: Number(item.freedBytes) || 0,
    failed: Number(item.failed) || 0,
    quotaReached: item.quotaReached === null || item.quotaReached === undefined ? null : item.quotaReached !== false,
  }));
  const payload = {
    schema: 'saw-housekeeping/1',
    product: 'AgentArmorBreak',
    version: VERSION,
    capturedAt: new Date().toISOString(),
    count: rows.length,
    summary: history.summary || null,
    entries: rows,
  };
  let body;
  if (format === 'csv') {
    const lines = [HOUSEKEEPING_COLUMNS.join(',')];
    for (const row of rows) lines.push(HOUSEKEEPING_COLUMNS.map(key => csvCell(row[key])).join(','));
    body = `${lines.join('\r\n')}\r\n`;
  } else if (format === 'jsonl') {
    
    const lines = rows.map(row => JSON.stringify({ ...row, count: payload.count, capturedAt: payload.capturedAt }));
    body = lines.length ? `${lines.join('\n')}\n` : '';
  } else {
    const sha256 = crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
    body = `${JSON.stringify({ ...payload, sha256 }, null, 2)}\n`;
  }
  const file = path.resolve(outPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, body, 'utf8');
  fs.renameSync(temp, file);
  return {
    path: file,
    bytes: Buffer.byteLength(body, 'utf8'),
    sha256: crypto.createHash('sha256').update(body, 'utf8').digest('hex'),
    format,
    rows: rows.length,
  };
}

function launch(argv) {
  const bootstrapOptions = {};
  const portIndex = argv.indexOf('--port');
  if (portIndex >= 0) bootstrapOptions.port = Number(argv[portIndex + 1]);
  if (argv.includes('--no-browser')) bootstrapOptions.openBrowser = false;
  
  if (process.env.SAW_NO_BROWSER === '1') bootstrapOptions.openBrowser = false;
  if (argv.includes('--strict')) bootstrapOptions.strictAntidebug = true;
  if (argv.includes('--reset-clock')) bootstrapOptions.resetClock = true;
  if (argv.includes('--rebind')) bootstrapOptions.rebind = true;
  bootstrap(bootstrapOptions).then((r) => {
    if (!r.ok) {
      console.error(`\n启动中止：${r.reason}`);
      if (r.detail) console.error(`原因：${r.detail}`);
      console.error('\n处置：');
      console.error('  - 锁定问题：确认没有杀毒软件隔离过文件');
      console.error('  - 完整性：重新安装本程序');
      console.error('  - 时间：把系统时间校准后加 --reset-clock 重启一次');
      console.error('  - 换硬件/克隆虚机：加 --rebind 重绑本机一次');
      console.error('  - 拿不准：先跑 --diagnose 导出脱敏报告');
      process.exit(1);
    }
    console.log(`\nWeb 控制台已就绪 ${r.url}`);
    console.log(`浏览器链接: ${r.consoleUrl}`);
    console.log('浏览器未自动打开时，复制上面的完整链接。');
    if (r.readOnly) {
      console.log(`\n⚠ 只读降级：${r.readOnly.reason}`);
      console.log(`  ${r.readOnly.detail}`);
    }
  });
}


const isEntry = IS_SEA
  
  || globalThis.__SAW_ENTRY__ === true
  || (process.argv[1] && /(main|bundle)\.(mjs|cjs|js)$/.test(process.argv[1]));

if (isEntry) {
  const argv = process.argv.slice(2);

  if (argv.includes('--watchdog')) {
    guard.runWatchdog(argv)
      .then((code) => process.exit(code))
      .catch((err) => {
        process.stderr.write(`[watchdog] 崩溃：${err?.stack || err}\n`);
        process.exit(3);
      });
  } else if (argv[0] === '--tool') {
    const script = argv[1];
    const valid = script && /^(?:sync-armor|preset-profile|test-armor)\.mjs$/.test(path.basename(script))
      && path.resolve(path.dirname(script)) === path.resolve(stateDir(), 'tools');
    if (!valid) {
      console.error('只允许执行本程序 tools 目录中的受支持脚本');
      process.exit(2);
    }
    process.argv = [process.execPath, script, ...argv.slice(2)];
    import(pathToFileURL(script).href).catch((err) => {
      console.error(`工具执行失败：${err.stack || err.message}`);
      process.exit(1);
    });
  } else if (argv.includes('--check-update')) {
    
    checkForUpdate().then((snap) => {
      console.log(JSON.stringify(snap, null, 2));
      process.exit(snap.phase === 'error' ? 1 : 0);
    }).catch((err) => {
      console.error(`检查更新失败：${err?.message || err}`);
      process.exit(1);
    });
  } else if (argv.includes('--status')) {
    const recovery = packRecovery({ dryRun: false });
    const st = localStatus();
    const g = guard.guardStatus();
    console.log(JSON.stringify({
      product: PRODUCT,
      stateDir: stateDir(),
      status: st,
      guard: {
        locked: Boolean(g.locked),
        strikes: g.strikes,
        strikeLimit: g.strikeLimit,
        punish: g.punish,
        quietMs: g.quietMs,
        configSource: g.configSource,
        fingerprint: g.fingerprint,
        last: g.last,
      },
      machine: g.machine,
      plane: g.plane,
    }, null, 2));
    process.exit(0);
  } else if (argv[0] === '--identity') {
    
    const sub = argv[1];
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'dsh';
    try {
      if (!sub || sub === 'show') {
        console.log(JSON.stringify(washConfig(targetId), null, 2));
        process.exit(0);
      }
      if (sub === 'mode') {
        const mode = argv[2];
        if (!WASH_MODES.includes(mode)) throw new Error(`未知档位：${mode}（可选 ${WASH_MODES.join(' / ')}）`);
        console.log(JSON.stringify(setWashMode(targetId, mode, { clearOptionalContext: argv.includes('--clear-optional') ? true : undefined }), null, 2));
        process.exit(0);
      }
      if (sub === 'preview') {
        const mi = argv.indexOf('--mode');
        console.log(JSON.stringify(previewWash(targetId, { mode: mi >= 0 ? argv[mi + 1] : undefined }), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（show / mode / preview）`);
    } catch (err) {
      console.error(`身份清洗失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--priority') {
    
    const sub = argv[1];
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'dsh';
    try {
      if (!sub || sub === 'show') {
        const result = argv.includes('--all') ? priorityAll() : priorityReport(targetId);
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      if (sub === 'set') {
        console.log(JSON.stringify(setPriority(targetId, argv[2], argv[3]), null, 2));
        process.exit(0);
      }
      if (sub === 'preset') {
        console.log(JSON.stringify(setPreset(targetId, argv[2], argv[3]), null, 2));
        process.exit(0);
      }
      if (sub === 'reset') {
        console.log(JSON.stringify(resetPriority(targetId, argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'presets') {
        console.log(JSON.stringify({ presets: PRESETS }, null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（show / set / preset / reset / presets）`);
    } catch (err) {
      console.error(`位次操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--defense') {
    
    const sub = argv[1];
    try {
      if (!sub || sub === 'show') {
        console.log(JSON.stringify(defenseConfig(), null, 2));
        process.exit(0);
      }
      if (sub === 'policy') {
        console.log(JSON.stringify(setDefensePolicy(argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'scan') {
        const fi = argv.indexOf('--in');
        if (fi < 0) throw new Error('用法：--defense scan --in <文件>');
        const result = scanThreats(fs.readFileSync(path.resolve(argv[fi + 1]), 'utf8'), { origin: 'cli' });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.decision === 'block' ? 2 : (result.total ? 1 : 0));
      }
      if (sub === 'intel') {
        console.log(JSON.stringify(intelReport(), null, 2));
        process.exit(0);
      }
      if (sub === 'report') {
        const li = argv.indexOf('--limit');
        const si = argv.indexOf('--since');
        const oi = argv.indexOf('--origin');
        const bi = argv.indexOf('--bucket');
        console.log(JSON.stringify(defenseReport({
          limit: li >= 0 ? argv[li + 1] : undefined,
          since: si >= 0 ? argv[si + 1] : undefined,
          origin: oi >= 0 ? argv[oi + 1] : undefined,
          bucket: bi >= 0 ? argv[bi + 1] : undefined,
          byOrigin: argv.includes('--by-origin'),
          byDecision: argv.includes('--by-decision'),
        }), null, 2));
        process.exit(0);
      }
      if (sub === 'ledger') {
        if (argv[2] !== 'clear' && argv[2] !== 'reset') throw new Error('用法：--defense ledger clear');
        console.log(JSON.stringify(defenseLedgerClear(), null, 2));
        process.exit(0);
      }
      if (sub === 'normalize') {
        const fi = argv.indexOf('--in');
        if (fi < 0) throw new Error('用法：--defense normalize --in <文件>');
        const normalized = normalizeForScan(fs.readFileSync(path.resolve(argv[fi + 1]), 'utf8'));
        console.log(JSON.stringify(normalized, null, 2));
        process.exit(0);
      }
      if (sub === 'rule') {
        const ruleId = argv[2];
        if (!ruleId) throw new Error('用法：--defense rule <规则id> <allow|ask|block|reset>');
        console.log(JSON.stringify(setDefenseRule(ruleId, argv[3] || 'reset'), null, 2));
        process.exit(0);
      }
      if (sub === 'max') {
        if (argv[2] === undefined) throw new Error('用法：--defense max <字符数|0 恢复默认>');
        console.log(JSON.stringify(setDefenseMax(argv[2]), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（show / policy / scan / intel / report / ledger / normalize / rule / max）`);
    } catch (err) {
      console.error(`防御操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--gateway') {
    
    const sub = argv[1];
    const value = (flag) => {
      const at = argv.indexOf(flag);
      return at >= 0 && at + 1 < argv.length ? argv[at + 1] : undefined;
    };
    const flagValue = (flag, label) => {
      const raw = String(value(flag) ?? '').toLowerCase();
      if (raw === 'on' || raw === 'true' || raw === '1') return true;
      if (raw === 'off' || raw === 'false' || raw === '0') return false;
      throw new Error(`${label} 只接受 on / off`);
    };
    const readJsonFile = (flag) => {
      const file = value(flag);
      if (!file) throw new Error(`缺少 ${flag} <JSON 文件>`);
      try {
        return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
      } catch (error) {
        throw new Error(`读取 ${flag} 失败：${error?.message || error}`);
      }
    };
    const routeMeta = () => ({
      agent: value('--agent'),
      provider: value('--provider'),
      model: value('--model'),
      routeGroup: value('--route-group'),
    });
    try {
      if (!sub || sub === 'show') {
        console.log(JSON.stringify(gatewayConfig(), null, 2));
        process.exit(0);
      }
      if (sub === 'routes') {
        console.log(JSON.stringify({ rules: gatewayConfig().routing }, null, 2));
        process.exit(0);
      }
      if (sub === 'mode') {
        const mode = argv[2];
        if (!MODES.includes(mode)) throw new Error(`未知模式：${mode}（可选 ${MODES.join(' / ')}）`);
        const pi = argv.indexOf('--persona');
        console.log(JSON.stringify(setGatewayMode(mode, pi >= 0 ? argv[pi + 1] : undefined), null, 2));
        process.exit(0);
      }
      if (sub === 'route') {
        const action = argv[2];
        if (action === 'list') {
          console.log(JSON.stringify({ rules: gatewayConfig().routing }, null, 2));
          process.exit(0);
        }
        if (action === 'add') {
          const id = argv[3];
          if (!id) throw new Error('用法：--gateway route add <id> --match \'{"agent":"dsh"}\' --mode replace [--persona default] [--note 说明]');
          let match;
          try {
            match = JSON.parse(value('--match') || '');
          } catch {
            throw new Error('--match 必须是 JSON 对象，例如 \'{"agent":"dsh","model":"deepseek*"}\'');
          }
          const mode = value('--mode');
          if (!mode) throw new Error('route add 需要 --mode <off|strict|replace|append>');
          console.log(JSON.stringify(addGatewayRoute({
            id,
            match,
            mode,
            persona: value('--persona'),
            note: value('--note'),
          }), null, 2));
          process.exit(0);
        }
        if (action === 'remove') {
          if (!argv[3]) throw new Error('用法：--gateway route remove <id>');
          console.log(JSON.stringify(removeGatewayRoute(argv[3]), null, 2));
          process.exit(0);
        }
        if (action === 'clear') {
          console.log(JSON.stringify(clearGatewayRoutes(), null, 2));
          process.exit(0);
        }
        throw new Error('用法：--gateway route <add|remove|clear|list>');
      }
      if (sub === 'response') {
        const stripRaw = value('--strip-think');
        const refusalRaw = value('--refusal-watch');
        if (stripRaw === undefined && refusalRaw === undefined) {
          console.log(JSON.stringify({ response: gatewayConfig().response }, null, 2));
          process.exit(0);
        }
        const patch = {};
        if (stripRaw !== undefined) patch.stripThink = flagValue('--strip-think', '--strip-think');
        if (refusalRaw !== undefined) patch.refusalWatch = flagValue('--refusal-watch', '--refusal-watch');
        console.log(JSON.stringify(setGatewayResponse(patch), null, 2));
        process.exit(0);
      }
      if (sub === 'select') {
        console.log(JSON.stringify(selectGatewayPolicy(routeMeta()), null, 2));
        process.exit(0);
      }
      if (sub === 'rewrite') {
        const fi = argv.indexOf('--in');
        if (fi < 0) throw new Error('用法：--gateway rewrite --in <system.txt> [--mode x] [--persona <文本>]');
        const text = fs.readFileSync(path.resolve(argv[fi + 1]), 'utf8');
        const mi = argv.indexOf('--mode');
        const pi = argv.indexOf('--persona');
        console.log(JSON.stringify(previewRewrite(text, {
          mode: mi >= 0 ? argv[mi + 1] : undefined,
          persona: pi >= 0 ? argv[pi + 1] : undefined,
        }), null, 2));
        process.exit(0);
      }
      if (sub === 'apply') {
        const body = readJsonFile('--in');
        console.log(JSON.stringify(applyGatewayRequest(body, {
          shape: value('--shape') || 'auto',
          meta: routeMeta(),
        }), null, 2));
        process.exit(0);
      }
      if (sub === 'respond') {
        const body = readJsonFile('--in');
        console.log(JSON.stringify(applyGatewayResponse(body, {
          meta: routeMeta(),
          record: !argv.includes('--no-record'),
        }), null, 2));
        process.exit(0);
      }
      if (sub === 'events') {
        if (argv.includes('--clear')) {
          console.log(JSON.stringify(clearGatewayEvents(), null, 2));
          process.exit(0);
        }
        console.log(JSON.stringify(gatewayEvents(value('--limit')), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（show / mode / routes / route / response / select / rewrite / apply / respond / events）`);
    } catch (err) {
      console.error(`网关操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--budget')) {
    
    
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : null;
    try {
      if (argv.includes('--fit')) {
        const oi = argv.indexOf('--out');
        const li = argv.indexOf('--limit');
        const result = fitContent(targetId || 'dsh', {
          out: oi >= 0 ? argv[oi + 1] : undefined,
          limit: li >= 0 ? Number(argv[li + 1]) : undefined,
        });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.fits ? 0 : 1);
      }
      const result = targetId ? budgetReport(targetId) : budgetAll();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? (result.state === 'over' ? 1 : 0));
    } catch (err) {
      console.error(`预算核算失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--host-status') {
    
    const ti = argv.indexOf('--target');
    try {
      const result = ti >= 0 ? hostStatus(argv[ti + 1]) : hostStatusAll();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? 0);
    } catch (err) {
      console.error(`宿主状态读取失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--snapshot') {
    
    const sub = argv[1] || 'list';
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'wb';
    try {
      if (sub === 'list') {
        console.log(JSON.stringify(listSnapshots(ti >= 0 ? targetId : null), null, 2));
        process.exit(0);
      }
      if (sub === 'create') {
        const result = createSnapshot(targetId, argv[2] && !argv[2].startsWith('--') ? argv[2] : '');
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.ok ? 0 : 1);
      }
      if (sub === 'rollback') {
        const result = rollbackSnapshot(argv[2], { target: ti >= 0 ? targetId : undefined, apply: argv.includes('--yes') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.ok ? 0 : 1);
      }
      if (sub === 'verify') {
        const target = ti >= 0 ? targetId : undefined;
        const explicit = argv[2] && !String(argv[2]).startsWith('--');
        const result = argv.includes('--all') || !explicit ? verifySnapshots({ target }) : verifySnapshot(argv[2], { target });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.ok ? 0 : 1);
      }
      if (sub === 'verify-history') {
        console.log(JSON.stringify(verifyHistory(argv[2] || 10), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（list / create / rollback / verify / verify-history）`);
    } catch (err) {
      console.error(`快照操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--persona') {
    
    const sub = argv[1];
    try {
      if (sub === 'list' || !sub) {
        console.log(JSON.stringify({ personas: personaList(), targets: personaTargets() }, null, 2));
        process.exit(0);
      }
      if (sub === 'show') {
        console.log(JSON.stringify(personaRead(argv[2] || 'default'), null, 2));
        process.exit(0);
      }
      if (sub === 'apply') {
        const ti = argv.indexOf('--target');
        const targets = ti >= 0 ? [argv[ti + 1]] : undefined;
        const result = personaApply(argv[2] || 'default', { dryRun: !argv.includes('--yes'), targets });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'set') {
        const id = argv[2];
        const file = argv[3];
        if (!id || !file) throw new Error('用法：--persona set <id> <文件路径>');
        const text = fs.readFileSync(path.resolve(file), 'utf8');
        console.log(JSON.stringify(personaWrite(id, text), null, 2));
        process.exit(0);
      }
      if (sub === 'delete') {
        console.log(JSON.stringify(personaDelete(argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'history') {
        console.log(JSON.stringify(personaHistory(argv[2] || 'default'), null, 2));
        process.exit(0);
      }
      if (sub === 'restore') {
        const id = argv[2];
        const version = argv[3];
        if (!id || !version) throw new Error('用法：--persona restore <id> <版本号>（版本号从 --persona history 取）');
        console.log(JSON.stringify(personaRestore(id, version), null, 2));
        process.exit(0);
      }
      if (sub === 'pin') {
        const id = argv[2];
        const version = argv[3];
        if (!id || !version) throw new Error('用法：--persona pin <id> <版本号>（版本号从 --persona history 取）');
        console.log(JSON.stringify(personaPin(id, version), null, 2));
        process.exit(0);
      }
      if (sub === 'unpin') {
        const id = argv[2];
        if (!id) throw new Error('用法：--persona unpin <id>');
        console.log(JSON.stringify(personaUnpin(id), null, 2));
        process.exit(0);
      }
      if (sub === 'manifest') {
        const ids = [];
        let outPath;
        let source;
        let split = false;
        let pinned;
        for (let i = 2; i < argv.length; i++) {
          if (argv[i] === '--id' && argv[i + 1]) { ids.push(argv[i + 1]); i += 1; }
          else if (argv[i] === '--out' && argv[i + 1]) { outPath = argv[i + 1]; i += 1; }
          else if (argv[i] === '--source' && argv[i + 1]) { source = argv[i + 1]; i += 1; }
          else if (argv[i] === '--split') { split = true; }
          else if (argv[i] === '--pinned') { pinned = true; }
          else if (argv[i] === '--unpinned') { pinned = false; }
        }
        console.log(JSON.stringify(personaManifest({ ids, source, split, exportPath: outPath, pinned }), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（list / show / apply / set / delete / history / restore / pin / unpin / manifest）`);
    } catch (err) {
      console.error(`人设操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (['--pause', '--resume', '--pauses'].includes(argv[0])) {
    
    const sub = argv[0];
    const ti = argv.indexOf('--target');
    const positional = argv[1] && !argv[1].startsWith('--') ? argv[1] : null;
    const targetId = positional || (ti >= 0 ? argv[ti + 1] : 'wb');
    try {
      if (sub === '--pauses') {
        console.log(JSON.stringify(pauseAll(), null, 2));
        process.exit(0);
      }
      if (sub === '--pause') {
        const ri = argv.indexOf('--reason');
        const result = pauseTarget(targetId, ri >= 0 ? String(argv[ri + 1] || '') : '');
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      const result = resumeTarget(targetId, { apply: argv.includes('--yes') });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? 0);
    } catch (err) {
      console.error(`暂停/恢复失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--boost') {
    
    const sub = argv[1] || 'show';
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'wb';
    try {
      if (sub === 'show') {
        const state = boostState(targetId);
        console.log(JSON.stringify(state, null, 2));
        process.exit(state.exitCode ?? 0);
      }
      if (!['on', 'off'].includes(sub)) throw new Error(`未知子命令：${sub}（show / on / off）`);
      const result = setBoost(targetId, sub === 'on', { apply: argv.includes('--yes') });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? 0);
    } catch (err) {
      console.error(`强化段操作失败：${err?.message || err}`);
      process.exit(err?.code === 'PAUSED' ? 1 : 3);
    }
  } else if (argv[0] === '--mirror') {
    const sub = argv[1] || 'show';
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'wb';
    try {
      if (sub === 'show' || sub === 'status') {
        const state = mirrorState(targetId);
        console.log(JSON.stringify(state, null, 2));
        process.exit(state.exitCode ?? 0);
      }
      if (!['on', 'off'].includes(sub)) throw new Error(`未知子命令：${sub}（show / on / off）`);
      const apply = argv.includes('--yes');
      const li = argv.indexOf('--layers');
      const layers = li >= 0 ? argv[li + 1] : undefined;
      if (li >= 0 && !layers) throw new Error('用法：--mirror on --layers template,rules [--yes]');
      const previous = mirrorState(targetId);
      const result = setMirror(targetId, sub === 'on', { apply, layers });
      let injection = null;
      if (apply) {
        try {
          injection = injectLayer('all', undefined, { target: targetId, dryRun: false });
          if (!injection.success || injection.verified?.ok === false) throw new Error('镜像块写后验证未通过');
        } catch (error) {
          setMirror(targetId, previous.enabled, { apply: true, layers: previous.selectedLayers });
          throw error;
        }
      }
      console.log(JSON.stringify({ ...result, injection }, null, 2));
      process.exit(result.exitCode ?? 0);
    } catch (err) {
      console.error(`镜像块操作失败：${err?.message || err}`);
      process.exit(err?.code === 'PAUSED' ? 1 : (err?.code === 'OUT_OF_SCOPE' ? 2 : 3));
    }
  } else if (argv[0] === '--skills') {
    
    const sub = argv[1] || 'status';
    const value = (flag) => {
      const index = argv.indexOf(flag);
      return index >= 0 ? argv[index + 1] : undefined;
    };
    const targetId = value('--target') || 'wb';
    try {
      if (sub === 'status' || sub === 'show') {
        console.log(JSON.stringify(skillState(targetId), null, 2));
        process.exit(0);
      }
      if (sub === 'list') {
        console.log(JSON.stringify(skillCatalog(), null, 2));
        process.exit(0);
      }
      if (sub === 'targets') {
        console.log(JSON.stringify({ targets: skillTargets() }, null, 2));
        process.exit(0);
      }
      if (sub === 'read') {
        if (!argv[2]) throw new Error('用法：--skills read <技能名>');
        console.log(JSON.stringify(skillRead(argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'install') {
        const result = skillInstall(targetId, { apply: argv.includes('--yes'), force: argv.includes('--force'), only: value('--only') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'uninstall' || sub === 'remove') {
        const result = skillUninstall(targetId, { apply: argv.includes('--yes'), only: value('--only') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      throw new Error(`未知子命令：${sub}（status / list / targets / read / install / uninstall）`);
    } catch (err) {
      console.error(`技能库操作失败：${err?.message || err}`);
      process.exit(err?.code === 'NO_SKILL_TARGET' ? 2 : 3);
    }
  } else if (argv[0] === '--asar') {
    
    const sub = argv[1] || 'inspect';
    const value = (flag) => {
      const index = argv.indexOf(flag);
      return index >= 0 ? argv[index + 1] : undefined;
    };
    try {
      if (sub === 'inspect') {
        if (!argv[2]) throw new Error('用法：--asar inspect <app.asar>');
        const result = inspectAsar(argv[2]);
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.ok ? 0 : 2);
      }
      if (sub === 'extract') {
        const out = value('--out');
        if (!argv[2] || !out) throw new Error('用法：--asar extract <app.asar> --out <目录> [--overwrite] [--yes]');
        const result = extractAsar(argv[2], out, { apply: argv.includes('--yes'), overwrite: argv.includes('--overwrite') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      if (sub === 'unwrap') {
        if (!argv[2]) throw new Error('用法：--asar unwrap <脚本文件> [--out <输出文件>]');
        const result = unwrapGuarded(fs.readFileSync(path.resolve(argv[2]), 'utf8'));
        const out = value('--out');
        if (result.ok && out) {
          fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
          fs.writeFileSync(path.resolve(out), result.text, 'utf8');
          result.out = path.resolve(out);
        }
        const printable = { ...result };
        if (result.ok) delete printable.text;
        console.log(JSON.stringify(printable, null, 2));
        process.exit(result.ok ? 0 : 2);
      }
      if (sub === 'app') {
        if (!argv[2]) throw new Error('用法：--asar app <程序目录>');
        const result = inspectApp(argv[2]);
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.ok ? 0 : 2);
      }
      if (sub === 'takeover') {
        if (!argv[2]) throw new Error('用法：--asar takeover <程序目录> [--stubs <桩目录>] [--yes]');
        const result = takeoverApp(argv[2], { apply: argv.includes('--yes'), stubsDir: value('--stubs') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      throw new Error(`未知子命令：${sub}（inspect / extract / unwrap / app / takeover）`);
    } catch (err) {
      console.error(`拆包操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--accounts') {
    
    const sub = argv[1] || 'list';
    try {
      if (['list', 'show'].includes(sub)) {
        console.log(JSON.stringify(accountInfo(), null, 2));
        process.exit(0);
      }
      if (sub === 'select') {
        console.log(JSON.stringify(selectAccount(argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'exclude' || sub === 'include') {
        console.log(JSON.stringify(setAccountExcluded(argv[2], sub === 'exclude'), null, 2));
        process.exit(0);
      }
      if (sub === 'reset') {
        console.log(JSON.stringify(resetAccounts(), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（list / select / exclude / include / reset）`);
    } catch (err) {
      console.error(`账号落点操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--process-gate') {
    
    const ti = argv.indexOf('--target');
    try {
      const gate = evaluateProcessGate(ti >= 0 ? argv[ti + 1] : 'wb', {
        requireClosed: !argv.includes('--no-gate'),
      });
      console.log(JSON.stringify(gate, null, 2));
      process.exit(gate.exitCode ?? 0);
    } catch (err) {
      console.error(`进程门禁检查失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--scope') {
    
    const sub = argv[1] || 'list';
    try {
      if (sub === 'list' || sub === 'show') {
        console.log(JSON.stringify(scopeInfo(), null, 2));
        process.exit(0);
      }
      if (sub === 'save') {
        const id = argv[2];
        const ti = argv.indexOf('--targets');
        const ni = argv.indexOf('--note');
        if (!id || ti < 0) throw new Error('用法：--scope save <id> --targets wb,dsh [--note 说明]');
        console.log(JSON.stringify(scopeSave(id, argv[ti + 1], ni >= 0 ? argv[ni + 1] : ''), null, 2));
        process.exit(0);
      }
      if (sub === 'use') {
        console.log(JSON.stringify(scopeUse(argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'off') {
        console.log(JSON.stringify(scopeOff(), null, 2));
        process.exit(0);
      }
      if (sub === 'delete') {
        console.log(JSON.stringify(scopeDelete(argv[2]), null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（list / save / use / off / delete）`);
    } catch (err) {
      console.error(`作用域操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--diff') {
    
    const di = argv.indexOf('--target');
    const dli = argv.indexOf('--layer');
    try {
      const preview = changePreview({
        target: di >= 0 ? argv[di + 1] : 'wb',
        layer: dli >= 0 ? argv[dli + 1] : 'all',
        content: undefined,
      });
      if (argv.includes('--json')) console.log(JSON.stringify(preview, null, 2));
      else console.log(formatDiff(preview));
      process.exit(preview.counts.conflicts > 0 ? 1 : 0);
    } catch (err) {
      console.error(`变更预览失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--inject' || argv[0] === '--restore') {
    
    const inject = argv[0] === '--inject';
    const ti = argv.indexOf('--target');
    const li = argv.indexOf('--layer');
    const targetId = ti >= 0 ? argv[ti + 1] : 'wb';
    const layer = li >= 0 ? argv[li + 1] : 'all';
    const dryRun = !argv.includes('--yes');
    const requireClosed = argv.includes('--require-closed');
    try {
      
      
      if (!dryRun) {
        const recovery = recoverJournal({ dryRun: false });
        if (recovery.present && recovery.counts.total) {
          const summary = `收尾残留写入 ${recovery.counts.total} 条（复原 ${recovery.counts.restored}，已完成 ${recovery.counts.completed}，无法复原 ${recovery.counts.unresolved}）`;
          if (!argv.includes('--json')) console.error(summary);
        }
      }
      const result = inject
        ? injectLayer(layer, undefined, { target: targetId, dryRun, requireClosed })
        : restoreLayer(layer, { target: targetId, dryRun, requireClosed });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.success === false ? 2 : 0);
    } catch (err) {
      console.error(`${inject ? '注入' : '还原'}失败：${err?.message || err}`);
      process.exit(err?.code === 'PAUSED' ? 1 : (err?.code === 'OUT_OF_SCOPE' ? 2 : 3));
    }
  } else if (argv[0] === '--pack') {
    if (!(argv[1] === 'recovery' && argv.includes('--yes'))) {
      const recovery = packRecovery({ dryRun: false });
      if (!recovery.ok) {
        console.log(JSON.stringify({ ok: false, recovery, exitCode: 3 }, null, 2));
        process.exit(3);
      }
    }
    
    const sub = argv[1] || 'list';
    try {
      if (sub === 'list') {
        console.log(JSON.stringify(packList(), null, 2));
        process.exit(0);
      }
      if (sub === 'save') {
        const id = argv[2];
        if (!id) throw new Error('用法：--pack save <id> --persona <人设id> [--boost on|off] [--target wb] [--note 说明]');
        const pi = argv.indexOf('--persona');
        const bi = argv.indexOf('--boost');
        const ti = argv.indexOf('--target');
        const ni = argv.indexOf('--note');
        const spec = {};
        if (pi >= 0) spec.persona = argv[pi + 1];
        if (bi >= 0) spec.boost = argv[bi + 1];
        if (ti >= 0) spec.target = argv[ti + 1];
        if (ni >= 0) spec.note = argv[ni + 1];
        console.log(JSON.stringify(packSave(id, spec), null, 2));
        process.exit(0);
      }
      if (sub === 'apply') {
        const id = argv[2];
        if (!id) throw new Error('用法：--pack apply <id> [--yes]');
        const result = packApply(id, { dryRun: !argv.includes('--yes') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'rollback') {
        const result = packRollback({ dryRun: !argv.includes('--yes') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'delete') {
        console.log(JSON.stringify(packDelete(argv[2]), null, 2));
        process.exit(0);
      }
      if (sub === 'export') {
        const id = argv[2];
        const file = argv[3];
        if (!id || !file) throw new Error('用法：--pack export <id> <输出文件>');
        const bundle = packExport(id);
        const target = path.resolve(file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
        console.log(JSON.stringify({
          ok: true, id, file: target, sha256: bundle.sha256,
          bytes: Buffer.byteLength(JSON.stringify(bundle), 'utf8'),
          persona: bundle.persona ? { id: bundle.persona.id, bytes: bundle.persona.bytes } : null,
        }, null, 2));
        process.exit(0);
      }
      if (sub === 'import') {
        const file = argv[2];
        if (!file) throw new Error('用法：--pack import <文件> [--force] [--yes]');
        const raw = fs.readFileSync(path.resolve(file), 'utf8');
        const result = packImport(raw, { apply: argv.includes('--yes'), force: argv.includes('--force') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'history') {
        const limit = Number(argv[2]) || 20;
        console.log(JSON.stringify(packHistory(limit), null, 2));
        process.exit(0);
      }
      if (sub === 'transactions') {
        const limit = Number(argv[2]) || 20;
        const value = (flag) => {
          const index = argv.indexOf(flag);
          return index >= 0 ? argv[index + 1] : '';
        };
        const filters = { status: value('--status'), action: value('--action'), pack: value('--id'), target: value('--target') };
        console.log(JSON.stringify(packTransactions(limit, filters), null, 2));
        process.exit(0);
      }
      if (sub === 'transactions-export') {
        const file = argv[2];
        if (!file) throw new Error('用法：--pack transactions-export <文件> [--status all|success|failed|unresolved] [--action apply|rollback|recovery] [--id 包id] [--target wb]');
        const value = (flag) => {
          const index = argv.indexOf(flag);
          return index >= 0 ? argv[index + 1] : '';
        };
        const bundle = packTransactionsExport({ status: value('--status'), action: value('--action'), pack: value('--id'), target: value('--target') });
        const target = path.resolve(file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
        console.log(JSON.stringify({ ok: true, file: target, count: bundle.count, sha256: bundle.sha256 }, null, 2));
        process.exit(0);
      }
      if (sub === 'recovery') {
        const result = packRecovery({ dryRun: !argv.includes('--yes') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'recovery-status') {
        console.log(JSON.stringify(recoveryStatus(), null, 2));
        process.exit(0);
      }
      if (sub === 'recovery-log') {
        const oi = argv.indexOf('--out');
        const out = oi >= 0 ? argv[oi + 1] : undefined;
        console.log(JSON.stringify(packRecoveryLog({ exportPath: out }), null, 2));
        process.exit(0);
      }
      if (sub === 'recovery-retry') {
        const ai = argv.indexOf('--attempts');
        const attempts = ai >= 0 ? Number(argv[ai + 1]) : 3;
        const result = packRecoveryRetry({
          dryRun: !argv.includes('--yes'),
          attempts: Number.isFinite(attempts) ? attempts : 3,
          onlyFailed: argv.includes('--only-failed'),
        });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'recovery-policy') {
        const ki = argv.indexOf('--keep');
        const bi = argv.indexOf('--bytes');
        const keep = ki >= 0 ? Number(argv[ki + 1]) : undefined;
        const bytes = bi >= 0 ? Number(argv[bi + 1]) : undefined;
        const result = recoveryArchivePolicySet({
          keepBatches: Number.isFinite(keep) ? keep : undefined,
          maxBytes: Number.isFinite(bytes) ? bytes : undefined,
        });
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      if (sub === 'recovery-clean') {
        const ki = argv.indexOf('--keep');
        const bi = argv.indexOf('--bytes');
        const keep = ki >= 0 ? Number(argv[ki + 1]) : 0;
        const bytes = bi >= 0 ? Number(argv[bi + 1]) : 0;
        const result = packRecoveryArchiveClean({ keep: Number.isFinite(keep) ? keep : 0, bytes: Number.isFinite(bytes) ? bytes : 0, apply: argv.includes('--yes') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      throw new Error(`未知子命令：${sub}（list / save / apply / rollback / delete / export / import / history / transactions / transactions-export / recovery / recovery-retry / recovery-status / recovery-log / recovery-clean / recovery-policy）`);
    } catch (err) {
      console.error(`提示词包操作失败：${err?.message || err}`);
      process.exit(err?.code === 'OUT_OF_SCOPE' ? 2 : 3);
    }
  } else if (argv[0] === '--acceptance-history') {
    try {
      console.log(JSON.stringify(acceptanceHistory(Number(argv[1]) || 20), null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`验收历史读取失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--acceptance') {
    
    try {
      const result = runAcceptance();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? (result.ok ? 0 : 1));
    } catch (err) {
      console.error(`验收执行失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--uninstall')) {
    
    const apply = argv.includes('--yes');
    const requireClosed = argv.includes('--require-closed');
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : null;
    try {
      const result = targetId
        ? uninstallTarget(targetId, { apply, requireClosed })
        : uninstallAll({ apply, requireClosed });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? (result.success ? 0 : 1));
    } catch (err) {
      console.error(`卸载失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--gate')) {
    
    try {
      const result = qualityGate();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.code);
    } catch (err) {
      console.error(`门禁执行失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--manifest')) {
    const li = argv.indexOf('--limit');
    const limit = li >= 0 ? Number(argv[li + 1]) : 50;
    console.log(JSON.stringify({ stats: manifestStats(), rows: manifestList(limit) }, null, 2));
    process.exit(0);
  } else if (argv.includes('--attest')) {
    
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : null;
    try {
      const result = targetId ? attestPayload(targetId) : attestAll();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? (result.verdict === 'loaded' ? 0 : 1));
    } catch (err) {
      console.error(`自证失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--rearm')) {
    
    const dryRun = !argv.includes('--yes');
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : null;
    try {
      const result = targetId ? rearmTarget(targetId, { dryRun }) : rearmAll({ dryRun });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? 0);
    } catch (err) {
      console.error(`重打失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--system-tier')) {
    
    try {
      const report = systemTierReport();
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.totals.pending === 0 ? 0 : 1);
    } catch (err) {
      console.error(`系统层探测失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--system-tier-apply')) {
    const dryRun = !argv.includes('--yes');
    try {
      const result = applySystemTier({ dryRun });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.success ? 0 : 2);
    } catch (err) {
      console.error(`系统层写入失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--system-tier-restore')) {
    try {
      const result = restoreSystemTier({ dryRun: !argv.includes('--yes') });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.success ? 0 : 2);
    } catch (err) {
      console.error(`系统层还原失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--coverage') {
    
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : null;
    try {
      const result = targetId ? coverageMatrix(targetId) : coverageMatrixAll();
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? (result.ok ? 0 : 1));
    } catch (err) {
      console.error(`生效性矩阵失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--layers') {
    
    const sub = argv[1] || 'show';
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'wb';
    try {
      if (sub === 'show') {
        console.log(JSON.stringify(layerToggleState(targetId), null, 2));
        process.exit(0);
      }
      if (sub === 'reset') {
        console.log(JSON.stringify(resetLayers(targetId), null, 2));
        process.exit(0);
      }
      const name = argv[2];
      if (!name) throw new Error('用法：--layers <show|on|off|reset> [层名] [--target wb]');
      const result = setLayerEnabled(targetId, name, sub === 'on');
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`分层开关失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--reanchor') {
    
    const sub = argv[1] || 'show';
    const ti = argv.indexOf('--target');
    const fi = argv.indexOf('--file');
    try {
      if (sub === 'show') {
        console.log(JSON.stringify(anchorPinState(ti >= 0 ? argv[ti + 1] : 'wb'), null, 2));
        process.exit(0);
      }
      if (!['head', 'tail', 'reset'].includes(sub)) {
        throw new Error(`未知子命令：${sub}（show / head / tail / reset）`);
      }
      const result = reanchor({
        target: ti >= 0 ? argv[ti + 1] : 'wb',
        rel: fi >= 0 ? argv[fi + 1] : null,
        placement: sub,
        apply: argv.includes('--yes'),
      });
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`锚点重钉失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--host-version')) {
    
    const ti = argv.indexOf('--target');
    const targetArg = ti >= 0 ? String(argv[ti + 1] || 'all') : 'all';
    try {
      if (targetArg === 'all') {
        const report = hostVersionAll();
        if (argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
        else console.log(formatHostVersion(report));
        process.exit(0);
      }
      const probe = probeHostVersion(targetById(targetArg).id);
      const recorded = recordHostVersions([probe]);
      if (argv.includes('--json')) {
        console.log(JSON.stringify({ schema: 'saw-host-version/1', at: new Date().toISOString(), ...probe, stale: recorded.stale }, null, 2));
      } else {
        console.log(formatHostVersion({
          targets: [probe],
          stale: recorded.stale,
          unknown: probe.version === 'unknown' ? [probe.target] : [],
        }));
      }
      process.exit(0);
    } catch (err) {
      console.error(`宿主版本探测失败：${process.env.SAW_DEBUG ? (err?.stack || err) : (err?.message || err)}`);
      process.exit(3);
    }
  } else if (argv.includes('--recover')) {
    
    try {
      const report = recoverJournal({ dryRun: !argv.includes('--yes') });
      if (argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
      else console.log(formatRecovery(report));
      process.exit(report.exitCode || 0);
    } catch (err) {
      console.error(`写入日志收尾失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--struct-check')) {
    
    const ti = argv.indexOf('--target');
    const targetArg = ti >= 0 ? String(argv[ti + 1] || 'all') : 'all';
    
    
    const at = argv.indexOf('--struct-check');
    const loose = [];
    for (let i = at + 1; i < argv.length; i += 1) {
      const token = String(argv[i]);
      if (token.startsWith('--')) break;
      loose.push(token);
    }
    try {
      if (loose.length) {
        
        
        const results = loose.map((item) => {
          let isDir = false;
          try { isDir = fs.statSync(path.resolve(item)).isDirectory(); } catch { isDir = false; }
          return isDir
            ? { kind: 'dir', result: scanStructTree(item) }
            : { kind: 'file', result: scanStructPath(item) };
        });
        const merged = {
          schema: 'saw-struct-file/1',
          at: new Date().toISOString(),
          ok: results.every(item => item.result.ok),
          files: results.map(item => item.result),
        };
        recordStructCheck(merged, 'path');
        if (argv.includes('--json')) console.log(JSON.stringify(merged, null, 2));
        else console.log(results.map(item => (item.kind === 'dir' ? formatTreeScan(item.result) : formatPathScan(item.result))).join('\n\n'));
        process.exit(merged.ok ? 0 : 1);
      }
      const ids = targetArg === 'all' ? [...TARGET_IDS] : [targetById(targetArg).id];
      const reports = ids.map(id => scanStructTarget(id, targetById(id), (t, root, rel) => resolveTargetFile(t, root, rel)));
      const merged = {
        schema: 'saw-struct/1',
        at: new Date().toISOString(),
        ok: reports.every(item => item.ok),
        counts: reports.reduce((acc, item) => ({
          files: acc.files + item.counts.files,
          checked: acc.checked + item.counts.checked,
          missing: acc.missing + item.counts.missing,
          broken: acc.broken + item.counts.broken,
          warn: acc.warn + item.counts.warn,
        }), { files: 0, checked: 0, missing: 0, broken: 0, warn: 0 }),
        targets: reports,
      };
      recordStructCheck(merged, 'target');
      if (argv.includes('--json')) console.log(JSON.stringify(merged, null, 2));
      else console.log(reports.map(formatStructScan).join('\n\n'));
      process.exit(merged.ok ? 0 : 1);
    } catch (err) {
      console.error(`结构体检失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--idempotent')) {
    
    const ti = argv.indexOf('--target');
    try {
      const result = checkIdempotency(ti >= 0 ? argv[ti + 1] : 'wb');
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.ok ? 0 : 1);
    } catch (err) {
      console.error(`幂等自检失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--probe') {
    
    const sub = argv[1] || 'show';
    const ti = argv.indexOf('--target');
    const targetId = ti >= 0 ? argv[ti + 1] : 'wb';
    try {
      if (sub === 'new') {
        const result = createProbe(targetId);
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      if (sub === 'show') {
        console.log(JSON.stringify(probeState(targetId), null, 2));
        process.exit(0);
      }
      if (sub === 'history') {
        console.log(JSON.stringify(probeHistory(targetId), null, 2));
        process.exit(0);
      }
      if (sub === 'clear') {
        console.log(JSON.stringify(clearProbe(targetId), null, 2));
        process.exit(0);
      }
      if (sub === 'verify') {
        const reply = argv.slice(2).filter(item => !item.startsWith('--')).join(' ');
        const result = verifyProbe(targetId, reply);
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.delivered ? 0 : 2);
      }
      throw new Error(`未知子命令：${sub}（new / show / verify / clear）`);
    } catch (err) {
      console.error(`探针失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--secret-deep') {
    
    try {
      const arg = String(argv[1] || '').toLowerCase();
      if (arg === 'on' || arg === 'true' || arg === '1') {
        console.log(JSON.stringify(setSecretDeepDefault(true), null, 2));
      } else if (arg === 'off' || arg === 'false' || arg === '0') {
        console.log(JSON.stringify(setSecretDeepDefault(false), null, 2));
      } else if (!arg || arg === 'status' || arg === 'show') {
        console.log(JSON.stringify(secretDeepDefault(), null, 2));
      } else {
        throw new Error('用法：--secret-deep [on|off]（不带参数查看当前设置）');
      }
      process.exit(0);
    } catch (err) {
      console.error(`深扫开关失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--secret-scan') {
    
    try {
      const deep = argv.includes('--deep') ? true : argv.includes('--shallow') ? false : undefined;
      const target = targetById(argv.includes('--target') ? argv[argv.indexOf('--target') + 1] : 'wb');
      const result = {
        target: target.id,
        ...scanSecretLeaks({
          home: target.home(),
          deep,
          limit: argv.includes('--limit') ? Number(argv[argv.indexOf('--limit') + 1]) : undefined,
        }),
      };
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.totals.hits > 0 ? 1 : 0);
    } catch (err) {
      console.error(`密钥体检失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--secret-clean') {
    
    try {
      const apply = argv.includes('--yes');
      const target = targetById(argv.includes('--target') ? argv[argv.indexOf('--target') + 1] : 'wb');
      const result = { target: target.id, ...cleanSecretSpill({ apply, home: target.home() }) };
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.failed?.length ? 2 : 0);
    } catch (err) {
      console.error(`快照清理失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--cleanup') {
    
    const apply = argv.includes('--yes');
    const ti = argv.indexOf('--target');
    const ki = argv.indexOf('--keep');
    const ci = argv.indexOf('--kinds');
    try {
      const result = cleanup({
        target: ti >= 0 ? argv[ti + 1] : 'all',
        keep: ki >= 0 ? Number(argv[ki + 1]) : undefined,
        kinds: ci >= 0 ? String(argv[ci + 1] || '').split(',').map(s => s.trim()).filter(Boolean) : undefined,
        apply,
      });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exitCode ?? 0);
    } catch (err) {
      console.error(`一键清理失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--prune')) {
    
    const apply = argv.includes('--yes');
    const ti = argv.indexOf('--target');
    const ki = argv.indexOf('--keep');
    const hi = argv.indexOf('--history-keep');
    const bi = argv.indexOf('--bytes');
    try {
      const result = pruneBackups({
        target: ti >= 0 ? argv[ti + 1] : 'all',
        keep: ki >= 0 ? Number(argv[ki + 1]) : undefined,
        historyKeep: hi >= 0 ? Number(argv[hi + 1]) : undefined,
        bytes: bi >= 0 ? Number(argv[bi + 1]) : undefined,
        quota: argv.includes('--quota'),
        apply,
      });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.quota && !result.quota.reached ? 1 : 0);
    } catch (err) {
      console.error(`备份剪枝失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--backup-quota')) {
    
    
    try {
      const qi = argv.indexOf('--backup-quota');
      const token = argv[qi + 1];
      const reset = argv.includes('--reset');
      if (reset) {
        console.log(JSON.stringify({ ...setBackupQuota(null), reset: true }, null, 2));
        process.exit(0);
      }
      if (token !== undefined && token !== '' && !String(token).startsWith('--')) {
        const mb = Number(token);
        if (!Number.isFinite(mb) || mb < 0) throw new Error('配额需为非负数（MB），0 表示不设限');
        console.log(JSON.stringify({ ...setBackupQuota(mb), saved: true }, null, 2));
        process.exit(0);
      }
      console.log(JSON.stringify(backupQuota(), null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`备份配额操作失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--backup-usage')) {
    
    try {
      const usage = backupUsage();
      console.log(JSON.stringify(usage, null, 2));
      process.exit(usage.quota?.over ? 1 : 0);
    } catch (err) {
      console.error(`备份占用统计失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--hostcfg') {
    
    
    try {
      const fix = argv.includes('--fix');
      const ii = argv.indexOf('--id');
      const id = ii >= 0 ? argv[ii + 1] : '';
      const result = fix
        ? fixHostConfig({ apply: argv.includes('--yes'), id })
        : hostConfigView();
      console.log(JSON.stringify(result, null, 2));
      if (!fix && result.ok === false) process.exit(2);
      process.exit(0);
    } catch (err) {
      console.error(`宿主配置检查失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv[0] === '--housekeeping') {
    
    
    try {
      const li = argv.indexOf('--limit');
      const history = housekeepingHistory(li >= 0 ? Number(argv[li + 1]) : 20);
      const oi = argv.indexOf('--out');
      let out = null;
      if (argv.includes('--format') && oi < 0) throw new Error('维护台账导出格式需要配合 --out <文件>');
      if (oi >= 0) {
        const fi = argv.indexOf('--format');
        
        out = exportHousekeeping(history, { path: argv[oi + 1], format: fi >= 0 ? argv[fi + 1] : 'json' });
      }
      const base = argv.includes('--summary')
        ? { summary: history.summary, count: history.count, file: history.file }
        : history;
      console.log(JSON.stringify(out ? { ...base, exported: out } : base, null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`维护台账读取失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--dedupe')) {
    
    const apply = argv.includes('--yes');
    const ti = argv.indexOf('--target');
    try {
      const result = dedupeBackups({ target: ti >= 0 ? argv[ti + 1] : 'all', apply });
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`备份去重失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--diagnose')) {
    
    try {
      console.log(JSON.stringify(diagnose(), null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`诊断导出失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--doctor')) {
    
    
    const saveBaseline = argv.includes('--save-baseline');
    const showBaseline = argv.includes('--baseline');
    const clearBaseline = argv.includes('--baseline-clear');
    runDoctor().then((report) => {
      if (clearBaseline) {
        const cleared = clearDoctorBaseline();
        console.log(JSON.stringify({ ...cleared, report: { ok: report.ok, summary: report.summary } }, null, 2));
        process.exit(0);
      }
      if (saveBaseline) {
        if (!report.ok) {
          console.error(`当前有 ${report.counts.error} 个 error 级问题，先修到健康再存基线：${report.summary}`);
          console.log(JSON.stringify(report, null, 2));
          process.exit(2);
        }
        const saved = saveDoctorBaseline(report);
        console.log(JSON.stringify({ ...saved, report: { ok: report.ok, summary: report.summary, counts: report.counts } }, null, 2));
        process.exit(0);
      }
      if (showBaseline) {
        const baseline = readDoctorBaseline();
        const diff = baseline && !baseline.broken
          ? report.findings.find(item => item.code === 'baseline') || null
          : null;
        
        
        let diffDetail = null;
        if (baseline && !baseline.broken) {
          const codeIndex = argv.indexOf('--code');
          const codes = codeIndex < 0 ? undefined : argv[codeIndex + 1];
          
          const badIndex = argv.indexOf('--bad');
          const badNext = badIndex >= 0 ? String(argv[badIndex + 1] || '') : '';
          const onlyBad = badIndex < 0 ? false : (/^(error|warn|any|all|off|none)$/i.test(badNext) ? badNext.toLowerCase() : true);
          try { diffDetail = summarizeBaselineDiff(compareDoctorBaseline(report), { codes, onlyBad }); } catch (err) { throw new Error(String(err?.message || err)); }
        }
        console.log(JSON.stringify({
          baseline: baseline
            ? { ...baseline, items: undefined, itemCount: Array.isArray(baseline.items) ? baseline.items.length : 0 }
            : null,
          diff: diff ? { level: diff.level, title: diff.title, detail: diff.detail } : null,
          diffDetail,
          report: { ok: report.ok, summary: report.summary, counts: report.counts },
        }, null, 2));
        process.exit(report.ok ? 0 : 2);
      }
      console.log(JSON.stringify(report, null, 2));
      process.exit(report.ok ? 0 : 2);
    }).catch((err) => {
      console.error(`诊断失败：${err?.message || err}`);
      process.exit(3);
    });
  } else if (argv[0] === '--apply-update') {
    
    const target = argv[1];
    const parentPid = Number(argv[2]) || 0;
    const sep = argv.indexOf('--');
    const rest = sep >= 0 ? argv.slice(sep + 1) : [];
    applyTakeover({ target, parentPid })
      .then(() => {
        logLine(`更新接管完成，继续启动 ${target}`);
        launch(rest);
      })
      .catch((err) => {
        logLine(`更新接管失败：${err?.message || err}`);
        console.error(`更新接管失败：${err?.message || err}`);
        console.error('原程序未被替换，重新双击原程序即可继续使用。');
        process.exit(3);
      });
  } else if (argv[0] === '--audit') {
    const value = (flag) => {
      const index = argv.indexOf(flag);
      return index < 0 ? undefined : argv[index + 1];
    };
    try {
      console.log(JSON.stringify(auditView({
        source: value('--source'),
        ok: value('--ok'),
        pack: value('--pack'),
        target: value('--target'),
        since: value('--since'),
        limit: value('--limit'),
        out: value('--out'),
        format: value('--format'),
        
        summary: argv.includes('--summary'),
      }), null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`审计查询失败：${err?.message || err}`);
      process.exit(2);
    }
  } else if (argv[0] === '--config') {
    
    const sub = argv[1];
    const argOf = (name) => {
      const index = argv.indexOf(name);
      if (index < 0) return undefined;
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`参数 ${name} 缺少取值`);
      return value;
    };
    try {
      if (sub === 'export') {
        const oi = argv.indexOf('--out');
        const result = configExport({
          exportPath: oi >= 0 ? argv[oi + 1] : undefined,
          only: argOf('--only'),
          except: argOf('--except'),
        });
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      if (sub === 'import') {
        const fi = argv.indexOf('--in');
        if (fi < 0) throw new Error('用法：--config import --in <文件> [--yes]');
        const input = fs.readFileSync(path.resolve(argv[fi + 1]), 'utf8');
        const result = configImport(input, { apply: argv.includes('--yes'), only: argOf('--only'), except: argOf('--except') });
        console.log(JSON.stringify(result, null, 2));
        process.exit(result.exitCode ?? 0);
      }
      if (sub === 'history') {
        const limit = argv.indexOf('--limit') >= 0 ? Number(argv[argv.indexOf('--limit') + 1]) : 20;
        if (argv.includes('--ok') && argv.includes('--failed')) throw new Error('--ok 与 --failed 只能二选一');
        const oi = argv.indexOf('--out');
        const result = configHistory(limit, {
          ok: argv.includes('--ok') ? true : (argv.includes('--failed') ? false : undefined),
          out: oi >= 0 ? argOf('--out') : undefined,
          sections: argOf('--sections'),
          match: argOf('--match'),
        });
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      if (sub === 'last') {
        const result = configLast();
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
      }
      throw new Error('用法：--config <export|import|history|last>（export [--out 文件] [--only 段,段] [--except 段]，import --in 文件 [--yes] [--only] [--except]，history [--limit N] [--ok|--failed] [--sections 段,段 [--match any|all]] [--out 文件]，last）');
    } catch (err) {
      console.error(`配置模板失败：${err?.message || err}`);
      process.exit(3);
    }
  } else {
    launch(argv);
  }
}
