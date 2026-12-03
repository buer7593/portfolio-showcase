import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildRelayVideoRequest, executeRelayMediaOperation, queryRelayMediaOperation, relayVideoInputProfile } from '../../model-relay-media-adapters.js';
import { selectModelRelayModel } from '../../model-relay-protocols.js';
import { summarizeVideoPrice } from './video-workflow.js';
import { resolveModelRelayDefault } from '../../public/model-relay-route-definitions.js';

const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode, code: 'MANDRAMA_VIDEO_PROVIDER' });
const hash = value => createHash('sha256').update(value).digest('hex');
export function relayRequestId(operationId) {
  const h = hash(operationId);
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;
}
async function fileHash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

/** Credentials stay inside the existing relay store and adapter. No implicit provider fallback. */
export function createProjectVideoProvider({ relayStore, allowed, rootDir, resolveReferences, download, probe, fetch, prices = {} }) {
  const jobs = new Map(), archiveFailures = new Map();
  const directory = (owner, operationId) => path.join(rootDir, hash(owner).slice(0,32), hash(operationId));
  async function capabilities() {
    if (!allowed) return { models: [], reason: '当前账号尚无中转视频调用权限', fixture: false };
    const bundle = await relayStore.listBundle();
    const catalog = typeof prices === 'function' ? prices() : prices;
    const models = bundle.providers.filter(p => p.appliedEnabled && p.appliedRevision && p.state !== 'archived').flatMap(p =>
      (p.appliedConnections || []).filter(c => c.enabled && c.apiKeyConfigured).flatMap(c =>
        (c.models || []).filter(m => m.modality === 'video' && m.enabled && m.available && m.operations?.includes('video_generation')).map(m => ({
          providerId: p.id, provider: 'model-relay', providerRevision: p.appliedRevision, connectionId: c.connectionId,
          model: m.upstreamModel, label: `${p.displayName} / ${m.upstreamModel}`, protocol: m.constraints.videoOperation,
          unitPricePerSecond: null,
          pricing: summarizeVideoPrice(catalog,{providerId:p.id,providerRevision:p.appliedRevision,connectionId:c.connectionId,model:m.upstreamModel}),
          modes: m.constraints.videoOperation === 'laozhang_seedance' ? ['text','first_frame','first_last_frame','reference','edit','extend'] : ['text','first_frame'],
          durations: m.constraints.videoOperation === 'laozhang_sora' ? [4,8,12] : [4,5,6,7,8,9,10,11,12,13,14,15],
          resolutions: m.constraints.videoOperation === 'laozhang_sora' ? ['720p'] : ['480p','720p','1080p'],
          ...(relayVideoInputProfile(m.constraints.videoOperation, m.upstreamModel) ? {
            ...relayVideoInputProfile(m.constraints.videoOperation, m.upstreamModel),
            protocolProfileSha256: hash(JSON.stringify(relayVideoInputProfile(m.constraints.videoOperation, m.upstreamModel)))
          } : {})
        }))));
    return { models, reason: models.length ? '' : '尚未配置并应用可用的视频模型', fixture: false, ...resolveModelRelayDefault(bundle.routes, 'video_generation', models) };
  }
  async function prepare(owner, request) {
    const { models, reason } = await capabilities();
    const selected = models.find(m => (!request.connectionId || m.connectionId === request.connectionId) && (!request.model || m.model === request.model));
    if (!selected) throw fail(reason || '所选视频接入点或模型已不可用', 503);
    if (!selected.modes.includes(request.mode)) throw fail('当前视频协议不支持此参考或返修模式', 422);
    if (selected.protocolProfileSha256) {
      if (!selected.durations.includes(request.duration)) throw fail('当前模型生成时长需为 4–12 秒的整数', 422);
      if (!selected.resolutions.includes(request.resolution) || !selected.ratios.includes(request.ratio)) throw fail('当前模型不支持此分辨率或画幅', 422);
      if (request.returnLastFrame || request.webSearch) throw fail('当前模型不支持返回尾帧或联网搜索', 422);
    }
    return { ...request, provider: 'model-relay', providerId: selected.providerId, providerRevision: selected.providerRevision,
      connectionId: selected.connectionId, model: selected.model, protocol: selected.protocol,
      ...(selected.protocolProfileSha256 ? { protocolProfileSha256: selected.protocolProfileSha256 } : {}) };
  }
  async function inputFor(owner, request) {
    const refs = await resolveReferences(owner, request.references, request);
    const base = { model: request.model, prompt: request.prompt };
    if (request.mode === 'text' && refs.length) throw fail('纯文本模式不能携带参考素材', 422);
    if (request.mode === 'first_frame' && (refs.length !== 1 || refs[0].role !== 'first_frame')) throw fail('首帧模式需要一张已归档的首帧', 422);
    if (request.mode === 'first_last_frame' && (refs.length !== 2 || !refs.some(r=>r.role==='first_frame') || !refs.some(r=>r.role==='last_frame'))) throw fail('首尾帧模式需要各一张已归档图片', 422);
    if (['reference','edit','extend'].includes(request.mode) && !refs.length) throw fail('参考或返修模式缺少已归档参考素材', 422);
    if (['edit','extend'].includes(request.mode) && !refs.some(r=>r.mediaType==='video' && r.role==='reference_video')) throw fail('视频返修或延长需要原视频参考', 422);
    if (request.protocol === 'laozhang_sora') {
      if (!['16:9','9:16'].includes(request.ratio) || request.resolution !== '720p') throw fail('当前 Sora 接入支持 720p 横屏或竖屏', 422);
      if (refs.length > 1 || refs.some(r=>r.mediaType!=='image')) throw fail('此视频协议只支持单张图片参考', 422);
      return { ...base, seconds: request.duration, size: request.ratio === '9:16' ? '720x1280' : '1280x720',
        ...(refs.length ? { input_reference: { bytes: refs[0].bytes, contentType: refs[0].mime, filename: 'reference.png' } } : {}) };
    }
    if (request.protocol === 'laozhang_seedance') {
      return { ...base, duration: request.duration, ratio: request.ratio, resolution: request.resolution,
        generate_audio: request.generateAudio, return_last_frame: request.returnLastFrame,
        content: [{type:'text',text:request.prompt},...refs.map(r=>{const type=`${r.mediaType}_url`;return {type,[type]:{url:r.url},role:r.role};})] };
    }
    const profile = relayVideoInputProfile(request.protocol, request.model);
    if (refs.length > (profile ? 2 : 1) || refs.some(r=>r.mediaType!=='image')) throw fail(profile ? '当前模型只支持首帧或首尾两张图片' : '此视频协议只支持单张图片参考', 422);
    const orderedRefs = request.mode === 'first_last_frame' ? [refs.find(r=>r.role==='first_frame'), refs.find(r=>r.role==='last_frame')] : refs;
    return { ...base, duration: request.duration, aspect_ratio: request.ratio, resolution: request.resolution,
      ...(profile ? { audio: request.generateAudio !== false } : {}),
      ...(orderedRefs.length ? { image_urls: orderedRefs.map(r=>r.url) } : {}) };
  }
  async function validate(owner, request) {
    const current = await prepare(owner, request);
    if (current.providerRevision !== request.providerRevision || current.providerId !== request.providerId) throw fail('视频接入配置已变化，请重新估价');
    if (current.protocolProfileSha256 !== request.protocolProfileSha256) throw fail('视频模型能力已变化，请重新估价确认');
    const connection = await relayStore.resolveConnectionRevision(request.providerId,request.providerRevision,request.connectionId);
    if (!connection) throw fail('视频接入修订不存在');
    const selected = selectModelRelayModel(connection,'video_generation',request.model);
    const input = await inputFor(owner,request);
    buildRelayVideoRequest(selected,{...input,operation:request.protocol});
    return input;
  }
  async function submit(owner, request, operationId) {
    let input;
    try { input = await validate(owner,request); } catch(error) { error.safeNoSubmission=true; throw error; }
    const requestId=relayRequestId(operationId), existing=await relayStore.getMediaOperation(`media:${requestId}`);
    if (existing) {
      if(existing.createdBy!==owner) throw fail('视频操作不属于当前账户',403);
      return existing;
    }
    return executeRelayMediaOperation(relayStore,{requestId,connectionId:request.connectionId,expectedRevision:request.providerRevision,
      operation:'video_generation',model:request.model,input},{actor:owner,feeConfirmed:true,fetch});
  }
  async function archive(owner, operationId, result) {
    const dir=directory(owner,operationId), receipt=path.join(dir,'artifact.json'), file=path.join(dir,'video.mp4');
    try {
      const prior=JSON.parse(await readFile(receipt,'utf8'));
      if(prior.operationId===operationId && (await stat(file)).size===prior.bytes && await fileHash(file)===prior.artifactHash) return {...prior,file};
    } catch { /* Recover by downloading the same paid task, never submit another. */ }
    if(!result.url) throw fail('上游已完成，但尚未返回视频文件',502);
    await mkdir(dir,{recursive:true});
    const partial=path.join(dir,'video.part');
    const received=await download(result.url,partial,{limitBytes:512*1024*1024,timeoutMs:300000,headers:{Accept:'video/*,application/octet-stream;q=0.8'}});
    if(received.contentType && !received.contentType.startsWith('video/') && received.contentType!=='application/octet-stream') throw fail('上游返回的不是视频媒体',502);
    const metadata=await probe(partial);
    if(!metadata.width || !metadata.height || !(metadata.durationMs>0)) throw fail('生成文件未通过视频解码检查',502);
    const artifact={operationId,artifactHash:await fileHash(partial),bytes:(await stat(partial)).size,
      width:metadata.width,height:metadata.height,durationSeconds:metadata.durationMs/1000,createdAt:new Date().toISOString()};
    await rename(partial,file);
    await writeFile(`${receipt}.tmp`,JSON.stringify(artifact),'utf8'); await rename(`${receipt}.tmp`,receipt);
    return {...artifact,file};
  }
  async function get(owner, operationId, attempt) {
    const id=`media:${relayRequestId(operationId)}`, binding=await relayStore.getMediaOperation(id);
    if(!binding) return null;
    if(binding.createdBy!==owner) throw fail('视频操作不属于当前账户',403);
    if(binding.recoveryConflict) return {id:operationId,providerTaskId:binding.upstreamTaskId,status:'unknown',recoveryConflict:true,error:'供应商后来返回任务号，人工未提交结论已失效，请核对原操作'};
    let cached;
    try { const receipt=JSON.parse(await readFile(path.join(directory(owner,operationId),'artifact.json'),'utf8')); cached=await open(owner,operationId,receipt.artifactHash); } catch { /* Query the original task if no valid local artifact remains. */ }
    const key=`${owner}/${operationId}`, receiptFile=path.join(directory(owner,operationId),'upstream.json');
    const identity={operationId,providerId:binding.providerId,providerRevision:binding.providerRevision,connectionId:binding.connectionId,providerTaskId:binding.upstreamTaskId};
    let completed;
    if(!cached&&!archiveFailures.get(key)?.refreshUpstream)try {
      const receipt=JSON.parse(await readFile(receiptFile,'utf8'));
      if(receipt.bindingSha256===hash(JSON.stringify(identity))&&receipt.result?.status==='succeeded'&&receipt.result.taskId===binding.upstreamTaskId&&typeof receipt.result.url==='string')completed=receipt.result;
    } catch { /* An absent/incomplete cache still queries only the original task. */ }
    const result=cached ? {status:'succeeded'} : completed || await queryRelayMediaOperation(relayStore,id,{fetch});
    const common={id:operationId,providerTaskId:binding.upstreamTaskId||result.taskId,progress:result.progress||0,status:result.status,error:result.code||null};
    if (result.recoveryConflict) return {...common,status:'unknown',recoveryConflict:true,error:'供应商后来返回任务号，人工未提交结论已失效，请核对原操作'};
    if (result.operatorResolution && !result.upstreamTaskId && result.status==='failed') return {...common,safeNoSubmission:true,recoveryReceipt:result.operatorResolution,error:'供应商后台人工核查无对应任务，原提交已登记为未提交；重新生成仍需新的估价和费用确认。'};
    if(['submitting','submission_uncertain','unknown'].includes(result.status)) return {...common,status:'unknown',phase:'submission_unknown',error:'提交或上游状态待核对，请查询原任务，禁止重复生成'};
    if(result.status!=='succeeded') return common;
    if(!cached) {
      if(!completed&&result.url) {
        await mkdir(directory(owner,operationId),{recursive:true});
        const temporary=`${receiptFile}.${randomUUID()}.tmp`;
        await writeFile(temporary,JSON.stringify({bindingSha256:hash(JSON.stringify(identity)),result}),{encoding:'utf8',mode:0o600});
        await rename(temporary,receiptFile);
      }
      if(!jobs.has(key)) {
        archiveFailures.delete(key);
        // A status read must not wait for a potentially five-minute download.
        // Keep the original task and one archive job; a later read verifies the file.
        jobs.set(key,archive(owner,operationId,result).catch(error=>{
          archiveFailures.set(key,{refreshUpstream:/Remote fetch failed with (?:401|403|404|410)\b/.test(String(error?.message))});
        }).finally(()=>jobs.delete(key)));
      }
      return {...common,status:'archiving',phase:'archiving',error:'视频已生成，正在归档；刷新查询原任务，不会重新扣费'};
    }
    {
      const artifact=cached;
      const url=`/api/mandrama/projects/${encodeURIComponent(attempt.projectId)}/episodes/${encodeURIComponent(attempt.episodeId)}/media?file=${encodeURIComponent(attempt.candidateId)}.mp4`;
      return {...common,...artifact,status:'succeeded',videoUrl:url,downloadUrl:`${url}&download=1`,progress:100};
    }
  }
  async function open(owner, operationId, expectedHash) {
    const dir=directory(owner,operationId), file=path.join(dir,'video.mp4');
    const artifact=JSON.parse(await readFile(path.join(dir,'artifact.json'),'utf8'));
    if(artifact.operationId!==operationId || artifact.artifactHash!==expectedHash || (await stat(file)).size!==artifact.bytes || await fileHash(file)!==expectedHash) throw fail('视频文件完整性检查失败');
    return {file,...artifact};
  }
  return {capabilities,prepare,validate,submit,get,open};
}
