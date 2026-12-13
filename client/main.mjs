
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { PRODUCT } from './config.mjs';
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
import { applyTakeover, checkForUpdate, cleanupUpdateArtifacts } from './business/update.mjs';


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
  if (opts.port) relaunchArgs = ['--port', String(consoleSrv.port)];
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
      title: 'WorkBuddy Prompt Suite · 运行中',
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
  } else if (argv.includes('--diagnose')) {
    
    try {
      console.log(JSON.stringify(diagnose(), null, 2));
      process.exit(0);
    } catch (err) {
      console.error(`诊断导出失败：${err?.message || err}`);
      process.exit(3);
    }
  } else if (argv.includes('--doctor')) {
    runDoctor().then((report) => {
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
  } else {
    launch(argv);
  }
}
