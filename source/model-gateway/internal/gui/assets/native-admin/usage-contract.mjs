const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';
const time = value => text(value) && Number.isFinite(Date.parse(value)) ? value : '';
const fields = ['calls', 'errors', 'input', 'output', 'cost', 'unpriced', 'cache_read', 'cache_write', 'reasoning', 'retried'];
export const USAGE_PERIODS = Object.freeze([['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部历史']]);
export class UsageContractError extends Error {
  constructor() { super('统计周期或原生聚合数据不可用'); this.code = 'USAGE_CONTRACT'; }
}
const fail = () => { throw new UsageContractError(); };
function day(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function usagePeriod(value) {
  if (USAGE_PERIODS.some(([id]) => id === value)) return value;
  if (typeof value !== 'string') fail();
  const parts = value.split('..');
  if (parts.length !== 2 || !parts.every(day) || parts[0] > parts[1]) fail();
  return value;
}
export const usagePath = period => '/api/shared/usage?period=' + encodeURIComponent(usagePeriod(period));
function totals(row, required = false) {
  if (!object(row)) fail();
  const result = {};
  for (const field of fields) {
    const value = row[field], valid = typeof value === 'number' && Number.isFinite(value) && value >= 0 && (field === 'cost' || Number.isSafeInteger(value));
    if (value != null && !valid || required && fields.indexOf(field) < 6 && !valid) fail();
    result[field] = valid ? value : null;
  }
  return result;
}
function rows(data, field, project, required = false) {
  if (data[field] == null && !required) return null;
  if (!Array.isArray(data[field]) || data[field].length > 100000) fail();
  return data[field].map(row => { if (!object(row)) fail(); return project(row); });
}
export function parseUsageData(data) {
  if (!object(data) || data.readOnly !== true || data.source !== undefined && data.source !== 'native-usage-log') fail();
  const group = row => ({ ...totals(row), id: text(row.id), name: text(row.name), provider: text(row.sub) || text(row.provider),
    model: text(row.model), account: text(row.account), callerKeyId: text(row.callerKeyId) });
  return { period: usagePeriod(data.period), since: time(data.since), totals: totals(data.totals, true),
    models: rows(data, 'models', group, true), accounts: rows(data, 'accounts', group), callerKeys: rows(data, 'callerKeys', group),
    bucket: ['hour', 'day', 'week'].includes(data.bucket) ? data.bucket : '',
    series: rows(data, 'series', row => { if (!time(row.time)) fail(); return { ...totals(row), time: row.time, label: text(row.label) }; }),
    ...(data.sessionCounters !== undefined ? { sessions: rows(data, 'sessionCounters', row => {
      if (!/^[a-f0-9]{64}$/.test(row.id) || typeof row.agent !== 'string') fail();
      return { ...totals(row), id: row.id, agent: row.agent };
    }), sessionCount: Number.isSafeInteger(data.sessionCount) && data.sessionCount >= 0 ? data.sessionCount : fail() } : {}) };
}
export function usageTables(data) {
  const n = value => value === null ? '未提供' : String(value);
  const columns = ['请求', '错误', '输入 Token', '输出 Token', '缓存读取', '缓存写入', '费用 USD', '未计价请求'];
  const metrics = row => ['calls', 'errors', 'input', 'output', 'cache_read', 'cache_write', 'cost', 'unpriced'].map(key => n(row[key]));
  return [
    { title: '周期总量', columns, rows: [metrics(data.totals)] },
    ...[['models', '模型明细'], ['accounts', '账号明细'], ['callerKeys', '调用密钥用量']].map(([field, title]) => ({
      title, columns: ['名称 / 标识', '供应商', ...columns], rows: data[field]?.map(row => [row.name || row.model || row.account || row.callerKeyId || row.id || '未记录', row.provider || '未记录', ...metrics(row)]) ?? null,
    })),
    { title: '原生时间序列', columns: ['时间（服务端时区）', ...columns], rows: data.series?.map(row => [row.time, ...metrics(row)]) ?? null },
  ];
}
