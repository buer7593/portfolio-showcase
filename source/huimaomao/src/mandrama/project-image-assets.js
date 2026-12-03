import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {workflowHash} from './video-workflow.js';

const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,expose:true});
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');

/** Project-scoped source versions and atomic derived image/version/receipt
 * commits shared by deterministic editing and separately approved upscaling. */
export function createProjectImageAssetHost({operationKind,store,assets:assetStore,ensureAssets,authorize,readSource,inspectImage,writeFileAtomically,uploadDir,storage}){
  if(!['transform','upscale'].includes(operationKind))throw Error('Unknown project image operation kind');
  const collection=operationKind==='transform'?'imageTransforms':'imageUpscales';
  const prefix=operationKind==='transform'?'mdit-':'mdup-';
  return{
    async prepareSource({owner,actor,project,assetId,assetVersionId,sha256,pin=false}){
      await ensureAssets();await authorize(true);
      const assets=typeof assetStore==='function'?assetStore():assetStore;
      const current=await assets.findAssetById(owner,assetId,{scope:'active'});
      if(!current||current.projectId!==project.id||current.mediaType!=='image')throw fail(404,'原图不属于当前项目或无权访问');
      let asset=current;
      if(!pin){asset=await assets.assetVersionMedia(owner,assetId,assetVersionId);if(!asset||asset.deletedAt||asset.projectId!==project.id||asset.sha256!==sha256)throw fail(409,'原图版本或SHA已变化，请重新读取');}
      const mime=asset.mime,buffer=await readSource(asset,owner,25*1024*1024),digest=sha(buffer);
      if((asset.sha256&&asset.sha256!==digest)||(!pin&&digest!==sha256))throw fail(409,'原图字节与版本SHA不一致');
      const dimensions=await inspectImage({buffer,mime});
      await authorize(true);
      const version=pin?await assets.pinAssetVersion(owner,asset.id,{actor,proof:{...asset,verifiedSha256:digest}}):{assetVersionId};
      return{binding:{projectId:project.id,assetId:asset.id,assetVersionId:version.assetVersionId,sha256:digest,bytes:buffer.length,...dimensions,actor},buffer,mime};
    },
    async commit({owner,actor,projectId,record,output}){
      await ensureAssets();await authorize(true);
      const assets=typeof assetStore==='function'?assetStore():assetStore;
      if(record.kind!=='project-image-'+operationKind||record.projectId!==projectId||record.actor!==actor||!Buffer.isBuffer(output.buffer)||sha(output.buffer)!==output.sha256)throw fail(409,'派生图片与原操作绑定不一致');
      const source=await assets.assetVersionMedia(owner,record.source.assetId,record.source.assetVersionId);
      if(!source||source.deletedAt||source.projectId!==projectId||source.sha256!==record.source.sha256)throw fail(409,'原图版本已变化，编辑结果未写入');
      const id=prefix+workflowHash({owner,projectId,operationId:record.operationId}).slice(0,40),file=id+'.png',filePath=path.join(uploadDir,file);
      await writeFileAtomically(uploadDir,file,output.buffer,{skipIfExists:true});
      if(sha(await readFile(filePath))!==output.sha256)throw fail(409,'派生图片文件摘要冲突');
      let objectKey='local/'+file;
      if(storage.enabled){
        const uploaded=await storage.uploadFile({category:'asset-library',file,filePath,contentType:'image/png'}),metadata=await storage.objectMetadata('asset-library',file);
        if(!metadata||metadata.contentLength!==output.buffer.length)throw fail(502,'派生图片对象存储校验未通过');
        objectKey=uploaded.key||metadata.key;
      }
      await authorize(true);
      const result=await assets.withTransaction(async database=>{
        const project=await store.findById(owner,projectId);
        if(!project||project.status==='archived')throw fail(404,'项目不存在或无权访问');
        const records=project[collection]||[],pending=records.find(row=>row.operationId===record.operationId);
        if(!pending||pending.requestSha256!==record.requestSha256||pending.actor!==actor)throw fail(409,'原图片编辑操作已变化');
        if(pending.status==='succeeded'){
          if(pending.output?.sha256!==output.sha256)throw fail(409,'已保存成果与原响应不一致');
          return project;
        }
        if(!(operationKind==='transform'?['processing']:['submitting','unknown','archiving']).includes(pending.status))throw fail(409,'原图片编辑操作状态不允许保存结果');
        const live=await assets.assetVersionMedia(owner,record.source.assetId,record.source.assetVersionId);
        if(!live||live.deletedAt||live.projectId!==projectId||live.sha256!==record.source.sha256)throw fail(409,'原图版本已变化');
        const asset=await assets.createAsset({id,owner,projectId,name:source.name+(operationKind==='transform'?' · 编辑':' · 超分'),kind:source.kind,mediaType:'image',sourceType:'derived',sourceRecordId:projectId,sourceHistoryId:record.source.assetVersionId,sourceArtifactId:record.requestSha256,referenceUrl:'/api/asset-library/media?id='+id+'&variant=original',referenceFile:objectKey.startsWith('local/')?file:'',cosObject:objectKey,mime:'image/png',bytes:output.buffer.length,width:output.width,height:output.height,sha256:output.sha256,processingStatus:'ready',idempotencyKey:id},{transactionDatabase:database,requireRealProject:true});
        const version=await assets.pinAssetVersion(owner,id,{actor,proof:{...asset,verifiedSha256:output.sha256},transactionDatabase:database});
        const url='/api/asset-library/media?id='+encodeURIComponent(id)+'&assetVersionId='+encodeURIComponent(version.assetVersionId)+'&projectId='+encodeURIComponent(projectId)+'&variant=original';
        const completed={...pending,status:'succeeded',finishedAt:new Date().toISOString(),revision:project.revision+1,output:{assetId:id,assetVersionId:version.assetVersionId,sha256:output.sha256,bytes:asset.bytes,width:asset.width,height:asset.height,mime:asset.mime,url,originalUrl:url,previewUrl:url,sourceType:'derived'}};
        await authorize(true);
        return store.save({...project,[collection]:records.map(row=>row.operationId===record.operationId?completed:row)},{expectedRevision:project.revision,transactionDatabase:database,notifyChange:false});
      });
      store.publishChange(result);return result;
    }
  };
}
