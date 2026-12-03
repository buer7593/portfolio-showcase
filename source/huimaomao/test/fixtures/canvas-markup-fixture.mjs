import assert from 'node:assert/strict';
import {startTeamFixture} from './team-workspace-server.mjs';
export async function startCanvasMarkupFixture({agent=false}={}){
  const f=await startTeamFixture({agentLocalToolsFixture:agent});
  try{
    const api=async(user,method,url,body,status=200)=>{const r=await f.api(user,method,url,body);assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
    let {team}=await api('team-owner','POST','/api/teams',{name:'C20 isolated collaboration',operationId:'markup-team'},201);
    for(const [username,role]of [['team-editor','editor'],['team-viewer','viewer']])({team}=await api('team-owner','POST','/api/teams/'+team.id+'/commands',{action:'member.add',username,role,expectedRevision:team.revision,operationId:'markup-'+role}));
    const actor='team-editor',{project}=await api(actor,'POST','/api/mandrama/projects',{title:'编组评论覆盖层本地验收',canvasMode:'free',teamId:team.id,expectedTeamRevision:team.revision,operationId:'markup-project'},201),root='/api/mandrama/projects/'+project.id;
    const result=await api(actor,'POST',root+'/canvas-operations',{expectedRevision:0,operationId:'markup-base-notes',operations:[{type:'node.add',node:{id:'draft:markup:a',kind:'text',label:'节点甲',summary:'原始甲内容',position:{x:80,y:100}}},{type:'node.add',node:{id:'draft:markup:b',kind:'text',label:'节点乙',summary:'原始乙内容',position:{x:480,y:160}}},{type:'edge.add',id:'markup-a-b',source:'draft:markup:a',target:'draft:markup:b'}]});
    return{...f,api,actor,project,team,root,baseView:result.canvasView};
  }catch(error){await f.close();throw error;}
}
