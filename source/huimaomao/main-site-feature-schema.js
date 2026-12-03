import { createHash } from 'node:crypto';

export const FEATURE_OPERATIONS = Object.freeze({text_generation:'对话',image_generation:'生图',video_generation:'视频',speech_synthesis:'语音合成',speech_recognition:'语音识别'});
export const featureError=(code,message,statusCode=422)=>Object.assign(new Error(message),{code,statusCode,expose:true});
export const featureHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const forbidden=new Set(['proto','constructor','prototype','apikey','authorization','headers','baseurl','url','endpoint','model','tools','toolchoice','proxy','dispatcher','accesstoken','password','secret']);
export function safeParameterSchema(value,depth=0){
 if(depth>6||!value||typeof value!=='object'||Array.isArray(value))throw featureError('FEATURE_SCHEMA','参数定义无效');
 const type=value.type;if(!['object','array','string','integer','number','boolean'].includes(type))throw featureError('FEATURE_SCHEMA','参数类型不受支持');
 const out={type};
 if(value.pattern||value.oneOf||value.anyOf||value.allOf||value.$ref||value.not||value.if||value.dependentRequired||value.patternProperties||(value.format&&!['binary','uri','url'].includes(value.format)))throw featureError('FEATURE_SCHEMA','该字段约束尚需适配，不能忽略后启用');
 for(const key of ['title','description'])if(typeof value[key]==='string')out[key]=value[key].slice(0,500);
 if(value.enum){if(!Array.isArray(value.enum)||!value.enum.length||value.enum.length>100||value.enum.some(v=>v!==null&&!['string','number','boolean'].includes(typeof v)))throw featureError('FEATURE_SCHEMA','枚举无效');out.enum=[...value.enum];}
 for(const key of ['default','const'])if(Object.hasOwn(value,key)){if(value[key]!==null&&!['string','number','boolean'].includes(typeof value[key]))throw featureError('FEATURE_SCHEMA','默认值无效');out[key]=value[key];}
 for(const key of ['minimum','maximum','minLength','maxLength','maxItems','minItems'])if(Number.isFinite(value[key]))out[key]=value[key];
 if(type==='string'){out.maxLength=Math.min(out.maxLength??20000,value.format==='binary'?35*1024*1024:200000);if(value.format)out.format=value.format;}
 if(type==='array'){out.maxItems=Math.min(out.maxItems??16,50);out.items=safeParameterSchema(value.items,depth+1);}
 if(type==='object'){
  const entries=Object.entries(value.properties||{});if(entries.length>60)throw featureError('FEATURE_SCHEMA','字段过多');out.properties={};out.additionalProperties=false;
  for(const [key,schema] of entries){if(!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(key)||forbidden.has(key.replaceAll('_','').toLowerCase()))throw featureError('FEATURE_SCHEMA','字段不受支持：'+key);out.properties[key]=safeParameterSchema(schema,depth+1);}
  out.required=Array.isArray(value.required)?[...new Set(value.required)]:[];
  if(out.required.some(key=>!Object.hasOwn(out.properties,key)))throw featureError('FEATURE_SCHEMA','必填字段没有定义');
 }
 if(Object.hasOwn(out,'default'))validateFeatureInput(out,out.default,'默认值');
 return out;
}
export function validateFeatureInput(schema,input,path='输入'){
 if(input===undefined){if(Object.hasOwn(schema,'const'))input=schema.const;else if(Object.hasOwn(schema,'default'))input=schema.default;else return undefined;}
 const fail=()=>{throw featureError('FEATURE_INPUT',path+'不符合参数定义');};
 if(schema.enum&&!schema.enum.includes(input))fail();if(Object.hasOwn(schema,'const')&&input!==schema.const)fail();
 if(schema.type==='object'){
  if(!input||typeof input!=='object'||Array.isArray(input))fail();
  for(const key of Object.keys(input))if(!Object.hasOwn(schema.properties,key))throw featureError('FEATURE_INPUT','未知字段：'+key);
  const result={};for(const [key,s] of Object.entries(schema.properties)){const v=validateFeatureInput(s,input[key],key);if(schema.required.includes(key)&&(v===undefined||(typeof v==='string'&&!v.trim())))throw featureError('FEATURE_INPUT','请填写必填项：'+key);if(v!==undefined)result[key]=v;}return result;
 }
 if(schema.type==='array'){if(!Array.isArray(input)||input.length>(schema.maxItems??50)||input.length<(schema.minItems??0))fail();return input.map(v=>validateFeatureInput(schema.items,v,path));}
 if(schema.type==='string'){if(typeof input!=='string'||input.length>(schema.maxLength??20000)||input.length<(schema.minLength??0)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(input))fail();if(['uri','url'].includes(schema.format)){try{const u=new URL(input);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)fail();}catch{fail();}}}
 if(['number','integer'].includes(schema.type)&&(!Number.isFinite(input)||(schema.type==='integer'&&!Number.isInteger(input))||input<(schema.minimum??-Infinity)||input>(schema.maximum??Infinity)))fail();
 if(schema.type==='boolean'&&typeof input!=='boolean')fail();return input;
}
export function featureConnectionFingerprint(c){return featureHash({id:c.connectionId||c.id,providerId:c.providerId,revision:c.providerRevision,baseUrl:c.baseUrl,mode:c.compatibilityMode,enabled:c.enabled,key:c.apiKeyFingerprint||c.apiKeyConfigured,models:c.models});}
