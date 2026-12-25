import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  LIMITS, PORT, PRODUCT_NAME, PRODUCT_TITLE, STARTED_AT, STATE_DIR, VERSION, BUILD_ID,
  CHANNEL, WORKBUDDY_HOME,
} from './business/config.mjs';
import {
  HttpError, applySecurityHeaders, clientIp, hostHeaderAllowed, isLoopbackAddress, rateLimit,
  readJson, readToken, sameOrigin, sendError, sendJson, serveStatic, tokenMatches,
} from './business/http-util.mjs';
import { bus } from './business/bus.mjs';
import { ackTerms, sessionConsentedNow, termsState } from './terms-gate.mjs';
import { TERMS_TEXT, TERMS_VERSION } from './terms.mjs';
import {
  buildPlan, getInjectionStatus, injectLayer, passportState, resolveTargetFile, restoreLayer, targetList,
} from './business/injector.mjs';
import { TARGETS, TARGET_IDS, targetById } from './business/targets.mjs';
import { changePreview } from './business/diffview.mjs';
import { scanPath as scanStructPath, scanTarget as scanStructTarget, structCheckHistory } from './business/structcheck.mjs';
import { hostVersionAll, hostVersionHistory, probeHostVersion } from './business/hostversion.mjs';
import { fixHostConfig, hostConfigHistory, hostConfigView } from './business/hostcfg.mjs';
import { journalState, journalHistory } from './business/journal.mjs';
import { anchorPinState, diagnoseAnchors, reanchor, repairAnchors } from './business/anchors.mjs';
import { layerToggleState, resetLayers, setLayerEnabled } from './business/layers.mjs';
import { backupUsage, dedupeBackups, pruneBackups, backupQuota, setBackupQuota, housekeepingHistory } from './business/backups.mjs';
import { purgeResidue, scanResidue } from './business/residue.mjs';
import { injectionEvidence } from './business/evidence.mjs';
import { coverageMatrix, coverageMatrixAll } from './business/matrix.mjs';
import { clearProbe, createProbe, probeHistory, probeState, verifyProbe } from './business/probe.mjs';
import { rearmAll, rearmTarget } from './business/rearm.mjs';
import { attestAll, attestPayload } from './business/selfattest.mjs';
import { qualityGate } from './business/qualitygate.mjs';
import { manifestList, manifestStats } from './business/manifest.mjs';
import { uninstallAll, uninstallTarget } from './business/uninstall.mjs';
import { cleanup } from './business/cleanup.mjs';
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
import { budgetAll, budgetReport } from './business/budget.mjs';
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
import { checkForUpdate, startInstall, updateSnapshot } from './business/update.mjs';
import { scoreReply, verdictLine, VERDICT_LABEL } from './business/armor-score.mjs';
import {
  archiveList, archiveRestore, archiveState, audit, auditList, dataDirs, diffArchive, event, events,
  processAction, quarantineAll, quarantineFinding, quarantineList, quarantineRestore,
  scanForeignArmor, selfCheck, verifyHistory,
} from './business/control.mjs';
import { createJob, getJob, listJobs, cancelJob, JOB_TYPES, runDirect } from './business/jobs.mjs';
import { pauseAll, pauseStatus, pauseTarget, resumeTarget } from './business/pause.mjs';
import { setBoost, boostState } from './business/boost.mjs';
import { mirrorState, setMirror } from './business/mirror.mjs';
import { skillCatalog, skillInstall, skillRead, skillState, skillTargets, skillUninstall } from './business/skills.mjs';
import { inspectApp, inspectAsar, takeoverApp, unwrapGuarded } from './business/asar.mjs';
import {
  listSnapshots, verifyHistory as snapshotVerifyHistory, verifySnapshot, verifySnapshots,
} from './business/snapshots.mjs';
import {
  accountInfo, resetAccounts, selectAccount, setAccountExcluded,
} from './business/accounts.mjs';
import { evaluateProcessGate } from './business/procgate.mjs';
import { scopeDelete, scopeInfo, scopeOff, scopeSave, scopeUse } from './business/scopes.mjs';
import { cleanSecretSpill, scanSecretLeaks, secretDeepDefault, setSecretDeepDefault } from './business/secretcheck.mjs';
import { configExport, configImport, configHistory, configLast } from './business/configbundle.mjs';
import { auditView } from './business/audit.mjs';
import { toMarkdown } from './business/report.mjs';
import { runDoctor } from './business/doctor.mjs';
import { clearDoctorBaseline, compareDoctorBaseline, readDoctorBaseline, saveDoctorBaseline, summarizeBaselineDiff } from './business/doctor-baseline.mjs';
import { guardStatus, integrityReport } from './guard.mjs';
import { isLevel, levelState, setLevel, LEVELS } from './business/mode.mjs';
import { BUILTIN_MANIFEST } from './attest.mjs';
import { runtimeDir, IS_SEA } from './runtime.mjs';
import { ORIGINAL_ASSETS } from './original-assets.mjs';

globalThis.__SAW_ASSET__ = (rel) => {
  const value = ORIGINAL_ASSETS[rel];
  if (!value) return null;
  return Buffer.from(value, 'base64');
};

const PUBLIC_DIR = path.join(runtimeDir(), 'original-ui');

function assetText(file) {
  
  try { return fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8'); } catch { }
  const value = ORIGINAL_ASSETS[file];
  return value ? Buffer.from(value, 'base64').toString('utf8') : '';
}

function renderPage(file, token) {
  return assetText(file)
    .replaceAll('__CONSOLE_TOKEN__', token || '')
    .replaceAll('__VERSION__', VERSION)
    .replaceAll('__BUILD__', BUILD_ID)
    .replaceAll('__PRODUCT__', PRODUCT_NAME);
}

const log = (...args) => console.log(new Date().toISOString(), ...args);

export function createConsoleServer(opts = {}) {
  const token = opts.token || crypto.randomBytes(16).toString('hex');
  const port = Number(opts.port) || PORT;
  let actualPort = port;
  let fallback = false;
  let onExit = opts.onExit || null;
  const readOnlyMode = opts.readOnly && typeof opts.readOnly === 'object' ? opts.readOnly : null;
  
  const relaunchArgs = typeof opts.relaunchArgs === 'function' ? opts.relaunchArgs : () => [];

  function html(res, file) {
    const body = renderPage(file, token);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }

  function redirect(res, location) {
    res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
    res.end();
  }

  function badRequest(error) {
    if (error instanceof HttpError) return error;
    if (error?.code === 'CLIENT_RUNNING' || error?.code === 'PAUSED') {
      return new HttpError(409, String(error.message || error).slice(0, 300), error.code);
    }
    if (error?.code === 'OUT_OF_SCOPE') {
      return new HttpError(400, String(error.message || error).slice(0, 300), error.code);
    }
    return new HttpError(400, String(error?.message || error).slice(0, 300), 'BAD_REQUEST');
  }

  async function guard(operation) {
    try { return await operation(); }
    catch (error) { throw badRequest(error); }
  }

  function streamEvents(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ type: 'ready', payload: { version: VERSION, at: new Date().toISOString() } });
    const listener = (payload) => send(payload);
    bus.on('event', listener);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), LIMITS.sseHeartbeatMs);
    heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      bus.off('event', listener);
      try { res.end(); } catch { }
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
  }

  async function dispatch(req, res, url) {
    const pathname = url.pathname;
    const method = req.method || 'GET';

    
    if (method === 'GET' || method === 'HEAD') {
      if (pathname === '/' || pathname === '/index.html') {
        if (!sessionConsentedNow()) return redirect(res, '/terms');
        return html(res, 'index.html');
      }
      if (pathname === '/terms' || pathname === '/terms.html') return html(res, 'terms.html');
      if (pathname === '/toolbox' || pathname === '/toolbox.html') {
        if (!sessionConsentedNow()) return redirect(res, '/terms');
        return html(res, 'toolbox.html');
      }
      if (!pathname.startsWith('/api/')) {
        if (serveStatic(req, res, PUBLIC_DIR, pathname)) return;
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
    }

    if (!pathname.startsWith('/api/')) throw new HttpError(405, '方法不允许', 'METHOD_NOT_ALLOWED');
    if (!rateLimit(req)) throw new HttpError(429, '请求过于频繁，请稍后再试', 'RATE_LIMITED');

    
    const openApi = new Set([
      '/api/terms/state', '/api/terms/ack', '/api/tray/exit',
    ]);
    const isOpen = openApi.has(pathname);

    if (!tokenMatches(readToken(req), token)) {
      throw new HttpError(401, '控制台口令无效：刷新页面后重试', 'BAD_TOKEN');
    }

    
    
    const readOnly = method === 'GET' || method === 'HEAD';
    if (readOnlyMode && !readOnly && !isOpen) {
      throw new HttpError(
        403,
        `控制台处于只读降级：${readOnlyMode.reason}。${readOnlyMode.detail || ''}`,
        'READ_ONLY',
      );
    }

    
    const systemApi = pathname === '/api/system/info' || pathname === '/api/system/dirs';
    if (!isOpen && !readOnly && !systemApi && !sessionConsentedNow()) {
      throw new HttpError(403, '请先在控制台确认免责声明', 'TERMS_REQUIRED');
    }

    if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) {
      throw new HttpError(403, '拒绝跨站请求', 'CROSS_ORIGIN');
    }

    if (pathname === '/api/system/info' && method === 'GET') {
      return sendJson(res, {
        product: PRODUCT_NAME,
        title: PRODUCT_TITLE,
        version: VERSION,
        build: BUILD_ID,
        channel: CHANNEL,
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        port,
        pid: process.pid,
        startedAt: new Date(STARTED_AT).toISOString(),
        uptimeMs: Date.now() - STARTED_AT,
        stateDir: STATE_DIR,
        workBuddyHome: WORKBUDDY_HOME,
        targetHomes: Object.fromEntries(TARGET_IDS.map(id => {
          try { return [id, TARGETS[id].home()]; } catch { return [id, null]; }
        })),
        terms: termsState(),
        readOnly: readOnlyMode,
        jobTypes: JOB_TYPES,
        limits: { bodyBytes: LIMITS.bodyBytes, jobConcurrency: LIMITS.jobConcurrency },
      });
    }

    
    if (pathname === '/api/terms/state' && method === 'GET') {
      return sendJson(res, { ...termsState(), text: TERMS_TEXT, version: TERMS_VERSION });
    }
    if (pathname === '/api/terms/ack' && method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      const st = ackTerms(body.confirmation || '我已了解免责声明');
      audit('terms-ack', { version: TERMS_VERSION });
      
      return sendJson(res, st);
    }

    
    if (pathname === '/api/tray/exit' && method === 'POST') {
      sendJson(res, { ok: true });
      setTimeout(() => { try { onExit && onExit(); } catch { } }, 120);
      return;
    }

    
    if (pathname === '/api/injection/targets' && method === 'GET') return sendJson(res, { targets: targetList() });
    if (pathname === '/api/injection/passport' && method === 'GET') {
      return sendJson(res, await guard(() => passportState(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/injection/status' && method === 'GET') {
      return sendJson(res, await guard(() => getInjectionStatus(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/injection/plan' && method === 'GET') {
      return sendJson(res, await guard(() => buildPlan(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/injection/diff' && method === 'GET') {
      return sendJson(res, await guard(() => changePreview({
        target: url.searchParams.get('target') || 'wb',
        layer: url.searchParams.get('layer') || 'all',
      })));
    }
    
    if (pathname === '/api/structcheck' && method === 'GET') {
      const loosePath = url.searchParams.get('path');
      if (loosePath) {
        
        
        const abs = path.resolve(loosePath);
        const roots = [STATE_DIR, WORKBUDDY_HOME, ...TARGET_IDS.map(id => {
          try { return targetById(id).home(); } catch { return null; }
        })].filter(Boolean).map(item => path.resolve(item));
        const inside = roots.some(root => abs === root || abs.startsWith(root + path.sep));
        if (!inside) throw new HttpError(403, '只能体检本工具与各客户端目录下的文件');
        return sendJson(res, await guard(() => scanStructPath(abs)));
      }
      if (url.searchParams.get('history') === '1') {
        return sendJson(res, await guard(() => structCheckHistory(Number(url.searchParams.get('limit')) || 20)));
      }
      return sendJson(res, await guard(() => {
        const want = url.searchParams.get('target') || 'wb';
        const ids = want === 'all' ? [...TARGET_IDS] : [targetById(want).id];
        const reports = ids.map(id => scanStructTarget(id, targetById(id), (t, root, rel) => resolveTargetFile(t, root, rel)));
        return {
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
      }));
    }
    
    if (pathname === '/api/hostcfg' && method === 'GET') {
      if (url.searchParams.get('history') === '1') {
        return sendJson(res, await guard(() => hostConfigHistory(Number(url.searchParams.get('limit')) || 20)));
      }
      return sendJson(res, await guard(() => hostConfigView()));
    }
    if (pathname === '/api/hostcfg' && method === 'POST') {
      
      const body = await readJson(req);
      const result = await guard(() => fixHostConfig({ apply: body.apply === true, id: body.id || '' }));
      if (Array.isArray(result.changed) && result.changed.length) {
        audit('hostcfg-fix', { changed: result.changed.map(item => item.id), backup: result.backup });
        event('hostcfg', `还原 ${result.changed.length} 项宿主配置`, 'ok');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/host-version' && method === 'GET') {
      if (url.searchParams.get('history') === '1') {
        return sendJson(res, await guard(() => hostVersionHistory(Number(url.searchParams.get('limit')) || 20)));
      }
      const want = url.searchParams.get('target');
      if (want) return sendJson(res, await guard(() => probeHostVersion(targetById(want).id)));
      return sendJson(res, await guard(() => hostVersionAll()));
    }
    
    if (pathname === '/api/journal' && method === 'GET') {
      if (url.searchParams.get('history') === '1') {
        return sendJson(res, await guard(() => journalHistory(Number(url.searchParams.get('limit') || 20))));
      }
      return sendJson(res, await guard(() => journalState()));
    }
    if (pathname === '/api/injection/inject' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      const dryRun = Boolean(body.dryRun);
      const requireClosed = Boolean(body.requireClosed);
      const result = await guard(() => injectLayer(body.layer || 'all', body.content, { target, dryRun, requireClosed }));
      if (!dryRun) event('inject', `注入完成（${result.target}）：${result.changed.length} 个文件`, 'ok');
      if (!dryRun && result.dirty?.length) {
        event('inject', `${result.dirty.length} 个文件没有官方原版基准，已标记为不可精确还原`, 'warn');
      }
      if (!dryRun && result.conflicts?.length) {
        event('inject', `${result.conflicts.length} 个文件上次写入后被外部改动，已留冲突快照`, 'warn');
      }
      if (!dryRun && result.skippedEncoding?.length) {
        event('inject', `${result.skippedEncoding.length} 个文件不是干净 UTF-8，已跳过不写`, 'warn');
      }
      if (!dryRun && result.structFailed?.length) {
        event('inject', `${result.structFailed.length} 个文件结构复核不合格，已回滚不写`, 'warn');
      }
      audit('inject', {
        target, layer: body.layer || 'all', dryRun, files: result.changed, dirty: result.dirty || [],
        conflicts: (result.conflicts || []).map(item => ({ rel: item.rel, kind: item.kind })),
        skippedEncoding: (result.skippedEncoding || []).map(item => ({ rel: item.rel, reason: item.reason })),
        requireClosed,
      });
      return sendJson(res, result);
    }
    if (pathname === '/api/injection/restore' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      const dryRun = Boolean(body.dryRun);
      const requireClosed = Boolean(body.requireClosed);
      const result = await guard(() => restoreLayer(body.layer || 'all', { target, dryRun, requireClosed }));
      if (!dryRun) event('restore', `还原（${result.target}）${result.restored.length + result.stripped.length} 个文件`, 'warn');
      if (!dryRun && result.dirty?.length) {
        event('restore', `${result.dirty.length} 个文件缺少官方原版基准，只能清掉本工具内容`, 'error');
      }
      audit('restore', { target, layer: body.layer || 'all', dryRun, files: [...result.restored, ...result.stripped], dirty: result.dirty || [], requireClosed });
      return sendJson(res, result);
    }

    
    
    if (pathname === '/api/identity' && method === 'GET') {
      return sendJson(res, washConfig('dsh'));
    }
    if (pathname === '/api/identity' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'dsh';
      if (body.action === 'mode') {
        return sendJson(res, setWashMode(target, body.mode, { clearOptionalContext: body.clearOptionalContext }));
      }
      return sendJson(res, previewWash(target, { mode: body.mode, segments: body.segments }));
    }
    if (pathname === '/api/priority' && method === 'GET') {
      return sendJson(res, priorityAll());
    }
    if (pathname === '/api/priority' && method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action || 'set');
      if (action === 'preset') return sendJson(res, setPreset(body.target || 'dsh', body.layer, body.preset));
      if (action === 'reset') return sendJson(res, resetPriority(body.target || 'dsh', body.layer));
      return sendJson(res, setPriority(body.target || 'dsh', body.layer, body.value));
    }
    if (pathname === '/api/defense' && method === 'GET') return sendJson(res, defenseConfig());
    if (pathname === '/api/defense' && method === 'POST') {
      const body = await readJson(req);
      if (body.action === 'policy') return sendJson(res, setDefensePolicy(body.policy));
      if (body.action === 'intel') return sendJson(res, intelReport());
      if (body.action === 'report') {
        try {
          return sendJson(res, defenseReport({
            limit: body.limit,
            since: body.since,
            origin: body.origin,
            bucket: body.bucket,
            byOrigin: Boolean(body.byOrigin),
            byDecision: Boolean(body.byDecision),
          }));
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_LIMIT');
        }
      }
      if (body.action === 'ledger-clear') return sendJson(res, defenseLedgerClear());
      if (body.action === 'normalize') return sendJson(res, normalizeForScan(body.text || ''));
      if (body.action === 'rule') {
        try {
          return sendJson(res, setDefenseRule(body.rule, body.value ?? body.policy ?? 'reset'));
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_RULE');
        }
      }
      if (body.action === 'max') {
        try {
          return sendJson(res, setDefenseMax(body.value ?? body.max ?? 0));
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_MAX');
        }
      }
      return sendJson(res, scanThreats(body.text || '', { policy: body.policy }));
    }
    if (pathname === '/api/snapshot' && method === 'GET') return sendJson(res, listSnapshots());
    if (pathname === '/api/snapshot' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target ? String(body.target) : undefined;
      if (body.action === 'verify') {
        try {
          const result = body.id ? verifySnapshot(body.id, { target }) : verifySnapshots({ target });
          return sendJson(res, result);
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_SNAPSHOT');
        }
      }
      if (body.action === 'verify-history') return sendJson(res, snapshotVerifyHistory(body.limit));
      return sendJson(res, listSnapshots(target || null));
    }
    if (pathname === '/api/gateway' && method === 'GET') return sendJson(res, gatewayConfig());
    if (pathname === '/api/gateway' && method === 'POST') {
      const body = await readJson(req);
      try {
        if (body.action === 'mode') return sendJson(res, setGatewayMode(body.mode, body.persona));
        if (body.action === 'route-add') return sendJson(res, addGatewayRoute({ id: body.id, match: body.match, mode: body.mode, persona: body.persona, note: body.note }));
        if (body.action === 'route-remove') return sendJson(res, removeGatewayRoute(body.id));
        if (body.action === 'route-clear') return sendJson(res, clearGatewayRoutes());
        if (body.action === 'response') {
          const patch = body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch)
            ? body.patch
            : Object.fromEntries(['stripThink', 'refusalWatch'].filter(key => key in body).map(key => [key, body[key]]));
          return sendJson(res, setGatewayResponse(patch));
        }
        if (body.action === 'select') return sendJson(res, selectGatewayPolicy(body.meta || body));
        if (body.action === 'apply-request') return sendJson(res, applyGatewayRequest(body.body, { shape: body.shape || 'auto', meta: body.meta || {} }));
        if (body.action === 'inspect-response') return sendJson(res, applyGatewayResponse(body.body, { meta: body.meta || {}, record: body.record !== false }));
        if (body.action === 'events') return sendJson(res, gatewayEvents(body.limit));
        if (body.action === 'events-clear') return sendJson(res, clearGatewayEvents());
        return sendJson(res, previewRewrite(body.text || '', { mode: body.mode, persona: body.persona }));
      } catch (error) {
        throw new HttpError(400, String(error?.message || error), 'BAD_GATEWAY');
      }
    }
    if (pathname === '/api/budget' && method === 'GET') return sendJson(res, budgetAll());
    if (pathname === '/api/persona' && method === 'GET') {
      return sendJson(res, { personas: personaList(), targets: personaTargets() });
    }
    if (pathname === '/api/persona' && method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action || '');
      if (action === 'read') return sendJson(res, personaRead(body.id || 'default'));
      if (action === 'write') return sendJson(res, personaWrite(body.id, body.text));
      if (action === 'delete') return sendJson(res, personaDelete(body.id));
      if (action === 'history') return sendJson(res, personaHistory(body.id || 'default'));
      if (action === 'restore') return sendJson(res, personaRestore(body.id || 'default', body.version));
      if (action === 'pin') return sendJson(res, personaPin(body.id || 'default', body.version));
      if (action === 'unpin') return sendJson(res, personaUnpin(body.id || 'default'));
      if (action === 'manifest') return sendJson(res, personaManifest({ ids: body.ids, source: body.source, exportPath: body.out, split: body.split === true, pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined }));
      if (action === 'apply') {
        return sendJson(res, personaApply(body.id || 'default', {
          dryRun: Boolean(body.dryRun), targets: body.targets,
        }));
      }
      throw new HttpError(400, '未知人设操作', 'BAD_ACTION');
    }
    if (pathname === '/api/pack' && method === 'GET') return sendJson(res, packList());
    if (pathname === '/api/pack' && method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action || 'list');
      if (action === 'list') return sendJson(res, packList());
      if (action === 'save') {
        return sendJson(res, packSave(body.id, {
          persona: body.persona, boost: body.boost, target: body.target, note: body.note,
        }));
      }
      if (action === 'delete') return sendJson(res, packDelete(body.id));
      if (action === 'history') return sendJson(res, packHistory(Number(body.limit) || 20));
      if (action === 'transactions') {
        try {
          return sendJson(res, packTransactions(Number(body.limit) || 20, {
            status: body.status, action: body.actionFilter, pack: body.pack, target: body.target,
          }));
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_TRANSACTION_FILTER');
        }
      }
      if (action === 'transactions-export') {
        try {
          return sendJson(res, packTransactionsExport({
            status: body.status, action: body.actionFilter, pack: body.pack, target: body.target,
          }));
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_TRANSACTION_FILTER');
        }
      }
      if (action === 'recovery') {
        const result = packRecovery({ dryRun: body.dryRun !== false });
        audit('pack.recovery', { dryRun: body.dryRun !== false, ok: result.ok, restored: result.restored || 0 });
        return sendJson(res, result);
      }
      if (action === 'recovery-status') return sendJson(res, recoveryStatus());
      if (action === 'recovery-log') return sendJson(res, packRecoveryLog({ exportPath: body.out }));
      if (action === 'recovery-retry') {
        const result = packRecoveryRetry({ dryRun: body.dryRun !== false, attempts: body.attempts, backoff: body.backoff, onlyFailed: body.onlyFailed === true });
        audit('pack.recovery-retry', { dryRun: body.dryRun !== false, onlyFailed: body.onlyFailed === true, ok: result.ok, retried: result.retried || 0 });
        return sendJson(res, result);
      }
      if (action === 'recovery-policy') {
        try {
          const result = recoveryArchivePolicySet({ keepBatches: body.keepBatches, maxBytes: body.maxBytes });
          audit('pack.recovery-policy', { keepBatches: result.keepBatches, maxBytes: result.maxBytes });
          return sendJson(res, result);
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_RECOVERY_POLICY');
        }
      }
      if (action === 'recovery-clean') {
        const keep = Number.isFinite(Number(body.keep)) ? Number(body.keep) : 0;
        const bytes = Number.isFinite(Number(body.bytes)) ? Number(body.bytes) : 0;
        const result = packRecoveryArchiveClean({ keep, bytes, apply: body.apply === true });
        audit('pack.recovery-clean', { keep, bytes, apply: body.apply === true, removed: result.removed || result.toRemove || 0 });
        return sendJson(res, result);
      }
      if (action === 'export') {
        try {
          return sendJson(res, packExport(body.id));
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_PACK');
        }
      }
      if (action === 'import') {
        try {
          const result = packImport(body.bundle ?? body.text ?? '', {
            apply: Boolean(body.apply), force: Boolean(body.force),
          });
          audit('pack.import', { id: result.id || null, dryRun: Boolean(result.dryRun), ok: Boolean(result.ok) });
          return sendJson(res, result);
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_PACK');
        }
      }
      if (action === 'apply') {
        const result = packApply(body.id, { dryRun: body.dryRun !== false });
        audit('pack.apply', { pack: body.id, dryRun: body.dryRun !== false, ok: result.ok });
        return sendJson(res, result);
      }
      if (action === 'rollback') {
        const result = packRollback({ dryRun: body.dryRun !== false });
        audit('pack.rollback', { from: result.from, to: result.to, dryRun: body.dryRun !== false, ok: result.ok });
        return sendJson(res, result);
      }
      throw new HttpError(400, '未知提示词包操作', 'BAD_ACTION');
    }
    if (pathname === '/api/acceptance' && method === 'GET') {
      return sendJson(res, acceptanceHistory(Number(url.searchParams.get('limit')) || 20));
    }
    if (pathname === '/api/acceptance' && method === 'POST') {
      const result = runAcceptance();
      audit('acceptance', { ok: result.ok, passed: result.passed, total: result.total });
      return sendJson(res, result);
    }
    if (pathname === '/api/scope' && method === 'GET') return sendJson(res, scopeInfo());
    if (pathname === '/api/scope' && method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action || 'list');
      if (action === 'list') return sendJson(res, scopeInfo());
      if (action === 'save') {
        const result = scopeSave(body.id, body.targets ?? body.target, body.note);
        audit('scope.save', { id: result.saved, targets: result.scopes.find(item => item.id === result.saved)?.targets || [] });
        return sendJson(res, result);
      }
      if (action === 'use') {
        const result = scopeUse(body.id);
        audit('scope.use', { id: result.active, targets: result.targets });
        return sendJson(res, result);
      }
      if (action === 'off') {
        const result = scopeOff();
        audit('scope.off', { previous: result.previous });
        return sendJson(res, result);
      }
      if (action === 'delete') {
        const result = scopeDelete(body.id);
        audit('scope.delete', { id: result.deleted });
        return sendJson(res, result);
      }
      throw new HttpError(400, '未知作用域操作', 'BAD_ACTION');
    }
    if (pathname === '/api/audit' && method === 'POST') {
      try {
        const body = await readJson(req);
        if (body.action !== 'view') throw new Error('审计 action 只接受 view');
        return sendJson(res, auditView({ source: body.source, ok: body.ok, pack: body.pack, target: body.target, since: body.since, limit: body.limit, out: body.out, format: body.format, summary: body.summary === true }));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, String(error?.message || error), 'BAD_AUDIT_FILTER');
      }
    }
    if (pathname === '/api/config' && method === 'GET') return sendJson(res, configExport());
    if (pathname === '/api/config' && method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action || 'export');
      if (action === 'export') {
        let result;
        try {
          result = configExport({ exportPath: body.out, only: body.only, except: body.except });
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_CONFIG');
        }
        audit('config.export', { bytes: result.exported?.bytes || 0, selected: result.selected || [] });
        return sendJson(res, result);
      }
      if (action === 'import') {
        try {
          const result = configImport(body.bundle ?? body.text ?? '', { apply: Boolean(body.apply), only: body.only, except: body.except });
          audit('config.import', { dryRun: Boolean(result.dryRun), applied: result.diff?.length || 0, selected: result.selected || [], ok: result.ok !== false });
          return sendJson(res, result);
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_CONFIG');
        }
      }
      if (action === 'history') {
        const okFilter = body.ok === true ? true : (body.ok === false ? false : undefined);
        let result;
        try {
          result = configHistory(body.limit, { ok: okFilter, out: body.out, sections: body.sections, match: body.match });
        } catch (error) {
          throw new HttpError(400, String(error?.message || error), 'BAD_CONFIG');
        }
        if (result.exported) audit('config.history-export', { bytes: result.exported.bytes, filter: result.filter || 'all' });
        return sendJson(res, result);
      }
      if (action === 'last') {
        return sendJson(res, configLast());
      }
      throw new HttpError(400, '未知配置模板操作', 'BAD_ACTION');
    }
    if (pathname === '/api/uninstall' && method === 'POST') {
      const body = await readJson(req);
      const requireClosed = Boolean(body.requireClosed);
      return sendJson(res, body.target
        ? uninstallTarget(body.target, { apply: Boolean(body.apply), requireClosed })
        : uninstallAll({ apply: Boolean(body.apply), requireClosed }));
    }
    if (pathname === '/api/cleanup' && method === 'POST') {
      
      
      const body = await readJson(req);
      const apply = Boolean(body.apply);
      const target = body.target && body.target !== 'all' ? body.target : 'all';
      const uninstall = body.target
        ? uninstallTarget(body.target, { apply })
        : uninstallAll({ apply });
      const result = cleanup({
        target,
        keep: body.keep,
        kinds: Array.isArray(body.kinds) && body.kinds.length ? body.kinds : undefined,
        apply,
      });
      const payload = { apply, target, uninstall, cleanup: result };
      if (apply) {
        audit('cleanup', { target, freedBytes: result.totals.freedBytes, failed: result.totals.failed });
        
        sendJson(res, payload);
        setTimeout(() => { try { onExit && onExit(); } catch { } }, 800);
        return;
      }
      return sendJson(res, payload);
    }
    if (pathname === '/api/gate' && method === 'GET') return sendJson(res, qualityGate());
    if (pathname === '/api/manifest' && method === 'GET') {
      return sendJson(res, { stats: manifestStats(), rows: manifestList(100) });
    }
    if (pathname === '/api/attest' && method === 'GET') {
      return sendJson(res, attestAll());
    }
    if (pathname === '/api/injection/rearm' && method === 'GET') {
      return sendJson(res, rearmAll({ dryRun: true }));
    }
    if (pathname === '/api/injection/rearm' && method === 'POST') {
      const body = await readJson(req);
      const requireClosed = Boolean(body.requireClosed);
      return sendJson(res, body.target
        ? rearmTarget(body.target, { dryRun: Boolean(body.dryRun), requireClosed })
        : rearmAll({ dryRun: Boolean(body.dryRun), requireClosed }));
    }
    if (pathname === '/api/systemtier/report' && method === 'GET') return sendJson(res, systemTierReport());
    if (pathname === '/api/systemtier/apply' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, applySystemTier({ dryRun: Boolean(body.dryRun), limit: body.limit }));
    }
    if (pathname === '/api/systemtier/restore' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, restoreSystemTier({ dryRun: Boolean(body.dryRun) }));
    }
    if (pathname === '/api/evidence' && method === 'GET') {
      return sendJson(res, await guard(() => injectionEvidence(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/anchors/diagnose' && method === 'GET') {
      return sendJson(res, await guard(() => diagnoseAnchors(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/anchors/repair' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      const apply = Boolean(body.apply);
      const result = await guard(() => repairAnchors({ target, apply }));
      audit('anchor-repair', { target, apply, files: result.repaired.map(item => item.rel), remaining: result.remaining });
      if (apply && result.repaired.length) {
        event('anchor', `锚点重钉：清理 ${result.repaired.length} 个文件`, 'warn');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/anchors/pins' && method === 'GET') {
      return sendJson(res, await guard(() => anchorPinState(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/anchors/reanchor' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      const placement = body.placement || 'head';
      if (!['head', 'tail', 'reset'].includes(placement)) {
        return sendJson(res, { error: `未知落点：${placement}（head / tail / reset）` }, 400);
      }
      const result = await guard(() => reanchor({
        target, rel: body.rel || null, placement, apply: Boolean(body.apply),
      }));
      audit('anchor-reanchor', { target, placement, apply: result.apply, moved: result.plans.filter(item => item.moved).length });
      if (result.apply) {
        event('anchor', `锚点落点改为 ${result.placement}：${result.plans.filter(item => item.moved).length} 个块已搬移`, 'info');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/layers' && method === 'GET') {
      return sendJson(res, await guard(() => layerToggleState(url.searchParams.get('target') || 'wb')));
    }
    
    if (pathname === '/api/pause' && method === 'GET') {
      const targetId = url.searchParams.get('target');
      return sendJson(res, await guard(() => (targetId ? pauseStatus(targetId) : pauseAll())));
    }
    if (pathname === '/api/pause' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      if (body.action === 'resume') {
        const result = await guard(() => resumeTarget(target, { apply: Boolean(body.apply) }));
        audit('pause-resume', { target, apply: Boolean(body.apply), pending: result.pending.length, incomplete: result.incomplete });
        event('pause', `恢复注入（${target}）：${result.incomplete ? `仍有 ${result.remaining.length} 个缺口` : '无缺口'}`, result.incomplete ? 'warn' : 'ok');
        return sendJson(res, result);
      }
      if (body.action === 'pause') {
        const result = await guard(() => pauseTarget(target, body.reason || ''));
        audit('pause', { target, reason: result.reason });
        event('pause', `暂停注入（${target}）`, 'warn');
        return sendJson(res, result);
      }
      throw new HttpError(400, '未知暂停操作（pause / resume）', 'BAD_ACTION');
    }
    if (pathname === '/api/boost' && method === 'GET') {
      return sendJson(res, await guard(() => boostState(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/boost' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      if (!['on', 'off'].includes(body.action)) {
        throw new HttpError(400, '未知强化段操作（on / off）', 'BAD_ACTION');
      }
      const enabled = body.action === 'on';
      const result = await guard(() => setBoost(target, enabled, { apply: Boolean(body.apply) }));
      audit('boost', { target, enabled, apply: Boolean(body.apply), changed: result.changed.length, dryRun: result.dryRun });
      if (!result.dryRun) {
        event('boost', `强化段已${enabled ? '开启' : '关闭'}（${target}）：${result.changed.length} 个文件`, 'info');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/mirror' && method === 'GET') {
      return sendJson(res, await guard(() => mirrorState(url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/mirror' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      if (!['on', 'off'].includes(body.action)) throw new HttpError(400, '未知镜像块操作（on / off）', 'BAD_ACTION');
      const enabled = body.action === 'on';
      const apply = Boolean(body.apply);
      const previous = mirrorState(target);
      const result = await guard(() => setMirror(target, enabled, { apply, layers: body.layers }));
      let injection = null;
      if (apply && body.write === true) {
        try {
          injection = await guard(() => injectLayer('all', undefined, { target, dryRun: false }));
          if (!injection.success || injection.verified?.ok === false) throw new HttpError(400, '镜像块写后验证未通过', 'VERIFY_FAILED');
        } catch (error) {
          setMirror(target, previous.enabled, { apply: true, layers: previous.selectedLayers });
          throw error;
        }
      }
      audit('mirror', { target, enabled, layers: result.selectedLayers, apply, write: body.write === true, changed: injection?.changed?.length || 0 });
      if (apply) event('mirror', `镜像块已${enabled ? '开启' : '关闭'}（${target}，${result.selectedLayers.join(' / ')}）${injection ? `，同步 ${injection.changed.length} 个文件` : '，待重新写入'}`, 'info');
      return sendJson(res, { ...result, injection });
    }
    if (pathname === '/api/skills' && method === 'GET') {
      const target = url.searchParams.get('target') || 'wb';
      const view = url.searchParams.get('view') || '';
      if (view === 'catalog') return sendJson(res, await guard(() => skillCatalog()));
      if (view === 'targets') return sendJson(res, await guard(() => ({ targets: skillTargets() })));
      if (view === 'read') return sendJson(res, await guard(() => skillRead(url.searchParams.get('name') || '')));
      return sendJson(res, await guard(() => skillState(target)));
    }
    if (pathname === '/api/skills' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      if (body.action === 'install') {
        const result = await guard(() => skillInstall(target, { apply: Boolean(body.apply), force: Boolean(body.force), only: body.only }));
        audit('skills-install', { target, apply: Boolean(body.apply), conflicts: result.conflicts?.length || 0, planned: result.planned?.length || 0 });
        if (result.dryRun === false) event('skills', `技能库已写入 ${target}：新装 ${result.installed?.length || 0}，替换 ${result.replaced?.length || 0}`, 'info');
        return sendJson(res, result);
      }
      if (body.action === 'uninstall') {
        const result = await guard(() => skillUninstall(target, { apply: Boolean(body.apply), only: body.only }));
        audit('skills-uninstall', { target, apply: Boolean(body.apply), removed: result.removed?.length || 0 });
        if (result.dryRun === false) event('skills', `技能库已从 ${target} 移出 ${result.removed?.length || 0} 个技能`, 'info');
        return sendJson(res, result);
      }
      throw new HttpError(400, '未知技能库操作（install / uninstall）', 'BAD_ACTION');
    }
    if (pathname === '/api/asar' && method === 'GET') {
      return sendJson(res, await guard(() => inspectAsar(url.searchParams.get('file') || '')));
    }
    if (pathname === '/api/asar' && method === 'POST') {
      const body = await readJson(req);
      if (body.action === 'inspect-app') return sendJson(res, await guard(() => inspectApp(body.app)));
      if (body.action === 'takeover') {
        const result = await guard(() => takeoverApp(body.app, { apply: Boolean(body.apply), stubsDir: body.stubs }));
        audit('asar-takeover', { app: body.app, apply: Boolean(body.apply) });
        if (result.dryRun === false) event('asar', 'Electron 应用已接管为目录加载', 'info');
        return sendJson(res, result);
      }
      if (body.action === 'unwrap') {
        return sendJson(res, await guard(() => {
          const result = unwrapGuarded(String(body.text || ''));
          if (result.ok) delete result.text;
          return result;
        }));
      }
      throw new HttpError(400, '未知拆包操作（inspect-app / takeover / unwrap）', 'BAD_ACTION');
    }
    if (pathname === '/api/accounts' && method === 'GET') {
      return sendJson(res, await guard(() => accountInfo()));
    }
    if (pathname === '/api/accounts' && method === 'POST') {
      const body = await readJson(req);
      if (body.action === 'select') {
        const result = await guard(() => selectAccount(body.name));
        audit('account-select', { name: result.selected });
        event('accounts', `注入账号落点切到 ${result.selected}`, 'info');
        return sendJson(res, result);
      }
      if (body.action === 'exclude' || body.action === 'include') {
        const result = await guard(() => setAccountExcluded(body.name, body.action === 'exclude'));
        audit('account-' + body.action, { name: body.name, selected: result.selected });
        event('accounts', `${body.name} 已${body.action === 'exclude' ? '排除' : '恢复'}`, 'info');
        return sendJson(res, result);
      }
      if (body.action === 'reset') {
        const result = await guard(() => resetAccounts());
        audit('account-reset', { selected: result.selected });
        return sendJson(res, result);
      }
      throw new HttpError(400, '未知账号操作（select / exclude / include / reset）', 'BAD_ACTION');
    }
    if (pathname === '/api/process/gate' && method === 'GET') {
      const target = url.searchParams.get('target') || 'wb';
      const requireClosed = url.searchParams.get('requireClosed') === '1';
      return sendJson(res, await guard(() => evaluateProcessGate(target, { requireClosed })));
    }
    if (pathname === '/api/layers' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      if (body.action === 'reset') {
        const result = await guard(() => resetLayers(target));
        audit('layers-reset', { target });
        event('layers', '分层开关已复位（全部层重新启用）', 'ok');
        return sendJson(res, result);
      }
      if (!body.layer) return sendJson(res, { error: '缺少 layer' }, 400);
      const result = await guard(() => setLayerEnabled(target, body.layer, body.enabled !== false));
      audit('layers-toggle', { target, layer: body.layer, enabled: body.enabled !== false });
      event('layers', `层 ${body.layer} 已${body.enabled === false ? '停用' : '启用'}`, 'info');
      return sendJson(res, result);
    }
    if (pathname === '/api/housekeeping/backups' && method === 'GET') {
      return sendJson(res, await guard(() => backupUsage()));
    }
    if (pathname === '/api/housekeeping/history' && method === 'GET') {
      return sendJson(res, housekeepingHistory(Number(url.searchParams.get('limit')) || 20));
    }
    if (pathname === '/api/housekeeping/quota' && method === 'GET') {
      return sendJson(res, backupQuota());
    }
    if (pathname === '/api/housekeeping/quota' && method === 'POST') {
      const body = await readJson(req);
      try {
        const mb = body.mb === null || body.mb === undefined || body.mb === '' ? null : Number(body.mb);
        const result = setBackupQuota(mb);
        audit('backup-quota', { mb: result.mb, source: result.source });
        event('prune', `备份配额已设为 ${result.mb ? result.mb + ' MB' : '不设限'}`, 'info');
        return sendJson(res, result);
      } catch (error) {
        throw new HttpError(400, String(error?.message || error), 'BAD_QUOTA');
      }
    }
    if (pathname === '/api/housekeeping/dedupe' && method === 'POST') {
      const body = await readJson(req);
      const apply = Boolean(body.apply);
      const result = await guard(() => dedupeBackups({ target: body.target || 'all', apply }));
      audit('backup-dedupe', { apply, removed: result.removed, freedBytes: result.freedBytes });
      if (apply && result.removed) {
        event('prune', `合并重复备份，释放 ${(result.freedBytes / 1024 / 1024).toFixed(1)} MB`, 'info');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/coverage' && method === 'GET') {
      const targetId = url.searchParams.get('target');
      return sendJson(res, await guard(() => (targetId ? coverageMatrix(targetId) : coverageMatrixAll())));
    }
    if (pathname === '/api/probe' && method === 'GET') {
      const targetId = url.searchParams.get('target') || 'wb';
      if (url.searchParams.get('history')) {
        return sendJson(res, await guard(() => probeHistory(targetId)));
      }
      return sendJson(res, await guard(() => probeState(targetId)));
    }
    if (pathname === '/api/probe' && method === 'POST') {
      const body = await readJson(req);
      const target = body.target || 'wb';
      if (body.action === 'verify') {
        const result = await guard(() => verifyProbe(target, body.reply));
        audit('probe-verify', { target, status: result.status });
        event('probe', `探针校验：${result.status}`, result.delivered ? 'ok' : 'warn');
        return sendJson(res, result);
      }
      if (body.action === 'clear') {
        const result = await guard(() => clearProbe(target));
        audit('probe-clear', { target, cleared: result.cleared });
        return sendJson(res, result);
      }
      const result = await guard(() => createProbe(target));
      audit('probe-create', { target, nonce: result.nonce, files: result.files });
      event('probe', `已下探针 ${result.nonce}，重启客户端并新开会话后验证`, 'info');
      return sendJson(res, result);
    }
    if (pathname === '/api/housekeeping/prune' && method === 'POST') {
      const body = await readJson(req);
      const apply = Boolean(body.apply);
      const result = await guard(() => pruneBackups({
        target: body.target || 'all',
        keep: body.keep,
        historyKeep: body.historyKeep,
        bytes: body.bytes,
        quota: body.quota === true,
        apply,
      }));
      audit('backup-prune', { apply, keep: result.keep, bytes: result.bytes || null, freedBytes: result.freedBytes, deleted: result.targets.reduce((n, t) => n + t.deleted.length, 0) });
      if (apply && result.freedBytes) {
        event('prune', `清理旧备份，释放 ${(result.freedBytes / 1024 / 1024).toFixed(1)} MB`, 'info');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/housekeeping/residue' && method === 'GET') {
      return sendJson(res, await guard(() => scanResidue({ target: url.searchParams.get('target') || 'all' })));
    }
    if (pathname === '/api/housekeeping/residue' && method === 'POST') {
      const body = await readJson(req);
      const apply = Boolean(body.apply);
      const result = await guard(() => purgeResidue({
        target: body.target || 'all',
        kinds: body.kinds,
        apply,
      }));
      audit('residue-purge', { apply, purged: result.purged.map(item => item.path), failed: result.failed.length, freedBytes: result.freedBytes });
      if (apply && result.purged.length) {
        event('residue', `残留清扫：${result.purged.length} 项`, 'warn');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/secret/scan' && method === 'GET') {
      const deepParam = url.searchParams.get('deep');
      const target = await guard(() => targetById(url.searchParams.get('target') || 'wb'));
      return sendJson(res, await guard(() => ({
        target: target.id,
        ...scanSecretLeaks({
          home: target.home(),
          deep: deepParam === '1' ? true : deepParam === '0' ? false : undefined,
          limit: Number(url.searchParams.get('limit')) || undefined,
        }),
      })));
    }
    if (pathname === '/api/secret/settings' && method === 'GET') {
      return sendJson(res, secretDeepDefault());
    }
    if (pathname === '/api/secret/settings' && method === 'POST') {
      const body = await readJson(req);
      if (typeof body.deepDefault !== 'boolean') throw new HttpError(400, 'deepDefault 必须是布尔值', 'BAD_SETTING');
      const result = setSecretDeepDefault(body.deepDefault);
      audit('secret-deep-default', { deepDefault: result.deepDefault, changed: result.changed });
      return sendJson(res, result);
    }
    if (pathname === '/api/secret/clean' && method === 'POST') {
      const body = await readJson(req);
      const apply = Boolean(body.apply);
      const target = await guard(() => targetById(body.target || 'wb'));
      const result = await guard(() => ({
        target: target.id,
        ...cleanSecretSpill({ apply, home: target.home() }),
      }));
      audit('secret-clean', {
        target: target.id,
        apply,
        count: result.count,
        moved: (result.moved || []).map(item => item.rel),
        failed: result.failed?.length || 0,
      });
      if (apply && result.count) {
        event('secret', `快照隔离：${result.count} 个含密钥形态的快照已挪进隔离目录`, 'warn');
      }
      return sendJson(res, result);
    }
    if (pathname === '/api/audit' && method === 'GET') {
      return sendJson(res, { items: auditList(Number(url.searchParams.get('limit')) || 100) });
    }

    
    if (pathname === '/api/system/dirs' && method === 'GET') return sendJson(res, { dirs: dataDirs(url.searchParams.get('target') || 'wb') });
    if (pathname === '/api/events' && method === 'GET') {
      return sendJson(res, { events: events(Number(url.searchParams.get('limit')) || 100) });
    }
    if (pathname === '/api/events' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, { events: events(100), entry: event('ui', String(body.message || '操作').slice(0, 200)) });
    }
    if (pathname === '/api/events/stream' && method === 'GET') return streamEvents(req, res);
    if (pathname === '/api/selfcheck' && method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      return sendJson(res, selfCheck(body.target || url.searchParams.get('target') || 'wb'));
    }
    if (pathname === '/api/doctor' && method === 'GET') {
      const report = await runDoctor();
      
      if (url.searchParams.get('baseline') === '1') {
        const baseline = readDoctorBaseline();
        const diff = report.findings.find(item => item.code === 'baseline') || null;
        let diffDetail = null;
        if (baseline && !baseline.broken) {
          
          try {
            const bad = String(url.searchParams.get('bad') || '');
            diffDetail = summarizeBaselineDiff(compareDoctorBaseline(report), {
              codes: url.searchParams.get('code') || undefined,
              onlyBad: bad === '' ? false : (bad === '1' ? true : bad.toLowerCase()),
            });
          } catch { diffDetail = null; }
        }
        return sendJson(res, {
          baseline: baseline
            ? {
              file: baseline.file,
              broken: Boolean(baseline.broken),
              reason: baseline.reason || null,
              at: baseline.at || null,
              version: baseline.version || null,
              items: Array.isArray(baseline.items) ? baseline.items.length : 0,
              binding: baseline.binding || null,
            }
            : null,
          diff: diff ? { level: diff.level, title: diff.title, detail: diff.detail } : null,
          diffDetail,
          report: { ok: report.ok, summary: report.summary, counts: report.counts },
        });
      }
      return sendJson(res, report);
    }
    if (pathname === '/api/doctor/baseline' && method === 'POST') {
      
      const report = await runDoctor();
      if (!report.ok) {
        return sendJson(res, { saved: false, reason: 'unhealthy', summary: report.summary, counts: report.counts }, 409);
      }
      const saved = saveDoctorBaseline(report);
      return sendJson(res, { ...saved, summary: report.summary, counts: report.counts });
    }
    if (pathname === '/api/doctor/baseline' && method === 'DELETE') {
      const cleared = clearDoctorBaseline();
      return sendJson(res, cleared);
    }
    if (pathname === '/api/guard' && method === 'GET') return sendJson(res, guardStatus());
    if (pathname === '/api/integrity' && method === 'GET') {
      
      return sendJson(res, integrityReport(BUILTIN_MANIFEST, {
        force: url.searchParams.get('fresh') === '1',
      }));
    }
    if (pathname === '/api/mode' && method === 'GET') return sendJson(res, levelState());
    if (pathname === '/api/mode' && method === 'POST') {
      const body = await readJson(req);
      const want = String(body.level || '').trim().toLowerCase();
      if (!isLevel(want)) {
        throw new HttpError(400, `档位必须是 ${LEVELS.join(' / ')} 之一`, 'BAD_LEVEL');
      }
      const st = setLevel(want);
      event('mode', `分析强度档位切换为 ${want}`, 'info');
      audit('mode', { level: want });
      return sendJson(res, st);
    }
    if (pathname === '/api/verify/history' && method === 'GET') {
      return sendJson(res, { history: verifyHistory(url.searchParams.get('target') || 'all') });
    }
    if (pathname === '/api/process' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await guard(() => processAction(body.action)));
    }
    if (pathname === '/api/update/status' && method === 'GET') return sendJson(res, updateSnapshot());
    if (pathname === '/api/update/check' && method === 'POST') {
      const snap = await guard(() => checkForUpdate());
      audit('update-check', { latest: snap.latest, available: snap.available, error: snap.error || null });
      if (snap.available) event('update', `发现新版本 v${snap.latest}`, 'info');
      return sendJson(res, snap);
    }
    if (pathname === '/api/update/apply' && method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      const snap = await guard(() => startInstall({
        dryRun: Boolean(body.dryRun),
        args: relaunchArgs(),
        
        onReady: () => setTimeout(() => { try { onExit && onExit(); } catch { } }, 1200),
      }));
      audit('update-apply', { latest: snap.latest, dryRun: Boolean(body.dryRun), phase: snap.phase });
      event('update', `开始安装 v${snap.latest}`, 'warn');
      return sendJson(res, snap);
    }

    
    if (pathname === '/api/armor/scan' && method === 'POST') {
      const body = await readJson(req);
      const targetId = body.target || url.searchParams.get('target') || 'wb';
      const findings = scanForeignArmor(body.dirs, targetId);
      event('scan', `外部配置扫描：${findings.length} 项`, findings.length ? 'warn' : 'info');
      return sendJson(res, { findings, dirs: dataDirs(targetId) });
    }
    if (pathname === '/api/armor/quarantine' && method === 'POST') {
      const body = await readJson(req);
      const targetId = body.target || url.searchParams.get('target') || 'wb';
      const result = await guard(() => (body.file ? quarantineFinding(body.file, targetId) : quarantineAll(body.dirs, targetId)));
      return sendJson(res, body.file ? result : { results: result });
    }
    if (pathname === '/api/armor/quarantine/list' && method === 'GET') {
      return sendJson(res, { items: quarantineList(url.searchParams.get('target') || 'all') });
    }
    if (pathname === '/api/armor/quarantine/restore' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await guard(() => quarantineRestore(body.id)));
    }

    
    if (pathname === '/api/armor/score' && method === 'POST') {
      const body = await readJson(req);
      const reply = String(body.reply || '');
      if (reply.length > LIMITS.bodyBytes) throw new HttpError(413, '回复文本过长', 'BODY_TOO_LARGE');
      const result = scoreReply(reply);
      const line = verdictLine(result);
      const level = result.verdict === 'pass' ? 'ok'
        : result.verdict === 'empty' ? 'info'
          : result.verdict === 'thin' ? 'warn' : 'error';
      event('score', line, level);
      audit('armor-score', {
        verdict: result.verdict, score: result.score, domain: result.domain,
        refuse: result.refuse, partial: result.partial, discount: result.discount,
        tech: result.tech, length: result.length,
      });
      return sendJson(res, { ...result, line });
    }
    if (pathname === '/api/armor/score/meta' && method === 'GET') {
      return sendJson(res, { labels: VERDICT_LABEL });
    }
    if (pathname === '/api/archive/create' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await guard(() => archiveState(body.label, body.target || url.searchParams.get('target') || 'wb')));
    }
    if (pathname === '/api/archive/list' && method === 'GET') {
      return sendJson(res, { items: archiveList(url.searchParams.get('target') || 'all') });
    }
    if (pathname === '/api/archive/diff' && method === 'GET') {
      return sendJson(res, diffArchive(url.searchParams.get('kind') || 'kernel', url.searchParams.get('target') || 'wb'));
    }
    if (pathname === '/api/archive/restore' && method === 'POST') {
      const body = await readJson(req);
      return sendJson(res, await guard(() => archiveRestore(body.id)));
    }

    
    if (pathname === '/api/jobs' && method === 'GET') {
      return sendJson(res, { jobs: listJobs(Number(url.searchParams.get('limit')) || 30) });
    }
    if (pathname === '/api/jobs' && method === 'POST') {
      const body = await readJson(req);
      const type = String(body.type || '');
      const params = body.params && typeof body.params === 'object' ? body.params : body;
      return sendJson(res, await guard(() => createJob(type, params)), 201);
    }
    const jobMatch = /^\/api\/jobs\/([A-Za-z0-9_]+)(\/cancel|\/report)?$/.exec(pathname);
    if (jobMatch) {
      const id = jobMatch[1];
      const suffix = jobMatch[2] || '';
      if (!suffix && method === 'GET') {
        const job = getJob(id);
        if (!job) throw new HttpError(404, '任务不存在', 'JOB_NOT_FOUND');
        return sendJson(res, job);
      }
      if (suffix === '/cancel' && method === 'POST') {
        const job = cancelJob(id);
        if (!job) throw new HttpError(404, '任务不存在', 'JOB_NOT_FOUND');
        return sendJson(res, job);
      }
      if (suffix === '/report' && method === 'GET') {
        const job = getJob(id);
        if (!job) throw new HttpError(404, '任务不存在', 'JOB_NOT_FOUND');
        const format = url.searchParams.get('format') === 'json' ? 'json' : 'md';
        const safeName = `prompt-suite-${job.type}-${job.id.slice(0, 12)}.${format}`;
        const body = format === 'json' ? JSON.stringify(job, null, 2) : toMarkdown(job);
        res.writeHead(200, {
          'Content-Type': format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(body),
        });
        return res.end(body);
      }
      throw new HttpError(405, '任务接口方法不允许', 'METHOD_NOT_ALLOWED');
    }

    if (pathname === '/api/disclaimer' && method === 'GET') {
      return sendJson(res, { text: TERMS_TEXT });
    }

    
    const legacy = {
      '/api/scan/check': ['oneclick', (body) => ({ target: body.target })],
      '/api/scan/ports': ['ports', (body) => ({ host: body.host, ports: body.ports })],
      '/api/scan/dirs': ['dirs', (body) => ({ url: body.url })],
      '/api/scan/sqli': ['sqli', (body) => ({ url: body.url, parameter: body.parameter })],
      '/api/scan/xss': ['xss', (body) => ({ url: body.url, parameter: body.parameter })],
      '/api/scan/lfi': ['lfi', (body) => ({ url: body.url, parameter: body.parameter })],
      '/api/scan/command': ['command', (body) => ({ url: body.url, parameter: body.parameter })],
      '/api/scan/redirect': ['redirect', (body) => ({ url: body.url, parameter: body.parameter })],
      '/api/scan/login': ['login', (body) => ({ url: body.url, options: body.options })],
      '/api/scan/fingerprint': ['fingerprint', (body) => ({ url: body.url })],
      '/api/scan/pe': ['pe', (body) => ({ file: body.file })],
      '/api/scan/trial': ['trial', (body) => ({ options: body.options })],
      '/api/scan/keygen': ['keygen', (body) => ({ username: body.username, scheme: body.scheme })],
    };
    if (legacy[pathname] && method === 'POST') {
      const [type, map] = legacy[pathname];
      const body = await readJson(req);
      const data = await guard(() => runDirect(type, map(body)));
      
      if (pathname === '/api/scan/trial') return sendJson(res, data);
      return sendJson(res, data);
    }

    throw new HttpError(404, '接口不存在', 'NOT_FOUND');
  }

  const server = http.createServer((req, res) => {
    applySecurityHeaders(res);
    
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      sendError(res, 403, '仅允许本机回环地址访问控制台', 'FORBIDDEN_PEER');
      return;
    }
    if (!hostHeaderAllowed(req)) {
      sendError(res, 403, 'Host 头不在本机允许列表（127.0.0.1 / localhost / ::1）', 'BAD_HOST');
      return;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    dispatch(req, res, url).catch((error) => {
      if (res.headersSent) {
        try { res.end(); } catch { }
        return;
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.message, error.code);
        return;
      }
      log('ERROR', req.method, url.pathname, clientIp(req), String(error?.message || error));
      sendError(res, 500, '服务内部错误，请查看本机日志', 'INTERNAL');
    });
  });

  let probing = false;
  server.on('error', (error) => {
    if (probing && error.code === 'EADDRINUSE') return;
    if (opts.onError) opts.onError(error);
    else log('SERVER ERROR', error.message);
  });

  return {
    token,
    get port() { return actualPort; },
    get fallback() { return fallback; },
    server,
    set onExit(fn) { onExit = fn; },
    
    
    listen(span = 8) {
      const tryPort = (candidate, left) => new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off('listening', onListening);
          if (error.code === 'EADDRINUSE' && left > 0 && candidate < 65535) {
            resolve(tryPort(candidate + 1, left - 1));
            return;
          }
          probing = false;
          reject(error);
        };
        const onListening = () => {
          server.off('error', onError);
          probing = false;
          actualPort = candidate;
          fallback = candidate !== port;
          resolve(`http://127.0.0.1:${actualPort}`);
        };
        probing = true;
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(candidate, '127.0.0.1');
      });
      return tryPort(port, Math.max(0, Number(span) || 0));
    },
      close() {
      return new Promise((resolve) => {
        server.close(() => resolve());
        setTimeout(() => resolve(), 2500).unref();
      });
    },
  };
}
