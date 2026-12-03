import { createHash } from 'node:crypto';
import { createEpisode, normalizeShot } from '../../mandrama-store.js';

const clone = value => structuredClone(value);
const fail = (message, code = 'SCRIPT_DOCUMENT_INVALID', statusCode = 422) => {
  throw Object.assign(new Error(message), { code, statusCode, expose: true });
};
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}格式无效`);
  return value;
}
function text(value, max, label) {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) fail(`${label}格式或长度无效（最多 ${max} 字符）`);
  return value;
}
function id(value, label = '编号') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(value) || ['__proto__', 'constructor', 'prototype'].includes(value)) fail(`${label}无效`);
  return value;
}
function list(value, max, label) {
  if (!Array.isArray(value) || value.length > max) fail(`${label}必须为数组，最多 ${max} 项`);
  return value;
}
function unique(items, label) {
  const values = items.map(item => typeof item === 'string' ? item : item.id);
  if (new Set(values).size !== values.length) fail(`${label}编号重复`);
  return items;
}
function keys(value, allowed, label) {
  record(value, label);
  if (Object.keys(value).some(key => !allowed.includes(key))) fail(`${label}含不支持的字段`);
}
function validateScene(scene) {
  keys(scene, ['id', 'title', 'blocks'], '场次');
  return { id: id(scene.id, '场次编号'), title: text(scene.title ?? '', 160, '场次标题'),
    blocks: unique(list(scene.blocks ?? [], 2000, '段落').map(block => {
      keys(block, ['id', 'type', 'character', 'text'], '段落');
      if (!['action', 'dialogue', 'narration'].includes(block.type)) fail('段落类型无效');
      return { id: id(block.id, '段落编号'), type: block.type, character: text(block.character ?? '', 160, '说话人物'), text: text(block.text ?? '', 200000, '剧本正文') };
    }), '段落') };
}
function validateDraft(raw, project) {
  keys(raw, ['title', 'brief', 'outline', 'episodes', 'characters', 'locations', 'props', 'shotDrafts'], '剧本文档');
  const draft = { title: text(raw.title ?? '', 160, '剧本标题'), brief: text(raw.brief ?? '', 100000, '故事设定'),
    outline: text(raw.outline ?? '', 200000, '大纲'), episodes: unique(list(raw.episodes ?? [], 200, '分集').map(episode => {
      keys(episode, ['id', 'title', 'goal', 'hook', 'scenes'], '分集');
      return { id: id(episode.id, '分集编号'), title: text(episode.title ?? '', 160, '分集标题'),
        goal: text(episode.goal ?? '', 12000, '分集目标'), hook: text(episode.hook ?? '', 12000, '分集悬念'),
        scenes: unique(list(episode.scenes ?? [], 500, '场次').map(validateScene), '场次') };
    }), '分集') };
  unique(draft.episodes.flatMap(episode => episode.scenes), '场次');
  unique(draft.episodes.flatMap(episode => episode.scenes.flatMap(scene => scene.blocks)), '段落');
  for (const field of ['characters', 'locations', 'props']) draft[field] = unique(list(raw[field] ?? [], 1000, field).map(item => {
    keys(item, ['id', 'name', 'description', 'sourceSceneIds'], '筹备资料');
    const sourceSceneIds = unique(list(item.sourceSceneIds || [], 1000, '资料来源场次').map(value => id(value)), '资料来源场次');
    if (sourceSceneIds.some(value => !draft.episodes.some(episode => episode.scenes.some(scene => scene.id === value)))) fail('筹备资料引用的场次不存在');
    return { id: id(item.id), name: text(item.name ?? '', 160, '名称'), description: text(item.description ?? '', 30000, '说明'), ...(sourceSceneIds.length ? { sourceSceneIds } : {}) };
  }), field);
  const knownAssets = [...(project.freeAssets || []), ...(project.episodes || []).flatMap(episode => episode.assets || [])];
  draft.shotDrafts = unique(list(raw.shotDrafts ?? [], 2000, '文字分镜').map(shot => {
    keys(shot, ['id', 'episodeId', 'sceneId', 'title', 'action', 'dialogue', 'framing', 'camera', 'durationSeconds', 'assetIds'], '文字分镜');
    const episodeId = id(shot.episodeId, '分镜来源分集');
    const sceneId = id(shot.sceneId, '分镜来源场次');
    if (!draft.episodes.find(episode => episode.id === episodeId)?.scenes.some(scene => scene.id === sceneId)) fail('文字分镜引用的分集或场次不存在');
    const durationSeconds = shot.durationSeconds ?? 3;
    if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds < 0.5 || durationSeconds > 15) fail('镜头时长必须为 0.5–15 秒');
    const assetIds = unique(list(shot.assetIds ?? [], 100, '素材引用').map(value => id(value, '素材编号')), '素材引用');
    for (const assetId of assetIds) {
      const asset = knownAssets.find(item => item?.id === assetId);
      if (asset?.owner && asset.owner !== project.owner) fail('素材不属于当前账号', 'SCRIPT_ASSET_FORBIDDEN', 403);
    }
    return { id: id(shot.id, '镜头编号'), episodeId, sceneId, title: text(shot.title ?? '', 160, '镜头标题'),
      action: text(shot.action ?? '', 30000, '镜头动作'), dialogue: text(shot.dialogue ?? '', 30000, '镜头对白'),
      framing: text(shot.framing ?? '', 2000, '景别'), camera: text(shot.camera ?? '', 2000, '运镜'), durationSeconds, assetIds };
  }), '镜头');
  if (JSON.stringify(draft).length > 2000000) fail('剧本文档超过 200 万字符，请拆分项目');
  return draft;
}

// Legacy preparation is adapted on read only. It never changes production data.
function legacyDraft(project) {
  const episodes = (project.episodes || []).map(episode => ({ id: episode.id, title: episode.title || '', goal: episode.goal || '', hook: episode.hook || '',
    scenes: [{ id: `scene-${hash(episode.id).slice(0, 20)}`, title: '正文', blocks: [{ id: `block-${hash(episode.id).slice(0, 20)}`, type: 'action', character: '', text: episode.script?.content || '' }] }] }));
  const requirements = Object.values(project.productionPlans || {}).flatMap(plan => plan.assetRequirements || []);
  const assetsOfKind = kinds => requirements.filter(item => kinds.includes(item.kind)).map((item, index) => ({ id: `prep-${hash([item, index]).slice(0, 24)}`, name: item.name || '', description: item.description || '' }));
  return { title: project.title || '', brief: Object.values(project.productionPlans || {}).map(plan => Object.entries(plan.brief || {}).map(([key, value]) => `${key}：${value}`).join('\n')).filter(Boolean).join('\n\n'),
    outline: project.series?.volumePlan || project.series?.chapterPlan || '', episodes,
    characters: assetsOfKind(['character', 'role']), locations: assetsOfKind(['scene', 'location']), props: assetsOfKind(['prop']),
    shotDrafts: (project.episodes || []).flatMap(episode => (episode.shots || []).map(shot => ({ id: shot.id, episodeId: episode.id,
      sceneId: `scene-${hash(episode.id).slice(0, 20)}`, title: shot.purpose || `镜头 ${shot.number || 1}`, action: shot.action || '', dialogue: shot.dialogue || '',
      framing: shot.framing || '', camera: shot.camera || '', durationSeconds: shot.durationSeconds || 3, assetIds: clone(shot.assetIds || []) }))) };
}
export function readScriptDocument(project) {
  if (project.scriptDocument) return clone(project.scriptDocument);
  return { revision: 0, draft: legacyDraft(project), history: [], approvals: [], proposals: [], messages: [] };
}
function requestHash(command) {
  const value = clone(command);
  if (value.action === 'propose') delete value.proposal;
  return hash(value);
}
// Provider callers may omit the generated proposal to check a request before an LLM call.
export function readScriptOperation(project, command) {
  const operation = (project.scriptOperations || []).find(item => item.operationId === command.operationId);
  if (!operation) return null;
  const matches = command.action === 'propose' && !Object.hasOwn(command, 'proposal')
    ? operation.requestHash === requestHash(command) : operation.inputHash === hash(command);
  if (!matches) fail('相同操作编号不能用于不同内容', 'SCRIPT_OPERATION_CONFLICT', 409);
  return { ...clone(operation.result), replayed: true };
}
function saveVersion(document, draft, label, operationId) {
  document.draft = draft;
  const versionId = `script-v${document.revision + 1}-${hash(operationId).slice(0, 12)}`;
  document.history.push({ id: versionId, versionId, revision: document.revision + 1, createdAt: new Date().toISOString(), label, draft: clone(draft) });
  return versionId;
}
function validateProposal(raw, document, project) {
  keys(raw, ['message', 'changes'], '编剧建议');
  const message = text(raw.message ?? '', 30000, '建议说明');
  const changes = unique(list(raw.changes ?? [], 100, '建议变更').map(change => {
    keys(change, ['id', 'label', 'section', 'value', 'episodeId', 'sceneId'], '建议变更');
    if (!['brief', 'outline', 'episodes', 'characters', 'locations', 'props', 'shotDrafts', 'scene'].includes(change.section)) fail('建议目标不是允许的剧本区段');
    id(change.id, '建议编号'); text(change.label ?? '', 500, '建议标签');
    return clone(change);
  }), '建议');
  // Validate the resulting document together, permitting a proposal to add scenes and their shots.
  applyChanges(document.draft, changes, project);
  return { message, changes };
}
function applyChanges(draft, changes, project) {
  const next = clone(draft);
  for (const change of changes) {
    if (change.section === 'scene') {
      id(change.episodeId, '建议来源分集'); id(change.sceneId, '建议来源场次');
      const episode = next.episodes.find(item => item.id === change.episodeId);
      const index = episode?.scenes.findIndex(item => item.id === change.sceneId) ?? -1;
      if (index < 0) fail('建议引用的场次不存在');
      if (change.value?.id !== change.sceneId) fail('局部改写不能更换场次身份');
      episode.scenes[index] = clone(change.value);
    } else next[change.section] = clone(change.value);
  }
  return validateDraft(next, project);
}
function sceneScript(scene) {
  return [scene.title, ...scene.blocks.map(block => block.type === 'dialogue' && block.character ? `${block.character}：${block.text}` : block.text)].filter(Boolean).join('\n');
}
function sourceShot(shot) {
  return { id: shot.id, framing: shot.framing, camera: shot.camera, action: shot.action, dialogue: shot.dialogue,
    durationSeconds: shot.durationSeconds, assetIds: shot.assetIds, purpose: shot.title };
}
function preparationFor(draft, episode) {
  const scenes = new Set(episode.scenes.map(scene => scene.id));
  return [['characters', 'character'], ['locations', 'scene'], ['props', 'prop']].flatMap(([section, kind]) =>
    draft[section].filter(item => item.name.trim() && (!item.sourceSceneIds?.length || item.sourceSceneIds.some(id => scenes.has(id))))
      .map(item => ({ ...item, assetId: `script-asset-${hash(item.id).slice(0, 24)}`, kind })));
}
function selectedHandoff(project, document, command) {
  const draft = validateDraft(document.draft, project);
  const episodeIds = unique(list(command.episodeIds, 200, '交接分集').map(value => id(value)), '交接分集');
  if (!episodeIds.length) fail('请选择至少一个分集');
  if (episodeIds.some(value => !draft.episodes.some(episode => episode.id === value))) fail('交接分集不存在');
  const selected = draft.shotDrafts.filter(shot => episodeIds.includes(shot.episodeId));
  const shotIds = command.shotIds == null ? selected.map(shot => shot.id) : unique(list(command.shotIds, 2000, '交接镜头').map(value => id(value)), '交接镜头');
  if (!shotIds.length || shotIds.some(value => !selected.some(shot => shot.id === value))) fail('请选择属于交接分集的文字分镜');
  const selectedShots = selected.filter(shot => shotIds.includes(shot.id));
  const episodes = draft.episodes.filter(episode => episodeIds.includes(episode.id)).map(episode => {
    const shots = selectedShots.filter(shot => shot.episodeId === episode.id);
    if (!shots.length) fail(`分集“${episode.title}”没有选中镜头`);
    if (!episode.scenes.some(scene => scene.blocks.some(block => block.text.trim()))) fail(`分集“${episode.title}”尚无剧本正文`);
    if (shots.some(shot => !shot.action.trim())) fail(`分集“${episode.title}”的镜头缺少动作描述`);
    const old = (project.episodes || []).find(item => item.id === episode.id);
    const foreignIds = new Set((project.episodes || []).filter(item => item.id !== episode.id).flatMap(item => (item.shots || []).map(shot => shot.id)));
    if (shots.some(shot => foreignIds.has(shot.id))) fail('交接镜头编号已属于其他制作分集');
    const diff = shots.map(shot => {
      const prior = old?.shots.find(item => item.id === shot.id);
      const changed = prior && hash(sourceShot({ ...prior, title: prior.purpose })) !== hash(sourceShot(shot));
      return { id: shot.id, title: shot.title, status: !prior ? 'created' : changed ? 'updated' : 'unchanged' };
    });
    const script = episode.scenes.map(sceneScript).join('\n\n');
    const assetDiff = preparationFor(draft, episode).map(item => {
      const prior = old?.assets?.find(asset => asset.id === item.assetId);
      return { id: item.assetId, name: item.name, kind: item.kind, status: !prior ? 'created' : prior.name !== item.name || prior.description !== item.description ? 'updated' : 'unchanged' };
    });
    return { id: episode.id, title: episode.title, created: diff.filter(item => item.status === 'created').length,
      updated: diff.filter(item => item.status === 'updated').length, unchanged: diff.filter(item => item.status === 'unchanged').length,
      scriptChanged: Boolean(old && old.script?.content !== script), diff, assetDiff, script, shots, episode };
  });
  const token = hash({ projectId: project.id, owner: project.owner, sourceRevision: document.revision, draft,
    selection: episodes.map(episode => ({ id: episode.id, shots: episode.shots.map(shot => shot.id) })),
    targets: (project.episodes || []).filter(episode => episodeIds.includes(episode.id)) });
  return { token, sourceRevision: document.revision, selectedShotIds: selectedShots.map(shot => shot.id),
    episodes, warnings: episodes.some(episode => episode.updated || episode.scriptChanged)
      ? ['更新后的镜头会标记为需要复核；原有媒体、连线和手工布局保留。'] : [], shotCount: selectedShots.length };
}
function publicPreview(preview) {
  return { ...preview, episodes: preview.episodes.map(({ script, shots, episode, ...value }) => value) };
}
function commitHandoff(project, document, preview, operationId) {
  project.episodes ||= [];
  const approvalId = `approved-${hash(operationId).slice(0, 24)}`;
  for (const incoming of preview.episodes) {
    const index = project.episodes.findIndex(episode => episode.id === incoming.id);
    const previous = index >= 0 ? project.episodes[index] : null;
    const episode = previous ? clone(previous) : createEpisode({ id: incoming.id, title: incoming.title, shots: [] }, project.episodes.length);
    const changedIds = incoming.diff.filter(item => item.status === 'updated').map(item => item.id);
    episode.title = incoming.title; episode.goal = incoming.episode.goal; episode.hook = incoming.episode.hook;
    episode.script = { ...episode.script, content: incoming.script, sha256: createHash('sha256').update(incoming.script).digest('hex'),
      version: previous ? (previous.script?.version || 1) + (incoming.scriptChanged ? 1 : 0) : 1,
      status: 'ready', approvedAt: new Date().toISOString(), approvedBy: project.owner };
    const sceneIds = new Set(incoming.episode.scenes.map(scene => scene.id));
    for (const [section, kind] of [['characters', 'character'], ['locations', 'scene'], ['props', 'prop']]) {
      for (const item of document.draft[section].filter(item => !item.sourceSceneIds?.length || item.sourceSceneIds.some(id => sceneIds.has(id)))) {
        if (!item.name.trim()) continue;
        const assetId = `script-asset-${hash(item.id).slice(0, 24)}`;
        const prior = episode.assets.find(asset => asset.id === assetId);
        const changed = prior && prior.description !== item.description;
        const value = { ...prior, id: assetId, kind, scope: item.sourceSceneIds?.length ? 'episode' : 'series',
          name: item.name, description: item.description, source: 'script-workbench',
          sourceScriptItemId: item.id, sourceSceneIds: item.sourceSceneIds || [], sourceDocumentRevision: document.revision,
          status: prior?.status || 'draft', revision: prior ? (prior.revision || 1) + (changed ? 1 : 0) : 1,
          generation: { ...prior?.generation, prompt: item.description }, ...(changed ? { needsReview: true } : {}) };
        if (prior) episode.assets[episode.assets.indexOf(prior)] = value; else episode.assets.push(value);
      }
    }
    for (const shot of incoming.shots) {
      const shotIndex = episode.shots.findIndex(item => item.id === shot.id);
      const old = shotIndex >= 0 ? episode.shots[shotIndex] : null;
      if (old && !changedIds.includes(shot.id)) continue;
      const value = normalizeShot({ ...old, ...sourceShot(shot), number: old?.number || episode.shots.length + 1,
        version: old ? (old.version || 1) + 1 : 1,
        ...(old ? { invalidatedAt: new Date().toISOString(), invalidationReason: '剧本定稿更新，请复核已有制作素材' } : {}) });
      if (old) episode.shots[shotIndex] = { ...old, ...value }; else episode.shots.push(value);
    }
    if (changedIds.length || previous && incoming.scriptChanged) {
      episode.downstreamRevision = (episode.downstreamRevision || 0) + 1;
      episode.invalidationEvents = [...(episode.invalidationEvents || []), { id: `script-${approvalId}-${episode.id}`, fromStage: 'script',
        revision: episode.downstreamRevision, changedShotIds: changedIds, scriptChanged: incoming.scriptChanged, sourceApprovalId: approvalId }];
      // Preserve all media. Flag only changed shots and dependent delivery for review.
      if (episode.dynamic) episode.dynamic = { ...episode.dynamic, candidates: (episode.dynamic.candidates || []).map(candidate => changedIds.includes(candidate.shotId)
        ? { ...candidate, needsReview: true, reviewReason: '剧本定稿中的对应镜头已更新' } : candidate) };
    }
    if (index < 0) project.episodes.push(episode); else project.episodes[index] = episode;
  }
  document.approvals.push({ id: approvalId, sourceRevision: document.revision, episodeIds: preview.episodes.map(episode => episode.id),
    shotIds: preview.selectedShotIds, draft: clone(document.draft), previewToken: preview.token });
  project.scriptHandoffs = [...(project.scriptHandoffs || []), { id: approvalId, sourceRevision: document.revision,
    bindings: preview.episodes.flatMap(episode => episode.shots.map(shot => ({ episodeId: episode.id, shotId: shot.id, sceneId: shot.sceneId }))),
    changedShotIds: preview.episodes.flatMap(episode => episode.diff.filter(item => item.status === 'updated').map(item => item.id)),
    previewToken: preview.token }];
  return approvalId;
}

export function applyScriptCommand(project, command) {
  record(command, '编剧操作');
  if (!['save', 'restore', 'propose', 'apply', 'reject', 'handoff-preview', 'handoff'].includes(command.action)) fail('不支持的编剧操作');
  const document = readScriptDocument(project);
  if (command.action !== 'handoff-preview') {
    id(command.operationId, '操作编号');
    const replay = readScriptOperation(project, command);
    if (replay) return { project, result: replay };
  }
  if (!Number.isSafeInteger(command.expectedRevision) || command.expectedRevision !== document.revision) fail('剧本已变化，请刷新后再操作', 'SCRIPT_REVISION_CONFLICT', 409);
  if (command.action === 'handoff-preview') return { project, result: { preview: publicPreview(selectedHandoff(project, document, command)) } };
  const next = clone(project);
  let result = {};
  if (command.action === 'save') result.versionId = saveVersion(document, validateDraft(command.draft, project), text(command.label ?? '保存剧本', 300, '版本名称'), command.operationId);
  if (command.action === 'restore') {
    const version = document.history.find(item => item.id === command.versionId);
    if (!version) fail('历史版本不存在', 'SCRIPT_VERSION_NOT_FOUND', 404);
    result.versionId = saveVersion(document, validateDraft(version.draft, project), `恢复：${version.label}`, command.operationId);
    result.restoredFrom = version.id;
  }
  if (command.action === 'propose') {
    const prompt = text(command.prompt ?? '', 30000, '编剧请求');
    if (!prompt.trim()) fail('请输入编剧请求');
    const proposal = validateProposal(command.proposal, document, project);
    const proposalId = `proposal-${hash(command.operationId).slice(0, 24)}`;
    document.proposals.push({ ...proposal, id: proposalId, operationId: command.operationId, status: 'pending', baseDraftHash: hash(document.draft),
      baseRevision: document.revision, appliedChangeIds: [] });
    document.messages.push({ id: `user-${proposalId}`, role: 'user', content: prompt }, { id: `agent-${proposalId}`, role: 'assistant', content: proposal.message, proposalId });
    result.proposalId = proposalId;
  }
  if (['apply', 'reject'].includes(command.action)) {
    const proposal = document.proposals.find(item => item.id === command.proposalId);
    if (!proposal || proposal.status !== 'pending') fail('建议不存在或已处理', 'SCRIPT_PROPOSAL_UNAVAILABLE', 409);
    if (command.action === 'reject') {
      proposal.status = 'rejected';
      document.messages.push({ id: `reject-${hash(command.operationId).slice(0, 20)}`, role: 'system', content: '已放弃编剧建议，正文保持不变。', proposalId: proposal.id });
    } else {
      if (proposal.baseDraftHash !== hash(document.draft)) fail('建议基于旧稿，请重新生成后再采纳', 'SCRIPT_PROPOSAL_STALE', 409);
      const changeIds = unique(list(command.changeIds, 100, '采纳变更').map(value => id(value)), '采纳变更');
      if (!changeIds.length || changeIds.some(value => !proposal.changes.some(change => change.id === value) || proposal.appliedChangeIds.includes(value))) fail('请选择尚未采纳的有效变更');
      const draft = applyChanges(document.draft, proposal.changes.filter(change => changeIds.includes(change.id)), project);
      result.versionId = saveVersion(document, draft, '采纳编剧建议', command.operationId);
      proposal.appliedChangeIds.push(...changeIds); proposal.baseDraftHash = hash(document.draft);
      if (proposal.appliedChangeIds.length === proposal.changes.length) proposal.status = 'applied';
      document.messages.push({ id: `apply-${hash(command.operationId).slice(0, 20)}`, role: 'system', content: `已采纳 ${changeIds.length} 项建议并保存为新版本。`, proposalId: proposal.id });
    }
    result.proposalId = proposal.id;
  }
  if (command.action === 'handoff') {
    const preview = selectedHandoff(project, document, command);
    if (command.previewToken !== preview.token) fail('交接预览已过期，请重新核对差异', 'SCRIPT_HANDOFF_STALE', 409);
    result.approvalId = commitHandoff(next, document, preview, command.operationId);
    result.preview = publicPreview(preview);
  }
  document.revision += 1;
  next.scriptDocument = document;
  result = { ...result, revision: document.revision, replayed: false };
  next.scriptOperations = [...(project.scriptOperations || []), { operationId: command.operationId, inputHash: hash(command), requestHash: requestHash(command), result: clone(result) }];
  return { project: next, result };
}
