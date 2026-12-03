import { loadModelRelayDocument, resolvePublicDocumentTarget, readLimitedResponseBytes, createPinnedPublicProxyDispatcher, validateDocumentProxyUrl } from "./model-relay-document-source.js";
import { fetch as undiciFetch } from "undici";
import { isIP } from "node:net";
import { MODEL_RELAY_ADAPTER_CATALOG } from "./model-relay-protocols.js";

export const MODEL_OPERATIONS = Object.freeze({llm:["text_generation"],image:["image_generation","image_edit"],video:["video_generation"],audio:["speech_synthesis","speech_recognition"]});
const ALL_OPERATIONS = Object.values(MODEL_OPERATIONS).flat();
const TYPES = {text:"llm",llm:"llm",image:"image",video:"video",audio:"audio"};
export const GRSAI_MODELS_DOCUMENT = "https://example.invalid/models";
const GRSAI_ORIGINS = new Set(["https://grsai.dakka.com.cn"]);
const CATEGORY = {chat:"llm",image:"image",video:"video",audio:"audio"};
const TAGS = {"text":"text_generation","vision":"text_generation","omni":"text_generation","text to image":"image_generation","image to image":"image_edit","text to video":"video_generation","image to video":"video_generation","video to video":"video_generation"};
const REFERENCE_MODELS = new Set(["gemini-nano-banana-2.1","gemini-nano-banana-2.1-ext"]);

const fact = (field,value,source,location,extra={}) => ({field,value,source,location,...extra});
function decision(evidence) {
  const values = [...new Set(evidence.map(item=>item.value))];
  return {status:values.length>1?"conflict":values.length?"confirmed":"pending",value:values.length===1?values[0]:null,evidence};
}

/** Supported explicit fields only. Neither IDs, descriptions, owners nor input modalities imply output/operations. */
export function directoryModelFacts(row, connection, index=0) {
  const result=[], unsupported=[];
  const source="account_model_metadata", location=`models[${index}]`;
  const add=(field,value,key)=>result.push(fact(field,value,source,`${location}.${key}`));
  if (Object.hasOwn(MODEL_OPERATIONS,row?.modality)) add("modality",row.modality,"modality");
  else if(row?.modality!=null)unsupported.push("modality");
  // Explicit relay extension: operation IDs use the application's closed enum.
  for(const key of ["operations","supported_operations"]){
    if(!Array.isArray(row?.[key]))continue;
    for(const op of row[key].slice(0,50)){
      if(ALL_OPERATIONS.includes(op))add(`operations.${op}`,true,key);
      else unsupported.push(key);
    }
  }
  if(row?.supported_operations && typeof row.supported_operations === "object" && !Array.isArray(row.supported_operations)){
    for(const [op,value] of Object.entries(row.supported_operations).slice(0,50)){
      if(ALL_OPERATIONS.includes(op)&&typeof value==="boolean")add(`operations.${op}`,value,`supported_operations.${op}`);
      else unsupported.push("supported_operations");
    }
  }
  // OpenRouter exposes output modalities separately from input modalities.
  if(Array.isArray(row?.architecture?.output_modalities))for(const type of row.architecture.output_modalities.slice(0,8)){
    if(Object.hasOwn(TYPES,type))add("modality",TYPES[type],"architecture.output_modalities");
    else unsupported.push("architecture.output_modalities");
  }
  if(connection.compatibilityMode==="apimart"){
    const modality=Object.hasOwn(CATEGORY,row?.category)?CATEGORY[row.category]:null;
    if(modality){
      result.push(fact("modality",modality,"apimart_model_category",`${location}.category`));
      for(const tag of (Array.isArray(row.capability_tags)?row.capability_tags:[]).slice(0,50)){
        const op=typeof tag==="string"?TAGS[tag.toLowerCase()]:null;
        if(MODEL_OPERATIONS[modality].includes(op))result.push(fact(`operations.${op}`,true,"apimart_model_category",`${location}.capability_tags`));
      }
    }
    if(row?.category==="image"&&REFERENCE_MODELS.has(row?.id))for(const op of ["image_generation","image_edit"]){
      result.push(fact("modality","image","apimart_documented_image_profile","model profile",{sourceUrl:"https://apimart.ai/zh/model/nano-banana-2-1"}));
      result.push(fact(`operations.${op}`,true,"apimart_documented_image_profile","reference image support",{sourceUrl:"https://apimart.ai/zh/model/nano-banana-2-1"}));
    }
  }
  return {facts:result,unsupported};
}

export function identifyModelFields(row, connection, {index=0,documentFacts=[],documentStatus="not_available"}={}) {
  const {facts,unsupported}=directoryModelFacts(row,connection,index);
  const name=String(row.id||row.name||"").replace(/^models\//,"");
  for(const model of Array.isArray(connection.models)?connection.models:[]){
    if(model.upstreamModel!==name||!MODEL_OPERATIONS[model.modality])continue;
    facts.push(fact("modality",model.modality,"existing_model_metadata","saved.models.modality"));
    for(const op of Array.isArray(model.operations)?model.operations:[])if(MODEL_OPERATIONS[model.modality].includes(op))facts.push(fact(`operations.${op}`,true,"existing_model_metadata","saved.models.operations"));
  }
  facts.push(...documentFacts.filter(item=>item.modelId===name));
  const modality=decision(facts.filter(item=>item.field==="modality"));
  const operations=Object.fromEntries(ALL_OPERATIONS.map(op=>[op,decision(facts.filter(item=>item.field===`operations.${op}`))]));
  const relevant=MODEL_OPERATIONS[modality.value]||ALL_OPERATIONS;
  const adapterId=modality.value==="llm"?"openai":connection.compatibilityMode;
  const adapter=MODEL_RELAY_ADAPTER_CATALOG[adapterId]?.[modality.value];
  if(modality.value&&!adapter)unsupported.push(`adapter:${adapterId}:${modality.value}`);
  for(const op of relevant)if(operations[op].value===true&&!adapter?.includes(op))unsupported.push(`adapter:${adapterId}:${op}`);
  const incompatibleOperations=modality.value?ALL_OPERATIONS.filter(op=>!relevant.includes(op)&&operations[op].value===true):[];
  for(const op of incompatibleOperations)unsupported.push(`operation_type_mismatch:${op}`);
  const fields=[modality,...relevant.map(op=>operations[op])];
  return {version:1,context:{baseUrl:connection.baseUrl,compatibilityMode:connection.compatibilityMode,upstreamModel:name},modality,operations,unsupported:[...new Set(unsupported)],documentStatus,
    status:incompatibleOperations.length||fields.some(f=>f.status==="conflict")?"conflict":unsupported.length?"unsupported":fields.some(f=>f.status==="pending")?"pending":"confirmed"};
}

function boundedTree(value, visit, location="$", budget={nodes:0}, depth=0){
  if(depth>24||++budget.nodes>30000)throw new Error("MODEL_EVIDENCE_DOCUMENT_STRUCTURE_LIMIT");
  visit(value,location);
  if(value&&typeof value==="object")for(const [key,child] of Object.entries(value))boundedTree(child,visit,`${location}.${key}`,budget,depth+1);
}

/** Decode JSON data only, never evaluate the enclosing web scripts. Fixed-source format adapter. */
export function extractGrsaiModelFacts({content,sourceUrl,sha256}){
  if(sourceUrl!==GRSAI_MODELS_DOCUMENT||Buffer.byteLength(content)>512*1024)throw new Error("MODEL_EVIDENCE_DOCUMENT_SOURCE");
  const facts=[];
  for(const match of content.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)){
    const stream=JSON.parse(match[1]);
    for(const line of stream.split("\n")){
      const colon=line.indexOf(":"),json=line.slice(colon+1);
      if(colon<0||!/[\[{]/.test(json[0]||" "))continue;
      let value;try{value=JSON.parse(json);}catch{continue;}
      boundedTree(value,(item,location)=>{
        if(!item||typeof item!=="object"||!Array.isArray(item.models))return;
        for(const [index,model] of item.models.slice(0,500).entries()){
          if(typeof model?.name!=="string"||model.name.length>300||!Object.hasOwn(TYPES,model.type))continue;
          facts.push(fact("modality",TYPES[model.type],"grsai_official_model_catalog",`${location}.models[${index}].type`,{modelId:model.name,sourceUrl,sha256,quote:`type=${model.type}`}));
        }
      });
    }
  }
  if(!facts.length)throw new Error("MODEL_EVIDENCE_DOCUMENT_FORMAT_CHANGED");
  return facts;
}

export function supportsGrsaiDocument(connection){
  try{return GRSAI_ORIGINS.has(new URL(connection.baseUrl).origin)&&["async_task","openai"].includes(connection.compatibilityMode);}catch{return false;}
}


const OFFICIAL_DOH_ENDPOINTS = Object.freeze([
  "https://1.1.1.1/dns-query?name=grsai.com&type=A",
  "https://8.8.8.8/resolve?name=grsai.com&type=A"
]);
function officialNetworkError(code) { return Object.assign(new Error(code), { code }); }
const dnsName = value => String(value || "").toLowerCase().replace(/\.$/, "");

/** Private backend composition; never accepts a source, resolver or proxy from a request. */
export function createOfficialDocumentNetwork({ proxyUrl, fetchDoh = undiciFetch, now = Date.now,
  dispatcherFactory = createPinnedPublicProxyDispatcher, dnsTimeoutMs = 6000 } = {}) {
  const proxy = validateDocumentProxyUrl(proxyUrl);
  const timeout = Math.min(6000, Math.max(1, Number(dnsTimeoutMs) || 6000));
  let cached = null, expires = 0, pending = null;
  const createDispatcher = target => {
    if (![GRSAI_MODELS_DOCUMENT, ...OFFICIAL_DOH_ENDPOINTS].includes(target?.url)) throw officialNetworkError("MODEL_RELAY_DOCUMENT_DOH_SOURCE");
    return dispatcherFactory(target, proxy);
  };
  async function query(endpoint, signal) {
    const target = await resolvePublicDocumentTarget(endpoint), dispatcher = createDispatcher(target);
    let response, consumed = false;
    try {
      response = await fetchDoh(endpoint, { method: "GET", redirect: "error", dispatcher,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]), headers: { Accept: "application/dns-json" } });
      const type = String(response?.headers?.get?.("content-type") || "").split(";", 1)[0].trim().toLowerCase();
      if (!response?.ok || response.redirected || !["application/json", "application/dns-json"].includes(type)) throw officialNetworkError("MODEL_RELAY_DOCUMENT_DOH_HTTP");
      const bytes = await readLimitedResponseBytes(response, 32 * 1024, () => officialNetworkError("MODEL_RELAY_DOCUMENT_DOH_SIZE"));
      consumed = true;
      const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (body?.Status !== 0 || body.TC === true || !Array.isArray(body.Question) || body.Question.length !== 1
          || dnsName(body.Question[0]?.name) !== "grsai.com" || body.Question[0]?.type !== 1
          || !Array.isArray(body.Answer) || !body.Answer.length || body.Answer.length > 16
          || body.Answer.some(record => record?.type !== 1 || dnsName(record.name) !== "grsai.com"
            || isIP(record.data) !== 4 || !Number.isInteger(record.TTL) || record.TTL < 0 || record.TTL > 86400)) {
        throw officialNetworkError("MODEL_RELAY_DOCUMENT_DOH_RESPONSE");
      }
      const verified = await resolvePublicDocumentTarget(GRSAI_MODELS_DOCUMENT, {
        lookup: async () => body.Answer.map(record => ({ address: record.data, family: 4 }))
      });
      const addresses = [...new Set(verified.addresses.map(entry => entry.address))].sort().map(address => ({ address, family: 4 }));
      return { addresses, ttl: Math.min(300, ...body.Answer.map(record => record.TTL)) };
    } finally {
      if (!consumed) await response?.body?.cancel?.().catch?.(() => {});
      await dispatcher?.close?.();
    }
  }
  return Object.freeze({
    timeoutMs: 12000,
    dispatcherFactory: createDispatcher,
    async lookup(hostname) {
      if (hostname !== "grsai.com") throw officialNetworkError("MODEL_RELAY_DOCUMENT_DOH_SOURCE");
      if (cached && now() < expires) return cached.map(entry => ({ ...entry }));
      if (!pending) pending = (async () => {
        const controller = new AbortController();
        try {
          const answers = await Promise.all(OFFICIAL_DOH_ENDPOINTS.map(endpoint => query(endpoint, controller.signal)));
          if (JSON.stringify(answers[0].addresses) !== JSON.stringify(answers[1].addresses)) throw officialNetworkError("MODEL_RELAY_DOCUMENT_DOH_CONFLICT");
          cached = answers[0].addresses; expires = now() + Math.min(...answers.map(answer => answer.ttl)) * 1000;
          return cached;
        } finally { controller.abort(); }
      })();
      const request = pending;
      try { return (await request).map(entry => ({ ...entry })); } finally { if (pending === request) pending = null; }
    }
  });
}

export function createModelRelayPreviewDiscoveryOptions(connection, readEvidence) {
  return { readEvidence, ...(supportsGrsaiDocument(connection) ? { timeoutMs: 15000 } : {}) };
}

/** The cache contains only public, credential-free facts; failed reads are briefly cached as well. */
export function createOfficialModelEvidenceReader({loadDocument=loadModelRelayDocument,now=Date.now,documentOptions={},proxyUrl="",fetchDoh=undiciFetch,dispatcherFactory=createPinnedPublicProxyDispatcher}={}){
  let cached=null,expires=0,pending=null,network=null;
  return async connection=>{
    if(!supportsGrsaiDocument(connection))return {facts:[],status:"not_available"};
    if(cached&&now()<expires)return cached;
    if(pending)return pending;
    pending=(async()=>{
      try{
        if(proxyUrl && !network)network=createOfficialDocumentNetwork({proxyUrl,fetchDoh,now,dispatcherFactory});
        const doc=await loadDocument({type:"url",url:GRSAI_MODELS_DOCUMENT},{...documentOptions,...(network||{}),timeoutMs:network?12000:6000,maxRedirects:0,extractStructuredFacts:extractGrsaiModelFacts});
        const facts=doc.structuredFacts;
        if(!Array.isArray(facts)||!facts.length)throw new Error("MODEL_EVIDENCE_DOCUMENT_FORMAT_CHANGED");
        cached={facts,status:"verified"};expires=now()+300000;
      }catch{
        cached={facts:[],status:"unavailable"};expires=now()+15000;
      }
      return cached;
    })();
    try{return await pending;}finally{pending=null;}
  };
}
export const readOfficialModelEvidence=createOfficialModelEvidenceReader();

/** Resolve a preview's credential/evidence under server ownership and revision checks. */
export async function resolveModelPreviewConnection(body,store){
  const connection={...body.connection,models:[],capabilities:{},modelMap:{}};
  // Server ignores all client-supplied identification, metadata, and document facts.
  delete connection.identification;delete connection.documentFacts;
  let trustedExistingConnection=false;
  const fail=(statusCode,message)=>{throw Object.assign(new Error(message),{statusCode,expose:true});};
  if(body.providerId && Number(body.expectedRevision)>0){
    const provider=(await store.listBundle()).providers.find(item=>item.id===body.providerId);
    if(!provider||Number(body.expectedRevision)!==provider.revision)fail(409,"配置已变化，请刷新后重新获取模型");
    const saved=await store.resolveConnectionRevision(provider.id,provider.revision,connection.id);
    const sameSource=saved&&saved.baseUrl===connection.baseUrl&&saved.compatibilityMode===connection.compatibilityMode;
    if(!sameSource&&!String(connection.apiKey||"").trim())fail(400,"修改地址或协议后，请明确填写该站点的密钥再获取模型");
    if(sameSource&&!String(connection.apiKey||"").trim()){
      connection.apiKey=saved.apiKey;connection.models=structuredClone(saved.models||[]);
      trustedExistingConnection=provider.id==="cliproxy";
    }
  }
  if(!String(connection.apiKey||"").trim())fail(400,"请填写 API Key 后获取模型，或选择人工添加");
  return {connection,trustedExistingConnection};
}
