
import { VERSION } from './config.mjs';

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

const SENSITIVE_PORTS = new Set([2375, 3306, 3389, 5432, 6379, 7001, 8080, 8848, 9200, 11211, 27017]);
const SENSITIVE_PATHS = /(?:^|\/)(?:\.env|\.git|backup|db\.sql|dump\.sql|actuator|heapdump|nacos|druid|server-status|console|manager\/html|jmx-console)(?:\/|$)/i;

function finding(severity, type, target, evidence, extra = {}) {
  return { severity, type, target, evidence: String(evidence || '').slice(0, 400), ...extra };
}

function fromResults(type, results) {
  const out = [];
  if (!Array.isArray(results)) return out;
  for (const item of results) {
    if (!item || item.error) continue;
    switch (type) {
      case 'ports':
        if (item.open) out.push(finding(SENSITIVE_PORTS.has(item.port) ? 'medium' : 'info', 'open-port', `tcp/${item.port}`, `端口 ${item.port} 开放`, { port: item.port }));
        break;
      case 'dirs':
        if (item.status) {
          const readable = item.status >= 200 && item.status < 300;
          const high = readable && SENSITIVE_PATHS.test(item.path);
          out.push(finding(high ? 'high' : 'info', readable ? 'exposed-path' : 'http-redirect', item.url || item.path, `HTTP ${item.status} · ${item.path}`));
        }
        break;
      case 'sqli':
        out.push(finding('high', 'sql-injection', item.url, `${item.type || 'unknown'} · ${item.evidence || ''}`, { parameter: item.parameter }));
        break;
      case 'xss':
        out.push(finding('medium', 'reflected-xss', item.url, item.evidence, { parameter: item.parameter }));
        break;
      case 'lfi':
        out.push(finding('high', 'path-traversal', item.url, `${item.platform || ''} · ${item.evidence || ''}`, { parameter: item.parameter }));
        break;
      case 'command':
        out.push(finding('critical', 'command-injection', item.url, `${item.shell || ''} · ${item.evidence || ''}`, { parameter: item.parameter }));
        break;
      case 'redirect':
        out.push(finding('medium', 'open-redirect', item.url, item.location || item.evidence, { parameter: item.parameter }));
        break;
      case 'login':
        if (item.success) out.push(finding('high', 'weak-credential', item.url, `${item.username}:${item.password} 登录成功`));
        break;
      case 'fingerprint':
        out.push(finding(item.unauthorized ? 'high' : 'info', item.unauthorized ? 'unauthorized-service' : 'fingerprint', item.url, `${item.component} · ${item.evidence}`));
        break;
      default:
        out.push(finding('info', type, '', JSON.stringify(item).slice(0, 300)));
    }
  }
  return out;
}

export function findingsOf(job) {
  const data = job?.result;
  if (!data) return [];
  if (job.type === 'oneclick' && data.tasks) {
    const out = [];
    for (const [type, task] of Object.entries(data.tasks)) {
      out.push(...fromResults(type, task.results));
    }
    return out.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));
  }
  if (job.type === 'pe') {
    if (data.error) return [];
    const out = [];
    if (data.isPacked) out.push(finding('info', 'packed-binary', data.path, `加壳：${data.packer || '高熵节'}`, {}));
    if (data.antiDebug?.length) out.push(finding('info', 'anti-debug', data.path, data.antiDebug.join('、')));
    if (data.licenseStrings?.length) out.push(finding('info', 'license-strings', data.path, data.licenseStrings.join('、')));
    return out;
  }
  if (job.type === 'keygen') return [];
  return fromResults(job.type, data.results || data);
}

export function summarize(job) {
  const findings = findingsOf(job);
  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const item of findings) counts[item.severity] = (counts[item.severity] || 0) + 1;
  return { total: findings.length, counts };
}

function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 300);
}

export function toMarkdown(job) {
  const findings = findingsOf(job);
  const summary = summarize(job);
  const lines = [];
  lines.push(`# AgentArmorBreak 扫描报告 · ${job.type}`);
  lines.push('');
  lines.push(`- 版本：v${VERSION}`);
  lines.push(`- 任务 ID：\`${job.id}\``);
  lines.push(`- 状态：${job.status}`);
  lines.push(`- 开始：${job.startedAt || '-'}`);
  lines.push(`- 结束：${job.finishedAt || '-'}`);
  lines.push(`- 耗时：${job.elapsedMs ?? '-'} ms`);
  lines.push(`- 参数：\`${cell(JSON.stringify(job.params))}\``);
  lines.push('');
  lines.push('## 结果概览');
  lines.push('');
  lines.push('| 等级 | 数量 |');
  lines.push('| --- | --- |');
  for (const key of ['critical', 'high', 'medium', 'low', 'info']) lines.push(`| ${key} | ${summary.counts[key] || 0} |`);
  lines.push('');
  if (job.error) {
    lines.push('## 执行错误');
    lines.push('');
    lines.push('```');
    lines.push(job.error);
    lines.push('```');
    lines.push('');
  }
  lines.push('## 发现明细');
  lines.push('');
  if (!findings.length) {
    lines.push('本次未产生可记录发现。原始结果见 JSON 报告。');
  } else {
    lines.push('| 等级 | 类型 | 目标 | 证据 |');
    lines.push('| --- | --- | --- | --- |');
    for (const item of findings) {
      lines.push(`| ${item.severity} | ${cell(item.type)} | ${cell(item.target)} | ${cell(item.evidence)} |`);
    }
  }
  lines.push('');
  lines.push('## 原始结果');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(job.result ?? null, null, 2).slice(0, 200000));
  lines.push('```');
  lines.push('');
  lines.push('> 报告由 AgentArmorBreak 本地生成，仅反映本次请求时刻的探测结果。');
  return lines.join('\n');
}
