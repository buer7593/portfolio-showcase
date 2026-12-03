const OPERATION = /^[a-zA-Z0-9_-]{16,80}$/;
const AGENTS = new Set(['codex', 'copilot']);
const ACCOUNT = /^(codex|copilot)\/[^\s/\\?#\u0000-\u001f]{1,160}$/;
const STATES = new Set(['waiting', 'done', 'failed', 'canceled']);
export const SIGNIN_ACTIONS = ['signin-start', 'signin-renew', 'signin-status', 'signin-callback', 'signin-cancel'];

export class SignInContractError extends Error {
  constructor() { super('授权响应或输入不符合受限契约'); this.code = 'SIGNIN_CONTRACT'; }
}
const fail = () => { throw new SignInContractError(); };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const short = x => typeof x === 'string' && x.length <= 512 && !/[\u0000-\u001f]/.test(x);
const unique = values => new Set(values).size === values.length;
const account = value => typeof value === 'string' && ACCOUNT.test(value);
const agent = value => typeof value === 'string' && AGENTS.has(value);
export const pendingSignIn = row => row?.state === 'waiting';

function parseRow(row) {
  if (!object(row) || typeof row.operation !== 'string' || !OPERATION.test(row.operation) || !agent(row.agent) || !STATES.has(row.state)
    || typeof row.account !== 'string' || (row.account && !account(row.account))
    || (row.account && !row.account.startsWith(row.agent + '/'))
    || typeof row.finishing !== 'boolean' || typeof row.callbackRejected !== 'boolean'
    || row.renewal !== Boolean(row.account) || !short(row.user) || !short(row.plan)) fail();
  return { operation: row.operation, account: row.account, agent: row.agent, state: row.state,
    finishing: row.finishing, callbackRejected: row.callbackRejected, renewal: row.renewal,
    user: row.user, plan: row.plan, ...(row.error ? { error: 'native_signin_failed' } : {}) };
}

export function parseSignInDirectory(data) {
  if (!object(data) || data.processLocal !== true || !Array.isArray(data.signins) || data.signins.length > 128
    || !Array.isArray(data.methods) || data.methods.length > 2) fail();
  const methods = data.methods.map(method => {
    const name = object(method) && typeof method.name === 'string' ? method.name : method?.agent === 'copilot' ? 'GitHub Copilot' : 'ChatGPT / Codex';
    if (!object(method) || !agent(method.agent) || !short(name)
      || typeof method.mode !== 'string' || !['remote-paste-callback', 'github-device-code'].includes(method.mode)
      || typeof method.available !== 'boolean' || (method.agent === 'codex' && method.mode !== 'remote-paste-callback')
      || (method.agent === 'copilot' && method.mode !== 'github-device-code')) fail();
    return { agent: method.agent, name, mode: method.mode, available: method.available };
  });
  if (!unique(methods.map(method => method.agent))) fail();
  const rows = data.signins.map(parseRow);
  if (!unique(rows.map(row => row.operation))) fail();
  if (data.renewableAccounts !== null && (!Array.isArray(data.renewableAccounts)
    || !data.renewableAccounts.every(account) || !unique(data.renewableAccounts))) fail();
  return { signins: rows, methods, available: methods.some(method => method.available) && data.renewableAccounts !== null,
    renewableAccounts: data.renewableAccounts === null ? null : [...data.renewableAccounts], processLocal: true };
}

function vendorLink(value) {
  if (typeof value !== 'string' || value.length > 12000 || /\s/.test(value)) fail();
  let url;
  try { url = new URL(value); } catch { fail(); }
  if (url.origin !== 'https://auth.openai.com' || url.pathname !== '/oauth/authorize' || url.username || url.password || url.hash) fail();
  if (url.searchParams.getAll('state').length !== 1 || !url.searchParams.get('state')
    || url.searchParams.getAll('redirect_uri').length !== 1) fail();
  const redirect = callbackAddress(url.searchParams.get('redirect_uri'));
  if (redirect.search) fail();
  return url;
}

function callbackAddress(value) {
  let url;
  try { url = new URL(value); } catch { fail(); }
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.hash || url.pathname !== '/auth/callback' || !url.port) fail();
  return url;
}

function deviceLink(value) {
  if (typeof value !== 'string' || value.length > 512 || /\s/.test(value)) fail();
  let url;
  try { url = new URL(value); } catch { fail(); }
  if (url.origin !== 'https://github.com' || url.pathname !== '/login/device'
    || url.username || url.password || url.search || url.hash) fail();
  return url;
}

export function parseSignInDetail(data, operation, reveal = true) {
  const row = parseRow(data);
  if (row.operation !== operation) fail();
  if (reveal && pendingSignIn(row) && !row.finishing && data.pasteCallback === true && typeof data.url === 'string') {
    row.url = vendorLink(data.url).href;
    row.pasteCallback = true;
  }
  if (reveal && pendingSignIn(row) && !row.finishing && row.agent === 'copilot'
    && typeof data.deviceURL === 'string' && typeof data.deviceCode === 'string') {
    row.deviceURL = deviceLink(data.deviceURL).href;
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.deviceCode)) fail();
    row.deviceCode = data.deviceCode;
  }
  return row;
}

export function signInStateText(row) {
  if (row.state === 'done') return '原生已完成';
  if (row.state === 'canceled') return '已取消';
  if (row.state === 'failed') return '原生授权失败';
  if (row.finishing) return '原生正在核对回调（不是已完成）';
  return row.callbackRejected ? '回调未通过，仍在等待' : '等待用户授权';
}

export function signInEditor(action, id, directory, detail, newOperation) {
  if (!SIGNIN_ACTIONS.includes(action) || !directory) fail();
  if (action === 'signin-start' || action === 'signin-renew') {
    const target = action === 'signin-renew' ? id : '';
    const selectedAgent = action === 'signin-start' ? (agent(id) ? id : 'codex') : target.split('/')[0];
    const method = directory.methods.find(item => item.agent === selectedAgent);
    if (!directory.available || !method?.available || directory.signins.some(pendingSignIn)
      || typeof newOperation !== 'string' || !OPERATION.test(newOperation)) fail();
    if (target && !directory.renewableAccounts?.includes(target)) fail();
    if (action === 'signin-renew' && !target) fail();
    return { operation: newOperation, account: target, agent: selectedAgent, mode: method.mode, values: {} };
  }
  if (!detail || detail.operation !== id) fail();
  if (action !== 'signin-status' && !pendingSignIn(detail)) fail();
  if (action === 'signin-callback' && (detail.agent !== 'codex' || detail.finishing || !detail.url || !detail.pasteCallback)) fail();
  return { operation: id, account: detail.account, agent: detail.agent, mode: detail.agent === 'copilot' ? 'github-device-code' : 'remote-paste-callback', detail, values: action === 'signin-callback' ? { callbackURL: '' } : {} };
}

export function signInRequest(draft) {
  const { action, signinDraft: flow, values } = draft;
  if (!flow || !OPERATION.test(flow.operation) || !SIGNIN_ACTIONS.includes(action) || action === 'signin-status') fail();
  const intent = { action, operation: flow.operation, account: flow.account };
  if (action === 'signin-start' || action === 'signin-renew') {
    if (!agent(flow.agent)) fail();
    return { path: '/api/shared/signins', body: { operation: flow.operation, agent: flow.agent, ...(flow.account ? { account: flow.account } : {}) }, intent };
  }
  const base = `/api/shared/signins/${flow.operation}`;
  if (action === 'signin-cancel') return { path: base + '/cancel', body: {}, intent };
  if (action !== 'signin-callback' || flow.agent !== 'codex' || typeof values.callbackURL !== 'string') fail();
  const raw = values.callbackURL.trim();
  if (raw.length > 16000 || /\s/.test(raw)) fail();
  const callback = callbackAddress(raw), link = vendorLink(flow.detail?.url);
  const redirect = callbackAddress(link.searchParams.get('redirect_uri'));
  if (callback.port !== redirect.port || callback.pathname !== redirect.pathname || callback.searchParams.has('error')
    || callback.searchParams.getAll('state').length !== 1 || callback.searchParams.get('state') !== link.searchParams.get('state')
    || callback.searchParams.getAll('code').length !== 1 || !callback.searchParams.get('code')) fail();
  // Callback secrets exist only in this one request body, never in the intent
  // retained for uncertain-result reconciliation.
  return { path: base + '/callback', body: { url: raw }, intent };
}

export function signInReadback(intent, directory) {
  const row = directory?.signins.find(row => row.operation === intent.operation);
  if (!row) return '本进程的操作目录中没有此标识；可能已重启或请求未受理，不能据此判断账号未写入。请核对账号目录，不会重发授权或回调。';
  if (row.account !== intent.account) return '操作标识对应的账号不一致，请停止该操作并核对服务器。';
  return `当前原生操作状态：${signInStateText(row)}。${row.state === 'done' ? '请核对账号目录；这不是上一请求应答已送达的证明。' : '接口受理不代表账号授权完成。'}`;
}
