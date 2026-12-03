import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createMandramaStore} from '../mandrama-store.js';
import {startCanvasMarkupFixture} from './fixtures/canvas-markup-fixture.mjs';
import {layoutCanvasGroups,moveCanvasGroup,duplicateCanvasMarkup} from '../src/mandrama-canvas/canvas-markup.js';
import {layoutFreeFlowNodes} from '../src/mandrama-canvas/free-flow-layout.js';
import {ToolRegistry} from '../agent-service/src/tool-registry.js';
import {verifyToolResult} from '../agent-service/src/result-validator.js';
import {hashCanonicalJson as hash} from '../agent-service/src/security.js';
const mark=(type,id,markup={})=>({id:'draft:'+id,type,position:{x:20,y:40},data:{userCreated:true,label:id,presentation:{summary:type+' actual content'},markup}});

test('C20 group movement and automatic layout preserve internal offsets, edge endpoints and annotations',()=>{
  const a={...mark('text','a'),position:{x:50,y:80}},b={...mark('text','b'),position:{x:390,y:140}},group=mark('group','group',{memberIds:[a.id,b.id],width:730,height:360}),overlay=mark('overlay','overlay',{width:120,height:80}),nodes=[a,b,group,overlay],edges=[{id:'ab',source:a.id,target:b.id}];
  const moved=moveCanvasGroup(nodes,group.id,{x:120,y:240});assert.deepEqual(moved[0].position,{x:150,y:280});assert.deepEqual(moved[1].position,{x:490,y:340});assert.deepEqual(moved[3],overlay);
  const arranged=layoutCanvasGroups(nodes,edges,layoutFreeFlowNodes),byId=new Map(arranged.map(n=>[n.id,n]));assert.equal(byId.get(b.id).position.x-byId.get(a.id).position.x,340);assert.equal(byId.get(b.id).position.y-byId.get(a.id).position.y,60);assert.deepEqual(edges,[{id:'ab',source:a.id,target:b.id}]);assert.equal(nodes[0].position.x,50);
  let serial=0;const source=nodes.map(n=>n.id===a.id?{...n,data:{...n.data,entityRef:{entityType:'shot',entityId:'old-shot'},workflow:{instanceId:'old',state:'completed',result:'old output',assetIds:['old'],runId:'old-run',role:'output'}}}:n),copied=duplicateCanvasMarkup(source,edges,group.id,()=>String(++serial));assert.equal(copied.nodes.length,nodes.length+3);assert.equal(copied.edges.length,2);const copy=copied.nodes.find(n=>n.id===copied.selectedId);assert.ok(copy.data.markup.memberIds.every(id=>!nodes.some(n=>n.id===id)));const workflowNode=copied.nodes.find(n=>copy.data.markup.memberIds.includes(n.id)&&n.data.workflow),workflow=workflowNode.data.workflow;assert.equal(workflowNode.data.entityRef,undefined);assert.equal(workflowNode.data.status,'draft');assert.equal(workflow.state,'draft');assert.deepEqual(workflow.assetIds,[]);assert.equal(workflow.runId,'');assert.notEqual(workflow.instanceId,'old');assert.equal(source[0].data.workflow.state,'completed');
});

test('C20 store stamps comment identity and atomically rejects foreign edits, malformed groups and old snapshots',async t=>{
  const store=createMandramaStore({dbPath:':memory:'});await store.init();t.after(()=>store.close());const owner='team:fixture',project=await store.create(owner,{canvasMode:'free',title:'Canonical authors'});
  const a=mark('text','a'),b=mark('text','b'),base=await store.saveCanvasView(owner,project.id,{freeNodes:[a,b]},{expectedRevision:0,actor:'editor'}),comment=mark('comment','comment',{targetNodeId:a.id,author:'forged',createdAt:'1999-01-01T00:00:00Z'}),group=mark('group','g',{memberIds:[a.id,b.id],width:700,height:400});
  const saved=await store.saveCanvasView(owner,project.id,{...base.view,freeNodes:[a,b,comment,group]},{expectedRevision:1,actor:'editor'}),canonical=saved.view.freeNodes.find(n=>n.type==='comment');assert.equal(canonical.data.markup.author,'editor');assert.notEqual(canonical.data.markup.createdAt,'1999-01-01T00:00:00Z');
  for(const freeNodes of [saved.view.freeNodes.filter(n=>n.type!=='comment'),saved.view.freeNodes.map(n=>n.type==='comment'?{...n,data:{...n.data,label:'other editor rewrite'}}:n)])await assert.rejects(store.saveCanvasView(owner,project.id,{...saved.view,freeNodes},{expectedRevision:2,actor:'another'}),{statusCode:403});
  await assert.rejects(store.resetCanvasView(owner,project.id,{expectedRevision:2,actor:'another'}),{statusCode:403});await assert.rejects(store.restoreCanvasView(owner,project.id,{expectedRevision:2,targetRevision:1,operationId:'restore-other-comments'},{actor:'another'}),{statusCode:403});
  await assert.rejects(store.saveCanvasView(owner,project.id,{...saved.view,freeNodes:[...saved.view.freeNodes,mark('group','bad',{memberIds:[group.id,a.id]})]},{expectedRevision:2,actor:'editor'}),{statusCode:422});assert.equal(await store.readCanvasRevision(owner,project.id),2);assert.equal((await store.readCanvasHistory(owner,project.id)).records.length,2);
  const forged=structuredClone(saved.view);forged.freeNodes.find(n=>n.type==='comment').data.markup.author='spoofed';const preserved=await store.saveCanvasView(owner,project.id,forged,{expectedRevision:2,actor:'another'});assert.equal(preserved.view.freeNodes.find(n=>n.type==='comment').data.markup.author,'editor');
  assert.deepEqual(await store.findById(owner,project.id),project);
});

test('C20 authenticated collaboration retains authors and history across roles, group moves and source-node removal',async t=>{
  const f=await startCanvasMarkupFixture();t.after(()=>f.close());const {api,actor,root}=f;
  const first=await api(actor,'GET',root+'/canvas-view');assert.equal(first.currentActor,actor);const base=first.canvasView;
  const newNodes=[...base.view.freeNodes,mark('group','group',{memberIds:['draft:markup:a','draft:markup:b'],width:850,height:420}),mark('overlay','overlay',{width:450,height:300,color:'blue'}),mark('comment','comment',{targetNodeId:'draft:markup:a',author:'team-owner'})],request={expectedRevision:base.revision,view:{...base.view,freeNodes:newNodes}};
  await api('team-viewer','PUT',root+'/canvas-view',request,403);await api('team-outsider','GET',root+'/canvas-view',undefined,404);
  let {canvasView}=await api(actor,'PUT',root+'/canvas-view',request);const comment=canvasView.view.freeNodes.find(n=>n.type==='comment');assert.equal(comment.data.markup.author,actor);assert.equal(comment.data.markup.targetNodeId,'draft:markup:a');
  await api('team-owner','PUT',root+'/canvas-view',{expectedRevision:canvasView.revision,view:{...canvasView.view,freeNodes:canvasView.view.freeNodes.filter(n=>n.type!=='comment')}},403);
  await api('team-owner','POST',root+'/canvas-operations',{expectedRevision:canvasView.revision,operationId:'foreign-comment-edit',operations:[{type:'node.update',id:comment.id,fields:{summary:'not the author'}}]},403);
  const before=structuredClone(canvasView),moveBody={expectedRevision:canvasView.revision,operationId:'markup-group-move',operations:[{type:'node.update',id:'draft:group',fields:{position:{x:120,y:140}}}]};
  const moved=await api('team-owner','POST',root+'/canvas-operations',moveBody);canvasView=moved.canvasView;const n=id=>canvasView.view.freeNodes.find(n=>n.id===id);
  assert.deepEqual(n('draft:markup:a').position,{x:180,y:200});assert.deepEqual(n('draft:markup:b').position,{x:580,y:260});assert.deepEqual(canvasView.view.freeEdges,before.view.freeEdges);assert.equal(n(comment.id).data.markup.author,actor);
  assert.equal((await api('team-owner','POST',root+'/canvas-operations',moveBody)).receipt.reused,true);await api(actor,'POST',root+'/canvas-operations',moveBody,403);
  const restored=await api('team-owner','POST',root+'/canvas-restore',{expectedRevision:canvasView.revision,targetRevision:before.revision,operationId:'restore-group-position'});canvasView=restored.canvasView;assert.deepEqual(canvasView.view.freeNodes.find(n=>n.id==='draft:markup:a').position,{x:80,y:100});
  const removed=await api(actor,'POST',root+'/canvas-operations',{expectedRevision:canvasView.revision,operationId:'remove-commented-node',operations:[{type:'node.remove',id:'draft:markup:a'}]});assert.equal(removed.canvasView.view.freeNodes.some(n=>n.type==='group'),false);assert.equal(removed.canvasView.view.freeNodes.find(n=>n.id===comment.id).data.markup.targetNodeId,'draft:markup:a');
  const beforeProject=(await api(actor,'GET',root)).project;assert.deepEqual(beforeProject,f.project);
  let {team}=await api('team-owner','GET','/api/teams/'+f.team.id);await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.remove',username:actor,expectedRevision:team.revision,operationId:'revoke-markup-editor'});await api(actor,'GET',root+'/canvas-view',undefined,404);
  const out='output/verification/hm001-canvas-markup';await mkdir(out,{recursive:true});await writeFile(out+'/http-report.json',JSON.stringify({ok:true,layer:'ISOLATED_AUTHENTICATED_CANVAS',before,moved,restored,removed,canonicalComment:comment,businessProjectUnchanged:true,realProviderCalls:0,paidCalls:0},null,2)+'\n');
});

test('C20 signed Agent uses actual comment author, groups and overlay data after exact approval',async t=>{
  const f=await startCanvasMarkupFixture({agent:true});t.after(()=>f.close());const owner=f.actor,projectId=f.project.id,registry=new ToolRegistry(),args={projectId,expectedRevision:f.baseView.revision,operations:[{type:'node.add',node:{id:'draft:agent-group',kind:'group',label:'Agent组',position:{x:40,y:50},markup:{memberIds:['draft:markup:a','draft:markup:b'],width:850,height:400}}},{type:'node.add',node:{id:'draft:agent-comment',kind:'comment',label:'Agent批准评论',summary:'实际本人评论',position:{x:100,y:420},markup:{targetNodeId:'draft:markup:a'}}},{type:'node.add',node:{id:'draft:agent-overlay',kind:'overlay',label:'Agent覆盖层',position:{x:40,y:50},markup:{width:500,height:300,color:'rose'}}}]};
  await assert.rejects(f.client.execute({owner,role:'user',toolId:'mandrama.canvas.update',argumentsValue:args,idempotencyKey:randomUUID()}),{code:'AGENT_APPROVAL_REQUIRED'});
  args.operations.push({type:'node.update',id:'draft:agent-overlay',fields:{markup:{width:600}}},{type:'node.add',node:{id:'draft:temporary-comment',kind:'comment',label:'同批撤回',summary:'不应作为最终评论保存',position:{x:0,y:0}}},{type:'node.remove',id:'draft:temporary-comment'});
  const {store,engine}=f.agentContext.service;engine.notify=()=>{};engine.notifyBot=()=>{};
  const conversation=store.createConversation({owner,title:'编组标注本人确认',projectId,projectVersion:'v1'}),run=store.createRun({owner,conversationId:conversation.id,projectId,projectVersion:'v1',goal:'在当前画布编组并添加评论和覆盖层',idempotencyKey:'markup-agent-run',maxSteps:8,maxToolCalls:12,deadlineAt:new Date(Date.now()+300000).toISOString()});
  store.transitionRun({owner,runId:run.id,from:['queued'],to:'planning'});store.replaceRunSteps({owner,runId:run.id,modelName:'isolated',modelMode:'no-model-call',steps:[{title:'本人确认标注',toolName:'mandrama.canvas.update',toolVersion:'1',arguments:args}]});store.transitionRun({owner,runId:run.id,from:['planning'],to:'running'});
  const context={owner,role:'user',run:store.getRun(owner,run.id),step:store.getRun(owner,run.id).steps[0]};assert.equal(await engine.executeStep(context),true);const approval=store.getRun(owner,run.id).approvals[0];assert.deepEqual(approval.impact.arguments.operations,args.operations);store.decideApproval({owner,approvalId:approval.id,parametersHash:approval.parametersHash,decision:'approve'});store.transitionRun({owner,runId:run.id,from:['awaiting_confirmation'],to:'running'});assert.equal(await engine.executeStep({...context,run:store.getRun(owner,run.id)}),false);
  const completed=store.getRun(owner,run.id).steps[0],result=completed.actualState.result;assert.equal(completed.actualState.verification.generated,false);assert.equal(result.canvasView.view.freeNodes.find(n=>n.type==='comment').data.markup.author,owner);
  assert.equal(result.canvasView.view.freeNodes.some(n=>n.id==='draft:temporary-comment'),false);assert.equal(result.canvasView.view.freeNodes.find(n=>n.type==='overlay').data.markup.width,600);assert.ok(registry.selectForGoal('编组并添加评论和覆盖层','user',15,null,projectId).some(t=>t.name==='mandrama.canvas.update'));
  const corrupt=structuredClone(result);corrupt.canvasView.view.freeNodes.find(n=>n.type==='comment').data.markup.author='forged';assert.throws(()=>verifyToolResult({owner,tool:registry.get('mandrama.canvas.update'),argumentsValue:args,response:{ok:true,result:corrupt}}),{code:'canvas_markup_unverified'});
  const out='output/verification/hm001-canvas-markup';await mkdir(out,{recursive:true});await writeFile(out+'/agent-report.json',JSON.stringify({ok:true,layer:'ISOLATED_SIGNED_AGENT_RUN',approval,completed,realProviderCalls:0,paidCalls:0},null,2)+'\n');
});
