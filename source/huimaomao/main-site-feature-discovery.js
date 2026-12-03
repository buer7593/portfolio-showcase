import { loadModelRelayDocument, redactDocumentSecrets,resolvePublicDocumentTarget,validateDocumentProxyUrl,createPinnedPublicProxyDispatcher,readLimitedResponseBytes } from './model-relay-document-source.js';
import {fetch as undiciFetch} from 'undici';
import {isIP} from 'node:net';
import { safeParameterSchema, featureHash, featureError } from './main-site-feature-schema.js';

const operationFor=path=>/\/chat\/completions$/.test(path)?'text_generation':/\/images\/generations$|\/v1\/api\/generate$/.test(path)?'image_generation':/\/videos\/generations$/.test(path)?'video_generation':/\/audio\/speech$/.test(path)?'speech_synthesis':/\/audio\/transcriptions$/.test(path)?'speech_recognition':'';
const supported={openai:['text_generation','image_generation'],gemini:[],async_task:['image_generation'],apimart:['text_generation','image_generation','video_generation','speech_synthesis','speech_recognition'],laozhang:['text_generation','image_generation','video_generation','speech_synthesis','speech_recognition']};
const knownPaths=['/v1/chat/completions','/v1/images/generations','/v1/api/generate','/v1/videos/generations','/v1/audio/speech','/v1/audio/transcriptions'];
const pathSupported=(mode,path)=>knownPaths.includes(path)&&(mode==='async_task'?path==='/v1/api/generate':path!=='/v1/api/generate');
function references(spec,value,depth=0){if(depth>8)throw featureError('FEATURE_DOC_REF','文档引用过深');if(value?.$ref){if(!value.$ref.startsWith('#/components/schemas/'))throw featureError('FEATURE_DOC_REF','仅支持文档内Schema引用');const target=value.$ref.slice(2).split('/').reduce((a,k)=>a?.[k],spec);if(!target)throw featureError('FEATURE_DOC_REF','文档引用缺失');return references(spec,target,depth+1);}if(value?.type==='object'||value?.properties)return {...value,type:'object',properties:Object.fromEntries(Object.entries(value.properties||{}).map(([k,v])=>[k,references(spec,v,depth+1)]))};if(value?.type==='array')return {...value,items:references(spec,value.items,depth+1)};return value;}
function modelsFromExamples(text){
 const ids=new Set();for(const m of text.matchAll(/"model"\s*:\s*"([A-Za-z0-9][A-Za-z0-9._:/-]{0,159})"/g)){
  // Only request examples containing business inputs. Exclude the documented nested SVG helper model.
  const around=text.slice(Math.max(0,m.index-180),m.index+500);
  if(/"svg"\s*:\s*\{[^}]*$/s.test(text.slice(Math.max(0,m.index-80),m.index)))continue;
  if(/"(?:prompt|messages|input|voice|file)"/.test(around))ids.add(m[1]);
 }return [...ids];
}
function markdownFields(text){
 const fields={};const matches=[...text.matchAll(/\*\*([A-Za-z][A-Za-z0-9_\\]*)\*\*\s+`(string\[\]|string|integer|number|boolean)`([^\n]*)\n/g)];
 const required=[];
 for(let i=0;i<matches.length;i++){
  const m=matches[i],key=m[1].replaceAll('\\','');if(['model','Authorization'].includes(key))continue;
  const body=text.slice(m.index+m[0].length,matches[i+1]?.index??text.length),type=m[2];
  const field=type==='string[]'?{type:'array',items:{type:'string'},maxItems:16}:{type};
  field.description=body.split('\n').filter(Boolean)[0]?.replace(/[`*]/g,'').slice(0,180)||key;
  if(/required/.test(m[3]))required.push(key);
  const d=m[3].match(/default:\s*([^`)]+)/);if(d)field.default=type==='integer'||type==='number'?Number(d[1]):type==='boolean'?d[1]==='true':d[1].trim();
  const first=body.trim().split('\n')[0].split(/[；。]/)[0],enums=[...first.matchAll(/`([^`]+)`/g)].map(x=>x[1]);
  if(type==='string'&&enums.length>1&&/\//.test(first))field.enum=enums;
  if(key==='n'&&/整数\s*`1`/.test(body)){field.const=1;field.default=1;}
  fields[key]=field;
 }return {type:'object',properties:fields,required};
}
/** Decode public JSON hydration data, never evaluate the surrounding JavaScript. */
export function extractApiFoxFeatureFacts({content,sourceUrl,sha256}){
 let host;try{host=new URL(sourceUrl).hostname;}catch{return undefined;}
 if(!host.endsWith('.apifox.cn')||Buffer.byteLength(content)>512*1024)return undefined;
 const documents=[];
 for(const match of content.matchAll(/window\.__remixContext\.streamController\.enqueue\(("(?:[^"\\]|\\.)*")\)/g)){
  let flat;try{flat=JSON.parse(JSON.parse(match[1]));}catch{continue;}
  if(!Array.isArray(flat)||flat.length>20000)continue;const memo=new Map();let nodes=0;
  const decode=(index,depth=0)=>{if(!Number.isInteger(index)||index<0)return null;if(index>=flat.length||depth>25||++nodes>40000)throw featureError('FEATURE_DOC_LIMIT','文档结构超限');if(memo.has(index))return memo.get(index);const value=flat[index];if(Array.isArray(value)){const out=[];memo.set(index,out);for(const v of value)out.push(typeof v==='number'?decode(v,depth+1):v);return out;}if(value&&typeof value==='object'){const out=Object.create(null);memo.set(index,out);for(const [encoded,v] of Object.entries(value)){const key=/^_\d+$/.test(encoded)?flat[Number(encoded.slice(1))]:encoded;if(typeof key!=='string'||['__proto__','constructor','prototype'].includes(key))continue;out[key]=decode(v,depth+1);}return out;}return value;};
  const seen=new Set();const walk=(value,depth=0)=>{if(!value||typeof value!=='object'||seen.has(value))return;if(depth>30||seen.size>20000)throw featureError('FEATURE_DOC_LIMIT','文档结构超限');seen.add(value);if(String(value.method).toLowerCase()==='post'&&typeof value.path==='string'&&value.requestBody?.jsonSchema){const clean=redactDocumentSecrets(JSON.stringify(value.requestBody.jsonSchema)).text;documents.push({path:value.path,body:JSON.parse(clean),encoding:value.requestBody.type==='multipart/form-data'?'multipart':'json'});}for(const child of Object.values(value))walk(child,depth+1);};walk(decode(0));
 }
 return documents.length?{kind:'apifox_request_schema',sourceSha256:sha256,documents}:undefined;
}
function describedSchema(value){
 const schema=structuredClone(value);
 for(const field of Object.values(schema.properties||{})){
  if(field.type!=='string'||field.enum)continue;
  const description=String(field.description||''),first=description.split(/\n\s*\n/)[0],tokens=first.split(/\n|、/).map(s=>s.trim().replace(/（[^）]*）$/,'')).filter(s=>/^(?:auto|json|async|stream|[124][kK]|\d+:\d+)$/.test(s));
  if(tokens.length)field.enum=[...new Set(tokens)];
 }
 if(schema.properties?.replyType?.enum?.includes('async'))schema.properties.replyType={...schema.properties.replyType,enum:['async'],const:'async',default:'async',description:'使用文档声明的async模式；当前功能模板以任务查询获取结果。'};
 return schema;
}
const docHosts=new Set(['docs.apimart.ai','qmy27nhsd9.apifox.cn']);
const dnsName=value=>String(value||'').toLowerCase().replace(/\.$/,'');
export async function verifyFeatureDnsAnswer(hostname,body,url){
 if(body?.Status!==0||body.TC===true||body.Question?.length!==1||dnsName(body.Question[0]?.name)!==hostname||body.Question[0]?.type!==1||!Array.isArray(body.Answer)||!body.Answer.length||body.Answer.length>32)throw featureError('FEATURE_DOCUMENT_DNS','公开DNS响应无效');
 const records=body.Answer;if(records.some(r=>![1,5].includes(r.type)||!Number.isInteger(r.TTL)||r.TTL<0||r.TTL>604800||!dnsName(r.name)))throw featureError('FEATURE_DOCUMENT_DNS','公开DNS记录无效');
 const chain=[hostname];for(let i=0;i<8;i++){const aliases=records.filter(r=>r.type===5&&dnsName(r.name)===chain.at(-1)).map(r=>dnsName(r.data));if(!aliases.length)break;if(new Set(aliases).size!==1||chain.includes(aliases[0])||!/^[a-z0-9.-]+$/.test(aliases[0]))throw featureError('FEATURE_DOCUMENT_DNS','公开DNS别名冲突');chain.push(aliases[0]);}
 const addressRows=records.filter(r=>r.type===1);if(!addressRows.length||records.some(r=>!chain.includes(dnsName(r.name)))||addressRows.some(r=>dnsName(r.name)!==chain.at(-1)||isIP(r.data)!==4))throw featureError('FEATURE_DOCUMENT_DNS','公开DNS地址与别名链不匹配');
 const target=await resolvePublicDocumentTarget(url,{lookup:async()=>addressRows.map(r=>({address:r.data,family:4}))});return {chain,addresses:target.addresses};
}
export function createFeatureDocumentNetwork(url,{proxyUrl,fetchDoh=undiciFetch,dispatcherFactory=createPinnedPublicProxyDispatcher}={}){
 const source=new URL(url);if(!docHosts.has(source.hostname)||source.protocol!=='https:')throw featureError('FEATURE_DOCUMENT_SOURCE','该文档来源不在受限读取范围');const proxy=validateDocumentProxyUrl(proxyUrl);
 const endpoints=['https://1.1.1.1/dns-query','https://8.8.8.8/resolve'].map(base=>base+'?name='+source.hostname+'&type=A');
 const factory=target=>{if(target.url!==url&&!endpoints.includes(target.url))throw featureError('FEATURE_DOCUMENT_SOURCE','拒绝未登记读取目标');return dispatcherFactory(target,proxy);};let pending;
 const lookup=async hostname=>{
  if(hostname!==source.hostname)throw featureError('FEATURE_DOCUMENT_SOURCE','文档域名已变化');
  if(!pending)pending=(async()=>{const answers=await Promise.all(endpoints.map(async endpoint=>{const target=await resolvePublicDocumentTarget(endpoint),dispatcher=factory(target);let response;try{response=await fetchDoh(endpoint,{method:'GET',redirect:'error',headers:{Accept:'application/dns-json'},dispatcher,signal:AbortSignal.timeout(6000)});if(!response.ok||response.redirected||!['application/json','application/dns-json'].includes(String(response.headers.get('content-type')).split(';')[0]))throw featureError('FEATURE_DOCUMENT_DNS','公开DNS读取失败');const bytes=await readLimitedResponseBytes(response,32768,()=>featureError('FEATURE_DOCUMENT_DNS','公开DNS响应过大'));return verifyFeatureDnsAnswer(hostname,JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),url);}finally{await response?.body?.cancel?.().catch(()=>{});await dispatcher.close?.();}}));
   if(JSON.stringify(answers[0].chain)!==JSON.stringify(answers[1].chain))throw featureError('FEATURE_DOCUMENT_DNS_CONFLICT','两个公开DNS的域名别名链不一致');
   // CDN geo-DNS may legitimately return different A records. Both must prove the same
   // CNAME chain and all addresses must pass the original public-IP guard. CONNECT is
   // pinned to one validated address; TLS still verifies the original document host.
   if(answers[0].chain.length===1&&!answers[0].addresses.some(a=>answers[1].addresses.some(b=>a.address===b.address)))throw featureError('FEATURE_DOCUMENT_DNS_CONFLICT','两个公开DNS没有一致地址或CDN别名证据');
   return answers[0].addresses;
  })();return pending;
 };
 return {lookup,dispatcherFactory:factory,timeoutMs:15000,maxRedirects:0};
}
export async function readFeatureDocument(input,options={}){
 const sourceInput={...input};
 // Mintlify's public Markdown representation avoids downloading its oversized executable page shell.
 if(!input||typeof input!=='object')throw featureError('FEATURE_DOCUMENT','请提供中转站文档');
 if(input.type==='url'){let url;try{url=new URL(input.url);}catch{throw featureError('FEATURE_DOCUMENT','文档地址无效');}if([...url.searchParams.keys()].some(k=>/token|key|secret|password|signature/i.test(k)))throw featureError('FEATURE_DOCUMENT','请提供不带认证信息的公开文档链接');if(url.hostname==='docs.apimart.ai'&&url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&/^\/cn\/api-reference\/.+/.test(url.pathname)&&!url.pathname.endsWith('.md'))sourceInput.url=url.href+'.md';}
 const proxyUrl=options.proxyUrl||process.env.MAIN_SITE_DOCUMENT_PROXY_URL||process.env.HTTPS_PROXY||process.env.HTTP_PROXY;
 const network=sourceInput.type==='url'&&docHosts.has(new URL(sourceInput.url).hostname)&&proxyUrl?createFeatureDocumentNetwork(sourceInput.url,{proxyUrl}):{};
 const fetchDocument=options.fetch||undiciFetch;
 // Apifox negotiates YAML for the shared Markdown Accept header. Its HTML includes
 // the original JSON request schema, decoded as bounded data without running scripts.
 const fetch=async(url,init)=>fetchDocument(url,new URL(url).hostname.endsWith('.apifox.cn')?{...init,headers:{...init.headers,Accept:'text/html'}}:init);
 return loadModelRelayDocument(sourceInput,{...options,...network,fetch,extractStructuredFacts:extractApiFoxFeatureFacts});
}
export async function discoverFeatureCapabilities({connection,source,directory=[]}){
 if(!source?.text||!/^[a-f0-9]{64}$/.test(source.sha256||''))throw featureError('FEATURE_DOCUMENT','缺少可核验文档');
 const evidenceSha=source.structuredFacts?.sourceSha256||source.sha256;
 const text=source.text.replace(/<[^>]+>/g,' ').replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&#39;',"'"),capabilities=[],pending=[],warnings=[],candidates=[];
 const add=(operation,path,models,parameters,encoding='json')=>candidates.push({operation,path:knownPaths.includes('/v1'+path)?'/v1'+path:path,models,parameters,encoding});
 let spec;try{const parsed=JSON.parse(text);if(parsed.openapi)spec=parsed;}catch{}
 if(source.structuredFacts?.kind==='apifox_request_schema'){
  for(const item of source.structuredFacts.documents){const path=item.path.replace(/^https:\/\/\{base_url\}(?=\/)/,'');const operation=operationFor(path);if(!operation){pending.push({reason:'文档端点尚无执行模板：'+item.path});continue;}const body=describedSchema(item.body),model=body.properties?.model;let models=model?.enum||[model?.const||model?.default].filter(Boolean);
   if(!models.length&&/支持以下模型/.test(model?.description||''))models=model.description.split(/\r?\n/).slice(1).map(x=>x.trim()).filter(x=>/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(x));
   const properties={...body.properties};delete properties.model;add(operation,path,models,{...body,properties,required:(body.required||[]).filter(k=>k!=='model')},item.encoding);
  }
 }else if(spec){
  if((spec.servers||[]).some(s=>{try{return new URL(s.url).origin!==new URL(connection.baseUrl).origin;}catch{return true;}}))return {capabilities:[],pending:[{reason:'文档API来源与所选接入点不同'}],warnings:[],sources:[{url:source.sourceUrl,sha256:evidenceSha}]};
  for(const [path,item] of Object.entries(spec.paths||{})){
   if(!item.post)continue;const operation=operationFor(path);if(!operation){pending.push({reason:'端点尚无执行模板：'+path});continue;}
   try{const security=item.post.security??spec.security??[];if(security.some(group=>Object.keys(group).some(key=>{const s=spec.components?.securitySchemes?.[key];return !s||s.type!=='http'||s.scheme!=='bearer';})))throw featureError('FEATURE_DOC_AUTH','文档鉴权尚无对应适配器');const contents=item.post.requestBody?.content||{},encoding=contents['multipart/form-data']?'multipart':'json',body=references(spec,contents['application/json']?.schema||contents['multipart/form-data']?.schema);const model=body?.properties?.model,models=model?.enum||[model?.const||model?.default].filter(Boolean);const properties={...body.properties};delete properties.model;add(operation,path,models,{...body,properties,required:(body.required||[]).filter(k=>k!=='model')},encoding);}catch(e){pending.push({reason:e.message});}
  }
 }else{
  const urls=[...text.matchAll(/https:\/\/[A-Za-z0-9.-]+(?::\d+)?(\/v1\/(?:images|videos|audio|chat)\/[A-Za-z_/-]+|\/v1\/api\/generate)/g)].map(m=>m[1]);
  const paths=[...new Set(urls)].filter(p=>operationFor(p));
  const models=modelsFromExamples(text);
  for(const path of paths){
   if(paths.length>1){pending.push({reason:'文档包含多个操作，模型和参数归属不明确，请提供单接口文档或OpenAPI定义'});break;}
   const operation=operationFor(path);let schema=markdownFields(text);
   if(!Object.keys(schema.properties).length){
    pending.push({reason:'文档只有请求示例，缺少参数与必填项定义，请补充结构化文档后确认'});continue;
   }
   if(text.includes('gpt-image-2.6-ext')&&operation==='image_generation'){
    schema.properties.size={type:'string',enum:['auto',...[...text.matchAll(/^\|\s*`(\d+:\d+)`\s*\|/gm)].map(m=>m[1])],default:'auto'};
    if(schema.properties.n)schema.properties.n={type:'integer',const:1,default:1};
    if(schema.properties.output_format){schema.properties.output_format.enum=['png','jpeg','webp','gif'];schema.properties.output_format.default='png';}
    delete schema.properties.effort;
    if(text.includes('暂不支持 SVG'))warnings.push('SVG支持说明冲突，已排除，需人工确认');
   }
   add(operation,path,models,schema,path.endsWith('/transcriptions')?'multipart':'json');
  }
 }
 const directoryRows=directory.map(m=>typeof m==='string'?{id:m}:m);
 for(const candidate of candidates){
  if(!(supported[connection.compatibilityMode]||[]).includes(candidate.operation)||!pathSupported(connection.compatibilityMode,candidate.path)){pending.push({reason:'所选接入点的适配器不支持此操作端点：'+candidate.operation});continue;}
  if(connection.compatibilityMode==='apimart'&&new URL(connection.baseUrl).origin!=='https://api.apimart.ai'){pending.push({reason:'ApiMart接入点来源不匹配'});continue;}
  if(source.sourceUrl?.includes('docs.apimart.ai')&&connection.compatibilityMode!=='apimart'){pending.push({reason:'ApiMart文档不能用于其他协议接入点'});continue;}
  if(candidate.models.length>100)throw featureError('FEATURE_DOC_LIMIT','单个功能识别模型超过100个，请缩小文档范围');
  for(const model of candidate.models){
   if(typeof model!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(model)){pending.push({reason:'模型ID不明确'});continue;}
   const metadata=directoryRows.find(r=>(r.id||r.upstreamModel||r.name)===model);
   if(directoryRows.length&&!metadata){pending.push({model,reason:'文档模型未出现在当前账户目录，需核对账号可用性'});continue;}
   const type=candidate.operation==='text_generation'?'llm':candidate.operation==='image_generation'?'image':candidate.operation==='video_generation'?'video':'audio';
   if(metadata?.modality&&metadata.modality!==type){pending.push({model,reason:'目录类型与文档操作冲突'});continue;}
   if(metadata?.supported_operations?.[candidate.operation]===false){pending.push({model,reason:'目录能力与文档冲突'});continue;}
   try{const raw=structuredClone(candidate.parameters);const ratio=raw.properties?.aspectRatio;const extra=ratio?.description?.match(/([A-Za-z0-9._-]+)系列额外支持比例\s*\n([\d:\s]+)/);if(extra&&(model===extra[1]||model.startsWith(extra[1]+'-')||model.startsWith(extra[1]+'.'))){const values=extra[2].trim().split(/\s+/).filter(v=>/^\d+:\d+$/.test(v));ratio.enum=[...new Set([...(ratio.enum||[]),...values])];}if(candidate.encoding==='multipart'&&raw.properties.file)raw.properties.file={...raw.properties.file,type:'string',format:'binary',maxLength:35*1024*1024};const parameters=safeParameterSchema(raw);const capability={model,operation:candidate.operation,modality:type,adapterId:connection.compatibilityMode,path:candidate.path,encoding:candidate.encoding,parameters,connectionId:connection.id||connection.connectionId,providerId:connection.providerId,providerRevision:connection.providerRevision,evidence:{sourceUrl:source.sourceUrl||'',sha256:evidenceSha,basis:spec?'OpenAPI requestBody/model声明':source.structuredFacts?'Apifox原始请求Schema':'明确端点、模型示例和参数定义'},warnings:[...warnings]};capability.id=featureHash(capability);if(!capabilities.some(c=>c.id===capability.id))capabilities.push(capability);}catch(e){pending.push({model,reason:e.message});}
  }
 }
 const all=[...capabilities],conflicts=new Set(all.filter(c=>all.some(other=>other!==c&&other.model===c.model&&other.operation===c.operation)).map(c=>c.model+'|'+c.operation));
 for(const c of all)if(conflicts.has(c.model+'|'+c.operation)){pending.push({model:c.model,reason:'同一模型操作存在冲突参数或端点定义'});capabilities.splice(capabilities.indexOf(c),1);}
 if(capabilities.length>200)throw featureError('FEATURE_DOC_LIMIT','功能能力过多，请缩小文档范围');
 if(!capabilities.length&&!pending.length)pending.push({reason:'未识别到明确模型和受支持端点，请补充结构化文档；不会按名称猜测'});
 return {capabilities,pending,warnings,sources:[{url:source.sourceUrl||'',sha256:evidenceSha}],automatic:true};
}
