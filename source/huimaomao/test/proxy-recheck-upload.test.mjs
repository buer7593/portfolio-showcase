import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCanary, approvedReadback, runProbe, runStableProbe } from '../ops/proxy-recheck/upload-probe.mjs';

function harness({ status = 200, reset = false, wrongPixels = false, country = 'SG', url = 'https://cdn.getapib.org/canary.png' } = {}) {
  const calls = [], agents = [], fixture = makeCanary(); let uploads = 0;
  const evidence = bytes => ({ dimensions: '512x384;', pixelSha256: bytes.equals(fixture) ? 'same' : 'changed' });
  return { calls, agents, fixture, options: {
    proxyUrl: 'http://127.0.0.1:18000', apiKey: 'test-only', fixture, evidence,
    agentFactory: () => { const agent = { destroyed: false, async destroy() { this.destroyed = true; } }; agents.push(agent); return agent; },
    fetchImpl: async (address, init) => {
      calls.push({ address, init });
      if (address.includes('/cdn-cgi/trace')) return new Response('loc=' + country + '\n');
      if (init.method === 'POST') {
        if (++uploads === 1 && reset) throw Object.assign(new Error('reset'), { cause: { code: 'ECONNRESET' } });
        return new Response(JSON.stringify({ data: { url } }), { status });
      }
      return new Response(wrongPixels ? Buffer.from('bad') : fixture);
    }
  } };
}
test('canary has exact PNG dimensions and a substantial upload body', () => {
  const bytes = makeCanary(); assert.ok(bytes.length > 590000); assert.equal(bytes.readUInt32BE(16), 512); assert.equal(bytes.readUInt32BE(20), 384);
});
test('successful upload requires SG, HTTP200, readback, identical decoded pixels and independent connections', async () => {
  const h = harness(), result = await runProbe(h.options);
  assert.equal(result.ok, true); assert.equal(result.identicalDecodedPixels, true);
  assert.equal(result.generationHttpCalls, 0); assert.equal(result.paidCalls, 0);
  assert.equal(h.calls.filter(c => c.init.method === 'POST').length, 1);
  assert.equal(new Set(h.calls.map(c => c.init.dispatcher)).size, 3); assert.ok(h.agents.every(a => a.destroyed));
  assert.ok(h.calls.every(c => !c.address.includes('generations')));
});
test('reset retries upload once with new multipart and new connection', async () => {
  const h = harness({ reset: true }), result = await runProbe(h.options);
  assert.equal(result.ok, true); assert.equal(result.uploadCalls, 2);
  const posts = h.calls.filter(c => c.init.method === 'POST');
  assert.notEqual(posts[0].init.body, posts[1].init.body); assert.notEqual(posts[0].init.dispatcher, posts[1].init.dispatcher);
  assert.ok(h.agents.every(a => a.destroyed));
});
for (const [name, options, code] of [
  ['401 is not a successful upload', { status: 401 }, 'UPLOAD_HTTP_FAILED'],
  ['wrong pixels fail closed', { wrongPixels: true }, 'PIXEL_OR_DIMENSION_MISMATCH'],
  ['non SG stops before upload', { country: 'US' }, 'EGRESS_NOT_SG'],
  ['foreign readback is rejected', { url: 'https://evil.example/image.png' }, 'READBACK_URL_REJECTED']
]) test(name, async () => { const h = harness(options), r = await runProbe(h.options); assert.equal(r.ok, false); assert.equal(r.error, code); if (options.country) assert.equal(r.uploadCalls, 0); });
test('transient HTTP failure has bounded retries, all connections destroyed', async () => {
  const h = harness({ status: 503 }), r = await runProbe(h.options); assert.equal(r.ok, false); assert.equal(r.uploadCalls, 2); assert.ok(h.agents.every(a => a.destroyed));
});
test('readback URL gate excludes userinfo, insecure protocols, nonstandard ports and suffix tricks', () => {
  for (const u of ['http://getapib.org/x','https://getapib.org.evil/x','https://user@getapib.org/x','https://getapib.org:8080/x']) assert.equal(approvedReadback(u), false);
});
test('business fixture covers about 9 MB without resizing or lossy encoding', () => {
  const bytes = makeCanary(2048,1536);
  assert.ok(bytes.length > 9000000 && bytes.length < 10*1024*1024);
  assert.equal(bytes.readUInt32BE(16),2048); assert.equal(bytes.readUInt32BE(20),1536);
});
test('unchanged pixels do not excuse changed metadata bytes on readback', async () => {
  const h = harness({wrongPixels:true});
  h.options.evidence = () => ({dimensions:'512x384;',pixelSha256:'same'});
  const result = await runProbe(h.options);
  assert.equal(result.ok,false); assert.equal(result.error,'READBACK_BYTES_CHANGED');
});
test('business health requires two independent successful uploads and readbacks', async () => {
  const h = harness(); const r = await runStableProbe(h.options);
  assert.equal(r.ok,true); assert.equal(r.successfulRuns,2); assert.equal(r.uploadCalls,2);
  assert.equal(h.agents.length,6); assert.ok(h.agents.every(a=>a.destroyed));
});
test('a success followed by a failure cannot be reported as healthy', async () => {
  const h = harness(); const fetch = h.options.fetchImpl; let posts=0;
  h.options.fetchImpl = async (address,init) => {
    if(init.method==='POST' && ++posts===2) return new Response('{}',{status:401});
    return fetch(address,init);
  };
  const r = await runStableProbe(h.options);
  assert.equal(r.ok,false); assert.equal(r.successfulRuns,1); assert.equal(r.error,'UPLOAD_HTTP_FAILED');
});
