import { createHash } from 'node:crypto';
import { readScriptDocument, readScriptOperation, applyScriptCommand } from './script-document.js';
import { scriptAgentMessages } from './script-agent.js';

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode, expose: true });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function createScriptService({ store, generate, agentStatus, validateAssets = async () => {} }) {
  const pending = new Map();
  async function read(owner, id) {
    const project = await store.findById(owner, id);
    if (!project || project.status === 'archived') throw fail(404, '剧本项目不存在或无权访问');
    return project;
  }
  const response = (project, result = {}) => ({ ...result, document: readScriptDocument(project), project: { ...project, owner: undefined } });
  return {
    async execute(owner, id, action, body = {}) {
      const project = await read(owner, id);
      if (action === 'get') return { ...response(project), agent: await agentStatus() };
      if (!['save', 'restore', 'propose', 'apply', 'reject', 'handoff-preview', 'handoff'].includes(action)) throw fail(404, '编剧操作不存在');
      const command = { ...body, action };
      // Provider output is server-owned; client fields cannot inject a pre-approved proposal.
      delete command.proposal;
      if (action === 'propose') {
        command.context = { selection: body.selection || null, mode: body.mode || 'writing' };
        delete command.selection;
        delete command.mode;
      }
      const replay = readScriptOperation(project, command);
      if (replay) return response(project, replay);
      if (action !== 'propose') {
        const { project: next, result } = applyScriptCommand(project, command);
        if (action === 'handoff-preview' || result?.replayed) return response(project, result);
        const assets = await validateAssets(owner, [...new Set((readScriptDocument(next).draft.shotDrafts || []).flatMap(s => s.assetIds || []))], project) || [];
        if (action === 'handoff') {
          for (const episode of next.episodes.filter(e => command.episodeIds.includes(e.id))) {
            const needed = new Set(episode.shots.flatMap(shot => shot.assetIds || []));
            episode.assets = [...new Map([...assets.filter(asset => needed.has(asset.id)), ...(episode.assets || [])].map(asset => [asset.id, asset])).values()];
          }
        }
        return response(await store.save(next, { expectedRevision: project.revision }), result);
      }
      const document = readScriptDocument(project);
      if (command.expectedRevision !== document.revision) throw fail(409, '剧本已更新，请保存并刷新后重新提出建议');
      if (typeof body.operationId !== 'string' || !/^[A-Za-z0-9:_-]{1,120}$/.test(body.operationId)) throw fail(422, '缺少有效的编剧请求编号');
      // Validate before reserving a model call. No automatic retry after uncertain results.
      scriptAgentMessages(document, body);
      const requestHash = digest(command);
      const key = `${owner}:${id}:${body.operationId}`;
      const existing = (project.scriptAgentRequests || []).find(r => r.id === body.operationId);
      if (existing) {
        if (existing.hash !== requestHash) throw fail(409, '同一请求编号不能用于不同编剧要求');
        if (pending.has(key)) return pending.get(key);
        throw fail(409, existing.status === 'pending' ? '上次编剧请求结果尚未确认，未重复调用模型；请检查提案或重新发起独立请求' : '此请求已结束但未写入提案，请检查正文后重新发起独立请求');
      }
      const task = (async () => {
        await store.save({ ...project, scriptAgentRequests: [...(project.scriptAgentRequests || []), { id: body.operationId, hash: requestHash, status: 'pending', createdAt: new Date().toISOString() }] }, { expectedRevision: project.revision });
        try {
          const proposal = await generate(document, body);
          if (body.selection?.sceneId && proposal.changes.some(change => change.section !== 'scene' || change.sceneId !== body.selection.sceneId || change.episodeId !== body.selection.episodeId)) {
            throw fail(502, '编剧建议超出了引用场次，未修改正文；请重新提出局部修改要求');
          }
          const latest = await read(owner, id);
          const { project: next, result } = applyScriptCommand(latest, { ...command, proposal });
          next.scriptAgentRequests = next.scriptAgentRequests.map(r => r.id === body.operationId ? { ...r, status: 'succeeded' } : r);
          return response(await store.save(next, { expectedRevision: latest.revision }), result);
        } catch (error) {
          const latest = await read(owner, id);
          latest.scriptAgentRequests = (latest.scriptAgentRequests || []).map(r => r.id === body.operationId ? { ...r, status: 'failed' } : r);
          await store.save(latest, { expectedRevision: latest.revision }).catch(() => {});
          throw error;
        }
      })();
      pending.set(key, task);
      try { return await task; } finally { pending.delete(key); }
    }
  };
}
