import { providerConfiguration, providerConfigurationEditor, providerConfigurationRequest, providerConfigurationReadback, safeProviderEndpoint } from './provider-configuration.mjs';
import { MODEL_SETTINGS_ACTIONS, modelSettingsEditor, modelSettingsRequest, modelSettingsReadback } from './model-settings.mjs';

// The provider page consumes a deliberately small, secret-free projection of
// Magpie's native provider response. Unknown native fields are not copied into
// a web draft or a second configuration store.
export class ProviderContractError extends Error {
  constructor(code = 'INVALID_RESPONSE') {
    super('供应商原生响应或编辑输入不符合固定契约。');
    this.code = code;
  }
}

const fail = (code = 'INVALID_RESPONSE') => { throw new ProviderContractError(code); };
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export const PROVIDER_EDIT_ACTIONS = Object.freeze([
  'provider-edit', 'provider-configure', 'provider-model-name', 'provider-model-efforts', 'provider-model-images',
  'provider-model-selection', 'provider-model-context', 'provider-model-price',
  ...MODEL_SETTINGS_ACTIONS,
]);
const PRICE_PARTS = ['input', 'output', 'cache_read', 'cache_write', 'cache_write_1h'];

function nonnegative(value, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0
      || (integer && !Number.isSafeInteger(value))) fail();
  return value;
}

function contextMap(value) {
  if (value === undefined) return {};
  if (!plain(value)) fail();
  return Object.fromEntries(Object.entries(value).map(([id, n]) => [identifier(id), nonnegative(n, true)]));
}

// Preserve every pricing component, including long-context tiers. A future
// field must not be silently lost by a partial price editor.
function priceData(value) {
  if (!plain(value) || Object.keys(value).some(k => ![...PRICE_PARTS, 'tiers'].includes(k))) fail();
  const parts = raw => Object.fromEntries(PRICE_PARTS.map(k => [k, nonnegative(k === 'cache_write_1h' && raw[k] === undefined ? 0 : raw[k])]));
  const price = parts(value);
  const tiers = value.tiers === undefined ? [] : value.tiers;
  if (!Array.isArray(tiers) || tiers.length > 128) fail();
  let last = 0;
  price.tiers = tiers.map(tier => {
    if (!plain(tier) || Object.keys(tier).some(k => ![...PRICE_PARTS, 'above'].includes(k))) fail();
    const above = nonnegative(tier.above, true);
    if (above <= last) fail();
    last = above;
    return { above, ...parts(tier) };
  });
  return price;
}

function identifier(value) {
  if (typeof value !== 'string' || !value || value.length > 300 || /[\x00-\x20\x7f]/.test(value)) fail();
  return value;
}

function displayName(value, { empty = false, max = 120 } = {}) {
  if (typeof value !== 'string') fail();
  const result = value.trim();
  if ((!empty && !result) || [...result].length > max || /[\x00-\x1f\x7f]/.test(result)) fail('INVALID_DRAFT');
  return result;
}

function optionalString(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) fail();
  return value;
}

function optionalBoolean(value, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail();
  return value;
}

function stringList(value, { lower = false, max = 32 } = {}) {
  if (!Array.isArray(value) || value.length > max) fail();
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string') fail();
    const next = item.trim();
    if (!next || /[\x00-\x1f\x7f]/.test(next) || next.length > 120) fail();
    const normalized = lower ? next.toLowerCase() : next;
    if (seen.has(normalized)) fail();
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function parseModel(raw) {
  if (!plain(raw)) fail();
  const id = identifier(raw.id);
  const name = displayName(raw.name === undefined ? id : raw.name, { empty: true });
  const efforts = raw.efforts === undefined ? [] : stringList(raw.efforts, { lower: true });
  const kept = raw.kept === undefined ? undefined : stringList(raw.kept, { lower: true });
  if (kept && kept.some(level => !efforts.includes(level))) fail();
  return {
    id,
    name: name || id,
    ...(efforts.length ? { efforts } : { efforts: [] }),
    ...(kept === undefined ? {} : { kept }),
    given: optionalBoolean(raw.given),
    reasonless: optionalBoolean(raw.reasonless),
    images: optionalBoolean(raw.images),
    imageSet: optionalBoolean(raw.imageSet),
    ...Object.fromEntries(['api', 'same', 'merge', 'kind', 'vendor'].filter(k => own(raw, k)).map(k => [k, optionalString(raw[k])])),
    ...(own(raw, 'auto') ? { auto: stringList(raw.auto) } : {}),
    ...Object.fromEntries(['default'].filter(k => own(raw, k)).map(k => [k, optionalString(raw[k])])),
    ...Object.fromEntries(['on', 'ownImages', 'noAPI', 'best', 'free', 'zero', 'ids', 'headersSet'].filter(k => own(raw, k)).map(k => [k, optionalBoolean(raw[k])])),
    ...Object.fromEntries(['context', 'output', 'listed', 'max'].filter(k => own(raw, k)).map(k => [k, nonnegative(raw[k], true)])),
    ...Object.fromEntries(['price', 'list'].filter(k => own(raw, k)).map(k => [k, priceData(raw[k])])),
  };
}

function parseProvider(raw) {
  if (!plain(raw)) fail();
  const id = identifier(raw.id);
  const models = raw.models === undefined ? [] : raw.models;
  if (!Array.isArray(models)) fail();
  const seen = new Set();
  const parsedModels = models.map(model => {
    const parsed = parseModel(model);
    if (seen.has(parsed.id)) fail();
    seen.add(parsed.id);
    return parsed;
  });
  return {
    id,
    name: displayName(raw.name === undefined ? id : raw.name, { empty: true }) || id,
    off: optionalBoolean(raw.off),
    chat: safeProviderEndpoint(optionalString(raw.chat)),
    responses: safeProviderEndpoint(optionalString(raw.responses)),
    anthropic: safeProviderEndpoint(optionalString(raw.anthropic)),
    configuration: providerConfiguration(raw),
    models: parsedModels,
    contexts: contextMap(raw.contexts),
    outputs: contextMap(raw.outputs),
    compacts: contextMap(raw.compacts),
    speaks: raw.speaks === undefined ? [] : stringList(raw.speaks),
    marksKinds: optionalBoolean(raw.marksKinds),
    ...Object.fromEntries(['noModels', 'unlisted'].filter(k => own(raw, k)).map(k => [k, optionalBoolean(raw[k])])),
    ...(own(raw, 'chosen') ? { chosen: stringList(raw.chosen, { max: 10000 }) } : {}),
  };
}

// Keep only fields that the provider/models pages are allowed to observe.
export function providerPageData(data) {
  if (!plain(data) || !Array.isArray(data.providers)) fail();
  const ids = new Set();
  const providers = data.providers.map(raw => {
    const provider = parseProvider(raw);
    if (ids.has(provider.id)) fail();
    ids.add(provider.id);
    return provider;
  });
  return { providers };
}

function providerOf(data, id) {
  const parsed = providerPageData(data);
  const provider = parsed.providers.find(item => item.id === id);
  if (!provider) fail('TARGET_MISSING');
  return provider;
}

function modelOf(provider, modelId) {
  if (typeof modelId !== 'string' || !modelId) fail('TARGET_MISSING');
  const model = provider.models.find(item => item.id === modelId);
  if (!model) fail('TARGET_MISSING');
  return model;
}

function selectedEfforts(model) {
  if (model.reasonless) return [];
  return model.kept === undefined ? model.given ? [] : [...model.efforts] : [...model.kept];
}

function effortInput(value, model) {
  if (typeof value !== 'string') fail('INVALID_DRAFT');
  const raw = value.split(/[\r\n,，]+/).map(item => item.trim()).filter(Boolean);
  const requested = stringList(raw, { lower: true });
  const available = new Set(model.efforts);
  if (available.size && requested.some(level => !available.has(level))) fail('INVALID_DRAFT');
  if (!available.size && requested.some(level => !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level))) fail('INVALID_DRAFT');
  // Native SetModelEfforts stores levels in the vendor's order.
  return model.efforts.length ? model.efforts.filter(level => requested.includes(level)) : requested;
}

function booleanInput(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  fail('INVALID_DRAFT');
}

export function providerEditor(action, providerId, modelId, data) {
  const provider = providerOf(data, providerId);
  if (action === 'provider-configure') return { provider, model: null, values: providerConfigurationEditor(provider) };
  if (action === 'provider-model-defaults') return { provider, model: null, values: modelSettingsEditor(provider) };
  if (action === 'provider-edit') return {
    provider,
    model: null,
    values: { name: provider.name },
  };
  if (action === 'provider-model-selection') {
    if (!own(provider, 'chosen') || !own(provider, 'noModels')) fail('INVALID_RESPONSE');
    return { provider, model: null, values: {
      mode: provider.noModels ? 'none' : provider.chosen.length ? 'explicit' : 'auto',
      models: provider.chosen.join('\n'),
    } };
  }
  if (!PROVIDER_EDIT_ACTIONS.includes(action)) fail('ACTION_NOT_SHARED');
  const model = modelOf(provider, modelId);
  if (action === 'provider-model-advanced') return { provider, model, values: modelSettingsEditor(provider, model) };
  const values = action === 'provider-model-name' ? { modelName: model.name }
    : action === 'provider-model-efforts' ? { efforts: selectedEfforts(model).join('\n') }
      : action === 'provider-model-images' ? { images: model.imageSet ? String(model.images) : 'auto' }
        : action === 'provider-model-context' ? { context: own(provider.contexts, model.id) ? String(provider.contexts[model.id]) : '' }
          : { priceMode: model.price ? 'custom' : 'list',
            ...Object.fromEntries(PRICE_PARTS.map(k => [k, String((model.price || model.list)?.[k] ?? 0)])),
            tiers: JSON.stringify((model.price || model.list)?.tiers || [], null, 2) };
  return { provider, model, values };
}

export function providerRequest(action, draft) {
  const provider = draft?.providerDraft?.provider;
  const model = draft?.providerDraft?.model;
  const id = identifier(draft?.id);
  if (!provider || provider.id !== id) fail('INVALID_DRAFT');
  const values = draft.values || {};
  if (MODEL_SETTINGS_ACTIONS.includes(action)) {
    if (action === 'provider-model-advanced' && (!model || model.id !== draft.modelId)) fail('INVALID_DRAFT');
    return modelSettingsRequest(action, provider, model, values);
  }
  if (action === 'provider-configure') {
    const { patch, changed } = providerConfigurationRequest(provider, values);
    return { path: '/api/provider/save', body: { id, from: id, ...patch }, changed,
      intent: { action, id, patch } };
  }
  if (action === 'provider-edit') {
    const name = displayName(values.name);
    return {
      path: '/api/provider/save',
      body: { id, from: id, name },
      changed: name !== provider.name,
      intent: { action, id, name },
    };
  }
  if (action === 'provider-model-selection') {
    if (!['auto', 'explicit', 'none'].includes(values.mode) || typeof values.models !== 'string'
        || !Array.isArray(provider.chosen)) fail('INVALID_DRAFT');
    const models = values.mode === 'explicit'
      ? stringList(values.models.split(/\r?\n/).map(s => s.trim()).filter(Boolean), { max: 10000 }) : [];
    const known = new Set([...provider.models.map(m => m.id), ...provider.chosen]);
    if (values.mode === 'explicit' && (!models.length || models.some(m => !known.has(m)))) fail('INVALID_DRAFT');
    const noModels = values.mode === 'none';
    return { path: '/api/provider/save', body: { id, from: id, models, noModels },
      changed: noModels !== provider.noModels || !sameList(models, provider.chosen),
      intent: { action, id, models, noModels } };
  }
  if (!model || model.id !== draft.modelId) fail('INVALID_DRAFT');
  if (action === 'provider-model-name') {
    const name = displayName(values.modelName, { empty: true, max: 80 });
    return {
      path: '/api/provider/name',
      body: { id, model: model.id, modelName: name },
      changed: name !== model.name,
      intent: { action, id, model: model.id, name, reset: name === '' },
    };
  }
  if (action === 'provider-model-efforts') {
    const efforts = effortInput(values.efforts, model);
    return {
      path: '/api/provider/efforts',
      body: { id, model: model.id, efforts },
      changed: model.reasonless || JSON.stringify(efforts) !== JSON.stringify(selectedEfforts(model)),
      intent: { action, id, model: model.id, efforts: !efforts.length && !model.given ? model.efforts : efforts, reasonless: false },
    };
  }
  if (action === 'provider-model-images') {
    const images = values.images === 'auto' ? null : booleanInput(values.images);
    return {
      path: '/api/provider/images',
      body: { id, model: model.id, images },
      changed: images === null ? model.imageSet : images !== model.images,
      intent: { action, id, model: model.id, images, reset: images === null },
    };
  }
  if (action === 'provider-model-context') {
    if (typeof values.context !== 'string' || !/^(?:[1-9][0-9]*)?$/.test(values.context.trim())) fail('INVALID_DRAFT');
    const context = values.context.trim() === '' ? null : Number(values.context);
    if (context !== null && !Number.isSafeInteger(context)) fail('INVALID_DRAFT');
    const contexts = { ...provider.contexts };
    if (context === null) delete contexts[model.id];
    else Object.defineProperty(contexts, model.id, { value: context, enumerable: true, writable: true, configurable: true });
    return { path: '/api/provider/save', body: { id, from: id, contexts },
      changed: context === null ? own(provider.contexts, model.id) : provider.contexts[model.id] !== context,
      intent: { action, id, model: model.id, context } };
  }
  if (action === 'provider-model-price') {
    if (!['list', 'custom'].includes(values.priceMode)) fail('INVALID_DRAFT');
    let price = null;
    if (values.priceMode === 'custom') {
      try {
        const raw = Object.fromEntries(PRICE_PARTS.map(k => {
          if (typeof values[k] !== 'string' || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(values[k].trim())) fail();
          return [k, Number(values[k])];
        }));
        raw.tiers = JSON.parse(values.tiers);
        price = priceData(raw);
      } catch { fail('INVALID_DRAFT'); }
    }
    return { path: '/api/provider/save',
      body: { id, from: id, modelPrefs: { [model.id]: price === null ? { ownPrice: true } : { price } } },
      changed: JSON.stringify(price) !== JSON.stringify(model.price || null),
      intent: { action, id, model: model.id, price } };
  }
  fail('ACTION_NOT_SHARED');
}

function sameList(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

export function providerReadback(intent, data) {
  const result = { state: 'unverifiable', fields: {}, successProven: false, automaticRetry: false };
  try {
    if (!intent || typeof intent.id !== 'string') return result;
    const parsed = providerPageData(data);
    const provider = parsed.providers.find(item => item.id === intent.id);
    if (!provider) return { ...result, state: 'absent', description: '当前读回不存在目标供应商。' };
    if (intent.action === 'provider-configure') return { ...result, ...providerConfigurationReadback(provider.configuration, intent.patch) };
    if (intent.action === 'provider-model-defaults') return { ...result, ...modelSettingsReadback(intent, provider) };
    if (intent.action === 'provider-edit') {
      result.fields.name = provider.name === intent.name;
      result.state = result.fields.name ? 'matches' : 'differs';
      return { ...result, description: `供应商名称${result.fields.name ? '一致' : '不一致'}。` };
    }
    if (intent.action === 'provider-model-selection') {
      result.fields.models = sameList(provider.chosen, intent.models);
      result.fields.noModels = provider.noModels === intent.noModels;
      result.state = Object.values(result.fields).every(Boolean) ? 'matches' : 'differs';
      return { ...result, description: `模型选用列表${result.fields.models ? '一致' : '不一致'}；全部不选状态${result.fields.noModels ? '一致' : '不一致'}。` };
    }
    const model = provider.models.find(item => item.id === intent.model);
    if (!model) return { ...result, state: 'absent', description: '当前读回不存在目标模型。' };
    if (intent.action === 'provider-model-advanced') return { ...result, ...modelSettingsReadback(intent, provider, model) };
    if (intent.action === 'provider-model-name') result.fields.name = intent.reset ? !model.default : model.name === intent.name;
    else if (intent.action === 'provider-model-efforts') result.fields.efforts = sameList(selectedEfforts(model), intent.efforts) && !model.reasonless;
    else if (intent.action === 'provider-model-images') result.fields.images = intent.reset ? !model.imageSet : model.images === intent.images;
    else if (intent.action === 'provider-model-context') result.fields.context = intent.context === null
      ? !own(provider.contexts, model.id) : provider.contexts[model.id] === intent.context;
    else if (intent.action === 'provider-model-price') result.fields.price = JSON.stringify(model.price || null) === JSON.stringify(intent.price);
    else return result;
    result.state = Object.values(result.fields).every(Boolean) ? 'matches' : 'differs';
    const labels = { name: '模型名称', efforts: '推理级别', images: '图片能力', context: '上下文覆盖', price: '完整自定义价格' };
    const description = Object.entries(result.fields).map(([key, matches]) => `${labels[key]}${matches ? '一致' : '不一致'}。`).join('');
    return { ...result, description };
  } catch {
    return { ...result, state: 'invalid', description: '无法验证当前供应商或模型读回结构。' };
  }
}

export { selectedEfforts };
