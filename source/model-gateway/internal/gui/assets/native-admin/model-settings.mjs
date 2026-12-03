// Adapt the pinned native save contract; maps are complete snapshots guarded by
// the editor revision, not an independent model configuration database.
export class ModelSettingsError extends Error {
  constructor() { super('模型细项不符合原生保存契约。'); this.code = 'INVALID_MODEL_SETTINGS'; }
}
const fail = () => { throw new ModelSettingsError(); };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const apis = ['chat', 'responses', 'anthropic', 'gemini'];
const maps = { context: 'contexts', output: 'outputs', compact: 'compacts' };
const equalMap = (a, b) => a && b && Object.keys(a).length === Object.keys(b).length
  && Object.entries(a).every(([k, v]) => own(b, k) && b[k] === v);
export const MODEL_SETTINGS_ACTIONS = Object.freeze(['provider-model-advanced', 'provider-model-defaults']);

export function modelAPIChoices(provider) {
  return (provider.speaks || []).filter(p => apis.includes(p));
}

function limitText(values, key) { return own(values, key) ? String(values[key]) : ''; }
function limit(value) {
  if (typeof value !== 'string' || !/^(?:[0-9]+)?$/.test(value.trim())) fail();
  const n = value.trim() === '' ? 0 : Number(value.trim());
  if (!Number.isSafeInteger(n) || n < 0) fail();
  return n || null;
}

// Matches provider.MergeName in 0.1.1246, for its documented "own model means
// reset" rule. It normalizes only the comparison, not the stored alias input.
export function mergeIdentity(id) {
  let text = id.trim().toLowerCase().replaceAll('_', '-').split('/').at(-1)
    .replace(/(?<=[0-9])[.p](?=[0-9])/g, '-');
  const split = Math.max(text.lastIndexOf('-'), text.lastIndexOf('@'));
  if (split > 0) {
    const suffix = text.slice(split + 1);
    const shortDate = /^[0-9]{6}$/.test(suffix) && Number(suffix.slice(0, 2)) >= 23 && Number(suffix.slice(0, 2)) <= 39
      && Number(suffix.slice(2, 4)) >= 1 && Number(suffix.slice(2, 4)) <= 12 && Number(suffix.slice(4, 6)) >= 1 && Number(suffix.slice(4, 6)) <= 31;
    if (/^20[0-9]{6}$/.test(suffix) || shortDate) text = text.slice(0, split);
  }
  return text;
}

export function modelSettingsEditor(provider, model = null) {
  if (!provider.outputs || !provider.compacts || !provider.contexts) fail();
  if (!model) return { context: limitText(provider.contexts, '*'), output: limitText(provider.outputs, '*'), compact: limitText(provider.compacts, '*') };
  const values = { output: limitText(provider.outputs, model.id), compact: limitText(provider.compacts, model.id),
    same: model.same || '', reasonless: String(model.reasonless) };
  const offered = modelAPIChoices(provider);
  if (offered.length > 1 && (!model.api || offered.includes(model.api))) values.api = model.api || '';
  if (provider.marksKinds && ['', 'image', 'video'].includes(model.kind || '')) values.kind = model.kind || '';
  return values;
}

export function modelSettingsRequest(action, provider, model, values) {
  if (!MODEL_SETTINGS_ACTIONS.includes(action) || (action === 'provider-model-advanced') !== Boolean(model)) fail();
  const baseline = modelSettingsEditor(provider, model), key = model?.id || '*';
  if (!values || Object.keys(values).some(k => !own(baseline, k)) || Object.keys(baseline).some(k => typeof values[k] !== 'string')) fail();
  const body = { id: provider.id, from: provider.id }, intendedMaps = {}, prefs = {};
  for (const [field, name] of Object.entries(maps)) {
    if (!own(baseline, field) || values[field] === baseline[field]) continue;
    const next = limit(values[field]), updated = Object.fromEntries(Object.entries(provider[name]));
    if (next === null) delete updated[key];
    else Object.defineProperty(updated, key, { value: next, enumerable: true, writable: true, configurable: true });
    if (!equalMap(provider[name], updated)) { body[name] = updated; intendedMaps[name] = updated; }
  }
  if (model) {
    if (own(baseline, 'api') && values.api !== baseline.api) {
      if (values.api && !modelAPIChoices(provider).includes(values.api)) fail();
      prefs.api = values.api;
    }
    if (own(baseline, 'kind') && values.kind !== baseline.kind) {
      if (!['', 'image', 'video'].includes(values.kind)) fail();
      prefs.kind = values.kind;
    }
    if (values.same !== baseline.same) {
      let same = values.same.trim();
      if ([...same].length > 80 || /[\x00-\x1f\x7f]/.test(same) || (same && !/[a-z0-9]/.test(mergeIdentity(same)))) fail();
      if (mergeIdentity(same) === mergeIdentity(model.id)) same = '';
      if (same !== baseline.same) prefs.same = same;
    }
    if (values.reasonless !== baseline.reasonless) {
      if (!['true', 'false'].includes(values.reasonless)) fail();
      prefs.reasonless = values.reasonless === 'true';
    }
    if (Object.keys(prefs).length) body.modelPrefs = { [model.id]: prefs };
  }
  return { path: '/api/provider/save', body, changed: Object.keys(body).length > 2,
    intent: { action, id: provider.id, model: model?.id || null, maps: intendedMaps, prefs } };
}

export function modelSettingsReadback(intent, provider, model = null) {
  const fields = {};
  for (const [name, desired] of Object.entries(intent.maps || {})) {
    if (!Object.values(maps).includes(name)) fail();
    fields[name] = Boolean(equalMap(provider[name], desired));
  }
  for (const [name, desired] of Object.entries(intent.prefs || {})) {
    if (!['api', 'same', 'kind', 'reasonless'].includes(name)) fail();
    fields[name] = Boolean(model) && (name === 'reasonless' ? model.reasonless === desired : (model[name] || '') === desired);
  }
  const labels = { contexts: '完整上下文覆盖表', outputs: '完整输出上限表', compacts: '完整压缩阈值表',
    api: '协议覆盖', same: '归并名称', kind: '生成类型', reasonless: '推理请求策略' };
  return { fields, state: Object.values(fields).every(Boolean) ? 'matches' : 'differs',
    description: Object.entries(fields).map(([key, yes]) => `${labels[key]}：${yes ? '一致' : '不一致'}`).join('；') || '未请求模型细项变更。' };
}
