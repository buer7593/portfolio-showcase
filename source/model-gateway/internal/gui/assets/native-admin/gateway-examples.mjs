// Gateway page examples. They contain only presentation text and never read a
// caller-key secret; the placeholder is replaced by the user after an explicit
// "take out key" confirmation on the key row.
export const GATEWAY_APIS = Object.freeze([
  ['openai', 'OpenAI'],
  ['responses', 'Responses'],
  ['anthropic', 'Anthropic'],
  ['gemini', 'Gemini'],
  ['systemone', 'System One'],
]);

export const GATEWAY_LANGS = Object.freeze([
  ['shell', 'PowerShell / Shell'],
  ['curl', 'curl'],
  ['python', 'Python'],
  ['node', 'Node'],
]);

const apiBase = (origin, flavor) =>
  ['openai', 'responses', 'systemone'].includes(flavor) ? origin + '/v1' : origin;

const q = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
const ps = value => "'" + String(value).replaceAll("'", "''") + "'";

function shell({ flavor, os, origin, model, key }) {
  const base = apiBase(origin, flavor);
  const vars = flavor === 'anthropic'
    ? [['ANTHROPIC_BASE_URL', origin], ['ANTHROPIC_API_KEY', key]]
    : flavor === 'gemini'
      ? [['GOOGLE_GEMINI_BASE_URL', origin], ['GEMINI_API_KEY', key]]
      : [['OPENAI_BASE_URL', base], ['OPENAI_API_KEY', key]];
  const lines = vars.map(([name, value]) => os === 'windows'
    ? '$env:' + name + '=' + ps(value)
    : 'export ' + name + '=' + q(value));
  if (flavor === 'systemone') lines.push('# POST ' + base + '/systemone with model ' + model);
  return lines.join('\n');
}

function curl({ flavor, origin, model, key }) {
  const base = apiBase(origin, flavor);
  if (flavor === 'openai') return [
    'curl ' + q(base + '/chat/completions') + ' \\',
    '  -H ' + q('Authorization: Bearer ' + key) + ' \\',
    '  -H ' + q('Content-Type: application/json') + ' \\',
    '  -d ' + q('{"model":"' + model + '","messages":[{"role":"user","content":"hi"}]}'),
  ].join('\n');
  if (flavor === 'responses') return [
    'curl ' + q(base + '/responses') + ' \\',
    '  -H ' + q('Authorization: Bearer ' + key) + ' \\',
    '  -H ' + q('Content-Type: application/json') + ' \\',
    '  -d ' + q('{"model":"' + model + '","input":"hi"}'),
  ].join('\n');
  if (flavor === 'anthropic') return [
    'curl ' + q(base + '/v1/messages') + ' \\',
    '  -H ' + q('x-api-key: ' + key) + ' \\',
    '  -H ' + q('anthropic-version: 2023-06-01') + ' \\',
    '  -H ' + q('Content-Type: application/json') + ' \\',
    '  -d ' + q('{"model":"' + model + '","max_tokens":1024,"messages":[{"role":"user","content":"hi"}]}'),
  ].join('\n');
  if (flavor === 'gemini') return [
    'curl ' + q(base + '/v1beta/models/' + model + ':generateContent') + ' \\',
    '  -H ' + q('x-goog-api-key: ' + key) + ' \\',
    '  -H ' + q('Content-Type: application/json') + ' \\',
    '  -d ' + q('{"contents":[{"parts":[{"text":"hi"}]}]}'),
  ].join('\n');
  return [
    'curl ' + q(base + '/systemone') + ' \\',
    '  -H ' + q('Authorization: Bearer ' + key) + ' \\',
    '  -H ' + q('Content-Type: application/json') + ' \\',
    '  -d ' + q('{"model":"' + model + '","state":{"message":"hello"},"questions":{"intent":{"type":"choice","instructions":"Choose an intent","criteria":{"chat":"Conversation","other":"Anything else"}}}}'),
  ].join('\n');
}

function python({ flavor, origin, model, key }) {
  const base = apiBase(origin, flavor);
  if (flavor === 'openai') return `from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="${key}")
r = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "hi"}],
)
print(r.choices[0].message.content)`;
  if (flavor === 'responses') return `from openai import OpenAI

client = OpenAI(base_url="${base}", api_key="${key}")
r = client.responses.create(model="${model}", input="hi")
print(r.output_text)`;
  if (flavor === 'anthropic') return `import anthropic

client = anthropic.Anthropic(base_url="${origin}", api_key="${key}")
m = client.messages.create(
    model="${model}",
    max_tokens=1024,
    messages=[{"role": "user", "content": "hi"}],
)
print(m.content[0].text)`;
  if (flavor === 'gemini') return `from google import genai

client = genai.Client(api_key="${key}", http_options={"base_url": "${origin}"})
r = client.models.generate_content(model="${model}", contents="hi")
print(r.text)`;
  return `import requests

r = requests.post("${base}/systemone", headers={
    "Authorization": "Bearer ${key}",
    "Content-Type": "application/json",
}, json={
    "model": "${model}",
    "state": {"message": "hello"},
    "questions": {"intent": {
        "type": "choice",
        "instructions": "Choose an intent",
        "criteria": {"chat": "Conversation", "other": "Anything else"},
    }},
})
print(r.json()["answers"]["intent"]["choice"])`;
}

function node({ flavor, origin, model, key }) {
  const base = apiBase(origin, flavor);
  if (flavor === 'openai') return `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${base}", apiKey: "${key}" });
const r = await client.chat.completions.create({
  model: "${model}",
  messages: [{ role: "user", content: "hi" }],
});
console.log(r.choices[0].message.content);`;
  if (flavor === 'responses') return `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${base}", apiKey: "${key}" });
const r = await client.responses.create({ model: "${model}", input: "hi" });
console.log(r.output_text);`;
  if (flavor === 'anthropic') return `import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ baseURL: "${origin}", apiKey: "${key}" });
const m = await client.messages.create({
  model: "${model}",
  max_tokens: 1024,
  messages: [{ role: "user", content: "hi" }],
});
console.log(m.content[0].text);`;
  if (flavor === 'gemini') return `import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: "${key}",
  httpOptions: { baseUrl: "${origin}" },
});
const r = await ai.models.generateContent({ model: "${model}", contents: "hi" });
console.log(r.text);`;
  return `const r = await fetch("${base}/systemone", {
  method: "POST",
  headers: {
    Authorization: "Bearer ${key}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "${model}",
    state: { message: "hello" },
    questions: { intent: {
      type: "choice",
      instructions: "Choose an intent",
      criteria: { chat: "Conversation", other: "Anything else" },
    } },
  }),
});
const answer = (await r.json()).answers.intent;
console.log(answer.choice, answer.confidence);`;
}

export function gatewayExample({ flavor, lang, os, origin, model, key = 'YOUR_CALLER_KEY' }) {
  const safeFlavor = GATEWAY_APIS.some(([id]) => id === flavor) ? flavor : 'openai';
  const safeLang = GATEWAY_LANGS.some(([id]) => id === lang) ? lang : 'curl';
  const request = { flavor: safeFlavor, os: os === 'unix' ? 'unix' : 'windows', origin, model, key };
  if (safeFlavor === 'systemone' && safeLang === 'shell') request.flavor = 'systemone';
  return ({ shell, curl, python, node })[safeLang](request);
}
