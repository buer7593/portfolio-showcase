// Native provider settings only. Credentials, account maps, headers, proxy and
// local-agent options are deliberately absent, including from unknown readback.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = o => o !== null && typeof o === 'object' && !Array.isArray(o)
  && [Object.prototype, null].includes(Object.getPrototypeOf(o));
export class ProviderConfigurationError extends Error {
  constructor(code = 'INVALID_PROVIDER_CONFIGURATION') {
    super('供应商配置不符合原生契约；没有发送变更。');
    this.code = code;
  }
}
const fail = () => { throw new ProviderConfigurationError(); };
const bools = [['false', '关闭'], ['true', '开启']];
const field = (id, label, group, type = 'text', extra = {}) => ({ id, label, group, type, ...extra });
export const PROVIDER_CONFIGURATION_FIELDS = Object.freeze([
  field('name', '显示名称', '基础与协议', 'text', { required: true }),
  ...['chat', 'responses', 'anthropic', 'gemini', 'decide'].map((id, i) => field(id,
    ['Chat Completions 地址', 'Responses 地址', 'Anthropic 地址', 'Gemini 地址', 'Decision 地址'][i], '基础与协议', 'url',
    { hint: '完整 HTTP(S) 基础地址；不接受账号密码、查询参数或片段。留空仅清除此协议，至少保留一个原生接口。' })),
  field('baseAPI', '基础地址协议标记', '基础与协议', 'enum', { options: [['', '未指定'], ['chat', 'Chat Completions'], ['responses', 'Responses'], ['anthropic', 'Anthropic'], ['gemini', 'Gemini'], ['decide', 'Decision']] }),
  field('modelsURL', '模型目录地址', '目录与计价', 'url', { hint: '留空使用原生默认目录；保存不会主动刷新模型。' }),
  field('balanceURL', '余额查询地址', '目录与计价', 'url', { hint: '留空恢复默认；本页不查询余额，不编辑余额令牌。' }),
  field('balancePath', '余额数值路径', '目录与计价'),
  field('balanceMethod', '余额查询方法', '目录与计价', 'enum', {options:[['','默认'],['GET','GET'],['POST','POST']]}),
  field('listOff', '不查询供应商模型列表', '目录与计价', 'bool'),
  field('priceRate', '原生价格倍率', '目录与计价', 'number', { max: 1000, hint: '0 为原生标价，并非免费；0–1000，最多三位小数。' }),
  field('unlisted', '仅通过路由组提供模型', '目录与计价', 'bool'),
  field('fallback', '失败后的后备模型', '账号调度', 'list', { hint: '每行一个 provider/model 或 group/id，按顺序尝试；留空清空。不会切换本机 CLI。' }),
  field('routing', '账号调度策略', '账号调度', 'enum', { options: [['', '原生默认'], ['order', '顺序'], ['rotate', '轮换'], ['usage', '最少使用'], ['pace', '用量节奏'], ['weight', '权重'],['free','免费优先'],['fast','最快'],['drain','重置前用完']] }),
  field('affinity', '会话亲和', '账号调度', 'enum', { options: [['', '自动'], ['session', '会话'], ['turn', '单轮'], ['off', '关闭'], ['strict', '严格']] }),
  field('sink', '限流账号移到队尾', '账号调度', 'bool'),
  field('maxConcurrency', '每账号并发上限', '并发与排队', 'nullable', { max: 1000, hint: '留空跟随原生或插件；0 不限制；1–1000。每账号单独覆盖继续保留。' }),
  field('maxAccounts', '同时使用账号数', '并发与排队', 'nullable', {max:1000,hint:'留空跟随原生；0 不限制。'}),
  field('queueLimit', '排队请求上限', '并发与排队', 'integer', { max: 10000, hint: '0 不限制；最大 10000。' }),
  field('queueWait', '排队等待秒数', '并发与排队', 'integer', { max: 3600, hint: '0 不限制；最大 3600 秒。' }),
  field('maxRPM', '每账号每分钟请求上限', '并发与排队', 'integer', { max: 10000, hint: '0 不限制；最大 10000。' }),
  field('searches', '供应商自行联网搜索', '请求行为', 'bool'),
  field('unredacted', '不对该供应商脱敏', '请求行为', 'bool'),
  field('countFree', '按免费计算', '目录与计价', 'bool'),
  field('insecureTLS', '接受上游自签名证书', '请求行为', 'bool'),
  field('http1', '仅使用 HTTP/1.1', '请求行为', 'bool'),
  field('limitRestOff', '限流后不休息', '请求行为', 'bool'),
  field('passErrors', '直接传递上游错误', '请求行为', 'bool'),
  field('imageFilesOff', '图片始终内联发送', '请求行为', 'bool'),
  field('pinUpstream', 'Cline 固定上游', '请求行为', 'bool'),
  field('nativeCompaction', '原生压缩协议', '请求行为', 'bool', { hint: '仅原生支持的 Responses / 订阅协议可开启；保存不发送压缩请求。' }),
  field('passUserAgent', '保留调用方 User-Agent', '请求行为', 'bool'),
  field('authHeader', 'Anthropic 鉴权头形式', '请求行为', 'enum', { options: [['', '原生默认'], ['x-api-key', 'x-api-key'], ['bearer', 'Bearer']] }),
  field('replyHeaders','传递上游响应头','请求行为','headers'),
  field('passHeaders','传递调用方请求头','请求行为','headers'),
].map(f => Object.freeze({ ...f, ...(f.type === 'bool' ? { options: bools } : {}) })));
const definitions = new Map(PROVIDER_CONFIGURATION_FIELDS.map(f => [f.id, f]));
export const PROVIDER_CONFIGURATION_INPUTS = Object.freeze([...definitions.keys()]);
const endpoints = ['chat', 'responses', 'anthropic', 'gemini', 'decide'];
const accountFields = new Set(['fallback', 'routing', 'affinity', 'sink', 'maxConcurrency', 'maxAccounts', 'queueLimit', 'queueWait', 'maxRPM', 'unlisted', 'pinUpstream', 'nativeCompaction', 'unredacted', 'countFree']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function safeProviderEndpoint(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    if (value.length > 2048 || /[\s\x00-\x1f\x7f\\]/.test(value)) return '';
    const u = new URL(value);
    return ['http:', 'https:'].includes(u.protocol) && u.host && !u.username && !u.password
      && !u.search && !u.hash && !/[?#]/.test(value) ? value : '';
  } catch { return ''; }
}

function validate(field, value) {
  if (field.type === 'nullable' && value === null) return null;
  if (field.type === 'bool') { if (typeof value !== 'boolean') fail(); return value; }
  if (['nullable', 'integer', 'number'].includes(field.type)) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > field.max
      || (field.type !== 'number' && !Number.isSafeInteger(value))
      || (field.type === 'number' && Math.abs(value * 1000 - Math.round(value * 1000)) > 1e-6)) fail();
    return value;
  }
  if (field.type === 'list') {
    if (!Array.isArray(value) || value.length > 1000 || new Set(value).size !== value.length
      || value.some(v => typeof v !== 'string' || v.length > 300 || !/^[^\s/?#]+\/.+/.test(v) || /[\s\x00-\x1f\x7f]/.test(v))) fail();
    return [...value];
  }
  if(field.type==='headers'){if(!Array.isArray(value)||value.length>100||value.some(v=>typeof v!=='string'||!/^[-!#$%&'*+.^_`|~a-zA-Z0-9]+$/.test(v)))fail();return [...value];}
  if (typeof value !== 'string' || value.length > (field.id === 'name' ? 120 : 2048) || /[\x00-\x1f\x7f]/.test(value)) fail();
  if (field.required && !value.trim()) fail();
  if (field.type === 'enum' && !field.options.some(([v]) => v === value)) fail();
  if (field.type === 'url' && value && !safeProviderEndpoint(value)) fail();
  return value;
}

// The full native JSON shape is required before omissions mean native defaults.
// A small/old provider response stays usable for the existing name/model editor.
export function providerConfiguration(raw) {
  if (own(raw, 'configuration')) {
    const c = raw.configuration;
    if (c === null) return null;
    if (!plain(c) || c.schema !== 1 || !['custom', 'preset', 'account', 'vertex'].includes(c.kind)
      || !plain(c.values) || !Array.isArray(c.locked) || typeof c.carriesCompaction !== 'boolean') fail();
    const values = {};
    for (const [key, v] of Object.entries(c.values)) {
      if (!definitions.has(key)) fail();
      values[key] = validate(definitions.get(key), v);
    }
    if (new Set(c.locked).size !== c.locked.length || c.locked.some(k => !definitions.has(k) || own(values, k))) fail();
    return { schema: 1, kind: c.kind, values, locked: [...c.locked], carriesCompaction: c.carriesCompaction };
  }
  if (!['fallback', 'routing', 'affinity', 'maxConcurrency', 'searches', 'nativeCompaction', 'authHeader'].every(k => own(raw, k))) return null;
  const kind = raw.account ? 'account' : raw.vertex ? 'vertex' : raw.preset ? 'preset' : 'custom';
  const values = {}, locked = [];
  for (const f of PROVIDER_CONFIGURATION_FIELDS) {
    if (raw.sharedProtected?.includes(f.id)) { locked.push(f.id); continue; }
    if ((['insecureTLS','http1'].includes(f.id)&&!raw.takesInsecureTLS)||(f.id==='passErrors'&&!raw.takesPassErrors)||(f.id==='listOff'&&!raw.takesListOff)||(f.id==='imageFilesOff'&&!raw.takesImageFiles))continue;
    if ((kind === 'account' && !accountFields.has(f.id))
      || (kind === 'vertex' && [...endpoints, 'baseAPI', 'authHeader'].includes(f.id))
      || (kind === 'preset' && ['baseAPI', 'modelsURL', 'balanceURL', 'balancePath'].includes(f.id))
      || (f.id === 'pinUpstream' && !raw.cline) || (f.id === 'passUserAgent' && raw.ownClient)) continue;
    const value = raw[f.id] === undefined ? f.type === 'bool' ? false : ['list','headers'].includes(f.type) ? []
      : f.type==='nullable'?null:['number', 'integer'].includes(f.type) ? 0 : '' : raw[f.id];
    try { values[f.id] = validate(f, value); } catch { locked.push(f.id); }
  }
  return { schema: 1, kind, values, locked, carriesCompaction: raw.carriesCompaction === true };
}

export function providerConfigurationEditor(provider) {
  const config = provider.configuration;
  if (!config || Object.keys(config.values).length === 0) fail();
  return Object.fromEntries(Object.entries(config.values).map(([k, v]) => [k,
    Array.isArray(v) ? v.join('\n') : v === null ? '' : String(v)]));
}

export function providerConfigurationRequest(provider, values) {
  const c = provider.configuration;
  if (!c || !plain(values) || Object.keys(values).some(k => !own(c.values, k))) fail();
  const patch = {};
  for (const [key, before] of Object.entries(c.values)) {
    const f = definitions.get(key), input = values[key];
    if (typeof input !== 'string') fail();
    const text = input.trim();
    let value = text;
    if (f.type === 'bool') { if (!['true', 'false'].includes(text)) fail(); value = text === 'true'; }
    else if (['list','headers'].includes(f.type)) value = text.split(f.type==='headers'?/[\r\n,]+/:/\r?\n/).map(v => v.trim()).filter(Boolean);
    else if (['nullable', 'integer', 'number'].includes(f.type)) {
      if (f.type === 'nullable' && text === '') value = null;
      else { if (!/^\d+(?:\.\d+)?$/.test(text)) fail(); value = Number(text); }
    }
    validate(f, value);
    if (!same(before, value)) patch[key] = value;
  }
  const effective = { ...c.values, ...patch };
  if (patch.nativeCompaction === true && !c.carriesCompaction) fail();
  if (endpoints.some(k => own(patch, k)) && !endpoints.some(k => effective[k])
    && !endpoints.some(k => c.locked.includes(k))) fail();
  if (effective.baseAPI && (own(patch, 'baseAPI') || own(patch, effective.baseAPI))
    && !effective[effective.baseAPI] && !c.locked.includes(effective.baseAPI)) fail();
  return { patch, changed: Object.keys(patch).length > 0 };
}

export function providerConfigurationReadback(config, patch) {
  if (!config || !plain(patch) || Object.keys(patch).some(k => !definitions.has(k))) fail();
  const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, own(config.values, k) && same(config.values[k], v)]));
  return { fields, state: Object.values(fields).every(Boolean) ? 'matches' : 'differs',
    description: Object.entries(fields).map(([k, ok]) => `${definitions.get(k).label}：${ok ? '一致' : '不一致或未能读取'}`).join('；') || '未请求字段变更。' };
}
