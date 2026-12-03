import test from 'node:test';
import assert from 'node:assert/strict';
import {ToolRegistry} from '../src/tool-registry.js';

const stages=['mandrama.content.import','mandrama.series.update','mandrama.episode.update',
 'mandrama.episode.approve','mandrama.assets.link','mandrama.storyboard.update'];

test('ordinary complete-film goals retain all stages and requested connector within fifteen tools',()=>{
 const registry=new ToolRegistry(),goal='制作原创雨夜修灯三镜短片，每镜3秒，先通过只读连接器核对素材说明，再完成成片';
 const expected=['mandrama.context.get','mandrama.content.import','mandrama.episode.approve',
  'mandrama.assets.link','mandrama.storyboard.update','mandrama.video.capabilities',
  'mandrama.video.estimate','mandrama.video.submit','mandrama.video.select',
  'mandrama.delivery.render','mandrama.delivery.status','mcp.list','mcp.call'];
 const selected=registry.selectForGoal(goal,'user',15,null,'project-a');
 assert.ok(selected.length<=15);for(const id of expected)assert.ok(selected.some(t=>t.name===id),id);
 assert.deepEqual(registry.selectForGoal(goal,'user',15,['mandrama.context.get'],'project-a').map(t=>t.name),['mandrama.context.get']);
 assert.ok(!selected.some(t=>t.adminOnly||t.name==='image.generate'));
});

test('explicit stage tools stay available within the bounded project catalog',()=>{
 const registry=new ToolRegistry();
 const selected=registry.selectForGoal('创意剧本分镜工作，请使用 '+stages.join('、'),'user',15,null,'project-a');
 assert.ok(selected.length<=15);
 for(const name of stages)assert.ok(selected.some(t=>t.name===name),name);
});

test('ordinary stage requests select their write actions alongside project context',()=>{
 const registry=new ToolRegistry();
 const selected=registry.selectForGoal('导入原文，完善世界观，写入分集，审批剧本，关联角色资产并更新分镜','user',15,null,'project-a');
 for(const name of [...stages,'mandrama.context.get'])assert.ok(selected.some(t=>t.name===name),name);
});

test('tool mentions never expand a Skill allowlist, project media boundary or count limit',()=>{
 const registry=new ToolRegistry(),goal=stages.join(' ')+' image.generate';
 assert.deepEqual(registry.selectForGoal(goal,'user',15,['asset.search'],'project-a').map(t=>t.name),['asset.search']);
 assert.ok(!registry.selectForGoal(goal,'user',15,null,'project-a').some(t=>t.name==='image.generate'));
 assert.equal(registry.selectForGoal(goal,'user',2,null,'project-a').length,2);
});

test('ordinary creative requests retain the standard screenplay proposal and handoff path',()=>{
 const registry=new ToolRegistry(),selected=registry.selectForGoal('从创意生成剧本、角色场景资产和三个镜头分镜','user',15,null,'project-a');
 for(const name of ['mandrama.script.get','mandrama.script.propose','mandrama.script.apply','mandrama.script.handoff_preview','mandrama.script.handoff'])assert.ok(selected.some(t=>t.name===name),name);
});

test('existing video reference is an approved local write scoped by Skill and project',()=>{
 const registry=new ToolRegistry(),tool=registry.get('mandrama.video.reference');
 assert.equal(tool.requiresConfirmation,true);assert.equal(tool.isPaid,false);assert.equal(tool.adminOnly,false);
 assert.ok(registry.selectForGoal('引用资产库已有视频到镜头并剪辑','user',15,null,'project-a').some(t=>t.name===tool.name));
 assert.deepEqual(registry.selectForGoal('mandrama.video.reference','user',15,['asset.search'],'project-a').map(t=>t.name),['asset.search']);
 assert.throws(()=>registry.validateArguments(tool.name,{projectId:'p',episodeId:'e',shotId:'s',assetId:'a',assetSha256:'not-a-hash',expectedRevision:1}));
});
