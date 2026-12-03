import { providerPageData } from './provider-contract.mjs';

// A read-only projection of /api/providers for the Gateway page. Request and
// response bodies are deliberately absent: the native endpoint already leaves
// them out, and this page has no reason to ask for them.
export class GatewayContractError extends Error {
  constructor() {
    super('网关运行目录不符合原生只读契约。');
    this.code = 'INVALID_GATEWAY_RESPONSE';
  }
}

const fail = () => { throw new GatewayContractError(); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = value => typeof value === 'string' ? value : '';
const finite = value => typeof value === 'number' && Number.isFinite(value);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const boolean = value => value === true;
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : '';

function url(value) {
  if (!value) return '';
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
      ? parsed.href.replace(/\/$/, '') : '';
  } catch {
    return '';
  }
}

function recentCall(raw) {
  if (!plain(raw)) fail();
  return {
    id: count(raw.id),
    time: timestamp(raw.time),
    agent: text(raw.agent),
    model: text(raw.model),
    provider: text(raw.provider),
    from: text(raw.from),
    to: text(raw.to),
    status: Number.isSafeInteger(raw.status) && raw.status >= 0 ? raw.status : 0,
    ms: finite(raw.ms) && raw.ms >= 0 ? raw.ms : 0,
    ttft: finite(raw.ttft) && raw.ttft >= 0 ? raw.ttft : 0,
    error: text(raw.error),
    canceled: boolean(raw.canceled),
    fallback: text(raw.fallback),
  };
}

function group(raw) {
  if (!plain(raw) || typeof raw.id !== 'string' || !raw.id) fail();
  return {
    // Native catalog ids already name a routing group ("group/<id>").
    // Keep that exact id: agents send it in a request, and prefixing it again
    // produces a model the gateway cannot resolve.
    id: raw.id.startsWith('group/') ? raw.id : 'group/' + raw.id,
    name: text(raw.name) || raw.id,
    providers: Array.isArray(raw.providers) ? raw.providers.filter(value => typeof value === 'string') : [],
    members: Array.isArray(raw.members) ? raw.members.filter(value => typeof value === 'string') : [],
  };
}

export function parseGatewayDirectory(data) {
  if (!plain(data) || !plain(data.gateway)) fail();
  const providers = providerPageData(data).providers;
  const gateway = data.gateway;
  return {
    providers,
    gateway: {
      url: url(text(gateway.url)),
      running: boolean(gateway.running),
      mine: boolean(gateway.mine),
      version: text(gateway.version),
      models: count(gateway.models),
      calls: Array.isArray(gateway.calls) ? gateway.calls.slice(0, 40).map(recentCall) : [],
      groups: Array.isArray(gateway.groups) ? gateway.groups.slice(0, 200).map(group) : [],
    },
  };
}
