import {createHash} from 'node:crypto';
import {readFile,mkdir,stat,mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {isIP} from 'node:net';
import {featureHash,featureError} from './main-site-feature-schema.js';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function inspectFeatureImage(buffer,{runCommand,ffmpegPath='ffmpeg',ffprobePath='ffprobe'}={}){
 const type=sniffFeatureMedia(buffer,'image'),directory=await mkdtemp(path.join(os.tmpdir(),'feature-image-inspect-'));
 try{
  const file=path.join(directory,'image'+type.extension);await writeFile(file,buffer,{flag:'wx',mode:0o600});
  const data=JSON.parse(await runCommand(ffprobePath,['-v','error','-protocol_whitelist','file','-show_entries','stream=codec_type,width,height','-of','json',file],{capture:true,timeoutMs:30000})),stream=data.streams?.find(s=>s.codec_type==='video');
  if(!stream||!Number.isInteger(stream.width)||!Number.isInteger(stream.height)||stream.width<1||stream.height<1||stream.width*stream.height>100000000)throw featureError('FEATURE_ASSET_BYTES','图片尺寸无效或超出解码上限');
  const output=await runCommand(ffmpegPath,['-nostdin','-hide_banner','-loglevel','error','-xerror','-progress','pipe:1','-nostats','-protocol_whitelist','file','-i',file,'-map','0:v:0','-sn','-dn','-threads','1','-f','null','-'],{capture:true,timeoutMs:30000});
  if(!output.includes('progress=end')||![...output.matchAll(/^frame=(\d+)\s*$/gm)].some(m=>Number(m[1])>0))throw featureError('FEATURE_ASSET_BYTES','图片没有可完整解码的画面');
  return {width:stream.width,height:stream.height,decodeVerified:true};
 }catch(error){if(error.code==='ENOENT')throw featureError('FEATURE_ASSET_DECODER','资产服务缺少FFmpeg或FFprobe解码器',503);if(error.code?.startsWith('FEATURE_'))throw error;throw featureError('FEATURE_ASSET_BYTES','图片无法完整解码，原结果保留等待核对');}
 finally{if(path.dirname(directory)!==os.tmpdir()||!path.basename(directory).startsWith('feature-image-inspect-'))throw featureError('FEATURE_ASSET_DIRECTORY','临时图片目录检查失败');await rm(directory,{recursive:true,force:true});}
}
export function assertFeatureMediaUrl(value){
 let u;try{u=new URL(value);}catch{throw featureError('FEATURE_ASSET_URL','成果地址无效');}
 const host=u.hostname.replace(/^\[|\]$/g,'').toLowerCase();
 if(u.protocol!=='https:'||u.username||u.password||u.port||isIP(host)||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||host==='metadata.google.internal')throw featureError('FEATURE_ASSET_URL','成果地址不符合公网安全要求');
 return u.href;
}
export function sniffFeatureMedia(bytes,type){
 if(!Buffer.isBuffer(bytes)||!bytes.length)throw featureError('FEATURE_ASSET_BYTES','成果字节为空');
 if(type==='image'){
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {mime:'image/png',extension:'.png'};
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return {mime:'image/jpeg',extension:'.jpg'};
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return {mime:'image/webp',extension:'.webp'};
  if(['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6)))return {mime:'image/gif',extension:'.gif'};
 }
 if(type==='video'){
  if(bytes.length>16&&bytes.toString('ascii',4,8)==='ftyp')return {mime:'video/mp4',extension:'.mp4'};
  if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163])))return {mime:'video/webm',extension:'.webm'};
 }
 if(type==='audio'){
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WAVE')return {mime:'audio/wav',extension:'.wav'};
  if(bytes.toString('ascii',0,3)==='ID3'||(bytes[0]===255&&(bytes[1]&0xe0)===0xe0))return {mime:'audio/mpeg',extension:'.mp3'};
  if(bytes.toString('ascii',0,4)==='OggS')return {mime:'audio/ogg',extension:'.ogg'};
  if(bytes.length>16&&bytes.toString('ascii',4,8)==='ftyp')return {mime:'audio/mp4',extension:'.m4a'};
  if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163])))return {mime:'audio/webm',extension:'.webm'};
 }
 throw featureError('FEATURE_ASSET_BYTES','成果内容与媒体类型不一致，未归档');
}

export function createFeatureAssetHost({assets,authorize,ensureProject,download,inspect,writeFileAtomically,uploadDir,storage={enabled:false}}={}){
 return async run=>{
  await authorize(run,true);await ensureProject(run.projectOwner,run.projectId);
  const assetStore=typeof assets==='function'?await assets():assets;
  if(run.capability.operation==='speech_recognition'){
   const text=run.result.text;if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>2*1024*1024)throw featureError('FEATURE_ARTIFACT','转写文本无效或超出限制');
   return {assets:[],textArtifact:{kind:'transcript',projectId:run.projectId,mime:'text/plain',bytes:Buffer.byteLength(text),sha256:sha(Buffer.from(text)),url:'/api/main-site-features/'+encodeURIComponent(run.featureId)+'/tasks/'+encodeURIComponent(run.id)+'/transcript'}};
  }
  const mediaType=run.capability.operation==='image_generation'?'image':run.capability.operation==='video_generation'?'video':'audio',limitBytes=mediaType==='video'?200*1024*1024:25*1024*1024;
  const sources=run.result.audio?[run.result.audio]:run.result.urls||[],expected=mediaType==='image'?(run.inputs.n??run.inputs.numImages??1):1;
  if(sources.length!==expected||sources.length>16)throw featureError('FEATURE_ASSET_COUNT','结果数量与原费用确认不一致，保留原结果等待核对');
  const output=[];
  for(const [index,source] of sources.entries()){
   const assetId='msf-'+featureHash({owner:run.projectOwner,projectId:run.projectId,taskId:run.id,index}).slice(0,40),sourceSha256=featureHash(source),receiptFile=assetId+'.receipt.json';
   let bytes,declaredMime='',cached;
   try{cached=JSON.parse(await readFile(path.join(uploadDir,receiptFile),'utf8'));}catch(error){if(error.code!=='ENOENT')throw featureError('FEATURE_ASSET_CONFLICT','本地归档回执无效，请核对原成果',409);}
   if(cached){
    if(cached.sourceSha256!==sourceSha256||path.basename(cached.file)!==cached.file||!cached.file.startsWith(assetId+'.')||!['.png','.jpg','.webp','.gif','.mp4','.webm','.mp3','.wav','.m4a','.ogg'].includes(path.extname(cached.file)))throw featureError('FEATURE_ASSET_CONFLICT','本地归档回执与原结果冲突',409);
    const filePath=path.join(uploadDir,cached.file);if((await stat(filePath)).size>limitBytes)throw featureError('FEATURE_ASSET_BYTES','本地成果超过上限');bytes=await readFile(filePath);if(sha(bytes)!==cached.sha256)throw featureError('FEATURE_ASSET_CONFLICT','本地成果字节发生变化',409);declaredMime=cached.mime;
   }else if(typeof source==='string'&&source.startsWith('data:')){
    const m=/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(source);
    if(!m||m[2].length>Math.ceil(limitBytes/3)*4)throw featureError('FEATURE_ASSET_BYTES','内联成果格式或大小无效');bytes=Buffer.from(m[2],'base64');declaredMime=m[1].toLowerCase();
   }else{
    const url=assertFeatureMediaUrl(source),response=await download(url,{limitBytes});bytes=response.buffer;declaredMime=String(response.mime||response.contentType||response.response?.headers?.get('content-type')||'').split(';')[0].toLowerCase();
    if(response.response&&!response.response.ok)throw featureError('FEATURE_ASSET_FETCH','无法取得原生成成果',502);
   }
   if(!bytes?.length||bytes.length>limitBytes)throw featureError('FEATURE_ASSET_BYTES','成果为空或超出归档上限');
   const type=sniffFeatureMedia(bytes,mediaType);
   if(declaredMime&&declaredMime!=='application/octet-stream'&&declaredMime!==type.mime&&!(declaredMime==='audio/x-wav'&&type.mime==='audio/wav'))throw featureError('FEATURE_ASSET_MIME','成果声明的MIME与真实字节不一致');
   const metadata=await inspect({buffer:bytes,mime:type.mime,mediaType});
   if(!metadata)throw featureError('FEATURE_ASSET_BYTES','无法取得媒体字节的验证结果');
   if(mediaType==='image'&&(!(metadata.width>0)||!(metadata.height>0)))throw featureError('FEATURE_ASSET_BYTES','无法核对图片尺寸');
   if(mediaType!=='image'&&(!(metadata.durationMs>0)))throw featureError('FEATURE_ASSET_BYTES','无法核对媒体时长');
   const hash=sha(bytes),file=assetId+type.extension,absolute=path.join(uploadDir,file);
   const existing=await assetStore.findAssetById(run.projectOwner,assetId,{scope:'all'});
   if(existing&&(existing.deletedAt||existing.projectId!==run.projectId||existing.sha256!==hash))throw featureError('FEATURE_ASSET_CONFLICT','原归档成果已删除、移动或内容冲突，请先核对',409);
   await mkdir(uploadDir,{recursive:true});await writeFileAtomically(uploadDir,file,bytes,{skipIfExists:true});if(sha(await readFile(absolute))!==hash)throw featureError('FEATURE_ASSET_CONFLICT','本地原成果字节冲突，未覆盖',409);
   const receipt={sourceSha256,sha256:hash,file,mime:type.mime};await writeFileAtomically(uploadDir,receiptFile,Buffer.from(JSON.stringify(receipt)),{skipIfExists:true});if((await readFile(path.join(uploadDir,receiptFile),'utf8'))!==JSON.stringify(receipt))throw featureError('FEATURE_ASSET_CONFLICT','本地原成果回执冲突，未覆盖',409);
   let objectKey='local/'+file;
   if(storage.enabled){const uploaded=await storage.uploadFile({category:'asset-library',file,filePath:absolute,contentType:type.mime}),proof=await storage.objectMetadata('asset-library',file);if(!proof||proof.contentLength!==bytes.length)throw featureError('FEATURE_ASSET_STORAGE','对象存储成果未核对',502);objectKey=uploaded.key||proof.key;}
   await authorize(run,true);
   const saved=existing||await assetStore.createAsset({id:assetId,owner:run.projectOwner,projectId:run.projectId,name:run.featureName+' · '+run.capability.model+(sources.length>1?' '+(index+1):''),kind:'other',mediaType,sourceType:'generation',sourceRecordId:run.projectId,sourceArtifactId:run.id+':'+index,referenceUrl:'/api/asset-library/media?id='+encodeURIComponent(assetId)+'&projectId='+encodeURIComponent(run.projectId)+'&variant=original',referenceFile:objectKey.startsWith('local/')?file:'',cosObject:objectKey,mime:type.mime,bytes:bytes.length,width:metadata.width||null,height:metadata.height||null,durationMs:metadata.durationMs||null,sha256:hash,processingStatus:'ready',idempotencyKey:assetId},{requireRealProject:true});
   if(saved.sha256!==hash||saved.projectId!==run.projectId)throw featureError('FEATURE_ASSET_CONFLICT','归档回执与原成果不一致',409);
   output.push({id:saved.id,projectId:run.projectId,mediaType,mime:type.mime,sha256:hash,bytes:bytes.length,url:saved.referenceUrl,actor:run.actor,model:run.capability.model});
  }
  return {assets:output};
 };
}
