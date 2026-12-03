import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {workflowHash} from './video-workflow.js';

const EXTENSIONS={'audio/mpeg':'.mp3','audio/wav':'.wav','audio/flac':'.flac','audio/aac':'.aac','audio/ogg':'.ogg'};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:'PROJECT_SPEECH_ASSET',expose:true});

/** Commits one independent audio asset/version and the exact project operation
 * in the existing shared SQLite transaction. Source media are never replaced. */
export function createProjectSpeechAssetHost({store,assets:assetStore,ensureAssets,authorize,inspectAudio,writeFileAtomically,uploadDir,storage}){
  return{async commit({owner,actor,projectId,record,output,providerReceipt}){
    await ensureAssets();await authorize(true);const assets=typeof assetStore==='function'?assetStore():assetStore;
    if(record.kind!=='project-speech'||record.projectId!==projectId||record.actor!==actor||providerReceipt.requestSha256!==record.prepared.requestSha256||!Buffer.isBuffer(output.buffer)||output.buffer.length<1||output.buffer.length>25*1024*1024||hash(output.buffer)!==output.sha256||!EXTENSIONS[output.mime])throw fail(409,'配音实际音频与原项目操作不一致');
    const actual=await inspectAudio({buffer:output.buffer,mime:output.mime});
    if(actual.decodeVerified!==true||actual.durationMs!==output.durationMs||actual.sampleRate!==output.sampleRate||actual.channels!==output.channels)throw fail(409,'配音实际音轨与解码收据不一致');
    const id='mds-'+workflowHash({owner,projectId,operationId:record.operationId}).slice(0,40),file=id+EXTENSIONS[output.mime],filePath=path.join(uploadDir,file);
    await writeFileAtomically(uploadDir,file,output.buffer,{skipIfExists:true});if(hash(await readFile(filePath))!==output.sha256)throw fail(409,'配音原文件已存在且SHA不同');
    let objectKey='local/'+file;
    if(storage.enabled){
      let metadata=await storage.objectMetadata('asset-library',file);
      if(!metadata){await storage.uploadFile({category:'asset-library',file,filePath,contentType:output.mime});metadata=await storage.objectMetadata('asset-library',file);}
      if(!metadata||metadata.contentLength!==output.buffer.length||!storage.getObjectRangeBuffer)throw fail(502,'配音对象存储尚未完成可核对归档');
      const remote=await storage.getObjectRangeBuffer('asset-library',file,0,25*1024*1024);
      if(!remote?.buffer||hash(remote.buffer)!==output.sha256)throw fail(409,'配音对象存储字节与原响应SHA不一致');
      objectKey=metadata.key||storage.keyFor('asset-library',file);
    }
    await authorize(true);
    const project=await assets.withTransaction(async database=>{
      const current=await store.findById(owner,projectId);if(!current||current.status==='archived'||current.archivedAt)throw fail(404,'项目不存在或无权写入');
      const records=current.speechOperations||[],pending=records.find(r=>r.operationId===record.operationId);
      if(!pending||pending.actor!==actor||pending.estimateSha256!==record.estimateSha256||pending.prepared.requestSha256!==record.prepared.requestSha256)throw fail(409,'配音原项目操作已变化');
      if(pending.status==='succeeded'){
        const asset=await assets.assetVersionMedia(owner,pending.output.assetId,pending.output.assetVersionId);
        if(!asset||asset.projectId!==projectId||asset.sha256!==output.sha256||pending.output.sha256!==output.sha256)throw fail(409,'已归档配音与原操作不一致');
        if(pending.relayReceiptPending===Boolean(providerReceipt.relayReceiptPending))return current;
        await authorize(true);
        return store.save({...current,speechOperations:records.map(r=>r.operationId===record.operationId?{...r,providerReceipt:{...providerReceipt},relayReceiptPending:Boolean(providerReceipt.relayReceiptPending),receiptReconciledAt:new Date().toISOString()}:r)},{expectedRevision:current.revision,transactionDatabase:database,notifyChange:false});
      }
      if(!['submitting','unknown','archiving'].includes(pending.status))throw fail(409,'配音原操作状态不允许入库');
      const asset=await assets.createAsset({id,owner,projectId,name:'系统配音 · '+pending.input.text.slice(0,40),mediaType:'audio',kind:'material',sourceType:'generation',sourceRecordId:projectId,sourceArtifactId:'speech:'+record.operationId,referenceUrl:'/api/asset-library/media?id='+id+'&variant=original',referenceFile:objectKey.startsWith('local/')?file:'',cosObject:objectKey,mime:output.mime,bytes:output.buffer.length,durationMs:actual.durationMs,sha256:output.sha256,processingStatus:'ready',idempotencyKey:id},{transactionDatabase:database,requireRealProject:true});
      if(asset.sha256!==output.sha256||asset.projectId!==projectId||asset.mime!==output.mime||asset.durationMs!==actual.durationMs)throw fail(409,'配音幂等素材与实际成果不一致');
      const version=await assets.pinAssetVersion(owner,id,{actor,proof:{...asset,verifiedSha256:output.sha256},transactionDatabase:database});
      const url='/api/asset-library/media?'+new URLSearchParams({id,assetVersionId:version.assetVersionId,projectId,variant:'original'});
      const completed={...pending,status:'succeeded',finishedAt:new Date().toISOString(),revision:current.revision+1,providerReceipt:{...providerReceipt},relayReceiptPending:Boolean(providerReceipt.relayReceiptPending),output:{assetId:id,assetVersionId:version.assetVersionId,sha256:output.sha256,bytes:output.buffer.length,mime:output.mime,durationMs:actual.durationMs,sampleRate:actual.sampleRate,channels:actual.channels,url,sourceType:'generation'}};
      await authorize(true);
      return store.save({...current,speechOperations:records.map(r=>r.operationId===record.operationId?completed:r)},{expectedRevision:current.revision,transactionDatabase:database,notifyChange:false});
    });
    store.publishChange(project);return project;
  }};
}
