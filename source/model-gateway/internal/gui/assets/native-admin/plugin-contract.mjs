import { parseRuntimeData } from './runtime-contract.mjs';

export class PluginContractError extends Error {
  constructor(code = 'PLUGIN_INVALID') {
    super('原生插件目录或输入不符合安全契约。');
    this.name = 'PluginContractError';
    this.code = code;
  }
}

const PUBLIC_SPEC = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9][a-zA-Z0-9._+-]*)?$|^github:[a-zA-Z0-9][a-zA-Z0-9_-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*(?:#[a-zA-Z0-9][a-zA-Z0-9._\/-]*)?$/;
const text = (value) => typeof value === 'string' ? value : '';
export const PLUGIN_PACKAGE_ACTIONS = Object.freeze(['plugin-create', 'plugin-remove', 'plugin-upgrade']);
const PACKAGE_OP = Object.freeze({ 'plugin-create': 'add', 'plugin-remove': 'remove', 'plugin-upgrade': 'upgrade' });
const npmName = spec => spec.replace(/@[^/]*$/u, '');
const operationID = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/u.test(value);
const operationStates = ['queued', 'running', 'succeeded', 'uncertain'];
const operationCodes = ['', 'server_restarted', 'admission_not_confirmed', 'journal_unavailable', 'native_operation_needs_readback'];

export function parsePluginOperation(value, intent = null) {
  const job = value?.operation ?? value;
  if (!job || !operationID(job.id) || !Object.values(PACKAGE_OP).includes(job.action)
    || typeof job.spec !== 'string' || !PUBLIC_SPEC.test(job.spec) || job.spec.trim() !== job.spec
    || !operationStates.includes(job.state) || !operationCodes.includes(job.code ?? '')
    || !['createdAt', 'updatedAt'].every(key => typeof job[key] === 'string' && Number.isFinite(Date.parse(job[key])))
    || (job.acknowledged !== undefined && typeof job.acknowledged !== 'boolean')
    || (intent && (job.id !== intent.operation || job.action !== PACKAGE_OP[intent.action] || job.spec !== intent.spec))) fail();
  return { id: job.id, action: job.action, spec: job.spec, state: job.state, code: job.code || '',
    createdAt: job.createdAt, updatedAt: job.updatedAt, acknowledged: job.acknowledged === true };
}

export function parsePluginOperations(value) {
  if (!Array.isArray(value?.operations) || value.operations.length > 256) fail();
  const jobs = value.operations.map(job => parsePluginOperation(job));
  if (new Set(jobs.map(job => job.id)).size !== jobs.length) fail();
  return jobs;
}

export function pluginOperationPath(id) {
  if (!operationID(id)) fail();
  return '/api/shared/plugins/operations?operation=' + id;
}

export function pluginOperationIntent(job) {
  job = parsePluginOperation(job);
  return { action: Object.keys(PACKAGE_OP).find(key => PACKAGE_OP[key] === job.action), spec: job.spec, operation: job.id };
}

export function pluginOperationText(job) {
  if (job.state === 'uncertain' && job.acknowledged) return '原生结果未确认';
  return ({ queued: '已排队', running: '后台执行中', succeeded: '原生操作已完成', uncertain: '结果不确定，需核对' })[job.state];
}

function fail() {
  throw new PluginContractError();
}

export function parsePluginData(data) {
  if (data?.kind !== 'plugin-data-v1') {
    if (data?.readOnly !== true || !Array.isArray(data?.plugins)) fail();
    for (const plugin of data.plugins) {
      if (!plugin || typeof plugin !== 'object' || Array.isArray(plugin)
        || typeof plugin.spec !== 'string' || typeof plugin.off !== 'boolean'
        || typeof plugin.optionsConfigured !== 'boolean'
        || (Object.hasOwn(plugin, 'sourceRedacted') && typeof plugin.sourceRedacted !== 'boolean')) fail();
    }
  }
  const parsed = data?.kind === 'plugin-data-v1' ? data : parseRuntimeData('plugins', data);
  for (const plugin of parsed.plugins) {
    if (typeof plugin.off !== 'boolean' || typeof plugin.optionsConfigured !== 'boolean'
      || typeof plugin.sourceRedacted !== 'boolean') fail();
  }
  return { kind: 'plugin-data-v1', plugins: parsed.plugins, operations: data.operations ? parsePluginOperations(data) : [] };
}

export function pluginRows(data) {
  return parsePluginData(data).plugins.map((plugin) => ({
    ...plugin,
    public: !plugin.sourceRedacted && PUBLIC_SPEC.test(plugin.spec),
  }));
}

export function pluginEditor(action, spec, data, operation = null) {
  if (PLUGIN_PACKAGE_ACTIONS.includes(action) && !operationID(operation)) fail();
  if (action === 'plugin-create') { pluginRows(data); return { plugin: { public: true, spec: '' }, values: { spec: '' }, operation }; }
  if (!['plugin-toggle', 'plugin-options', ...PLUGIN_PACKAGE_ACTIONS].includes(action)) fail();
  const row = pluginRows(data).find((item) => item.spec === spec);
  if (!row) fail();
  return {
    plugin: row,
    values: action === 'plugin-options' ? { options: '' } : {},
    ...(PLUGIN_PACKAGE_ACTIONS.includes(action) ? { operation } : {}),
  };
}

function parseObjectLiteral(raw) {
  if (typeof raw !== 'string' || !raw.trim()) fail();
  let value;
  try { value = JSON.parse(raw); } catch { fail(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
  return value;
}

export function pluginRequest(draft) {
  if (PLUGIN_PACKAGE_ACTIONS.includes(draft.action)) {
    const spec = draft.action === 'plugin-create' ? text(draft.values?.spec) : draft.pluginDraft?.plugin?.spec;
    if (typeof spec !== 'string' || spec.trim() !== spec || spec.length > 512 || !PUBLIC_SPEC.test(spec)
      || !operationID(draft.pluginDraft?.operation)
      || (draft.action !== 'plugin-create' && !draft.pluginDraft?.plugin?.public)
      || (draft.action === 'plugin-create' && spec.startsWith('github:'))) fail();
    return { path: '/api/shared/plugins/lifecycle',
      body: { action: PACKAGE_OP[draft.action], spec, confirmed: true, operation: draft.pluginDraft.operation },
      intent: { action: draft.action, spec, operation: draft.pluginDraft.operation } };
  }
  const plugin = draft.pluginDraft?.plugin;
  if (!plugin || !plugin.public || !PUBLIC_SPEC.test(plugin.spec)) fail();
  if (draft.action === 'plugin-toggle') {
    if (typeof draft.desiredOff !== 'boolean') fail();
    return {
      path: '/api/shared/plugins/manage',
      body: { action: 'off', spec: plugin.spec, off: draft.desiredOff },
      intent: { action: draft.action, spec: plugin.spec, off: draft.desiredOff },
    };
  }
  if (draft.action === 'plugin-options') {
    const options = text(draft.values.options);
    parseObjectLiteral(options);
    const rawBody = `{"action":"options","spec":${JSON.stringify(plugin.spec)},"options":${options}}`;
    return {
      path: '/api/shared/plugins/manage',
      body: rawBody,
      rawBody,
      intent: { action: draft.action, spec: plugin.spec },
    };
  }
  fail();
}

export function pluginReadback(intent, data) {
  const row = pluginRows(data).find((item) => item.spec === intent?.spec
    || (['plugin-create', 'plugin-upgrade'].includes(intent?.action) && !item.sourceRedacted
      && !item.spec.startsWith('github:') && npmName(item.spec) === npmName(intent.spec)));
  if (!row) return '当前原生读回已不存在该插件；这不证明上一次请求成功。';
  if (intent.action === 'plugin-toggle') {
    return `当前读回状态：${row.off ? '停用' : '启用'}；${row.off === intent.off ? '与本次目标一致' : '与本次目标不一致'}。这不证明上一次请求成功。`;
  }
  return `当前读回已找到 ${row.spec}；选项正文不回显，仅确认原生目录仍可读取。这不证明上一次请求成功。`;
}

export function pluginResponse(intent, data) {
  if (PLUGIN_PACKAGE_ACTIONS.includes(intent?.action)) {
    try {
      if (data?.accepted !== true) fail();
      return parsePluginOperation(data, intent);
    } catch { throw Object.assign(new PluginContractError('PLUGIN_RESULT_UNKNOWN'), { writeMayHaveApplied: true }); }
  }
}

