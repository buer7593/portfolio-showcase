const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
export const PROVIDER_SENSITIVE_FIELDS = Object.freeze({ key: '主 API 密钥', headers: '自定义 Headers', extraBody: 'ExtraBody', proxy: '供应商代理', balanceToken: '余额令牌', accessKey: '云厂商 AccessKey 凭据' });
export const PROVIDER_SENSITIVE_INPUTS = Object.freeze(['field', 'mode', 'replacement', 'accessId', 'secret']);
export class ProviderSensitiveError extends Error {
  constructor() { super('敏感配置输入或元数据无效；没有自动读取旧正文。'); this.code = 'INVALID_PROVIDER_SENSITIVE'; }
}
const fail = () => { throw new ProviderSensitiveError(); };
export function parseProviderSensitive(data, id) {
  if (!plain(data) || !Array.isArray(data.providers)) fail();
  const rows = data.providers.filter(p => p?.id === id);
  if (rows.length !== 1 || !plain(rows[0].fields)) fail();
  const p = rows[0], fields = {};
  for (const field of Object.keys(PROVIDER_SENSITIVE_FIELDS)) {
    const f = p.fields[field];
    if (!plain(f) || typeof f.editable !== 'boolean' || typeof f.set !== 'boolean' || !Number.isSafeInteger(f.count) || f.count < 0) fail();
    fields[field] = { editable: f.editable, set: f.set, count: f.count };
  }
  return { id, fields };
}
export function providerSensitiveEditor(data, id) {
  const provider = parseProviderSensitive(data, id);
  const field = Object.keys(provider.fields).find(k => provider.fields[k].editable);
  if (!field) fail();
  return { provider, values: { field, mode: 'keep', replacement: '', accessId: '', secret: '' } };
}
function jsonObject(text) {
  // JSON.parse alone accepts duplicate names. The server is authoritative and
  // recursively rejects them; the UI never silently canonicalizes the raw text.
  let value;
  try { value = JSON.parse(text); } catch { fail(); }
  if (!plain(value)) fail();
  return value;
}
export function providerSensitiveRequest(draft) {
  const { field, mode, replacement, accessId, secret } = draft.values;
  if (!draft.sensitiveDraft?.provider.fields[field]?.editable || !['keep', 'replace', 'clear'].includes(mode)) fail();
  const intent = { action: 'provider-sensitive', id: draft.id, field, mode };
  if (mode === 'keep') return { steps: [], intent };
  const body = { id: draft.id, field, mode };
  if (mode === 'replace') {
    if ([replacement, accessId, secret].some(v => typeof v !== 'string')) fail();
    if (field === 'accessKey') {
      if (!accessId.trim() || !secret.trim() || /[\x00-\x1f\x7f]/.test(accessId + secret)) fail();
      body.value = { id: accessId, secret };
    } else if (field === 'headers' || field === 'extraBody') {
      jsonObject(replacement);
      // Preserve the original JSON tokens (including int64 numbers) and let
      // native duplicate/reserved-field validation run before any store write.
      return { path: '/api/shared/provider-settings', rawBody: '{"id":' + JSON.stringify(draft.id) + ',"field":' + JSON.stringify(field) + ',"mode":"replace","value":' + replacement + '}', intent };
    } else {
      if (!replacement.trim() || /[\x00-\x1f\x7f]/.test(replacement) || replacement.length > 4096 || field === 'key' && /\s/.test(replacement)) fail();
      body.value = replacement;
    }
  }
  return { path: '/api/shared/provider-settings', body, intent };
}
export function providerSensitiveResponse(data, intent) {
  if (!plain(data) || data.applied !== true || data.provider?.id !== intent.id || data.field !== intent.field || data.mode !== intent.mode) fail();
  parseProviderSensitive({ providers: [data.provider] }, intent.id);
}
export function providerSensitiveReadback(data, intent) {
  const p = parseProviderSensitive(data, intent.id), f = p.fields[intent.field];
  return `${PROVIDER_SENSITIVE_FIELDS[intent.field]}：当前${f.set ? '已设置' : '未设置'}${['headers', 'extraBody'].includes(intent.field) ? `，${f.count} 项` : ''}。不会读取正文；存在性和条目数不能证明提交值相同，也不是上次请求成功证明。`;
}
