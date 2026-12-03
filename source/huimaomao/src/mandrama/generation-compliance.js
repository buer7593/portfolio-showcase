import {createComplianceCheck,complianceSha256,assertComplianceAllowed,reviewComplianceCheck} from './compliance.js';

const fail=(statusCode,message,code='GENERATION_COMPLIANCE_INVALID')=>Object.assign(new Error(message),{statusCode,code,expose:true});
export const DEFAULT_GENERATION_RIGHTS=Object.freeze({content:'unknown',references:'unknown',realPerson:'unknown'});
export function normalizeGenerationRights(value=DEFAULT_GENERATION_RIGHTS){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='content,realPerson,references'
    ||!['original','licensed','unknown','denied'].includes(value.content)||!['authorized','unknown','denied'].includes(value.references)||!['none','present','unknown'].includes(value.realPerson))throw fail(422,'请明确选择内容来源、参考使用声明和真实人物用途');
  return {...value};
}
function imageReviewSources(request) {
  const mask = request.maskEdit;
  if (!mask) return [];
  const sources = [mask.source];
  if (mask.expansion) sources.push(mask.expansion.source);
  return sources.map(source => ({ id: source.assetId, ...source }));
}

export function projectImageComplianceInput({owner,actor,projectId,estimate,permissionSnapshot}){
  const declaration=normalizeGenerationRights(estimate.request.rightsDeclaration),content={operation:estimate.request.maskEdit?'image-mask-edit':'image-generation',request:estimate.request,binding:estimate.binding,references:estimate.references,subjectSnapshot:estimate.subjectSnapshot||null};
  const sources=[...(estimate.references||[]).map(r=>({id:r.id,version:r.assetVersionId,sha256:r.sha256})),...imageReviewSources(estimate.request).map(source => ({ id: source.id, version: source.assetVersionId, sha256: source.sha256 }))];
  const rights=[{kind:'content',resourceId:estimate.id,status:declaration.content==='denied'?'denied':['original','licensed'].includes(declaration.content)?'declared':'unverified'}];
  for(const source of sources)rights.push({kind:'source',resourceId:source.id,status:declaration.references==='denied'?'denied':declaration.references==='authorized'?'declared':'unverified'});
  if(declaration.realPerson==='present')rights.push({kind:'likeness',resourceId:estimate.id,status:'missing'});
  return {actor,projectId,stage:'generation',subject:{type:'project-image-request',id:estimate.id,version:complianceSha256(content),sha256:complianceSha256(content)},content,
    permissionSnapshot:{...permissionSnapshot,scopeOwner:owner},rights,humanReviewRequired:declaration.realPerson==='unknown'};
}

export function createGenerationComplianceRepository({requireDb,transact}){
  const decode=row=>row?{...row,input:JSON.parse(row.inputJson),check:JSON.parse(row.checkJson),review:row.reviewJson?JSON.parse(row.reviewJson):null}:null;
  return{
    init(){requireDb().exec(`CREATE TABLE IF NOT EXISTS mandrama_generation_compliance(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL,projectId TEXT NOT NULL,actor TEXT NOT NULL,subjectId TEXT NOT NULL,
      inputJson TEXT NOT NULL,checkJson TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('private','submitted','approved','rejected')),
      reviewJson TEXT,reviewInputJson TEXT,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS mandrama_generation_compliance_queue ON mandrama_generation_compliance(state,createdAt,id);
      CREATE TABLE IF NOT EXISTS mandrama_generation_review_operations(actor TEXT NOT NULL,operationId TEXT NOT NULL,argumentsSha256 TEXT NOT NULL,resultJson TEXT NOT NULL,PRIMARY KEY(actor,operationId));`);},
    get(id){return decode(requireDb().prepare('SELECT * FROM mandrama_generation_compliance WHERE id=?').get(id));},
    prepare({owner,input}){
      const check=createComplianceCheck(input),previous=this.get(check.checkId);if(previous)return previous;
      if(requireDb().prepare('SELECT count(*) AS n FROM mandrama_generation_compliance WHERE projectId=? AND actor=?').get(input.projectId,input.actor).n>=400)throw fail(409,'本项目的生成检查记录已达上限，请保留历史并归档项目');
      const at=new Date().toISOString();requireDb().prepare('INSERT INTO mandrama_generation_compliance(id,owner,projectId,actor,subjectId,inputJson,checkJson,state,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,\'private\',?,?)').run(check.checkId,owner,input.projectId,input.actor,input.subject.id,JSON.stringify(input),JSON.stringify(check),at,at);
      return this.get(check.checkId);
    },
    list(){return requireDb().prepare("SELECT id FROM mandrama_generation_compliance WHERE state IN ('submitted','approved','rejected') ORDER BY createdAt DESC,id DESC LIMIT 100").all().map(r=>this.get(r.id));},
    command({actor,operationId,id,args,change}){
      if(typeof operationId!=='string'||!/^[A-Za-z0-9._:-]{8,160}$/.test(operationId))throw fail(422,'请提供本次审核的原操作编号');
      const hash=complianceSha256({id,args});
      return transact(()=>{
        const old=requireDb().prepare('SELECT argumentsSha256,resultJson FROM mandrama_generation_review_operations WHERE actor=? AND operationId=?').get(actor,operationId);
        if(old){if(old.argumentsSha256!==hash)throw fail(409,'原操作编号不能用于不同的审核参数');return {...JSON.parse(old.resultJson),reused:true};}
        const row=this.get(id);if(!row)throw fail(404,'检查不存在或无权访问');const result=change(row),at=new Date().toISOString();
        requireDb().prepare('UPDATE mandrama_generation_compliance SET state=?,reviewJson=?,reviewInputJson=?,updatedAt=? WHERE id=?').run(result.state,result.review?JSON.stringify(result.review):row.reviewJson,result.reviewInput?JSON.stringify(result.reviewInput):row.reviewInputJson,at,id);
        const receipt={id,state:result.state,operationId,actor,...(result.review?{review:result.review}:{})};
        requireDb().prepare('INSERT INTO mandrama_generation_review_operations(actor,operationId,argumentsSha256,resultJson) VALUES(?,?,?,?)').run(actor,operationId,hash,JSON.stringify(receipt));return receipt;
      });
    },
    operation(actor,operationId){const saved=requireDb().prepare('SELECT resultJson FROM mandrama_generation_review_operations WHERE actor=? AND operationId=?').get(actor,operationId);if(!saved)throw fail(404,'原审核操作尚无可读回执');return JSON.parse(saved.resultJson);}
  };
}

export function createProjectGenerationCompliance({repository,authority,reviewerFor,intentExists}){
  async function fresh(row,requester){
    const permission=await authority({requester,actor:row.actor,owner:row.owner,projectId:row.projectId});
    return {...row.input,permissionSnapshot:{...permission,scopeOwner:row.owner,allowed:permission.allowed===true&&await intentExists(row)}};
  }
  async function visible(row,user,{review=false}={}){
    if(!row||row.actor!==user.username&&!(user.role==='admin'&&row.state!=='private'))throw fail(404,'检查不存在或无权访问');
    const input=await fresh(row,user);if(review&&user.role!=='admin')throw fail(403,'仅当前站点审核员可核对生成来源');
    const currentCheck=createComplianceCheck(input);
    const reviewer=row.review?await reviewerFor(row.review.reviewer):null,reviewerValid=!row.review||reviewer?.role==='admin'&&typeof reviewer.revision==='string'&&reviewer.revision===row.review.reviewerRevision;
    return {id:row.id,projectId:row.projectId,actor:row.actor,state:row.state,check:row.check,currentCheck,stale:row.check.checkId!==currentCheck.checkId||!reviewerValid,reviewerValid,review:row.review,...(review?{content:row.input.content}:{})};
  }
  return{
    async prepare({owner,actor,projectId,estimate,user}){
      const permissionSnapshot=await authority({requester:user,actor,owner,projectId}),input=projectImageComplianceInput({owner,actor,projectId,estimate,permissionSnapshot});
      const row=repository.prepare({owner,input});return {id:row.id,check:row.check,state:row.state};
    },
    async assertAllowed({owner,actor,projectId,estimate,user}){
      const row=repository.get(estimate.compliance?.id);if(!row||row.owner!==owner||row.projectId!==projectId||row.actor!==actor||row.subjectId!==estimate.id)throw fail(409,'此估价缺少对应的来源检查，请重新估价','GENERATION_COMPLIANCE_REQUIRED');
      const permissionSnapshot=await authority({requester:user,actor,owner,projectId}),input=projectImageComplianceInput({owner,actor,projectId,estimate,permissionSnapshot});
      let currentReviewer=row.review?await reviewerFor(row.review.reviewer):null;
      if(row.review&&(!currentReviewer||typeof currentReviewer.revision!=='string'||currentReviewer.revision!==row.review.reviewerRevision))currentReviewer=null;
      assertComplianceAllowed(row.check,input,{review:row.state==='approved'?row.review:null,currentReviewer});return row.check;
    },
    async get(id,user){return visible(repository.get(id),user);},
    async list(user){if(user.role!=='admin')throw fail(403,'仅当前站点审核员可读取来源审核队列');return Promise.all(repository.list().map(row=>visible(row,user,{review:true})));},
    async reference(id,index,user){
      const row=repository.get(id),view=await visible(row,user,{review:true});
      if(!view.currentCheck||view.currentCheck.decision==='deny'||view.stale)throw fail(404,'原参考当前不可见');
      const refs=[...row.input.content.references,...imageReviewSources(row.input.content.request)],binding=refs[index];
      if(!Number.isSafeInteger(index)||index<0||!binding)throw fail(404,'原参考当前不可见');return {owner:row.owner,projectId:row.projectId,binding};
    },
    async command(id,user,body){
      if(!body||Object.keys(body).some(k=>!['action','inputSha256','operationId','decision','note'].includes(k))||!['request-review','review'].includes(body.action))throw fail(422,'审核参数包含未支持字段');
      const row=repository.get(id);await visible(row,user,{review:body.action==='review'});
      const input=await fresh(row,user),current=createComplianceCheck(input);
      const reviewer=body.action==='review'?await reviewerFor(user.username):null;
      if(body.inputSha256!==row.check.inputSha256)throw fail(409,'审核对象已变化，请读取当前检查');
      return repository.command({actor:user.username,operationId:body.operationId,id,args:body,change:saved=>{
        if(body.action==='request-review'){
          if(saved.actor!==user.username)throw fail(404,'检查不存在或无权访问');
          if(saved.check.decision!=='review'||current.checkId!==saved.check.checkId||current.decision!=='review')throw fail(409,'当前检查不可送审，请修订来源或重新估价');
          if(saved.state==='submitted')return {state:'submitted'};
          if(saved.state!=='private')throw fail(409,'本次检查已有审核结论，请重新估价');return {state:'submitted'};
        }
        if(saved.state!=='submitted')throw fail(409,'这份检查当前不在待审核状态');
        if(!reviewer||reviewer.role!=='admin'||typeof reviewer.revision!=='string')throw fail(403,'当前账号已无来源审核权限');
        const check=body.decision==='reject'?current:saved.check,review=reviewComplianceCheck(check,input,{reviewer,decision:body.decision,note:body.note});
        return {state:body.decision==='approve'?'approved':'rejected',review:{...review,reviewerRevision:reviewer.revision},reviewInput:input};
      }});
    },
    async operation(user,id){const receipt=repository.operation(user.username,id);await visible(repository.get(receipt.id),user);return receipt;}
  };
}
