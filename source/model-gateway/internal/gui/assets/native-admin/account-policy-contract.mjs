const ID = /^codex\/[^\s/\\?#\u0000-\u001f]{1,160}$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const integer = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const trim = value => value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
const name = value => trim(value.replace(/\p{Cc}/gu, ' ')).split(/\p{White_Space}+/u).filter(Boolean).join(' ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export class AccountPolicyError extends Error {
  constructor() { super('账号策略输入或原生响应不符合受限契约'); this.code = 'ACCOUNT_POLICY_CONTRACT'; }
}
const fail = () => { throw new AccountPolicyError(); };

export const ACCOUNT_POLICY_FORMS = Object.freeze({
  alias: { title: '账号别名', fields: ['value'], hint: '最多 64 字符；空白会按原生规则清理，留空删除别名。不修改账号身份。' },
  models: { title: '账号模型范围', fields: ['value'], hint: '每行一个原生模型 ID；保留未列出的旧 ID。留空恢复供应商全部模型，不是禁用全部模型。' },
  cap: { title: '账号额度上限', fields: ['value'], hint: '1-99 为用量窗口上限百分比，0 取消账号上限。各窗口自己的覆盖保持。' },
  window: { title: '单窗口额度上限', fields: ['window', 'value'], hint: '只修改所填窗口：0 跟随账号上限，1-99 为独立百分比，100 取消此窗口上限。其他窗口保持。' },
  concurrency: { title: '账号并发限制', fields: ['mode', 'value'], hint: '跟随供应商与不限制不同；自定义值为 1-1000。只改变这个账号，不改供应商或其他账号。' },
});
export const ACCOUNT_POLICY_ACTIONS = Object.freeze(Object.keys(ACCOUNT_POLICY_FORMS).map(field => 'account-policy-' + field));

export function parseAccountPolicies(data) {
  if (!object(data) || data.readOnly !== true || !Array.isArray(data.policies) || data.policies.length > 4096) fail();
  const policies = data.policies.map(row => {
    if (!object(row) || typeof row.id !== 'string' || !ID.test(row.id) || typeof row.alias !== 'string'
      || !Array.isArray(row.models) || row.models.length > 4096 || row.models.some(model => typeof model !== 'string' || !trim(model))
      || !integer(row.cap, 99) || !object(row.windows) || Object.keys(row.windows).length > 4096
      || Object.entries(row.windows).some(([key, value]) => !trim(key) || !integer(value, 100) || value === 0)
      || !(row.concurrency === null || integer(row.concurrency, 1000))) fail();
    return { id: row.id, alias: row.alias, models: [...row.models], cap: row.cap,
      windows: Object.fromEntries(Object.entries(row.windows)), concurrency: row.concurrency };
  });
  if (new Set(policies.map(row => row.id)).size !== policies.length) fail();
  return policies;
}

export function accountPolicyDirectory(accounts, raw) {
  const policies = parseAccountPolicies(raw), ids = accounts.filter(row => row.manageable && row.provider === 'codex').map(row => row.id);
  if (ids.length !== policies.length || policies.some(row => !ids.includes(row.id))) fail();
  return policies;
}

export function accountPolicyEditor(action, id, data) {
  if (!ACCOUNT_POLICY_ACTIONS.includes(action) || !Array.isArray(data?.accounts) || !Array.isArray(data.policies)) fail();
  const target = data.accounts.find(row => row.id === id && row.manageable);
  const policy = data.policies.find(row => row.id === id);
  if (!target || !policy) fail();
  const baseline = parseAccountPolicies({ policies: [policy], readOnly: true })[0];
  const field = action.slice('account-policy-'.length);
  const window = Object.keys(baseline.windows)[0] || '';
  const values = field === 'concurrency'
    ? { mode: baseline.concurrency === null ? 'inherit' : baseline.concurrency === 0 ? 'unlimited' : 'limit', value: baseline.concurrency > 0 ? String(baseline.concurrency) : '' }
    : field === 'window' ? { window, value: String(baseline.windows[window] ?? 0) }
      : { value: field === 'alias' ? baseline.alias : field === 'models' ? baseline.models.join('\n') : String(baseline.cap) };
  return { target: { ...target }, baseline, field, values };
}

const number = (value, max, min = 0) => {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) fail();
  const parsed = Number(value.trim());
  if (!integer(parsed, max) || parsed < min) fail();
  return parsed;
};
const atWindow = (policy, key) => own(policy.windows, key) ? policy.windows[key] : 0;

export function accountPolicyRequest(draft) {
  const editor = draft.policyDraft, values = draft.values;
  if (!editor || !ACCOUNT_POLICY_ACTIONS.includes(draft.action) || draft.action !== 'account-policy-' + editor.field
    || !ID.test(editor.target?.id) || editor.target.id !== editor.baseline.id || !object(values)) fail();
  const field = editor.field;
  if (Object.keys(values).some(key => !ACCOUNT_POLICY_FORMS[field].fields.includes(key))) fail();
  let value, previous = editor.baseline[field];
  if (field === 'alias') {
    if (typeof values.value !== 'string') fail();
    value = name(values.value);
    if (Array.from(value).length > 64) fail();
  } else if (field === 'models') {
    if (typeof values.value !== 'string') fail();
    value = [...new Set(values.value.split(/\r?\n/).map(trim).filter(Boolean))];
    if (value.length > 4096) fail();
  } else if (field === 'cap') value = number(values.value, 99);
  else if (field === 'window') {
    if (typeof values.window !== 'string' || !trim(values.window)) fail();
    value = { name: trim(values.window).toLowerCase(), cap: number(values.value, 100) };
    previous = { name: value.name, cap: atWindow(editor.baseline, value.name) };
  } else if (field === 'concurrency') {
    if (!['inherit', 'unlimited', 'limit'].includes(values.mode)) fail();
    value = values.mode === 'inherit' ? null : values.mode === 'unlimited' ? 0 : number(values.value, 1000, 1);
  } else fail();
  const body = { account: editor.target.id, field, value }, intent = { action: draft.action, ...body };
  if (new TextEncoder().encode(JSON.stringify(body)).length > 32768) fail();
  return same(previous, value) ? { steps: [], intent } : { path: '/api/shared/accounts/policy', body, intent };
}

function matches(policy, intent) {
  return intent.field === 'window' ? atWindow(policy, intent.value.name) === intent.value.cap : same(policy[intent.field], intent.value);
}

export function accountPolicyResponse(data, intent) {
  if (!object(data) || data.applied !== true || data.field !== intent.field) fail();
  const policy = parseAccountPolicies({ readOnly: true, policies: [data.policy] })[0];
  if (policy.id !== intent.account || !matches(policy, intent)) fail();
  return policy;
}

export function accountPolicyReadback(intent, data) {
  if (!ACCOUNT_POLICY_ACTIONS.includes(intent?.action) || !Array.isArray(data?.policies)) fail();
  const policy = data.policies.find(row => row.id === intent.account);
  const note = '这是当前原生状态，不证明上一请求成功；不会自动重发。';
  if (!policy) return `稳定标识 ${intent.account} 已不在策略目录，不按同名账号替换。${note}`;
  return `当前“${ACCOUNT_POLICY_FORMS[intent.field].title}”${matches(policy, intent) ? '与本次意图一致' : '与本次意图不一致'}。${note}`;
}

export function accountPolicyConfirmation(draft) {
  const editor = draft.policyDraft;
  if (!editor || !ACCOUNT_POLICY_FORMS[editor.field]) fail();
  return `只保存服务器账号“${editor.target.alias || editor.target.user || editor.target.id}”的${ACCOUNT_POLICY_FORMS[editor.field].title}。其他策略、本机登录、调用密钥和代理保持；这不是多字段事务。`;
}
