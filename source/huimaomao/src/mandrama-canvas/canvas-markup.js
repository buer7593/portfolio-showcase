import {resetWorkflowResult} from '../../public/canvas-workflow-results.js';
export const MARKUP_TYPES=Object.freeze(['group','comment','overlay']);
export const isCanvasMarkup=node=>MARKUP_TYPES.includes(node?.type);
const finite=(n,min,max,fallback)=>Number.isFinite(Number(n))?Math.min(max,Math.max(min,Number(n))):fallback;
const COLORS=['amber','blue','green','rose'];
export function normalizeCanvasMarkup(type,value={}){
  if(!MARKUP_TYPES.includes(type))return undefined;
  value=value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  const base={width:finite(value.width,100,10000,type==='comment'?240:400),height:finite(value.height,80,10000,type==='comment'?150:260),color:COLORS.includes(value.color)?value.color:'amber'};
  if(type==='group')base.memberIds=[...new Set((Array.isArray(value.memberIds)?value.memberIds:[]).filter(id=>typeof id==='string'&&id&&id.length<=200))].slice(0,300);
  if(type==='comment')Object.assign(base,{targetNodeId:typeof value.targetNodeId==='string'?value.targetNodeId.slice(0,200):'',author:typeof value.author==='string'?value.author.slice(0,80):'',createdAt:typeof value.createdAt==='string'?value.createdAt.slice(0,40):'',updatedAt:typeof value.updatedAt==='string'?value.updatedAt.slice(0,40):''});
  return base;
}

// Group members keep absolute canvas coordinates. A group drag is one history
// action, and it never changes edge endpoints or business data.
export function moveCanvasGroup(snapshot,groupId,position){
  const group=snapshot.find(n=>n.id===groupId);if(group?.type!=='group')return snapshot;
  const dx=position.x-group.position.x,dy=position.y-group.position.y,members=new Set(group.data.markup.memberIds);
  return snapshot.map(n=>n.id===groupId?{...n,position:{...position}}:members.has(n.id)?{...n,position:{x:n.position.x+dx,y:n.position.y+dy}}:n);
}

export function pruneCanvasGroups(nodes){
  const available=new Set(nodes.filter(n=>!isCanvasMarkup(n)).map(n=>n.id));
  return nodes.map(n=>n.type==='group'?{...n,data:{...n.data,markup:{...n.data.markup,memberIds:n.data.markup.memberIds.filter(id=>available.has(id))}}}:n).filter(n=>n.type!=='group'||n.data.markup.memberIds.length>=2);
}

export function layoutCanvasGroups(nodes,edges,layout){
  const groups=nodes.filter(n=>n.type==='group'),parents=new Map(groups.flatMap(n=>n.data.markup.memberIds.map(id=>[id,n.id])));
  if(!groups.length)return layout(nodes,edges);
  const units=nodes.filter(n=>!parents.has(n.id)).map(n=>n.type==='group'?{...n,width:n.data.markup.width,height:n.data.markup.height}:n),unitEdges=edges.map(e=>({...e,source:parents.get(e.source)||e.source,target:parents.get(e.target)||e.target})).filter(e=>e.source!==e.target),arranged=new Map(layout(units,unitEdges).map(n=>[n.id,n])),original=new Map(nodes.map(n=>[n.id,n]));
  return nodes.map(n=>{const parent=parents.get(n.id);if(!parent)return{...n,position:arranged.get(n.id).position};const before=original.get(parent).position,after=arranged.get(parent).position;return{...n,position:{x:n.position.x+after.x-before.x,y:n.position.y+after.y-before.y}};});
}

export function duplicateCanvasMarkup(nodes,edges,id,makeId=()=>crypto.randomUUID()){
  const original=nodes.find(n=>n.id===id);if(!isCanvasMarkup(original))return null;
  const members=new Set(original.type==='group'?original.data.markup.memberIds:[]),items=nodes.filter(n=>n.id===id||members.has(n.id)),ids=new Map(items.map(n=>[n.id,'draft:'+n.type+':'+makeId()])),instances=new Map();
  const copies=items.map(n=>{
    const copy=structuredClone(n);copy.id=ids.get(n.id);copy.selected=n.id===id;copy.position={x:n.position.x+36,y:n.position.y+36};copy.data.label=n.data.label+' · 副本';copy.data.draftRevision=1;copy.data.status='draft';delete copy.data.entityRef;
    if(copy.data.workflow){const w=copy.data.workflow;if(!instances.has(w.instanceId))instances.set(w.instanceId,'workflow-'+makeId());copy.data.workflow=resetWorkflowResult(w,instances.get(w.instanceId),w.role==='output'?'':w.content);if(w.role==='output')copy.data.presentation={...copy.data.presentation,summary:'',previewUrl:''};}
    if(n.type==='group')copy.data.markup.memberIds=n.data.markup.memberIds.map(id=>ids.get(id));
    if(n.type==='comment')Object.assign(copy.data.markup,{author:'',createdAt:'',updatedAt:''});
    return copy;
  });
  const copiedEdges=edges.filter(e=>members.has(e.source)&&members.has(e.target)).map(e=>({...e,id:'edge:'+makeId(),source:ids.get(e.source),target:ids.get(e.target)}));
  return{nodes:[...nodes.map(n=>({...n,selected:false})),...copies],edges:[...edges,...copiedEdges],selectedId:ids.get(id)};
}

function validateMarkup(view,previous){
  if(!view)return;const ids=new Set([...view.freeNodes,...view.nodes].map(n=>n.id)),members=new Map(view.freeNodes.filter(n=>!isCanvasMarkup(n)).map(n=>[n.id,n])),assigned=new Set();
  const fail=message=>{throw Object.assign(new Error(message),{statusCode:422});};
  for(const node of view.freeNodes){
    if(node.type==='group'){
      const group=node.data.markup.memberIds;
      if(group.length<2||group.some(id=>!members.has(id)||assigned.has(id)))fail('编组需要至少两个独立草稿节点，节点不能重复编组');
      group.forEach(id=>assigned.add(id));
    }
    if(node.type==='comment'&&node.data.markup.targetNodeId&&!ids.has(node.data.markup.targetNodeId)&&!(previous?.freeNodes||[]).some(old=>old.id===node.id&&old.type==='comment'&&old.data.markup.targetNodeId===node.data.markup.targetNodeId))fail('评论目标节点不存在');
  }
}

export function stampCanvasComments(previous,next,{actor,at,trustedRestore=false}){
  validateMarkup(next,previous);
  const comments=new Map((previous?.freeNodes||[]).filter(n=>n.type==='comment').map(n=>[n.id,n])),incoming=new Map((next?.freeNodes||[]).filter(n=>n.type==='comment').map(n=>[n.id,n]));
  const fail=()=>{throw Object.assign(new Error('只能修改或移除本人发布的画布评论'),{statusCode:403});};
  const content=n=>JSON.stringify([n.data.label,n.data.presentation.summary,n.data.markup.targetNodeId]);
  for(const [id,old]of comments){const value=incoming.get(id);if((!value||content(value)!==content(old))&&old.data.markup.author!==actor)fail();}
  if(!next)return null;
  return{...next,freeNodes:next.freeNodes.map(node=>{
    if(node.type!=='comment')return node;const old=comments.get(node.id),same=old&&content(old)===content(node),metadata=old?.data.markup;
    const provenance=old?{author:metadata.author,createdAt:metadata.createdAt,updatedAt:same?metadata.updatedAt:at}:trustedRestore&&node.data.markup.author?{author:node.data.markup.author,createdAt:node.data.markup.createdAt,updatedAt:node.data.markup.updatedAt}:{author:actor,createdAt:at,updatedAt:at};
    return{...node,data:{...node.data,markup:{...node.data.markup,...provenance}}};
  })};
}
