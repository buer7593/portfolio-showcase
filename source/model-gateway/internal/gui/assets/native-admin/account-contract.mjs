const ACCOUNT = /^[a-z0-9][a-z0-9:_-]{0,95}\/[^\s/\\?#\u0000-\u001f]{1,160}$/;
export const ACCOUNT_ACTIONS = Object.freeze(['account-on', 'account-off', 'account-forget', 'account-arrange']);
export class AccountContractError extends Error {
  constructor() { super('账号目录或操作不符合受限原生契约'); this.code = 'ACCOUNT_CONTRACT'; }
}
const fail = () => { throw new AccountContractError(); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';
const unique = values => new Set(values).size === values.length;
const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
// Native readLogins already resolves ranked and unranked entries. Preserve its
// list order; Order is a native rank, not a zero-based array index.
const managed = data => data.accounts.filter(row => row.manageable);

export function parseAccountDirectory(data) {
  if (!object(data) || data.readOnly !== true || !Array.isArray(data.accounts) || data.accounts.length > 4096) fail();
  const accounts = data.accounts.map(row => {
    if (!object(row) || !text(row.id) || !text(row.provider)) fail();
    const modern = ['manageable', 'on', 'paused', 'order'].some(key => Object.hasOwn(row, key));
    if (modern && (['manageable', 'on', 'paused'].some(key => typeof row[key] !== 'boolean')
      || !Number.isSafeInteger(row.order) || row.order < 0)) fail();
    if (row.manageable && (!ACCOUNT.test(row.id) || row.id.split('/')[0] !== row.provider || !text(row.user).trim())) fail();
    return { id: row.id, provider: row.provider, providerName: text(row.providerName), user: text(row.user),
      plan: text(row.plan), alias: text(row.alias), providerOff: Boolean(row.providerOff),
      manageable: modern && row.manageable, on: modern ? row.on : null, paused: modern ? row.paused : null, order: modern ? row.order : null };
  });
  if (!unique(accounts.map(row => row.id))) fail();
  const saved = managed({ accounts });
  if (!unique(saved.map(row => row.provider + '/' + row.user.trim().toLowerCase()))) fail();
  return { accounts };
}

export function accountStateText(row) {
  const state = !row.manageable ? '只读账号' : row.paused ? '已暂停' : row.on ? '已启用' : '已停用';
  return state + (row.providerOff ? ' · 供应商停用' : '');
}

export function accountEditor(action, id, data, order) {
  if (!ACCOUNT_ACTIONS.includes(action) || !Array.isArray(data?.accounts)) fail();
  const provider = action === 'account-arrange' ? id : data.accounts.find(row => row.id === id)?.provider;
  const accounts = managed(data).filter(row => row.provider === provider).map(row => ({ ...row }));
  const target = accounts.find(row => row.id === id);
  if (action === 'account-arrange' ? !accounts.length : !target) fail();
  return { accounts, target: target || null, values: action === 'account-arrange'
    ? { order: (order || accounts.map(row => row.id)).join('\n') } : {} };
}

export function accountRequest(draft) {
  const { action, accountDraft: editor, values } = draft;
  if (!ACCOUNT_ACTIONS.includes(action) || !editor?.accounts?.length) fail();
  const native = action.slice(8), intent = { action, account: editor.target?.id || '', order: null };
  if (native !== 'arrange') {
    if (!ACCOUNT.test(intent.account) || !editor.accounts.some(row => row.id === intent.account)) fail();
    return { path: '/api/shared/accounts/' + native, body: { account: intent.account }, intent };
  }
  if (typeof values?.order !== 'string') fail();
  const order = values.order.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  const before = editor.accounts.map(row => row.id);
  if (!unique(order) || order.length !== before.length || order.some(id => !before.includes(id))) fail();
  intent.order = order;
  if (same(before, order)) return { steps: [], intent };
  const first = editor.accounts.find(row => row.id === order[0]);
  if (!first.on || first.paused || new TextEncoder().encode(JSON.stringify({ order })).length > 32768) fail();
  return { path: '/api/shared/accounts/arrange', body: { order }, intent };
}

export function accountResponse(data, intent) {
  if (!object(data) || data.applied !== true || data.action !== intent.action.slice(8) || data.account !== intent.account
    || (intent.order ? !Array.isArray(data.order) || !same(data.order, intent.order) : data.order !== null)) fail();
  return true;
}

export function accountReadback(intent, data) {
  if (!ACCOUNT_ACTIONS.includes(intent?.action) || !Array.isArray(data?.accounts)) fail();
  const row = data.accounts.find(row => row.id === intent.account);
  const note = '这是当前状态，不证明上一请求成功；不会自动重发。';
  if (intent.action === 'account-arrange') {
    const provider = intent.order?.[0]?.split('/')[0];
    const order = managed(data).filter(row => row.provider === provider).map(row => row.id);
    return `当前完整顺序${same(order, intent.order) ? '与本次意图一致' : '与本次意图不一致'}。${note}`;
  }
  if (!row) return `当前目录中稳定标识 ${intent.account} 不存在，不按同名账号替换。${note}`;
  return `当前稳定标识 ${row.id}：${accountStateText(row)}。${intent.action === 'account-forget' ? '该记录仍存在。' : ''}${note}`;
}

export function accountConfirmation(draft) {
  const row = draft.accountDraft?.target, name = row?.alias || row?.user || row?.id || '';
  if (draft.action === 'account-arrange') return '确认保存该供应商在服务器上的完整账号顺序？首项必须已启用且未暂停；不会隐式启用账号，也不会切换本机 CLI 登录。';
  if (draft.action === 'account-forget') return `确认移除服务器保存的“${name}”？该账号将不再用于服务器请求；恢复使用需重新授权。本机 CLI 不注销，调用密钥的账号范围、检查点和代理配置不会清理或改写。`;
  return `确认${draft.action === 'account-on' ? '启用并解除暂停' : '停用'}服务器账号“${name}”？只改此稳定标识的原生状态，不改本机登录、供应商开关、密钥或中转配置。`;
}
