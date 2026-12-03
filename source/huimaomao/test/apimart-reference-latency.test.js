import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { submitApiMartImage } from '../server.js';

const source = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
function functionSource(name, next) {
  const begin = source.indexOf(name);
  const end = source.indexOf(next, begin);
  assert.ok(begin >= 0 && end > begin);
  return source.slice(begin, end);
}

test('ApiMart resolves originals once and leaves lossless preparation to its submitter', async () => {
  let rawReads = 0, legacyPreparations = 0, submissions = 0;
  const original = { buffer: Buffer.from('fixture-original'), mime: 'image/png', name: 'reference.png' };
  const context = vm.createContext({
    GENERATION_REFERENCE_IMAGE_LIMIT: 14,
    resolveOriginalReferenceImage: async () => { rawReads++; return original; },
    cliProxyReferenceImage: async () => { legacyPreparations++; throw Error('duplicate encoding'); },
    submitApiMartImage: async request => { submissions++; assert.equal(request.references[0], original); return { data: { id: 'task_fixture' } }; },
    console: { info() {} },
    undiciFetch() { throw Error('unexpected external HTTP'); }
  });
  vm.runInContext(functionSource('async function cliProxyReferenceImages(', '\nasync function cliProxyReferenceImage('), context);
  vm.runInContext(functionSource('function modelRelayImageAdapters(', '\nasync function ensureModelRelayStore('), context);
  await context.modelRelayImageAdapters({ legacy: {} }).apimart.generate({
    payload: { images: ['fixture-url'], localId: 'fixture-local-id' },
    connection: {}, providerModel: 'gemini-3-pro-image-preview'
  });
  assert.equal(rawReads, 1);
  assert.equal(legacyPreparations, 0);
  assert.equal(submissions, 1);
  await assert.rejects(context.cliProxyReferenceImages(['fixture-url']), /duplicate encoding/);
  assert.equal(legacyPreparations, 1, 'other adapters retain their preparation');
});

test('stage timings separate preparation, upload and submission without leaking image data', async () => {
  const timings = [], paths = [];
  const result = await submitApiMartImage({
    payload: { prompt: 'fixture-private-prompt' },
    connection: { baseUrl: 'https://api.apimart.ai/v1', apiKey: 'offline-fixture' },
    providerModel: 'gemini-3-pro-image-preview',
    references: [{ buffer: Buffer.from('fixture-image'), mime: 'image/png', name: 'fixture.png' }]
  }, {
    onTiming: detail => timings.push(detail),
    createDispatcher: () => ({ async destroy() {} }),
    fetch: async url => {
      paths.push(new URL(url).pathname);
      return Response.json(url.endsWith('/uploads/images')
        ? { url: 'https://getapib.org/fixture.png' }
        : { data: [{ task_id: 'task_TIMING_FIXTURE' }] });
    }
  });
  assert.equal(result.data.id, 'task_TIMING_FIXTURE');
  assert.deepEqual(paths, ['/v1/uploads/images', '/v1/images/generations']);
  assert.deepEqual(timings.map(x => x.stage), ['reference_prepare', 'reference_upload', 'image_submit']);
  assert.ok(timings.every(x => Number.isFinite(x.durationMs) && x.durationMs >= 0));
  assert.doesNotMatch(JSON.stringify(timings), /fixture-private-prompt|fixture-image|https:|offline-fixture/);
});

test('a broken timing consumer cannot prevent or repeat a generation submission', async () => {
  let submissions = 0;
  const result = await submitApiMartImage({
    payload: { prompt: 'offline' },
    connection: { apiKey: 'offline-fixture' },
    providerModel: 'gemini-3-pro-image-preview'
  }, {
    onTiming() { throw Error('diagnostics unavailable'); },
    fetch: async () => { submissions++; return Response.json({ data: [{ task_id: 'task_ONCE' }] }); }
  });
  assert.equal(result.data.id, 'task_ONCE');
  assert.equal(submissions, 1);
});
