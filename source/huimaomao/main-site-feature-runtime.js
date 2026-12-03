import { featureError, validateFeatureInput } from './main-site-feature-schema.js';
import { isIP } from 'node:net';

const endpoints={text_generation:['/v1/chat/completions'],image_generation:['/v1/images/generations','/v1/api/generate'],video_generation:['/v1/videos/generations'],speech_synthesis:['/v1/audio/speech'],speech_recognition:['/v1/audio/transcriptions']};
export function buildFeatureRequest(connection,capability,inputs){
 if(connection.providerId!==capability.providerId||Number(connection.providerRevision)!==Number(capability.providerRevision)||(connection.id||connection.connectionId)!==capability.connectionId||connection.compatibilityMode!==capability.adapterId)throw featureError('FEATURE_BINDING','接入点与识别配置不匹配',409);
 if(!endpoints[capability.operation]?.includes(capability.path)||(connection.compatibilityMode==='async_task')!==(capability.path==='/v1/api/generate'))throw featureError('FEATURE_ADAPTER','接口没有执行模板');
 const input=validateFeatureInput(capability.parameters,inputs===undefined?{}:inputs),body={model:capability.model,...input};
 if(capability.model==='gpt-image-2.6-ext'){
  if(body.output_format==='gif'&&(body.image_urls?.length||(body.size&&body.size!=='auto')))throw featureError('FEATURE_INPUT','GIF仅支持文生图与auto比例');
  if(body.aspect_ratio&&body.size&&body.aspect_ratio!==body.size)throw featureError('FEATURE_INPUT','size与aspect_ratio需一致');
 }
 if(capability.operation==='text_generation')body.stream=false;
 const base=new URL(connection.baseUrl);if(base.username||base.password||base.search||base.hash)throw featureError('FEATURE_BINDING','接入地址无效');
 const prefix=base.pathname.replace(/\/$/,''),requestPath=prefix.endsWith('/v1')&&capability.path.startsWith('/v1/')?capability.path.slice(3):capability.path;
 const url=base.origin+prefix+requestPath;
 if(capability.encoding==='multipart'){
  const data=new FormData();for(const [key,value] of Object.entries(body)){if(key==='file'){const m=String(value).match(/^data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);if(!m)throw featureError('FEATURE_INPUT','请选择有效的音频文件');const extensions={'audio/mpeg':'mp3','audio/wav':'wav','audio/x-wav':'wav','audio/mp4':'m4a','audio/ogg':'ogg','audio/webm':'webm'},extension=extensions[m[1].toLowerCase()];if(!extension)throw featureError('FEATURE_INPUT','音频格式没有受支持的上传模板');const bytes=Buffer.from(m[2],'base64');if(bytes.length>25*1024*1024)throw featureError('FEATURE_INPUT','音频文件超过25MB');data.set('file',new Blob([bytes],{type:m[1]}),'audio.'+extension);}else data.set(key,typeof value==='string'?value:JSON.stringify(value));}return {url,body:data,headers:{}};
 }
 return {url,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}};
}
function safeUrl(value){try{const url=new URL(value),host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();if(isIP(host)||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local'))return false;return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&!/[?&](?:api_key|access_token)=/i.test(url.search);}catch{return false;}}
export function normalizeFeatureResult(capability,value){
 const data=value?.data&&!Array.isArray(value.data)?value.data:value;
 const taskId=value?.data?.[0]?.task_id||data?.task_id||data?.id;
 const status=String(data?.status||value?.data?.[0]?.status||'');
 if(['failed','failure','error','cancelled'].includes(status))return {status:'failed',error:'上游任务失败，请查看调用记录'};
 if(['running','pending','submitted','processing','queued'].includes(status))return {status:'running',upstreamTaskId:String(taskId||'')};
 if(capability.operation==='text_generation'){
  const text=value?.choices?.[0]?.message?.content;if(typeof text!=='string')throw featureError('FEATURE_RESPONSE','对话返回格式未识别',502);return {status:'succeeded',text};
 }
 if(capability.operation==='speech_recognition'){if(typeof value?.text!=='string')throw featureError('FEATURE_RESPONSE','语音识别返回格式未识别',502);return {status:'succeeded',text:value.text};}
 const urls=[];const push=value=>{for(const item of Array.isArray(value)?value:[value])if(safeUrl(item)&&!urls.includes(item))urls.push(item);};
 for(const image of data?.result?.images||[])push(image.url);
 for(const item of data?.results||[])push(item.url);
 for(const item of Array.isArray(value?.data)?value.data:[]){push(item.url);if(item.b64_json&&typeof item.b64_json==='string'&&/^[A-Za-z0-9+/=]+$/.test(item.b64_json))urls.push('data:image/png;base64,'+item.b64_json);}
 push(data?.result?.video_url);push(data?.result?.url);push(data?.video_url);
 if(urls.length)return {status:'succeeded',urls};
 if(taskId&&!['succeeded','completed','success'].includes(status))return {status:'running',upstreamTaskId:String(taskId)};
 throw featureError('FEATURE_RESPONSE','上游未返回可用结果，需核对响应适配',502);
}
async function responseBytes(response,limit){const chunks=[];let total=0;for await(const chunk of response.body){total+=chunk.length;if(total>limit)throw featureError('FEATURE_RESPONSE','上游响应超过限制',502);chunks.push(chunk);}return Buffer.concat(chunks);}
export async function executeFeatureRequest(connection,capability,inputs,{fetch:fetchImpl,authorize}={}){
 const request=buildFeatureRequest(connection,capability,inputs);if(typeof authorize!=='function')throw featureError('FEATURE_FEE','调用尚未完成费用及权限确认',403);await authorize({connection,capability,inputs});
 if(typeof fetchImpl!=='function')throw featureError('FEATURE_TRANSPORT','缺少受管请求通道',503);
 const response=await fetchImpl(request.url,{method:'POST',redirect:'error',headers:{...request.headers,Authorization:'Bearer '+connection.apiKey},body:request.body,signal:AbortSignal.timeout(90000)});
 if(!response.ok)throw featureError('FEATURE_UPSTREAM_HTTP','上游返回HTTP '+response.status,response.status<500?response.status:502);
 const audio=capability.operation==='speech_synthesis',bytes=await responseBytes(response,audio?25*1024*1024:2*1024*1024);if(connection.apiKey&&bytes.includes(Buffer.from(connection.apiKey)))throw featureError('FEATURE_RESPONSE','上游响应包含敏感信息，已拦截',502);
 if(audio){const mime=String(response.headers.get('content-type')||'').split(';')[0];if(!/^audio\/[a-z0-9.+-]+$/i.test(mime))throw featureError('FEATURE_RESPONSE','上游未返回音频',502);return {status:'succeeded',audio:'data:'+mime+';base64,'+bytes.toString('base64')};}
 let value;try{value=JSON.parse(bytes);}catch{throw featureError('FEATURE_RESPONSE','上游JSON无效',502);}return normalizeFeatureResult(capability,value);
}
export async function pollFeatureRequest(connection,capability,taskId,{fetch:fetchImpl}={}){
 if(!/^[A-Za-z0-9._:-]{1,180}$/.test(taskId))throw featureError('FEATURE_TASK_ID','任务编号无效');
 const path=capability.adapterId==='apimart'?'/v1/tasks/'+encodeURIComponent(taskId):capability.adapterId==='async_task'?'/v1/api/result?id='+encodeURIComponent(taskId):'';
 if(!path)throw featureError('FEATURE_TASK_ADAPTER','该适配器没有任务查询模板',409);
 const base=new URL(connection.baseUrl),prefix=base.pathname.replace(/\/$/,''),target=base.origin+prefix+(prefix.endsWith('/v1')?path.slice(3):path),response=await fetchImpl(target,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+connection.apiKey},signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw featureError('FEATURE_UPSTREAM_HTTP','任务查询HTTP '+response.status,502);let value;try{const bytes=await responseBytes(response,2*1024*1024);if(connection.apiKey&&bytes.includes(Buffer.from(connection.apiKey)))throw featureError('FEATURE_RESPONSE','查询结果包含敏感信息，已拦截',502);value=JSON.parse(bytes);}catch(e){if(e.code)throw e;throw featureError('FEATURE_RESPONSE','任务查询JSON无效',502);}const result=normalizeFeatureResult(capability,value);if(result.upstreamTaskId&&result.upstreamTaskId!==taskId)throw featureError('FEATURE_TASK_ID','上游返回了不同任务编号',502);return result;
}
