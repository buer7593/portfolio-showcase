export class PluginAuthContractError extends Error {
  constructor(code = 'PLUGIN_AUTH_INVALID') {
    super('插件授权响应或输入不符合安全契约。');
    this.name = 'PluginAuthContractError';
    this.code = code;
  }
}

const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/u.test(value);
const providerID = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(value);
const text = value => typeof value === 'string' ? value : '';
const states = ['running', 'installing', 'waiting', 'succeeded', 'failed', 'canceled', 'uncertain'];
const stageStates = ['pending_review', 'approved_for_manual_install'];

function fail(code = 'PLUGIN_AUTH_INVALID') { throw new PluginAuthContractError(code); }

function operation(value) {
  if (!value || !id(value.operation) || !providerID(value.provider) || !Number.isInteger(value.method) || value.method < 0
    || !states.includes(value.state) || !['createdAt', 'updatedAt'].every(key => typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key])))
    || (value.code !== undefined && typeof value.code !== 'string') || (value.acknowledged !== undefined && typeof value.acknowledged !== 'boolean')) fail();
  return { operation: value.operation, provider: value.provider, method: value.method, state: value.state,
    code: value.code || '', acknowledged: value.acknowledged === true, createdAt: value.createdAt, updatedAt: value.updatedAt };
}

export function parsePluginAuthData(data) {
  if (!Array.isArray(data?.providers) || data.providers.length > 256 || !Array.isArray(data.operations) || data.operations.length > 256) fail();
  const providers = data.providers.map(provider => {
    if (!provider || !providerID(provider.id) || typeof provider.name !== 'string' || !Array.isArray(provider.methods) || provider.methods.length > 64) fail();
    const methods = provider.methods.map(method => {
      if (!method || !Number.isInteger(method.index) || method.index < 0 || !['api', 'oauth'].includes(method.type)
        || typeof method.label !== 'string' || (method.placeholder !== undefined && typeof method.placeholder !== 'string')) fail();
      return { index: method.index, type: method.type, label: method.label, placeholder: method.placeholder || '' };
    });
    return { id: provider.id, name: provider.name, methods };
  });
  const operations = data.operations.map(operation);
  if (new Set(operations.map(row => row.operation)).size !== operations.length) fail();
  return { providers, operations };
}

export function parsePluginStages(data) {
  if (!Array.isArray(data?.stages) || data.stages.length > 256 || data.formalInstall !== false) fail();
  const stages = data.stages.map(stage => {
    if (!stage || !id(stage.operation) || typeof stage.spec !== 'string' || !stage.spec.startsWith('github:')
      || !stageStates.includes(stage.state) || !Number.isInteger(stage.files) || stage.files < 1
      || !['createdAt', 'updatedAt'].every(key => typeof stage[key] === 'string' && Number.isFinite(Date.parse(stage[key])))) fail();
    return { operation: stage.operation, spec: stage.spec, state: stage.state, package: text(stage.package), commit: text(stage.commit), files: stage.files,
      createdAt: stage.createdAt, updatedAt: stage.updatedAt };
  });
  if (new Set(stages.map(row => row.operation)).size !== stages.length) fail();
  return { stages, formalInstall: false };
}

export function pluginAuthEditor(action, source, operationID = null) {
  if (!['plugin-auth-start', 'plugin-auth-callback', 'plugin-auth-cancel', 'plugin-auth-acknowledge'].includes(action)) fail();
  if (action === 'plugin-auth-start') {
    if (!source || !providerID(source.provider) || !Number.isInteger(source.method) || !id(operationID)) fail();
    return { operation: operationID, provider: source.provider, method: source.method, type: source.type, values: { key: '', inputs: '{}', url: '' } };
  }
  const row = source && operation(source);
  return { operation: row.operation, provider: row.provider, method: row.method, values: { key: '', inputs: '{}', url: '' } };
}

export function pluginAuthRequest(draft) {
  const auth = draft?.authDraft;
  if (!auth || !id(auth.operation) || !providerID(auth.provider) || !Number.isInteger(auth.method)) fail();
  if (draft.action === 'plugin-auth-start') {
    let inputs = {};
    try { inputs = JSON.parse(text(draft.values?.inputs) || '{}'); } catch { fail('PLUGIN_AUTH_INPUTS'); }
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) fail('PLUGIN_AUTH_INPUTS');
    for (const [key, value] of Object.entries(inputs)) if (!/^[a-zA-Z0-9_-]{1,80}$/u.test(key) || typeof value !== 'string' || value.length > 8192) fail('PLUGIN_AUTH_INPUTS');
    return { path: '/api/shared/plugin-auth/start', body: { operation: auth.operation, provider: auth.provider, method: auth.method, inputs, key: text(draft.values?.key), confirmed: true },
      intent: { action: draft.action, operation: auth.operation, provider: auth.provider, method: auth.method } };
  }
  if (draft.action === 'plugin-auth-callback') {
    const url = text(draft.values?.url);
    if (!url || url.length > 8192 || /[\r\n]/u.test(url)) fail('PLUGIN_AUTH_CALLBACK');
    return { path: `/api/shared/plugin-auth/${auth.operation}/callback`, body: { url }, intent: { action: draft.action, operation: auth.operation } };
  }
  if (draft.action === 'plugin-auth-cancel') return { path: `/api/shared/plugin-auth/${auth.operation}/cancel`, body: {}, intent: { action: draft.action, operation: auth.operation } };
  if (draft.action === 'plugin-auth-acknowledge') return { path: `/api/shared/plugin-auth/${auth.operation}/acknowledge`, body: { confirmed: true }, intent: { action: draft.action, operation: auth.operation } };
  fail();
}

export function pluginAuthResponse(data, intent) {
  const value = data?.authorization ?? data;
  if (data?.accepted === false || !value || value.operation !== intent.operation) fail('PLUGIN_AUTH_RESULT_UNKNOWN');
  return operation(value);
}

export function pluginAuthText(row) {
  row = operation(row);
  if (row.state === 'uncertain' && row.acknowledged) return '结果未确认';
  return ({ running: '正在授权', installing: '准备授权', waiting: '等待厂商页面', succeeded: '授权已完成', failed: '授权失败', canceled: '已取消', uncertain: '结果不确定，需核对' })[row.state];
}

export function pluginStageRequest(spec, operationID) {
  if (typeof spec !== 'string' || !/^github:[A-Za-z0-9][A-Za-z0-9_-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(?:#[A-Za-z0-9][A-Za-z0-9._\/-]*)?$/u.test(spec) || !id(operationID)) fail();
  return { path: '/api/shared/plugins/stage', body: { operation: operationID, spec, confirmed: true }, intent: { operation: operationID, spec } };
}

export function pluginStageAcknowledge(operationID) {
  if (!id(operationID)) fail();
  return { path: '/api/shared/plugins/stages/acknowledge', body: { operation: operationID, confirmed: true }, intent: { operation: operationID } };
}
