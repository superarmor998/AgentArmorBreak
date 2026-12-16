
(function () {
  const token = document.querySelector('meta[name="console-token"]')?.content || '';
  const baseHeaders = { 'X-Console-Token': token, 'Content-Type': 'application/json' };

  const ICONS = {
    shield: '<path d="M12 3l7 3v5.2c0 4.3-2.9 8.2-7 9.8-4.1-1.6-7-5.5-7-9.8V6z"/><path d="M9.2 12.2l2 2 3.6-3.9"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5"/>',
    key: '<circle cx="8.5" cy="8.5" r="4.5"/><path d="M11.7 11.7L21 21"/><path d="M17 17l-2 2"/><path d="M19 19l-2 2"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    activity: '<path d="M3 12h4l2.5-7 5 14L17 12h4"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-4"/><circle cx="12" cy="12" r="1"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10h18"/>',
    fingerprint: '<path d="M12 4c4.4 0 8 3.6 8 8"/><path d="M4 12c0-4.4 3.6-8 8-8"/><path d="M7 12a5 5 0 0 1 10 0c0 4-1 6-1 8"/><path d="M10 20c.6-2 1-3.6 1-8a1 1 0 0 1 2 0c0 2-.2 3.5-.5 5"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3"/><path d="M13 15h4"/>',
    cpu: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2"/>',
    hash: '<path d="M9 3L7 21M17 3l-2 18M4 9h17M3 15h17"/>',
    archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14-4L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14 4l2-2"/><path d="M20 20v-5h-5"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1"/>',
    power: '<path d="M12 3v9"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>',
    play: '<path d="M8 5l11 7-11 7z"/>',
    rotate: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16.5 9"/>',
    alert: '<path d="M12 3l9.5 17H2.5z"/><path d="M12 9v5"/><path d="M12 17.2v.1"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
    download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 20h16"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevron: '<path d="M9 5l7 7-7 7"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3"/><path d="M16 4h3a1 1 0 0 1 1 1v3"/><path d="M20 16v3a1 1 0 0 1-1 1h-3"/><path d="M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>',
    wrench: '<path d="M14.5 6.5a4 4 0 0 0 5 5L21 10l-7 7-4 4-3-3 4-4 7-7z"/><path d="M5 5l3 3"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
    arrow: '<path d="M4 12h15"/><path d="M13 6l6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    inbox: '<path d="M4 4h16v16H4z"/><path d="M4 14h5l1.5 3h3L15 14h5"/>',
    dot: '<circle cx="12" cy="12" r="4"/>',
  };

  function icon(name, size = 18) {
    const body = ICONS[name] || ICONS.dot;
    return `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach(node => {
      node.innerHTML = icon(node.dataset.icon, Number(node.dataset.size) || 18);
      node.setAttribute('aria-hidden', 'true');
    });
  }

  async function api(path, options = {}) {
    const response = await fetch(`/api${path}`, {
      cache: 'no-store',
      ...options,
      headers: { ...baseHeaders, ...(options.headers || {}) },
    });
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(data?.error || `HTTP ${response.status}`);
      error.status = response.status;
      error.code = data?.code || '';
      throw error;
    }
    return data;
  }

  const post = (path, body = {}) => api(path, { method: 'POST', body: JSON.stringify(body) });

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }

  function fmtTime(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '--:--:--';
    return date.toLocaleTimeString('zh-CN', { hour12: false });
  }

  function fmtDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function fmtDuration(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value < 0) return '—';
    if (value < 1000) return `${Math.round(value)} ms`;
    if (value < 60000) return `${(value / 1000).toFixed(1)} s`;
    const minutes = Math.floor(value / 60000);
    const seconds = Math.round((value % 60000) / 1000);
    return `${minutes} 分 ${seconds} 秒`;
  }

  function toast(message, tone = 'ok') {
    let node = document.getElementById('toast');
    if (!node) {
      node = document.createElement('div');
      node.id = 'toast';
      node.className = 'toast-float';
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.dataset.tone = tone;
    node.classList.add('show');
    clearTimeout(node._timer);
    node._timer = setTimeout(() => node.classList.remove('show'), 4200);
  }

  function confirmDialog(options = {}) {
    const dialog = document.getElementById('sa-dialog');
    const message = options.message || '';
    if (!dialog || typeof dialog.showModal !== 'function') {
      return Promise.resolve(window.confirm(message || options.title || '确认操作？'));
    }
    const titleEl = document.getElementById('sa-dialog-title');
    const messageEl = document.getElementById('sa-dialog-message');
    const okEl = document.getElementById('sa-dialog-ok');
    const cancelEl = document.getElementById('sa-dialog-cancel');
    if (titleEl) titleEl.textContent = options.title || '确认操作';
    if (messageEl) messageEl.textContent = message;
    if (okEl) {
      okEl.textContent = options.confirmText || '确认';
      okEl.className = `btn ${options.danger ? 'danger' : 'primary'}`;
    }
    if (cancelEl) cancelEl.textContent = options.cancelText || '取消';

    return new Promise(resolve => {
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        okEl?.removeEventListener('click', onOk);
        cancelEl?.removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onCancelEvent);
        if (dialog.open) dialog.close();
        resolve(value);
      };
      const onOk = () => finish(true);
      const onCancel = () => finish(false);
      const onCancelEvent = event => { event.preventDefault(); finish(false); };
      okEl?.addEventListener('click', onOk);
      cancelEl?.addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onCancelEvent);
      dialog.showModal();
      okEl?.focus();
    });
  }

  
  
  function promptDialog(options = {}) {
    const dialog = document.getElementById('sa-dialog');
    if (!dialog || typeof dialog.showModal !== 'function') {
      return Promise.resolve(window.prompt(options.message || options.title || '', options.placeholder || ''));
    }
    const titleEl = document.getElementById('sa-dialog-title');
    const messageEl = document.getElementById('sa-dialog-message');
    const okEl = document.getElementById('sa-dialog-ok');
    const cancelEl = document.getElementById('sa-dialog-cancel');
    if (titleEl) titleEl.textContent = options.title || '输入';
    if (messageEl) messageEl.textContent = options.message || '';
    if (okEl) { okEl.textContent = options.confirmText || '提交'; okEl.className = 'btn primary'; }
    if (cancelEl) cancelEl.textContent = options.cancelText || '取消';

    let input = document.getElementById('sa-dialog-input');
    if (!input) {
      input = document.createElement('input');
      input.id = 'sa-dialog-input';
      input.className = 'input';
      input.type = 'text';
      input.autocomplete = 'off';
      messageEl?.insertAdjacentElement('afterend', input);
    }
    input.value = options.value || '';
    input.placeholder = options.placeholder || '';
    input.hidden = false;

    return new Promise(resolve => {
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        okEl?.removeEventListener('click', onOk);
        cancelEl?.removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onCancelEvent);
        input.removeEventListener('keydown', onKey);
        if (dialog.open) dialog.close();
        resolve(value);
      };
      const onOk = () => finish(input.value.trim());
      const onCancel = () => finish(null);
      const onCancelEvent = event => { event.preventDefault(); finish(null); };
      const onKey = event => {
        if (event.key === 'Enter') { event.preventDefault(); onOk(); }
      };
      okEl?.addEventListener('click', onOk);
      cancelEl?.addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onCancelEvent);
      input.addEventListener('keydown', onKey);
      dialog.showModal();
      input.focus();
    });
  }

  function stream(path, { onEvent, onState } = {}) {
    let stopped = false;
    let controller = null;
    let retry = 1500;

    async function connect() {
      if (stopped) return;
      controller = new AbortController();
      try {
        const response = await fetch(`/api${path}`, {
          headers: { 'X-Console-Token': token, Accept: 'text/event-stream' },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
        onState?.('open');
        retry = 1500;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index;
          while ((index = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            for (const line of block.split('\n')) {
              if (!line.startsWith('data:')) continue;
              try { onEvent?.(JSON.parse(line.slice(5).trim())); } catch {}
            }
          }
        }
        if (!stopped) throw new Error('stream closed');
      } catch {
        if (!stopped) onState?.('retry');
      }
      if (!stopped) {
        setTimeout(connect, retry);
        retry = Math.min(15000, Math.round(retry * 1.7));
      }
    }

    connect();
    return () => { stopped = true; controller?.abort(); };
  }

  function download(filename, content, type = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function jobStatusLabel(status) {
    return ({
      queued: '排队中', running: '执行中', succeeded: '已完成',
      failed: '失败', cancelled: '已取消', cancelling: '取消中', interrupted: '已中断',
    })[status] || status || '未知';
  }

  function setBusy(button, busy) {
    if (!button) return;
    button.disabled = busy;
    button.dataset.busy = busy ? '1' : '0';
  }

  window.SA = {
    api, post, esc, icon, hydrateIcons, toast, confirmDialog, promptDialog,
    fmtTime, fmtDateTime, fmtDuration, stream, download, jobStatusLabel, setBusy, token,
  };
})();
