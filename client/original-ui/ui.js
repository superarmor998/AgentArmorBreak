
(function () {
  const token = document.querySelector('meta[name="console-token"]')?.content || '';
  const baseHeaders = { 'X-Console-Token': token, 'Content-Type': 'application/json' };

  
  const ICONS = {
    shield: '<path d="M12 3l8 3v5.5c0 4.3-3.1 8-8 9.5-4.9-1.5-8-5.2-8-9.5V6z"/><path d="M8.5 11.8l2.4 2.4 4.6-4.8"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M4 11.5l8 4.5 8-4.5"/><path d="M4 15.5l8 4.5 8-4.5"/>',
    key: '<circle cx="8" cy="8" r="4.2"/><path d="M11 11l10 10M15.5 15.5l2.5-2.5M18.5 18.5l2.5-2.5"/>',
    grid: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    activity: '<path d="M3 12h4l2-6 4 13 2.5-7H21"/>',
    radar: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M12 12l5-5"/>',
    folder: '<path d="M3 7h7l2 2h9v10H3z"/><path d="M3 11h18M7 15h4"/>',
    fingerprint: '<path d="M5 12a7 7 0 0 1 14 0"/><path d="M8 12a4 4 0 0 1 8 0v4"/><path d="M11 12a1 1 0 0 1 2 0v6"/><path d="M5 12v4M19 12v3"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18M7 12l2 2-2 2M12 16h5"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
    hash: '<path d="M9 3L7 21M17 3l-2 18M4 9h17M3 15h17"/>',
    archive: '<path d="M4 4h16v5H4zM5 9v11h14V9"/><path d="M9 13h6M9 17h3"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14-4L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14 4l2-2"/><path d="M20 20v-5h-5"/>',
    redo: '<path d="M4 12a8 8 0 0 1 14-4l2 1"/><path d="M20 4v6h-6"/><path d="M20 12a8 8 0 0 1-14 4l-2-1"/><path d="M4 20v-6h6"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    power: '<path d="M12 3v9"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>',
    play: '<path d="M8 5l11 7-11 7z"/>',
    rotate: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    checkCircle: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M8.2 12.2l2.5 2.5 4.8-5"/>',
    alert: '<path d="M12 3l9.5 17H2.5z"/><path d="M12 9v5M12 17.2v.1"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/>',
    clock: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 7v5l3.5 2"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21M11 7v8M7 11h8"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevron: '<path d="M9 5l7 7-7 7"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16M9 9h6v6H9z"/>',
    wrench: '<path d="M14.5 6.5a4 4 0 0 0 5 5L21 10l-7 7-4 4-3-3 4-4 7-7zM5 5l3 3"/>',
    file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
    database: '<path d="M4 5c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><rect x="14" y="5" width="4" height="4"/><rect x="8" y="10" width="4" height="4"/><rect x="16" y="15" width="4" height="4"/>',
    arrow: '<path d="M4 12h15M13 6l6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M4 5h2v2H4zM4 11h2v2H4zM4 17h2v2H4z"/>',
    inbox: '<path d="M4 4h16v16H4zM4 14h5l1.5 3h3L15 14h5"/>',
    dot: '<rect x="9" y="9" width="6" height="6"/>',
  };

  function icon(name, size = 18) {
    const body = ICONS[name] || ICONS.dot;
    return `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true" focusable="false">${body}</svg>`;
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
      queued: '排队中', running: '执行中', succeeded: '已完成', partial: '部分完成',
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
