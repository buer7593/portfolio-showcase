const ACCOUNT = /^[a-z0-9][a-z0-9:_-]{0,95}\/[^\s/\\?#\u0000-\u001f]{1,160}$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : '';
const refreshProvider = value => value === 'codex' || value === 'copilot'
  || value === 'plugin:workbuddy' || value === 'plugin:workbuddy-ai';
export class QuotaContractError extends Error {
  constructor() { super('额度身份、资格或读数不符合受限契约'); this.code = 'QUOTA_CONTRACT'; }
}
const fail = () => { throw new QuotaContractError(); };

function quotaRow(row) {
  if (!object(row) || !text(row.provider) || !Array.isArray(row.windows) || row.windows.length > 256) fail();
  const account = text(row.account), modern = Object.hasOwn(row, 'refreshable');
  if ((modern && typeof row.refreshable !== 'boolean') || (account && (!ACCOUNT.test(account) || account.split('/')[0] !== row.provider))
    || (row.refreshable && (!account || !text(row.user).trim() || !refreshProvider(row.provider)))) fail();
  const windows = row.windows.map(w => {
    if (!object(w)) fail();
    return { name: text(w.name), used: number(w.used), remaining: number(w.remaining), unlimited: w.unlimited === true,
      resetsAt: date(w.resetsAt), startsAt: date(w.startsAt), display: text(w.display), text: w.text === true,
      amount: number(w.amount), limit: number(w.limit), unit: text(w.unit), pool: text(w.pool),
      runsOutAt: date(w.runsOutAt), runsOut: number(w.runsOut) };
  });
  return { account, refreshable: modern && row.refreshable, provider: row.provider, name: text(row.name), kind: text(row.kind),
    user: text(row.user), plan: text(row.plan), alias: text(row.alias), from: text(row.from), balance: text(row.balance),
    error: row.error ? '原生读取异常' : '', readAt: date(row.readAt) || date(row.asOf), asOf: date(row.asOf), readDeferred: row.readDeferred === true,
    until: date(row.until), renew: ['auto', 'off'].includes(row.renew) ? row.renew : '', windows,
    resets: object(row.resets) && Number.isSafeInteger(row.resets.count) && row.resets.count >= 0
      ? { count: row.resets.count, until: date(row.resets.until) } : null };
}

export function parseQuotaDirectory(data) {
  if (!object(data) || data.readOnly !== true || !Array.isArray(data.quotas) || data.quotas.length > 4096) fail();
  const quotas = data.quotas.map(quotaRow), bound = quotas.filter(row => row.account);
  // Stable account IDs identify cards. Usernames are display labels and may
  // be repeated by fixture or be absent on a historical snapshot.
  if (new Set(bound.map(row => row.account)).size !== bound.length
    || bound.some(row => row.account.split('/')[0] !== row.provider)) fail();
  const history = data.history;
  if (history !== undefined && !object(history)) fail();
  for (const quota of quotas) {
    const lines = quota.account && history ? history[quota.account] : undefined;
    if (lines !== undefined && (!Array.isArray(lines) || lines.length > 16)) fail();
    if (lines === undefined) continue;
    quota.history = (lines || []).map(line => {
      if (!object(line) || !text(line.name) || !Array.isArray(line.points) || line.points.length > 600) fail();
      return { name: line.name, points: line.points.map(point => {
        if (!object(point) || !date(point.at) || number(point.left) === null || point.left < 0 || point.left > 100) fail();
        return { at: point.at, left: point.left };
      }) };
    });
  }
  return { quotas };
}

export function quotaEditor(id, data) {
  const target = data?.quotas?.find(row => row.account === id);
  if (!target?.refreshable || !ACCOUNT.test(id)) fail();
  return { target: structuredClone(target), values: {} };
}

export function quotaRequest(draft) {
  if (draft.action !== 'quota-refresh' || !draft.quotaDraft?.target?.refreshable || !ACCOUNT.test(draft.quotaDraft.target.account)) fail();
  const target = draft.quotaDraft.target;
  return { path: '/api/shared/quotas/refresh', body: { account: target.account },
    intent: { action: 'quota-refresh', account: target.account, beforeReadAt: target.readAt } };
}

export function quotaResponse(data, intent) {
  if (!object(data) || data.refreshed !== true || data.persisted !== true || data.account !== intent.account || data.source !== 'native-explicit-read') fail();
  const row = quotaRow(data.quota);
  if (row.account !== intent.account || !row.readAt || row.error || row.readDeferred || !row.windows.length && !row.balance
    || row.windows.some(w => !w.unlimited && (w.used === null || w.remaining === null))) fail();
  return row;
}

export function quotaReadback(intent, data) {
  if (intent?.action !== 'quota-refresh' || !ACCOUNT.test(intent.account) || !Array.isArray(data?.quotas)) fail();
  const row = data.quotas.find(row => row.account === intent.account);
  const note = '这是当前原生读数，不证明上一请求成功；不会自动重发或按同名账号替换。';
  if (!row) return `稳定标识 ${intent.account} 已不在目录中。${note}`;
  return `稳定标识 ${row.account}：${row.readAt ? `读取时间 ${row.readAt}，${row.readAt === intent.beforeReadAt ? '时间未变化' : '时间已变化'}` : '尚无可确认的读取时间'}。${note}`;
}

export function quotaConfirmation(draft) {
  const row = draft.quotaDraft.target;
  return `确认向厂商查询服务器账号“${row.alias || row.user || row.account}”的额度？只刷新此稳定标识的原生读数，不发起推理、不续令牌、不切本机 CLI，也不修改代理、密钥或中转。过期授权需另行明确续授权。`;
}
