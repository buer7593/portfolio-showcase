import { CallerContractError, parseNativeCallerData, nativeCallerOperation, nativeCallerScopePlan, nativeCallerReadback } from './native-callers.mjs';

export { CallerContractError };
const invalid = () => { throw new CallerContractError('INVALID_DRAFT'); };
const text = value => typeof value === 'string' ? value : '';
const summarizeModels = models => {
  const entries = (Array.isArray(models) ? models : []).filter(model => typeof model === 'string' && model);
  return entries.length ? entries.slice(0, 3).join('、') + (entries.length > 3 ? ` 等 ${entries.length} 项` : '') : '全部模型';
};
const list = value => value.split(/\r?\n/).map(v => v.trim()).filter(Boolean);
const number = value => {
  if (typeof value !== 'string' || !/^(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) invalid();
  const out = Number(value);
  if (!Number.isFinite(out)) invalid();
  return out;
};

// The API keys table filters page-local projections. Keep this pure so the
// browser renderer can redraw without another request or a second projection.
export function callerTableRows(keys, { query = '', scope = 'all', status = 'all' } = {}) {
  if (!Array.isArray(keys)) invalid();
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const scopeFilter = ['all', 'all-models', 'restricted', 'read-only', 'expiring'].includes(scope) ? scope : 'all';
  const statusFilter = ['all', 'enabled', 'disabled'].includes(status) ? status : 'all';
  return keys.filter(key => {
    if (statusFilter === 'enabled' && key.off) return false;
    if (statusFilter === 'disabled' && !key.off) return false;
    if (scopeFilter === 'all-models' && (key.models.length || key.accounts.length)) return false;
    if (scopeFilter === 'restricted' && !key.models.length && !key.accounts.length) return false;
    if (scopeFilter === 'read-only' && !key.readOnly) return false;
    if (scopeFilter === 'expiring' && !key.expires) return false;
    if (!needle) return true;
    return [key.name, key.id, key.masked, key.modelSummary, key.serviceTier, key.expires,
      ...key.models, ...key.accounts, ...key.mcp, ...Object.keys(key.aliases || {})]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(needle));
  });
}

export const CALLER_GROUP_ACTIONS = Object.freeze([
  'caller-group-create', 'caller-group-edit', 'caller-group-delete',
]);

function parseAccountGroups(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 200) invalid();
  const ids = new Set(), names = new Set();
  return value.map(group => {
    if (!group || typeof group !== 'object' || Array.isArray(group)) invalid();
    if (typeof group.id !== 'string' || !group.id || group.id.length > 300 || /[\x00-\x20\x7f/]/.test(group.id)) invalid();
    if (ids.has(group.id.toLowerCase())) invalid();
    ids.add(group.id.toLowerCase());
    const name = typeof group.name === 'string' ? group.name.trim() : '';
    if (!name || [...name].length > 80 || /^[@!]/.test(name) || name.includes('/')) invalid();
    if (names.has(name.toLowerCase())) invalid();
    names.add(name.toLowerCase());
    if (!Array.isArray(group.accounts) || group.accounts.length > 500) invalid();
    const accounts = [], seen = new Set();
    for (const raw of group.accounts) {
      if (typeof raw !== 'string') invalid();
      const account = raw.trim();
      if (!account || account.startsWith('@') || account.startsWith('!@') || !account.includes('/') ||
        account.startsWith('/') || account.endsWith('/') || account.length > 300) invalid();
      if (!seen.has(account.toLowerCase())) {
        seen.add(account.toLowerCase());
        accounts.push(account);
      }
    }
    return { id: group.id, name, accounts };
  });
}

// Keep only native fields needed by this page, in the original wire shape. The
// canonical desktop contract remains the sole validator/request planner.
export function callerPageData(data, runtime = null) {
  const parsed = parseNativeCallerData(data);
  return {
    ...(runtime || {}),
    accountGroups: parseAccountGroups(data.accountGroups),
    keys: parsed.keys.map(({ limits, ...key }, index) => {
    const source = data.keys[index];
    const usage = source.usedAll ?? (source.used ? [source.used] : []);
    const usedAll = Array.isArray(usage) ? usage.slice(0, limits.length).map(item => {
      if (!item || typeof item !== 'object') return null;
      const value = {};
      for (const name of ['tokens', 'cost', 'calls', 'tokenLimit', 'costLimit', 'tokensLeft', 'costLeft',
        'inFlight', 'reserved', 'reservedCost', 'unpriced', 'days', 'hours']) {
        if (typeof item[name] === 'number' && Number.isFinite(item[name]) && item[name] >= 0) value[name] = item[name];
      }
      if (typeof item.period === 'string') value.period = item.period;
      if (typeof item.cacheReads === 'boolean') value.cacheReads = item.cacheReads;
      if (Array.isArray(item.models)) value.models = item.models.filter(model => typeof model === 'string');
      if (typeof item.start === 'string' && Number.isFinite(Date.parse(item.start))) value.start = item.start;
      if (typeof item.reset === 'string' && Number.isFinite(Date.parse(item.reset))) value.reset = item.reset;
      if (typeof item.spent === 'boolean') value.spent = item.spent;
      return value;
    }) : [];
    return { ...key, limit: limits[0] ?? null, moreLimits: limits.slice(1), usedAll,
      modelSummary: text(source.modelSummary) || summarizeModels(key.models) };
  }) };
}

export function callerChoices(data) {
  const result = {};
  for (const field of ['models', 'accounts']) {
    if (!Array.isArray(data?.[field])) invalid();
    result[field] = data[field].map(item => {
      if (!item || typeof item.id !== 'string' || !item.id.includes('/') || typeof item.name !== 'string') invalid();
      return { id: item.id, name: item.name };
    });
  }
  result.providers = Array.isArray(data?.providers) ? data.providers.map(item => {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') invalid();
    return { id: item.id, name: item.name };
  }) : [];
  result.groups = Array.isArray(data?.groups) ? data.groups.map(group => {
    if (!group || typeof group.id !== 'string' || typeof group.name !== 'string' || !Array.isArray(group.accounts)) invalid();
    return { id: group.id, name: group.name, accounts: group.accounts.filter(id => typeof id === 'string') };
  }) : [];
  return result;
}

export function callerMCPChoices(data) {
  if (!Array.isArray(data?.servers)) invalid();
  return data.servers.map(server => {
    if (!server || typeof server.name !== 'string' || !server.name || !Array.isArray(server.tools)) invalid();
    return {
      name: server.name,
      title: typeof server.title === 'string' ? server.title : '',
      tools: server.tools.filter(tool => typeof tool === 'string' && tool),
    };
  });
}

export function callerEditor(action, id, data, index) {
  if (CALLER_GROUP_ACTIONS.includes(action)) {
    const groups = parseAccountGroups(data.accountGroups);
    const group = groups.find(item => item.id === id);
    if (action !== 'caller-group-create' && !group) invalid();
    let values = { name: '', accounts: '' };
    if (action === 'caller-group-edit') values = { name: group.name, accounts: group.accounts.join('\n') };
    return { values, baseline: data, group, index, previousIDs: groups.map(item => item.id) };
  }
  const keys = parseNativeCallerData(data).keys;
  const key = keys.find(k => k.id === id);
  if (action !== 'caller-create' && !key) invalid();
  let values = {};
  if (action === 'caller-create') values = { name: '', secret: '' };
  if (action === 'caller-rename') values = { name: key.name };
  if (action === 'caller-scopes') values = { models: key.models.join('\n'), accounts: key.accounts.join('\n') };
  if (action === 'caller-quotas') values = { quotas: String(key.quotas) };
  if (action === 'caller-access') values = { readOnly: String(key.readOnly) };
  if (action === 'caller-concurrency') values = { maxConcurrency: String(key.maxConcurrency || 0) };
  if (action === 'caller-tier') values = { serviceTier: key.serviceTier || '' };
  if (action === 'caller-mcp') values = { mcp: key.mcp.join('\n') };
  if (action === 'caller-aliases') values = {
    aliases: Object.entries(key.aliases || {}).map(([name, model]) => `${name}=${model}`).join('\n'),
  };
  if (action === 'caller-move-up' || action === 'caller-move-down') {
    const keys = parseNativeCallerData(data).keys;
    const at = keys.findIndex(k => k.id === id);
    const target = at + (action === 'caller-move-up' ? -1 : 1);
    if (at < 0 || target < 0 || target >= keys.length) invalid();
    index = target;
  }
  if (['caller-limit', 'caller-limit-delete', 'caller-limit-reset'].includes(action)) {
    if (!Number.isInteger(index) || index < 0 || index > key.limits.length
      || (action !== 'caller-limit' && index === key.limits.length) || index >= 5) invalid();
    if (action === 'caller-limit') {
      const limit = key.limits[index] || { period: 'day', days: 1, hours: 1, tokens: 0, cost: 0, cacheReads: false, models: [] };
      values = Object.fromEntries(['period', 'days', 'hours', 'tokens', 'cost', 'cacheReads'].map(k => [k, String(limit[k])]));
      values.models = (limit.models || []).join('\n');
    }
  }
  return { values, baseline: data, key, index };
}

export function callerRequest(draft) {
  const v = draft.values, editor = draft.callerDraft;
  if (CALLER_GROUP_ACTIONS.includes(draft.action)) {
    if (draft.action === 'caller-group-delete') {
      if (!editor.group) invalid();
      return {
        path: '/api/account-groups/remove',
        body: { id: editor.group.id },
        intent: { action: draft.action, id: editor.group.id, name: editor.group.name, previousIDs: editor.previousIDs },
        confirmation: { action: 'remove-account-group', name: editor.group.name, affectsLegacyMirror: false },
      };
    }
    const name = typeof v.name === 'string' ? v.name.trim() : '';
    if (!name || [...name].length > 80 || /^[@!]/.test(name) || name.includes('/')) invalid();
    const accounts = list(v.accounts);
    if (accounts.length > 500 || accounts.some(account => account.startsWith('@') || account.startsWith('!@') ||
      !account.includes('/') || account.startsWith('/') || account.endsWith('/') || account.length > 300)) invalid();
    const body = { name, accounts: [...new Map(accounts.map(account => [account.toLowerCase(), account])).values()] };
    if (draft.action === 'caller-group-edit') body.id = editor.group.id;
    return {
      path: '/api/account-groups/save',
      body,
      intent: { action: draft.action, ...(body.id ? { id: body.id } : {}), name, accounts: body.accounts,
        previousIDs: editor.previousIDs },
      confirmation: null,
    };
  }
  const body = { key: draft.id };
  let action;
  switch (draft.action) {
    case 'caller-create': action = 'add-key'; delete body.key; body.name = v.name; if (v.secret) body.secret = v.secret; break;
    case 'caller-rename': action = 'rename-key'; body.name = v.name; break;
    case 'caller-toggle': action = draft.desiredOff ? 'off-key' : 'on-key'; break;
    case 'caller-delete': action = 'remove-key'; break;
    case 'caller-rotate': action = 'rotate-key'; break;
    case 'caller-copy': action = 'copy-key'; break;
    case 'caller-quotas':
      action = 'quotas-key'; if (!['true', 'false'].includes(v.quotas)) invalid(); body.quotas = v.quotas === 'true'; break;
    case 'caller-access':
      action = 'access-key'; if (!['true', 'false'].includes(v.readOnly)) invalid(); body.readOnly = v.readOnly === 'true'; break;
    case 'caller-concurrency':
      action = 'concurrency-key'; body.maxConcurrency = number(v.maxConcurrency);
      if (!Number.isInteger(body.maxConcurrency) || body.maxConcurrency > 1000) invalid(); break;
    case 'caller-tier':
      action = 'tier-key'; if (!['', 'default', 'priority', 'ultrafast'].includes(v.serviceTier)) invalid();
      body.serviceTier = v.serviceTier; break;
    case 'caller-mcp':
      action = 'mcp-key'; body.mcp = list(v.mcp); break;
    case 'caller-aliases': {
      action = 'aliases-key'; body.aliases = {};
      for (const line of list(v.aliases)) {
        const cut = line.indexOf('=');
        if (cut < 1) invalid();
        const name = line.slice(0, cut).trim(), target = line.slice(cut + 1).trim();
        if (!name || !target || Object.prototype.hasOwnProperty.call(body.aliases, name)) invalid();
        body.aliases[name] = target;
      }
      break;
    }
    case 'caller-move-up':
    case 'caller-move-down':
      action = 'move-key'; body.index = editor.index; break;
    case 'caller-scopes': return nativeCallerScopePlan({ ...body, models: list(v.models), accounts: list(v.accounts) }, editor.baseline);
    case 'caller-limit':
      action = 'limit-key'; body.index = editor.index;
      if (!['true', 'false'].includes(v.cacheReads)) invalid();
      body.limit = { period: v.period, days: v.period === 'days' ? number(v.days) : 0,
        hours: v.period === 'hours' ? number(v.hours) : 0, tokens: number(v.tokens), cost: number(v.cost),
        cacheReads: v.cacheReads === 'true' };
      const models = list(v.models);
      if (models.length) body.limit.models = models;
      // Clearing a window is a separate confirmed action, never an accidental zero save.
      if (!body.limit.tokens && !body.limit.cost) invalid();
      break;
    case 'caller-limit-delete': action = 'limit-key'; body.index = editor.index; body.limit = null; break;
    case 'caller-limit-reset': action = 'reset-limit-key'; body.index = editor.index; break;
    default: invalid();
  }
  return nativeCallerOperation(action, body, editor.baseline, { explicitSecretRead: draft.action === 'caller-copy' });
}

export function callerReadback(intent, data) {
  if (intent?.action?.startsWith('caller-group-')) {
    const groups = parseAccountGroups(data?.accountGroups);
    if (intent.action === 'caller-group-create') {
      const matches = groups.filter(group => !(intent.previousIDs || []).includes(group.id) &&
        group.name.toLowerCase() === intent.name.toLowerCase());
      const description = matches.length === 1 ? '已读回唯一新增分组；读回不证明先前请求本身成功。'
        : matches.length > 1 ? '读回出现多个同名新增分组，无法确定本次创建结果。' : '当前读回未找到本次新增分组。';
      return { state: matches.length === 1 ? 'present-not-proof' : matches.length > 1 ? 'ambiguous' : 'absent',
        fields: {}, successProven: false, automaticRetry: false, description };
    }
    const group = groups.find(item => item.id === intent.id);
    if (intent.action === 'caller-group-delete') return {
      state: group ? 'present' : 'absent', fields: {}, successProven: false, automaticRetry: false,
      description: group ? '当前读回仍存在该账号分组。' : '当前读回已不存在该账号分组。',
    };
    const nameMatches = group?.name.toLowerCase() === intent.name.toLowerCase();
    const accountsMatch = group?.accounts.length === intent.accounts.length &&
      group.accounts.every((account, index) => account.toLowerCase() === intent.accounts[index].toLowerCase());
    return {
      state: group && nameMatches && accountsMatch ? 'matches' : group ? 'differs' : 'absent',
      fields: { name: Boolean(nameMatches), accounts: Boolean(accountsMatch) },
      successProven: false, automaticRetry: false,
      description: group ? `名称${nameMatches ? '一致' : '不一致'}；账号${accountsMatch ? '一致' : '不一致'}。`
        : '当前读回不存在该账号分组。',
    };
  }
  const result = nativeCallerReadback(intent, data);
  const labels = { name: '名称', off: '启停', readOnly: '只读权限', maxConcurrency: '并发上限',
    serviceTier: '服务层级', quotas: '额度可见性', models: '模型范围', aliases: '模型别名',
    accounts: '账号范围', mcp: 'MCP 范围', limits: '限额窗口', index: '排列顺序' };
  const fields = Object.entries(result.fields).map(([k, matches]) => `${labels[k]}${matches ? '一致' : '不一致'}`).join('；');
  const description = fields || ({ absent: '当前读回不存在目标记录。', present: '当前读回仍存在目标记录。',
    'present-not-proof': '当前存在一条新同名记录，无法确定是否来自上次创建。', ambiguous: '当前存在多条新同名记录，无法确定创建结果。',
    unverifiable: '该操作不能通过无密钥列表证明成功；不会自动取出正文或重置用量。', invalid: '无法验证当前读回结构。' })[result.state];
  return { ...result, description };
}
