
(function () {
  const { api, post, toast, fmtDuration, jobStatusLabel, setBusy, stream, download, token, esc } = window.SA;
  const $ = id => document.getElementById(id);
  const lines = [];
  let activeJobs = 0;
  let totalJobs = 0;
  let lastJobId = null;
  let refreshTimer = null;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function renderLog() {
    let text = lines.join('\n');
    if (text.length > 120000) {
      text = `…较早输出已折叠…\n${text.slice(-120000)}`;
    }
    const box = $('tb-result');
    box.textContent = text || '还没有跑任何东西。粘一个目标，点「一键体检」或下面任意动作。';
    box.scrollTop = box.scrollHeight;
  }

  function append(title, text) {
    const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    lines.push(`[${stamp}] ${title}\n${text}\n`);
    renderLog();
  }

  function setStatus(label, tone = 'info') {
    const chip = $('tb-status');
    chip.textContent = label;
    chip.dataset.tone = tone;
  }

  function setProgress(percent, note = '') {
    $('tb-progress-bar').style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`;
    if (note) $('tb-conn').textContent = note;
  }

  function target() {
    const value = $('tb-target').value.trim();
    if (!value) throw new Error('先填一个网址或 IP');
    return value;
  }

  function formatResult(type, job) {
    if (!['succeeded', 'partial'].includes(job.status)) {
      return `${jobStatusLabel(job.status)}${job.error ? `：${job.error}` : ''}`;
    }
    const data = job.result;
    if (type === 'login' && data && !Array.isArray(data)) {
      const successful = Array.isArray(data.results) ? data.results.length : 0;
      const errorCount = Array.isArray(data.errors) ? data.errors.length : 0;
      const head = data.skipped
        ? `跳过口令尝试：${data.reason || '未发现可识别的 POST 登录表单'}`
        : `尝试 ${data.attempted || 0} 次 · 确认成功 ${successful} · 普通失败 ${data.failed || 0}${errorCount ? ` · 请求错误 ${errorCount}` : ''}`;
      const body = JSON.stringify(data, null, 2);
      return `${head}\n${body.length > 24000 ? `${body.slice(0, 24000)}\n…已截断…` : body}`;
    }
    if (type === 'trial' && data && !Array.isArray(data)) {
      const hits = Array.isArray(data.results) ? data.results.length : 0;
      const errors = Array.isArray(data.errors) ? data.errors.length : 0;
      const head = `有效命中 ${hits} 条 · 查询错误 ${errors} 项${data.partial ? ' · 部分结果' : ''}`;
      const body = JSON.stringify(data, null, 2);
      return `${head}\n${body.length > 24000 ? `${body.slice(0, 24000)}\n…已截断…` : body}`;
    }
    if (type === 'oneclick' && data?.tasks) {
      const parts = [`目标 ${data.target} · 总耗时 ${fmtDuration(data.elapsed)}`];
      for (const [name, task] of Object.entries(data.tasks)) {
        parts.push(task.error ? `- ${name}: 失败 · ${task.error}` : `- ${name}: ${(task.results || []).length} 条 · ${fmtDuration(task.elapsed)}`);
      }
      return parts.join('\n');
    }
    if (type === 'pe' && data) {
      return [
        `架构 ${data.architecture || 'unknown'} · ${data.isPacked ? `加壳（${data.packer || '高熵节'}）` : '未加壳'}`,
        `反调试 ${data.antiDebug?.length || 0} 项 · 许可串 ${data.licenseStrings?.length || 0} 项`,
        `SHA256 ${data.sha256 || '—'}`,
      ].join('\n');
    }
    if (type === 'keygen' && data?.results) return data.results.join('\n');
    const list = data?.results;
    const count = Array.isArray(list) ? list.length : null;
    const head = count === null ? '完成' : `${count} 条结果`;
    const body = JSON.stringify(data, null, 2);
    return `${head}\n${body.length > 24000 ? `${body.slice(0, 24000)}\n…已截断…` : body}`;
  }

  async function waitJob(id) {
    for (let index = 0; index < 1600; index += 1) {
      const job = await api(`/jobs/${id}`);
      const progress = job.progress || {};
      setProgress(progress.percent || 0, `${job.type} · ${progress.note || jobStatusLabel(job.status)}`);
      if (['succeeded', 'partial', 'failed', 'cancelled', 'interrupted'].includes(job.status)) return job;
      await sleep(650);
    }
    throw new Error('任务等待超时，可稍后到任务列表查看');
  }

  async function execute(type, params, label) {
    const job = await post('/jobs', { type, params });
    totalJobs += 1;
    $('tb-total').textContent = String(totalJobs);
    lastJobId = job.id;
    append(label, `已投递 · ${job.id}`);
    const done = await waitJob(job.id);
    append(`${label} · ${jobStatusLabel(done.status)}`, formatResult(type, done));
    if (['succeeded', 'partial'].includes(done.status)) lastJobId = done.id;
    return done;
  }

  async function run(button, type, params, label) {
    if (button.disabled) return;
    activeJobs += 1;
    setBusy(button, true);
    setStatus(`${label}执行中`, 'info');
    try {
      const done = await execute(type, params, label);
      setStatus(done.status === 'partial' ? '部分完成' : '已完成', done.status === 'partial' ? 'warn' : 'ok');
    } catch (error) {
      append(`${label} · 失败`, error.message);
      setStatus('失败', 'error');
      toast(error.message, true);
    } finally {
      activeJobs = Math.max(0, activeJobs - 1);
      setBusy(button, false);
      setProgress(100, activeJobs ? '还有任务在跑' : '后台就绪');
      await refreshJobs();
      if (!activeJobs) setTimeout(() => setProgress(0, '后台就绪'), 1200);
    }
  }

  function assertParamUrl(value) {
    const url = new URL(value.includes('://') ? value : `http://${value}`);
    if (![...url.searchParams.keys()].length) throw new Error('网址必须带查询参数，例如 a.php?id=1');
    return value;
  }

  async function runWebScan(button) {
    if (button.disabled) return;
    let url;
    try {
      url = assertParamUrl(target());
    } catch (error) {
      toast(error.message, true);
      append('注入检测 · 参数错误', error.message);
      return;
    }
    activeJobs += 1;
    setBusy(button, true);
    setStatus('注入检测执行中', 'info');
    const steps = [
      ['SQL 注入', 'sqli'],
      ['XSS 反射', 'xss'],
      ['文件包含', 'lfi'],
      ['命令注入', 'command'],
      ['开放跳转', 'redirect'],
    ];
    try {
      for (const [label, type] of steps) {
        await execute(type, { url }, label);
      }
      setStatus('已完成', 'ok');
    } catch (error) {
      append('注入检测 · 中断', error.message);
      setStatus('失败', 'error');
      toast(error.message, true);
    } finally {
      activeJobs = Math.max(0, activeJobs - 1);
      setBusy(button, false);
      setProgress(100, '后台就绪');
      await refreshJobs();
    }
  }

  function handle(tool, button) {
    try {
      switch (tool) {
        case 'check':
          return run(button, 'oneclick', { target: target() }, '一键体检');
        case 'ports':
          return run(button, 'ports', { host: target() }, '端口扫描');
        case 'dirs':
          return run(button, 'dirs', { url: target() }, '目录探测');
        case 'poc':
          return run(button, 'fingerprint', { url: target() }, '组件识别');
        case 'login':
          return run(button, 'login', { url: target() }, '弱口令探测');
        case 'webscan':
          return runWebScan(button);
        case 'pe': {
          const file = $('tb-file').value.trim();
          if (!file) throw new Error('先填样本的完整路径');
          return run(button, 'pe', { file }, '样本体检');
        }
        case 'keygen': {
          const username = $('tb-kname').value.trim();
          if (!username) throw new Error('先填用户名');
          return run(button, 'keygen', { username, scheme: $('tb-kscheme').value }, '注册码演算');
        }
        case 'trial':
          return run(button, 'trial', {}, '试用记录');
        default:
          throw new Error('未知工具');
      }
    } catch (error) {
      toast(error.message, true);
      append('参数', error.message);
    }
  }

  async function refreshJobs() {
    try {
      const { jobs } = await api('/jobs?limit=12');
      const box = $('tb-jobs');
      if (!jobs.length) {
        box.innerHTML = '<p class="muted tb-jobempty">还没有任务。</p>';
        return;
      }
      box.innerHTML = jobs.map(job => {
        const tone = job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'error' : job.status === 'running' || job.status === 'queued' ? 'info' : 'warn';
        const param = JSON.stringify(job.params || {}).slice(0, 90);
        const cancelable = ['queued', 'running'].includes(job.status);
        return `<div class="job-row">
          <span class="chip" data-tone="${tone}">${esc(jobStatusLabel(job.status))}</span>
          <span class="job-type">${esc(job.type)}</span>
          <span class="job-meta mono">${esc(param)}</span>
          <span class="job-meta">${job.elapsedMs != null ? esc(fmtDuration(job.elapsedMs)) : ''}</span>
          <button class="btn tiny" type="button" data-report="${esc(job.id)}">报告</button>
          ${cancelable ? `<button class="btn tiny quiet" type="button" data-cancel="${esc(job.id)}">取消</button>` : ''}
        </div>`;
      }).join('');
      box.querySelectorAll('[data-report]').forEach(button => {
        button.onclick = () => downloadReport(button.dataset.report);
      });
      box.querySelectorAll('[data-cancel]').forEach(button => {
        button.onclick = async () => {
          try {
            await post(`/jobs/${button.dataset.cancel}/cancel`);
            await refreshJobs();
          } catch (error) {
            toast(error.message, true);
          }
        };
      });
    } catch (error) {
      if (error.status === 401 || error.status === 403) toast(error.message, true);
    }
  }

  async function downloadReport(id) {
    try {
      const response = await fetch(`/api/jobs/${id}/report?format=md`, {
        headers: { 'X-Console-Token': token },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      download(`prompt-suite-report-${id.slice(0, 12)}.md`, text, 'text/markdown;charset=utf-8');
      toast('报告已导出');
    } catch (error) {
      toast(error.message, true);
    }
  }

  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refreshJobs, 500);
  }

  function bind() {
    document.querySelectorAll('[data-tool]').forEach(button => {
      button.addEventListener('click', () => handle(button.dataset.tool, button));
    });
    $('tb-target').addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handle('check', $('tb-check'));
      }
    });
    $('tb-clear').onclick = () => {
      lines.length = 0;
      renderLog();
      toast('输出已清空');
    };
    $('tb-export').onclick = () => {
      download(`prompt-suite-toolbox-${Date.now()}.txt`, $('tb-result').textContent, 'text/plain;charset=utf-8');
      toast('输出已导出');
    };
  }

  window.SA.hydrateIcons();
  bind();
  refreshJobs();
  stream('/events/stream', {
    onEvent(message) {
      if (message.type === 'job') scheduleRefresh();
    },
    onState(status) {
      $('tb-conn').textContent = status === 'open' ? '后台就绪' : '重连中';
      $('tb-led').dataset.state = status === 'open' ? 'ok' : 'warn';
    },
  });
})();
