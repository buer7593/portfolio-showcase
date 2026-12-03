import {createComplianceCheck,complianceSha256} from '../../src/mandrama/compliance.js';
import {HttpError} from './errors.js';

export const skillPublicationContent=(source,submission)=>({definition:source.definition,authorName:submission.authorName,license:'site-skill-reuse-v1'});
export function skillPublicationInput({source,family,submission,authority}){
  if(authority?.sourceActor!==submission.author||authority.ownerKey!==family.ownerKey||typeof authority.allowed!=='boolean'||!/^[a-f0-9]{64}$/.test(authority.revision||''))throw new HttpError(503,'skill_authority_unverified','当前技能来源权限尚未核对');
  const content=skillPublicationContent(source,submission);
  return {actor:submission.author,projectId:null,stage:'publication',subject:{type:'skill-version',id:source.id,version:String(source.version),sha256:complianceSha256(content)},content,
    permissionSnapshot:{allowed:authority.allowed&&['validated','active'].includes(source.status),scopeOwner:family.ownerKey,authorityRevision:authority.revision},
    rights:[{kind:'content',resourceId:source.id,status:submission.rightsConfirmed&&submission.allowReuse?'declared':'missing',evidenceId:'skill-submission:'+submission.id}],humanReviewRequired:true};
}
export async function currentSkillPublication(context,submission){
  const meta=context.store.database.prepare('SELECT family_id FROM agent_skill_studio_versions WHERE skill_id=?').get(submission.sourceSkillId);
  if(!meta)throw new HttpError(404,'skill_not_found','技能来源不存在或无权访问');
  const family=context.store.getStudioFamily(meta.family_id),source=context.store.getSkill(family.ownerKey,submission.sourceSkillId,{teamId:family.teamId});
  const authority=await context.toolClient.skillPublicationAuthority({owner:context.identity.owner,role:context.identity.role,sourceActor:submission.author,ownerKey:family.ownerKey});
  const input=skillPublicationInput({source,family,submission,authority}),currentCheck=createComplianceCheck(input);
  return {source,family,authority,input,currentCheck};
}
