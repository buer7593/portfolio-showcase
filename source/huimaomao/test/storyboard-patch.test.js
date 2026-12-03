import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeShot} from '../mandrama-store.js';
import {patchEpisodeStoryboard} from '../src/mandrama/storyboard-patch.js';

function episode(){return {id:'episode-1',shots:['a','b'].map((id,i)=>normalizeShot({id,number:i+1,action:'原镜头'+id,durationSeconds:3,videoPrompt:'原运镜'+id,assetIds:['source-'+id],staticFrame:{id:'frame-'+id}},i)),dynamic:{estimates:[{id:'original-estimate'}],confirmations:[{id:'original-approval'}],videoReferences:[{id:'original-source-receipt'}],candidates:[{id:'reference-a',shotId:'a',source:'asset-library-reference',assetVersionId:'immutable-a',artifactHash:'a'.repeat(64),selected:true,status:'succeeded'},{id:'candidate-b',shotId:'b',operationId:'supplier-original-b',artifactHash:'b'.repeat(64),selected:true,status:'succeeded'}]},delivery:{id:'original-film',artifactHash:'c'.repeat(64)},deliveryHistory:[],render:{id:'original-render',status:'succeeded'}};}
test('targeted storyboard compilation preserves unrelated shots, original referenced candidates and film history',()=>{
 const before=episode(),result=patchEpisodeStoryboard(before,[{id:'a',videoPrompt:'新的运镜'}],{now:()=> '2026-11-05T00:00:00.000Z'}),after=result.episode;
 assert.deepEqual(result.changedShotIds,['a']);assert.deepEqual(after.shots[1],before.shots[1]);assert.deepEqual(after.dynamic.candidates[1],before.dynamic.candidates[1]);
 assert.equal(after.shots[0].motionPrompt,'新的运镜');assert.equal(after.shots[0].videoPrompt,'新的运镜');assert.equal(after.shots[0].version,before.shots[0].version+1);assert.deepEqual(after.shots[0].staticFrame,before.shots[0].staticFrame);
 assert.equal(after.dynamic.candidates[0].assetVersionId,'immutable-a');assert.equal(after.dynamic.candidates[0].needsReview,true);assert.equal(after.dynamic.candidates[0].selected,false);assert.deepEqual(after.dynamic.videoReferences,before.dynamic.videoReferences);
 assert.deepEqual(after.dynamic.estimates,before.dynamic.estimates);assert.deepEqual(after.deliveryHistory,[{...before.delivery,staleReason:'镜头已修改'}]);assert.equal(after.delivery,null);assert.equal(before.delivery.id,'original-film');
});
test('an unchanged patch is a semantic no-op, while visual changes require fresh static approval',()=>{
 const before=episode();assert.deepEqual(patchEpisodeStoryboard(before,[{id:'a',action:before.shots[0].action}]),{episode:before,changedShotIds:[]});
 const result=patchEpisodeStoryboard(before,[{id:'a',action:'修理台灯接头'}]);assert.equal(result.episode.shots[0].staticFrame,null);assert.deepEqual(result.episode.shots[0].assetIds,before.shots[0].assetIds);
});
test('targeted edits reject fabricated server facts, unknown or duplicate shots, and unsupported duration',()=>{
 for(const edits of [[{id:'a',staticApprovedBy:'injected'}],[{id:'missing',action:'new'}],[{id:'a',action:'one'},{id:'a',action:'two'}],[{id:'a',durationSeconds:60}],[{id:'a',assetIds:['']}]] )assert.throws(()=>patchEpisodeStoryboard(episode(),edits),{statusCode:422});
});
