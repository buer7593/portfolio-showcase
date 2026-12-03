const terminal = new Set(['succeeded', 'failed', 'cancelled']);
const providerPending = new Set(['submitting', 'unknown', 'queued', 'running', 'archiving']);
const projectable = new Set([...providerPending, ...terminal, 'not_submitted', 'pending']);

export const generationSlotLabel = {
  awaiting_submission: '等待提交核对', not_submitted: '尚未提交', pending: '等待提交', submitting: '提交待确认',
  queued: '排队中', running: '生成中', archiving: '保存成果中', unknown: '结果待核对',
  ready: '等待空余图层', succeeded: '已回填', failed: '生成失败', cancelled: '已取消'
};

const jobsOf = document => document.generationJobs || [];
const slotKey = (confirmationId, index) => `${confirmationId}:${index}`;
export const generationResultLayerId = (confirmationId, index) => `generated:${slotKey(confirmationId, index)}`;
const jobId = job => job.operationId || job.confirmationId;

export function outstandingCanvasGenerationSlots(document) {
  return jobsOf(document).flatMap(job => job.slots.filter(slot => !terminal.has(slot.state)));
}

function overlaps(a, b) {
  return a.x < b.x + b.width + 16 && a.x + a.width + 16 > b.x
    && a.y < b.y + b.height + 16 && a.y + a.height + 16 > b.y;
}

export function makeCanvasGenerationJob({ confirmationId, operationId, tool, actor, count, ratio, title, sourceLayerIds }, document, bounds) {
  const id = operationId || confirmationId;
  if (typeof id !== 'string' || !id || !Number.isInteger(count) || count < 1 || count > 4) {
    throw new Error('画布操作缺少有效批次和数量。');
  }
  if (jobsOf(document).length >= 200) throw new Error('这张画布的生成批次已达上限，请新建画布继续。');
  if (document.layers.length + outstandingCanvasGenerationSlots(document).length + count > 500) {
    throw new Error('画布没有足够空余图层放置本次生图，请先移除一些图层。');
  }
  const viewport = document.viewport;
  const [ratioWidth, ratioHeight] = String(ratio || '').split(':').map(Number);
  const aspect = ratioWidth > 0 && ratioHeight > 0 ? ratioWidth / ratioHeight : 1;
  const longest = Math.max(72, Math.min(300, Math.min(bounds.width, bounds.height) / (2.8 * viewport.zoom)));
  const width = Math.max(1, Math.round(longest * Math.min(1, aspect)));
  const height = Math.max(1, Math.round(longest * Math.min(1, 1 / aspect)));
  const north = (42 - viewport.y) / viewport.zoom;
  const west = (42 - viewport.x) / viewport.zoom;
  const limit = value => Math.max(-1e7, Math.min(1e7, value));
  const occupied = [
    ...document.layers.filter(layer => !layer.parentId && !layer.hidden).map(layer => ({
      x: layer.x, y: layer.y,
      width: layer.width * Math.abs(layer.scaleX ?? 1), height: layer.height * Math.abs(layer.scaleY ?? 1)
    })),
    ...jobsOf(document).flatMap(job => job.slots.filter(slot => slot.state !== 'succeeded'))
  ];
  const columns = Math.max(1, Math.min(4, Math.floor((bounds.width / viewport.zoom - 60) / (width + 24))));
  let cursor = 0;
  const slots = Array.from({ length: count }, (_, index) => {
    let position;
    do {
      position = { x: limit(west + cursor % columns * (width + 24)), y: limit(north + Math.floor(cursor / columns) * (height + 24)), width, height };
      cursor++;
    } while (cursor < 512 && occupied.some(rect => overlaps(position, rect)));
    occupied.push(position);
    return { index, ...position, state: 'awaiting_submission' };
  });
  return {
    ...(operationId ? { operationId, tool, ...(actor ? { actor } : {}) } : { confirmationId }),
    title: String(title || 'AI 生图').slice(0, 80), sourceLayerIds: [...new Set(sourceLayerIds || [])].slice(0, 32), slots
  };
}

export function canvasOperationState(tool, receipt, operationId) {
  const batch = tool === 'generation' ? receipt.batch : receipt;
  if (batch?.operationId !== operationId) throw new Error('服务器回执与画布操作不一致。');
  const items = tool === 'generation' ? batch.items : [{
    index: 0, localId: operationId, status: batch.status === 'ready' ? 'pending' : batch.status,
    reason: batch.reason, ...batch.output
  }];
  return {
    operationId, tool, actor: receipt.actor,
    attempts: items.map(item => ({ ...item, id: item.localId, error: item.reason }))
  };
}

export function canvasOperationNeedsReconcile(state) {
  return state.tool === 'generation' && state.attempts.some(attempt =>
    attempt.status === 'pending' || providerPending.has(attempt.status));
}

export function rejectCanvasOperation(document, operationId, message) {
  const job = jobsOf(document).find(item => item.operationId === operationId);
  if (!job || job.slots.some(slot => slot.state !== 'awaiting_submission')) return null;
  const slots = job.slots.map(slot => ({ ...slot, state: 'failed', error: String(message || '操作未提交。').slice(0, 500) }));
  return { ...document, generationJobs: document.generationJobs.map(item => item === job ? { ...job, slots } : item) };
}

function trackedOwnedAttempts(document, state) {
  if (!state?.currentActor || !Array.isArray(state.imageGeneration?.attempts)) return [];
  const tracked = new Map(jobsOf(document).filter(job => !job.operationId)
    .flatMap(job => job.slots.map(slot => [slotKey(job.confirmationId, slot.index), slot])));
  return state.imageGeneration.attempts.filter(attempt => {
    if (attempt.actor !== state.currentActor || !attempt.id || !Number.isInteger(attempt.index)) return false;
    const slot = tracked.get(slotKey(attempt.confirmationId, attempt.index));
    return slot && !terminal.has(slot.state) && (!slot.attemptId || slot.attemptId === attempt.id);
  });
}

export function pendingCanvasGenerationAttempts(document, state) {
  return [...new Set(trackedOwnedAttempts(document, state)
    .filter(attempt => providerPending.has(attempt.status)).map(attempt => attempt.id))];
}

export function applyCanvasGenerationState(document, state) {
  const directJob = state?.operationId && jobsOf(document).find(job => job.operationId === state.operationId
    && job.tool === state.tool && (!job.actor || job.actor === state.actor));
  const attempts = new Map(directJob
    ? state.attempts.map(attempt => [slotKey(directJob.operationId, attempt.index), attempt])
    : trackedOwnedAttempts(document, state).map(attempt => [slotKey(attempt.confirmationId, attempt.index), attempt]));
  const layers = [...document.layers];
  const byId = new Set(layers.map(layer => layer.id));
  const byAsset = new Set(layers.map(layer => layer.assetId));
  const addedLayers = [];
  let changed = false;
  const jobs = jobsOf(document).map(job => ({ ...job, slots: job.slots.map(slot => {
    const attempt = attempts.get(slotKey(jobId(job), slot.index));
    if (terminal.has(slot.state) || !attempt?.id || !projectable.has(attempt.status)
      || (slot.attemptId && slot.attemptId !== attempt.id)) return slot;
    if (slot.observedAt && attempt.updatedAt && slot.observedAt > attempt.updatedAt) return slot;
    if (slot.state === 'ready' && attempt.status !== 'succeeded') return slot;
    const { error: _oldError, ...previous } = slot;
    const next = { ...previous, attemptId: attempt.id, state: attempt.status };
    if (typeof attempt.updatedAt === 'string' && Number.isFinite(Date.parse(attempt.updatedAt))) next.observedAt = attempt.updatedAt;
    if (['failed', 'cancelled', 'not_submitted', 'archiving', 'unknown'].includes(attempt.status) && typeof attempt.error === 'string' && attempt.error) {
      next.error = attempt.error.slice(0, 500);
    }
    if (attempt.status === 'succeeded') {
      if (!attempt.assetId) return slot;
      const id = generationResultLayerId(jobId(job), slot.index);
      const alreadyAdded = byId.has(id) || byAsset.has(attempt.assetId);
      if (!alreadyAdded && layers.length >= 500) next.state = 'ready';
      else if (!alreadyAdded) {
        const aspect = attempt.width > 0 && attempt.height > 0 ? attempt.width / attempt.height : slot.width / slot.height;
        const width = Math.max(1, Math.min(slot.width, Math.round(slot.height * aspect)));
        const height = Math.max(1, Math.min(slot.height, Math.round(slot.width / aspect)));
        const layer = {
          id, type: 'image', assetId: attempt.assetId, name: job.slots.length > 1 ? `${job.title} ${slot.index + 1}` : job.title,
          x: slot.x, y: slot.y, width, height,
          ...(attempt.assetVersionId ? { assetVersionId: attempt.assetVersionId } : {}),
          ...(job.sourceLayerIds?.length ? { sourceLayerIds: job.sourceLayerIds } : {})
        };
        byId.add(id);
        byAsset.add(attempt.assetId);
        layers.push(layer);
        addedLayers.push(layer);
      }
    }
    if (JSON.stringify(slot) !== JSON.stringify(next)) changed = true;
    return next;
  }) }));
  return changed ? { document: { ...document, generationJobs: jobs, layers }, addedLayers } : null;
}
