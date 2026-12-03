import { NativeClient } from './native-client.mjs';
import { parseRuntimeData, runtimeTable } from './runtime-contract.mjs';
import { RoutingValidationError, parseRoutingData, newRoutingDraft, routingRequest, routingReadback, routeRows, routingShareResponse, routingImportResponse } from './routing-contract.mjs';
import { routingFormValues, mountRoutingForm } from './routing-form.mjs';
import { CallerContractError, CALLER_GROUP_ACTIONS, callerPageData, callerTableRows, callerChoices, callerMCPChoices, callerEditor, callerRequest, callerReadback } from './caller-contract.mjs';
import { ProviderContractError, PROVIDER_EDIT_ACTIONS, providerPageData, providerEditor, providerRequest, providerReadback } from './provider-contract.mjs';
import { GatewayContractError, parseGatewayDirectory } from './gateway-contract.mjs';
import { SignInContractError, SIGNIN_ACTIONS, parseSignInDirectory, parseSignInDetail, pendingSignIn, signInStateText, signInEditor, signInRequest, signInReadback } from './signin-contract.mjs';
import { AccountContractError, ACCOUNT_ACTIONS, accountEditor, accountRequest, accountResponse, accountReadback, accountStateText, accountConfirmation } from './account-contract.mjs';
import { QuotaContractError, quotaEditor, quotaRequest, quotaResponse, quotaReadback, quotaConfirmation } from './quota-contract.mjs';
import { UsageContractError, USAGE_PERIODS, usagePeriod, usagePath, parseUsageData, usageTables } from './usage-contract.mjs';
import { UsageRequestsError, USAGE_MODES, summaryUsageMode, usageModeCapability, usageFilters, usageRequestsQuery, parseUsageRequests, parseUsageHeatmap } from './usage-requests-contract.mjs';
import { mountUsageTools, renderUsageRequests, renderUsageHeatmap } from './usage-requests-ui.mjs';
import { ProviderConfigurationError, PROVIDER_CONFIGURATION_FIELDS, PROVIDER_CONFIGURATION_INPUTS } from './provider-configuration.mjs';
import { ModelSettingsError, MODEL_SETTINGS_ACTIONS, modelAPIChoices } from './model-settings.mjs';
import { ProviderSensitiveError, PROVIDER_SENSITIVE_FIELDS, PROVIDER_SENSITIVE_INPUTS, providerSensitiveEditor, providerSensitiveRequest, providerSensitiveResponse, providerSensitiveReadback } from './provider-sensitive.mjs';
import { AccountPolicyError, ACCOUNT_POLICY_FORMS, ACCOUNT_POLICY_ACTIONS, accountPolicyDirectory, accountPolicyEditor, accountPolicyRequest, accountPolicyResponse, accountPolicyReadback, accountPolicyConfirmation } from './account-policy-contract.mjs';
import { PluginContractError, PLUGIN_PACKAGE_ACTIONS, parsePluginData, parsePluginOperation, parsePluginOperations, pluginOperationPath, pluginOperationIntent, pluginOperationText, pluginEditor, pluginRequest, pluginResponse, pluginReadback, pluginRows } from './plugin-contract.mjs';
import { parsePluginAuthData, parsePluginStages, pluginAuthText } from './plugin-auth-contract.mjs';

import { DESKTOP_NAV, navPage, desktopPresentation } from './desktop-layout.mjs';

const PAGES = Object.freeze({
  overview: { title: '总览', description: '汇总服务器供应商、模型、路由、密钥与近期用量；数据来自当前原生服务，不使用示例值。', capability: 'providers', path: '/api/providers' },
  agents: { title: 'Agent', pending: '在客户端管理 Agent' },
  sessions: { title: '会话', pending: '在客户端管理会话' },
  library: { title: '资源库', pending: '在客户端管理资源' },
  servers: { title: '服务器', pending: '管理服务器连接' },
  settings: { title: '设置', pending: '显示设置与服务器信息' },
  providers: { title: '供应商管理', description: '管理原生协议、目录、调度、并发与价格。仅提交实际改动，账号、密钥、代理和隐藏配置保留。', capability: 'providers', path: '/api/providers' },
  callers: { title: 'API 密钥', description: '按供应商与模型范围管理网关调用密钥；正文默认隐藏，仅在明确确认后临时提供。', capability: 'caller-keys', path: '/api/caller-keys' },
  models: { title: '模型管理', description: '管理原生模型选用、名称、推理/图片、上下文、输出/压缩、协议、归并、生成类型和计价；不发送推理请求。', capability: 'models', path: '/api/providers' },
  accounts: { title: '账号与授权', description: '读取原生账号；明确确认后才开始原生供应商授权，不复制本机登录或代理配置。', capability: 'accounts-read', path: '/api/shared/accounts', readOnly: true },
  routing: { title: '路由管理', description: '直接管理原生路由组；区分自定义启停与自动发现组的隐藏/恢复。', capability: 'routing-groups', path: '/api/groups' },
  quotas: { title: '额度读数', description: '展示原生最后一次读数及读取时间；不会自动对外刷新额度。', capability: 'quotas-read', path: '/api/shared/quotas', readOnly: true },
  usage: { title: '调用统计', description: '按原生周期读取模型、账号、调用密钥和时间序列聚合，不读取会话正文。', capability: 'usage-read', path: '/api/shared/usage?period=30d', readOnly: true },
  plugins: { title: '插件目录', description: '管理原生公共插件、启停和选项；包操作单独确认，不迁移供应商账号。私有来源和插件授权保持只读。', capability: 'plugins-read', path: '/api/shared/plugins' },
});

const ACTIONS = Object.freeze({
  ...Object.fromEntries(Object.entries(ACCOUNT_POLICY_FORMS).map(([field, form]) => ['account-policy-' + field, { page: 'accounts', ...form }])),
  'quota-refresh': { page: 'quotas', fields: [], title: '确认查询服务器账号额度' },
  'provider-create': { page: 'providers', fields: ['id', 'name', 'chat', 'models', 'key'], title: '新建供应商' },
  'provider-details': { page: 'providers', fields: [], title: '供应商详情（安全只读）', readOnly: true },
  'signin-start': { page: 'accounts', fields: [], title: '确认新增原生账号' },
  'signin-renew': { page: 'accounts', fields: [], title: '确认原生账号续授权' },
  'signin-status': { page: 'accounts', fields: [], title: '原生授权操作详情', readOnly: true },
  'signin-callback': { page: 'accounts', fields: ['callbackURL'], title: '提交厂商回调地址' },
  'signin-cancel': { page: 'accounts', fields: [], title: '确认取消授权操作' },
  'account-on': { page: 'accounts', fields: [], title: '确认启用服务器账号' },
  'account-off': { page: 'accounts', fields: [], title: '确认停用服务器账号' },
  'account-forget': { page: 'accounts', fields: [], title: '确认移除服务器账号' },
  'account-arrange': { page: 'accounts', fields: ['order'], title: '服务器 Codex 账号顺序' },
  'provider-edit': { page: 'providers', fields: ['name'], title: '编辑供应商名称' },
  'provider-configure': { page: 'providers', fields: PROVIDER_CONFIGURATION_INPUTS, title: '编辑供应商配置' },
  'provider-sensitive': { page: 'providers', fields: PROVIDER_SENSITIVE_INPUTS, title: '供应商敏感配置（独立确认）' },
  'provider-model-name': { page: 'models', fields: ['modelName'], title: '编辑模型名称' },
  'provider-model-efforts': { page: 'models', fields: ['efforts'], title: '编辑推理级别' },
  'provider-model-images': { page: 'models', fields: ['images'], title: '编辑图片能力' },
  'provider-model-selection': { page: 'models', fields: ['mode', 'models'], title: '供应商模型选用' },
  'provider-model-context': { page: 'models', fields: ['context'], title: '模型上下文' },
  'provider-model-price': { page: 'models', fields: ['priceMode', 'input', 'output', 'cache_read', 'cache_write', 'cache_write_1h', 'tiers'], title: '模型计价' },
  'provider-model-advanced': { page: 'models', fields: ['output', 'compact', 'api', 'same', 'kind', 'reasonless'], title: '模型限制与协议' },
  'provider-model-defaults': { page: 'models', fields: ['context', 'output', 'compact'], title: '供应商默认模型限制' },
  'provider-toggle': { page: 'providers', fields: [], title: '确认供应商启停' },
  'provider-delete': { page: 'providers', fields: [], title: '确认删除供应商' },
  'plugin-toggle': { page: 'plugins', fields: [], title: '确认插件启停' },
  'plugin-options': { page: 'plugins', fields: ['options'], title: '替换插件选项' },
  'plugin-create': { page: 'plugins', fields: ['spec'], title: '确认安装 npm 插件' },
  'plugin-remove': { page: 'plugins', fields: [], title: '确认移除插件包' },
  'plugin-upgrade': { page: 'plugins', fields: [], title: '确认更新插件包' },
  'plugin-operation': { page: 'plugins', fields: [], title: '插件后台操作', readOnly: true },
  'caller-create': { page: 'callers', fields: ['name', 'secret'], title: '新建调用密钥' },
  'caller-rename': { page: 'callers', fields: ['name'], title: '重命名调用密钥' },
  'caller-toggle': { page: 'callers', fields: [], title: '确认调用密钥启停' },
  'caller-delete': { page: 'callers', fields: [], title: '确认删除调用密钥' },
  'caller-scopes': { page: 'callers', fields: ['models', 'accounts'], title: '调用范围' },
  'caller-aliases': { page: 'callers', fields: ['aliases'], title: '模型名称' },
  'caller-access': { page: 'callers', fields: ['readOnly'], title: '只读权限' },
  'caller-concurrency': { page: 'callers', fields: ['maxConcurrency'], title: '同时请求上限' },
  'caller-tier': { page: 'callers', fields: ['serviceTier'], title: '服务层级' },
  'caller-mcp': { page: 'callers', fields: ['mcp'], title: 'MCP 范围' },
  'caller-quotas': { page: 'callers', fields: ['quotas'], title: '额度可见性' },
  'caller-rotate': { page: 'callers', fields: [], title: '确认轮换密钥' },
  'caller-copy': { page: 'callers', fields: [], title: '确认取出密钥' },
  'caller-limit': { page: 'callers', fields: ['period', 'days', 'hours', 'tokens', 'cost', 'cacheReads', 'models'], title: '编辑限额窗口' },
  'caller-limit-delete': { page: 'callers', fields: [], title: '确认移除限额窗口' },
  'caller-limit-reset': { page: 'callers', fields: [], title: '确认重置窗口用量' },
  'caller-move-up': { page: 'callers', fields: [], title: '上移调用密钥' },
  'caller-move-down': { page: 'callers', fields: [], title: '下移调用密钥' },
  'caller-group-create': { page: 'callers', fields: ['name', 'accounts'], title: '新建账号分组' },
  'caller-group-edit': { page: 'callers', fields: ['name', 'accounts'], title: '编辑账号分组' },
  'caller-group-delete': { page: 'callers', fields: [], title: '确认删除账号分组' },
  ...Object.fromEntries(['create', 'edit', 'copy', 'share', 'import', 'template', 'arrange', 'delete', 'hide', 'show', 'enable', 'disable'].map((action) => [`routing-${action}`, {
    page: 'routing', fields: action === 'copy' ? ['name'] : action === 'import' ? ['text'] : action === 'template' ? ['template', 'name'] : action === 'arrange' ? ['order'] : ['create', 'edit'].includes(action) ? ['id', 'name', 'members', 'routing', 'advanced', 'routeForm'] : [],
    title: ({ create: '新建原生路由组', edit: '编辑原生路由组', copy: '确认复制路由组', share: '生成原生分享文本', import: '导入原生分享文本', template: '从原生模板创建', arrange: '调整完整路由顺序', delete: '确认删除自定义组', hide: '确认隐藏自动发现组', show: '确认恢复自动发现组', enable: '确认启用路由组', disable: '确认停用路由组' })[action],
  }])),
});

const LOCKED_STATUSES = new Set(['submitting', 'uncertain', 'reconciling', 'readback-error', 'readback', 'package-uncertain', 'package-unrecorded', 'package-acknowledging']);
const text = (value) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
const validRevision = (revision) => typeof revision === 'string' && revision.length > 0;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function invalidResponse() {
  return Object.assign(new Error('原生响应结构不可用'), { code: 'INVALID_RESPONSE', writeMayHaveApplied: false });
}

function errorInfo(error, read = false) {
  if (error instanceof ProviderSensitiveError) return { code: error.code, message: '敏感项输入或元数据无效。只允许独立替换/清除；JSON 必须是完整对象，原生拒绝重复或保留字段，不自动取出旧正文。' };
  if (error instanceof PluginContractError) return { code: error.code, message: '插件输入或原生投影无效。只允许公共 npm/GitHub 条目启停或整体替换 JSON 选项；私有来源和安装生命周期操作保持只读。' };
  if (error instanceof UsageRequestsError) return { code: error.code, message: '请求统计或筛选条件不符合原生契约。请核对日期、路由 ID、分页和来源；不会展示错页或把未知费用当作免费。' };
  if (error instanceof GatewayContractError) return { code: error.code, message: '网关运行目录不符合原生只读契约，未展示模型、最近调用或状态。请核对服务版本后刷新。' };
  if (error instanceof AccountPolicyError) return { code: error.code, message: '账号策略或稳定身份不符合契约。请核对账号/窗口百分比、并发模式和原生目录；不会清空未知字段或按同名账号替换。' };
  if (error instanceof ModelSettingsError) return { code: error.code, message: '模型细项输入无效。Token 使用非负整数，留空或 0 恢复继承；协议/生成类型只能选择当前原生支持项，归并名称最多 80 字符。' };
  if (error instanceof ProviderConfigurationError) return { code: error.code, message: '供应商配置输入或原生字段不符合契约。请核对接口、数字上限、调度策略和受保护字段；不会提交密钥或隐藏配置。' };
  if (error instanceof UsageContractError) return { code: error.code, message: '统计周期或原生聚合数据不可用。日期范围须为有效且正序的日期；不会用 30 天数据冒充其他周期。' };
  if (error instanceof QuotaContractError) return { code: error.code, message: '额度身份、刷新资格或读数不符合受限契约。不会按同名账号替换，也不会把旧读数视为新查询。' };
  if (error instanceof AccountContractError) return { code: error.code, message: read
    ? '账号身份、资格或完整顺序不符合受限契约，未开放操作。请刷新原生目录核对。'
    : '账号输入无效。排序必须包含全部稳定标识，且首项已启用、未暂停；不会自动启用或按同名账号替换。' };
  if (error instanceof SignInContractError) return { code: error.code, message: read
    ? '授权目录、详情或账号资格不符合受限契约，未开放操作；请核对原生状态。'
    : '回调或授权输入不符合当前流程。请核对完整回调地址、state、端口和账号；未发送请求。' };
  if (error instanceof RoutingValidationError) return { code: error.code, message: error.message };
  if (error instanceof CallerContractError) return { code: error.code, message: read
    ? '调用密钥响应不符合原生契约，未开放编辑；请核对服务版本，不会把异常结构当成空列表。'
    : '输入不符合原生调用密钥契约。请核对范围标识、名称、密钥格式或限额数值；最多五个不重复窗口，Token 必须为安全整数。' };
  if (error instanceof ProviderContractError) return { code: error.code, message: read
    ? '供应商原生响应不符合安全契约；未将异常结构当成空列表或可提交配置。'
    : '供应商或模型编辑输入不符合原生契约；不会提交隐藏配置或密钥。' };
  const status = Number(error?.status) || 0;
  if (status === 412 || error?.code === 'REVISION_CONFLICT') {
    return { code: 'REVISION_CONFLICT', message: '编辑版本已过期，原生服务拒绝了此次变更。请读回核对，结束后重新打开操作；不会自动重放。' };
  }
  if (status === 428 || error?.code === 'REVISION_REQUIRED') {
    return { code: 'REVISION_REQUIRED', message: '缺少有效编辑版本，变更没有提交。请重新读取原生配置；不会使用实时通知版本替代编辑版本。' };
  }
  if (status === 409 && read) return { code: 'READ_CONFLICT', message: '读取期间配置持续变化，一次只读重读仍未获得稳定结果。请稍后手动刷新。' };
  if (error?.code === 'INVALID_RESPONSE') return { code: 'INVALID_RESPONSE', message: '原生响应结构与本页要求不一致。未将该响应当作空列表或可提交配置。' };
  if (status === 401 || status === 403) return { code: 'ACCESS_DENIED', message: '原生服务拒绝访问。请在同源原生入口核对会话和权限；本页不代理令牌。' };
  return { code: read ? 'READ_FAILED' : 'WRITE_FAILED', message: read
    ? '读取原生配置失败。这不代表列表为空，请检查连接后手动刷新。'
    : '原生服务未确认此次变更。请核对输入；本页不会自动重试写请求。' };
}

export function safeHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function summarizeModels(models) {
  if (Array.isArray(models)) {
    if (!models.length) return '未列出模型限制';
    const entries = models.filter((model) => typeof model === 'string' && model);
    if (!entries.length) return '已配置模型规则（详情以原生配置为准）';
    return entries.slice(0, 3).join('、') + (entries.length > 3 ? ` 等 ${entries.length} 项` : '');
  }
  return models && typeof models === 'object' ? '已配置模型规则（详情以原生配置为准）' : '未提供模型限制';
}

export function toProviderRows(data) {
  return providerPageData(data).providers.map((provider) => ({
    id: provider.id,
    name: text(provider.name) || '未命名供应商',
    off: Boolean(provider.off),
    models: provider.models.length,
    ...(provider.configuration ? { configuration: true } : {}),
    protocols: [provider.chat && '对话', provider.responses && '响应', provider.anthropic && 'Anthropic'].filter(Boolean).join(' / ') || '未配置接口',
  }));
}

export function toCallerKeyRows(data) {
  return (data?.keys || []).map((key) => ({
    id: key.id,
    name: text(key.name) || '未命名密钥',
    masked: text(key.masked),
    off: Boolean(key.off),
    expires: text(key.expires),
    modelSummary: text(key.modelSummary) || summarizeModels(key.models),
    models: key.models || [],
    accounts: key.accounts || [], quotas: Boolean(key.quotas),
    readOnly: Boolean(key.readOnly),
    maxConcurrency: Number.isInteger(key.maxConcurrency) ? key.maxConcurrency : 0,
    serviceTier: text(key.serviceTier),
    aliases: key.aliases && typeof key.aliases === 'object' && !Array.isArray(key.aliases) ? key.aliases : {},
    mcp: Array.isArray(key.mcp) ? key.mcp : [],
    limits: [key.limit, ...(key.moreLimits || [])].filter(Boolean), usedAll: key.usedAll || [],
  }));
}

export function deriveModels(data) {
  return providerPageData(data).providers.flatMap((provider) => provider.models.map((model) => ({
    id: model.id, name: model.name, providerId: provider.id, providerName: text(provider.name) || '未命名供应商', off: Boolean(provider.off),
    ...(own(model, 'on') ? { on: model.on } : {}),
    ...(own(provider, 'unlisted') ? { unlisted: provider.unlisted } : {}),
    ...(own(model, 'context') ? { context: model.context } : {}),
    ...(own(model, 'output') ? { output: model.output } : {}),
  })));
}

function pageData(page, data) {
  if (page === 'usage') return { ...parseUsageData(data), quotaDirectory: data.quotaDirectory ? parseRuntimeData('quotas', data.quotaDirectory) : null };
  if (page === 'overview') {
    const overviewErrors = Array.isArray(data.overviewErrors) ? [...data.overviewErrors] : [];
    const providerDirectory = providerPageData(data.providerDirectory);
    let gateway = null;
    try { gateway = parseGatewayDirectory(data.providerDirectory).gateway; } catch { /* The provider inventory remains useful without runtime telemetry. */ }
    let routing = null;
    try { routing = data.routingDirectory ? parseRoutingData(data.routingDirectory) : null; }
    catch { overviewErrors.push({ key: 'routing', code: 'INVALID_DASHBOARD_DATA', status: 0 }); }
    let caller = null;
    try {
      caller = data.callerDirectory ? callerPageData(data.callerDirectory, {
        providers: providerDirectory.providers,
        gateway,
      }) : null;
    } catch { overviewErrors.push({ key: 'callers', code: 'INVALID_DASHBOARD_DATA', status: 0 }); }
    let usage = null;
    try { usage = data.usageDirectory ? parseUsageData(data.usageDirectory) : null; }
    catch { overviewErrors.push({ key: 'usage', code: 'INVALID_DASHBOARD_DATA', status: 0 }); }
    let quotaDirectory = null;
    try { quotaDirectory = data.quotaDirectory ? parseRuntimeData('quotas', data.quotaDirectory) : null; }
    catch { overviewErrors.push({ key: 'quotas', code: 'INVALID_DASHBOARD_DATA', status: 0 }); }
    return {
      providers: providerDirectory.providers,
      groups: routing?.groups || [],
      keys: caller?.keys || [],
      accountGroups: caller?.accountGroups || [],
      usage,
      quotaDirectory,
      gateway,
      overviewErrors,
    };
  }
  if (page === 'accounts') {
    const accounts = parseRuntimeData(page, data);
    return { ...accounts, signins: data.signinDirectory ?? null,
      policies: own(data, 'policyDirectory') ? accountPolicyDirectory(accounts.accounts, data.policyDirectory) : null };
  }
  if (page === 'callers') return callerPageData(data, {
    providers: data.providers,
    gateway: data.gateway,
  });
  if (page === 'routing') return parseRoutingData(data);
  if (page === 'plugins') {
    const plugins = parsePluginData(data);
    return { ...plugins,
      pluginAuth: data.pluginAuth ? parsePluginAuthData(data.pluginAuth) : null,
      pluginStages: data.pluginStages ? parsePluginStages(data.pluginStages) : null,
    };
  }
  if (PAGES[page].readOnly) return parseRuntimeData(page, data);
  if (page === 'providers' || page === 'models') return {
    ...providerPageData(data),
    accountDirectory: data.accountDirectory ? parseRuntimeData('accounts', data.accountDirectory) : null,
    quotaDirectory: data.quotaDirectory ? parseRuntimeData('quotas', data.quotaDirectory) : null,
  };
  throw invalidResponse();
}

function providerDetails(provider) {
  return {
    id: provider.id, name: text(provider.name), off: Boolean(provider.off),
    chat: safeHttpUrl(provider.chat), responses: safeHttpUrl(provider.responses), anthropic: safeHttpUrl(provider.anthropic),
    models: provider.models.map((model) => ({ id: model.id, name: model.name })),
  };
}

function scrubValues(values) {
  const clean = { ...values };
  if (own(clean, 'key')) clean.key = '';
  if (own(clean, 'secret')) clean.secret = '';
  if (own(clean, 'callbackURL')) clean.callbackURL = '';
  if (own(clean, 'text')) clean.text = '';
  for (const name of ['replacement', 'accessId']) if (own(clean, name)) clean[name] = '';
  return clean;
}

function requestFor(draft) {
  if (draft.sensitiveDraft) {
    const request = providerSensitiveRequest(draft);
    if (request.rawBody) request.body = request.rawBody;
    return request;
  }
  if (draft.pluginDraft) return pluginRequest(draft);
  if (draft.policyDraft) return accountPolicyRequest(draft);
  if (draft.quotaDraft) return quotaRequest(draft);
  if (draft.accountDraft) return accountRequest(draft);
  if (draft.signinDraft) return signInRequest(draft);
  const name = text(draft.values.name).trim();
  const fail = (message) => ({ error: { code: 'INPUT_REQUIRED', message } });
  if (draft.callerDraft) return callerRequest(draft);
  if (PROVIDER_EDIT_ACTIONS.includes(draft.action)) {
    try {
      const request = providerRequest(draft.action, draft);
      return request.changed ? request : { steps: [], intent: request.intent };
    } catch (error) {
      if (error instanceof ProviderContractError) return { error: errorInfo(error) };
      throw error;
    }
  }
  if (draft.action.startsWith('routing-')) {
    const routing = { ...draft.routingDraft, confirmed: true };
    if (routing.action === 'copy') routing.values = { name: text(draft.values.name) };
    if (routing.action === 'import') routing.values = { text: text(draft.values.text) };
    if (routing.action === 'template') routing.values = { template: text(draft.values.template), name: text(draft.values.name) };
    if (routing.action === 'arrange') routing.values = { order: text(draft.values.order).split('\n') };
    if (['create', 'edit'].includes(routing.action)) {
      let advanced;
      try { advanced = routingFormValues(draft.values, routing); } catch { return fail('路由表单不完整或数值无效，请核对后再保存。'); }
      if (!advanced || typeof advanced !== 'object' || Array.isArray(advanced)
        || ['id', 'name', 'members', 'routing'].some((key) => own(advanced, key))) return fail('高级配置须保留其余原生字段；标识、名称、成员和策略使用独立表单。');
      routing.values = { ...advanced, id: text(draft.values.id), name: text(draft.values.name),
        members: text(draft.values.members).split(/\r?\n/).map((x) => x.trim()).filter(Boolean), routing: text(draft.values.routing) };
    }
    return routingRequest(routing);
  }
  switch (draft.action) {
    case 'provider-create': {
      const id = text(draft.values.id).trim();
      const chat = safeHttpUrl(draft.values.chat);
      if (!id || !name) return fail('请填写供应商标识和名称。');
      if (!chat) return fail('请填写完整的 HTTP 或 HTTPS 对话接口地址，不要在地址中包含用户名或密码。');
      const models = [...new Set(text(draft.values.models).split(/[\r\n,，]+/).map((model) => model.trim()).filter(Boolean))];
      return { path: '/api/provider/save', body: { new: true, id, name, chat, models, key: text(draft.values.key) }, intent: { action: draft.action, id, name } };
    }
    case 'provider-toggle':
      return { path: draft.desiredOff ? '/api/provider/off' : '/api/provider/on', body: { id: draft.id }, intent: { action: draft.action, id: draft.id, off: draft.desiredOff } };
    case 'provider-delete':
      return { path: '/api/provider/delete', body: { id: draft.id }, intent: { action: draft.action, id: draft.id } };
    default:
      return fail('该操作不受第一阶段支持。');
  }
}

function describeReadback(intent, data, page) {
  if (ACCOUNT_POLICY_ACTIONS.includes(intent?.action)) return accountPolicyReadback(intent, data);
  if (intent?.action === 'quota-refresh') return quotaReadback(intent, data);
  if (ACCOUNT_ACTIONS.includes(intent?.action)) return accountReadback(intent, data);
  if (page === 'accounts') return signInReadback(intent, data.signins);
  if (page === 'routing') return routingReadback(intent, data);
  if (page === 'callers') return callerReadback(intent, data).description;
  if (page === 'plugins') return pluginReadback(intent, data);
  if (PROVIDER_EDIT_ACTIONS.includes(intent?.action)) {
    return providerReadback(intent, data).description || '无法验证当前供应商或模型读回结构。';
  }
  const records = data.providers;
  const current = records.find((item) => String(item.id) === String(intent.id));
  if (intent.action.endsWith('-delete')) return current ? '当前读回仍存在该记录。' : '当前读回已不存在该记录。';
  if (!current) return '当前读回不存在目标记录。';
  if (intent.action.endsWith('-toggle')) {
    return `当前读回状态：${current.off ? '停用' : '启用'}；${Boolean(current.off) === intent.off ? '与本次目标状态一致' : '与本次目标状态不一致'}。`;
  }
  return `当前读回存在标识为 ${text(current.id)} 的供应商，名称为 ${text(current.name)}。`;
}

/** A current-response view and a single edit draft; never a second business database. */
export function createAdminStore(client, { makeOperation = () => globalThis.crypto.randomUUID() } = {}) {
  let disposed = false;
  let viewSequence = 0;
  let quotaCardSequence = 0;
  let draftSequence = 0;
  let capabilitySequence = 0;
  let lastEventRevision = null;
  let initialReadInProgress = false;
  let initialRevisionEvent = null;
  let initialActivityEvent = false;
  let creationSecret = null;
  let pluginOperationEvents = 0;
  const listeners = new Set();
  const reads = new Map();
  const freshQuotaCards = new Map();
  let state = {
    page: 'overview',
    usagePeriod: '30d', usageMode: 'summary', usageFilters: {}, usageOffset: 0, usageLimit: 50,
    capabilities: { status: 'idle', data: null, error: null },
    view: { status: 'idle', data: null, revision: null, error: null, stale: false },
    draftLoad: { status: 'idle', error: null },
    draft: null,
    result: null,
    connection: 'connecting',
    notice: null,
  };

  function emit(patch) {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of listeners) {
      // Rendering failure must not turn an acknowledged write into an automatic retry.
      try { listener(state); } catch { /* No server errors or secrets are logged. */ }
    }
  }

  function cancelRead(kind) {
    reads.get(kind)?.abort();
    reads.delete(kind);
  }

  function beginRead(kind) {
    cancelRead(kind);
    const controller = new AbortController();
    reads.set(kind, controller);
    return controller.signal;
  }

  function quotaCardKey(quota) {
    return typeof quota?.provider === 'string' && typeof quota?.account === 'string' ? quota.account : null;
  }

  function keepFreshQuotaCards(previous, next, beganAt) {
    const kept = new Map((previous?.quotas || []).flatMap(quota => {
      const key = quotaCardKey(quota), fresh = key ? freshQuotaCards.get(key) : null;
      return key && fresh?.version > beganAt ? [[key, fresh.quota]] : [];
    }));
    const quotas = (next?.quotas || []).flatMap(quota => {
      const key = quotaCardKey(quota), fresh = kept.get(key);
      kept.delete(key);
      return fresh ? [fresh] : freshQuotaCards.get(key)?.version > beganAt ? [] : [quota];
    });
    return { ...next, quotas: quotas.concat([...kept.values()]) };
  }

  function commitQuotaCard(fresh) {
    const key = quotaCardKey(fresh), directory = state.view.data?.quotaDirectory;
    if (disposed || state.page !== 'usage' || state.view.status !== 'ready' || !key || !directory) return false;
    const current = directory.quotas || [];
    if (!current.some(quota => quotaCardKey(quota) === key)) return false;
    freshQuotaCards.set(key, { version: ++quotaCardSequence, quota: fresh });
    const quotas = current.map(quota => quotaCardKey(quota) === key ? fresh : quota);
    emit({ view: { ...state.view,
      data: { ...state.view.data, quotaDirectory: { ...directory, quotas } },
      error: null, stale: false } });
    return true;
  }

  async function read(path, signal) {
    try {
      return await client.get(path, { signal });
    } catch (error) {
      if (!disposed && !signal?.aborted && Number(error?.status) === 409) return await client.get(path, { signal });
      throw error;
    }
  }

  async function readPage(page, signal) {
    if (page === 'overview') {
      const caps = state.capabilities.data?.shared || [];
      const overviewErrors = [];
      const optional = async (key, capability, path) => {
        if (!caps.includes(capability)) return null;
        try {
          return await read(path, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          overviewErrors.push({
            key,
            code: typeof error?.code === 'string' ? error.code : '',
            status: Number.isFinite(Number(error?.status)) ? Number(error.status) : 0,
          });
          return null;
        }
      };
      const [providers, routing, callers, usage, quotas] = await Promise.all([
        read(PAGES.providers.path, signal),
        optional('routing', 'routing-groups', PAGES.routing.path),
        optional('callers', 'caller-keys', PAGES.callers.path),
        optional('usage', 'usage-read', PAGES.usage.path),
        optional('quotas', 'quotas-read', PAGES.quotas.path),
      ]);
      return {
        ...providers,
        data: {
          providerDirectory: providers.data,
          routingDirectory: routing?.data,
          callerDirectory: callers?.data,
          usageDirectory: usage?.data,
          quotaDirectory: quotas?.data,
          overviewErrors,
        },
      };
    }
    if (page === 'callers') {
      const caps = state.capabilities.data?.shared || [];
      if (caps.includes('providers')) {
        const directory = await client.get(PAGES.providers.path, { signal });
        const keys = await client.get(PAGES.callers.path, { signal });
        if (directory.revision !== keys.revision) throw Object.assign(new Error('gateway directory changed'), { status: 409 });
        return { ...keys, data: { ...keys.data, ...parseGatewayDirectory(directory.data) } };
      }
    }
    if (page === 'providers' && state.capabilities.data?.shared.some(cap => ['accounts-read', 'quotas-read'].includes(cap))) {
      const caps = state.capabilities.data?.shared || [];
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const directory = await client.get(PAGES.providers.path, { signal });
          const accounts = caps.includes('accounts-read') ? await client.get(PAGES.accounts.path, { signal }) : null;
          const quotas = caps.includes('quotas-read') ? await client.get(PAGES.quotas.path, { signal }) : null;
          if ([accounts, quotas].some(row => row && row.revision !== directory.revision))
            throw Object.assign(new Error('directory changed'), { status: 409 });
          return { ...directory, data: { ...directory.data, accountDirectory: accounts?.data, quotaDirectory: quotas?.data } };
        } catch (error) {
          if (attempt || signal?.aborted || Number(error?.status) !== 409) throw error;
        }
      }
    }
    if (page === 'plugins' && state.capabilities.data?.shared.includes('plugin-package-operations')) {
      const directory = await read(PAGES.plugins.path, signal);
      const operations = await read('/api/shared/plugins/operations', signal);
      let data = { ...directory.data, operations: parsePluginOperations(operations.data) };
      if (state.capabilities.data.shared.includes('plugin-auth')) {
        const auth = await read('/api/shared/plugin-auth', signal);
        data.pluginAuth = parsePluginAuthData(auth.data);
      }
      if (state.capabilities.data.shared.includes('plugin-github-staging')) {
        const stages = await read('/api/shared/plugins/stages', signal);
        data.pluginStages = parsePluginStages(stages.data);
      }
      return { ...directory, data };
    }
    if (page === 'plugins') {
      const directory = await read(PAGES.plugins.path, signal);
      let data = directory.data;
      if (state.capabilities.data?.shared.includes('plugin-auth')) {
        const auth = await read('/api/shared/plugin-auth', signal);
        data = { ...data, pluginAuth: parsePluginAuthData(auth.data) };
      }
      if (state.capabilities.data?.shared.includes('plugin-github-staging')) {
        const stages = await read('/api/shared/plugins/stages', signal);
        data = { ...data, pluginStages: parsePluginStages(stages.data) };
      }
      return { ...directory, data };
    }
    if (page === 'usage') {
      if (!summaryUsageMode(state.usageMode)) {
        const mode = state.usageMode, expected = { period: state.usagePeriod, filters: { ...state.usageFilters }, offset: state.usageOffset, limit: state.usageLimit };
        const result = await read(usageRequestsQuery(mode, expected.period, expected.filters, expected.offset, expected.limit), signal);
        return { ...result, parsedUsage: mode === 'requests' ? parseUsageRequests(result.data, expected) : parseUsageHeatmap(result.data) };
      }
      const period = state.usagePeriod;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await read(usagePath(period), signal);
          if (result.data?.period !== period) throw new UsageContractError();
          const quotas = state.capabilities.data?.shared.includes('quotas-read') ? await read(PAGES.quotas.path, signal) : null;
          // Usage is a passive usage-log snapshot, while quotas are a separate
          // persisted runtime snapshot. Their revisions are not paired.
          return { ...result, data: { ...result.data, quotaDirectory: quotas?.data } };
        } catch (error) { if (attempt || signal?.aborted || Number(error?.status) !== 409) throw error; }
      }
    }
    const signins = state.capabilities.data?.shared.some(cap => ['account-signin-codex', 'account-signin-copilot'].includes(cap));
    const policies = state.capabilities.data?.shared.includes('account-policy-codex');
    if (page !== 'accounts' || (!signins && !policies)) return read(PAGES[page].path, signal);
    // Pair directory and eligibility at one config revision. Retry the entire
    // read once, not each request independently; never retry a write.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const accounts = await client.get(PAGES.accounts.path, { signal });
        const flows = signins ? await client.get('/api/shared/signins', { signal }) : null;
        const policy = policies ? await client.get('/api/shared/account-policies', { signal }) : null;
        if (!validRevision(accounts.revision) || [flows, policy].some(row => row && accounts.revision !== row.revision)) throw Object.assign(new Error('directory changed'), { status: 409 });
        return { ...accounts, data: { ...accounts.data, signinDirectory: flows ? parseSignInDirectory(flows.data) : null,
          ...(policies ? { policyDirectory: policy?.data } : {}) } };
      } catch (error) {
        if (attempt || signal?.aborted || Number(error?.status) !== 409) throw error;
      }
    }
  }

  function supported(page) {
    const definition = PAGES[page];
    const cap = page === 'usage' && !summaryUsageMode(state.usageMode) ? 'usage-' + state.usageMode + '-read' : definition.capability;
    return state.capabilities.status === 'ready' && state.capabilities.data.shared.includes(cap);
  }

  async function refresh({ preserveQuota = false } = {}) {
    if (disposed || PAGES[state.page].pending) return false;
    if (state.draft || state.draftLoad.status === 'loading') {
      emit({ view: { ...state.view, stale: true } });
      return false;
    }
    const page = state.page;
    ++viewSequence;
    const previousView = state.view;
    const quotaBeganAt = quotaCardSequence;
    if (!supported(page)) {
      emit({ view: { status: 'blocked', data: null, revision: null, error: null, stale: false } });
      return false;
    }
    const controller = new AbortController(), signal = controller.signal;
    reads.get('view')?.abort();
    reads.set('view', controller);
    const keepVisible = previousView.status === 'ready' && (preserveQuota || page === 'usage');
    emit({ view: keepVisible
      ? { ...previousView, stale: true }
      : { status: 'loading', data: null, revision: null, error: null, stale: false } });
    try {
      const response = await readPage(page, signal);
      if (disposed || state.page !== page) return false;
      let data = page === 'usage' && !summaryUsageMode(state.usageMode) ? response.parsedUsage : pageData(page, response?.data);
      if (page === 'usage' && summaryUsageMode(state.usageMode)
        && previousView.data?.quotaDirectory && data?.quotaDirectory) {
        data = { ...data, quotaDirectory: keepFreshQuotaCards(
          previousView.data.quotaDirectory, data.quotaDirectory, quotaBeganAt) };
      }
      for (const [key, fresh] of freshQuotaCards) if (fresh.version <= quotaBeganAt) freshQuotaCards.delete(key);
      emit({ view: { status: 'ready', data, revision: response.revision, error: null, stale: false } });
      return true;
    } catch (error) {
      if (disposed || state.page !== page) return false;
      if (keepVisible) {
        emit({ view: { ...previousView, stale: true, error: errorInfo(error, true) } });
        return false;
      }
      emit({ view: { status: 'error', data: null, revision: null, error: errorInfo(error, true), stale: false } });
      return false;
    }
  }

  async function initialize() {
    if (disposed || state.draft) return false;
    const sequence = ++capabilitySequence;
    initialReadInProgress = true;
    initialRevisionEvent = null;
    initialActivityEvent = false;
    const signal = beginRead('capabilities');
    emit({ capabilities: { status: 'loading', data: null, error: null } });
    try {
      const { data } = await read('/api/shared/capabilities', signal);
      if (disposed || sequence !== capabilitySequence) return false;
      if (data?.protocol !== 1 || data.backend !== 'magpie-native' || !Array.isArray(data.shared)) throw invalidResponse();
      emit({ capabilities: { status: 'ready', data, error: null } });
      return await refresh();
    } catch (error) {
      if (disposed || sequence !== capabilitySequence) return false;
      ++viewSequence;
      emit({
        capabilities: { status: 'error', data: null, error: errorInfo(error, true) },
        view: { status: 'blocked', data: null, revision: null, error: null, stale: false },
      });
      return false;
    } finally {
      initialReadInProgress = false;
      // The initial read already observes the latest stable revision. If a
      // native change arrived while it was in flight, refresh once afterwards
      // instead of aborting the first page read and starting two batches.
      if (!disposed && (initialActivityEvent || initialRevisionEvent) && state.capabilities.status === 'ready'
        && !state.draft && (initialActivityEvent || initialRevisionEvent !== state.view.revision)) {
        initialRevisionEvent = null;
        initialActivityEvent = false;
        void refresh();
      } else {
        initialRevisionEvent = null;
        initialActivityEvent = false;
      }
    }
  }

  async function navigate(page) {
    if (disposed || !own(PAGES, page)) return false;
    if (state.draft || state.result) {
      emit({ notice: '请先完成当前弹窗的核对或关闭操作，再切换页面；不会丢弃未保存表单。' });
      return false;
    }
    ++viewSequence;
    ++draftSequence;
    cancelRead('view');
    cancelRead('draft');
    emit({ page, notice: null, draftLoad: { status: 'idle', error: null }, view: { status: 'idle', data: null, revision: null, error: null, stale: false } });
    return PAGES[page].pending ? true : await refresh();
  }

  async function selectUsagePeriod(period) {
    if (disposed || state.page !== 'usage' || state.usageMode === 'heatmap' || state.draft || state.result || !supported('usage')) return false;
    try { period = usagePeriod(period); }
    catch (error) { emit({ notice: errorInfo(error).message }); return false; }
    emit({ usagePeriod: period, usageOffset: 0, notice: null });
    return refresh();
  }

  async function selectUsageMode(mode) {
    if (disposed || state.page !== 'usage' || state.draft || state.result || !USAGE_MODES.some(([id]) => id === mode)) return false;
    const cap = usageModeCapability(mode);
    if (!state.capabilities.data?.shared.includes(cap)) return false;
    emit({ usageMode: mode, usageOffset: 0, notice: null });
    return refresh();
  }

  async function applyUsageFilters(input, limit = state.usageLimit) {
    if (disposed || state.page !== 'usage' || summaryUsageMode(state.usageMode) || !supported('usage') || state.draft || state.result) return false;
    let filters;
    try {
      filters = usageFilters(input);
      usageRequestsQuery('requests', state.usagePeriod, filters, 0, limit);
      if (filters.callerKey && !/^[a-zA-Z0-9_-]{1,128}$/.test(filters.callerKey)) throw new UsageRequestsError();
    } catch (error) { emit({ notice: errorInfo(error).message }); return false; }
    emit({ usageFilters: filters, usageOffset: 0, usageLimit: limit, notice: null });
    return refresh();
  }

  async function usagePage(delta) {
    if (disposed || state.page !== 'usage' || state.usageMode !== 'requests' || state.view.status !== 'ready' || ![-1, 1].includes(delta)) return false;
    const data = state.view.data, offset = data.offset + delta * data.limit;
    if (offset < 0 || offset >= data.total) return false;
    emit({ usageOffset: offset, notice: null });
    return refresh();
  }

  async function openDraft(action, id = null, index = null, modelId = null) {
    if (action === 'plugin-operation') return openPluginOperation(id);
    if (disposed || !own(ACTIONS, action) || state.draft || state.result || state.draftLoad.status === 'loading') return false;
    const definition = ACTIONS[action];
    if (state.page !== definition.page || !supported(definition.page) || state.view.status !== 'ready') return false;
    const isAccount = ACCOUNT_ACTIONS.includes(action);
    if (isAccount && !state.capabilities.data.shared.includes((action === 'account-arrange' ? id : id?.split('/')[0]) === 'codex'
      ? 'account-manage-codex' : 'account-manage-saved-other')) return false;
    const isPolicy = ACCOUNT_POLICY_ACTIONS.includes(action);
    if (isPolicy && !state.capabilities.data.shared.includes('account-policy-codex')) return false;
    const isQuota = action === 'quota-refresh';
    const isSensitive = action === 'provider-sensitive';
    if (PLUGIN_PACKAGE_ACTIONS.includes(action) && !state.capabilities.data.shared.includes('plugin-package-operations')) return false;
    if (isSensitive && !state.capabilities.data.shared.includes('provider-sensitive-edit')) return false;
    if (isQuota && !state.capabilities.data.shared.includes('quota-refresh-' + id?.split('/')[0])) return false;
    const selectedRevision = state.view.revision;
    const sequence = ++draftSequence;
    ++viewSequence;
    cancelRead('view');
    const signal = beginRead('draft');
    emit({ notice: null, draftLoad: { status: 'loading', error: null, serverUpdated: false } });
    try {
      const response = await readPage(definition.page, signal);
      if (disposed || sequence !== draftSequence || state.page !== definition.page) return false;
      const data = pageData(definition.page, response?.data);
      if (!validRevision(response.revision)) throw Object.assign(new Error('缺少编辑版本'), { code: 'REVISION_REQUIRED', status: 428 });
      if ((isAccount || isQuota || isPolicy) && response.revision !== selectedRevision) {
        emit({ view: { status: 'ready', data, revision: response.revision, error: null, stale: false },
          draftLoad: { status: 'error', error: { code: 'ACCOUNT_CHANGED', message: '账号所在配置已变化，已重读列表。请重新选择，避免操作旧账号卡或旧顺序。' } } });
        return false;
      }
      if ((action.startsWith('caller-limit') || action === 'caller-move-up' || action === 'caller-move-down') &&
        response.revision !== selectedRevision) {
        emit({ view: { status: 'ready', data, revision: response.revision, error: null, stale: false },
          draftLoad: { status: 'error', error: { code: 'CALLER_ORDER_CHANGED', message: '调用密钥配置已变化，已重读列表。请重新选择目标，防止索引指向其他密钥或限额。' } } });
        return false;
      }
      const isSignIn = SIGNIN_ACTIONS.includes(action);
      const isCallerGroup = CALLER_GROUP_ACTIONS.includes(action);
      const records = isQuota ? data.quotas : isAccount || isPolicy ? data.accounts : isCallerGroup ? data.accountGroups
        : isSignIn ? action === 'signin-renew' ? data.accounts : data.signins.signins
        : ['providers', 'models'].includes(definition.page) ? data.providers : definition.page === 'routing' ? data.groups : definition.page === 'plugins' ? data.plugins : data.keys;
      const creating = action.endsWith('-create') || action === 'signin-start' || action === 'account-arrange'
        || ['routing-import', 'routing-template', 'routing-arrange'].includes(action);
      const source = creating ? null : records.find((item) => String(item.id ?? item.operation ?? item.account ?? item.spec) === String(id));
      if (!creating && !source) {
        emit({ draftLoad: { status: 'error', error: { code: 'TARGET_MISSING', message: '该记录已不存在。请刷新列表后再操作。' } } });
        return false;
      }
      if (SIGNIN_ACTIONS.includes(action)) {
        const selectedAgent = action === 'signin-start' ? (['codex', 'copilot'].includes(id) ? id : 'codex')
          : source?.agent || String(id || '').split('/')[0];
        if (!state.capabilities.data.shared.includes('account-signin-' + selectedAgent)) return false;
      }
      const routingDraft = definition.page === 'routing' ? newRoutingDraft(action.slice(8), id, data) : null;
      const callerDraft = definition.page === 'callers' ? callerEditor(action, id, data, index) : null;
      const accountDraft = isAccount ? accountEditor(action, id, data) : null;
      const policyDraft = isPolicy ? accountPolicyEditor(action, id, data) : null;
      const quotaDraft = isQuota ? quotaEditor(id, data) : null;
      const providerDraft = PROVIDER_EDIT_ACTIONS.includes(action)
        ? providerEditor(action, id, modelId, data) : null;
      const pluginDraft = action.startsWith('plugin-') ? pluginEditor(action, id, data, PLUGIN_PACKAGE_ACTIONS.includes(action) ? makeOperation() : null) : null;
      if (pluginDraft && !pluginDraft.plugin.public) {
        emit({ draftLoad: { status: 'error', error: { code: 'PLUGIN_PRIVATE_READ_ONLY', message: '私有插件来源只读；不会把原始路径或凭据带入网页写请求。' } } });
        return false;
      }
      let sensitiveDraft = null;
      if (isSensitive) {
        const metadata = await read('/api/shared/provider-settings', signal);
        if (disposed || sequence !== draftSequence || state.page !== definition.page) return false;
        if (metadata.revision !== response.revision) throw Object.assign(new Error('provider setting version changed'), { status: 412 });
        sensitiveDraft = providerSensitiveEditor(metadata.data, source.id);
      }
      let signinDraft = null;
      if (isSignIn) {
        let detail = null;
        if (!['signin-start', 'signin-renew'].includes(action)) {
          const current = await read(`/api/shared/signins/${source.operation}`, signal);
          if (disposed || sequence !== draftSequence || state.page !== definition.page) return false;
          if (current.revision !== response.revision) throw Object.assign(new Error('sign-in version changed'), { status: 412 });
          detail = parseSignInDetail(current.data, source.operation, action !== 'signin-cancel');
        }
        signinDraft = signInEditor(action, id, data.signins, detail, detail ? null : makeOperation());
      }
      if (['caller-scopes', 'caller-aliases', 'caller-limit', ...CALLER_GROUP_ACTIONS].includes(action)) {
        const choices = await read('/api/caller-keys/models', signal);
        if (disposed || sequence !== draftSequence || state.page !== definition.page) return false;
        if (choices.revision !== response.revision) throw Object.assign(new Error('范围目录版本变化'), { status: 412 });
        callerDraft.choices = callerChoices(choices.data);
      }
      if (action === 'caller-mcp') {
        const choices = await read('/api/caller-keys/mcp', signal);
        if (disposed || sequence !== draftSequence || state.page !== definition.page) return false;
        if (choices.revision !== response.revision) throw Object.assign(new Error('MCP 目录版本变化'), { status: 412 });
        callerDraft.mcpChoices = callerMCPChoices(choices.data);
      }
      let values = Object.fromEntries(definition.fields.map((field) => [field, field === 'name' && source ? text(source.name) : '']));
      if (callerDraft) values = callerDraft.values;
      if (providerDraft) values = providerDraft.values;
      if (sensitiveDraft) values = sensitiveDraft.values;
      if (signinDraft) values = signinDraft.values;
      if (accountDraft) values = accountDraft.values;
      if (policyDraft) values = policyDraft.values;
      if (pluginDraft) values = pluginDraft.values;
      if (routingDraft?.action === 'copy') values = { ...routingDraft.values };
      if (routingDraft && ['import', 'template', 'arrange'].includes(routingDraft.action)) {
        values = { ...routingDraft.values };
        if (routingDraft.action === 'arrange') values.order = values.order.join('\n');
      }
      if (routingDraft && ['create', 'edit'].includes(routingDraft.action)) {
        const { id, name, members, routing, ...advanced } = routingDraft.values;
        values = { id, name, members: members.join('\n'), routing, advanced: JSON.stringify(advanced, null, 2), routeForm: '{}' };
      }
      emit({
        view: { status: 'ready', data, revision: response.revision, error: null, stale: state.draftLoad.serverUpdated },
        draft: {
          token: sequence, action, id: source?.id ?? providerDraft?.provider.id ?? null, modelId: providerDraft?.model?.id ?? null, revision: response.revision,
          targetName: providerDraft?.model ? text(providerDraft.model.name) || text(providerDraft.model.id) : pluginDraft?.plugin ? pluginDraft.plugin.spec : source ? text(source.name) || text(source.user) || text(source.id) : '', desiredOff: source ? !source.off : null,
          providerDraft, pluginDraft, signinDraft, accountDraft, quotaDraft, policyDraft, sensitiveDraft,
          details: action === 'provider-details' ? providerDetails(source) : null,
          values, routingDraft, callerDraft, status: 'editing', error: null, serverUpdated: Boolean(state.draftLoad.serverUpdated), intent: null, readback: null, completedSteps: 0,
        },
        draftLoad: { status: 'idle', error: null },
      });
      return true;
    } catch (error) {
      if (disposed || sequence !== draftSequence) return false;
      emit({ draftLoad: { status: 'error', error: errorInfo(error, true) } });
      return false;
    }
  }

  function updateDraft(patch) {
    const draft = state.draft;
    if (disposed || !draft || draft.status !== 'editing') return false;
    const values = { ...draft.values };
    for (const field of ACTIONS[draft.action].fields) {
      if (own(patch, field) && typeof patch[field] === 'string') values[field] = patch[field];
    }
    if (draft.sensitiveDraft && (values.field !== draft.values.field || values.mode !== draft.values.mode)) {
      values.replacement = ''; values.accessId = ''; values.secret = '';
      if (values.field !== draft.values.field) values.mode = 'keep';
    }
    emit({ draft: { ...draft, values, error: null } });
    return true;
  }

  async function closeDraft() {
    if (disposed || (state.draft && LOCKED_STATUSES.has(state.draft.status))) return false;
    ++draftSequence;
    cancelRead('draft');
    cancelRead('package');
    emit({ draft: null, draftLoad: { status: 'idle', error: null } });
    if (state.view.stale) await refresh();
    return true;
  }

  async function submitDraft() {
    const draft = state.draft;
    if (disposed || !draft || draft.status !== 'editing' || ACTIONS[draft.action].readOnly) return false;
    if ((draft.routingDraft || draft.sensitiveDraft || draft.pluginDraft || draft.accountDraft || draft.policyDraft || draft.quotaDraft || draft.action === 'provider-configure' || MODEL_SETTINGS_ACTIONS.includes(draft.action)) && state.connection === 'disconnected') {
      emit({ draft: { ...draft, error: { code: 'REMOTE_OFFLINE', message: '实时连接断开，写入暂停；草稿保留，不自动重发。' } } });
      return false;
    }
    let request;
    try { request = requestFor(draft); }
    catch (error) { emit({ draft: { ...draft, error: errorInfo(error) } }); return false; }
    if (request.error) { emit({ draft: { ...draft, error: request.error } }); return false; }
    if (request.steps?.length === 0) { emit({ draft: null, notice: '配置未变化，没有发送写请求。' }); if (state.view.stale) await refresh(); return true; }
    if (!validRevision(draft.revision)) {
      emit({ draft: { ...draft, status: 'conflict', error: errorInfo({ status: 428 }), intent: request.intent } });
      return false;
    }
    emit({ draft: { ...draft, values: scrubValues(draft.values), status: 'submitting', error: null, intent: request.intent } });
    let completedSteps = 0;
    try {
      // A scope plan is not atomic. Chain only acknowledged revisions, never an
      // SSE revision or a fresh GET; any failure stops the remaining steps.
      let revision = draft.revision, response;
      for (const step of request.steps || [request]) {
        if (disposed || state.draft?.token !== draft.token) return false;
        response = await client.mutate(step.path, step.body, { revision, method: 'POST', ...(step.rawBody ? { rawJSON: true } : {}) });
        if (disposed || state.draft?.token !== draft.token) return false;
        if (!validRevision(response?.revision)) throw Object.assign(new Error('unconfirmed revision'), { writeMayHaveApplied: true });
        revision = response.revision;
        completedSteps += 1;
        emit({ draft: { ...state.draft, completedSteps } });
      }
      if (draft.accountDraft) accountResponse(response?.data, request.intent);
      if (draft.policyDraft) accountPolicyResponse(response?.data, request.intent);
      if (draft.quotaDraft) quotaResponse(response?.data, request.intent);
      if (draft.sensitiveDraft) providerSensitiveResponse(response?.data, request.intent);
      if (draft.routingDraft?.action === 'share') {
        const shareText = routingShareResponse(response?.data);
        emit({ draft: { ...state.draft, status: 'exported', values: { shareText }, error: null } });
        return true;
      }
      const imported = draft.routingDraft?.action === 'import' ? routingImportResponse(response?.data) : null;
      if (draft.pluginDraft) {
        const operation = pluginResponse(request.intent, response?.data);
        if (operation) {
          emit({ view: { ...state.view, stale: true }, draft: { ...state.draft,
            status: operation.state === 'succeeded' || operation.acknowledged ? 'package-complete' : operation.state === 'uncertain' ? 'package-uncertain' : 'package-running',
            packageOperation: operation, error: null } });
          void checkPluginOperation();
          return true;
        }
      }
      if ((draft.action === 'provider-configure' || MODEL_SETTINGS_ACTIONS.includes(draft.action)) && providerReadback(request.intent, response?.data).state !== 'matches') {
        throw Object.assign(new Error('provider configuration not confirmed'), { writeMayHaveApplied: true });
      }
      if (draft.signinDraft) {
        const current = parseSignInDetail(response?.data, draft.signinDraft.operation, false);
        if (current.account !== draft.signinDraft.account) throw Object.assign(new Error('operation mismatch'), { writeMayHaveApplied: true });
        emit({ draft: null, notice: '授权操作接口已应答，正在只读核对；尚不代表授权完成。' });
        const refreshed = await refresh();
        if (!disposed) emit({ notice: refreshed ? signInReadback(request.intent, state.view.data.signins)
          : '授权操作接口已应答，但目录未能重新读取。请先刷新核对，不能重复提交。' });
        return true;
      }
      let result = null;
      if (['caller-create', 'caller-rotate', 'caller-copy'].includes(draft.action)) {
        creationSecret = typeof response?.data?.secret === 'string' && response.data.secret ? response.data.secret : null;
        result = { kind: draft.action, name: draft.targetName || request.body.name, available: creationSecret !== null, consumed: false };
      }
      emit({ draft: null, result, notice: '原生变更接口已应答，正在重新读取列表核对。' });
      const refreshed = await refresh();
      if (!disposed) emit({ notice: refreshed
        ? '原生变更接口已应答；当前表格来自随后重新读取的原生响应。' + (imported ? ` 导入反馈：缺失 ${imported.missingCount} 个成员或分类器，替代 ${imported.replacedCount} 项，略过 ${imported.removedRules} 条规则。请核对新组后使用。` : '')
        : '原生变更接口已应答，但列表未能重新读取。请先核对原生状态，不要重复提交。' });
      return true;
    } catch (error) {
      if (disposed || state.draft?.token !== draft.token) return false;
      const info = errorInfo(error);
      const conflict = ['REVISION_CONFLICT', 'REVISION_REQUIRED'].includes(info.code);
      const uncertain = completedSteps > 0 || (!conflict && error?.writeMayHaveApplied !== false);
      emit({ draft: {
        ...state.draft, values: scrubValues(state.draft.values), intent: request.intent,
        status: uncertain ? 'uncertain' : conflict ? 'conflict' : 'editing', completedSteps,
        error: uncertain ? { code: 'WRITE_UNCERTAIN', message: `请求可能已写入原生配置，已确认 ${completedSteps} 步；不能认定整体成功。提交与关闭已锁定，请读回核对后结束本次操作。绝不自动重放。` } : info,
      } });
      return false;
    }
  }

  async function openPluginOperation(id) {
    if (disposed || state.page !== 'plugins' || state.draft || state.result || state.draftLoad.status === 'loading'
      || !state.capabilities.data?.shared.includes('plugin-package-operations')) return false;
    const token = ++draftSequence, signal = beginRead('draft');
    emit({ draftLoad: { status: 'loading', error: null } });
    try {
      const response = await read(pluginOperationPath(id), signal);
      if (disposed || token !== draftSequence || state.page !== 'plugins') return false;
      const job = parsePluginOperation(response.data);
      if (job.id !== id) throw new PluginContractError();
      const updatedDuringLoad = state.draftLoad.serverUpdated;
      emit({ draftLoad: { status: 'idle', error: null }, draft: { token, action: 'plugin-operation', values: {},
        revision: response.revision, targetName: job.spec, pluginDraft: { plugin: { spec: job.spec, public: true } },
        intent: pluginOperationIntent(job), packageOperation: job, error: null,
        status: job.state === 'succeeded' || job.acknowledged ? 'package-complete' : job.state === 'uncertain' ? 'package-uncertain' : 'package-running' } });
      if ((job.state === 'uncertain' && !job.acknowledged) || (updatedDuringLoad && ['queued', 'running'].includes(job.state))) return checkPluginOperation();
      return true;
    } catch (error) {
      if (!disposed && token === draftSequence) emit({ draftLoad: { status: 'error', error: errorInfo(error, true) } });
      return false;
    }
  }

  async function checkPluginOperation() {
    const draft = state.draft;
    if (disposed || !PLUGIN_PACKAGE_ACTIONS.includes(draft?.intent?.action) || ['submitting', 'package-checking', 'package-acknowledging'].includes(draft.status)) return false;
    const signal = beginRead('package');
    const openedEvents = pluginOperationEvents;
    emit({ draft: { ...draft, status: 'package-checking', error: null } });
    try {
      let response, job;
      try {
        response = await read(pluginOperationPath(draft.intent.operation), signal);
        job = parsePluginOperation(response.data, draft.intent);
      } catch (error) {
        if (Number(error?.status) !== 404) throw error;
        const directory = await read(PAGES.plugins.path, signal);
        if (disposed || state.draft?.token !== draft.token) return false;
        emit({ draft: { ...state.draft, status: 'package-unrecorded', operationRevision: directory.revision,
          packageReadback: '服务器当前没有此操作编号。' + pluginReadback(draft.intent, directory.data), error: null } });
        return true;
      }
      if (disposed || state.draft?.token !== draft.token) return false;
      let packageReadback = null, operationRevision = response.revision;
      if (job.state === 'uncertain' && !job.acknowledged) {
        const directory = await read(PAGES.plugins.path, signal);
        if (disposed || state.draft?.token !== draft.token) return false;
        packageReadback = pluginReadback(draft.intent, directory.data);
        operationRevision = directory.revision;
      }
      emit({ draft: { ...state.draft, packageOperation: job, packageReadback, operationRevision, error: null,
        status: job.state === 'succeeded' || job.acknowledged ? 'package-complete' : job.state === 'uncertain' ? 'package-uncertain' : 'package-running' } });
      return true;
    } catch (error) {
      if (!disposed && state.draft?.token === draft.token) emit({ draft: { ...state.draft,
        status: draft.packageOperation && draft.packageOperation.state !== 'uncertain' ? 'package-read-error' : 'package-uncertain', error: errorInfo(error, true) } });
      return false;
    } finally {
      if (!disposed && state.draft?.token === draft.token && pluginOperationEvents !== openedEvents
        && ['package-running', 'package-uncertain'].includes(state.draft.status)) void checkPluginOperation();
    }
  }

  async function acknowledgePluginOperation() {
    const draft = state.draft;
    if (disposed || !['package-uncertain', 'package-unrecorded'].includes(draft?.status) || !draft.packageReadback) return false;
    if (draft.status !== 'package-unrecorded') {
      emit({ draft: { ...draft, status: 'package-acknowledging', error: null } });
      try {
        const response = await client.mutate('/api/shared/plugins/operations/acknowledge', {
          operation: draft.intent.operation, confirmed: true,
        }, { revision: draft.operationRevision, method: 'POST' });
        if (disposed || state.draft?.token !== draft.token) return false;
        if (response?.data?.acknowledged !== true || response.data.operation !== draft.intent.operation) throw new PluginContractError();
      } catch (error) {
        if (!disposed && state.draft?.token === draft.token) emit({ draft: { ...state.draft, status: 'package-uncertain', error: errorInfo(error, true) } });
        return false;
      }
    }
    ++draftSequence;
    emit({ draft: null, notice: '已结束此操作的人工核对；没有重新执行任何包操作。' });
    await refresh();
    return true;
  }

  async function reconcileDraft() {
    const draft = state.draft;
    if (PLUGIN_PACKAGE_ACTIONS.includes(draft?.intent?.action)) return checkPluginOperation();
    if (disposed || !draft?.intent || !['uncertain', 'conflict', 'readback-error'].includes(draft.status)) return false;
    const page = ACTIONS[draft.action].page;
    const reason = draft.reconcileReason || draft.status;
    const signal = beginRead('reconcile');
    emit({ draft: { ...draft, status: 'reconciling', reconcileReason: reason, error: null } });
    try {
      const response = await readPage(page, signal);
      if (disposed || state.draft?.token !== draft.token) return false;
      const data = pageData(page, response?.data);
      if (!validRevision(response.revision)) throw Object.assign(new Error('缺少读取版本'), { status: 428 });
      let sensitiveDescription = null;
      if (draft.sensitiveDraft) {
        const metadata = await read('/api/shared/provider-settings', signal);
        if (disposed || state.draft?.token !== draft.token) return false;
        if (metadata.revision !== response.revision) throw Object.assign(new Error('provider metadata changed'), { status: 412 });
        sensitiveDescription = providerSensitiveReadback(metadata.data, draft.intent);
      }
      emit({
        view: { status: 'ready', data, revision: response.revision, error: null, stale: false },
        draft: { ...state.draft, status: 'readback', readback: {
          revision: response.revision,
          description: sensitiveDescription || describeReadback(draft.intent, data, page),
           completedSteps: draft.completedSteps,
          warning: reason === 'conflict'
            ? '版本错误的请求未重放。结束本次操作后，必须重新打开获取新的编辑版本。'
            : '这是当前原生状态的快照，不是上一次请求的成功证明。请自行核对；本页不会重新提交，也不会读取已有密钥正文。',
        } },
      });
      return true;
    } catch (error) {
      if (disposed || state.draft?.token !== draft.token) return false;
      emit({ draft: { ...state.draft, status: 'readback-error', error: errorInfo(error, true) } });
      return false;
    }
  }

  function acknowledgeReadback() {
    if (disposed || state.draft?.status !== 'readback') return false;
    ++draftSequence;
    emit({ draft: null, notice: '已结束本次人工核对，本页未重放任何变更。新的操作必须重新打开并读取编辑版本。' });
    if (state.view.stale) void refresh();
    return true;
  }

  function takeCreatedSecret() {
    if (disposed || !state.result?.available || creationSecret === null) return null;
    const secret = creationSecret;
    creationSecret = null;
    emit({ result: { ...state.result, available: false, consumed: true } });
    return secret;
  }

  function dismissResult() {
    creationSecret = null;
    emit({ result: null });
  }

  function reportConnectionError() {
    emit({ connection: 'disconnected' });
  }

  function onEvent(event) {
    if (disposed) return;
    if (validRevision(event?.activity)) {
      if (PAGES[state.page].readOnly && state.capabilities.status === 'ready') {
        if (event.available) {
          if (initialReadInProgress) {
            initialActivityEvent = true;
            return;
          }
          void refresh();
        }
        else {
          ++viewSequence;
          cancelRead('view');
          emit({ view: { status: 'error', data: null, revision: null, error: { code: 'ACTIVITY_UNAVAILABLE', message: '原生运行状态暂不可读取，不将旧读数当作实时结果。配置编辑版本不受影响。' }, stale: true } });
        }
      }
      return;
    }
    if (!validRevision(event?.revision)) return;
    const reconnected = state.connection === 'disconnected';
    const changed = event.revision !== lastEventRevision;
    lastEventRevision = event.revision;
    emit({ connection: 'connected' });
    if (!changed && !reconnected) return;
    if (state.draft || state.draftLoad.status === 'loading') {
      emit({
        draft: state.draft ? { ...state.draft, serverUpdated: true } : null,
        draftLoad: state.draftLoad.status === 'loading' ? { ...state.draftLoad, serverUpdated: true } : state.draftLoad,
        view: { ...state.view, stale: true },
      });
      if (PLUGIN_PACKAGE_ACTIONS.includes(state.draft?.intent?.action)) {
        pluginOperationEvents++;
        if (state.draft.status === 'package-running') void checkPluginOperation();
      }
    } else if (state.capabilities.status === 'ready') {
      if (initialReadInProgress) {
        initialRevisionEvent = event.revision;
        return;
      }
      void refresh();
    }
  }

  const unsubscribe = client.subscribe(onEvent);
  return {
    getState: () => state,
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    initialize, refresh, commitQuotaCard, navigate, selectUsagePeriod, selectUsageMode, applyUsageFilters, usagePage, openDraft, updateDraft, closeDraft, submitDraft, reconcileDraft,
    openPluginOperation, checkPluginOperation, acknowledgePluginOperation,
    acknowledgeReadback, takeCreatedSecret, dismissResult, reportConnectionError,
    dispose() {
      if (disposed) return;
      disposed = true;
      ++viewSequence;
      ++quotaCardSequence;
      ++draftSequence;
      ++capabilitySequence;
      freshQuotaCards.clear();
      for (const controller of reads.values()) controller.abort();
      reads.clear();
      creationSecret = null;
      state = { ...state, draft: null, result: null, view: { status: 'idle', data: null, revision: null, error: null, stale: false } };
      listeners.clear();
      try { unsubscribe(); } finally { client.dispose(); }
    },
  };
}

function element(doc, tag, attributes = {}, ...children) {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    if (name === 'className') node.className = value;
    else if (name === 'text') node.textContent = value;
    else if (name === 'disabled' || name === 'hidden') node[name] = Boolean(value);
    else node.setAttribute(name, String(value));
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined) node.append(child.nodeType ? child : doc.createTextNode(String(child)));
  }
  return node;
}

function makeAbortableFetch(signal) {
  return async (input, options = {}) => {
    const controller = new AbortController();
    const sources = [...new Set([signal, options.signal || input?.signal].filter(Boolean))];
    const abort = () => controller.abort();
    for (const source of sources) {
      if (source.aborted) abort();
      else source.addEventListener('abort', abort, { once: true });
    }
    try { return await globalThis.fetch(input, { ...options, signal: controller.signal }); }
    finally { for (const source of sources) source.removeEventListener('abort', abort); }
  };
}

/** Mount into #app. Returns { store, dispose }; importing this module never touches the DOM. */
export function mountAdmin(root, { client: suppliedClient, makeOperation } = {}) {
  if (!root?.ownerDocument) throw new TypeError('需要有效的管理页面根节点');
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const lifetime = new AbortController();
  const eventLifetime = new (win?.AbortController || AbortController)();
  const h = (tag, attributes, ...children) => element(doc, tag, attributes, ...children);
  const button = (label, action, className = '', extra = {}) => h('button', { type: 'button', className: `button ${className}`, 'data-action': action, text: label, ...extra });
  let store;
  let earlyEventError = false;
  const ownedFetch = makeAbortableFetch(lifetime.signal);
  const client = suppliedClient || new NativeClient({
    fetch: (...args) => ownedFetch(...args),
    eventSourceFactory: (url, options) => new EventSource(url, options),
    onEventError: () => { if (store) store.reportConnectionError(); else earlyEventError = true; },
  });
  store = createAdminStore(client, { makeOperation });
  if (earlyEventError) store.reportConnectionError();

  const shell = h('div', { className: 'admin-shell' });
  const navigation = h('nav', { className: 'navigation', 'aria-label': '管理功能' });
  const navButtons = new Map();
  for (const [page, title] of DESKTOP_NAV) {
    const item = button(title, 'navigate', 'nav-item', { 'data-page': page });
    const group = { agents:'工作区', providers:'配置', usage:'观测', plugins:'扩展' }[page];
    if (group) item.setAttribute('data-nav-group', group);
    item.setAttribute('data-nav-icon', page);
    navigation.append(item);
    navButtons.set(page, item);
  }
  const connection = h('span', { className: 'connection', role: 'status', 'aria-live': 'polite' });
  const settingsButton = button('设置', 'navigate', 'settings-button', { 'data-page': 'settings', 'aria-label': '设置', title: '设置' });
  navButtons.set('settings', settingsButton);
  const brand = h('a', { className:'brand', href:'/native-admin/', 'aria-label':'MagiHub 首页' },
    h('img',{src:'./icons/magihub.png',alt:'',width:'16',height:'16'}),h('span',{text:'MagiHub'}));
  const themeToggle = button('浅色', 'display-preference', 'theme-toggle', {
    'data-key': 'theme', 'data-value': 'light', 'aria-label': '切换到明色主题', title: '切换到明色主题',
  });
  const sidebar = h('aside',{className:'sidebar','aria-label':'功能导航'},navigation,
    h('div',{className:'sidebar-bottom'}, settingsButton,h('span',{className:'gateway-address',text:'网关 ' + win.location.host})));
  const topbar = h('header', { className:'topbar' },brand,h('div',{className:'topbar-actions'},themeToggle));
  const pageTitle = h('h1', { tabindex: '-1' });
  const pageDescription = h('p', { className: 'page-description' });
  const headerActions = h('div', { className: 'header-actions' });
  const breadcrumbGroup = h('span',{className:'breadcrumb-group'});
  const usagePeriodTools = h('div',{className:'usage-period-tools'});
  const capabilityNotice = h('div', { className: 'capability-detail', hidden: true, role: 'status' });
  const connectionNotice = h('div', { className: 'notice error', hidden: true, role: 'alert', text: '实时连接异常，列表可能不是最新状态。不会重放写请求；收到重连通知后将刷新，打开的表单保持不变。' });
  const generalNotice = h('div', { className: 'notice', hidden: true, role: 'status', 'aria-live': 'polite' });
  const draftNotice = h('div', { className: 'notice', hidden: true, role: 'status', 'aria-live': 'polite' });
  const statusCards = {
    source: { value: h('strong', { className: 'status-card-value' }), detail: h('span', { className: 'status-card-detail' }) },
    events: { value: h('strong', { className: 'status-card-value' }), detail: h('span', { className: 'status-card-detail' }) },
    protection: { value: h('strong', { className: 'status-card-value' }), detail: h('span', { className: 'status-card-detail' }) },
  };
  const statusRail = h('section', { className: 'status-rail', 'aria-label': '工作台状态' },
    ...Object.entries(statusCards).map(([key, card]) => {
      const node = h('div', { className: 'status-card', 'data-status-card': key },
        h('span', { className: 'status-card-label', text: key === 'source' ? '数据来源' : key === 'events' ? '实时事件' : '写入保护' }),
        card.value, card.detail);
      card.node = node;
      return node;
    }));
  const usageTools = mountUsageTools(doc, { h, button, store });
  const pageHeaderTools = h('div',{className:'page-header-tools'},button('↻','refresh','icon-button',{'aria-label':'刷新当前页面',title:'刷新'}),headerActions);
  const content = h('section', { 'aria-label': '原生配置内容' });
  const main = h('main', { className: 'workspace', id: 'main-content', tabindex: '-1' },
    h('div', { className: 'page-header' }, h('div', {className:'breadcrumb'}, h('span',{className:'breadcrumb-icon',text:'◫'}),breadcrumbGroup,pageTitle,pageDescription),pageHeaderTools),
    capabilityNotice, connectionNotice, generalNotice, draftNotice, usagePeriodTools, usageTools.node, content,
    h('footer', { className: 'page-footnote' }, connection, h('span', { text: 'Magpie · 服务器共享管理' })));

  const dialog = h('dialog', { className: 'editor-dialog', 'aria-labelledby': 'editor-title', 'aria-describedby': 'editor-description' });
  shell.append(h('a', { className: 'skip-link', href: '#main-content', text: '跳至主要内容' }), topbar, sidebar, main, dialog);
  root.replaceChildren(shell);

  let disposed = false;
  let menuOpen = false;
  let modalKey = null;
  let modal = null;
  let returnFocus = null;
  let revealedSecret = null;
  let secretFeedback = '';
  let secretOperation = 0;
  let renderedView = null;
  let renderedPage = null;
  let renderedCapability = null;
  let renderedDraftLoad = null;
  let createDraftToken = null;
  let renderedHeaderPage = null;
  const usageRange = { from: '', to: '' };
  const narrow = win?.matchMedia?.('(max-width: 760px)');

  function updateMenu() { /* Top navigation stays keyboard-accessible at every width. */ }
  function setMenu() { menuOpen = false; }
  const presentation = desktopPresentation({
    doc, win, root, h, button, store, client, accountPolicyForms: ACCOUNT_POLICY_FORMS, routeRows, pluginRows,
    themeControl: themeToggle,
    legacy: { accounts: state => renderAccounts(state, true), callers: renderCallers, usage: renderUsage, plugins: renderPlugins },
  });

  function stateBox(title, description, retry = null, loading = false) {
    const box = h('div', { className: 'state-box', role: loading ? 'status' : undefined });
    if (loading) box.append(h('div', { className: 'loading-bar', 'aria-hidden': 'true' }));
    box.append(h('h2', { text: title }), h('p', { text: description }));
    if (retry) box.append(button('重新读取', retry));
    return h('div', { className: 'panel' }, box);
  }

  function renderTable(state) {
    if (state.page === 'callers') return renderCallers(state);
    const providers = state.page === 'providers';
    const callers = state.page === 'callers';
    const rows = providers ? toProviderRows(state.view.data) : callers ? toCallerKeyRows(state.view.data) : deriveModels(state.view.data);
    const selections = h('div', { className: 'panel-bar' });
    if (state.page === 'models') for (const provider of state.view.data.providers) {
      selections.append(button(`默认限制 · ${provider.name}`, 'open', 'quiet', {
        'data-id': provider.id, 'data-kind': 'provider-model-defaults', disabled: state.draftLoad.status === 'loading',
      }));
      if (Array.isArray(provider.chosen) && own(provider, 'noModels')) selections.append(button(`选用模型 · ${provider.name}`, 'open', 'quiet', {
        'data-id': provider.id, 'data-kind': 'provider-model-selection', disabled: state.draftLoad.status === 'loading',
      }));
    }
    if (!rows.length && !(state.page === 'models' && state.view.data.providers.length)) return stateBox(providers ? '暂无供应商' : callers ? '暂无调用密钥' : '暂无模型记录',
      providers ? '原生服务已成功返回空供应商列表。可以从“新建供应商”开始。' : callers ? '原生服务已成功返回空调用密钥列表。新建结果中的密钥仅可主动显示或复制一次。' : '当前供应商配置没有可列出的模型。本页不会补造模型。');
    const headings = providers ? ['供应商', '状态', '接口类型', '模型数', '操作'] : callers ? ['名称', '状态', '模型限制摘要', '操作'] : ['模型标识', '模型名称', '所属供应商', '选用状态 / 上下文', '操作'];
    const head = h('thead', {}, h('tr', {}, headings.map((heading) => h('th', { scope: 'col', text: heading }))));
    const body = h('tbody');
    const badge = (off) => h('span', { className: `badge ${off ? 'off' : 'on'}`, text: off ? '停用' : '启用' });
    for (const row of rows) {
      const tr = h('tr');
      if (providers || callers) {
        const name = h('td', {}, h('span', { className: 'cell-title', text: row.name }));
        if (providers) name.append(h('span', { className: 'cell-secondary', text: text(row.id) }));
        tr.append(name, h('td', {}, badge(row.off)));
        if (providers) tr.append(h('td', { text: row.protocols }), h('td', { text: String(row.models) }));
        else tr.append(h('td', { text: row.modelSummary }));
        const prefix = providers ? 'provider' : 'caller';
        const actions = h('div', { className: 'row-actions' });
        const extras = { 'data-id': text(row.id), disabled: state.draftLoad.status === 'loading' };
        actions.append(button(providers ? '详情' : '重命名', 'open', 'quiet', { ...extras, 'data-kind': providers ? 'provider-details' : 'caller-rename', 'aria-label': `${providers ? '查看供应商' : '重命名调用密钥'} ${row.name}` }));
        if (providers) actions.append(button('编辑名称', 'open', 'quiet', { ...extras, 'data-kind': 'provider-edit', 'aria-label': `编辑供应商名称 ${row.name}` }));
        if (providers && row.configuration) actions.append(button('编辑配置', 'open', 'quiet', { ...extras, 'data-kind': 'provider-configure', 'aria-label': `编辑供应商配置 ${row.name}` }));
        if (providers && state.capabilities.data?.shared.includes('provider-sensitive-edit')) actions.append(button('敏感配置', 'open', 'quiet', { ...extras, 'data-kind': 'provider-sensitive', 'aria-label': `编辑供应商敏感配置 ${row.name}` }));
        actions.append(button(row.off ? '启用' : '停用', 'open', 'quiet', { ...extras, 'data-kind': `${prefix}-toggle`, 'aria-label': `${row.off ? '启用' : '停用'} ${row.name}` }));
        actions.append(button('删除', 'open', 'quiet danger', { ...extras, 'data-kind': `${prefix}-delete`, 'aria-label': `删除 ${row.name}` }));
        tr.append(h('td', {}, actions));
      } else {
        const actions = h('div', { className: 'row-actions' });
        const extras = { 'data-provider-id': text(row.providerId), 'data-model-id': text(row.id), disabled: state.draftLoad.status === 'loading' };
        actions.append(button('重命名', 'open', 'quiet', { ...extras, 'data-kind': 'provider-model-name', 'aria-label': `重命名模型 ${row.name}` }));
        actions.append(button('推理级别', 'open', 'quiet', { ...extras, 'data-kind': 'provider-model-efforts', 'aria-label': `编辑推理级别 ${row.name}` }));
        actions.append(button('图片能力', 'open', 'quiet', { ...extras, 'data-kind': 'provider-model-images', 'aria-label': `编辑图片能力 ${row.name}` }));
        actions.append(button('上下文', 'open', 'quiet', { ...extras, 'data-kind': 'provider-model-context', 'aria-label': `编辑上下文 ${row.name}` }));
        actions.append(button('计价', 'open', 'quiet', { ...extras, 'data-kind': 'provider-model-price', 'aria-label': `编辑计价 ${row.name}` }));
        actions.append(button('限制与协议', 'open', 'quiet', { ...extras, 'data-kind': 'provider-model-advanced', 'aria-label': `编辑限制与协议 ${row.name}` }));
        const status = row.off ? '供应商停用' : row.on === false ? '未选用' : row.unlisted ? '仅路由组' : row.on ? '已选用' : '未报告选用状态';
        tr.append(h('td', { text: row.id }), h('td', { text: row.name }), h('td', { text: row.providerName }),
          h('td', {}, h('span', { className: 'cell-title', text: status }), h('span', { className: 'cell-secondary', text: `上下文 ${row.context || '未报告'} · 输出 ${row.output || '未报告'}` })), h('td', {}, actions));
      }
      body.append(tr);
    }
    return h('div', { className: 'panel' },
      h('div', { className: 'panel-bar' }, h('h2', { text: PAGES[state.page].title }), h('span', { className: 'small-note', text: `当前响应共 ${rows.length} 项` })),
      ...(state.page === 'models' ? [selections] : []),
      h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '配置表格，可横向滚动' }, h('table', {}, h('caption', { className: 'small-note', text: callers ? '调用密钥正文不会出现在列表中' : providers ? '名称、配置与敏感配置分别编辑；未修改字段保留，敏感正文不回显' : '目录来自原生供应商配置；编辑只调用原生模型偏好接口' }), head, body)));
  }

  function renderCallers(state) {
    const rows = toCallerKeyRows(state.view.data);
    const groups = Array.isArray(state.view.data.accountGroups) ? state.view.data.accountGroups : [];
    const body = h('tbody');
    const periods = { day: '每日', week: '每周', month: '每月', days: '自定义天数', hours: '自定义小时', total: '累计' };
    const groupPanel = h('div', { className: 'panel' },
      h('div', { className: 'panel-bar' }, h('h2', { text: '账号分组' }),
        button('新建账号分组', 'open', 'primary', {
          'data-kind': 'caller-group-create', disabled: state.draftLoad.status === 'loading',
        })),
      h('p', { className: 'small-note', text: '分组保存稳定账号标识；调用密钥写入 @分组 ID 表示只使用该组，写入 !@分组 ID 表示排除该组。分组变化会对所有引用它的密钥立即生效。' }),
      groups.length ? h('div', { className: 'caller-windows' }, groups.map(group => h('div', { className: 'caller-window' },
        h('strong', { text: group.name }), h('span', { className: 'cell-secondary', text: `${group.accounts.length} 个账号 · @${group.id}` }),
        h('div', { className: 'caller-actions' },
          button('编辑', 'open', 'quiet', { 'data-kind': 'caller-group-edit', 'data-id': group.id,
            disabled: state.draftLoad.status === 'loading' }),
          button('删除', 'open', 'quiet danger', { 'data-kind': 'caller-group-delete', 'data-id': group.id,
            disabled: state.draftLoad.status === 'loading' }))))) : h('p', { className: 'small-note', text: '尚无账号分组。' }));
    for (const [position, row] of rows.entries()) {
      const open = (label, kind, index = null, danger = false) => button(label, 'open', `quiet${danger ? ' danger' : ''}`, {
        'data-kind': kind, 'data-id': row.id, 'data-index': index,
        'aria-label': `${label} ${row.name}${index === null ? '' : ` 第 ${index + 1} 个窗口`}`, disabled: state.draftLoad.status === 'loading',
      });
      const limits = h('details', { className: 'caller-menu' }, h('summary', { text: `限额 ${row.limits.length} / 5` }));
      row.limits.forEach((limit, index) => {
        const used = row.usedAll[index];
        const period = periods[limit.period] + (limit.period === 'days' ? ` ${limit.days} 天` : limit.period === 'hours' ? ` ${limit.hours} 小时` : '');
        const line = h('div', { className: 'caller-window' }, h('strong', { text: `${index + 1}. ${period}` }),
          h('span', { className: 'cell-secondary', text: `${limit.tokens ? `${limit.tokens} Token` : 'Token 不设上限'} / ${limit.cost ? `$${limit.cost}` : '费用不设上限'}${limit.models?.length ? ` · ${summarizeModels(limit.models)}` : ''}` }));
        if (used) line.append(h('span', { className: 'cell-secondary', text: `本次读数：${used.tokens ?? '未知'} Token / $${used.cost ?? '未知'}${used.spent ? '（已达限额）' : ''}` }));
        line.append(h('div', { className: 'caller-actions' }, open('编辑', 'caller-limit', index), open('重置用量', 'caller-limit-reset', index, true), open('移除窗口', 'caller-limit-delete', index, true)));
        limits.append(line);
      });
      if (row.limits.length < 5) limits.append(open('新增窗口', 'caller-limit', row.limits.length));
      const manage = h('details', { className: 'caller-menu' }, h('summary', { text: '管理密钥' }), h('div', { className: 'caller-actions' },
        open('模型与账号范围', 'caller-scopes'), open('模型名称', 'caller-aliases'),
        open(row.readOnly ? '恢复完整权限' : '设为只读', 'caller-access'), open('同时请求上限', 'caller-concurrency'),
        open('服务层级', 'caller-tier'), open('MCP 范围', 'caller-mcp'), open('额度可见性', 'caller-quotas'),
        open('重命名', 'caller-rename'), open(row.off ? '启用' : '停用', 'caller-toggle'),
        position > 0 ? open('上移', 'caller-move-up') : null,
        position < rows.length - 1 ? open('下移', 'caller-move-down') : null,
        open('取出密钥', 'caller-copy'), open('轮换密钥', 'caller-rotate', null, true), open('删除', 'caller-delete', null, true)));
      const settings = [
        row.readOnly ? '只读' : null,
        row.maxConcurrency ? `${row.maxConcurrency} 并发` : '并发不限制',
        row.serviceTier ? ({ default: '标准层级', priority: 'Fast 层级', ultrafast: 'Ultrafast 层级' })[row.serviceTier] || row.serviceTier : '跟随请求层级',
        Object.keys(row.aliases).length ? `${Object.keys(row.aliases).length} 个模型名称` : null,
        row.mcp.length ? (row.mcp.length === 1 && row.mcp[0] === '-' ? '禁用 MCP' : `${row.mcp.length} 项 MCP`) : null,
      ].filter(Boolean).join(' · ');
      body.append(h('tr', {}, h('td', {}, h('span', { className: 'cell-title', text: row.name }), h('span', { className: 'cell-secondary', text: row.id })),
        h('td', {}, h('span', { className: `badge ${row.off ? 'off' : 'on'}`, text: row.off ? '停用' : '启用' }),
          h('span', { className: 'cell-secondary', text: `${settings} · ${row.quotas ? '额度可见' : '额度隐藏'}` })),
        h('td', {}, h('span', { text: row.modelSummary }), h('span', { className: 'cell-secondary', text: row.accounts.length ? `账号限制 ${row.accounts.length} 项` : '账号未限制' }), open('编辑范围', 'caller-scopes')),
        h('td', {}, limits), h('td', {}, manage)));
    }
    return h('div', {}, groupPanel, rows.length
      ? h('div', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: '调用密钥' }), h('span', { className: 'small-note', text: `当前响应共 ${rows.length} 项` })),
        h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '调用密钥表格，可横向滚动' }, h('table', {},
          h('caption', { className: 'small-note', text: '列表不包含密钥正文；限额用量为本次读取结果，不代表持续实时用量。' }),
          h('thead', {}, h('tr', {}, ['名称', '状态', '模型 / 账号范围', '原生限额', '操作'].map(label => h('th', { scope: 'col', text: label })))), body)))
      : stateBox('暂无调用密钥', '原生服务已返回空列表。新建不会导入或迁移旧密钥。'));
  }

  function renderPluginOperations(state) {
    if (!state.capabilities.data?.shared.includes('plugin-package-operations')) return null;
    const jobs = state.view.data.operations || [];
    return h('section', { className: 'readback', 'aria-label': '插件后台操作记录' }, h('h3', { text: '后台包操作' }),
      h('p', { className: 'small-note', text: '关闭弹窗后操作继续在服务器执行。重新打开记录可查询进度；不确定结果需核对后结束，不会自动重跑。' }),
      jobs.length ? jobs.slice().reverse().map(job => h('div', { className: 'row-actions' },
        h('span', { text: `${job.spec} · ${pluginOperationText(job)}${job.acknowledged ? ' · 已结束核对' : ''}` }),
        button('查看进度', 'open', 'quiet', { 'data-kind': 'plugin-operation', 'data-id': job.id, 'aria-label': `查看插件操作 ${job.id}` })))
        : h('p', { className: 'small-note', text: '暂无后台包操作记录。' }));
  }

  function renderPluginAuthorizationReadback(state) {
    const auth = state.view.data.pluginAuth, stages = state.view.data.pluginStages;
    if (!auth && !stages) return null;
    const panel = h('section', { className: 'readback', 'aria-label': '插件授权与 GitHub 隔离暂存' }, h('h3', { text: '插件授权与 GitHub 首装隔离' }));
    if (auth) {
      panel.append(h('p', { className: 'small-note', text: '授权方法和操作状态来自原生目录；此处只读发现，不输入真实 API key、OAuth code，不自动打开厂商页面。' }));
      if (auth.providers.length) panel.append(h('div', { className: 'small-note' }, auth.providers.map(provider => h('div', {}, h('strong', { text: provider.name || provider.id }), h('span', { text: ` · ${provider.methods.map(method => `${method.type}: ${method.label}`).join(' / ') || '无可用方法'}` })))));
      if (auth.operations.length) panel.append(h('div', { className: 'row-actions' }, auth.operations.slice().reverse().map(row => h('span', { text: `${row.provider} · ${pluginAuthText(row)} · ${row.operation}${row.acknowledged ? ' · 已结束核对' : ''}` }))));
      else panel.append(h('p', { className: 'small-note', text: '暂无插件授权操作记录。' }));
    }
    if (stages) {
      panel.append(h('p', { className: 'small-note', text: 'GitHub 首装只进入隔离暂存区，校验后保持待审核；不会写入正式 plugins/ 或 plugins.json，也不会自动安装。' }));
      if (stages.stages.length) panel.append(h('div', { className: 'row-actions' }, stages.stages.slice().reverse().map(row => h('span', { text: `${row.spec} · ${row.state} · ${row.files} 个文件` }))));
      else panel.append(h('p', { className: 'small-note', text: '暂无 GitHub 隔离暂存记录。' }));
    }
    return panel;
  }

  function renderPlugins(state) {
    const rows = pluginRows(state.view.data);
    if (!rows.length) return h('div', {}, stateBox('暂无原生插件', '原生服务已返回空插件目录。安装须通过单独入口确认，不会自动下载安装。'), renderPluginOperations(state), renderPluginAuthorizationReadback(state));
    const body = h('tbody');
    for (const row of rows) {
      const actions = h('div', { className: 'row-actions' });
      if (row.public) {
        actions.append(button(row.off ? '启用' : '停用', 'open', 'quiet', {
          'data-kind': 'plugin-toggle', 'data-id': row.spec,
          'aria-label': `${row.off ? '启用' : '停用'}插件 ${row.spec}`,
          disabled: state.draftLoad.status === 'loading',
        }));
        actions.append(button('编辑选项', 'open', 'quiet', {
          'data-kind': 'plugin-options', 'data-id': row.spec,
          'aria-label': `编辑插件选项 ${row.spec}`,
          disabled: state.draftLoad.status === 'loading',
        }));
        if (state.capabilities.data?.shared.includes('plugin-package-operations')) {
          for (const [kind, label] of [['plugin-upgrade', '更新'], ['plugin-remove', '移除']]) actions.append(button(label, 'open', 'quiet', {
            'data-kind': kind, 'data-id': row.spec, 'aria-label': `${label}插件包 ${row.spec}`, disabled: state.draftLoad.status === 'loading',
          }));
        }
      } else {
        actions.append(h('span', { className: 'small-note', text: '私有来源只读' }));
      }
      body.append(h('tr', {},
        h('td', {}, h('span', { className: 'cell-title', text: row.spec }), row.sourceRedacted
          ? h('span', { className: 'cell-secondary', text: '来源已脱敏，原始路径不下发' }) : null),
        h('td', {}, h('span', { className: `badge ${row.off ? 'off' : 'on' }`, text: row.off ? '停用' : '启用' }),
          h('span', { className: 'cell-secondary', text: '启用不等于已加载' })),
        h('td', { text: row.optionsConfigured ? '已配置，正文不展示' : '未配置' }),
        h('td', {}, actions)));
    }
    return h('div', { className: 'panel' },
      h('div', { className: 'panel-bar' }, h('h2', { text: '插件目录' }), h('span', { className: 'small-note', text: `当前响应共 ${rows.length} 项` })),
       h('p', { className: 'notice', text: '公共插件支持启停和选项，包操作独立确认并在后台执行。GitHub 首装先隔离暂存；插件授权先只读发现方法与状态，不读取真实密钥。' }),
      h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '原生插件配置表格' }, h('table', {},
        h('caption', { className: 'small-note', text: '代码下载与配置编辑分别确认；插件选项正文不回显。' }),
       h('thead', {}, h('tr', {}, ['原生插件标识', '状态', '选项', '操作'].map((label) => h('th', { scope: 'col', text: label })))), body)), renderPluginOperations(state), renderPluginAuthorizationReadback(state));
  }

  function renderContent(state) {
    const definition = PAGES[state.page];
    const capability = state.page === 'usage' && !summaryUsageMode(state.usageMode) ? 'usage-' + state.usageMode + '-read' : definition.capability;
    if (definition.pending) {
      content.replaceChildren(presentation.localPage(state.page, state));
      content.setAttribute('aria-busy', 'false');
      return;
    }
    if (state.capabilities.status === 'idle' || state.capabilities.status === 'loading') {
      content.replaceChildren(stateBox('正在确认原生能力', '读取共享协议后才允许操作，不会先展示示例数据。', null, true));
    } else if (state.capabilities.status === 'error') {
      content.replaceChildren(stateBox('无法确认原生能力', state.capabilities.error.message, 'initialize'));
    } else if (!state.capabilities.data.shared.includes(capability)) {
      content.replaceChildren(stateBox('原生服务尚未开放此能力', '本页已禁用相关写操作；不会调用未声明的管理接口。', 'initialize'));
    } else if (state.view.status === 'error') {
      const retry = state.view.error?.code === 'ACCESS_DENIED' ? null : 'refresh';
      content.replaceChildren(stateBox(state.view.error?.code === 'ACCESS_DENIED' ? '登录或权限不足' : '列表读取失败',
        state.view.error?.code === 'ACCESS_DENIED'
          ? '服务器拒绝了此管理会话。请在当前页面重新登录，或核对当前账号的管理权限；页面不会持续重试。'
          : state.view.error.message, retry));
    } else if (state.view.status === 'ready') content.replaceChildren(presentation.render(state) || (state.page === 'accounts' ? renderAccounts(state) : state.page === 'quotas' ? renderQuotas(state) : state.page === 'usage' ? renderUsage(state) : state.page === 'plugins' ? renderPlugins(state) : definition.readOnly ? renderRuntime(state) : state.page === 'routing' ? renderRouting(state) : renderTable(state)));
    else content.replaceChildren(stateBox('正在读取原生配置', '请等待当前请求完成。加载中不代表列表为空。', null, true));
    content.setAttribute('aria-busy', String(state.view.status === 'loading' || state.capabilities.status === 'loading'));
  }

  function renderRuntime(state) {
    const table = runtimeTable(state.page, state.view.data);
    const panel = h('div', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: PAGES[state.page].title }), h('span', { className: 'small-note', text: '只读原生数据' })));
    panel.append(h('p', { className: 'notice', text: table.note }));
    if (!table.rows.length) panel.append(stateBox('暂无原生记录', table.empty));
    else panel.append(h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '原生只读数据表' }, h('table', {},
      h('thead', {}, h('tr', {}, table.headings.map((label) => h('th', { scope: 'col', text: label })))),
      h('tbody', {}, table.rows.map((row) => h('tr', {}, row.map((cell) => h('td', { text: cell }))))))));
    return panel;
  }

  function renderUsage(state) {
    if (state.usageMode === 'requests') return renderUsageRequests(doc, { h, button, state });
    if (state.usageMode === 'heatmap') return renderUsageHeatmap(doc, { h, button, state });
    const data = state.view.data, panel = h('div', {});
    panel.append(h('p', { className: 'notice', text: `原生日志周期 ${data.period}；${data.since ? '起始时间 ' + data.since : '服务端未提供起始时间'}。日期边界按服务器时区，不是本机时区。费用只包含已计价请求，未计价不等于免费；无记录不生成趋势。` }));
    for (const table of usageTables(data)) {
      const section = h('section', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: table.title }), h('span', { className: 'small-note', text: '只读原生聚合' })));
      if (table.rows === null) section.append(stateBox('服务器未提供该维度', '不使用空表或 0 冒充统计支持。'));
      else if (!table.rows.length) section.append(stateBox('此周期暂无原生记录', '不会补造调用、费用或时间序列。'));
      else section.append(h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': table.title }, h('table', {},
        h('thead', {}, h('tr', {}, table.columns.map(label => h('th', { scope: 'col', text: label })))),
        h('tbody', {}, table.rows.map(row => h('tr', {}, row.map(cell => h('td', { text: cell }))))))));
      panel.append(section);
    }
    return panel;
  }

  function renderQuotas(state) {
    const canRefresh = state.capabilities.data?.shared.some(value => value.startsWith('quota-refresh-')), rows = state.view.data.quotas;
    const panel = h('section', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: '原生额度读数' }), h('span', { className: 'small-note', text: '列表刷新只读；查询厂商需单独确认' })));
    panel.append(h('p', { className: 'notice', text: canRefresh
      ? '仅已保存且有资格的 Codex / Copilot 账号可主动查询；不会续令牌或切本机 CLI。显示原生读取时间，旧读数不等于刚刚查询，无读数不代表 0。'
      : '服务器未声明受限额度刷新能力，本页只读，不调用原版全页外部刷新接口。' }));
    if (!rows.length) { panel.append(stateBox('尚无额度读数', '不会自动请求厂商、读取本机登录或生成示例额度。')); return panel; }
    panel.append(h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '原生额度与单账号查询' }, h('table', {},
      h('thead', {}, h('tr', {}, ['供应商 / 账号', '原生窗口 / 余额', '读取时间', '操作'].map(label => h('th', { scope: 'col', text: label })))),
      h('tbody', {}, rows.map(row => h('tr', {},
        h('td', {}, h('span', { className: 'cell-primary', text: row.alias || row.user || row.name || row.provider }), h('span', { className: 'cell-secondary', text: row.account || row.provider })),
        h('td', {}, row.error ? h('span', { text: '读取异常；保留原生时间，不视为新查询' }) : row.windows.length
          ? row.windows.map(w => h('div', { text: `${w.name} · ${w.unlimited ? '不限量' : `已用 ${w.used === null ? '未知' : w.used + '%'} / 剩余 ${w.remaining === null ? '未知' : w.remaining + '%'}`}` }))
          : h('span', { text: row.balance || '尚无原生读数（不等于 0）' })),
        h('td', { text: row.readAt || '尚未读取' }), h('td', { className: 'row-actions' }, state.capabilities.data?.shared.includes('quota-refresh-' + row.provider) && row.refreshable
          ? button('查询此账号额度', 'open', '', { 'data-kind': 'quota-refresh', 'data-id': row.account, disabled: state.draftLoad.status === 'loading' })
          : h('span', { className: 'small-note', text: '只读；无受限刷新资格' }))))))));
    return panel;
  }

  function renderAccounts(state, flowsOnly = false) {
    const { accounts, signins } = state.view.data;
    const busy = state.draftLoad.status === 'loading';
    const methods = signins?.methods || [];
    const canStart = signins?.available && !signins.signins.some(pendingSignIn);
    const canManageProvider = provider => state.capabilities.data?.shared.includes(provider === 'codex' ? 'account-manage-codex' : 'account-manage-saved-other');
    const canManage = accounts.some(row => row.manageable && canManageProvider(row.provider));
    const canPolicy = state.capabilities.data?.shared.includes('account-policy-codex');
    const panels = h('div');
    const panel = h('section', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: '原生账号目录' }), h('span', { className: 'small-note', text: '不会复制服务器或本机账号库' })));
    panel.append(h('p', { className: 'notice', text: canManage
      ? '原生保存的账号可启停、按供应商完整排序和移除；每次都需确认。供应商开关独立，其他供应商新增授权和导入尚未开放，不操作本机 CLI 登录。'
      : signins ? `${methods.map(method => method.name).join(' / ') || '原生'} 的新增与续授权已接入；服务器未声明受限账号管理能力，不调用旧版账号写接口。`
        : '服务器未声明受限授权或管理能力，当前只读；不会调用旧版无界接口。' }));
    for (const provider of new Set(accounts.filter(row => row.manageable && canManageProvider(row.provider)).map(row => row.provider))) {
      const name = accounts.find(row => row.provider === provider)?.providerName || provider;
      panel.append(button('调整 ' + name + ' 完整顺序', 'open', '', {
        'data-kind': 'account-arrange', 'data-id': provider, disabled: busy }));
    }
    if (!accounts.length) panel.append(stateBox('暂无原生账号', '原生目录没有列出账号，不会自动发现、导入或迁移本机登录。'));
    else panel.append(h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '原生账号目录' }, h('table', {},
      h('thead', {}, h('tr', {}, ['账号', '供应商', '套餐', '状态', '操作'].map(label => h('th', { scope: 'col', text: label })))),
      h('tbody', {}, accounts.map(row => h('tr', {},
        h('td', { text: row.alias || row.user || row.id }), h('td', { text: row.providerName || row.provider }), h('td', { text: row.plan || '未提供' }),
        h('td', { text: accountStateText(row) }), h('td', { className: 'row-actions' },
          canManageProvider(row.provider) && row.manageable ? [
            button(row.on && !row.paused ? '停用' : '启用', 'open', '', { 'data-kind': row.on && !row.paused ? 'account-off' : 'account-on', 'data-id': row.id, disabled: busy }),
            button('移除', 'open', 'danger', { 'data-kind': 'account-forget', 'data-id': row.id, disabled: busy }),
          ] : null, canPolicy && row.manageable && row.provider === 'codex' ? h('details', {}, h('summary', { text: '账号策略' }),
            h('div', { className: 'row-actions' }, Object.entries(ACCOUNT_POLICY_FORMS).map(([field, form]) =>
              button(form.title, 'open', '', { 'data-kind': 'account-policy-' + field, 'data-id': row.id, disabled: busy })))) : null,
          signins?.renewableAccounts?.includes(row.id)
          ? button('续授权', 'open', '', { 'data-kind': 'signin-renew', 'data-id': row.id, disabled: !canStart || busy })
          : h('span', { className: 'small-note', text: '无共享续授权资格' }))))))));
    if (!flowsOnly) panels.append(panel);
    if (!signins) return panels;
    const flows = h('section', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: '本进程授权操作' }), h('span', { className: 'small-note', text: '原生终态为准' })));
    flows.append(h('p', { className: 'notice', text: '每次操作先确认，再由你主动打开厂商页面；Codex 授权后粘贴完整回环地址，Copilot 授权使用 GitHub 设备码。服务器不会打开浏览器或占用本机回调端口。目录仅在当前进程内保留；重启后记录消失不代表账号未写入。' }));
    if (!signins.available) flows.append(h('p', { className: 'notice warning', text: signins.renewableAccounts === null
      ? '原生账号资格读取失败，新增和续授权已关闭；仍可查看或取消已有操作。'
      : '原生账号发现已关闭或该供应商不可用；本页不会自动开启。已有操作仍可只读核对。' }));
    if (!signins.signins.length) flows.append(stateBox('暂无授权操作', '打开页面和刷新只读取目录，不会自动发起授权。'));
    else flows.append(h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '原生授权操作目录' }, h('table', {},
      h('thead', {}, h('tr', {}, ['操作标识', '类型', '原生状态', '操作'].map(label => h('th', { scope: 'col', text: label })))),
        h('tbody', {}, signins.signins.map(row => h('tr', {}, h('td', {}, h('code', { text: row.operation })), h('td', { text: `${row.agent === 'copilot' ? 'GitHub Copilot' : 'ChatGPT / Codex'} · ${row.renewal ? '续授权' : '新增'}` }),
        h('td', { text: signInStateText(row) }), h('td', { className: 'row-actions' },
          button('查看授权步骤', 'open', '', { 'data-kind': 'signin-status', 'data-id': row.operation, disabled: busy }),
            row.agent === 'codex' && pendingSignIn(row) && !row.finishing ? button('提交回调', 'open', '', { 'data-kind': 'signin-callback', 'data-id': row.operation, disabled: busy }) : null,
          pendingSignIn(row) ? button('取消授权', 'open', '', { 'data-kind': 'signin-cancel', 'data-id': row.operation, disabled: busy }) : null)))))));
    panels.append(flows);
    return panels;
  }

  function renderRouting(state) {
    const rows = routeRows(state.view.data);
    if (!rows.length) return stateBox('暂无原生路由组', '可以从原生模型成员新建路由组；不会生成示例组或自动导入旧 CPA 配置。');
    const labels = { edit: '编辑', copy: '复制', share: '分享文本', delete: '删除', hide: '隐藏', show: '恢复显示', enable: '启用', disable: '停用' };
    return h('div', { className: 'panel' }, h('div', { className: 'panel-bar' }, h('h2', { text: '原生路由组' }), h('span', { className: 'small-note', text: `${rows.length} 项` })),
      h('div', { className: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': '原生路由组表格' }, h('table', {},
        h('thead', {}, h('tr', {}, ['路由组', '来源 / 状态', '策略', '成员 / 规则', '操作'].map((label) => h('th', { scope: 'col', text: label })))),
        h('tbody', {}, rows.map((row) => h('tr', {},
          h('td', {}, h('span', { className: 'cell-title', text: row.name }), h('span', { className: 'cell-secondary', text: row.id })),
          h('td', { text: `${row.source} / ${row.status}` }), h('td', { text: row.routing }),
          h('td', { text: `${row.memberCount} 成员 / ${row.ruleCount} 规则` }),
          h('td', {}, h('div', { className: 'row-actions' }, row.actions.map((action) => button(labels[action], 'open', `quiet${['delete', 'hide'].includes(action) ? ' danger' : ''}`, {
            'data-kind': `routing-${action}`, 'data-id': row.id, disabled: state.draftLoad.status === 'loading', 'aria-label': `${labels[action]} ${row.name}`,
          }))), row.editWarning ? h('span', { className: 'cell-secondary', text: row.editWarning }) : null)))))));
  }

  function addField(container, name, label, value, { type = 'text', hint = '', full = false, multiline = false, required = false, options = null } = {}) {
    const id = `admin-field-${name}`;
    const input = h(options ? 'select' : multiline ? 'textarea' : 'input', {
      id, name, 'data-field': name, type: multiline ? undefined : type,
      autocomplete: 'off', spellcheck: 'false', required: required ? '' : undefined,
      min: type === 'number' ? '0' : undefined, step: type === 'number' ? 'any' : undefined,
      'aria-describedby': hint ? `${id}-hint` : undefined,
    });
    if (options) for (const [key, label] of options) input.append(h('option', { value: key, text: label }));
    input.value = value;
    const field = h('div', { className: `field${full ? ' full' : ''}` }, h('label', { for: id, text: label }), input);
    if (hint) field.append(h('span', { className: 'field-hint', id: `${id}-hint`, text: hint }));
    container.append(field);
    modal.fields.set(name, input);
  }

  function buildModal(state) {
    const draft = state.draft;
    const title = h('h2', { id: 'editor-title', tabindex: '-1', text: draft ? ACTIONS[draft.action].title : '调用密钥操作响应' });
    const close = button('关闭', 'close-dialog', 'quiet', { 'aria-label': '关闭当前操作' });
    const description = h('p', { id: 'editor-description', className: 'small-note' });
    const form = h('form', { id: 'admin-editor-form', autocomplete: 'off' });
    const fields = h('div', { className: 'form-grid' });
    const status = h('div', { className: 'draft-status', 'aria-live': 'polite' });
    const footer = h('div', { className: 'dialog-actions' });
    const body = h('div', { className: 'dialog-body' }, description, form, status);
    modal = { title, close, description, form, fields: new Map(), status, footer, secret: null };
    dialog.replaceChildren(h('div', { className: 'dialog-header' }, title, close), body, footer);
    if (!draft) {
      description.textContent = `原生服务已返回“${state.result.name}”的${({ 'caller-create': '创建', 'caller-rotate': '轮换', 'caller-copy': '取出' })[state.result.kind]}响应。密钥只保留在当前结果中；显示或复制共用一次机会，关闭即清空。`;
      body.append(h('p', { className: 'secret-warning', text: '不会自动显示或自动复制。请在可信环境下选择一种方式；关闭后仅能重新明确确认取出，不能自动找回。' }));
      modal.secret = h('pre', { className: 'secret-value', hidden: true, tabindex: '0', 'aria-label': '本次操作返回的调用密钥' });
      body.append(modal.secret);
      return;
    }
    if (draft.policyDraft) {
      const editor = draft.policyDraft, definition = ACCOUNT_POLICY_FORMS[editor.field];
      description.textContent = accountPolicyConfirmation(draft);
      form.append(h('p', { className: 'small-note', text: `稳定标识：${editor.target.id}` }));
      if (editor.field === 'concurrency') {
        addField(fields, 'mode', '并发模式', draft.values.mode, { options: [['inherit', '跟随供应商'], ['unlimited', '不限制'], ['limit', '自定义上限']] });
        addField(fields, 'value', '自定义并发上限', draft.values.value, { type: 'number', hint: '仅“自定义上限”使用此值，必须是 1-1000 的整数。' });
      } else {
        if (editor.field === 'window') {
          addField(fields, 'window', '原生窗口名称', draft.values.window, { required: true, hint: '填入原生额度窗口名称。名称去空白、转小写；请同时核对本次上限。' });
          form.append(h('p', { className: 'small-note', text: '现有窗口覆盖：' + (Object.entries(editor.baseline.windows).map(([key, value]) => `${key} = ${value}%`).join('；') || '无') }));
        }
        addField(fields, 'value', definition.title, draft.values.value, { multiline: editor.field === 'models', full: editor.field === 'models',
          type: ['cap', 'window'].includes(editor.field) ? 'number' : 'text', required: ['cap', 'window'].includes(editor.field), hint: definition.hint });
      }
    } else if (draft.quotaDraft) {
      description.textContent = quotaConfirmation(draft);
      form.append(h('p', { className: 'small-note', text: `稳定标识：${draft.quotaDraft.target.account} · 原读取时间：${draft.quotaDraft.target.readAt || '尚无读数'}` }));
    } else if (draft.accountDraft) {
      description.textContent = accountConfirmation(draft);
      if (draft.accountDraft.target) form.append(h('p', { className: 'small-note', text: `稳定标识：${draft.accountDraft.target.id} · ${accountStateText(draft.accountDraft.target)}` }));
      if (draft.action === 'account-arrange') {
        modal.accountOrder = h('div', { role: 'list', 'aria-label': '待确认的完整账号顺序' });
        form.append(modal.accountOrder);
      }
    } else if (draft.signinDraft) {
      const flow = draft.signinDraft, row = flow.detail;
      if (draft.action === 'signin-start' || draft.action === 'signin-renew') {
        description.textContent = draft.action === 'signin-renew'
          ? `确认续授权“${draft.targetName}”？必须登录同一个原生账号；标识、启停、暂停和顺序保持不变。不会修改本机 CLI 登录、调用密钥或代理。`
          : `确认创建一次 ${flow.agent === 'copilot' ? 'GitHub Copilot 设备码' : 'ChatGPT / Codex'} 授权流程？确认只生成原生授权步骤，不会自动打开外部网页；完成厂商登录并明确完成设备授权后，才可能保存服务器账号。不覆盖已有账号或本机登录。`;
        form.append(h('p', { className: 'small-note', text: `本次操作标识：${flow.operation} · ${flow.agent === 'copilot' ? 'GitHub Copilot' : 'ChatGPT / Codex'}。关闭此确认窗口不会发起授权。` }));
      } else {
        description.textContent = `当前原生状态：${signInStateText(row)}。这是打开时的快照；跨端变化不会覆盖本次确认版本。`;
        if (draft.action === 'signin-status' && row.url) {
          form.append(h('p', {}, h('a', { href: row.url, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', text: '主动打开 ChatGPT / Codex 官方授权页面' })),
            h('p', { className: 'notice', text: '在厂商页面完成登录。跳转到 localhost 回调页后，即使显示无法连接，也只复制地址栏的完整地址。关闭此详情后选择“提交回调”。不要把回调地址发到聊天或日志。' }));
        }
        if (draft.action === 'signin-status' && row.agent === 'copilot' && row.deviceURL && row.deviceCode) {
          form.append(h('p', {}, h('a', { href: row.deviceURL, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer', text: '主动打开 GitHub 官方设备授权页面' })),
            h('p', { className: 'notice', text: `请在 GitHub 官方页面输入一次性设备码：${row.deviceCode}。完成后返回本页，状态会通过实时通知或刷新读取；不会粘贴回调，也不会自动重发设备请求。` }));
        }
        if (draft.action === 'signin-callback') {
          form.append(h('p', { className: 'notice warning', text: '仅粘贴本次厂商授权产生的完整回环地址；含一次性 code。只提交一次，不保存到日志或浏览器存储。接口接收不代表已授权成功。' }));
          addField(fields, 'callbackURL', '完整厂商回调地址', '', { type: 'password', full: true, required: true, hint: '在本机地址栏复制 http://localhost:端口/auth/callback?...；不发送给其他地址。' });
        }
        if (draft.action === 'signin-cancel') form.append(h('p', { className: 'notice warning', text: '确认取消本次待处理流程？不删除账号、不撤销已落盘的授权。若原生已先完成，取消不能回退，应按读回终态核对。' }));
      }
    } else if (draft.routingDraft) {
      const route = draft.routingDraft;
      description.textContent = `${ACTIONS[draft.action].title}。${route.warnings.join(' ')}${['create', 'edit'].includes(route.action) ? '分别编辑匹配、调度、权重和条件规则；确认保存前不会改变服务器配置。' : '仅点击最终确认按钮才发送一次原生变更。'}`;
      if (route.action === 'copy') addField(fields, 'name', '新组显示名称（可留空）', draft.values.name, { full: true, hint: '留空使用原生默认副本名称；服务端生成新标识。新组默认启用，原组不变。' });
      if (route.action === 'import') addField(fields, 'text', 'Magpie 原生分享文本', draft.values.text, { full: true, multiline: true, required: true, hint: '粘贴格式版本 1 的 routing-group 文本，不填写 URL。不自动复制、下载或导入其他配置。' });
      if (route.action === 'share') {
        addField(fields, 'shareText', '分享文本（确认后生成，可手动复制）', '', { full: true, multiline: true });
        modal.fields.get('shareText').readOnly = true;
      }
      if (route.action === 'template') {
        const available = route.context.templateChoices.filter((item) => item.available);
        addField(fields, 'template', '原生可用模板', draft.values.template, { required: true, options: [['', '请选择'], ...available.map((item) => [item.kind, `${item.name} · ${item.memberCount} 个成员`])] });
        addField(fields, 'name', '新组显示名称（可留空）', draft.values.name);
        const needs = { provider: '需要一个可用供应商', providers: '需要更多供应商', cheap: '需要可用的轻量模型' };
        for (const item of route.context.templateChoices.filter((item) => !item.available)) form.append(h('p', { className: 'small-note', text: `${item.name}：${needs[item.need] || '当前原生模型目录不满足条件或模板尚不支持'}` }));
        if (!available.length) form.append(h('p', { className: 'notice', text: '当前原生目录没有可创建模板，请先配置服务器模型；本页不提供预设或示例成员。' }));
      }
      if (route.action === 'arrange') {
        modal.routingOrder = h('div', { className: 'field full', role: 'list', 'aria-label': '完整原生路由顺序' });
        fields.append(modal.routingOrder);
      }
      if (['create', 'edit'].includes(route.action)) {
        addField(fields, 'id', '原生路由标识', draft.values.id, { required: true, hint: '已有标识不可改名；新建不使用 auto- 保留前缀。' });
        modal.fields.get('id').readOnly = route.action === 'edit';
        addField(fields, 'name', '显示名称', draft.values.name);
        addField(fields, 'routing', '路由策略', draft.values.routing, { options: [['', '智能路由'], ['order', '顺序'], ['rotate', '轮换'], ['usage', '最少使用'], ['pace', '用量节奏'], ['weight', '权重'], ['manual', '手动选择']] });
        addField(fields, 'members', '明确成员', draft.values.members, { full: true, multiline: true, hint: '每行一个原生 provider/model 或 group/id；动态匹配成员保留在 match 中，不固化。' });
        const routingFields = h('div', { className: 'field full routing-form' });
        fields.append(routingFields);
        modal.routingForm = mountRoutingForm(h, routingFields, patch => store.updateDraft(patch));
        const choices = [...route.context.models.map((m) => m.id), ...route.context.deciderIDs];
        if (choices.length) form.append(h('details', {}, h('summary', { text: `查看原生可选模型标识（${choices.length}）` }), h('pre', { className: 'small-note', text: choices.join('\n') })));
      }
    } else if (draft.pluginDraft) {
      const plugin = draft.pluginDraft.plugin;
      description.textContent = draft.action === 'plugin-operation' ? '查询服务器后台包操作；关闭弹窗不会中断已受理的操作。'
        : PLUGIN_PACKAGE_ACTIONS.includes(draft.action)
        ? (draft.action === 'plugin-create' ? '安装服务器 npm 插件包。下载并安装代码可能持续数分钟；不会自动迁移账号或恢复供应商模型选择。'
          : `确认${draft.action === 'plugin-remove' ? '移除' : '更新'}服务器插件包“${plugin.spec}”？有迁移账号或包来源冲突时拒绝操作。不会自动搬回账号。`)
        : draft.action === 'plugin-toggle'
        ? `确认${draft.desiredOff ? '停用' : '启用'}公共插件“${plugin.spec}”？只改变原生配置开关，不启动、下载或更新插件。`
        : `为公共插件“${plugin.spec}”整体替换选项。原生当前选项正文不会下发或回显；必须输入完整 JSON 对象，空对象表示清空选项。`;
      form.append(h('p', { className: 'small-note', text: `稳定标识：${plugin.spec}` }));
      if (draft.action === 'plugin-create') addField(fields, 'spec', 'npm 插件标识', draft.values.spec, {
        full: true, required: true, hint: '例如 @scope/package@1.2.3。首次 GitHub 来源安装尚待隔离暂存接入；已存在的包请用更新入口。',
      });
      if (draft.action === 'plugin-options') addField(fields, 'options', '完整 JSON 选项对象', draft.values.options, {
        full: true, multiline: true, required: true,
        hint: '按原始 JSON 提交，保留大整数；不是合并补丁。重复字段、非对象和原生保留字段由服务端拒绝。选项正文不会进入读回或日志。',
      });
      fields.append(h('p', { className: 'field full notice warning', text: '安装/更新会下载代码，移除会删除服务器插件包；仅在最终确认后执行。不授权插件、不迁移账号、不改密钥或中转。断线、版本冲突或应答不确定时只读核对，不自动重发。' }));
    } else if (draft.action === 'provider-create') {
      description.textContent = '仅创建新供应商。此表单不会用于覆盖已有供应商的高级配置。';
      addField(fields, 'id', '供应商标识', draft.values.id, { required: true, hint: '使用原生配置中的唯一标识。' });
      addField(fields, 'name', '显示名称', draft.values.name, { required: true });
      addField(fields, 'chat', '对话接口地址', draft.values.chat, { full: true, required: true, type: 'url', hint: '完整 HTTP(S) 地址；地址中不能嵌入用户名或密码。' });
      addField(fields, 'models', '模型标识', draft.values.models, { full: true, multiline: true, hint: '每行一个模型标识，也可用逗号分隔；本页不生成模型。' });
      addField(fields, 'key', '供应商密钥', draft.values.key, { full: true, type: 'password', hint: '仅在此次新建请求中提交；不读取或展示已有供应商的密钥对象。' });
    } else if (draft.sensitiveDraft) {
      const fieldsMeta = draft.sensitiveDraft.provider.fields, chosen = fieldsMeta[draft.values.field];
      description.textContent = '每次只处理一个敏感项。默认保留，不回填旧正文；选择替换会整体替换该项，其他配置原样保留。不会测试连接、刷新目录或发送推理。';
      addField(fields, 'field', '要处理的敏感项', draft.values.field, { options: Object.entries(PROVIDER_SENSITIVE_FIELDS).filter(([k]) => fieldsMeta[k].editable).map(([k, label]) => [k, label]) });
      addField(fields, 'mode', '本次操作', draft.values.mode, { options: [['keep', '保留，不写入'], ['replace', '替换为本次输入'], ['clear', draft.values.field === 'proxy' ? '清除此项，跟随全局代理' : '明确清除此项']] });
      fields.append(h('p', { className: 'field full small-note', text: `当前${chosen?.set ? '已设置' : '未设置'}${['headers', 'extraBody'].includes(draft.values.field) ? `，${chosen?.count ?? 0} 项` : ''}。不展示原值，未提及的其他敏感项保持。` }));
      if (draft.values.mode === 'replace') {
        if (draft.values.field === 'accessKey') {
          addField(fields, 'accessId', '新的 AccessKey ID', draft.values.accessId, { required: true });
          addField(fields, 'secret', '新的 Secret', draft.values.secret, { type: 'password', required: true });
        } else {
          const json = ['headers', 'extraBody'].includes(draft.values.field);
          addField(fields, 'replacement', json ? '新的完整 JSON 对象' : '新的敏感值', draft.values.replacement, { full: true, multiline: json, type: 'password', required: true,
            hint: json ? '整体替换此项；不是合并。JSON 数字按原始字节提交，重复字段和 ExtraBody 保留字段由原生拒绝。切换项或操作会清空输入。' : '只提交此次输入；提交后立即从表单状态清空，不写入浏览器存储。' });
        }
      }
      fields.append(h('p', { className: 'field full notice warning', text: '替换/清除会影响后续请求。必填主密钥不能清除；原生将拒绝无效状态。断线不提交，冲突或应答不确定只读核对，绝不自动重发；存在性不能证明秘密值相同。' }));
    } else if (draft.action === 'provider-configure') {
      const config = draft.providerDraft.provider.configuration;
      description.textContent = '只提交本次实际改动；供应商 ID 不变。密钥、账号、Headers、ExtraBody、代理、CLI 登录与模型选用不进入表单。保存不刷新模型或发送测试推理。';
      let section = '';
      for (const f of PROVIDER_CONFIGURATION_FIELDS) {
        if (!own(draft.values, f.id)) continue;
        if (section !== f.group) { section = f.group; fields.append(h('h3', { className: 'field full', text: section })); }
        const options = f.id === 'nativeCompaction' && !config.carriesCompaction && draft.values[f.id] !== 'true'
          ? [['false', '当前协议不支持开启']] : f.options;
        addField(fields, f.id, f.label, draft.values[f.id], { options, full: ['url', 'list'].includes(f.type),
          multiline: f.type === 'list', required: f.required, type: ['integer', 'nullable', 'number'].includes(f.type) ? 'number' : f.type === 'url' ? 'url' : 'text', hint: f.hint || '' });
      }
      if (config.locked.length) fields.append(h('p', { className: 'field full notice warning', text: `以下字段含受保护地址或当前版本不能无损编辑的值，原样保留：${config.locked.join('、')}。被隐藏的正文不进入草稿或界面。` }));
      fields.append(h('p', { className: 'field full notice warning', text: '修改接口与调度会影响后续请求。点击“确认保存配置”才发送一次带编辑版本的变更；断线暂停，版本冲突或结果不明时只读核对，不自动重发。' }));
    } else if (draft.action === 'provider-edit') {
      description.textContent = '只修改供应商显示名称。接口地址、密钥、Headers、ExtraBody、代理、账号和额度字段不会进入本页草稿；原生服务会保留未提交字段。';
      addField(fields, 'name', '供应商显示名称', draft.values.name, { full: true, required: true });
    } else if (MODEL_SETTINGS_ACTIONS.includes(draft.action)) {
      const { provider, model } = draft.providerDraft, defaults = !model;
      description.textContent = defaults ? '这些 * 默认值影响本供应商所有没有单独覆盖的模型。保留每个模型自己的覆盖；不会修改账号、接口或本机 CLI 配置。'
        : `编辑模型“${draft.targetName}”。原生保存可能部分成功；本页保留同级与 * 默认覆盖，结果不明时按字段核对，不自动重发。`;
      const key = model?.id || '*';
      for (const [name, label, map] of [['context', '默认上下文 Token', 'contexts'], ['output', defaults ? '默认最大输出 Token' : '单模型最大输出 Token', 'outputs'], ['compact', defaults ? '默认压缩阈值 Token' : '单模型压缩阈值 Token', 'compacts']]) {
        if (!own(draft.values, name)) continue;
        const inherited = !defaults && provider[map]['*'] ? ` 供应商 * 覆盖：${provider[map]['*']}。` : '';
        addField(fields, name, label, draft.values[name], { type: 'number', hint: `留空或 0 删除 ${key} 的此项覆盖，恢复继承；不是关闭输出或关闭压缩。${inherited}` });
        const input = modal.fields.get(name); input.setAttribute('step', '1'); input.setAttribute('max', String(Number.MAX_SAFE_INTEGER));
      }
      if (model) {
        fields.append(h('p', { className: 'field full small-note', text: `原生当前报告上下文：${model.context ?? '未报告'}；生效输出：${model.output ?? '未报告'}。输出可能受上下文裁剪，不用生效值覆盖保存值。` }));
        if (own(draft.values, 'api')) addField(fields, 'api', '单模型协议覆盖', draft.values.api, { options: [['', '自动（原生目录及供应商协议）'], ...modelAPIChoices(provider).map(api => [api, api])], hint: `目录声明：${(model.auto || []).join('、') || '未报告'}；保存不发送协议探测请求。` });
        else fields.append(h('p', { className: 'field full small-note', text: '当前供应商没有多个可编辑协议，或存在未知协议值；不提交协议覆盖。' }));
        addField(fields, 'same', '自动路由组按此模型归并', draft.values.same, { full: true, hint: `最多 80 字符；留空恢复原生归并（${model.merge || model.id}）。影响自动路由组，不改变上游模型 ID。` });
        addField(fields, 'reasonless', '推理请求策略', draft.values.reasonless, { options: [['false', '遵循原生推理级别'], ['true', '不发送推理字段']], hint: '开启“不发送”会按原生语义清除本模型已选推理级别；再关闭时恢复原生全部级别，不自动找回旧选择。' });
        if (own(draft.values, 'kind')) addField(fields, 'kind', '生成类型覆盖', draft.values.kind, { options: [['', '跟随厂商目录或原生命名规则'], ['image', '图像'], ['video', '视频']], hint: '这是输出生成类型，不是是否能读取图片；本页不会生成图片/视频。' });
        else fields.append(h('p', { className: 'field full small-note', text: '当前原生供应商不支持指定生成类型，或存在未知类型；原样保留。' }));
      }
      fields.append(h('p', { className: 'field full notice warning', text: '确认后保存原生模型配置。任何未确认或部分成功只读核对；不借保存执行付费推理、目录刷新或真实压缩。' }));
    } else if (draft.action === 'provider-model-name') {
      description.textContent = `只修改模型“${draft.targetName}”的显示名称；清空后恢复原生模型名称。`;
      addField(fields, 'modelName', '模型显示名称', draft.values.modelName, { full: true, hint: '最多 80 个字符；不会改变模型标识、接口、密钥或账号配置。' });
    } else if (draft.action === 'provider-model-efforts') {
      description.textContent = `编辑模型“${draft.targetName}”的推理级别保留集合。留空表示恢复原生提供的全部级别。`;
      addField(fields, 'efforts', '保留的推理级别', draft.values.efforts, { full: true, multiline: true, hint: '每行一个级别；只允许原生模型已提供的级别，未知模型使用 none、minimal、low、medium、high、xhigh、max。' });
    } else if (draft.action === 'provider-model-images') {
      description.textContent = `设置模型“${draft.targetName}”是否支持图片输入。`;
      addField(fields, 'images', '图片能力', draft.values.images, { options: [['auto', '跟随原生目录'], ['false', '不支持图片'], ['true', '支持图片']] });
    } else if (draft.action === 'provider-model-selection') {
      description.textContent = '自动选用遵循原生默认策略，不等于全选。全部不选会停止此供应商模型的服务；仅改变模型选用，不改账号和调用密钥范围。';
      addField(fields, 'mode', '选用策略', draft.values.mode, { options: [['auto', '原生自动选用'], ['explicit', '明确选择列表'], ['none', '全部不选']] });
      addField(fields, 'models', '明确选择的模型 ID', draft.values.models, { full: true, multiline: true,
        hint: '每行一个；只在明确选择模式生效。保留已存在但暂时未列出的选择，不新增未知模型。' });
      fields.append(h('p', { className: 'small-note', text: `当前目录：${draft.providerDraft.provider.models.map(m => m.id).join('、') || '原生未列出模型'}` }));
    } else if (draft.action === 'provider-model-context') {
      description.textContent = `只更改“${draft.targetName}”的上下文覆盖；其他模型及供应商通配设置保持。它会影响目录与路由判断，不会扩展厂商实际能力。`;
      addField(fields, 'context', '上下文 Token 数', draft.values.context, { full: true, type: 'number',
        hint: `正整数；留空取消此模型覆盖。原生目录 ${draft.providerDraft.model.listed || '未报告'}，当前生效 ${draft.providerDraft.model.context || '未报告'}；取消后可继承供应商通配值。` });
    } else if (draft.action === 'provider-model-price') {
      description.textContent = '费用按美元 / 百万 Token 记录，仅影响原生用量估算，不是厂商账单；本操作不发送推理请求。恢复目录计价与全部填写 0（免费）不同。';
      addField(fields, 'priceMode', '计价来源', draft.values.priceMode, { full: true, options: [['list', '恢复原生目录计价'], ['custom', '自定义完整价格']] });
      for (const [name, label] of [['input', '输入'], ['output', '输出'], ['cache_read', '缓存读取'], ['cache_write', '缓存写入'], ['cache_write_1h', '一小时缓存写入']]) {
        addField(fields, name, `${label}（美元 / 百万 Token）`, draft.values[name], { type: 'number', required: true });
      }
      addField(fields, 'tiers', '长上下文阶梯价格（完整 JSON）', draft.values.tiers, { full: true, multiline: true,
        hint: '[] 表示无阶梯。每项包含 above、input、output、cache_read、cache_write，可含 cache_write_1h；above 必须按正整数递增。未知字段拒绝保存。' });
    } else if (CALLER_GROUP_ACTIONS.includes(draft.action)) {
      const group = draft.callerDraft.group;
      if (draft.action === 'caller-group-delete') {
        description.textContent = `确认删除账号分组“${group.name}”？仍被调用密钥引用的分组会被 Magpie 拒绝删除，不会自动从密钥中移除。`;
        form.append(h('p', { className: 'small-note', text: `稳定分组标识：@${group.id}；排除引用：!@${group.id}` }));
      } else {
        description.textContent = draft.action === 'caller-group-create'
          ? '新建一个稳定账号集合。分组只保存账号或供应商密钥的稳定标识，不保存显示名称推断值。'
          : `编辑账号分组“${group.name}”。保存后所有引用 @${group.id} 或 !@${group.id} 的调用密钥会立即按新成员生效。`;
        addField(fields, 'name', '分组名称', draft.values.name, { full: true, required: true,
          hint: '1–80 个字符，不能以 @ 或 ! 开头，不能包含 /。' });
        addField(fields, 'accounts', '分组账号', draft.values.accounts, { full: true, multiline: true,
          hint: '每行一个稳定账号标识，例如 provider/stable-account。不能嵌套分组或填写排除项。' });
        const accounts = draft.callerDraft.choices?.accounts || [];
        form.append(h('details', { className: 'caller-menu' }, h('summary', { text: `查看账号目录（${accounts.length}）` }),
          h('pre', { className: 'caller-choices', text: accounts.map(item => `${item.id}  ${item.name}`).join('\n') || '当前原生目录没有可选择账号。' })));
      }
    } else if (draft.action === 'caller-create' || draft.action === 'caller-rename') {
      description.textContent = draft.action === 'caller-create'
        ? '创建一个新的 API 密钥。可留空自定义密钥，由原生服务生成；范围与限额可在创建后从表格的“编辑”和“更多”中设置。只有本次成功响应中的密钥提供一次显示或复制。'
        : '只修改名称，不修改密钥正文、模型限制或其他高级配置。';
      addField(fields, 'name', '名称', draft.values.name, { full: true, required: true,
        hint: draft.action === 'caller-create' ? '用于识别调用方，例如“Codex 桌面端”或“服务器任务”。' : '' });
      if (draft.action === 'caller-create') addField(fields, 'secret', '自定义密钥（可选）', draft.values.secret, {
        full: true, type: 'password', hint: '留空时由 Magpie 生成。请勿填写从其他密钥复制来的旧值。',
      });
    } else if (draft.callerDraft && !['caller-toggle', 'caller-delete'].includes(draft.action)) {
      const caller = draft.callerDraft;
      if (draft.action === 'caller-scopes') {
        description.textContent = `“${draft.targetName}”的模型范围和账号范围分开保存，并非原子操作。只发送变化字段；任一步失败后必须读回核对，不自动重试。留空表示取消该类限制。`;
        for (const [field, label] of [['models', '模型范围'], ['accounts', '账号范围']]) {
          addField(fields, field, label, draft.values[field], { full: true, multiline: true,
            hint: '每行一个原生标识。保留未列出的现有标识；账号存在性与别名解析仍由原生服务校验。' });
          form.append(h('details', { className: 'caller-menu' }, h('summary', { text: `查看${label}目录（${caller.choices[field].length}）` }),
            h('pre', { className: 'caller-choices', text: caller.choices[field].map(item => `${item.id}  ${item.name}`).join('\n') || '原生目录为空，不生成示例项。' })));
        }
        if (caller.choices.groups.length) form.append(h('details', { className: 'caller-menu' }, h('summary', { text: `账号分组（${caller.choices.groups.length}）` }),
          h('pre', { className: 'caller-choices', text: caller.choices.groups.map(group =>
            `@${group.id}  ${group.name}（使用）\n!@${group.id}  ${group.name}（排除）`).join('\n') })));
      } else if (draft.action === 'caller-aliases') {
        description.textContent = `为“${draft.targetName}”设置仅对该密钥生效的模型名称。左侧名称会出现在 /v1/models，右侧必须是该密钥范围内可用的原生模型标识。`;
        addField(fields, 'aliases', '模型名称映射', draft.values.aliases, { full: true, multiline: true,
          hint: '每行一个 name=provider/model；名称不能带空白、* 或 re: 前缀，目标不能包含通配符或正则。' });
        form.append(h('details', { className: 'caller-menu' }, h('summary', { text: `查看模型目录（${caller.choices.models.length}）` }),
          h('pre', { className: 'caller-choices', text: caller.choices.models.map(item => `${item.id}  ${item.name}`).join('\n') || '原生目录为空。' })));
      } else if (draft.action === 'caller-quotas') {
        description.textContent = `控制“${draft.targetName}”是否可通过调用密钥读取额度，不刷新或重置账号本身的额度。`;
        addField(fields, 'quotas', '额度可见性', draft.values.quotas, { options: [['false', '不允许查看额度'], ['true', '允许查看额度']] });
      } else if (draft.action === 'caller-access') {
        description.textContent = `只读密钥仅可读取额度、用量和状态，不能使用模型或 MCP，也不能执行管理写入。旧版 LAN 共享密钥不能设为只读。`;
        addField(fields, 'readOnly', '访问权限', draft.values.readOnly, { options: [['false', '完整权限'], ['true', '只读']] });
      } else if (draft.action === 'caller-concurrency') {
        description.textContent = `限制“${draft.targetName}”同时执行的请求数；超出的请求排队并按顺序进入。0 表示不限制。`;
        addField(fields, 'maxConcurrency', '同时请求上限', draft.values.maxConcurrency, { type: 'number', required: true,
          hint: '0–1000 的整数；0 为不限制。' });
      } else if (draft.action === 'caller-tier') {
        description.textContent = `指定“${draft.targetName}”请求使用的服务层级。跟随请求时保留调用方自己的 service_tier；供应商不支持该层级时不会伪造支持。`;
        addField(fields, 'serviceTier', '服务层级', draft.values.serviceTier, { options: [
          ['', '跟随请求'], ['default', '标准 Standard'], ['priority', 'Fast / priority'], ['ultrafast', 'Ultrafast'],
        ] });
      } else if (draft.action === 'caller-mcp') {
        description.textContent = `限制“${draft.targetName}”可使用的 MCP 服务器和工具。每行一个 server 或 server/tool；空表示全部，单行 - 表示全部禁用。`;
        addField(fields, 'mcp', 'MCP 范围', draft.values.mcp, { full: true, multiline: true,
          hint: '示例：magpie-browser、github/create_issue。不能把 - 与其他项同时保存。' });
        form.append(h('details', { className: 'caller-menu' }, h('summary', { text: `查看 MCP 目录（${caller.mcpChoices.length}）` }),
          h('pre', { className: 'caller-choices', text: caller.mcpChoices.map(server =>
            [server.name, ...server.tools.map(tool => `${server.name}/${tool}`)].join('\n')).join('\n') || '服务器未列出 MCP。' })));
      } else if (draft.action === 'caller-limit') {
        description.textContent = `“${draft.targetName}”的第 ${caller.index + 1} 个限额窗口。最多五个不同窗口，零表示该维度不设上限；至少设置 Token 或费用上限之一。累计 total 只在手动重置时重新计数。`;
        addField(fields, 'period', '周期', draft.values.period, { options: [
          ['day', '每日'], ['week', '每周'], ['month', '每月'], ['days', '自定义天数'],
          ['hours', '自定义小时'], ['total', '累计（永久窗口）'],
        ] });
        addField(fields, 'cacheReads', '缓存读取', draft.values.cacheReads, { options: [['false', '不计入缓存读取 Token'], ['true', '计入缓存读取 Token']] });
        addField(fields, 'days', '天数', draft.values.days, { type: 'number', hint: '仅自定义天数使用：1–3650 整数。' });
        addField(fields, 'hours', '小时数', draft.values.hours, { type: 'number', hint: '仅自定义小时使用：1–8760 整数。' });
        addField(fields, 'tokens', 'Token 上限', draft.values.tokens, { type: 'number', required: true, hint: '非负安全整数；0 表示不设此项。' });
        addField(fields, 'cost', '费用上限（美元）', draft.values.cost, { type: 'number', required: true, hint: '原生精度为小数点后四位；0 表示不设此项。' });
        addField(fields, 'models', '计入此限额的模型', draft.values.models, { full: true, multiline: true,
          hint: '留空表示此密钥的全部调用。每行一个模型标识或 provider/*；路由组选择不会作为模型范围保存。' });
        form.append(h('details', { className: 'caller-menu' }, h('summary', { text: `查看模型目录（${caller.choices.models.length}）` }),
          h('pre', { className: 'caller-choices', text: caller.choices.models.filter(item => !item.group).map(item => `${item.id}  ${item.name}`).join('\n') || '原生目录为空。' })));
      } else {
        description.textContent = ({
          'caller-rotate': `确认轮换“${draft.targetName}”？旧密钥会立即失效，需要手动更新所有调用方。`,
          'caller-copy': `确认从原生服务取出“${draft.targetName}”的密钥正文？这不会轮换密钥。正文仅临时保留，随后仍需主动显示或复制。`,
          'caller-limit-delete': `确认移除“${draft.targetName}”第 ${caller.index + 1} 个限额？其他窗口保持不变；移除会放宽调用限制。`,
          'caller-limit-reset': `确认重置“${draft.targetName}”第 ${caller.index + 1} 个窗口的用量起点？这不是删除统计日志，且不能通过列表证明上一次重置结果。`,
          'caller-move-up': `确认将“${draft.targetName}”上移一位？调用密钥列表顺序保存在全部密钥共用的原生配置中。`,
          'caller-move-down': `确认将“${draft.targetName}”下移一位？调用密钥列表顺序保存在全部密钥共用的原生配置中。`,
        })[draft.action];
      }
      if (caller.key?.lan && draft.action === 'caller-rotate') form.append(h('p', { className: 'notice warning', text: '该密钥关联原生旧 LAN 镜像；轮换同时影响该镜像。' }));
    } else if (draft.action === 'provider-details') {
      description.textContent = '仅展示经过安全投影的供应商信息。密钥、Headers、ExtraBody、代理、账号和额度配置不会出现在网页状态或草稿中。';
      const details = h('dl', { className: 'details' });
      for (const [label, value] of [['标识', text(draft.details.id)], ['名称', draft.details.name], ['状态', draft.details.off ? '停用' : '启用']]) {
        details.append(h('dt', { text: label }), h('dd', { text: value }));
      }
      for (const [label, value] of [['对话地址', draft.details.chat], ['响应地址', draft.details.responses], ['Anthropic', draft.details.anthropic]]) {
        details.append(h('dt', { text: label }), h('dd', {}, value
          ? h('a', { href: value, target: '_blank', rel: 'noopener noreferrer', text: value })
          : h('span', { text: '未提供有效 HTTP(S) 地址' })));
      }
      details.append(h('dt', { text: '模型标识' }), h('dd', { text: draft.details.models.map((model) => model.id).join('、') || '未列出模型' }));
      form.append(details);
    } else {
      const deletion = draft.action.endsWith('-delete');
      description.textContent = deletion
        ? `确定要删除“${draft.targetName}”吗？此操作无法撤销；使用该密钥的调用将立即被拒绝。仅点击“删除密钥”才提交。`
        : `确认${draft.desiredOff ? '停用' : '启用'}“${draft.targetName}”？操作基于本次打开时重新读取的原生状态。`;
      if (draft.callerDraft?.key?.lan && deletion) form.append(h('p', { className: 'notice warning', text: '该密钥关联原生旧 LAN 镜像；删除同时影响该镜像。' }));
    }
    form.append(fields);
  }

  function renderModal(state) {
    if (state.page === 'providers' && state.draft?.action === 'provider-create' && state.draft.status === 'editing') {
      // The shared provider dialog owns the staged create form.
      // Store draft remains the source of the operation lock and revision.
      if (createDraftToken !== state.draft.token) {
        createDraftToken = state.draft.token;
        presentation.openCreate(state.draft.targetName || '', returnFocus);
      }
      return;
    }
    const key = state.draft ? `draft-${state.draft.token}${state.draft.sensitiveDraft ? '-' + state.draft.values.field + '-' + state.draft.values.mode : ''}` : state.result ? 'caller-result' : null;
    if (!key) {
      createDraftToken = null;
      if (modalKey) {
        ++secretOperation;
        revealedSecret = null;
        secretFeedback = '';
        clearModalSecrets();
        dialog.replaceChildren();
        if (dialog.open) dialog.close();
        (returnFocus?.isConnected ? returnFocus : pageTitle).focus();
      }
      modalKey = null;
      modal = null;
      return;
    }
    const changed = key !== modalKey;
    if (changed) {
      if (!dialog.open && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement) returnFocus = doc.activeElement;
      ++secretOperation;
      revealedSecret = null;
      secretFeedback = '';
      clearModalSecrets();
      modalKey = key;
      buildModal(state);
      if (!dialog.open) dialog.showModal();
    }
    if (state.result) {
      modal.close.disabled = false;
      modal.status.replaceChildren(h('p', { text: secretFeedback || (state.result.consumed ? '一次性操作已使用；本页不会再次提供密钥正文。' : state.result.available ? '密钥尚未显示或复制。' : '此响应没有可展示的密钥正文，请核对原生状态；不要自动重复创建。') }));
      modal.secret.hidden = revealedSecret === null;
      modal.secret.textContent = revealedSecret || '';
      replaceFooter([button('显示一次', 'show-secret', '', { disabled: !state.result.available }), button('复制一次', 'copy-secret', 'primary', { disabled: !state.result.available }), button('关闭并清空', 'close-dialog')]);
    } else {
      const draft = state.draft;
      const locked = LOCKED_STATUSES.has(draft.status);
      modal.close.disabled = locked;
      for (const [name, input] of modal.fields) {
        input.disabled = draft.status !== 'editing' && !(name === 'shareText' && draft.status === 'exported');
        const value = draft.values[name] ?? '';
        if (input.value !== value) input.value = value;
      }
      modal.routingForm?.refresh(draft);
      if (modal.routingOrder) {
        const order = draft.values.order.split('\n');
        modal.routingOrder.replaceChildren(...order.map((id, index) => {
          const row = draft.routingDraft.context.groups.find((row) => row.id === id);
          return h('div', { className: 'row-actions', role: 'listitem' }, h('span', { text: `${index + 1}. ${id}${row?.hidden ? ' · 已隐藏' : ''}` }),
            ...[-1, 1].map(delta => button(delta < 0 ? '上移' : '下移', 'routing-move', '', { 'data-id': id, 'data-delta': String(delta),
              'aria-label': `${id}${delta < 0 ? '上移' : '下移'}`, disabled: draft.status !== 'editing' || index + delta < 0 || index + delta >= order.length })));
        }));
      }
      if (modal.accountOrder) {
        const order = draft.values.order.split('\n');
        modal.accountOrder.replaceChildren(...order.map((id, index) => {
          const row = draft.accountDraft.accounts.find(row => row.id === id);
          return h('div', { className: 'row-actions', role: 'listitem' }, h('span', { text: `${index + 1}. ${row?.alias || row?.user || id} · ${row ? accountStateText(row) : '未知标识'}` }),
            ...[-1, 1].map(delta => button(delta < 0 ? '上移' : '下移', 'account-move', '', { 'data-id': id, 'data-delta': String(delta),
              'aria-label': `${row?.user || id}${delta < 0 ? '上移' : '下移'}`, disabled: draft.status !== 'editing' || index + delta < 0 || index + delta >= order.length })));
        }));
      }
      modal.status.replaceChildren();
      if (draft.serverUpdated) modal.status.append(h('p', { className: 'notice warning', text: '服务器有更新或连接已恢复。未保存表单与打开时的编辑版本保持不变，不会用实时通知覆盖。' }));
      if (draft.error) modal.status.append(h('p', { className: 'notice error', role: 'alert', text: draft.error.message }));
      if (draft.status === 'submitting') modal.status.append(h('p', { role: 'status', text: '正在提交一次原生变更，请勿重复操作……' }));
      if (draft.status === 'exported') modal.status.append(h('p', { role: 'status', text: '原生分享文本已生成，仅保留在本弹窗。可手动复制，关闭后清空；没有自动复制或外发。' }));
      if (draft.status === 'reconciling') modal.status.append(h('p', { role: 'status', text: '正在只读核对原生状态，提交仍保持锁定……' }));
      if (draft.packageOperation) modal.status.append(h('div', { className: 'readback', role: 'status' },
        h('p', { text: pluginOperationText(draft.packageOperation) }), h('p', { text: '操作编号：' + draft.packageOperation.id }),
        h('p', { text: draft.packageOperation.state === 'uncertain' ? '原生操作可能已经产生部分变更。先核对目录，再确认结束；不会重新下载或重跑。' : '服务器独立执行，配置读取仍可使用；执行期间其他配置写入暂停。' })));
      if (draft.status === 'package-checking') modal.status.append(h('p', { role: 'status', text: '正在只读查询后台操作进度……' }));
      if (draft.status === 'package-acknowledging') modal.status.append(h('p', { role: 'status', text: '正在记录人工核对结果，不重新执行包操作……' }));
      if (draft.packageReadback) modal.status.append(h('p', { className: 'notice warning', text: draft.packageReadback }));
      if (draft.readback) modal.status.append(h('div', { className: 'readback' }, h('p', { text: draft.readback.description }), h('p', { text: `已确认 ${draft.readback.completedSteps || 0} 步；读回不证明先前请求成功。` }), h('p', { text: draft.readback.warning })));
      const controls = [];
      if (draft.status.startsWith('package-')) {
        controls.push(button('读取后台操作进度', 'plugin-operation-check', 'primary', { disabled: ['package-checking', 'package-acknowledging'].includes(draft.status) }));
        if (['package-uncertain', 'package-unrecorded'].includes(draft.status) && draft.packageReadback) controls.push(button('我已核对目录，结束此操作', 'plugin-operation-acknowledge'));
      }
      if (['uncertain', 'conflict', 'readback-error'].includes(draft.status)) controls.push(button('读取原生状态核对', 'reconcile', 'primary'));
      if (draft.status === 'readback') controls.push(button('我已核对，结束本次操作', 'acknowledge', 'primary'));
      if (draft.status === 'editing' && !ACTIONS[draft.action].readOnly) {
        controls.push(h('button', { type: 'submit', form: 'admin-editor-form', className: `button ${draft.action.endsWith('-delete') || draft.action.endsWith('-hide') || draft.action === 'account-forget' || (draft.action === 'plugin-toggle' && draft.desiredOff) ? 'danger' : 'primary'}`, text: draft.policyDraft ? '确认保存此项策略' : draft.quotaDraft ? '确认查询此账号额度' : draft.pluginDraft
          ? (({ 'plugin-create': '确认下载并安装插件', 'plugin-remove': '确认移除插件包', 'plugin-upgrade': '确认下载并更新插件', 'plugin-options': '确认替换选项' })[draft.action]
            || `确认${draft.desiredOff ? '停用' : '启用'}插件`) : draft.accountDraft
          ? ({ 'account-on': '确认启用', 'account-off': '确认停用', 'account-forget': '确认移除服务器账号', 'account-arrange': '确认保存完整顺序' })[draft.action] : draft.signinDraft
          ? ({ 'signin-start': '确认开始授权', 'signin-renew': '确认开始续授权', 'signin-callback': '确认提交一次回调', 'signin-cancel': '确认取消本次授权' })[draft.action] : draft.routingDraft
          ? ({ create: '确认新建', edit: draft.routingDraft.baseline?.auto ? '确认保存为自定义组' : '确认保存完整配置', copy: '确认复制', share: '确认生成分享文本', import: '确认导入新组', template: '确认从原生模板创建', arrange: '确认保存完整顺序', delete: '确认删除', hide: '确认隐藏', show: '确认恢复显示', enable: '确认启用', disable: '确认停用' })[draft.routingDraft.action] : draft.sensitiveDraft ? '确认本次敏感项操作' : draft.action === 'provider-configure' ? '确认保存配置' : MODEL_SETTINGS_ACTIONS.includes(draft.action) ? '确认保存模型设置'
          : ({ 'provider-edit': '保存供应商名称', 'provider-model-name': '保存模型名称', 'provider-model-efforts': '保存推理级别', 'provider-model-images': '保存图片能力', 'provider-model-selection': '确认模型选用', 'provider-model-context': '保存上下文', 'provider-model-price': '确认计价策略', 'caller-create': '创建密钥', 'caller-scopes': '确认保存范围', 'caller-aliases': '确认保存模型名称', 'caller-access': '确认保存访问权限', 'caller-concurrency': '确认保存并发上限', 'caller-tier': '确认保存服务层级', 'caller-mcp': '确认保存 MCP 范围', 'caller-quotas': '确认保存可见性', 'caller-limit': '确认保存窗口', 'caller-limit-delete': '确认移除窗口', 'caller-limit-reset': '确认重置用量', 'caller-move-up': '确认上移', 'caller-move-down': '确认下移', 'caller-group-create': '确认新建账号分组', 'caller-group-edit': '确认保存账号分组', 'caller-group-delete': '确认删除账号分组', 'caller-rotate': '确认轮换并使旧密钥失效', 'caller-copy': '确认取出密钥' })[draft.action]
            || (draft.action.endsWith('-delete') ? '确认删除' : draft.action.endsWith('-toggle') ? `确认${draft.desiredOff ? '停用' : '启用'}` : draft.action.endsWith('-create') ? '确认新建' : '保存名称') }));
      }
      controls.push(button('关闭', 'close-dialog', '', { disabled: locked }));
      replaceFooter(controls);
    }
    if (changed) (modal.fields.values().next().value || modal.title).focus();
  }

  function clearModalSecrets() {
    if (modal?.secret) modal.secret.textContent = '';
    for (const name of ['key', 'secret', 'callbackURL', 'replacement', 'accessId', 'text', 'shareText']) if (modal?.fields.has(name)) modal.fields.get(name).value = '';
  }

  function replaceFooter(controls) {
    const active = doc.activeElement;
    const restore = modal.footer.contains(active);
    const action = active?.dataset?.action;
    const submit = active?.type === 'submit';
    modal.footer.replaceChildren(...controls);
    if (restore) {
      const next = controls.find((control) => !control.disabled && (action ? control.dataset.action === action : submit && control.type === 'submit'));
      (next || modal.title).focus();
    }
  }

  function render(state) {
    if (disposed) return;
    const definition = PAGES[state.page];
    usageTools.render(state);
    main.dataset.page = state.page;
    pageTitle.textContent = { overview: '总览', providers: '供应商', models: '模型', callers: 'API 密钥', routing: '路由', usage: '用量', quotas: '额度', plugins: '插件' }[state.page] || definition.title;
    pageDescription.textContent = definition.description || ({
      overview: '服务器运行状态、配置规模、调用密钥与近 30 天用量的统一工作台。',
      agents: '查看各客户端可接入的模型入口；本机 Agent 设置仍在对应客户端中管理。',
      sessions: '会话正文与归档保留在对应设备；服务器只提供模型调用与管理能力。',
      library: '技能、MCP 服务器与指令由对应客户端管理，本页只提供入口说明。',
      servers: '查看当前服务器、版本与连接状态；生产写入仍走原生管理接口。',
      settings: '调整当前浏览器的显示与可观测偏好，不修改服务器业务配置。',
    })[state.page] || '';
    breadcrumbGroup.textContent = ({overview:'工作台',agents:'工作区',sessions:'工作区',library:'工作区',providers:'配置',models:'配置',accounts:'配置',quotas:'观测',routing:'配置',callers:'配置',servers:'配置',usage:'观测',plugins:'扩展'})[state.page] ? ({overview:'工作台',agents:'工作区',sessions:'工作区',library:'工作区',providers:'配置',models:'配置',accounts:'配置',quotas:'观测',routing:'配置',callers:'配置',servers:'配置',usage:'观测',plugins:'扩展'})[state.page] + ' /' : '';
    usagePeriodTools.hidden = state.page !== 'usage';
    for (const [page, node] of navButtons) {
      if (navPage(state.page) === page) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    }
    connection.className = `connection is-${state.connection}`;
    connection.textContent = state.connection === 'connected' ? '实时通知已连接' : state.connection === 'disconnected' ? '连接异常' : '等待实时通知';
    const sourceLive = state.connection === 'connected' && state.view.status === 'ready';
    const eventLive = state.connection === 'connected';
    const writeLocked = state.draft && LOCKED_STATUSES.has(state.draft.status);
    const statusValues = {
      source: [sourceLive ? '原生共享状态' : '等待原生服务', sourceLive ? '当前页面已读到服务器状态' : '不会用示例数据填充页面', sourceLive ? 'live' : 'idle'],
      events: [eventLive ? '实时订阅中' : '尚未订阅', eventLive ? '更新会保留打开中的草稿' : '连接恢复后才刷新', eventLive ? 'live' : 'idle'],
      protection: [writeLocked ? '写入已锁定' : '确认后写入', writeLocked ? '先读回核对，不自动重放' : 'If-Match 版本 + 结果读回', writeLocked ? 'locked' : 'safe'],
    };
    for (const [key, [value, detail, tone]] of Object.entries(statusValues)) {
      const card = statusCards[key], node = card.node;
      card.value.textContent = value; card.detail.textContent = detail;
      node.dataset.tone = tone;
    }
    connectionNotice.hidden = state.connection !== 'disconnected';
    generalNotice.hidden = !state.notice;
    generalNotice.textContent = state.notice || '';
    capabilityNotice.hidden = true;
    capabilityNotice.textContent = state.page === 'quotas' ? '刷新列表只读；主动查询仅对所选服务器账号执行一次。额度通知不改变配置编辑版本；未知结果只读核对，不重发。' : state.page === 'accounts'
      ? '授权与账号变更均需明确确认；策略每次只保存一个字段。模型范围留空是全部模型，并发继承不等于不限制；不会改本机登录、代理或调用密钥。'
      : state.page === 'providers'
      ? '名称、配置与敏感配置分别编辑，仅提交本次改动。敏感项通过专用入口替换或清除，旧正文不回显；未修改的账号、密钥和代理配置保留。'
      : state.page === 'callers' ? '范围、模型名称、只读、并发、服务层级、MCP、账号分组、完整限额窗口和额度可见性均使用 Magpie 0.1.3771 原生接口；轮换、重置、删除和取出正文必须逐次确认。范围保存不是原子事务，遇到冲突不会自动重放。' : state.page === 'plugins' ? '公共插件支持启停和选项；服务器开放包操作时，可分别确认 npm 安装、公共插件更新和移除。GitHub 首装只做隔离暂存和待审核，插件授权先只读发现方法与状态，不输入真实凭据。' : definition.readOnly ? '当前入口只读；原生运行状态通知自动刷新本页，不改变正在编辑的配置版本。' : state.page === 'routing' ? '自定义组可以启停；自动组使用隐藏/恢复。复制、粘贴导入和模板由原生生成新组；分享文本及完整排序需明确确认。未知字段或有损原生视图禁止完整编辑，不获取远程地址或修改自动发现总开关。' : '输出、压缩阈值和协议等细项在“限制与协议”中编辑；供应商默认值与模型覆盖值分别保存。只发送本次改动，原生保存可能分步落盘，失败需读回核对，不自动重放。';
    const opening = state.draftLoad.status === 'loading';
    draftNotice.hidden = !opening && !state.draftLoad.error && !state.view.stale;
    draftNotice.className = `notice${state.draftLoad.error ? ' error' : state.view.stale ? ' warning' : ''}`;
    draftNotice.textContent = opening ? '正在读取最新配置与本次编辑版本……' : state.draftLoad.error?.message || (state.view.stale ? '服务器有更新。当前表单保持不变；关闭后将重新读取列表。' : '');
    // Keep date controls mounted through runtime updates and overlapping reads.
    const sameHeader = renderedHeaderPage === state.page;
    if (state.page === 'usage' && sameHeader && state.capabilities.data?.shared.includes('usage-read')) {
      for (const node of headerActions.children) {
        if (node.dataset.action === 'refresh') node.disabled = opening || state.view.status === 'loading' || state.capabilities.status !== 'ready';
        if (node.dataset.action === 'usage-period') {
          node.disabled = state.usageMode === 'heatmap';
          node.className = 'button' + (node.dataset.period === state.usagePeriod ? ' primary' : '');
          node.setAttribute('aria-pressed', String(node.dataset.period === state.usagePeriod));
        }
        if (node.dataset.usageRange !== undefined) {
          node.hidden = state.usageMode === 'heatmap';
          if (node.children[1]) node.children[1].hidden = node.hidden;
        }
      }
    } else if (!sameHeader) {
      headerActions.replaceChildren();
      if (!definition.pending) {
      headerActions.append(button('刷新列表', 'refresh', '', { disabled: opening || state.view.status === 'loading' || state.capabilities.status !== 'ready' }));
      if (state.page === 'callers' && state.capabilities.data?.shared.includes('caller-keys')) headerActions.append(button('+ 创建密钥', 'open', 'primary api-key-create', {
        'data-kind': 'caller-create', disabled: opening || state.view.status !== 'ready',
      }));
      if (state.page === 'plugins' && state.capabilities.data?.shared.includes('plugin-package-operations')) headerActions.append(button('安装 npm 插件', 'open', 'primary', {
        'data-kind': 'plugin-create', disabled: opening || state.view.status !== 'ready',
      }));
      if (state.page === 'usage' && state.capabilities.data?.shared.includes('usage-read')) {
        for (const [period, label] of USAGE_PERIODS) headerActions.append(button(label, 'usage-period', state.usagePeriod === period ? 'primary' : '', {
          'data-period': period, 'aria-pressed': String(state.usagePeriod === period), disabled: state.usageMode === 'heatmap' }));
        const form = h('form', { className: 'header-actions', 'aria-label': '自定义统计日期范围', 'data-usage-range': '', hidden: state.usageMode === 'heatmap' });
        for (const [key, label] of [['from', '起始日期'], ['to', '结束日期']]) {
          const input = h('input', { type: 'date', 'aria-label': label, 'data-usage-date': key });
          input.value = usageRange[key];
          input.addEventListener('input', () => { usageRange[key] = input.value; });
          form.append(h('label', { className: 'field', text: label }, input));
        }
        form.append(h('button', { className: 'button', type: 'submit', text: '读取日期范围' }));
        form.addEventListener('submit', event => { event.preventDefault(); void store.selectUsagePeriod(usageRange.from + '..' + usageRange.to); });
        const dates = h('details',{className:'usage-date-picker','data-usage-range':'',hidden:state.usageMode === 'heatmap'},h('summary',{text:'自定义'}),form);
        headerActions.append(dates);
      }
      if (state.page === 'accounts' && state.capabilities.data?.shared.some(cap => ['account-signin-codex', 'account-signin-copilot'].includes(cap))) {
        const directory = state.view.data?.signins;
        for (const method of directory?.methods || []) if (state.capabilities.data.shared.includes('account-signin-' + method.agent)) {
          headerActions.append(button('新增 ' + method.name, 'open', 'primary', { 'data-kind': 'signin-start', 'data-id': method.agent,
            disabled: opening || state.view.status !== 'ready' || !method.available || !directory?.available || directory.signins.some(pendingSignIn) }));
        }
      }
      if (['providers', 'routing'].includes(state.page)) headerActions.append(button(state.page === 'providers' ? '新建供应商' : '新建路由组', 'open', 'primary', {
        'data-kind': state.page === 'providers' ? 'provider-create' : 'routing-create', disabled: opening || state.view.status !== 'ready' || state.capabilities.status !== 'ready',
      }));
      if (state.page === 'routing') for (const [kind, label] of [['import', '粘贴导入'], ['template', '原生模板'], ['arrange', '调整顺序']]) headerActions.append(button(label, 'open', '', {
        'data-kind': 'routing-' + kind, disabled: opening || state.view.status !== 'ready' || state.capabilities.status !== 'ready',
      }));
      }
    }
    if (state.page === 'usage') {
      if (headerActions.parentElement !== usagePeriodTools) usagePeriodTools.append(headerActions);
    } else if (headerActions.parentElement !== pageHeaderTools) pageHeaderTools.append(headerActions);
    for (const control of headerActions.children) {
      if (['refresh', 'open'].includes(control.dataset.action)) {
        control.disabled = opening || state.view.status !== 'ready' || state.capabilities.status !== 'ready';
      }
    }
    renderedHeaderPage = state.page;
    if (renderedView !== state.view || renderedPage !== state.page || renderedCapability !== state.capabilities || renderedDraftLoad !== state.draftLoad) {
      renderContent(state);
      renderedView = state.view;
      renderedPage = state.page;
      renderedCapability = state.capabilities;
      renderedDraftLoad = state.draftLoad;
    }
    renderModal(state);
  }

  async function dispatchClick(event) {
    const target = event.target?.closest?.('[data-action]');
    if (!target || !root.contains(target) || target.disabled) return;
    const action = target.dataset.action;
    if (['provider-detail', 'provider-back', 'quota-card-refresh', 'quota-mode-used', 'quota-mode-left',
      'settings-tab', 'display-preference', 'client-help', 'gateway-option', 'gateway-model', 'gateway-copy'].includes(action)) {
      if (store.getState().draft || store.getState().result || store.getState().draftLoad.status === 'loading') return;
      if (presentation.handle(target)) renderContent(store.getState());
      return;
    }
    if (action === 'menu') { setMenu(!menuOpen, menuOpen); return; }
    if (action === 'close-menu') { setMenu(false, true); return; }
    if (action === 'navigate') {
      setMenu(false);
      await store.navigate(target.dataset.page);
      if (!disposed && !dialog.open) pageTitle.focus();
    } else if (action === 'open') {
      returnFocus = target;
      await store.openDraft(target.dataset.kind, target.dataset.providerId ?? target.dataset.id ?? null, target.dataset.index === undefined ? null : Number(target.dataset.index), target.dataset.modelId ?? null);
      if (target.dataset.kind === 'provider-create') {
        const state = store.getState();
        if (state.draft?.action === 'provider-create' && state.draft.status === 'editing') {
          createDraftToken = state.draft.token;
          presentation.openCreate(state.draft.targetName || '', target);
        }
      }
      if (target.dataset.kind === 'provider-create' && target.dataset.providerName && store.getState().draft?.status === 'editing') {
        store.updateDraft({ name: target.dataset.providerName });
      }
    }
    else if (action === 'refresh') await store.refresh();
    else if (action === 'usage-period') await store.selectUsagePeriod(target.dataset.period);
    else if (action === 'usage-mode') await store.selectUsageMode(target.dataset.mode);
    else if (action === 'usage-page') await store.usagePage(Number(target.dataset.delta));
    else if (action === 'initialize') await store.initialize();
    else if (action === 'reconcile') await store.reconcileDraft();
    else if (action === 'acknowledge') store.acknowledgeReadback();
    else if (action === 'plugin-operation-check') await store.checkPluginOperation();
    else if (action === 'plugin-operation-acknowledge') await store.acknowledgePluginOperation();
    else if (action === 'routing-move') {
      const draft = store.getState().draft;
      if (draft?.routingDraft?.action !== 'arrange' || draft.status !== 'editing') return;
      const order = draft.values.order.split('\n'), from = order.indexOf(target.dataset.id), delta = Number(target.dataset.delta);
      const to = from + delta;
      if (from < 0 || ![-1, 1].includes(delta) || to < 0 || to >= order.length) return;
      order.splice(to, 0, order.splice(from, 1)[0]); store.updateDraft({ order: order.join('\n') });
      const buttons = [...modal.routingOrder.children].flatMap(row => [...row.children]);
      (buttons.find(node => node.dataset.id === target.dataset.id && node.dataset.delta === target.dataset.delta && !node.disabled) || modal.title).focus();
    }
    else if (action === 'account-move') {
      const draft = store.getState().draft;
      if (draft?.action !== 'account-arrange' || draft.status !== 'editing') return;
      const order = draft.values.order.split('\n'), from = order.indexOf(target.dataset.id), delta = Number(target.dataset.delta), to = from + delta;
      if (from < 0 || ![-1, 1].includes(delta) || to < 0 || to >= order.length) return;
      order.splice(to, 0, ...order.splice(from, 1)); store.updateDraft({ order: order.join('\n') });
      const buttons = [...modal.accountOrder.children].flatMap(row => [...row.children]);
      (buttons.find(node => node.dataset.id === target.dataset.id && node.dataset.delta === target.dataset.delta && !node.disabled) || modal.title).focus();
    }
    else if (action === 'close-dialog') {
      if (store.getState().result) store.dismissResult();
      else await store.closeDraft();
    } else if (action === 'show-secret') {
      revealedSecret = store.takeCreatedSecret();
      secretFeedback = revealedSecret === null ? '密钥已清空或一次机会已使用。' : '仅展示本次明确操作返回的密钥；关闭弹窗立即清空。';
      renderModal(store.getState());
      modal?.secret?.focus();
    } else if (action === 'copy-secret') {
      if (!win?.navigator?.clipboard?.writeText) {
        secretFeedback = '当前环境不支持安全剪贴板，请主动选择“显示一次”；尚未消耗一次性机会。';
        renderModal(store.getState());
        return;
      }
      const operation = ++secretOperation;
      const secret = store.takeCreatedSecret();
      if (secret === null) return;
      try {
        await win.navigator.clipboard.writeText(secret);
        if (disposed || operation !== secretOperation || !store.getState().result) return;
        secretFeedback = '本次密钥已复制一次。剪贴板由系统管理，关闭弹窗不会清除系统剪贴板。';
      } catch {
        if (disposed || operation !== secretOperation || !store.getState().result) return;
        secretFeedback = '复制失败，一次性正文已从本页清空。不会自动重试或显示；请在核对状态后重新明确取出，不要因此重复创建或轮换。';
      }
      renderModal(store.getState());
    }
  }

  function eventFailure() {
    if (disposed) return;
    generalNotice.hidden = false;
    generalNotice.className = 'notice error';
    generalNotice.textContent = '页面操作未完成。不会自动重试任何写请求，请先核对当前状态。';
  }

  const options = { signal: eventLifetime.signal };
  root.addEventListener('click', (event) => { void dispatchClick(event).catch(eventFailure); }, options);
  root.addEventListener('input', (event) => {
    const name = event.target?.dataset?.field;
    if (name) store.updateDraft({ [name]: event.target.value });
  }, options);
  root.addEventListener('submit', (event) => {
    // A named input such as "id" shadows HTMLFormElement properties.
    if (event.target.getAttribute('id') !== 'admin-editor-form') return;
    event.preventDefault();
    void store.submitDraft().catch(eventFailure);
  }, options);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuOpen && !dialog.open) { event.preventDefault(); setMenu(false, true); }
    if (event.key === 'Tab' && menuOpen && narrow?.matches && !dialog.open) {
      const items = [...navButtons.values(), menuButton];
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (doc.activeElement === first || !items.includes(doc.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }, options);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (store.getState().result) store.dismissResult();
    else void store.closeDraft().catch(eventFailure);
  }, options);
  let backdropPressed = false;
  const onDialogBackdrop = event => event.target === dialog;
  dialog.addEventListener('pointerdown', event => {
    backdropPressed = onDialogBackdrop(event);
  }, options);
  dialog.addEventListener('click', event => {
    const pressed = backdropPressed;
    backdropPressed = false;
    if (!pressed || !onDialogBackdrop(event)) return;
    if (store.getState().draft && LOCKED_STATUSES.has(store.getState().draft.status)) return;
    if (store.getState().result) store.dismissResult();
    else void store.closeDraft().catch(eventFailure);
  }, options);
  narrow?.addEventListener?.('change', updateMenu);
  const unsubscribe = store.subscribe(render);
  updateMenu();
  void store.initialize().catch(eventFailure);

  function dispose() {
    if (disposed) return;
    disposed = true;
    ++secretOperation;
    revealedSecret = null;
    secretFeedback = '';
    clearModalSecrets();
    lifetime.abort();
    eventLifetime.abort();
    narrow?.removeEventListener?.('change', updateMenu);
    unsubscribe();
    presentation.dispose();
    try { store.dispose(); }
    finally {
      if (dialog.open) dialog.close();
      root.replaceChildren();
      modal = null;
    }
  }

  win?.addEventListener('beforeunload', (event) => {
    if (store.getState().draft && LOCKED_STATUSES.has(store.getState().draft.status)) {
      event.preventDefault();
      event.returnValue = '';
    }
  }, options);
  win?.addEventListener('pagehide', dispose, options);
  return { store, dispose };
}
