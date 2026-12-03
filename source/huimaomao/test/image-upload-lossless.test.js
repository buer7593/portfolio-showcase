import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { prepareLosslessImage, optimizeUploadTemp, handleLosslessImageUpload, prepareCompletedImageUpload } from '../image-upload-lossless.js';
import { prepareLosslessUploadFile } from '../public/image-upload-lossless.js';

const png = size => Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(size, 1)]);
const original = png(200), smaller = png(20);
const same = { geometry: '12,10,1,Undefined,;', pixels: 'original-pixels', profiles: {} };
const verified = { inspect: async () => same, encode: async () => smaller, allowedMimes: ['image/png'] };

test('adopts only a smaller verified image and leaves the input unchanged', async () => {
  const before = Buffer.from(original);
  const result = await prepareLosslessImage(original, verified);
  assert.equal(result.compressed, true); assert.equal(result.buffer, smaller);
  assert.deepEqual(original, before);
  assert.equal((await prepareLosslessImage(original, { ...verified, encode: async () => png(300) })).buffer, original);
});

test('rejects changes to dimensions, decoded pixels, frame count and colour profiles', async () => {
  for (const changed of [
    { ...same, geometry: '6,5,1,Undefined,;' }, { ...same, pixels: 'lossy-pixels' },
    { ...same, geometry: '12,10,2,Undefined,;' }, { ...same, profiles: { icc: 'changed' } }
  ]) {
    const result = await prepareLosslessImage(original, { ...verified, inspect: async b => b === original ? same : changed });
    assert.equal(result.buffer, original); assert.equal(result.compressed, false);
  }
});

test('encoder/inspection failure keeps original; an upload limit never permits lossy fallback', async () => {
  const unavailable = { ...verified, encode: async () => { throw Error('codec missing'); } };
  assert.equal((await prepareLosslessImage(original, unavailable)).buffer, original);
  await assert.rejects(() => prepareLosslessImage(original, { ...unavailable, limitBytes: 10 }), e => e.statusCode === 413 && /未自动缩图/.test(e.message));
  await assert.rejects(() => prepareLosslessImage(original, { ...verified, limitBytes: 10 }), { statusCode: 413 });
});

test('multipart temp optimization recalculates content metadata and cannot overwrite a saved original', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lossless-upload-'));
  try {
    const saved = path.join(directory, 'saved-original.png'); await writeFile(saved, original);
    const temporary = path.join(directory, '.upload-owned.tmp'); await writeFile(temporary, original);
    const result = await optimizeUploadTemp({ tempPath: temporary, bytes: original.length }, verified);
    assert.deepEqual(await readFile(saved), original);
    assert.deepEqual(await readFile(result.tempPath), smaller);
    assert.equal(result.bytes, smaller.length); assert.equal(result.sha256.length, 64);
    assert.equal((await readdir(directory)).includes('.upload-owned.tmp'), false);
  } finally { await rm(directory, { recursive: true }); }
});

test('preparation handler preserves binary response and rejects non-images/oversized bodies', async t => {
  const server = http.createServer((req, res) => {
    handleLosslessImageUpload(req, res, { limitBytes: 256 }).catch(e => { res.writeHead(e.statusCode || 500).end(e.message); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const okay = await fetch(url, { method: 'POST', body: original });
  assert.equal(okay.status, 200); assert.deepEqual(Buffer.from(await okay.arrayBuffer()), original);
  assert.equal((await fetch(url, { method: 'POST', body: 'not an image' })).status, 422);
  assert.equal((await fetch(url, { method: 'POST', body: png(300) })).status, 413);
});

test('browser direct uploads use a new file, preserve original, and fall back on preparation failure', async () => {
  const file = new File([original], 'original.png', { type: 'image/png', lastModified: 10 });
  const prepared = await prepareLosslessUploadFile(file, { fetch: async () => new Response(smaller, { headers: { 'Content-Type': 'image/png' } }) });
  assert.notEqual(prepared, file); assert.equal(prepared.size, smaller.length);
  assert.equal(file.size, original.length); assert.deepEqual(Buffer.from(await file.arrayBuffer()), original);
  assert.equal(await prepareLosslessUploadFile(file, { fetch: async () => { throw Error('offline'); } }), file);
  assert.equal(await prepareLosslessUploadFile(file, { fetch: async () => new Response(png(300), { headers: { 'Content-Type': 'image/png' } }) }), file);
});

test('signed upload completion validates original digest then stores a separate optimized object', async () => {
  const { createHash } = await import('node:crypto');
  const sha = b => createHash('sha256').update(b).digest('hex');
  const upload = { objectKey: 'signed/original.png', bytes: original.length, mime: 'image/png', sha256: sha(original) };
  const writes = [];
  const options = { ...verified, load: async () => original, persist: async value => {
    writes.push(value); return { objectKey: 'signed/separate-copy.png' };
  } };
  const result = await prepareCompletedImageUpload(upload, options);
  assert.equal(result.objectKey, 'signed/separate-copy.png');
  assert.equal(result.sha256, sha(smaller)); assert.equal(result.bytes, smaller.length);
  assert.equal(upload.objectKey, 'signed/original.png'); assert.equal(upload.sha256, sha(original));
  assert.equal(writes.length, 1);
  await assert.rejects(() => prepareCompletedImageUpload({ ...upload, sha256: '0'.repeat(64) }, options), { statusCode: 422 });
  assert.equal(writes.length, 1);
  const failed = await prepareCompletedImageUpload(upload, { ...options, persist: async () => { throw Error('storage offline'); } });
  assert.deepEqual(failed, upload);
  const large = { ...upload, bytes: 65 * 1024 * 1024 };
  assert.equal(await prepareCompletedImageUpload(large, { load: () => { throw Error('must not read large source'); } }), large);
});
