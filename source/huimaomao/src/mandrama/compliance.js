import {createHash} from 'node:crypto';

// This is a deterministic rights/privacy gate, not an AI moderation result or
// a claim that every possible content risk has been assessed. Only hosts build
// its input, after loading the subject and current authorization from storage.
export const COMPLIANCE_RULESET_VERSION='hm001-rights-privacy-1';
const SHA=/^[a-f0-9]{64}$/;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const fail=(statusCode,code,message,check)=>Object.assign(new Error(message),{statusCode,code,expose:true,...(check?{compliance:check}:{})});
function canonical(value,depth=0){
  if(depth>64)throw fail(422,'COMPLIANCE_INPUT_INVALID','检查内容层级过深');
  if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(v=>canonical(v,depth+1));
  if(plain(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k],depth+1)]));
  throw fail(422,'COMPLIANCE_INPUT_INVALID','检查输入必须是可核对的JSON快照');
}
export function complianceSha256(value){
  const text=JSON.stringify(canonical(value));
  if(Buffer.byteLength(text)>2*1024*1024)throw fail(422,'COMPLIANCE_INPUT_INVALID','检查内容超过允许大小');
  return createHash('sha256').update(text).digest('hex');
}
function strict(value,keys){if(!plain(value)||Object.keys(value).some(k=>!keys.includes(k)))throw fail(422,'COMPLIANCE_INPUT_INVALID','检查参数包含未支持字段');}
const required=value=>typeof value==='string'&&value.trim()&&value.length<=200;
const PRIVATE_REFERENCE=/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,})|BEGIN [A-Z ]*PRIVATE KEY|\bBearer\s+[A-Za-z0-9._-]{16,}|\b(?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*["']?[^\s"',;}]{8,}|[?&](?:token|key|signature|x-amz-signature|x-cos-security-token)=|file:\/\/|[A-Za-z]:\\|\/api\/(?:asset-library\/media|stored-image|video-generations)/i;
export const hasPrivatePublicationReference=text=>typeof text==='string'&&PRIVATE_REFERENCE.test(text);
function normalize(input){
  strict(input,['actor','projectId','stage','subject','content','permissionSnapshot','rights','humanReviewRequired']);
  strict(input.subject,['type','id','version','sha256']);
  if(!required(input.actor)||!(required(input.projectId)||input.projectId===null&&input.stage==='publication'&&input.subject.type==='skill-version')||!['generation','publication'].includes(input.stage)
    ||!['type','id','version'].every(k=>required(input.subject[k]))||!SHA.test(input.subject.sha256||'')
    ||!plain(input.permissionSnapshot)||!Array.isArray(input.rights)||input.rights.length>200||typeof input.humanReviewRequired!=='boolean')throw fail(422,'COMPLIANCE_INPUT_INVALID','检查缺少当前账号、项目、版本或权限快照');
  for(const right of input.rights){
    strict(right,['kind','resourceId','status','evidenceId']);
    if(!['content','source','likeness','voice'].includes(right.kind)||!required(right.resourceId)
      ||!['declared','verified','unverified','missing','denied','not_applicable'].includes(right.status)
      ||right.evidenceId!==undefined&&!required(right.evidenceId)
      ||right.status==='verified'&&!required(right.evidenceId))throw fail(422,'COMPLIANCE_INPUT_INVALID','来源或身份权利证据无效');
  }
  if(complianceSha256(input.content)!==input.subject.sha256)throw fail(409,'COMPLIANCE_SUBJECT_CHANGED','检查内容与当前不可变快照摘要不一致');
  return canonical(input);
}
function versionOf(options){const version=options.rulesetVersion??COMPLIANCE_RULESET_VERSION;if(!required(version))throw fail(422,'COMPLIANCE_INPUT_INVALID','检查规则版本无效');return version;}
function timestamp(options){const value=(options.now||(()=>new Date().toISOString()))();if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw fail(422,'COMPLIANCE_INPUT_INVALID','检查时间无效');return value;}
export function createComplianceCheck(input,options={}){
  const value=normalize(input),rulesetVersion=versionOf(options),inputSha256=complianceSha256(value),findings=[];
  const add=(code,severity,location,message)=>findings.push({code,severity,location,message,source:'rule'});
  if(value.permissionSnapshot.allowed!==true)add('SUBJECT_PERMISSION_REVOKED','deny','/permissionSnapshot','当前来源或提交者已无发布/执行权限');
  for(const [i,right]of value.rights.entries()){
    const location='/rights/'+i;
    if(right.status==='denied')add('SOURCE_RIGHTS_DENIED','deny',location,'该内容已明确没有所需使用权利，不能执行或发布');
    else if(['likeness','voice'].includes(right.kind)&&!['verified','not_applicable'].includes(right.status))add('IDENTITY_CONSENT_REQUIRED','deny',location,'真实身份或声音用途缺少可追溯的来源同意证据');
    else if(['missing','unverified'].includes(right.status)||right.status==='declared'&&right.kind!=='content')add('SOURCE_RIGHTS_REVIEW_REQUIRED','review',location,'来源使用权利尚未核实，需要当前有权限的审核员核对');
  }
  if(value.stage==='publication'){
    if(!value.rights.some(r=>r.kind==='content'&&['declared','verified'].includes(r.status)))add('PUBLICATION_RIGHTS_REQUIRED','deny','/rights','公开快照缺少作者的权利与复用许可记录');
    let visited=0;
    function scan(node,location){
      if(++visited>100000)throw fail(422,'COMPLIANCE_INPUT_INVALID','公开快照字段过多');
      if(hasPrivatePublicationReference(node))add('PUBLICATION_PRIVATE_REFERENCE','deny',location,'公开内容含疑似凭据、私有媒体地址或本机路径，请删除后建立新快照');
      else if(node&&typeof node==='object')for(const [key,child]of Object.entries(node))scan(child,location+'/'+key.replaceAll('~','~0').replaceAll('/','~1'));
    }
    scan(value.content,'/content');
  }
  if(value.humanReviewRequired)add('HUMAN_REVIEW_REQUIRED','review','/subject','这份快照需要当前有权限的人工审核，尚未发布或派发');
  const decision=findings.some(f=>f.severity==='deny')?'deny':findings.some(f=>f.severity==='review')?'review':'allow';
  return {checkId:'compliance-'+complianceSha256({rulesetVersion,inputSha256}).slice(0,40),rulesetVersion,inputSha256,subjectSha256:value.subject.sha256,decision,findings,checkedAt:timestamp(options),assessmentSource:'deterministic_rules',modelReviewPerformed:false};
}
export function assertComplianceCurrent(check,input,options={}){
  const current=createComplianceCheck(input,options);
  // Compare the derived result as well as its binding. A supplied 'allow' or
  // edited finding cannot turn a saved review/deny check into an execution.
  if(!check||['checkId','rulesetVersion','inputSha256','subjectSha256','decision','assessmentSource','modelReviewPerformed'].some(k=>check[k]!==current[k])
    ||complianceSha256(check.findings)!==complianceSha256(current.findings))throw fail(409,'COMPLIANCE_CHECK_STALE','内容、规则或权限已变化，请重新送审当前快照',current);
  return current;
}
export function reviewComplianceCheck(check,input,{reviewer,decision,note,...options}={}){
  if(!reviewer||!required(reviewer.username)||reviewer.role!=='admin')throw fail(403,'COMPLIANCE_REVIEW_FORBIDDEN','仅当前有审核权限的站点管理员可审核');
  if(!['approve','reject'].includes(decision)||typeof note!=='string'||!note.trim()||note.length>1000)throw fail(422,'COMPLIANCE_REVIEW_INVALID','请选择审核决定并填写审核意见');
  const current=assertComplianceCurrent(check,input,options);
  if(decision==='approve'&&current.decision==='deny')throw fail(422,'COMPLIANCE_DENIED','该快照的拒绝项不能通过人工意见放行',current);
  return {checkId:current.checkId,rulesetVersion:current.rulesetVersion,inputSha256:current.inputSha256,subjectSha256:current.subjectSha256,decision,reviewer:reviewer.username,note:note.trim(),reviewedAt:timestamp(options),assessmentSource:'human'};
}
export function assertComplianceAllowed(check,input,{review,currentReviewer,...options}={}){
  const current=assertComplianceCurrent(check,input,options);
  if(current.decision==='deny')throw fail(422,'COMPLIANCE_DENIED','当前快照存在拒绝项，未执行或发布',current);
  if(current.decision==='review'){
    if(!review||review.decision!=='approve'||!currentReviewer||currentReviewer.role!=='admin'||review.reviewer!==currentReviewer.username
      ||['checkId','rulesetVersion','inputSha256','subjectSha256'].some(k=>review[k]!==current[k])||review.assessmentSource!=='human')throw fail(409,'COMPLIANCE_REVIEW_REQUIRED','当前快照尚未经有权限的审核员核对，未执行或发布',current);
  }
  return current;
}
