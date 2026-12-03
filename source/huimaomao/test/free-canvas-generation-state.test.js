import assert from 'node:assert/strict';
import test from 'node:test';
import { createCreativeProjectStore } from '../creative-project-store.js';
import { normalizePixelCanvasDocument } from '../pixel-canvas-document.js';
import {
  applyCanvasGenerationState, canvasOperationNeedsReconcile, canvasOperationState, generationResultLayerId,
  makeCanvasGenerationJob, outstandingCanvasGenerationSlots, pendingCanvasGenerationAttempts, rejectCanvasOperation
} from '../public/free-canvas-generation-state.js';

const layout = { width: 1100, height: 720 };
const original = { id: 'original-layer', type: 'image', assetId: 'original-asset', name: 'Original', x: 36, y: 60, width: 132, height: 178 };
const initial = () => ({ layers: [original], viewport: { x: -34, y: 11, zoom: 1.2 }, prompt: 'retain prompt' });
const batch = (document, confirmationId, count = 2) => makeCanvasGenerationJob({
  confirmationId, count, ratio: '16:9', title: 'Fixture image', sourceLayerIds: [original.id]
}, document, layout);
const attempt = (confirmationId, index, status, extra = {}) => ({
  actor: 'owner', confirmationId, index, status, id: `${confirmationId}-${index}`, ...extra
});
const authority = (...attempts) => ({ currentActor: 'owner', imageGeneration: { attempts } });

test('stored placeholders survive reload and accept one result at a time with partial failure', async (t) => {
  const store = createCreativeProjectStore({ dbPath: ':memory:' });
  await store.init();
  t.after(() => store.close());
  const project = store.launch('owner', { launchId: 'jobs-test', blank: true, pixelCanvas: { source: { type: 'blank' } } });
  const id = project.project.id;
  const base = initial();
  const first = batch(base, 'confirm-1');
  const canvas = { ...base, generationJobs: [first] };
  const second = batch(canvas, 'confirm-2', 1);
  canvas.generationJobs.push(second);
  const saved = store.updatePixelCanvas('owner', id, { revision: 1, document: canvas });
  const restored = store.get('owner', id).pixelCanvas;
  assert.deepEqual(restored.document, saved.pixelCanvas.document);
  assert.equal(restored.document.generationJobs[0].slots[0].state, 'awaiting_submission');
  assert.notDeepEqual(first.slots[0], second.slots[0]);

  const running = authority(attempt('confirm-1', 0, 'running'), attempt('confirm-1', 1, 'not_submitted'), attempt('confirm-2', 0, 'unknown'));
  assert.deepEqual(pendingCanvasGenerationAttempts(restored.document, running), ['confirm-1-0', 'confirm-2-0']);
  const projected = applyCanvasGenerationState(restored.document, running).document;
  assert.equal(projected.generationJobs[0].slots[1].state, 'not_submitted');
  assert.deepEqual(projected.layers, restored.document.layers);

  const partial = authority(
    attempt('confirm-1', 0, 'succeeded', { assetId: 'result-one', assetVersionId: 'version-one' }),
    attempt('confirm-1', 1, 'failed', { error: 'Provider rejected this image' }),
    attempt('confirm-2', 0, 'running')
  );
  const firstResult = applyCanvasGenerationState(projected, partial);
  assert.deepEqual(firstResult.addedLayers.map(layer => layer.assetId), ['result-one']);
  const preserved = store.updatePixelCanvas('owner', id, { revision: restored.revision, document: firstResult.document }).pixelCanvas;
  const result = preserved.document.layers.find(layer => layer.id === generationResultLayerId('confirm-1', 0));
  assert.equal(result.assetVersionId, 'version-one');
  assert.deepEqual(result.sourceLayerIds, [original.id]);
  assert.deepEqual(preserved.document.viewport, base.viewport);
  assert.deepEqual(preserved.document.layers[0], restored.document.layers[0]);
  assert.equal(preserved.document.generationJobs[0].slots[1].error, 'Provider rejected this image');
  assert.equal(applyCanvasGenerationState(preserved.document, partial), null);

  const late = applyCanvasGenerationState(preserved.document, authority(attempt('confirm-2', 0, 'succeeded', { assetId: 'result-two' })));
  assert.deepEqual(late.document.layers.map(layer => layer.assetId), ['original-asset', 'result-one', 'result-two']);
  assert.equal(outstandingCanvasGenerationSlots(late.document).length, 0);
  assert.equal(applyCanvasGenerationState(late.document, authority(attempt('confirm-2', 0, 'unknown'))), null);
  const afterDeletion = { ...late.document, layers: late.document.layers.filter(layer => layer.assetId !== 'result-two') };
  assert.equal(applyCanvasGenerationState(afterDeletion, authority(attempt('confirm-2', 0, 'succeeded', { assetId: 'result-two' }))), null);
});

test('reconciliation ignores foreign and untracked operations and stale observations', () => {
  const document = initial();
  document.generationJobs = [batch(document, 'tracked')];
  const foreign = attempt('tracked', 0, 'succeeded', { actor: 'other', assetId: 'bad' });
  const untracked = attempt('other-confirmation', 1, 'running');
  assert.deepEqual(pendingCanvasGenerationAttempts(document, authority(foreign, untracked)), []);
  assert.equal(applyCanvasGenerationState(document, authority(foreign, untracked)), null);
  const known = applyCanvasGenerationState(document, authority(attempt('tracked', 0, 'running', {
    updatedAt: '2026-11-30T12:00:00.000Z'
  }))).document;
  const stale = attempt('tracked', 0, 'queued', { updatedAt: '2026-11-30T11:59:50.000Z' });
  assert.equal(applyCanvasGenerationState(known, authority(stale)), null);
  const wrong = attempt('tracked', 0, 'succeeded', { id: 'not-the-bound-attempt', assetId: 'wrong' });
  assert.equal(applyCanvasGenerationState(known, authority(wrong)), null);
});

test('old documents need no generation field and malformed job records are rejected', () => {
  const document = initial();
  assert.equal('generationJobs' in normalizePixelCanvasDocument(document), false);
  const job = batch(document, 'duplicate');
  assert.throws(() => normalizePixelCanvasDocument({ ...document, generationJobs: [job, job] }), /重复/);
  const slots = [{ ...job.slots[0], index: 1 }];
  assert.throws(() => normalizePixelCanvasDocument({ ...document, generationJobs: [{ ...job, slots }] }), /占位/);
});

test('direct generation restores placeholders and projects each result or failure by operation ID', () => {
  const document = initial();
  document.generationJobs = [makeCanvasGenerationJob({
    operationId: 'direct', actor: 'owner', tool: 'generation', count: 2, ratio: '16:9',
    title: 'AI 生图', sourceLayerIds: [original.id]
  }, document, layout)];
  const restored = normalizePixelCanvasDocument(document);
  assert.equal(restored.generationJobs[0].operationId, 'direct');
  const status = (actor, ...items) => canvasOperationState('generation', {
    actor, batch: { operationId: 'direct', items }
  }, 'direct');
  const success = { index: 0, localId: 'image-1', status: 'succeeded', assetId: 'canvas-result', assetVersionId: 'v1', width: 160, height: 90 };
  const queued = { index: 1, localId: 'image-2', status: 'queued' };
  assert.equal(applyCanvasGenerationState(restored, status('visitor', success)), null);
  const state = status('owner', success, queued);
  assert.equal(canvasOperationNeedsReconcile(state), true);
  const first = applyCanvasGenerationState(restored, state);
  assert.deepEqual(first.addedLayers.map(layer => [layer.id, layer.assetVersionId, layer.sourceLayerIds]),
    [['generated:direct:0', 'v1', [original.id]]]);
  const complete = status('owner', success, { ...queued, status: 'failed', reason: '供应商拒绝生成' });
  const final = applyCanvasGenerationState(normalizePixelCanvasDocument(first.document), complete);
  assert.equal(canvasOperationNeedsReconcile(complete), false);
  assert.deepEqual(final.addedLayers, []);
  assert.equal(final.document.generationJobs[0].slots[1].error, '供应商拒绝生成');
  assert.equal(outstandingCanvasGenerationSlots(final.document).length, 0);
  assert.equal(applyCanvasGenerationState(final.document, state), null);
  assert.throws(() => canvasOperationState('generation', { batch: { operationId: 'wrong' } }, 'direct'), /不一致/);
});

test('an interrupted batch reconciles pending slots and releases their layer capacity', () => {
  const document = initial();
  document.layers = Array.from({ length: 498 }, (_, index) => ({ ...original, id: `occupied-${index}` }));
  const job = makeCanvasGenerationJob({ operationId: 'interrupted', tool: 'generation', count: 2 }, document, layout);
  document.generationJobs = [job];
  const status = (first, second) => canvasOperationState('generation', {
    batch: { operationId: 'interrupted', items: [
      { index: 0, localId: 'first', status: first }, { index: 1, localId: 'second', ...second }
    ] }
  }, 'interrupted');
  const before = status('failed', { status: 'pending' });
  assert.equal(canvasOperationNeedsReconcile(before), true);
  const pending = applyCanvasGenerationState(document, before).document;
  assert.equal(outstandingCanvasGenerationSlots(pending).length, 1);
  assert.throws(() => batch(pending, 'new-batch'), /空余图层/);

  const reason = '批次派发已中断，此项未提交且未扣费。';
  const after = status('failed', { status: 'cancelled', reason });
  const settled = applyCanvasGenerationState(pending, after).document;
  assert.equal(canvasOperationNeedsReconcile(after), false);
  assert.equal(outstandingCanvasGenerationSlots(settled).length, 0);
  assert.equal(settled.generationJobs[0].slots[1].error, reason);
  assert.equal(batch(settled, 'new-batch').slots.length, 2);
});

test('CI status can recover an original operation and never duplicates a result already on the canvas', () => {
  const document = initial();
  document.generationJobs = [makeCanvasGenerationJob({
    operationId: 'ci', tool: 'upscale', count: 1, title: '高清放大', sourceLayerIds: [original.id]
  }, document, layout)];
  const restored = normalizePixelCanvasDocument(document);
  const read = (status, output) => canvasOperationState('upscale', { operationId: 'ci', status, output }, 'ci');
  const unknown = applyCanvasGenerationState(restored, read('unknown')).document;
  assert.equal(outstandingCanvasGenerationSlots(unknown)[0].state, 'unknown');
  assert.equal(rejectCanvasOperation(unknown, 'ci'), null);
  assert.equal(rejectCanvasOperation(restored, 'ci', '不可用').generationJobs[0].slots[0].error, '不可用');
  const complete = read('succeeded', { assetId: 'upscaled', assetVersionId: 'upscaled-v1', width: 264, height: 356 });
  assert.equal(canvasOperationNeedsReconcile(complete), false);
  const projected = applyCanvasGenerationState(unknown, complete);
  assert.deepEqual(projected.addedLayers.map(layer => [layer.name, layer.sourceLayerIds, layer.assetVersionId]),
    [['高清放大', [original.id], 'upscaled-v1']]);
  const fromHistory = { ...unknown, layers: [...unknown.layers, { ...projected.addedLayers[0], id: 'manual' }] };
  const deduplicated = applyCanvasGenerationState(fromHistory, complete);
  assert.deepEqual(deduplicated.addedLayers, []);
  assert.equal(outstandingCanvasGenerationSlots(deduplicated.document).length, 0);
});
