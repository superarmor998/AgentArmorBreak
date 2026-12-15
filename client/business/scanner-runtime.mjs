import net from 'node:net';
import dns from 'node:dns/promises';

export const LIMITS = Object.freeze({
  concurrency: 8,
  connectTimeout: 2000,
  requestTimeout: 5000,
  responseBytes: 1024 * 1024,
});

export function clampInteger(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

export function errorText(error) {
  if (error?.name === 'TimeoutError') return '请求超时';
  if (error?.name === 'AbortError') return '操作已取消';
  return String(error?.message || error || '未知错误').slice(0, 300);
}

export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const count = Math.min(items.length, clampInteger(limit, 1, 64, LIMITS.concurrency));
  async function run() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        results[index] = { error: errorText(error) };
      }
    }
  }
  await Promise.all(Array.from({ length: count }, run));
  return results;
}

export async function withTimeout(operation, timeout, message = '操作超时') {
  const signal = AbortSignal.timeout(clampInteger(timeout, 100, 60000, LIMITS.requestTimeout));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error(message));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve().then(operation).then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export async function resolveHost(input) {
  let text = String(input ?? '').trim();
  if (!text) throw new Error('目标不能为空');
  if (text.includes('://')) {
    const url = parseHttpUrl(text);
    text = url.hostname;
  } else if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end < 0) throw new Error('IPv6 地址格式错误');
    text = text.slice(1, end);
  } else {
    text = text.replace(/\.$/, '');
    const hostPort = text.match(/^([^:]+):(\d{1,5})$/);
    if (hostPort) {
      const port = Number(hostPort[2]);
      if (port < 1 || port > 65535) throw new Error('端口范围错误');
      text = hostPort[1];
    }
    if (net.isIP(text) === 0 && (text.includes('/') || text.includes(':') || text.includes('?') || text.includes('#'))) {
      text = parseHttpUrl(text).hostname;
    }
  }
  if (text.length > 253 || !net.isIP(text)) {
    if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(text)
      || text.split('.').some(label => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) {
      throw new Error('主机名或 IP 格式错误');
    }
    const addresses = await withTimeout(() => dns.lookup(text, { all: true, verbatim: true }), 5000, 'DNS 解析超时');
    if (!addresses.length) throw new Error('目标解析无结果');
    return { hostname: text, addresses: addresses.map(item => item.address), address: addresses[0].address };
  }
  return { hostname: text, addresses: [text], address: text };
}

export function parseHttpUrl(input, base) {
  let url;
  try {
    const text = String(input ?? '').trim();
    url = new URL(text.includes('://') ? text : `http://${text}`, base);
  } catch {
    throw new Error('URL 格式错误');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 HTTP/HTTPS URL');
  if (!url.hostname || url.username || url.password) throw new Error('URL 主机或凭据格式错误');
  return url;
}

export async function resolveHttpUrl(input, base) {
  const url = parseHttpUrl(input, base);
  const target = await resolveHost(url.hostname);
  return { url, target };
}

export async function request(input, options = {}) {
  const url = input instanceof URL ? input : parseHttpUrl(input);
  const timeout = clampInteger(options.timeout, 100, 30000, LIMITS.requestTimeout);
  const maxBytes = clampInteger(options.maxBytes, 1024, 4 * 1024 * 1024, LIMITS.responseBytes);
  const headers = {
    'user-agent': 'AgentArmorBreak-Scanner/1.0',
    accept: '*/*',
    ...options.headers,
  };
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body,
      redirect: options.redirect || 'manual',
      signal: AbortSignal.timeout(timeout),
    });
    let body = '';
    let truncated = false;
    if (options.readBody === false) {
      await response.body?.cancel().catch(() => {});
    } else if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let received = 0;
      try {
        while (received < maxBytes) {
          const { done, value } = await withTimeout(() => reader.read(), timeout, '响应读取超时');
          if (done) break;
          received += value.byteLength;
          body += decoder.decode(value, { stream: true });
          if (received >= maxBytes) {
            truncated = true;
            break;
          }
        }
        body += decoder.decode();
      } finally {
        if (truncated) await reader.cancel().catch(() => {});
      }
    } else {
      await response.arrayBuffer().catch(() => {});
    }
    return {
      url: response.url || url.href,
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      body: body.slice(0, maxBytes),
      truncated,
      elapsed: Date.now() - started,
    };
  } catch (error) {
    const wrapped = new Error(errorText(error));
    wrapped.cause = error;
    wrapped.url = url.href;
    wrapped.elapsed = Date.now() - started;
    throw wrapped;
  }
}

export function buildParameterUrl(input, payload, parameter) {
  const url = parseHttpUrl(input);
  const keys = [...new Set(url.searchParams.keys())];
  const key = parameter || keys[0];
  if (!key) throw new Error('URL 必须带查询参数');
  if (parameter && !keys.includes(parameter)) throw new Error(`URL 中不存在参数 ${parameter}`);
  const original = url.searchParams.get(key) ?? '';
  url.searchParams.set(key, original + payload);
  return { url, parameter: key, original };
}

export function evidence(body, length = 240) {
  return String(body || '').replace(/\s+/g, ' ').trim().slice(0, length);
}
