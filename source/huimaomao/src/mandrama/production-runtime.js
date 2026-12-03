import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createProjectVideoProvider } from './video-provider.js';
import { createLocalVideoFixture } from './local-video-fixture.js';
import { createMandramaProductionService } from './production-service.js';
import { createProductionHttp, productionToolAction } from './production-http.js';

const failure = (message, statusCode = 422) => Object.assign(new Error(message), { statusCode });
const digest = value => createHash('sha256').update(value).digest('hex');
function canGenerateVideo(user) {
  if (user?.role === 'admin') return true;
  const workspace = user?.workspace;
  return Boolean(typeof user?.username === 'string' && user.username.trim()
    && workspace?.kind === 'team' && workspace.canWrite === true
    && ['owner', 'admin', 'editor'].includes(workspace.role)
    && typeof workspace.teamId === 'string' && workspace.teamId
    && user.resourceScopeOwner === `team:${workspace.teamId}`);
}
async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
const SCRIPT_ACTIONS = {
  'mandrama.script.get': 'get', 'mandrama.script.propose': 'propose',
  'mandrama.script.apply': 'apply', 'mandrama.script.handoff_preview': 'handoff-preview',
  'mandrama.script.handoff': 'handoff'
};

/** Main-site dependencies are injected; credentials and authentication remain in the existing host. */
export function createMandramaProductionRuntime({
  store, scriptService, ensureStores, getAssetStore, ensureAssetProject, getRelayStore,
  dataDir, assetUploadDir, cosStorage, readAssetBuffer, signedAssetUrl, download, probe, inspectVideo, inspectAudio,
  fetch, readJson, sendJson, ownerOf, prices, reserveGeneration, authorizeWrite, fixtureEnabled = false
}) {
  const providers = new Map();
  const catalog = fixtureEnabled ? { 'local-fixture-video': 0.1 } : prices;
  const rootDir = path.join(dataDir, 'mandrama-video-delivery');
  async function assetsFor(owner, references = []) {
    const library = await getAssetStore();
    return Promise.all(references.map(async reference => {
      const asset = await library.findAssetById(owner, reference.assetId, { scope: 'active' });
      if (!asset || asset.owner !== owner) throw failure('参考素材不存在或不属于当前账号', 404);
      if (asset.mediaType !== reference.mediaType) throw failure('参考素材类型与请求不一致');
      if (!asset.sha256 && !asset.objectVersion && !asset.objectEtag) throw failure('参考素材尚未完成归档校验');
      return { reference, asset };
    }));
  }
  async function referenceMetadata(owner, references) {
    return (await assetsFor(owner, references)).map(({ reference, asset }) => ({
      assetId: asset.id, mediaType: asset.mediaType, role: reference.role, sha256: asset.sha256,
      bytes: asset.bytes, objectVersion: asset.objectVersion, objectEtag: asset.objectEtag
    }));
  }
  async function resolveVideoAsset(owner,assetId,{projectId,actor,user,pin=false,assetVersionId}={}){
    const [{asset:current}]=await assetsFor(owner,[{assetId,mediaType:'video'}]);
    if(!projectId||current.projectId!==projectId)throw failure('视频素材不属于当前项目',404);
    const library=await getAssetStore();let asset=current;
    if(assetVersionId!==undefined){
      if(typeof assetVersionId!=='string'||!/^[A-Za-z0-9._:-]{1,200}$/.test(assetVersionId))throw failure('源视频版本绑定无效',409);
      asset=await library.assetVersionMedia(owner,assetId,assetVersionId);
      if(!asset||asset.deletedAt||asset.projectId!==projectId)throw failure('源视频版本不可用',409);
    }
    if(asset.processingStatus!=='ready'||!['video/mp4','video/webm','video/quicktime'].includes(asset.mime)||!/^[a-f0-9]{64}$/.test(asset.sha256||'')
      ||!(asset.durationMs>0)||!(asset.width>0)||!(asset.height>0))throw failure('视频素材尚未校验完成或格式不受支持');
    const buffer=await readAssetBuffer(asset,owner,512*1024*1024);
    if(digest(buffer)!==asset.sha256||buffer.length!==asset.bytes)throw failure('视频素材内容与登记哈希不一致',409);
    if(!inspectVideo)throw failure('视频完整解码校验尚未接通',503);
    const actual=await inspectVideo({buffer,mime:asset.mime});
    if(actual.width!==asset.width||actual.height!==asset.height||Math.abs(actual.durationMs-asset.durationMs)>100)throw failure('源视频实际尺寸或时长与登记记录不一致',409);
    let versionId=assetVersionId;
    if(pin){
      if(authorizeWrite)await authorizeWrite(user,projectId,owner);
      const version=await library.pinAssetVersion(owner,assetId,{actor,proof:{...asset,verifiedSha256:asset.sha256}});
      if(version.sha256!==asset.sha256)throw failure('源视频保留版本与当前字节不一致',409);
      versionId=version.assetVersionId;
    }
    return {assetId:asset.id,...(versionId?{assetVersionId:versionId}:{}),sha256:asset.sha256,buffer,mime:asset.mime,bytes:asset.bytes,durationSeconds:actual.durationMs/1000,width:actual.width,height:actual.height};
  }
  async function listVideoAssets(owner,projectId){
    const library=await getAssetStore(),page=await library.listAssets(owner,{scope:'active',projectId,mediaType:'video',limit:200});
    return (page.assets||[]).filter(a=>a.owner===owner&&a.processingStatus==='ready'&&['video/mp4','video/webm','video/quicktime'].includes(a.mime)&&/^[a-f0-9]{64}$/.test(a.sha256||'')&&a.durationMs>0).map(a=>({id:a.id,name:a.name,sha256:a.sha256,mime:a.mime,bytes:a.bytes,durationSeconds:a.durationMs/1000,width:a.width,height:a.height}));
  }
  async function listAudioAssets(owner,projectId){
    const library=await getAssetStore(),page=await library.listAssets(owner,{scope:'active',projectId,mediaType:'audio',limit:200});
    return (page.assets||[]).filter(a=>a.owner===owner&&a.processingStatus==='ready'&&/^audio\//.test(a.mime)&&/^[a-f0-9]{64}$/.test(a.sha256||'')&&a.durationMs>0).map(a=>({id:a.id,name:a.name,sha256:a.sha256,mime:a.mime,bytes:a.bytes,durationSeconds:a.durationMs/1000,referenceUrl:'/api/asset-library/media?id='+encodeURIComponent(a.id)+'&variant=original&projectId='+encodeURIComponent(projectId)}));
  }
  async function referenceInputs(owner, references, request) {
    return Promise.all((await assetsFor(owner, references)).map(async ({ reference, asset }) => {
      const result = { ...reference, mime: asset.mime };
      if (request.protocol === 'laozhang_sora') {
        result.bytes = await readAssetBuffer(asset, owner, 25 * 1024 * 1024);
        if (asset.sha256 && digest(result.bytes) !== asset.sha256) throw failure('参考图片哈希与登记记录不一致');
      } else {
        result.url = await signedAssetUrl(asset);
        if (!result.url) throw failure('当前视频协议需要已归档到对象存储的参考素材');
      }
      return result;
    }));
  }
  async function provider(user) {
    // Re-evaluate the host's current workspace on every request, before cache lookup.
    const key = fixtureEnabled ? 'fixture' : canGenerateVideo(user) ? 'allowed' : 'denied';
    if (!providers.has(key)) {
      const pending = fixtureEnabled
        ? Promise.resolve(createLocalVideoFixture({ directory: path.join(dataDir, 'mandrama-video-fixture') }))
        : Promise.resolve(getRelayStore()).then(relayStore => createProjectVideoProvider({
          relayStore, allowed: key === 'allowed', rootDir: path.join(dataDir, 'mandrama-video-clips'),
          resolveReferences: referenceInputs, download, probe, fetch, prices: catalog || {}
        }));
      providers.set(key, pending);
      pending.catch(() => { if (providers.get(key) === pending) providers.delete(key); });
    }
    return providers.get(key);
  }
  async function registerVideoAsset({ owner, project, episodeId, candidate, artifact }) {
    const library = await getAssetStore();
    const id = `mdv-${digest(`${owner}/${project.id}/${candidate.id}`).slice(0, 40)}`;
    const existing = await library.findAssetById(owner, id, { scope: 'all' });
    if (existing) {
      if (existing.deletedAt) throw failure('对应视频素材已被移入回收站');
      if (existing.sha256 !== candidate.artifactHash) throw failure('视频资产与候选记录不一致');
      return existing;
    }
    await ensureAssetProject(owner, project);
    const file = `${id}.mp4`, metadata = await stat(artifact.file);
    if (!metadata.isFile() || await hashFile(artifact.file) !== candidate.artifactHash) throw failure('视频归档文件校验失败');
    let objectKey;
    if (cosStorage.enabled) {
      const uploaded = await cosStorage.uploadFile({ category: 'video-generations', file, filePath: artifact.file, contentType: 'video/mp4' });
      const remote = await cosStorage.objectMetadata('video-generations', file);
      if (!remote || remote.contentLength !== metadata.size) throw failure('视频资产对象存储校验失败', 502);
      objectKey = uploaded.key || remote.key;
    } else {
      await mkdir(assetUploadDir, { recursive: true });
      const destination = path.join(assetUploadDir, file);
      await copyFile(artifact.file, destination, constants.COPYFILE_EXCL).catch(error => { if (error.code !== 'EEXIST') throw error; });
      if (await hashFile(destination) !== candidate.artifactHash) throw failure('已存在的视频资产文件哈希不一致');
      objectKey = `local/${file}`;
    }
    return library.createAsset({ id, owner, projectId: project.id, name: `镜头视频 ${candidate.shotId}`,
      mediaType: 'video', kind: 'material', sourceType: 'video', sourceRecordId: `${project.id}/${episodeId}`,
      sourceArtifactId: candidate.id, referenceUrl: `/api/asset-library/media?id=${encodeURIComponent(id)}&variant=original`,
      cosObject: objectKey, mime: 'video/mp4', bytes: metadata.size, sha256: candidate.artifactHash,
      durationMs: Math.round((candidate.durationSeconds || candidate.duration) * 1000),
      width: artifact.width, height: artifact.height, processingStatus: 'ready', idempotencyKey: id });
  }
  const service = createMandramaProductionService({ store, provider, prices: catalog, reserveGeneration, authorizeWrite,
    resolveReferences: referenceMetadata, resolveVideoAsset, listVideoAssets, listAudioAssets, registerVideoAsset, rootDir,
    resolveAudio: async (assetId, { owner,projectId,expectedSha256,assetVersionId,pin=false,actor,user }) => {
      const [{asset:current}] = await assetsFor(owner, [{ assetId, mediaType: 'audio', role: 'background_audio' }]);
      if(!projectId||current.projectId!==projectId)throw failure('音频不属于当前项目',404);
      const library=await getAssetStore();let asset=current;
      if(assetVersionId!==undefined){
        if(typeof assetVersionId!=='string'||!/^[A-Za-z0-9._:-]{1,200}$/.test(assetVersionId))throw failure('源音频版本绑定无效',409);
        asset=await library.assetVersionMedia(owner,assetId,assetVersionId);
        if(!asset||asset.deletedAt||asset.projectId!==projectId)throw failure('源音频版本不可用',409);
      }
      if(asset.processingStatus!=='ready'||!/^audio\//.test(asset.mime)||!/^[a-f0-9]{64}$/.test(asset.sha256||'')||!(asset.durationMs>0))throw failure('音频尚未校验完成',404);
      if(expectedSha256&&expectedSha256!==asset.sha256)throw failure('配乐来源摘要已变化',409);
      const buffer = await readAssetBuffer(asset, owner, 512 * 1024 * 1024);
      if (digest(buffer) !== asset.sha256||buffer.length!==asset.bytes)throw failure('音频哈希与登记记录不一致',409);
      if(!inspectAudio)throw failure('音频完整解码校验尚未接通',503);
      const actual=await inspectAudio({buffer,mime:asset.mime});
      if(Math.abs(actual.durationMs-asset.durationMs)>100)throw failure('音频实际时长与登记记录不一致',409);
      if(pin&&!assetVersionId){
        if(authorizeWrite)await authorizeWrite(user,projectId,owner);
        const version=await library.pinAssetVersion(owner,assetId,{actor,proof:{...asset,verifiedSha256:asset.sha256}});
        if(version.sha256!==asset.sha256)throw failure('源音频保留版本与当前字节不一致',409);
        assetVersionId=version.assetVersionId;
      }
      return {buffer,assetId:asset.id,...(assetVersionId?{assetVersionId}:{}),sha256:asset.sha256,durationSeconds:actual.durationMs/1000};
    }
  });
  const http = createProductionHttp({ service, readJson, sendJson, ownerOf });
  return {
    service,
    async handle(req, res, url, user) { await ensureStores(); return http(req, res, url, user); },
    supportsTool(id) { return Boolean(SCRIPT_ACTIONS[id] || productionToolAction(id)); },
    async executeTool({ contract, arguments: args, idempotencyKey, owner, user }) {
      await ensureStores();
      if (SCRIPT_ACTIONS[contract.id]) return scriptService.execute(owner, args.projectId, SCRIPT_ACTIONS[contract.id], {
        ...args, operationId: idempotencyKey ? `agent-${digest(idempotencyKey)}` : args.operationId
      });
      const action = productionToolAction(contract.id);
      if (!action) throw failure('制作工具未实现', 404);
      if(['deliveryRestore','deliveryRestorePreview','mediaEditGet','mediaEditSave'].includes(action)){
        const body={...args};delete body.projectId;delete body.episodeId;
        if(action==='deliveryRestore'||action==='mediaEditSave'){
          if(!idempotencyKey)throw failure('成片恢复工具缺少幂等键');
          body.operationId='agent-'+digest(idempotencyKey);
        }
        return service.run({owner,user,projectId:args.projectId,episodeId:args.episodeId,action,body});
      }
      if(action==='reference'){
        if(!idempotencyKey)throw failure('视频引用工具缺少幂等键');
        return service.run({owner,user,projectId:args.projectId,episodeId:args.episodeId,action,body:{shotId:args.shotId,assetId:args.assetId,assetSha256:args.assetSha256,expectedRevision:args.expectedRevision,operationId:'agent-'+digest(idempotencyKey)}});
      }
      return service.run({ owner, user, projectId: args.projectId, episodeId: args.episodeId, action, body: args });
    }
  };
}
