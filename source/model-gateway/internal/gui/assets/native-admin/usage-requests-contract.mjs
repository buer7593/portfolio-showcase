import { usagePeriod } from './usage-contract.mjs';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' ? v : '';
const integer = v => Number.isSafeInteger(v) && v >= 0;
const cost = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const date = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const time = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
export const USAGE_MODES = Object.freeze([['summary', '概览'], ['requests', '请求'], ['sessions', '会话'], ['context', '上下文'], ['heatmap', '年度热力图']]);
export const summaryUsageMode = mode => ['summary', 'sessions', 'context'].includes(mode);
export const usageModeCapability = mode => summaryUsageMode(mode) ? 'usage-read' : 'usage-' + mode + '-read';
export const USAGE_FILTERS = Object.freeze(['q', 'provider', 'model', 'agent', 'account', 'callerKey', 'purpose', 'route', 'day', 'failed', 'retried', 'via']);
export class UsageRequestsError extends Error {
  constructor() { super('请求统计契约或筛选条件不可用'); this.code = 'USAGE_REQUESTS_CONTRACT'; }
}
const fail = () => { throw new UsageRequestsError(); };
function list(value, project, max = 100000) {
  if (!Array.isArray(value) || value.length > max) fail();
  return value.map(row => { if (!object(row)) fail(); return project(row); });
}
export function usageFilters(input) {
  if (!object(input) || Object.keys(input).some(k => !USAGE_FILTERS.includes(k))) fail();
  const out = {};
  for (const key of USAGE_FILTERS) {
    const v = input[key];
    if (v === undefined || v === '') continue;
    if (typeof v !== 'string' || !v.isWellFormed() || new TextEncoder().encode(v).length > 512 || /[\u0000-\u001f\u007f-\u009f\\]/.test(v)) fail();
    if (key === 'route' && (!/^(0|[1-9]\d{0,18})$/.test(v) || BigInt(v) > 9223372036854775807n)) fail();
    if (key === 'day' && !date(v)) fail();
    if (['failed', 'retried'].includes(key) && !['0', '1'].includes(v)) fail();
    if (key === 'via' && !['through', 'reported'].includes(v)) fail();
    out[key] = v;
  }
  return out;
}
export function usageRequestsQuery(mode, period, filters, offset = 0, limit = 50) {
  if (!['requests', 'heatmap'].includes(mode)) fail();
  filters = usageFilters(filters);
  const q = new URLSearchParams();
  if (mode === 'requests') {
    q.set('period', usagePeriod(period));
    if (!integer(offset) || offset > 2147483647 || !integer(limit) || limit < 1 || limit > 500) fail();
    q.set('offset', String(offset)); q.set('limit', String(limit));
  }
  for (const [k, v] of Object.entries(filters)) if (mode !== 'heatmap' || k !== 'day') q.set(k, v);
  return '/api/shared/usage/' + mode + (q.size ? '?' + q.toString() : '');
}
export function usageExportPath(period, input) {
  const filters = usageFilters(input);
  if (filters.callerKey && !/^[a-zA-Z0-9_-]{1,128}$/.test(filters.callerKey)) fail();
  const path = usageRequestsQuery('requests', period, filters);
  const q = new URLSearchParams(path.split('?')[1]);
  q.delete('offset'); q.delete('limit');
  return '/api/shared/usage/export?' + q.toString();
}
const totalFields = ['calls', 'errors', 'input', 'output', 'cost', 'unpriced', 'cache_read', 'cache_write', 'cache_write_1h', 'reasoning', 'retried', 'loops', 'timed', 'ttft_ms', 'decode_ms', 'decode_out', 'decode_n'];
function totals(row) {
  if (!object(row)) fail();
  return Object.fromEntries(totalFields.map((key, i) => {
    const v = row[key], valid = (key === 'cost' ? cost : integer)(v);
    if (i < 6 && !valid || v != null && !valid) fail();
    return [key, valid ? v : null];
  }));
}
function boundary(data) {
  if (!object(data) || data.readOnly !== true || data.source !== 'native-usage-log' || data.scope !== 'server-usage-log' ||
      data.localSessionsIncluded !== false || data.contentAvailable !== false || !text(data.timeZone) ||
      !Number.isInteger(data.utcOffsetSeconds) || Math.abs(data.utcOffsetSeconds) > 86400) fail();
  return { timeZone: data.timeZone, zone: text(data.zone), utcOffsetSeconds: data.utcOffsetSeconds };
}
const rowNumbers = ['in', 'out', 'cache_read', 'cache_write', 'cache_write_1h', 'reasoning', 'ms', 'ttft_ms', 'first_text_ms', 'sent_ms', 'queued_ms', 'retried_ms', 'own_ms', 'flow_ms', 'status', 'tries'];
const rowStrings = ['agent', 'agentName', 'provider', 'providerName', 'providerAccount', 'callerKeyId', 'callerKeyLabel', 'model', 'req', 'served', 'pricing_model', 'access', 'effort', 'tier_asked', 'tier_sent', 'tier_served'];
const rowBooleans = ['priced', 'swapped', 'routed', 'failed', 'lostRequest', 'retriedRequest', 'rejected', 'handed_on'];
function requestRow(row) {
  if (!time(row.t) || !cost(row.cost) || !['', 'through', 'reported'].includes(row.source)) fail();
  const out = { t: row.t, source: row.source, cost: row.cost, routeId: '' };
  if (row.routeId !== undefined) {
    if (typeof row.routeId !== 'string' || !/^-?[1-9]\d{0,18}$/.test(row.routeId) || BigInt(row.routeId) > 9223372036854775807n || BigInt(row.routeId) < -9223372036854775808n) fail();
    out.routeId = row.routeId;
  }
  for (const field of rowStrings) out[field] = text(row[field]);
  for (const field of rowNumbers) {
    if (row[field] != null && !integer(row[field])) fail();
    if (['in', 'out', 'cache_read', 'cache_write', 'ms', 'status'].includes(field) && !integer(row[field])) fail();
    out[field] = row[field] ?? null;
  }
  for (const field of rowBooleans) { if (typeof row[field] !== 'boolean') fail(); out[field] = row[field]; }
  return out;
}
const named = row => { if (!text(row.id)) fail(); return { id: row.id, name: text(row.name) || row.id }; };
function shares(value, optional = false) {
  if (value == null && optional) return null;
  if (!object(value)) fail();
  return Object.fromEntries(['provider', 'agent', 'model', 'modelAt'].map(key => [key,
    list(value[key], row => ({ ...totals(row), id: text(row.id), name: text(row.name) || text(row.id) }))]));
}
export function parseUsageRequests(data, expected) {
  const common = boundary(data), period = usagePeriod(data.period);
  if (!integer(data.offset) || !integer(data.total) || !integer(data.limit) || data.limit < 1 || data.limit > 500 || data.offset > data.total) fail();
  if (expected && (period !== expected.period || data.limit !== expected.limit || data.offset !== Math.min(expected.offset, data.total) || text(data.day) !== (expected.filters.day || ''))) fail();
  const rows = list(data.rows, requestRow, data.limit);
  if (rows.length !== Math.min(data.limit, data.total - data.offset)) fail();
  const series = list(data.series, row => {
    if (!time(row.time)) fail();
    return { ...totals(row), time: row.time, label: text(row.label) };
  });
  if (!['hour', 'day', 'week'].includes(data.bucket) && series.length) fail();
  return { mode: 'requests', ...common, period, day: text(data.day), rows, offset: data.offset, total: data.total, limit: data.limit,
    totals: totals(data.totals), through: totals(data.through), reported: totals(data.reported), bucket: text(data.bucket), series,
    by: shares(data.by), chartBy: shares(data.chartBy, true), agents: list(data.agents, named), providers: list(data.providers, named),
    accounts: list(data.accounts, row => ({ id: named(row).id, providers: Array.isArray(row.providers) && row.providers.every(v => typeof v === 'string') ? [...row.providers] : fail() })),
    callerKeys: list(data.callerKeys, row => ({ id: text(row.callerKeyId), name: text(row.name), totals: totals(row.totals) })),
    purposes: data.purposes == null ? [] : Array.isArray(data.purposes) && data.purposes.every(v => typeof v === 'string') ? [...data.purposes] : fail() };
}
export function parseUsageHeatmap(data) {
  const common = boundary(data);
  if (!date(data.from) || !date(data.to) || data.from > data.to || (Date.parse(data.to) - Date.parse(data.from)) / 86400000 > 370) fail();
  let previous = '';
  const days = list(data.days, row => {
    if (!date(row.date) || row.date < data.from || row.date > data.to || row.date <= previous ||
        !integer(row.calls) || !integer(row.tokens) || !cost(row.cost) || row.unpriced != null && !integer(row.unpriced)) fail();
    previous = row.date;
    return { date: row.date, calls: row.calls, tokens: row.tokens, cost: row.cost, unpriced: row.unpriced ?? 0 };
  }, 371);
  return { mode: 'heatmap', ...common, from: data.from, to: data.to, days };
}
export function usageRequestState(row) {
  return row.rejected ? '本地拒绝（不计总量）' : row.handed_on ? '失败尝试，已转交' : row.lostRequest ? '请求失败' : row.retriedRequest ? '重试后成功' : '成功';
}
export function usageSeriesValue(row, metric) {
  if (metric === 'tokens') {
    const values = [row.input, row.output, row.cache_read, row.cache_write];
    return values.every(integer) ? values.reduce((a, b) => a + b, 0) : null;
  }
  return ['calls', 'cost'].includes(metric) ? row[metric] ?? null : null;
}
