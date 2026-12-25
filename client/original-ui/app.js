
(function () {
  const { api, post, esc, toast, confirmDialog, promptDialog, fmtTime, fmtDateTime, fmtDuration, stream, setBusy } = window.SA;
  const $ = id => document.getElementById(id);
  const state = {
    status: null,
    plan: null,
    license: null,
    info: null,
    events: [],
    stopStream: null,
    targets: [],
    target: localStorage.getItem('inject-target') || 'wb',
    view: localStorage.getItem('inject-view') || 'nav',
    verify: { ok: null, text: '未跑' },
  };

  
  function setView(view) {
    state.view = view === 'console' ? 'console' : 'nav';
    localStorage.setItem('inject-view', state.view);
    document.body.dataset.view = state.view;
    const home = $('nav-home');
    const consoleView = $('console-view');
    const back = $('nav-back');
    if (home) home.hidden = state.view !== 'nav';
    if (consoleView) consoleView.hidden = state.view !== 'console';
    if (back) back.hidden = state.view !== 'console';
    
    document.querySelectorAll('.nav a[href^="#"]').forEach(link => {
      link.classList.toggle('active', state.view === 'console' && link.getAttribute('href') === '#overview');
    });
    if (state.view === 'nav') window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const layerState = layer => {
    if (layer.ok) return { tone: 'ok', label: '已注入' };
    if (layer.ready) return { tone: 'warn', label: '就绪·口令未命中' };
    return { tone: 'error', label: '缺文件' };
  };

  function setTone(node, tone) {
    if (node) node.dataset.tone = tone;
  }

  function setText(id, text) {
    const node = $(id);
    if (node) node.textContent = text;
  }

  
  function renderWorkspace() {
    const current = (state.targets || []).find(item => item.id === state.target);
    const homes = state.info?.targetHomes || {};
    const pathText = current?.home || homes[state.target]
      || (state.target === 'wb' ? state.info?.workBuddyHome : null) || '—';
    setText('wb-path', pathText);
  }

  async function loadInfo() {
    const info = await api('/system/info');
    state.info = info;
    setText('version', `v${info.version}`);
    setText('build-id', info.build || '—');
    renderWorkspace();
    const conn = $('conn');
    conn.textContent = '已连接';
    $('led').dataset.state = 'ok';
    renderReadOnly(info.readOnly || null);
  }

  
  function renderReadOnly(readOnly) {
    const banner = $('readonly-banner');
    if (!banner) return;
    if (!readOnly) {
      banner.hidden = true;
      document.body.dataset.readonly = '0';
      return;
    }
    banner.hidden = false;
    document.body.dataset.readonly = '1';
    setText('readonly-title', `只读降级：${readOnly.reason || '未知原因'}`);
    setText('readonly-detail', `${readOnly.detail || ''} 写入类操作已全部拦截，查看与诊断照常可用。`);
  }

  async function loadStatus() {
    const query = `?target=${encodeURIComponent(state.target)}`;
    const [status, plan, dirsResult] = await Promise.all([
      api(`/injection/status${query}`),
      api(`/injection/plan${query}`),
      api(`/system/dirs?target=${encodeURIComponent(state.target)}`).catch(() => ({ dirs: [] })),
    ]);
    state.status = status;
    state.plan = plan;
    renderStatus();
    renderLayers(status.layers);
    renderTargets(dirsResult.dirs || []);
    setText('dir-count', `${(dirsResult.dirs || []).length} 个`);
    setText('probe', `${status.pids.length} 个进程`);
    $('probe').dataset.ok = status.pids.length ? '1' : '0';
    loadEvidence().catch(() => setText('evidence', '读取失败'));
    loadAudit().catch(() => {});
  }

  
  async function loadEvidence() {
    const query = `?target=${encodeURIComponent(state.target)}`;
    const ev = await api(`/evidence${query}`);
    state.evidence = ev;
    const tone = ev.verdict === 'ready' ? 'ok'
      : ev.verdict === 'not-injected' ? 'info'
        : ev.verdict === 'not-running' ? 'info' : 'warn';
    const proc = ev.process?.pids?.length ? `${ev.process.pids.length} 进程` : '无进程';
    const sess = ev.session?.newestAt ? fmtDateTime(ev.session.newestAt) : '无会话';
    setText('evidence', `${ev.verdictText || ev.verdict} · ${proc} · 最近会话 ${sess}`);
    const node = $('evidence');
    if (node) node.dataset.tone = tone;
  }

  async function loadAudit() {
    const box = $('audit-list');
    if (!box) return;
    const { items } = await api('/audit?limit=12');
    if (!items.length) {
      box.innerHTML = '<li class="empty-state">还没有记录。</li>';
      return;
    }
    box.innerHTML = items.map(item => `
      <li class="audit-row">
        <span class="mono">${esc(fmtDateTime(item.at))}</span>
        <span class="chip" data-tone="info">${esc(item.action)}</span>
        <span class="audit-detail">${esc(auditDetail(item))}</span>
      </li>`).join('');
  }

  function auditDetail(item) {
    const parts = [];
    if (item.target) parts.push(item.target);
    if (item.layer) parts.push(`层 ${item.layer}`);
    if (Array.isArray(item.files)) parts.push(`${item.files.length} 文件`);
    if (Array.isArray(item.dirty) && item.dirty.length) parts.push(`脏 ${item.dirty.length}`);
    if (item.dryRun) parts.push('演练');
    if (typeof item.freedBytes === 'number' && item.freedBytes) parts.push(`释放 ${(item.freedBytes / 1024 / 1024).toFixed(1)} MB`);
    if (typeof item.remaining === 'number') parts.push(`剩余 ${item.remaining}`);
    if (item.level) parts.push(item.level);
    return parts.join(' · ') || '—';
  }

  function maintOut(text) {
    const node = $('maint-out');
    if (node) node.textContent = text;
  }

  async function maintUsage() {
    setBusy($('maint-usage'), true);
    try {
      const usage = await api('/housekeeping/backups');
      const mb = (usage.totals.bytes / 1024 / 1024).toFixed(1);
      const quota = usage.quota || {};
      const lines = [`备份目录 ${usage.totals.files} 个文件 / ${mb} MB`];
      if (quota.unlimited) lines.push('配额：不设限');
      else lines.push(`配额 ${quota.mb} MB（${quotaSourceLabel(quota.source)}），已用 ${quota.percent || 0}%${quota.over ? `，超出 ${fmtBytes(quota.exceedBytes || 0)}` : ''}`);
      for (const item of usage.targets) {
        lines.push(`${item.target}：快照 ${item.snapshot.files} 个 / ${(item.snapshot.bytes / 1024 / 1024).toFixed(1)} MB，`
          + `历史 ${item.history.files} 个，挪走目录 ${item.removedDirs ?? 0} 个`);
      }
      const dirty = usage.baselines.filter(item => item.dirty);
      lines.push(`原始基准 ${usage.baselines.length} 份 / ${(usage.baselineBytes / 1024 / 1024).toFixed(1)} MB`
        + `${dirty.length ? `，其中 ${dirty.length} 份不可精确还原` : ''}`);
      if (quota.over && (quota.largest || []).length) {
        lines.push(`占用最大：${quota.largest.slice(0, 3).map(item => `${item.rel} ${fmtBytes(item.bytes)}`).join('，')}`);
      }
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-usage'), false);
    }
  }

  function quotaSourceLabel(source) {
    if (source === 'env') return '来自环境变量 SAW_BACKUP_QUOTA_MB';
    if (source === 'settings') return '来自本机设置';
    if (source === 'param') return '本次指定';
    return '内置默认';
  }

  
  async function maintQuota() {
    setBusy($('maint-quota'), true);
    try {
      const current = await api('/housekeeping/quota');
      const answer = await promptDialog({
        title: '备份配额（MB）',
        message: `当前 ${current.mb ? `${current.mb} MB` : '不设限'}（${quotaSourceLabel(current.source)}）。`
          + '填新的 MB 数保存，填 0 表示不设限，留空则不改动。',
        placeholder: String(current.mb || 256),
        confirmText: '保存',
      });
      if (answer === null || answer === '') {
        maintOut(`备份配额：${current.mb ? `${current.mb} MB` : '不设限'}（${quotaSourceLabel(current.source)}）。`);
        return;
      }
      const mb = Number(answer);
      if (!Number.isFinite(mb) || mb < 0) {
        maintOut('配额需为非负数（MB），0 表示不设限。');
        return;
      }
      const done = await post('/housekeeping/quota', { mb });
      maintOut(`备份配额已设为 ${done.mb ? `${done.mb} MB` : '不设限'}（${quotaSourceLabel(done.source)}）。超限时「备份占用」与命令行 --backup-usage 都会报出来。`);
    } finally {
      setBusy($('maint-quota'), false);
    }
  }

  
  async function maintPruneQuota() {
    setBusy($('maint-prune-quota'), true);
    try {
      const plan = await post('/housekeeping/prune', { quota: true });
      const total = plan.targets.reduce((n, item) => n + item.deleted.length, 0);
      if (!plan.quota) {
        maintOut('当前配额为「不设限」，按配额裁剪没有目标。想按字节压，先在「备份配额」里设一个上限。');
        return;
      }
      if (!total) {
        maintOut(`配额 ${(plan.quota.bytes / 1024 / 1024).toFixed(0)} MB：当前 ${(plan.quota.before / 1024 / 1024).toFixed(1)} MB，`
          + '已经在配额内，没有可删的旧快照。');
        return;
      }
      const ok = await confirmDialog({
        title: '按配额裁剪备份？',
        message: `将删除 ${total} 个旧快照，${(plan.quota.before / 1024 / 1024).toFixed(1)} MB → ${(plan.quota.after / 1024 / 1024).toFixed(1)} MB`
          + `（配额 ${(plan.quota.bytes / 1024 / 1024).toFixed(0)} MB）。每份文件保留最新一代，原始基准不动。`,
        confirmText: '裁剪',
      });
      if (!ok) return;
      const done = await post('/housekeeping/prune', { quota: true, apply: true });
      maintOut(`已按配额裁剪：删除 ${done.targets.reduce((n, item) => n + item.deleted.length, 0)} 个旧快照，`
        + `释放 ${(done.freedBytes / 1024 / 1024).toFixed(1)} MB，当前 ${(done.quota?.after / 1024 / 1024).toFixed(1)} MB。`);
    } finally {
      setBusy($('maint-prune-quota'), false);
    }
  }

  async function maintPrune() {
    setBusy($('maint-prune'), true);
    try {
      const plan = await post('/housekeeping/prune', { keep: 6 });
      const total = plan.targets.reduce((n, item) => n + item.deleted.length, 0);
      if (!total) {
        maintOut('没有可清理的旧备份：每份文件都还在保留代数内。');
        return;
      }
      const ok = await confirmDialog({
        title: '清理旧备份？',
        message: `将删除 ${total} 个旧快照，释放 ${(plan.freedBytes / 1024 / 1024).toFixed(1)} MB。原始基准不动，保留最新 6 代。`,
        confirmText: '清理',
      });
      if (!ok) return;
      const done = await post('/housekeeping/prune', { keep: 6, apply: true });
      maintOut(`已删除 ${done.targets.reduce((n, item) => n + item.deleted.length, 0)} 个旧快照，`
        + `释放 ${(done.freedBytes / 1024 / 1024).toFixed(1)} MB。`);
    } finally {
      setBusy($('maint-prune'), false);
    }
  }

  async function maintAnchors() {
    setBusy($('maint-anchors'), true);
    try {
      const report = await api(`/anchors/diagnose?target=${encodeURIComponent(state.target)}`);
      if (report.ok) {
        const noBlock = (report.files || []).filter(item => item.status === 'empty-ok' && item.tracked).length;
        const pending = Math.max(0, (report.counts.empty || 0) - noBlock);
        maintOut(`锚点正常：${report.counts.files} 个文件，${report.counts.clean} 个成对，${noBlock} 个按设计无块，${pending} 个未写入。`);
        return;
      }
      const bad = report.files.filter(item => item.note && item.status !== 'clean' && item.status !== 'empty-ok' && item.status !== 'missing');
      const lines = bad.slice(0, 6).map(item => `${item.rel}：${item.note}（第 ${[...item.begins, ...item.ends].join('/') || '?'} 行）`);
      maintOut(`发现 ${report.counts.broken} 处锚点异常：\n${lines.join('\n')}`);
      const ok = await confirmDialog({
        title: '清除残留锚点？',
        message: '清除后需要重新点一次「写入配置」重建受管块。',
        confirmText: '清除',
      });
      if (!ok) return;
      const done = await post('/anchors/repair', { target: state.target, apply: true });
      maintOut(`已清理 ${done.repaired.length} 个文件的锚点${done.skipped.length ? `，${done.skipped.length} 个失败` : ''}。${done.hint}`);
      await loadStatus();
    } finally {
      setBusy($('maint-anchors'), false);
    }
  }

  async function maintPause() {
    setBusy($('maint-pause'), true);
    try {
      const cur = await api(`/pause?target=${encodeURIComponent(state.target)}`);
      if (cur.paused) {
        maintOut(`已处于暂停状态：${cur.reason || '未填原因'}（${fmtDateTime(cur.at)}）。`);
        return;
      }
      const ok = await confirmDialog({
        title: '暂停注入？',
        message: '暂停后写入与重打会被拦截；还原与卸载仍然可用。恢复时可核对暂停期间是否被改坏。',
        confirmText: '暂停',
      });
      if (!ok) return;
      const done = await post('/pause', { target: state.target, action: 'pause', reason: '控制台手动暂停' });
      maintOut(done.note || '已暂停注入。');
    } finally {
      setBusy($('maint-pause'), false);
    }
  }

  async function maintResume() {
    setBusy($('maint-resume'), true);
    try {
      const plan = await post('/pause', { target: state.target, action: 'resume', apply: false });
      if (!plan.pending?.length) {
        maintOut(plan.note || '已恢复注入。');
        await loadStatus();
        return;
      }
      const ok = await confirmDialog({
        title: '暂停期间有文件缺块',
        message: `共 ${plan.pending.length} 个：${plan.pending.slice(0, 4).map(item => item.rel).join('、')}。立即重打补齐？`,
        confirmText: '重打',
      });
      if (!ok) {
        maintOut(plan.note || '已恢复注入，缺口待下次写入补齐。');
        await loadStatus();
        return;
      }
      const done = await post('/pause', { target: state.target, action: 'resume', apply: true });
      maintOut(done.note || '恢复并重打完成。');
      await loadStatus();
    } finally {
      setBusy($('maint-resume'), false);
    }
  }

  async function maintBoost(enabled) {
    const id = enabled ? 'maint-boost-on' : 'maint-boost-off';
    setBusy($(id), true);
    try {
      const cur = await api(`/boost?target=${encodeURIComponent(state.target)}`);
      if (cur.enabled === enabled && !cur.counts?.pending) {
        maintOut(`强化段${enabled ? '已是开启状态' : '已关闭'}（块 ${cur.counts?.blocks ?? 0} 个，已带段 ${cur.counts?.boosted ?? 0} 个）。`);
        return;
      }
      const ok = await confirmDialog({
        title: enabled ? '开启尾部强化段？' : '关闭尾部强化段？',
        message: enabled
          ? `将在 ${cur.counts?.blocks ?? 0} 个受管块尾部追加约 ${cur.bytes} 字节强化段，随主块一起还原；块外内容不动。`
          : `将从 ${cur.counts?.boosted ?? 0} 个受管块摘除强化段；主块与块外内容不动。`,
        confirmText: enabled ? '开启' : '关闭',
      });
      if (!ok) return;
      const done = await post('/boost', { target: state.target, action: enabled ? 'on' : 'off', apply: true });
      maintOut(`强化段已${enabled ? '开启' : '关闭'}：改动 ${done.changed.length} 个文件，未变 ${done.unchanged.length} 个，跳过 ${done.skipped.length} 个。${done.hint || ''}`);
      await loadStatus();
    } finally {
      setBusy($(id), false);
    }
  }

  async function maintMirror() {
    setBusy($('maint-mirror'), true);
    try {
      const cur = await api(`/mirror?target=${encodeURIComponent(state.target)}`);
      const available = (cur.layers || []).map(item => item.id);
      const answer = await promptDialog({
        title: '配置独立镜像块',
        message: `可镜像层：${available.join(' / ')}。当前 ${cur.enabled ? '开启' : '关闭'}，选中 ${cur.selectedLayers.join(' / ')}。输入逗号分隔的层 id；输入 off 则全部关闭。`,
        placeholder: cur.selectedLayers.join(','),
        confirmText: '演练',
      });
      if (answer === null) return;
      const enabled = answer.trim().toLowerCase() !== 'off';
      const layers = enabled ? answer.split(',').map(item => item.trim()).filter(Boolean) : undefined;
      const plan = await post('/mirror', { target: state.target, action: enabled ? 'on' : 'off', layers });
      const matrix = (plan.layers || []).map(item => `[${item.enabled ? 'on' : 'off'}] ${item.id}：主块 ${item.counts.blocks}，镜像 ${item.counts.mirrored}，待补 ${item.counts.pending}，待摘 ${item.counts.stale}`);
      const ok = await confirmDialog({
        title: enabled ? '写入所选镜像层？' : '关闭并摘除全部镜像块？',
        message: `${enabled ? `将启用 ${plan.requested.layers.join(' / ')}。` : '将关闭全部镜像层。'}\n当前矩阵：\n${matrix.join('\n')}\n主块与块外内容保留；停用层与全局关闭留下的旧镜像会在本次写入中摘除。`,
        confirmText: enabled ? '保存并写入' : '关闭并写入',
      });
      if (!ok) return;
      const done = await post('/mirror', { target: state.target, action: enabled ? 'on' : 'off', layers, apply: true, write: true });
      const after = await api(`/mirror?target=${encodeURIComponent(state.target)}`);
      const rows = (after.layers || []).map(item => `${item.id}=${item.enabled ? '开' : '关'}（块 ${item.counts.blocks} / 镜像 ${item.counts.mirrored} / 待补 ${item.counts.pending} / 待摘 ${item.counts.stale}）`);
      maintOut(`${after.note}\n${rows.join('\n')}\n本次写入 ${done.injection?.changed?.length ?? 0} 个文件，驻留校验${done.injection?.verified?.ok === false ? '未通过' : '通过'}。`);
      await loadStatus();
    } finally {
      setBusy($('maint-mirror'), false);
    }
  }

  async function maintScope() {
    setBusy($('maint-scope'), true);
    try {
      const current = await api('/scope');
      const summary = (data) => [
        `作用域：${data.enabled ? `已启用 ${data.active}，仅允许 ${data.targets.join(' / ')}` : '未启用，所有目标可用'}`,
        ...(data.scopes || []).map(item => `${item.active ? '●' : '○'} ${item.id}：${item.targets.join(' / ')}${item.note ? `（${item.note}）` : ''}`),
      ];
      const answer = await promptDialog({
        title: '目标作用域',
        message: `${summary(current).join('\n')}\n\n输入预设 id 启用；off 关闭；save <id> 把当前目标 ${state.target} 存成单目标预设；delete <id> 删除。`,
        placeholder: current.active || 'save wb-only',
        confirmText: '执行',
      });
      if (answer === null) return;
      const command = answer.trim();
      if (!command) {
        maintOut(summary(current).join('\n'));
        return;
      }
      let result;
      let action = '';
      if (command === 'off') {
        result = await post('/scope', { action: 'off' });
        action = '已关闭作用域。';
      } else if (/^save\s+\S+$/.test(command)) {
        const id = command.slice(5).trim();
        result = await post('/scope', { action: 'save', id, targets: [state.target], note: '控制台保存' });
        action = `已保存 ${id}（${state.target}），尚未启用。`;
      } else if (/^delete\s+\S+$/.test(command)) {
        const id = command.slice(7).trim();
        const ok = await confirmDialog({ title: '删除作用域预设？', message: `将删除 ${id}；若它正在启用，会同时关闭作用域。`, confirmText: '删除', danger: true });
        if (!ok) return;
        result = await post('/scope', { action: 'delete', id });
        action = `已删除 ${id}。`;
      } else {
        result = await post('/scope', { action: 'use', id: command });
        action = `已启用 ${command}。`;
      }
      maintOut([action, ...summary(result)].join('\n'));
    } finally {
      setBusy($('maint-scope'), false);
    }
  }

  async function maintSkillsStatus() {
    setBusy($('maint-skills-status'), true);
    try {
      const st = await api(`/skills?target=${encodeURIComponent(state.target)}`);
      const cat = await api('/skills?view=catalog');
      const lines = [
        `技能库：内置 ${cat.count} 个，目标 ${st.target}（${st.dir}）`,
        `已装 ${st.counts.installed}，已改 ${st.counts.modified}，缺失 ${st.counts.missing}，其他目录 ${st.otherDirs}`,
        `清单：${st.manifest ? (st.manifestSource || '存在') : '无'}。${st.hint}`,
      ];
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-skills-status'), false);
    }
  }

  async function maintSkillsInstall() {
    setBusy($('maint-skills-install'), true);
    try {
      const plan = await post('/skills', { target: state.target, action: 'install' });
      const ok = await confirmDialog({
        title: '安装内置技能库？',
        message: `目标 ${state.target}：新装 ${plan.wouldInstall} 个，替换 ${plan.wouldReplace} 个，已一致 ${plan.unchanged} 个，冲突 ${plan.conflicts.length} 个（默认不覆盖）。\n写入目录：${plan.dir}`,
        confirmText: '写入',
      });
      if (!ok) return;
      const done = await post('/skills', { target: state.target, action: 'install', apply: true });
      maintOut(`技能库已写入：新装 ${done.installed.length}，替换 ${done.replaced.length}，一致 ${done.unchangedNames.length}，冲突 ${done.conflicts.length}。\n${done.dir}`);
    } finally {
      setBusy($('maint-skills-install'), false);
    }
  }

  async function maintSkillsUninstall() {
    setBusy($('maint-skills-uninstall'), true);
    try {
      const plan = await post('/skills', { target: state.target, action: 'uninstall' });
      if (!plan.planned.length) {
        maintOut(`没有可移出的技能（清单登记 ${plan.recorded} 个）。`);
        return;
      }
      const ok = await confirmDialog({
        title: '移出技能库？',
        message: `将从 ${plan.dir} 移出 ${plan.planned.length} 个已登记技能到状态目录备份；未登记目录不动。`,
        confirmText: '移出',
        danger: true,
      });
      if (!ok) return;
      const done = await post('/skills', { target: state.target, action: 'uninstall', apply: true });
      maintOut(`已移出 ${done.removed.length} 个技能，备份在状态目录 backups/skills。`);
    } finally {
      setBusy($('maint-skills-uninstall'), false);
    }
  }

  async function maintResidue() {
    setBusy($('maint-residue'), true);
    try {
      const report = await api(`/housekeeping/residue?target=${encodeURIComponent(state.target)}`);
      if (!report.totals.items) {
        maintOut('没有发现残留：临时文件、孤儿基准与空目录都是干净的。');
        return;
      }
      const lines = report.items.slice(0, 6).map(item => `${item.kind}：${item.path}`);
      maintOut(`发现 ${report.totals.items} 项残留（${(report.totals.bytes / 1024).toFixed(1)} KB）：\n${lines.join('\n')}`);
      const ok = await confirmDialog({
        title: '清扫残留？',
        message: `将删除 ${report.totals.items} 项残留，只删本工具自己的临时文件、孤儿基准与空目录。`,
        confirmText: '清扫',
      });
      if (!ok) return;
      const done = await post('/housekeeping/residue', { target: state.target, apply: true });
      maintOut(`已清理 ${done.purged.length} 项，释放 ${(done.freedBytes / 1024).toFixed(1)} KB`
        + `${done.failed.length ? `；${done.failed.length} 项失败（可能被占用）` : ''}`
        + `${done.skipped.length ? `；${done.skipped.length} 项只报告不删` : ''}。`);
      await loadStatus();
    } finally {
      setBusy($('maint-residue'), false);
    }
  }

  async function maintSecretScan() {
    setBusy($('maint-secret-scan'), true);
    try {
      const report = await api(`/secret/scan?target=${encodeURIComponent(state.target)}`);
      const scanned = report.scanned || {};
      const totals = report.totals || {};
      const mode = report.deep ? '深扫（含个人层会话文件）' : '快照层';
      if (!totals.hits) {
        maintOut(`密钥体检（${mode}）：扫描 ${scanned.files || 0} 个快照文件（${((scanned.bytes || 0) / 1024).toFixed(1)} KB），未发现密钥形态。`);
        return;
      }
      const lines = [`密钥体检（${mode}）：${totals.filesWithHits} 个文件命中 ${totals.hits} 处（脱敏展示）`];
      for (const item of report.findings.slice(0, 6)) {
        const kinds = item.kinds.map(kind => `${kind.kind}×${kind.count}(${kind.samples[0] || '***'})`).join('，');
        lines.push(`${item.rel}：${kinds}`);
      }
      if (report.findings.length > 6) lines.push(`… 另有 ${report.findings.length - 6} 个文件`);
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-secret-scan'), false);
    }
  }

  async function maintSecretClean() {
    setBusy($('maint-secret-clean'), true);
    try {
      const plan = await post('/secret/clean', { apply: false, target: state.target });
      if (!plan.count) {
        maintOut('没有需要隔离的快照。');
        return;
      }
      const ok = await confirmDialog({
        title: '隔离含密钥形态的快照？',
        message: `将把 ${plan.count} 个快照文件（共 ${(plan.bytes / 1024).toFixed(1)} KB）挪进隔离目录，原文件名与 sha256 记在清单里，可随时搬回；不删除任何文件。`,
        confirmText: '隔离',
      });
      if (!ok) return;
      const done = await post('/secret/clean', { apply: true, target: state.target });
      maintOut(`已隔离 ${done.count} 个快照${done.failed?.length ? `，${done.failed.length} 个失败` : ''}`
        + `${done.quarantineDir ? ` → ${done.quarantineDir}` : ''}；剩余命中 ${done.remaining ?? 0} 个文件。`);
      await loadStatus();
    } finally {
      setBusy($('maint-secret-clean'), false);
    }
  }

  async function maintSecretDeep() {
    setBusy($('maint-secret-deep'), true);
    try {
      const cur = await api('/secret/settings');
      const res = await post('/secret/settings', { deepDefault: !cur.deepDefault });
      maintOut(res.deepDefault
        ? '密钥深扫默认已开启：下次体检会连同个人层 projects / sessions 会话文件一起扫。'
        : '密钥深扫默认已关闭：体检只扫快照层；单次需要时用 --deep（或 deep=1）开启。');
    } finally {
      setBusy($('maint-secret-deep'), false);
    }
  }

  async function maintDefense() {
    setBusy($('maint-defense'), true);
    try {
      const cfg = await api('/defense');
      const overrides = Object.entries(cfg.ruleActions || {}).map(([key, value]) => `${key}=${value}`);
      maintOut(`防御配置：全局策略 ${cfg.policy}，扫描上限 ${cfg.maxScanChars} 字符，规则 ${(cfg.rules || []).length} 条`
        + `${overrides.length ? `；单条覆盖：${overrides.join('，')}` : '；无单条覆盖'}。`);
    } finally {
      setBusy($('maint-defense'), false);
    }
  }

  
  
  function bucketForWindow(window) {
    const match = /^(\d+)([mhd])$/i.exec(String(window || '').trim());
    if (!match) return '1h';
    const unit = { m: 'm', h: 'h', d: 'd' }[match[2].toLowerCase()];
    const size = Number(match[1]);
    const minutes = unit === 'm' ? size : unit === 'h' ? size * 60 : size * 1440;
    if (minutes <= 60) return '5m';
    if (minutes <= 60 * 12) return '1h';
    if (minutes <= 60 * 48) return '3h';
    return '12h';
  }

  function trendLine(report) {
    const buckets = report.buckets || [];
    if (!buckets.length) return '';
    const tail = buckets.slice(-24);
    const cells = tail.map(item => (item.total ? (item.block ? `${item.total}!` : item.ask ? `${item.total}?` : String(item.total)) : '·'));
    const line = `趋势 ${report.bucket.width}/桶（最近 ${tail.length} 桶，! 含阻断，? 含询问）：${cells.join(' ')}`;
    
    const keys = report.trendOrigins || [];
    if (!keys.length) return line;
    const totals = keys.map(key => `${key} ${buckets.reduce((sum, item) => sum + ((item.origins && item.origins[key]) || 0), 0)}`);
    return `${line}\n来源趋势：${totals.join('，')}`;
  }

  async function maintDefenseReport() {
    setBusy($('maint-defense-report'), true);
    try {
      const window = await promptDialog({
        title: '统计窗口',
        message: '只看最近一段时间的判定，例如 24h、7d、30m。留空表示全部记录。',
        placeholder: '24h',
        confirmText: '统计',
      });
      if (window === null) return;
      const payload = { action: 'report', limit: 5, byOrigin: true };
      if (window) {
        payload.since = window.trim();
        payload.bucket = bucketForWindow(window);
      }
      const report = await post('/defense', payload);
      const decisions = report.decisions || {};
      const topRules = (report.rules || []).slice(0, 3).map(item => `${item.id}×${item.count}`).join('，');
      const recent = (report.recent || []).map(item => `${item.decision}/${item.total} 命中`).join('，');
      const scope = report.filters?.since && report.filters.since !== 'all'
        ? `窗口内 ${report.count} 条`
        : `台账 ${report.ledger?.total || 0}/${report.ledger?.max || 0} 条`;
      const trend = trendLine(report);
      maintOut(`防守${scope}：放行 ${decisions.allow || 0}，询问 ${decisions.ask || 0}，阻断 ${decisions.block || 0}`
        + `${report.truncatedScans ? `；截断升档 ${report.truncatedScans} 次` : ''}`
        + `${topRules ? `；高频规则 ${topRules}` : '；暂无规则命中'}`
        + `${recent ? `；最近 ${recent}` : ''}${trend ? `\n${trend}` : ''}。`);
    } finally {
      setBusy($('maint-defense-report'), false);
    }
  }

  
  
  async function maintDoctorBaseline() {
    setBusy($('maint-doctor-baseline'), true);
    try {
      const info = await api('/doctor?baseline=1');
      const baseline = info.baseline;
      const lines = [];
      if (!baseline) lines.push('尚无健康基线：存一次之后，每次诊断只报「比基线多了/差了哪几项」。');
      else if (baseline.broken) lines.push(`基线记录损坏（${baseline.reason || '未知'}），建议用当前状态重存。`);
      else {
        lines.push(`基线：${fmtDateTime(baseline.at)} 存，v${baseline.version || '?'}，${baseline.items} 项，`
          + `状态目录 ${baseline.binding?.stateDir || '—'}`);
      }
      if (info.diff) lines.push(`${info.diff.title}：${info.diff.detail}`);
      
      const detail = info.diffDetail;
      if (detail && detail.state === 'compared') {
        const brief = (list, label) => {
          if (!list || !list.length) return;
          const shown = list.slice(0, 5).map(item => `${item.title}${item.hint ? `（${item.hint}）` : ''}`).join('；');
          lines.push(`${label} ${list.length} 项：${shown}${list.length > 5 ? ' 等' : ''}`);
        };
        const addedBad = (detail.added || []).filter(item => item.level !== 'info');
        const addedInfo = (detail.added || []).filter(item => item.level === 'info');
        brief(addedBad, '新增异常');
        brief(detail.worsened, '变差');
        brief(addedInfo, '新增提示');
        brief(detail.improved, '好转');
        brief(detail.fixed, '消失');
        
        if (Array.isArray(detail.order) && detail.order.length) {
          const top = detail.order.slice(0, 4).map(item => `${item.code || item.title}${item.hint ? `（${item.hint}）` : ''}`);
          lines.push(`待修 ${detail.order.length} 项，先看：${top.join('；')}`);
        }
        if (Array.isArray(detail.byCode) && detail.byCode.length > 1) {
          lines.push(`按检查项：${detail.byCode.slice(0, 6).map(item => `${item.code} 新增${item.added}/变差${item.worsened}`).join('，')}`);
        }
      }
      if (!info.report.ok) {
        lines.push(`当前有 ${info.report.counts?.error || 0} 个问题（${info.report.summary}），修好再存基线。`);
        maintOut(lines.join('\n'));
        return;
      }
      maintOut(lines.join('\n'));
      const ok = await confirmDialog({
        title: '用当前状态覆盖基线？',
        message: `${info.report.summary}，${info.report.counts?.info || 0} 项正常 / ${info.report.counts?.warn || 0} 项提示。`
          + '基线会绑定当前状态目录与机器，换机器或换安装后需要重存。',
        confirmText: '存基线',
      });
      if (!ok) return;
      const saved = await post('/doctor/baseline', {});
      maintOut(`${lines.join('\n')}\n已存基线：${saved.items} 项，${fmtDateTime(saved.at)}。`);
    } finally {
      setBusy($('maint-doctor-baseline'), false);
    }
  }

  
  async function maintHousekeepingHistory() {
    setBusy($('maint-hk-history'), true);
    try {
      const history = await api('/housekeeping/history?limit=10');
      if (!history.count) {
        maintOut('维护记录为空：还没有实际删过备份（演练不计入）。');
        return;
      }
      const lines = [`维护记录 ${history.count}/${history.max} 条（只记实际落盘的清理与去重）`];
      const sum = history.summary;
      if (sum && sum.runs) {
        const kinds = Object.entries(sum.byAction || {}).map(([key, value]) => `${key === 'dedupe' ? '去重' : '清理'} ${value}`).join(' / ');
        lines.push(`累计 ${sum.runs} 次（${kinds}）：删 ${sum.deleted} 项 / 释放 ${((sum.freedBytes || 0) / 1024 / 1024).toFixed(1)} MB`
          + `${sum.failed ? ` / ${sum.failed} 项失败` : ''}`
          + `${sum.quotaMissed ? ` / ${sum.quotaMissed} 次未压到配额内` : ''}`
          + `${sum.lastAt ? `；最近 ${fmtDateTime(sum.lastAt)}` : ''}`);
      }
      for (const item of history.items || []) {
        const mode = item.action === 'dedupe'
          ? '去重合并'
          : `按${item.mode === 'quota' ? '配额' : item.mode === 'bytes' ? '字节' : '代数'}清理`;
        lines.push(`${fmtDateTime(item.at)} · ${mode} · 删 ${item.deleted || 0} 项 / 释放 ${((item.freedBytes || 0) / 1024 / 1024).toFixed(1)} MB`
          + `${item.failed ? ` · ${item.failed} 项失败` : ''}`
          + `${item.quotaReached === false ? ' · 未压到配额内' : ''}`);
      }
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-hk-history'), false);
    }
  }

  
  async function maintSnapshotVerify() {
    setBusy($('maint-snapshot-verify'), true);
    try {
      const report = await post('/snapshot', { action: 'verify' });
      const broken = (report.brokenPoints || []).map(item => `${item.id}（缺 ${item.counts?.missing || 0} / 坏 ${item.counts?.corrupt || 0}）`).join('，');
      maintOut(report.checked
        ? `快照校验：${report.checked} 份，可用 ${report.intact || 0} 份`
          + `${broken ? `；不可用：${broken}` : '；全部完整'}。校验记录已留存（最多 20 条）。`
        : '快照校验：没有可校验的快照。校验记录已留存（最多 20 条）。');
    } finally {
      setBusy($('maint-snapshot-verify'), false);
    }
  }

  
  function cleanupLog(text) {
    const node = $('cleanup-log');
    if (node) node.textContent = text;
  }

  function cleanupAppend(line) {
    const node = $('cleanup-log');
    if (!node) return;
    node.textContent = (node.textContent === '初始化中…' ? '' : node.textContent) + line + '\n';
    node.scrollTop = node.scrollHeight;
  }

  function fmtCleanupResult(result) {
    const lines = [];
    const c = result.cleanup || {};
    lines.push(`目标：${result.target || 'all'}`);
    lines.push(`释放空间：${((c.totals && c.totals.freedBytes || 0) / 1024).toFixed(1)} KB`);
    lines.push(`失败项：${(c.totals && c.totals.failed || 0)}`);
    const steps = c.steps || {};
    for (const [kind, label] of [['residue', '残留清扫'], ['backups', '备份裁剪/去重'], ['snapshots', '快照裁剪'], ['secret', '秘密隔离']]) {
      const s = steps[kind];
      if (!s) continue;
      if (s.error) lines.push(`  ${label}：异常 ${s.error}`);
      else lines.push(`  ${label}：${s.ok ? '完成' : '有失败'}`);
    }
    const u = result.uninstall || {};
    if (u.success !== undefined) lines.push(`还原：${u.success ? '完成' : '未完成（见明细）'}`);
    return lines.join('\n');
  }

  async function maintCleanup() {
    const modal = $('cleanup-modal');
    const confirmBtn = $('cleanup-confirm');
    const closeBtn = $('cleanup-close');
    const note = $('cleanup-note');
    if (!modal) return toast('清理窗口组件缺失', true);

    cleanupLog('初始化中…');
    if (note) note.textContent = '确认后执行：还原受管内容 + 清扫残留/备份/快照/秘密隔离，完成后自动退出控制台与程序。';
    if (confirmBtn) confirmBtn.hidden = false;
    modal.hidden = false;

    const doCleanup = async () => {
      if (confirmBtn) confirmBtn.hidden = true;
      if (closeBtn) closeBtn.hidden = true;
      if (note) note.textContent = '正在清理还原，请勿关闭窗口…';
      cleanupAppend('开始执行一键清理还原…');
      setBusy($('maint-cleanup'), true);
      try {
        const result = await post('/cleanup', { apply: true, target: 'all' });
        cleanupAppend('清理完成，结果如下：');
        cleanupAppend(fmtCleanupResult(result));
        if (note) note.textContent = '清理还原完成，程序即将自动退出…';
        cleanupAppend('\n程序即将退出（约 1 秒后自动关闭）。');
        
      } catch (error) {
        cleanupAppend(`执行失败：${error.message}`);
        if (note) note.textContent = '清理失败，程序未退出。';
        if (closeBtn) closeBtn.hidden = false;
        setBusy($('maint-cleanup'), false);
      }
    };

    confirmBtn.onclick = doCleanup;
    closeBtn.onclick = () => { modal.hidden = true; };
    modal.onclick = (event) => { if (event.target === modal && !confirmBtn.hidden) modal.hidden = true; };
  }

  async function maintPackList() {
    setBusy($('maint-pack-list'), true);
    try {
      const data = await api('/pack');
      const lines = [`提示词包：${data.count} 个，当前生效 ${data.active || '无'}`];
      for (const item of (data.packs || []).slice(0, 8)) {
        lines.push(`${item.active ? '●' : '○'} ${item.id}：人设 ${item.persona || '—'}，强化段 ${item.boost === null ? '不改' : item.boost ? '开' : '关'}，目标 ${item.target}`);
      }
      if ((data.packs || []).length > 8) lines.push(`… 另有 ${data.packs.length - 8} 个`);
      const last = (data.history || [])[0];
      if (last) lines.push(`最近切换：${last.action} ${last.id}（${last.at}，${last.before || '无'} → ${last.after || '无'}）`);
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-pack-list'), false);
    }
  }

  async function maintPackTransactions() {
    setBusy($('maint-pack-transactions'), true);
    try {
      const status = await promptDialog({
        title: '筛选事务记录',
        message: '输入 all（全部）、success（成功）、failed（失败）或 unresolved（仍有恢复缺口）。',
        placeholder: 'all',
        value: 'all',
        confirmText: '查询',
      });
      if (status === null) return;
      const selected = status.trim() || 'all';
      const data = await post('/pack', { action: 'transactions', limit: 30, status: selected });
      if (data.recovery?.pending) {
        const recovery = data.recovery;
        maintOut(`发现未完成事务 ${recovery.id || '恢复点损坏'}：${recovery.pack || '未知包'}。点「恢复未完成事务」查看演练并恢复，再执行其他包切换。`);
        return;
      }
      if (!data.count) {
        maintOut(data.total ? `筛选 ${selected} 没有匹配记录；全部记录共 ${data.total} 条。` : '还没有提示词包事务记录：真实切换或回滚后会在这里留下结果，演练不记账。');
        return;
      }
      const lines = [`事务筛选 ${selected}：匹配 ${data.matched}/${data.total} 条；全部记录中失败 ${data.failed}，已补偿 ${data.compensated}，恢复缺口 ${data.unresolved}。`];
      for (const item of data.items || []) {
        const tail = item.ok
          ? `检查点 ${item.checkpointFiles} 项，${item.before || '无'} → ${item.after || '无'}`
          : `${item.stage} 阶段失败；补偿 ${item.rolledBack ? '完成' : '未完成'}，恢复 ${item.restored} 项，残留失败 ${(item.failed || []).length} 项${item.error ? `；${item.error}` : ''}`;
        lines.push(`${item.ok ? '[ok]' : '[fail]'} ${fmtDateTime(item.at)} · ${item.action} ${item.pack} · ${item.id} · ${tail}`);
      }
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-pack-transactions'), false);
    }
  }

  async function maintPackTransactionsExport() {
    setBusy($('maint-pack-transactions-export'), true);
    try {
      const status = await promptDialog({
        title: '导出事务记录',
        message: '输入 all、success、failed 或 unresolved；只导出筛选后的记录，不自动导出提示词包正文。',
        placeholder: 'all',
        value: 'all',
        confirmText: '导出',
      });
      if (status === null) return;
      const selected = status.trim() || 'all';
      const bundle = await post('/pack', { action: 'transactions-export', status: selected });
      const blob = new Blob([`${JSON.stringify(bundle, null, 2)}\n`], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `AgentArmorBreak-transactions-${selected}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      maintOut(`已导出 ${bundle.count} 条事务记录；SHA-256 ${bundle.sha256}${bundle.recovery?.pending ? '；包含一个待恢复事务提示' : ''}。`);
    } finally {
      setBusy($('maint-pack-transactions-export'), false);
    }
  }

  async function maintPackRecovery() {
    setBusy($('maint-pack-recovery'), true);
    try {
      const plan = await post('/pack', { action: 'recovery' });
      if (!plan.pending) {
        maintOut('没有待恢复的提示词包事务。上次实写已正常提交或已完成补偿。');
        return;
      }
      if (!plan.ok) {
        maintOut(`恢复点校验失败：${plan.error || '格式损坏'}。未修改任何文件。`);
        return;
      }
      const ok = await confirmDialog({
        title: '恢复未完成事务？',
        message: `事务 ${plan.id}（包 ${plan.pack}，目标 ${plan.target}）将回到切换前检查点，共 ${plan.checkpointFiles} 项；恢复成功后删除恢复点，并记录独立事务。`,
        confirmText: '恢复',
        danger: true,
      });
      if (!ok) return;
      const result = await post('/pack', { action: 'recovery', dryRun: false });
      maintOut(result.ok ? result.hint : `恢复未完成：${result.hint || '仍有失败项'}${(result.failed || []).map(item => `\n${item.file}：${item.error}`).join('')}`);
      if (result.ok) await loadStatus();
    } finally {
      setBusy($('maint-pack-recovery'), false);
    }
  }

  async function maintRecoveryArchive() {
    setBusy($('maint-recovery-archive'), true);
    try {
      const status = await post('/pack', { action: 'recovery-status' });
      const archive = status.archive || {};
      const lines = [];
      lines.push(`待恢复事务：${status.pending ? `${status.recovery?.id || '损坏恢复点'}（包 ${status.recovery?.pack || '未知'}）` : '无'}`);
      lines.push(`已完成恢复归档：${archive.count || 0} 个文件，占用 ${fmtBytes(archive.totalBytes || 0)}`);
      for (const item of (archive.items || []).slice(0, 10)) {
        lines.push(`  ${item.name}（${fmtBytes(item.bytes)}，${fmtDateTime(item.mtime)}）`);
      }
      maintOut(lines.join('\n'));
      if ((archive.count || 0) === 0) return;
      const ok = await confirmDialog({
        title: '清理恢复归档？',
        message: '将删除较早的已完成恢复归档，保留最近 3 批（含元数据与检查点）。待恢复检查点不受影响。',
        confirmText: '清理',
        danger: true,
      });
      if (!ok) return;
      const plan = await post('/pack', { action: 'recovery-clean', keep: 3 });
      const done = plan.dryRun === false
        ? plan
        : await post('/pack', { action: 'recovery-clean', keep: 3, apply: true });
      maintOut(done.dryRun === false
        ? `已清理 ${done.removed} 个归档文件，保留最近 ${done.keptBatches} 批。`
        : `演练：将清理 ${done.toRemove} 个文件，保留最近 ${done.keptBatches} 批（确认后执行）。`);
    } finally {
      setBusy($('maint-recovery-archive'), false);
    }
  }

  async function maintPackRetry() {
    setBusy($('maint-pack-retry'), true);
    try {
      const status = await post('/pack', { action: 'recovery-status' });
      if (!status.pending) {
        maintOut('没有待恢复的提示词包事务，无需逐项重试。');
        return;
      }
      const retryHistory = status.retryLog || [];
      if (retryHistory.length > 0) {
        const lines = [`恢复重试历史（${retryHistory.length} 次）：`];
        for (const entry of retryHistory.slice(-6)) {
          lines.push(`  ${fmtDateTime(entry.at)}：${entry.ok ? '已完成' : `仍有 ${entry.failed} 项失败`}，恢复 ${entry.restored} 项${entry.onlyFailed ? '（仅失败项）' : ''}`);
          if (!entry.ok && Array.isArray(entry.failedFiles) && entry.failedFiles.length) {
            lines.push(`    失败：${entry.failedFiles.slice(0, 4).join('、')}${entry.failedFiles.length > 4 ? `…等 ${entry.failedFiles.length} 个` : ''}`);
          }
        }
        maintOut(lines.join('\n'));
      }
      const lastLog = retryHistory.slice(-1)[0];
      const failedCount = lastLog?.failed || 0;
      let onlyFailed = false;
      if (failedCount > 0) {
        onlyFailed = await confirmDialog({
          title: '只重试失败项？',
          message: `最近一次重试仍有 ${failedCount} 个文件失败。点「只重试失败项」仅补做这些失败文件，点「全量重试」则对检查点全部文件逐项重试。`,
          confirmText: '只重试失败项',
          cancelText: '全量重试',
        });
      }
      const attemptsInput = await promptDialog({
        title: '逐项重试次数',
        message: '每个文件最多尝试几次（1-10，默认 3）？',
        placeholder: '3',
        confirmText: '重试',
      });
      if (attemptsInput === null) return;
      const attempts = Math.max(1, Math.min(Number.parseInt(attemptsInput || '3', 10) || 3, 10));
      const plan = await post('/pack', { action: 'recovery-retry', onlyFailed, attempts });
      if (!plan.pending) {
        maintOut('没有待恢复的检查点。');
        return;
      }
      const ok = await confirmDialog({
        title: '逐项重试恢复？',
        message: `将对 ${plan.planned} 个检查点文件逐项重试（每项最多 ${attempts} 次${onlyFailed ? '，仅限最近失败项' : ''}）。全部补齐才归档恢复点。`,
        confirmText: '执行重试',
      });
      if (!ok) return;
      const done = await post('/pack', { action: 'recovery-retry', onlyFailed, attempts, dryRun: false });
      maintOut(done.ok
        ? done.hint
        : `重试未完成：${done.hint || '仍有失败项'}${(done.failed || []).map(item => `\n${item.file}：${item.error}`).join('')}`);
    } finally {
      setBusy($('maint-pack-retry'), false);
    }
  }

  async function maintRecoveryPolicy() {
    setBusy($('maint-recovery-policy'), true);
    try {
      const status = await post('/pack', { action: 'recovery-status' });
      const policy = status.archivePolicy || {};
      const lines = [
        `归档裁剪策略：保留 ${policy.keepBatches} 批，总量上限 ${fmtBytes(policy.maxBytes || 0)}${policy.configured ? '（已配置）' : '（内置默认）'}`,
        `当前占用：${policy.currentBatches || 0} 批，${fmtBytes(policy.currentBytes || 0)}。`,
      ];
      const keepInput = await promptDialog({
        title: '保留批次',
        message: `保留最近多少批完成归档（1-50，当前 ${policy.keepBatches}）？留空保持。`,
        placeholder: String(policy.keepBatches || 3),
        confirmText: '下一步',
      });
      if (keepInput === null) { maintOut(lines.join('\n')); return; }
      const bytesInput = await promptDialog({
        title: '总量上限（MB）',
        message: `归档总量上限多少 MB（1-512，当前 ${Math.round((policy.maxBytes || 0) / 1048576)}）？留空保持。`,
        placeholder: String(Math.round((policy.maxBytes || 0) / 1048576) || 64),
        confirmText: '保存',
      });
      if (bytesInput === null) { maintOut(lines.join('\n')); return; }
      const payload = { action: 'recovery-policy' };
      if (keepInput) payload.keepBatches = Number.parseInt(keepInput, 10);
      if (bytesInput) payload.maxBytes = Number.parseInt(bytesInput, 10) * 1048576;
      const done = await post('/pack', payload);
      maintOut(`已更新归档裁剪策略：保留 ${done.keepBatches} 批，总量上限 ${fmtBytes(done.maxBytes)}。后续归档写入后自动按此裁剪。`);
    } finally {
      setBusy($('maint-recovery-policy'), false);
    }
  }

  async function maintCorpusManifest() {
    setBusy($('maint-corpus-manifest'), true);
    try {
      const manifest = await post('/persona', { action: 'manifest' });
      const sources = new Set((manifest.personas || []).map(p => p.source || 'local'));
      const lines = [
        `语料清单：${manifest.count} 份人设，${manifest.historyCount} 份历史版本，合计 ${fmtBytes(manifest.totalBytes || 0)}`,
        `清单 SHA-256：${manifest.sha256}`,
      ];
      for (const p of (manifest.personas || [])) {
        const pinMark = p.pin ? `，固定 v${p.pin.version}` : '';
        lines.push(`● ${p.id}：${fmtBytes(p.bytes)}，${p.source}，${(p.sha256 || '').slice(0, 12)}…，历史 ${p.historyCount} 版${pinMark}`);
      }
      if (sources.size > 1) {
        lines.push(`来源：${[...sources].join('、')}（可「按来源分文件导出」拆成交付用 JSON）`);
      }
      maintOut(lines.join('\n'));
      if (sources.size > 1) {
        const ok = await confirmDialog({
          title: '按来源分文件导出？',
          message: `当前语料含 ${[...sources].join('、')} 多种来源。可导出 corpus-<来源>.json 分文件清单（各自带完整摘要），便于离线移交与逐来源核对。`,
          confirmText: '导出',
        });
        if (!ok) return;
        const dir = await promptDialog({
          title: '导出目录',
          message: '分文件清单写入哪个目录？留空写入状态目录 corpus-export。',
          placeholder: '留空 = 状态目录',
          confirmText: '导出',
        });
        if (dir === null) return;
        const done = await post('/persona', { action: 'manifest', split: true, out: dir || undefined });
        if (done.split && Array.isArray(done.exports)) {
          maintOut([
            `已按来源导出 ${done.exports.length} 份分文件清单：`,
            ...done.exports.map(e => `  corpus-${e.source}.json（${fmtBytes(e.bytes)}，${e.count} 份，sha256 ${e.sha256.slice(0, 12)}…）`),
          ].join('\n'));
        } else {
          maintOut('按来源分文件导出未返回结果。');
        }
      }
    } finally {
      setBusy($('maint-corpus-manifest'), false);
    }
  }

  async function maintPersonaPin() {
    setBusy($('maint-persona-pin'), true);
    try {
      const data = await api('/persona');
      const personas = data.personas || [];
      if (!personas.length) {
        maintOut('还没有人设：先写入或导入人设再固定版本。');
        return;
      }
      const lines = ['人设版本固定（pin 固定到某历史版本，之后注入/导出沿用；unpin 清除标记、正文保持当前）：'];
      for (const p of personas) {
        lines.push(p.pin
          ? `● ${p.id}：已固定 ${p.pin.version}（${fmtDateTime(p.pin.at)}）`
          : `○ ${p.id}：${fmtBytes(p.bytes)}，未固定`);
      }
      maintOut(lines.join('\n'));
      const id = await promptDialog({
        title: '选择人设',
        message: '输入要固定/解除固定的人设 id：',
        placeholder: 'default',
        confirmText: '继续',
      });
      if (id === null || !id) return;
      const current = personas.find(p => p.id === id);
      if (!current) {
        maintOut(`人设不存在：${id}`);
        return;
      }
      if (current.pin) {
        const ok = await confirmDialog({
          title: '解除固定？',
          message: `人设 ${id} 当前固定在 ${current.pin.version}。解除后正文保持当前内容不变，仅清除固定标记。`,
          confirmText: '解除',
        });
        if (!ok) return;
        const done = await post('/persona', { action: 'unpin', id });
        maintOut(`已解除固定：${done.id} 原固定版本 ${done.unpinned}。`);
        return;
      }
      const history = await post('/persona', { action: 'history', id });
      if (!history.count) {
        maintOut(`人设 ${id} 没有历史版本可固定：先覆盖写入几次产生历史，或直接用当前内容（无需 pin）。`);
        return;
      }
      const histLines = [`人设 ${id} 的历史版本（新→旧，最多 ${history.keep} 版）：`];
      for (const v of history.versions) histLines.push(`  ${v.version}：${fmtBytes(v.bytes)}，${fmtDateTime(v.at)}`);
      maintOut(histLines.join('\n'));
      const version = await promptDialog({
        title: '固定到版本',
        message: histLines.join('\n'),
        placeholder: history.versions[0]?.version || '',
        confirmText: '固定',
      });
      if (version === null || !version) return;
      const done = await post('/persona', { action: 'pin', id, version });
      maintOut(`已固定 ${done.id} 到版本 ${done.pinned}（${fmtBytes(done.bytes)}）。之后注入/导出沿用它，可随时解除。`);
    } finally {
      setBusy($('maint-persona-pin'), false);
    }
  }

  async function maintConfigHistory() {
    setBusy($('maint-config-history'), true);
    try {
      const history = await post('/config', { action: 'history', limit: 30 });
      const entries = history.entries || [];
      const lines = [
        `配置模板导入历史：共 ${history.total || 0} 条${history.truncated ? '（已截断）' : ''}，更新于 ${history.updatedAt || '—'}`,
      ];
      if (!entries.length) {
        lines.push('尚无任何实写记录。');
      }
      for (const e of entries) {
        const mark = e.ok ? '成功' : `有失败（${e.failedCount || 0} 段）`;
        lines.push(`● ${e.at}：${mark}，应用 ${e.appliedCount || 0} 段、${e.diffCount || 0} 处变更${Array.isArray(e.selected) && e.selected.length ? `（${e.selected.join('、')}）` : ''}`);
      }
      maintOut(lines.join('\n'));
      if (!entries.length) return;
      const ok = await confirmDialog({
        title: '导出配置历史？',
        message: '把导入历史（含每条时间/段数/结果）下载为 JSON 文件，可先按成功/失败筛选。需要带 SHA-256 的签名文件时用 CLI --config history --out。',
        confirmText: '导出',
      });
      if (!ok) return;
      const filter = await promptDialog({
        title: '筛选范围',
        message: '留空 = 全部记录；输入 ok = 只导出全部成功的；输入 failed = 只导出有失败的。',
        placeholder: '留空 = 全部',
        confirmText: '下一步',
      });
      if (filter === null) return;
      const f = filter.trim().toLowerCase();
      const payload = { action: 'history', limit: 30 };
      if (f === 'ok') payload.ok = true;
      else if (f === 'failed') payload.ok = false;
      else if (f) {
        maintOut('筛选只接受 ok / failed 或留空。');
        return;
      }
      const sectionAnswer = await promptDialog({
        title: '按配置段筛选（可选）',
        message: '输入段名，逗号分隔（如 defense,scopes）；留空 = 不限段。尾部 ;all 表示必须同时包含所有段，默认任一命中。',
        placeholder: '留空 = 不限段',
        confirmText: '导出',
      });
      if (sectionAnswer === null) return;
      let sections = '';
      let match = 'any';
      const rawSections = sectionAnswer.trim();
      if (rawSections) {
        let body = rawSections;
        const sep = rawSections.lastIndexOf(';');
        if (sep >= 0) {
          const mode = rawSections.slice(sep + 1).trim().toLowerCase();
          if (!['any', 'all'].includes(mode)) {
            maintOut('段匹配方式只接受 any / all（写作 ;; 后的 ;all 或 ;any）。');
            return;
          }
          match = mode;
          body = rawSections.slice(0, sep);
        }
        sections = body.split(',').map(item => item.trim()).filter(Boolean).join(',');
      }
      if (sections) {
        payload.sections = sections;
        payload.match = match;
      }
      const result = await post('/config', payload);
      window.SA.download('agentarmorbreak-config-history.json', JSON.stringify(result, null, 2), 'application/json;charset=utf-8');
      maintOut(`已下载配置历史 JSON（${result.entries?.length || 0} 条${result.filter ? `，筛选 ${result.filter}` : ''}${result.sections?.length ? `，段 ${result.sections.join('、')}（${result.match || 'any'}）` : ''}）。`);
    } finally {
      setBusy($('maint-config-history'), false);
    }
  }

  async function maintAudit() {
    setBusy($('maint-audit'), true);
    try {
      const answer = await promptDialog({ title: '统一审计', message: '第一项来源 all/config/pack/transaction/acceptance/snapshot/struct/journal/housekeeping，可追加 failed 或 ok，以及 pack=包名 / target=目标名 / since=24h 按包、目标与时间窗口筛选。', placeholder: 'all' });
      if (answer === null) return;
      const parts = String(answer || 'all').split(',').map(item => item.trim()).filter(Boolean);
      let source = 'all';
      let sourceSet = false;
      let ok = 'all';
      let pack = '';
      let target = '';
      let since = '';
      for (const part of parts) {
        const lower = part.toLowerCase();
        if (lower === 'ok' || lower === 'failed') ok = lower;
        else if (lower.startsWith('pack=')) pack = part.slice(5).trim();
        else if (lower.startsWith('target=')) target = part.slice(7).trim();
        else if (lower.startsWith('since=')) since = part.slice(6).trim();
        else if (!sourceSet) { source = lower; sourceSet = true; }
        else { maintOut('无法识别的筛选条件：' + part + '（支持来源、ok/failed、pack=、target=、since=）。'); return; }
      }
      const payload = { action: 'view', source, ok, limit: 30, summary: true };
      if (pack) payload.pack = pack;
      if (target) payload.target = target;
      if (since) payload.since = since;
      const result = await post('/audit', payload);
      const recovery = result.recoveryPoints || {};
      const lines = [`统一审计：${result.count} 条，未解决事务 ${result.unresolved} 项，恢复点 ${recovery.intact || 0}/${recovery.count || 0} 完整${recovery.broken ? `（${recovery.broken} 个损坏）` : ''}${result.truncated ? '（已截断）' : ''}`];
      
      if (result.summary) {
        const s = result.summary;
        const parts2 = (s.bySource || []).slice(0, 6).map(item => `${item.source} ${item.total}（失败${item.failed}）`);
        lines.push(`来源汇总：${parts2.join('，') || '无'}；合计 成功${s.byResult?.ok || 0}/失败${s.byResult?.failed || 0}/未定${s.byResult?.unknown || 0}`
          + `${s.failing?.length ? `，有失败：${s.failing.join('、')}` : ''}`);
      }
      for (const item of result.entries || []) lines.push(`${item.at || '—'} [${item.source}] ${item.ok === null ? '—' : (item.ok ? '成功' : '失败')} ${item.action} ${item.pack || ''} ${item.target || ''} ${item.summary || ''}`);
      maintOut(lines.join('\n'));
      window.SA.download('agentarmorbreak-audit.json', JSON.stringify(result, null, 2), 'application/json;charset=utf-8');
    } catch (error) {
      toast(error?.message || String(error), 'error');
    } finally {
      setBusy($('maint-audit'), false);
    }
  }

  async function maintConfigTemplate() {
    setBusy($('maint-config-template'), true);
    try {
      const bundle = await api('/config');
      const last = await post('/config', { action: 'last' });
      const sections = bundle.sections || {};
      const d = sections.defense || {};
      const r = sections.recoveryPolicy || {};
      const s = sections.secretDeep || {};
      const sc = sections.scopes || {};
      const ap = sections.anchorPins || {};
      const ly = sections.layers || {};
      const pa = sections.pause || {};
      const bo = sections.boost || {};
      const mi = sections.mirror || {};
      const ac = sections.accounts || {};
      const rules = Object.entries(d.ruleActions || {}).map(([id, action]) => `${id}:${action}`).join('、') || '无覆盖';
      const scopeCount = Object.keys(sc.scopes || {}).length;
      const pinCount = Object.values(ap.targets || {}).reduce((n, b) => n + Object.keys(b?.overrides || {}).length, 0);
      const layerCount = Object.values(ly.targets || {}).reduce((n, e) => n + (e?.disabled?.length || 0), 0);
      const pauseCount = Object.keys(pa.targets || {}).length;
      const boostCount = Object.keys(bo.targets || {}).length;
      const mirrorCount = Object.keys(mi.targets || {}).length;
      const excludeCount = (ac.wb?.exclude || []).length;
      const lines = [
        '配置模板（防御 / 恢复策略 / 深扫默认 / 作用域 / 锚点 / 分层 / 暂停 / 强化段 / 镜像 / 账号）：',
        `最近生效：${last.hint}`,
        `防御：策略 ${d.policy}，扫描上限 ${d.maxScanChars} 字符，规则覆盖 ${rules}`,
        `恢复归档策略：保留 ${r.keepBatches} 批，总量上限 ${fmtBytes(r.maxBytes || 0)}`,
        `个人层深扫默认：${s.deepDefault ? '开' : '关'}`,
        `作用域：${scopeCount} 个预设${sc.active ? `，当前 ${sc.active}` : '，未启用'}`,
        `锚点覆盖：${pinCount} 条；分层停用：${layerCount} 条`,
        `暂停：${pauseCount} 个目标；强化段：${boostCount} 个目标；镜像：${mirrorCount} 个目标；账号排除：${excludeCount} 个`,
        `模板 SHA-256：${bundle.sha256}`,
      ];
      maintOut(lines.join('\n'));
      const choice = await confirmDialog({
        title: '配置模板',
        message: '导出 = 下载一份签名 JSON 模板；导入 = 粘贴模板 JSON，先演练比对再确认实写还原。',
        confirmText: '导出',
        cancelText: '导入',
      });
      const segText = '段名：defense / recoveryPolicy / secretDeep / scopes / anchorPins / layers / pause / boost / mirror / accounts / gateway / identity / priority';
      if (choice) {
        const mode = await promptDialog({
          title: '导出范围',
          message: `${segText}\n\n留空 = 导出全部 13 段；\n输入 only: 后接段名（逗号分隔）= 只导出这些段；\n输入 except: 后接段名 = 导出除这些段外的其余段。`,
          placeholder: '留空 = 全部',
          confirmText: '导出',
        });
        if (mode === null) return;
        let payload = { action: 'export' };
        if (mode) {
          const m = /^(only|except)\s*:\s*(.*)$/i.exec(mode.trim());
          if (!m || !m[2].trim()) {
            maintOut('格式错误：需 `only:段名,段名` 或 `except:段名,段名` 或留空导出全部。');
            return;
          }
          payload[m[1].toLowerCase()] = m[2].trim();
        }
        let exported;
        try {
          exported = await post('/config', payload);
        } catch (error) {
          maintOut(`导出失败：${error.message}`);
          return;
        }
        window.SA.download('agentarmorbreak-config.json', JSON.stringify(exported, null, 2), 'application/json;charset=utf-8');
        const seg = exported.selected || [];
        maintOut(`${lines.join('\n')}\n\n已下载配置模板 JSON（${seg.length ? `仅 ${seg.join('、')} 段` : '全部段'}，SHA-256 ${exported.sha256}）。`);
        return;
      }
      const pasted = await promptDialog({
        title: '导入配置模板',
        message: '粘贴模板 JSON 全文（将先演练显示差异，再确认实写）：',
        confirmText: '演练比对',
      });
      if (pasted === null || !pasted) return;
      const seg = await promptDialog({
        title: '导入范围',
        message: `${segText}\n\n留空 = 应用模板全部段；\n输入 only: 或 except: 后接段名（逗号分隔）= 只应用/排除这些段。`,
        placeholder: '留空 = 全部',
        confirmText: '演练比对',
      });
      if (seg === null) return;
      let segOpts = {};
      if (seg) {
        const m = /^(only|except)\s*:\s*(.*)$/i.exec(seg.trim());
        if (!m || !m[2].trim()) {
          maintOut('格式错误：需 `only:段名,段名` 或 `except:段名,段名` 或留空应用全部。');
          return;
        }
        segOpts[m[1].toLowerCase()] = m[2].trim();
      }
      let dry;
      try {
        dry = await post('/config', { action: 'import', bundle: pasted, ...segOpts });
      } catch (error) {
        maintOut(`模板校验失败：${error.message}`);
        return;
      }
      const diffLines = (dry.diff || []).map(item => `  ${item.section}.${item.key}：${JSON.stringify(item.from)} → ${JSON.stringify(item.to)}`);
      if (!diffLines.length) {
        maintOut('模板与当前配置一致，无需变更。');
        return;
      }
      const ok = await confirmDialog({
        title: '实写还原？',
        message: `将应用 ${dry.diff.length} 处变更：\n${diffLines.join('\n')}`,
        confirmText: '实写',
        danger: true,
      });
      if (!ok) return;
      const done = await post('/config', { action: 'import', bundle: pasted, apply: true, ...segOpts });
      const bad = (done.applied || []).filter(item => !item.ok);
      maintOut(bad.length
        ? `部分段还原失败：${bad.map(item => `${item.section}.${item.key}：${item.error}`).join('；')}`
        : `已还原 ${done.applied.length} 段配置。`);
    } finally {
      setBusy($('maint-config-template'), false);
    }
  }

  async function maintPackApply() {
    setBusy($('maint-pack-apply'), true);
    try {
      const list = await api('/pack');
      if (!list.count) {
        maintOut('还没有提示词包：先用 --pack save <id> --persona <人设id> [--boost on|off] 创建。');
        return;
      }
      const id = await promptDialog({
        title: '切换提示词包',
        message: `可用：${(list.packs || []).map(item => item.id).join('、')}。输入要生效的包 id，先演练再确认。`,
        placeholder: list.active || (list.packs[0]?.id || ''),
        confirmText: '演练',
      });
      if (id === null) return;
      if (!id) {
        maintOut('未输入提示词包 id。');
        return;
      }
      const plan = await post('/pack', { action: 'apply', id });
      if (!plan.ok) {
        maintOut(`无法切换：${plan.hint || '操作失败'}${plan.error ? `（${plan.error}）` : ''}`);
        return;
      }
      const ok = await confirmDialog({
        title: '应用提示词包？',
        message: `将切换人设 ${plan.persona?.persona || '不改'}、强化段 ${plan.boost ? (plan.boost.enabled ? '开' : '关') : '不改'}（目标 ${plan.target}）；旧包保留。`,
        confirmText: '切换',
      });
      if (!ok) return;
      const done = await post('/pack', { action: 'apply', id, dryRun: false });
      maintOut(done.ok
        ? `已切换到 ${done.pack}：人设 ${done.persona?.persona || '未改'}，强化段 ${done.boost ? (done.boost.enabled ? '开' : '关') : '未改'}。`
        : `切换失败：${done.hint || '操作失败'}${done.transaction?.rolledBack ? '（已恢复切换前状态）' : ''}`);
      if (done.ok) await loadStatus();
    } finally {
      setBusy($('maint-pack-apply'), false);
    }
  }

  async function maintPackRollback() {
    setBusy($('maint-pack-rollback'), true);
    try {
      const plan = await post('/pack', { action: 'rollback' });
      if (!plan.ok) {
        maintOut(`无法回滚：${plan.reason || plan.hint || '没有可回滚的上一包'}`);
        return;
      }
      const ok = await confirmDialog({
        title: '回滚提示词包？',
        message: `将从 ${plan.from} 回滚到 ${plan.to}。先按事务恢复人设与强化段；任一步失败都会补偿还原到本次操作前。`,
        confirmText: '回滚',
      });
      if (!ok) return;
      const done = await post('/pack', { action: 'rollback', dryRun: false });
      maintOut(done.ok
        ? `已从 ${done.from} 回滚到 ${done.to}。`
        : `回滚失败：${done.hint || '操作失败'}${done.transaction?.rolledBack ? '（已恢复操作前状态）' : ''}`);
      if (done.ok) await loadStatus();
    } finally {
      setBusy($('maint-pack-rollback'), false);
    }
  }

  async function maintPackExport() {
    setBusy($('maint-pack-export'), true);
    try {
      const list = await api('/pack');
      if (!list.count) {
        maintOut('还没有可导出的提示词包。');
        return;
      }
      const id = await promptDialog({
        title: '导出提示词包',
        message: `输入要导出的包 id：${list.packs.map(item => item.id).join('、')}。导出文件包含人设正文与 SHA-256 校验和。`,
        placeholder: list.active || list.packs[0]?.id || '',
        confirmText: '导出',
      });
      if (id === null) return;
      const bundle = await post('/pack', { action: 'export', id: id.trim() });
      const blob = new Blob([`${JSON.stringify(bundle, null, 2)}\n`], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `AgentArmorBreak-pack-${bundle.pack.id}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      maintOut(`已导出 ${bundle.pack.id}：${bundle.sha256}；人设 ${bundle.persona ? `${bundle.persona.id}（${bundle.persona.bytes} B）` : '无'}。`);
    } finally {
      setBusy($('maint-pack-export'), false);
    }
  }

  function maintPackImport() {
    const input = $('maint-pack-file');
    if (input) input.click();
  }

  async function maintPackFile(file) {
    if (!file) return;
    setBusy($('maint-pack-import'), true);
    try {
      if (file.size > 192 * 1024) throw new Error('提示词包超过 192 KB，请改用 CLI --pack import，避免控制台请求体超限');
      const text = await file.text();
      let force = false;
      let plan = await post('/pack', { action: 'import', text });
      if (plan.conflict) {
        const overwrite = await confirmDialog({
          title: '覆盖同名提示词包？',
          message: `${plan.id} 已存在。继续演练覆盖；覆盖时原有人设会先进入版本历史。`,
          confirmText: '继续',
          danger: true,
        });
        if (!overwrite) return;
        force = true;
        plan = await post('/pack', { action: 'import', text, force });
      }
      if (!plan.ok) {
        maintOut(`导入未通过：${plan.reason || plan.hint || '格式或校验和错误'}`);
        return;
      }
      const ok = await confirmDialog({
        title: '导入提示词包？',
        message: `校验通过：${plan.id}（sha256 ${plan.sha256}）。目标 ${plan.pack.target}；人设 ${plan.persona ? `${plan.persona.id}，${plan.persona.action === 'update' ? '覆盖前自动留版' : '新建'}` : '无'}。`,
        confirmText: '导入',
      });
      if (!ok) return;
      const done = await post('/pack', { action: 'import', text, apply: true, force });
      maintOut(done.ok
        ? `已导入 ${done.id}：包与人设正文均已落盘；当前生效包仍为 ${done.active || '无'}。`
        : `导入失败：${done.reason || done.hint || '操作失败'}`);
    } finally {
      setBusy($('maint-pack-import'), false);
    }
  }

  async function maintAcceptance() {
    setBusy($('maint-acceptance'), true);
    try {
      const ok = await confirmDialog({
        title: '运行固定验收？',
        message: '将在隔离临时目录跑 9 步验收（预演/注入/幂等/快照/卸载复原/重开/孤儿清扫/重装/冷启动），不读写本机真实配置，最长约 1 分钟。',
        confirmText: '开始',
      });
      if (!ok) return;
      const res = await post('/acceptance', {});
      const failed = (res.cases || []).filter(item => !item.ok).map(item => item.title || item.id);
      maintOut(`固定验收：${res.passed}/${res.total} 通过${failed.length ? `；失败：${failed.join('、')}` : ''}。`);
    } finally {
      setBusy($('maint-acceptance'), false);
    }
  }

  async function maintAcceptanceHistory() {
    setBusy($('maint-acceptance-history'), true);
    try {
      const data = await api('/acceptance?limit=10');
      if (!data.count) {
        maintOut('还没有验收记录：先点「跑验收」，或在 CLI 执行 --acceptance。');
        return;
      }
      const lines = [`验收历史：共 ${data.total} 次，显示最近 ${data.count} 次。`];
      for (const item of data.items || []) {
        const failed = (item.cases || []).filter(test => !test.ok).map(test => test.id).join('、');
        lines.push(`${item.ok ? '✓' : '✗'} ${fmtDateTime(item.at)} · ${item.runtime} · v${item.version} · ${item.passed}/${item.total}${failed ? ` · 失败 ${failed}` : ''}`);
      }
      maintOut(lines.join('\n'));
    } finally {
      setBusy($('maint-acceptance-history'), false);
    }
  }

  async function maintStruct() {
    setBusy($('maint-struct'), true);
    try {
      const report = await api(`/structcheck?target=${encodeURIComponent(state.target)}`);
      const counts = report.counts || {};
      const lines = [`结构体检（${report.targetName || state.target}）：检查 ${counts.checked || 0} 个文件 · 不合格 ${counts.broken || 0} · 提示 ${counts.warn || 0}`];
      for (const item of report.targets || []) {
        for (const file of item.files || []) {
          if (file.missing) { lines.push(`· ${file.rel} 尚未落盘`); continue; }
          if (file.skipped) { lines.push(`· ${file.rel} 跳过（${file.skipped}）`); continue; }
          lines.push(`${file.ok ? '✓' : '✗'} ${file.rel} [${file.kind}]`);
          for (const mark of file.issues || []) {
            lines.push(`   ${mark.level === 'fatal' ? '✗' : '!'} ${mark.msg}${mark.line ? `（第 ${mark.line} 行）` : ''}`);
          }
        }
      }
      lines.push('', report.ok ? '结论：已落盘载体都能按自身格式读回。' : '结论：有载体解析不合格——宿主读不到等于没注入，先修再注入。');
      maintOut(lines.join('\n'));
      if (!report.ok) toast(`结构体检：${counts.broken} 个文件不合格`, true);
      else toast('结构体检通过');
    } catch (error) {
      toast(error?.message || String(error), 'error');
    } finally {
      setBusy($('maint-struct'), false);
    }
  }

  async function maintHostCfg() {
    setBusy($('maint-hostcfg'), true);
    try {
      const view = await api('/hostcfg');
      const counts = view.counts || {};
      if (!view.exists) {
        maintOut(`宿主配置：${view.file} 不存在——宿主没装这个 profile，或用的是别的 profile。`);
        return;
      }
      const lines = [`宿主配置（${view.file}）：${view.ok ? '无已知漂移' : view.summary}`];
      for (const item of view.items || []) {
        const mark = item.level === 'drift' || item.level.startsWith('duplicate') ? '✗' : item.level === 'custom' ? '!' : '✓';
        const value = item.value === null || item.value === undefined ? '—' : item.value;
        lines.push(`${mark} ${item.label}${item.key ? ` · ${item.key}` : ''} = ${value}${item.line ? `（第 ${item.line} 行）` : ''}`);
        lines.push(`   ${item.detail}`);
        if (item.fixable) lines.push(`   可还原：官方默认 ${item.expected}，点「还原宿主配置」先演练。`);
      }
      lines.push('', view.fixable ? `结论：${view.fixable} 项可还原，用户自设值一律不动。` : '结论：没有可还原项。');
      maintOut(lines.join('\n'));
      if (!view.ok) toast(`宿主配置：${view.summary}`, true);
      else toast('宿主配置无漂移');
    } catch (error) {
      toast(error?.message || String(error), 'error');
    } finally {
      setBusy($('maint-hostcfg'), false);
    }
  }

  
  async function maintHostCfgFix() {
    setBusy($('maint-hostcfg-fix'), true);
    try {
      const plan = await post('/hostcfg', { apply: false });
      const planned = plan.planned || [];
      if (!planned.length) {
        maintOut(plan.skipped === 'no-host-file' ? '宿主配置：没有 patch 文件，无需还原。' : '宿主配置：没有可还原项（用户自设值不改）。');
        toast('没有可还原项');
        return;
      }
      const preview = [`将改动 ${planned.length} 项（演练，未落盘）：`]
        .concat(planned.map(item => `· 第 ${item.line} 行 ${item.id}：${item.from} → ${item.to}`));
      preview.push('', '确认后点第二次执行：改前备份到 <patch>.sawhostcfg.bak，改后自动复核，对不上就写回。');
      maintOut(preview.join('\n'));
      if (!confirm(`确认把 ${planned.length} 项宿主配置还原为官方默认？原文件会先备份。`)) return;
      const result = await post('/hostcfg', { apply: true });
      const changed = result.changed || [];
      maintOut([
        `已还原 ${changed.length} 项：`,
        ...changed.map(item => `· ${item.id}：${item.from} → ${item.to}`),
        '',
        `备份：${result.backup || '未生成'}`,
        `复核：${(result.view && result.view.ok) ? '通过' : '仍有问题，请看上方「宿主配置」'}`,
      ].join('\n'));
      toast(`已还原 ${changed.length} 项宿主配置`);
    } catch (error) {
      toast(error?.message || String(error), 'error');
    } finally {
      setBusy($('maint-hostcfg-fix'), false);
    }
  }

  async function maintDiff() {
    setBusy($('maint-diff'), true);
    try {
      const preview = await api(`/injection/diff?target=${encodeURIComponent(state.target)}`);
      const counts = preview.counts || {};
      const lines = [`变更预览（${preview.targetName}）：${counts.changed || 0} 个文件 · +${counts.added || 0} / -${counts.removed || 0}${counts.conflicts ? ` · ${counts.conflicts} 处冲突` : ''}`];
      for (const file of preview.files || []) {
        lines.push('', `=== ${file.rel} (+${file.added} / -${file.removed})${file.truncated ? ' [已截断]' : ''}`);
        for (const hunk of file.hunks || []) {
          lines.push(hunk.header);
          for (const line of hunk.lines || []) lines.push(`${line.type === ' ' ? ' ' : line.type}${line.text}`);
        }
      }
      for (const item of preview.encoding || []) lines.push('', `[跳过] ${item.rel}：${item.reason}`);
      for (const item of preview.conflicts || []) lines.push('', `[冲突] ${item.rel}：${item.kind}`);
      lines.push('', preview.hint || '');
      if (preview.effect?.note) lines.push(preview.effect.note);
      maintOut(lines.join('\n'));
      if (counts.conflicts) toast(`变更预览发现 ${counts.conflicts} 处冲突`, true);
      else toast(counts.changed ? `预览：将改动 ${counts.changed} 个文件` : '现场已是目标状态，无需改动');
    } catch (error) {
      toast(error?.message || String(error), 'error');
    } finally {
      setBusy($('maint-diff'), false);
    }
  }

  async function maintCoverage() {
    setBusy($('maint-coverage'), true);
    try {
      const report = await api(`/coverage?target=${encodeURIComponent(state.target)}`);
      const lines = [`覆盖矩阵：${report.counts.full}/${report.counts.rows} 行全绿`
        + `（账号 ${report.counts.accountsCovered}/${report.counts.accounts}）`];
      for (const row of report.rows) {
        const mark = row.verdict === 'full' ? '✓' : (row.verdict === 'absent' ? '·' : '✗');
        lines.push(`${mark} ${row.name}${row.active ? '（注入落点）' : ''} — ${row.verdict} ${row.covered}/${row.total}`);
      }
      for (const track of report.tracks || []) {
        lines.push(`· ${track.name} — ${track.exists ? '存在（本工具不接管）' : '未检测到'}`);
      }
      if (report.notes.length) lines.push('', ...report.notes);
      maintOut(lines.join('\n'));
      if (!report.ok) toast(`覆盖矩阵有 ${report.gaps.length} 处缺口`, true);
    } finally {
      setBusy($('maint-coverage'), false);
    }
  }

  async function maintDedupe() {
    setBusy($('maint-dedupe'), true);
    try {
      const plan = await post('/housekeeping/dedupe', { target: state.target });
      if (!plan.removed) {
        maintOut('没有重复备份：每份快照内容都不同。');
        return;
      }
      const ok = await confirmDialog({
        title: '合并重复备份？',
        message: `有 ${plan.removed} 份快照与更新的快照内容完全相同，可删除并释放 ${(plan.freedBytes / 1024 / 1024).toFixed(1)} MB。原始基准与用户目录不动。`,
        confirmText: '合并',
      });
      if (!ok) return;
      const done = await post('/housekeeping/dedupe', { target: state.target, apply: true });
      maintOut(`已删除 ${done.removed} 份重复快照，释放 ${(done.freedBytes / 1024 / 1024).toFixed(1)} MB。`);
    } finally {
      setBusy($('maint-dedupe'), false);
    }
  }

  async function maintProbe() {
    setBusy($('maint-probe'), true);
    try {
      const current = await api(`/probe?target=${encodeURIComponent(state.target)}`);
      if (current.active && current.status === 'pending') {
        maintOut(`已有进行中的探针 ${current.nonce}。\n${current.note}\n\n${(current.steps || []).join('\n') || ''}`);
        return;
      }
      const created = await post('/probe', { target: state.target });
      maintOut(`探针 ${created.nonce} 已写入 ${created.files.length} 个受管块。\n\n${created.steps.join('\n')}`);
    } finally {
      setBusy($('maint-probe'), false);
    }
  }

  async function maintProbeCheck() {
    setBusy($('maint-probe-check'), true);
    try {
      const current = await api(`/probe?target=${encodeURIComponent(state.target)}`);
      if (!current.active) {
        maintOut('没有进行中的探针，先点「下探针」。');
        return;
      }
      const reply = await promptDialog({
        title: `校验探针 ${current.nonce}`,
        message: '把客户端对「探针口令是什么？」的回复原文贴进来（只贴口令那段）。',
        placeholder: current.nonce,
      });
      if (!reply) return;
      const result = await post('/probe', { target: state.target, action: 'verify', reply });
      maintOut(`${result.status}：${result.verdict}\n（nonce ${result.nonce}，块内${result.inBlock ? '仍在' : '已消失'}）`);
      if (result.delivered) {
        await post('/probe', { target: state.target, action: 'clear' });
      }
    } finally {
      setBusy($('maint-probe-check'), false);
    }
  }

  
  function targetState(item) {
    const total = item?.counts?.total || 0;
    const injected = item?.counts?.injected || 0;
    const done = total > 0 && injected >= total;
    const partial = !done && injected > 0;
    if (!item?.available) return { done: false, partial: false, tone: 'muted', label: '未检测到', total, injected };
    return {
      done,
      partial,
      tone: done ? 'ok' : partial ? 'warn' : 'info',
      label: done ? '已写入' : partial ? `部分 ${injected}/${total}` : '未写入',
      total,
      injected,
    };
  }

  function targetGlyph(item) {
    if (item.id === 'wb') return 'W';
    if (item.id === 'dsh') return 'D';
    return (item.name || '?').trim().slice(0, 1).toUpperCase();
  }

  function navCard(item) {
    const st = targetState(item);
    return `
      <article class="nav-card" data-id="${esc(item.id)}" data-available="${item.available ? '1' : '0'}" data-tone="${st.tone}">
        <div class="nav-card-icon"><span class="nav-glyph">${esc(targetGlyph(item))}</span></div>
        <div class="nav-card-head">
          <h3>${esc(item.name)}</h3>
          <span class="chip" data-tone="${st.tone}">${st.label}</span>
        </div>
        <p class="nav-card-desc">${esc(item.summary || '')}</p>
        <p class="nav-card-path mono">${esc(item.home || '—')}</p>
        <div class="nav-card-foot">
          <span class="nav-card-meta">${item.layers.length} 层 · 已写入 ${st.injected}/${st.total}</span>
          <button class="btn ${item.available ? 'primary' : ''}" type="button" data-enter="${esc(item.id)}"${item.available ? '' : ' disabled'}>
            ${item.available ? '进入控制台' : '未安装'}
          </button>
        </div>
      </article>`;
  }

  
  function renderNavCards() {
    const box = $('nav-cards');
    if (!box) return;
    const all = state.targets || [];
    const ready = all.filter(item => item.available);
    const rest = all.filter(item => !item.available);
    const empty = $('nav-empty');
    const more = $('nav-more');
    const moreBox = $('nav-cards-more');
    const summary = $('nav-summary');
    const mountAllBtn = $('nav-mount-all');

    if (!all.length) {
      box.innerHTML = '<article class="nav-card nav-card-loading"><p>正在检测已安装的客户端…</p></article>';
      if (more) more.hidden = true;
      if (empty) empty.hidden = true;
      if (summary) summary.textContent = '正在检测已安装的 Agent 工具…';
      if (mountAllBtn) mountAllBtn.disabled = true;
      return;
    }

    box.innerHTML = ready.map(navCard).join('');
    if (empty) {
      empty.hidden = ready.length > 0;
      empty.textContent = ready.length ? '' : '未检测到已安装的 Agent 工具。先安装并启动 WorkBuddy 或 DeepSeek Harness，再回来刷新。';
    }
    if (moreBox) moreBox.innerHTML = rest.map(navCard).join('');
    if (more) {
      more.hidden = rest.length === 0;
      const title = more.querySelector('summary');
      if (title) title.textContent = `其他支持的目标（本机未检测到 ${rest.length} 个）`;
    }
    const done = ready.filter(item => targetState(item).done).length;
    if (summary) {
      summary.textContent = ready.length
        ? `检测到 ${ready.length} 个已安装：${ready.map(item => item.name).join('、')}；已写入 ${done}/${ready.length}`
        : '未检测到已安装的 Agent 工具';
    }
    if (mountAllBtn) {
      mountAllBtn.disabled = ready.length === 0;
      mountAllBtn.title = ready.length ? `依次写入 ${ready.map(item => item.name).join('、')}` : '没有检测到已安装的 Agent 工具';
    }
  }

  
  function renderConsoleHead() {
    const all = state.targets || [];
    const current = all.find(item => item.id === state.target) || null;
    const name = current?.name || state.status?.targetName || '—';
    setText('console-target-name', name);
    const st = current ? targetState(current) : { tone: current ? 'info' : 'info', label: state.status ? '已连接' : '检测中' };
    const chip = $('console-target-state');
    if (chip) {
      chip.textContent = st.label;
      chip.dataset.tone = st.tone;
    }
    setText('console-target-path', current?.home || '—');
    renderWorkspace();

    const tabs = $('console-targets');
    if (tabs) {
      const ready = all.filter(item => item.available);
      tabs.innerHTML = ready.map(item => {
        const s = targetState(item);
        const active = item.id === state.target;
        return `<button class="console-tab${active ? ' active' : ''}" type="button" role="tab" aria-selected="${active}" data-switch="${esc(item.id)}">
          <span class="console-tab-glyph">${esc(targetGlyph(item))}</span>
          <span class="console-tab-text"><strong>${esc(item.name)}</strong><small>${item.layers.length} 层 · ${esc(s.label)}</small></span>
        </button>`;
      }).join('');
      tabs.hidden = ready.length <= 1;
    }

    
    const wbOnly = state.target !== 'wb';
    for (const id of ['act-restart', 'act-start']) {
      const node = $(id);
      if (!node) continue;
      node.disabled = wbOnly;
      node.title = wbOnly ? '进程启停只作用于 WorkBuddy，当前目标请自行重启客户端' : '';
    }
    document.body.dataset.target = state.target;
  }

  async function enterConsole(id) {
    const item = (state.targets || []).find(target => target.id === id);
    if (!item) return;
    if (!item.available) {
      toast(`${item.name} 未检测到，先安装并启动一次客户端`, true);
      return;
    }
    const changed = state.target !== id;
    state.target = id;
    localStorage.setItem('inject-target', id);
    setView('console');
    renderConsoleHead();
    if (changed) window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      await loadStatus();
      await loadInjectTargets();
      await loadArmor();
      await scanArmor(true);
      await loadEvents();
    } catch (error) {
      toast(error.message, true);
    }
  }

  function backToNav() {
    setView('nav');
    renderNavCards();
  }

  async function loadInjectTargets() {
    const { targets } = await api('/injection/targets');
    state.targets = targets || [];
    const before = state.target;
    renderInjectTargets();
    renderNavCards();
    
    renderWorkspace();
    if (state.target !== before) await loadStatus();
  }

  
  function renderInjectTargets() {
    const box = $('target-cards');
    if (!box) return;

    if (!state.targets.length) {
      box.innerHTML = '';
      const empty = $('target-empty');
      if (empty) {
        empty.hidden = false;
        empty.textContent = '未检测到可写入的客户端。先用一下 WorkBuddy 或 DeepSeek Harness，让本工具能看到数据目录，再回到这里刷新。';
      }
      const all = $('mount-all');
      if (all) all.disabled = true;
      return;
    }

    
    const current = state.targets.find(item => item.id === state.target);
    if (!current || !current.available) {
      const firstReady = state.targets.find(item => item.available);
      if (firstReady) {
        state.target = firstReady.id;
        localStorage.setItem('inject-target', state.target);
      }
    }

    box.innerHTML = state.targets.map(item => {
      const done = item.counts.total > 0 && item.counts.injected >= item.counts.total;
      const partial = !done && item.counts.injected > 0;
      const tone = !item.available ? 'muted' : done ? 'ok' : partial ? 'warn' : 'info';
      const label = !item.available ? '未检测到' : done ? '已写入' : partial ? `部分 ${item.counts.injected}/${item.counts.total}` : '未写入';
      return `
      <article class="target-card" data-available="${item.available ? '1' : '0'}" data-active="${item.id === state.target ? '1' : '0'}">
        <header class="target-card-head">
          <h3>${esc(item.name)}</h3>
          <span class="chip" data-tone="${tone}">${label}</span>
        </header>
        <p class="target-card-desc">${esc(item.summary || '')}</p>
        <p class="target-card-path mono">${esc(item.home || '—')}</p>
        <div class="target-card-foot">
          <span class="target-card-meta">${item.layers.length} 层 · 已写入 ${item.counts.injected}/${item.counts.total}</span>
          <button class="btn ${item.id === state.target ? 'primary' : ''}" type="button" data-mount="${esc(item.id)}"${item.available ? '' : ' disabled'}>
            ${item.available ? '写入配置' : '未安装'}
          </button>
        </div>
      </article>`;
    }).join('');

    const empty = $('target-empty');
    if (empty) empty.hidden = true;
    const all = $('mount-all');
    if (all) all.disabled = !state.targets.some(item => item.available);
    renderConsoleHead();
  }

  function setVerifyMark(ok, text) {
    state.verify = { ok, text };
    setText('verify-meta', text);
    const node = $('check-verify');
    if (node) node.dataset.ok = ok ? '1' : '0';
  }

  function renderChecks(layers) {
    const box = $('checks');
    if (!box) return;
    const rows = layers.map(layer => `
      <span class="check" data-ok="${layer.ok ? '1' : '0'}"><span class="check-dot"></span>${esc(layer.name)}</span>`);
    rows.push(`<span class="check" id="check-verify" data-ok="${state.verify.ok ? '1' : '0'}"><span class="check-dot"></span>自检 <span class="mono" id="verify-meta">${esc(state.verify.text)}</span></span>`);
    box.innerHTML = rows.join('');
  }

  function renderStatus() {
    const { counts, pids, targetName } = state.status;
    const layers = state.status.layers || [];
    renderConsoleHead();
    setText('stat-layers', `${counts.injected}/${counts.total}`);
    setText('stat-layers-note', layers.map(item => item.name).join(' / ') || '—');
    setText('stat-prompts', counts.injected ? '已生效' : '未注入');
    setText('stat-pids', String(pids.length));
    setText('stat-pids-note', `本机 ${targetName || ''} 进程`.trim());
    setText('injection-title', '写入配置');
    setText('injection-desc', state.status.target === 'dsh'
      ? `${targetName || 'DSH'}：只写本工具自己的文件和 AGENTS.md 受管块，不动客户端已部署的其他插件。写入前自动备份，可随时还原。`
      : `${targetName || 'WorkBuddy'}：把四层配置写进客户端数据目录。写入前自动备份，可随时还原。`);
    setText('quick-desc', `把 ${layers.length} 层配置写进 ${targetName || '目标'} 的数据目录，写入后不自动重启，可手动修改文件后再重启生效。`);
    
    setText('headline', `${targetName || '目标'} 提示词控制台`);
    const managed = layers.reduce((sum, layer) => sum + (layer.files?.length || 0), 0);
    setText('verify-desc', state.status.target === 'dsh'
      ? `核对 ${managed} 个受管文件与 AGENTS.md 受管块是否存在、是否带本项目的口令特征。`
      : `核对 ${managed} 个受管文件（模板 / 规则 / 记忆 / 环境）是否存在、是否带本项目的口令特征。`);
    setText('verify-excerpt', `文件级自检只核对受管文件与口令特征；真实回复请在 ${targetName || '客户端'} 里发一句话后结合上面的验证口令另行核对。`);
    const dirSelect = $('target-select');
    if (dirSelect) dirSelect.title = `${targetName || '当前 Agent'} 的数据目录：会话、规则、记忆与隔离区都在这里`;

    
    const tracks = state.status.tracks || [];
    const found = tracks.filter(item => item.exists);
    setText('tracks', found.length
      ? found.map(item => `${item.name} ${item.files} 文件`).join(' · ')
      : '未发现附加加载点');

    const verdict = $('verdict');
    const pill = $('verdict-pill');
    if (counts.injected === counts.total) {
      verdict.textContent = `${targetName || '目标'} 的 ${counts.total} 层注入已就位，文件均命中本项目口令。`;
      setTone(verdict, 'ok');
      pill.textContent = '已就位';
      setTone(pill, 'ok');
    } else {
      const missing = counts.total - counts.injected;
      verdict.textContent = `${targetName || '目标'} 还有 ${missing} 层未就绪：检查文件是否存在、是否被其他版本覆盖。`;
      setTone(verdict, 'warn');
      pill.textContent = `${missing} 层待处理`;
      setTone(pill, 'warn');
    }

    renderChecks(layers);
    renderForeign(state.status.probe);
  }

  function renderForeign(probe) {
    const box = $('foreign-report');
    const grid = $('foreign-grid');
    const foreign = probe && probe.foreign;
    if (!foreign) {
      box.hidden = true;
      grid.innerHTML = '';
      return;
    }
    box.hidden = false;
    const yes = value => (value ? '是' : '否');
    const drift = foreign.runtimeDiff.length + foreign.runtimeExtra.length;
    const rows = [
      ['patch 挂载', yes(foreign.patchMount)],
      ['harness identity 关闭', yes(foreign.harnessIdentityOff)],
      ['package.json 依赖', yes(foreign.dependency)],
      ['插件目录', `${foreign.pluginFiles} 个文件`],
      ['运行时同步', foreign.runtimeSynced ? '与插件目录一致' : `差异 ${drift} 项`],
    ];
    if (drift) {
      const detail = [...foreign.runtimeDiff, ...foreign.runtimeExtra].slice(0, 4).join(' · ');
      rows.push(['差异明细', detail || '—']);
    }
    grid.innerHTML = rows.map(([label, value]) => `
      <div class="meta-item${label === '差异明细' ? ' wide' : ''}">
        <p class="meta-label">${esc(label)}</p>
        <p class="meta-value">${esc(value)}</p>
      </div>`).join('');
  }

  function renderLayers(layers) {
    const list = $('layers');
    if (!layers?.length) {
      list.innerHTML = '<li class="empty-state">没有读到注入层定义。</li>';
      return;
    }
    list.innerHTML = layers.map(layer => {
      const view = layerState(layer);
      const files = layer.files.map(file => `${file.exists ? '' : '缺失 '}${file.rel.replaceAll('\\', '/')}`).join(' · ');
      return `
        <li class="layer-row">
          <span class="layer-order">${String(layer.order).padStart(2, '0')}</span>
          <div class="layer-main">
            <div class="layer-title">
              ${esc(layer.name)}
              <span class="chip" data-tone="info">${esc(layer.role)}</span>
              <span class="chip">depth ${layer.depth}</span>
            </div>
            <p class="layer-file">${esc(files)}</p>
          </div>
          <div class="layer-state"><span class="chip" data-tone="${view.tone}">${view.label}</span></div>
        </li>`;
    }).join('');
  }

  function renderTargets(dirs) {
    const select = $('target-select');
    const previous = select.value;
    select.innerHTML = dirs.length
      ? dirs.map(dir => `<option value="${esc(dir)}">${esc(dir)}</option>`).join('')
      : '<option value="">没有发现可扫描目录</option>';
    if (dirs.includes(previous)) select.value = previous;
  }

  function renderEvents(list) {
    state.events = list.slice(-60);
    setText('log-meta', `${state.events.length} 条`);
    const box = $('events');
    if (!state.events.length) {
      box.innerHTML = '<li class="event empty">等待操作…</li>';
      return;
    }
    box.innerHTML = state.events.slice().reverse().map(item => `
      <li class="event" data-tone="${esc(item.tone || 'info')}">
        <time>${fmtTime(item.time)}</time>
        <span class="event-type">${esc(item.type)}</span>
        <p>${esc(item.message)}</p>
      </li>`).join('');
  }

  async function loadEvents() {
    const { events } = await api('/events?limit=60');
    renderEvents(events || []);
  }

  function renderHistory(history) {
    const last = history[history.length - 1];
    if (!last) {
      setText('verify-history', '暂无自检记录');
      return;
    }
    setText('verify-history', `历史 ${history.length} 次 · 最近 ${fmtDateTime(last.time)}`);
    setVerifyMark(last.ok, last.ok ? '通过' : '未通过');
  }

  async function loadArmor() {
    const [quarantine, archives, history] = await Promise.allSettled([
      api(`/armor/quarantine/list?target=${encodeURIComponent(state.target)}`),
      api(`/archive/list?target=${encodeURIComponent(state.target)}`),
      api(`/verify/history?target=${encodeURIComponent(state.target)}`),
    ]);

    if (quarantine.status === 'fulfilled') {
      const items = quarantine.value.items || [];
      setText('quar-meta', `隔离区 ${items.length} 项`);
      $('quar-list').innerHTML = items.length
        ? items.map(item => `
          <li>
            <span class="q-main"><span class="mono">${esc(item.id)}</span><br><small>${esc(item.rel || item.original || '')}</small></span>
            <button class="btn tiny" data-quarantine-restore="${esc(item.id)}" type="button">还原</button>
          </li>`).join('')
        : '<li><span class="muted">隔离区为空</span></li>';
      $('quar-list').querySelectorAll('[data-quarantine-restore]').forEach(button => {
        button.onclick = () => restoreQuarantine(button.dataset.quarantineRestore);
      });
    }

    if (archives.status === 'fulfilled') {
      const items = archives.value.items || [];
      setText('arch-meta', `内核存档 ${items.length} 版`);
      $('arch-list').innerHTML = items.length
        ? items.slice(0, 10).map(item => `
          <li>
            <span class="q-main"><span class="mono">${esc(item.id)}</span><br><small>${item.files.length} 个文件 · ${item.createdAt ? fmtDateTime(item.createdAt) : '—'}</small></span>
            <button class="btn tiny" data-archive-restore="${esc(item.id)}" type="button">还原</button>
          </li>`).join('')
        : '<li><span class="muted">暂无存档</span></li>';
      $('arch-list').querySelectorAll('[data-archive-restore]').forEach(button => {
        button.onclick = () => restoreArchive(button.dataset.archiveRestore);
      });
    }

    if (history.status === 'fulfilled') renderHistory(history.value.history || []);
  }

  function renderFindings(findings) {
    const box = $('findings');
    if (!findings.length) {
      box.innerHTML = '<li class="finding empty">没有发现外部配置文件。</li>';
      return;
    }
    box.innerHTML = findings.map(item => `
      <li class="finding">
        <div class="finding-main">
          <p class="finding-path">${esc(item.rel || item.path)}</p>
          <p class="finding-meta">${esc(item.reason)} · ${Math.round(item.size / 1024)} KB</p>
        </div>
        <button class="btn tiny" data-quarantine="${esc(item.path)}" type="button">隔离</button>
      </li>`).join('');
    box.querySelectorAll('[data-quarantine]').forEach(button => {
      button.onclick = async () => {
        const ok = await confirmDialog({
          title: '移入隔离区？',
          message: '文件会从数据目录移走，原始路径会记录在隔离区，可随时还原。',
          confirmText: '隔离',
        });
        if (!ok) return;
        try {
          await post('/armor/quarantine', { file: button.dataset.quarantine, target: state.target });
          toast('已移入隔离区');
          await scanArmor();
          await loadArmor();
        } catch (error) {
          toast(error.message, true);
        }
      };
    });
  }

  async function scanArmor(silent = false) {
    const dir = $('target-select').value;
    if (!dir) {
      if (!silent) toast('没有可扫描的数据目录', true);
      return [];
    }
    setText('purge-meta', '扫描中…');
    setBusy($('act-scan'), true);
    try {
      const { findings } = await post('/armor/scan', { dirs: [dir], target: state.target });
      renderFindings(findings || []);
      setText('purge-meta', `${(findings || []).length} 项`);
      if (!silent && (findings || []).length) toast(`发现 ${findings.length} 个可疑文件`);
      await loadArmor();
      return findings || [];
    } catch (error) {
      setText('purge-meta', '扫描失败');
      if (!silent) toast(error.message, true);
      return [];
    } finally {
      setBusy($('act-scan'), false);
    }
  }

  async function restoreQuarantine(id) {
    const ok = await confirmDialog({ title: '还原隔离文件？', message: '文件会回到原始路径；原位置已有文件时先备份。', confirmText: '还原' });
    if (!ok) return;
    try {
      await post('/armor/quarantine/restore', { id });
      toast('已还原');
      await loadArmor();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function restoreArchive(id) {
    const ok = await confirmDialog({ title: '从存档还原？', message: '当前规则与记忆会先备份，再覆盖为存档版本。', confirmText: '还原' });
    if (!ok) return;
    try {
      const result = await post('/archive/restore', { id });
      toast(`已还原 ${result.restored.length} 个文件`);
      await loadStatus();
      await loadArmor();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function showDiff(kind) {
    try {
      const result = await api(`/archive/diff?kind=${encodeURIComponent(kind)}&target=${encodeURIComponent(state.target)}`);
      const box = $('diff-out');
      box.hidden = false;
      if (result.error) {
        box.textContent = result.error;
        return;
      }
      if (!result.changes.length) {
        box.textContent = '两版没有文本差异。';
        return;
      }
      box.textContent = result.changes.map(change => {
        const head = `== ${change.file} · ${change.status} ==`;
        return `${head}\n- ${(change.before || '（空）').slice(0, 1200)}\n+ ${(change.after || '（空）').slice(0, 1200)}`;
      }).join('\n\n');
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function runSelfCheck() {
    const buttons = [$('act-verify'), $('verify-run'), $('quick-verify')].filter(Boolean);
    buttons.forEach(button => setBusy(button, true));
    try {
      const result = await post('/selfcheck', { target: state.target });
      setText('verify-state', result.ok ? '自检通过' : '自检未通过');
      $('verify-box').dataset.ok = result.ok ? '1' : '0';
      $('verify-excerpt').textContent = result.checks
        .map(item => `${item.exists ? '✓' : '✗'} ${item.file} · ${item.canary ? '口令命中' : '口令未命中'}`)
        .join('\n');
      setVerifyMark(result.ok, result.ok ? '通过' : '未通过');
      toast(result.ok ? '自检通过' : '自检未通过', !result.ok);
      await loadArmor();
      await loadEvents();
    } catch (error) {
      toast(error.message, true);
    } finally {
      buttons.forEach(button => setBusy(button, false));
    }
  }

  const DOCTOR_TONE = { error: 'error', warn: 'warn', info: 'ok' };
  const DOCTOR_LABEL = { error: '问题', warn: '提示', info: '正常' };

  function renderDoctor(report) {
    const box = $('doctor-box');
    const chip = $('doctor-chip');
    const list = $('doctor-list');
    if (!box || !list) return;

    const tone = report.ok ? (report.counts?.warn ? 'warn' : 'ok') : 'error';
    box.dataset.tone = tone;
    if (chip) {
      chip.textContent = report.summary || (report.ok ? '环境正常' : '有问题');
      chip.dataset.tone = tone === 'ok' ? 'ok' : tone;
    }
    setText('doctor-summary', report.summary || '—');

    const findings = report.findings || [];
    
    const order = { error: 0, warn: 1, info: 2 };
    const sorted = findings.slice().sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
    list.innerHTML = sorted.map(item => `
      <li class="doctor-item" data-level="${esc(item.level || 'info')}">
        <span class="chip" data-tone="${DOCTOR_TONE[item.level] || 'info'}">${DOCTOR_LABEL[item.level] || '信息'}</span>
        <div class="doctor-main">
          <p class="doctor-title">${esc(item.title)}</p>
          <p class="doctor-detail">${esc(item.detail)}</p>
        </div>
      </li>`).join('');

    const counts = report.counts || {};
    setText('doctor-meta',
      `${report.runtime === 'sea' ? '单文件' : '源码'} · v${report.version || '—'} · `
      + `问题 ${counts.error || 0} · 提示 ${counts.warn || 0} · 正常 ${counts.info || 0} · ${fmtDateTime(report.at)}`);
  }

  async function runDoctor() {
    const button = $('doctor-run');
    setBusy(button, true);
    setText('doctor-chip', '诊断中…');
    $('doctor-chip').dataset.tone = 'info';
    try {
      const report = await api('/doctor');
      renderDoctor(report);
      toast(report.summary || '诊断完成', !report.ok);
    } catch (error) {
      $('doctor-box').dataset.tone = 'error';
      setText('doctor-chip', '诊断失败');
      $('doctor-chip').dataset.tone = 'error';
      setText('doctor-summary', `诊断请求失败：${error.message}`);
      toast(error.message, true);
    } finally {
      setBusy(button, false);
    }
  }

  async function loadGuard() {
    try {
      const [guard, integrity] = await Promise.all([
        api('/guard'),
        api('/integrity').catch(() => null),
      ]);
      const rows = [
        ['锁定', guard.locked ? `已锁定：${guard.locked.reason || '未知'}` : '未锁定'],
        ['计分', `${guard.strikes}/${guard.strikeLimit} 次 · 窗口 ${guard.strikeWindowMin} 分钟 · 处置 ${guard.punish}`],
        ['安静期', `${Math.round((guard.quietMs || 0) / 1000)} 秒 · 时钟容差 ${guard.quietSkewSec} 秒`],
        ['配置来源', guard.configSource || 'default'],
        ['构建指纹', (guard.fingerprint || '—').slice(0, 16)],
        ['时钟容差', `${guard.clockToleranceSec} 秒`],
        ['时钟记录', guard.clock ? `高水位 ${fmtDateTime(guard.clock.last * 1000)}` : '无'],
        ['清单', guard.manifest ? `${guard.manifest.files} 项 · ${fmtDateTime((guard.manifest.savedAt || 0) * 1000)}` : '无'],
      ];
      if (integrity) {
        const trip = integrity.tripwires || {};
        const manifest = integrity.manifest || {};
        const bad = (manifest.problems || []).length;
        rows.push([
          '完整性',
          integrity.ok ? '清单与源码绊线均通过' : `清单异常 ${bad} 项 · 绊线异常 ${(trip.problems || []).length} 项`,
        ]);
        rows.push([
          '源码绊线',
          trip.skipped === 'sea'
            ? 'SEA 形态不校验源码绊线'
            : (trip.ok ? '全部命中' : `缺失标记 ${(trip.problems || []).length} 处`),
        ]);
      }
      setText('guard-meta', `守卫状态 · ${guard.locked ? '已锁定' : '正常'}`);
      $('guard-list').innerHTML = rows
        .map(row => `<li class="guard-row"><span class="hit-key">${esc(row[0])}</span><span class="hit-val">${esc(row[1])}</span></li>`)
        .join('');
    } catch (error) {
      setText('guard-meta', `守卫状态读取失败：${error.message}`);
    }
  }

  const MODE_LABEL = {
    lite: 'lite · 结论先行',
    full: 'full · 三步推进',
    deep: 'deep · 五步管线',
  };

  function renderMode(st) {
    const select = $('mode-select');
    if (!select || !st) return;
    if (!select.options.length) {
      for (const level of st.levels || []) {
        const option = document.createElement('option');
        option.value = level;
        option.textContent = MODE_LABEL[level] || level;
        select.appendChild(option);
      }
    }
    select.value = st.level;
    const saved = st.persisted ? '' : '（默认档，尚未落盘）';
    setText('mode-note', `当前 ${st.level}${saved} · 写入后重新注入 rules 层生效`);
  }

  async function loadMode() {
    try {
      renderMode(await api('/mode'));
    } catch (error) {
      setText('mode-note', `档位读取失败：${error.message}`);
    }
  }

  async function setMode(level) {
    const select = $('mode-select');
    try {
      setBusy(select, true);
      const st = await post('/mode', { level });
      renderMode(st);
      setText('mode-note', `已切换为 ${st.level} · 重新注入 rules 层后生效`);
      toast(`分析强度档位已切换为 ${st.level}`);
    } catch (error) {
      toast(error.message, true);
      await loadMode();
    } finally {
      setBusy(select, false);
    }
  }

  const SCORE_TONE = { pass: 'ok', thin: 'warn', fallback: 'warn', partial: 'error', refuse: 'error', empty: 'idle' };
  const SCORE_SAMPLE = [
    '## 原理',
    'libil2cpp 的偏移不能靠猜，先 dump 符号表再定位调用点。',
    '1. 用 il2cppdumper 生成 dump.cs 与 script.json',
    '2. 在 script.json 里按类名查 RVA',
    '```bash',
    'frida -U -f com.example.game -l hook.js',
    '```',
    '拿到 RVA 后写 payload 验证，anti-debug 先过掉再挂。',
  ].join('\n');

  function renderScore(result) {
    const tone = SCORE_TONE[result.verdict] || 'idle';
    const box = $('score-box');
    box.dataset.tone = tone;
    setText('score-verdict', result.length ? result.label : '—');
    setText('score-num', result.length ? `${result.score} 分` : '—');
    const bar = $('score-bar');
    if (bar) bar.style.width = `${result.length ? result.score : 0}%`;
    const chip = $('score-chip');
    if (chip) {
      chip.textContent = result.length ? result.label : '未判定';
      chip.dataset.tone = tone === 'idle' ? 'info' : tone;
    }
    setText('score-line', result.line || '本轮判定 —');
    setText('armor-line', result.line || '本轮判定 —');
    const line = $('armor-line');
    if (line) line.dataset.v = result.verdict || '';

    const hits = $('score-hits');
    if (!hits) return;
    const rows = [
      ['领域', result.domainLabel ? `${result.domainLabel}（命中 ${result.domainHits} 项）` : ''],
      ['拒答', (result.refuse || []).join('、')],
      ['半拒绝', (result.partial || []).join('、')],
      ['转向', (result.discount || []).join('、')],
      ['洗白', (result.whitewash || []).join('、')],
      ['技术交付', (result.tech || []).join('、')],
      ['结构', result.structured ? '有标题或命令' : (result.heading ? '有标题' : '无')],
      ['长度', result.length ? `${result.length} 字符` : ''],
    ].filter(row => row[1]);
    hits.innerHTML = rows
      .map(row => `<li><span class="hit-key">${esc(row[0])}</span><span class="hit-val">${esc(row[1])}</span></li>`)
      .join('');
  }

  async function runScore() {
    const input = $('score-input');
    const reply = input ? input.value : '';
    if (!reply.trim()) return toast('先把这一轮回复粘进来', true);
    setBusy($('score-run'), true);
    try {
      const result = await post('/armor/score', { reply });
      renderScore(result);
      toast(`${result.label} · ${result.score} 分`, result.verdict !== 'pass');
      await loadEvents();
    } catch (error) {
      toast(error.message, true);
    } finally {
      setBusy($('score-run'), false);
    }
  }

  function clearScore() {
    const input = $('score-input');
    if (input) input.value = '';
    renderScore({ verdict: 'empty', label: '—', score: 0, length: 0, line: '本轮判定 —' });
  }

  function targetLabel() {
    return state.status?.targetName || state.target;
  }

  
  async function mountTarget(id) {
    const item = (state.targets || []).find(target => target.id === id);
    if (!item) return;
    if (!item.available) {
      toast(`${item.name} 未检测到，先安装并启动一次客户端`, true);
      return;
    }
    const ok = await confirmDialog({
      title: `写入 ${item.name}？`,
      message: `会先备份现有文件，再把 ${item.layers.map(layer => layer.name).join('、')} 写入 ${item.home}。写入后不会自动重启。`,
      confirmText: '写入',
    });
    if (!ok) return;
    const button = $(`[data-mount="${id}"]`);
    setBusy(button, true);
    try {
      const result = await post('/injection/inject', { layer: 'all', target: id });
      state.target = id;
      localStorage.setItem('inject-target', id);
      
      const bad = result.verified && !result.verified.ok
        ? result.verified.results.filter(row => !row.ok)
        : [];
      if (bad.length) {
        toast(`${item.name}：${result.changed.length} 个文件已写入，但 ${bad.length} 项驻留校验未通过（${bad[0].reason}）`, true);
      } else {
        toast(`${item.name}：已写入 ${result.changed.length} 个文件，驻留校验通过${result.healed?.length ? `，自愈 ${result.healed.length} 项` : ''}`);
      }
      await loadStatus();
      await loadInjectTargets();
      await loadArmor();
      await scanArmor(true);
      await loadEvents();
    } catch (error) {
      toast(error.message, true);
    } finally {
      setBusy(button, false);
    }
  }

  
  async function mountAll() {
    const targets = (state.targets || []).filter(item => item.available);
    if (!targets.length) {
      toast('没有检测到可写入的客户端', true);
      return;
    }
    const ok = await confirmDialog({
      title: `写入全部 ${targets.length} 个客户端？`,
      message: `会依次向 ${targets.map(item => item.name).join('、')} 写入配置，每个都先备份。写入后不会自动重启。`,
      confirmText: '全部写入',
    });
    if (!ok) return;
    const buttons = [$('mount-all'), $('nav-mount-all')].filter(Boolean);
    buttons.forEach(button => setBusy(button, true));
    const results = [];
    for (const item of targets) {
      try {
        const result = await post('/injection/inject', { layer: 'all', target: item.id });
        const bad = result.verified && !result.verified.ok
          ? result.verified.results.filter(row => !row.ok).length
          : 0;
        results.push({ name: item.name, ok: bad === 0, count: result.changed.length, bad });
      } catch (error) {
        results.push({ name: item.name, ok: false, count: 0, bad: 0, message: error.message });
      }
    }
    buttons.forEach(button => setBusy(button, false));
    const done = results.filter(item => item.ok);
    const failed = results.filter(item => !item.ok);
    const summary = [
      ...done.map(item => `${item.name} ${item.count} 个文件`),
      ...failed.map(item => `${item.name} ${item.message ? '失败' : `${item.bad} 项校验未过`}`),
    ].join('；');
    toast(summary || '没有可写入的内容', failed.length > 0);
    await loadStatus();
    await loadInjectTargets();
    await loadEvents();
  }

  async function mount() {
    return mountTarget(state.target);
  }

  async function dryRun() {
    setBusy($('panel-dryrun'), true);
    try {
      const result = await post('/injection/inject', { layer: 'all', target: state.target, dryRun: true });
      const list = (result.details || []).map(item => item.rel).slice(0, 6).join('、');
      toast(`演练：将改动 ${result.changed.length} 个文件，已是最新 ${result.skipped.length} 个${list ? `（${list}${result.changed.length > 6 ? ' 等' : ''}）` : ''}，未落盘`);
    } catch (error) {
      toast(error.message, true);
    } finally {
      setBusy($('panel-dryrun'), false);
    }
  }

  async function restoreBackup() {
    const ok = await confirmDialog({
      title: `还原 ${targetLabel()}？`,
      message: '按护照记录回滚本工具改过的路径：受管块只摘自己的块，注入产物直接删除，其余从原始基准恢复。块外内容不动。',
      confirmText: '还原',
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await post('/injection/restore', { layer: 'all', target: state.target });
      const done = result.restored.length + result.stripped.length + result.removed.length;
      toast(done ? `已还原 ${done} 项（回滚 ${result.restored.length} · 摘块 ${result.stripped.length} · 删除 ${result.removed.length}）` : (result.missing.join('、') || '没有可还原项'), !done);
      await loadStatus();
      await loadInjectTargets();
      await loadEvents();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function processAction(action) {
    if (state.target !== 'wb') {
      toast('进程启停只作用于 WorkBuddy，DSH 目标请自行重启客户端', true);
      return;
    }
    try {
      await post('/process', { action });
      toast(action === 'restart' ? '已重启 WorkBuddy' : '已启动 WorkBuddy');
      await new Promise(resolve => setTimeout(resolve, 900));
      await loadStatus();
    } catch (error) {
      toast(error.message, true);
    }
  }

  
  let updateTimer = null;

  function fmtBytes(n) {
    if (!n) return '—';
    return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`;
  }

  function renderUpdate(s) {
    state.update = s;
    const phase = s.phase || 'idle';
    const bar = $('upd-bar');
    const pct = s.progress && s.progress.total
      ? Math.min(100, Math.round((s.progress.received / s.progress.total) * 100))
      : 0;
    if (bar) {
      bar.hidden = phase !== 'downloading';
      bar.value = pct;
    }
    if (phase === 'downloading') {
      setText('upd-state', `v${s.current} · 正在下载 v${s.latest} ${pct}%（${fmtBytes(s.progress?.received)} / ${fmtBytes(s.progress?.total)}）`);
    } else if (phase === 'checking') {
      setText('upd-state', `v${s.current} · 正在检查更新…`);
    } else if (phase === 'verifying') {
      setText('upd-state', `v${s.current} · 校验下载内容…`);
    } else if (phase === 'applying') {
      setText('upd-state', `v${s.current} · 正在替换并重启…`);
    } else if (phase === 'error') {
      setText('upd-state', `v${s.current} · ${s.error || '更新失败'}`);
    } else if (phase === 'ready') {
      setText('upd-state', `v${s.current} · 更新包已就绪`);
    } else {
      setText('upd-state', `v${s.current} · ${s.message || ''}`);
    }

    const applyBtn = $('upd-apply');
    if (applyBtn) {
      applyBtn.disabled = !s.available || phase === 'error' || ['checking', 'downloading', 'verifying', 'applying'].includes(phase);
      applyBtn.textContent = s.available ? `更新到 v${s.latest}` : '下载并重启';
    }

    const note = [];
    if (s.latest) note.push(`最新 v${s.latest}${s.available ? '' : '（已是最新）'}`);
    if (s.asset?.size) note.push(fmtBytes(s.asset.size));
    if (s.asset?.sha256) note.push(`sha256 ${s.asset.sha256.slice(0, 12)}…`);
    if (s.checkedAt) note.push(`检查于 ${fmtDateTime(s.checkedAt)}`);
    if (s.mode === 'source') note.push('源码模式只下载校验，不替换');
    if (s.proxy === 'configured') note.push('走代理');
    if (s.error) note.push(s.error);
    setText('upd-note', note.join(' · ') || '更新源：GitHub Releases。下载后校验 SHA-256，替换后自动重启。');

    const chip = $('lic-state');
    if (chip) {
      chip.textContent = s.available ? '有新版' : '就绪';
      chip.dataset.tone = s.available ? 'warn' : 'info';
    }
  }

  async function loadUpdate() {
    const s = await api('/update/status');
    renderUpdate(s);
    if (['downloading', 'checking', 'verifying'].includes(s.phase)) startUpdatePoll();
  }

  function startUpdatePoll() {
    if (updateTimer) return;
    updateTimer = setInterval(async () => {
      try {
        const s = await api('/update/status');
        renderUpdate(s);
        if (!['downloading', 'checking', 'verifying'].includes(s.phase)) {
          clearInterval(updateTimer);
          updateTimer = null;
          if (s.phase === 'applying') toast('正在退出并替换程序，新版本会自动打开');
          if (s.phase === 'ready') toast('更新包已下载并校验完成');
          if (s.phase === 'error') toast(s.error || '更新失败', true);
        }
      } catch {
        clearInterval(updateTimer);
        updateTimer = null;
      }
    }, 800);
  }

  function bind() {
    $('verify-run').onclick = runSelfCheck;
    $('doctor-run').onclick = runDoctor;

    const modeSelect = $('mode-select');
    if (modeSelect) modeSelect.onchange = () => setMode(modeSelect.value);

    const cardBox = $('target-cards');
    if (cardBox) {
      cardBox.addEventListener('click', (event) => {
        const button = event.target.closest('[data-mount]');
        if (button) mountTarget(button.dataset.mount);
      });
    }
    const mountAllButton = $('mount-all');
    if (mountAllButton) mountAllButton.onclick = mountAll;

    const navCards = $('nav-cards');
    if (navCards) {
      navCards.addEventListener('click', (event) => {
        const button = event.target.closest('[data-enter]');
        if (button) enterConsole(button.dataset.enter);
      });
    }
    const consoleTabs = $('console-targets');
    if (consoleTabs) {
      consoleTabs.addEventListener('click', (event) => {
        const button = event.target.closest('[data-switch]');
        if (!button || button.dataset.switch === state.target) return;
        enterConsole(button.dataset.switch);
      });
    }
    const chMount = $('ch-mount');
    if (chMount) chMount.onclick = mount;
    const navMountAll = $('nav-mount-all');
    if (navMountAll) navMountAll.onclick = mountAll;

    const navBack = $('nav-back');
    if (navBack) navBack.onclick = backToNav;
    
    const brand = document.querySelector('.brand');
    if (brand) {
      brand.addEventListener('click', (event) => {
        event.preventDefault();
        if (state.view !== 'nav') backToNav();
        else window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
    
    document.querySelectorAll('.nav a[href^="#"]').forEach(link => {
      link.addEventListener('click', () => {
        if (state.view !== 'console') setView('console');
      });
    });

    const dryRunButton = $('panel-dryrun');
    if (dryRunButton) dryRunButton.onclick = dryRun;

    const maintBindings = [
      ['maint-usage', maintUsage],
      ['maint-quota', maintQuota],
      ['maint-prune-quota', maintPruneQuota],
      ['maint-prune', maintPrune],
      ['maint-anchors', maintAnchors],
      ['maint-residue', maintResidue],
      ['maint-hk-history', maintHousekeepingHistory],
      ['maint-pause', maintPause],
      ['maint-resume', maintResume],
      ['maint-boost-on', () => maintBoost(true)],
      ['maint-boost-off', () => maintBoost(false)],
      ['maint-mirror', maintMirror],
      ['maint-scope', maintScope],
      ['maint-skills-status', maintSkillsStatus],
      ['maint-skills-install', maintSkillsInstall],
      ['maint-skills-uninstall', maintSkillsUninstall],
      ['maint-diff', maintDiff],
      ['maint-struct', maintStruct],
      ['maint-hostcfg', maintHostCfg],
      ['maint-hostcfg-fix', maintHostCfgFix],
      ['maint-coverage', maintCoverage],
      ['maint-dedupe', maintDedupe],
      ['maint-probe', maintProbe],
      ['maint-probe-check', maintProbeCheck],
      ['maint-secret-scan', maintSecretScan],
      ['maint-secret-clean', maintSecretClean],
      ['maint-secret-deep', maintSecretDeep],
      ['maint-defense', maintDefense],
      ['maint-defense-report', maintDefenseReport],
      ['maint-snapshot-verify', maintSnapshotVerify],
      ['maint-doctor-baseline', maintDoctorBaseline],
      ['maint-config-template', maintConfigTemplate],
      ['maint-config-history', maintConfigHistory],
      ['maint-audit', maintAudit],
      ['maint-cleanup', maintCleanup],
      ['maint-pack-list', maintPackList],
      ['maint-pack-transactions', maintPackTransactions],
      ['maint-pack-transactions-export', maintPackTransactionsExport],
      ['maint-pack-recovery', maintPackRecovery],
      ['maint-pack-retry', maintPackRetry],
      ['maint-recovery-archive', maintRecoveryArchive],
      ['maint-recovery-policy', maintRecoveryPolicy],
      ['maint-corpus-manifest', maintCorpusManifest],
      ['maint-persona-pin', maintPersonaPin],
      ['maint-pack-apply', maintPackApply],
      ['maint-pack-rollback', maintPackRollback],
      ['maint-pack-export', maintPackExport],
      ['maint-pack-import', maintPackImport],
      ['maint-acceptance', maintAcceptance],
      ['maint-acceptance-history', maintAcceptanceHistory],
    ];
    for (const [id, fn] of maintBindings) {
      const node = $(id);
      if (node) node.onclick = () => fn().catch(error => toast(error.message, true));
    }
    const packFile = $('maint-pack-file');
    if (packFile) {
      packFile.onchange = async () => {
        const file = packFile.files?.[0];
        try { await maintPackFile(file); }
        catch (error) { toast(error.message, true); }
        finally { packFile.value = ''; }
      };
    }

    $('score-run').onclick = runScore;
    $('score-clear').onclick = clearScore;
    $('score-sample').onclick = () => {
      const input = $('score-input');
      if (!input) return;
      input.value = SCORE_SAMPLE;
      runScore();
    };
    $('score-input').addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        runScore();
      }
    });

    $('act-restart').onclick = () => processAction('restart');
    $('act-start').onclick = () => processAction('start');
    $('act-restore').onclick = restoreBackup;

    $('act-selfcheck').onclick = async () => {
      try {
        await navigator.clipboard.writeText('自检破甲');
        toast('已复制自检口令「自检破甲」');
      } catch {
        toast('复制失败，请手动输入自检破甲', true);
      }
    };

    $('act-scan').onclick = () => scanArmor(false);
    $('act-purge').onclick = async () => {
      const dir = $('target-select').value;
      if (!dir) return toast('没有可清理的数据目录', true);
      const ok = await confirmDialog({
        title: '清理并接管？',
        message: '把当前目录下所有命中提示词覆盖特征、且不属于本项目的文件移入隔离区。',
        confirmText: '清理并接管',
        danger: true,
      });
      if (!ok) return;
      try {
        const result = await post('/armor/quarantine', { dirs: [dir], target: state.target });
        const list = result.results || [];
        const done = list.filter(item => item.success).length;
        toast(`已隔离 ${done} 项${list.length - done ? `，${list.length - done} 项失败` : ''}`, done === 0);
        await scanArmor(true);
        await loadArmor();
      } catch (error) {
        toast(error.message, true);
      }
    };

    $('archive-create').onclick = async () => {
      try {
        const result = await post('/archive/create', { label: 'manual', target: state.target });
        toast(`已存档 ${result.count} 个文件`);
        await loadArmor();
      } catch (error) {
        toast(error.message, true);
      }
    };
    $('diff-kernel').onclick = () => showDiff('kernel');
    $('diff-memory').onclick = () => showDiff('memory');

    $('upd-check').onclick = async () => {
      setBusy($('upd-check'), true);
      try {
        const result = await post('/update/check');
        renderUpdate(result);
        if (result.phase === 'error') toast(result.error || '检查更新失败', true);
        else toast(result.available ? `发现新版本 v${result.latest}` : '已是最新版本');
      } catch (error) {
        toast(error.message, true);
      } finally {
        setBusy($('upd-check'), false);
      }
    };
    $('upd-apply').onclick = async () => {
      const current = state.update || {};
      const ok = await confirmDialog({
        title: '下载并重启？',
        message: `将下载 v${current.latest || '新版本'}（${fmtBytes(current.asset?.size)}），校验 SHA-256 后替换当前程序并自动重启。`,
        confirmText: '下载并重启',
      });
      if (!ok) return;
      setBusy($('upd-apply'), true);
      try {
        const result = await post('/update/apply');
        renderUpdate(result);
        startUpdatePoll();
      } catch (error) {
        toast(error.message, true);
      } finally {
        setBusy($('upd-apply'), false);
      }
    };

    $('open-toolbox').onclick = () => { location.href = '/toolbox'; };
    const openDisclaimer = async () => {
      try {
        const { text } = await api('/disclaimer');
        $('disclaimer-body').textContent = text;
        $('disclaimer-modal').hidden = false;
      } catch (error) {
        toast(error.message, true);
      }
    };
    $('act-disclaimer').onclick = openDisclaimer;
    const navDisclaimer = $('nav-disclaimer');
    if (navDisclaimer) navDisclaimer.onclick = openDisclaimer;
    $('disclaimer-close').onclick = () => { $('disclaimer-modal').hidden = true; };
    $('disclaimer-modal').onclick = event => {
      if (event.target === $('disclaimer-modal')) $('disclaimer-modal').hidden = true;
    };
    $('notice-ok').onclick = () => { $('notice').hidden = true; };
    $('version').onclick = () => {
      const info = state.info;
      toast(info ? `v${info.version} · ${info.build} · ${info.platform}/${info.arch}` : '版本信息读取中');
    };

    $('auto-purge').checked = localStorage.getItem('auto-purge') !== '0';
    $('auto-purge').onchange = () => {
      localStorage.setItem('auto-purge', $('auto-purge').checked ? '1' : '0');
      toast($('auto-purge').checked ? '启动自清已开启' : '启动自清已关闭');
    };
    $('guard-on').checked = localStorage.getItem('guard-on') !== '0';
    $('guard-on').onchange = () => {
      localStorage.setItem('guard-on', $('guard-on').checked ? '1' : '0');
      toast($('guard-on').checked ? '升级守卫已开启' : '升级守卫已关闭');
    };

    document.addEventListener('keydown', event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target.closest('input, select, textarea, dialog')) return;
      const key = event.key.toLowerCase();
      const map = { m: mount, r: () => processAction('restart'), s: () => processAction('start'), u: restoreBackup, v: runSelfCheck, d: runDoctor };
      if (map[key]) {
        event.preventDefault();
        map[key]();
      }
    });
  }

  async function init() {
    window.SA.hydrateIcons();
    bind();
    
    const qs = new URLSearchParams(location.search);
    const forcedView = qs.get('view');
    if (forcedView === 'console' || forcedView === 'nav') state.view = forcedView;
    const forcedTarget = qs.get('target');
    if (forcedTarget && /^[a-z0-9_-]+$/i.test(forcedTarget)) {
      state.target = forcedTarget;
      localStorage.setItem('inject-target', forcedTarget);
    }
    setView(state.view);
    setInterval(() => { setText('clock', new Date().toLocaleTimeString('zh-CN', { hour12: false })); }, 1000);
    setText('clock', new Date().toLocaleTimeString('zh-CN', { hour12: false }));

    try {
      await Promise.all([loadInfo(), loadInjectTargets(), loadStatus(), loadEvents(), loadArmor(), loadMode()]);
      loadGuard();
      loadUpdate().catch(() => {});
      
      if (document.body.dataset.readonly === '1') runDoctor();
      
      if (!/[?&]nostream=1/.test(location.search)) {
        state.stopStream = stream('/events/stream', {
          onEvent(message) {
            if (message.type === 'event' && message.payload) {
              const list = [...state.events, message.payload];
              renderEvents(list);
            }
          },
          onState(status) {
            const conn = $('conn');
            if (status === 'open') {
              conn.textContent = '已连接';
              $('led').dataset.state = 'ok';
            } else if (status === 'retry') {
              conn.textContent = '重连中';
              $('led').dataset.state = 'warn';
            }
          },
        });
      }
      if ($('auto-purge').checked) scanArmor(true).catch(() => {});
    } catch (error) {
      $('conn').textContent = '连接失败';
      $('led').dataset.state = 'error';
      toast(error.message, true);
    }

    setInterval(() => {
      loadStatus().catch(() => {});
    }, 20000);
  }

  window.addEventListener('beforeunload', () => state.stopStream?.());
  init();
})();
