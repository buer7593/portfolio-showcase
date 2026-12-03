import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimelineDraft,reconcileTimelineDraft} from '../src/mandrama-canvas/timeline-draft.js';
const episode={id:'episode-a',shots:[{id:'shot-a',durationSeconds:5},{id:'shot-b',durationSeconds:6,timelineTrim:{candidateId:'candidate-b',inSeconds:1,outSeconds:4}}]};
test('unrelated project updates preserve pending reorder, duration and source trim',()=>{
 const initial=createTimelineDraft('project-a',episode),dirty={...initial,clips:[{...initial.clips[1],trim:{...initial.clips[1].trim,inSeconds:2}},{...initial.clips[0],durationSeconds:7}]};
 const next=reconcileTimelineDraft(dirty,'project-a',{...structuredClone(episode),title:'renamed',dynamic:{candidates:[{status:'succeeded'}]}});
 assert.equal(next,dirty);assert.equal(next.conflict,false);assert.equal(episode.shots[1].timelineTrim.inSeconds,1);
});
test('concurrent timeline changes retain drafts and block replacing remote edits until explicit reload',()=>{
 const initial=createTimelineDraft('project-a',episode),dirty={...initial,clips:initial.clips.map((c,i)=>i?c:{...c,durationSeconds:7})};
 const remote={...episode,shots:episode.shots.map((s,i)=>i?s:{...s,durationSeconds:8})},conflict=reconcileTimelineDraft(dirty,'project-a',remote);
 assert.equal(conflict.conflict,true);assert.deepEqual(conflict.clips,dirty.clips);assert.deepEqual(conflict.base,initial.base);
 assert.equal(reconcileTimelineDraft(conflict,'project-a',remote),conflict);
 assert.equal(createTimelineDraft('project-a',remote).clips[0].durationSeconds,8);
 const accepted={...episode,shots:episode.shots.map((s,i)=>i?s:{...s,durationSeconds:7})};
 assert.equal(reconcileTimelineDraft(dirty,'project-a',accepted).conflict,false);
 assert.deepEqual(reconcileTimelineDraft(dirty,'project-a',accepted).base,dirty.clips);
});
test('clean editors follow remote timeline and new project or episode starts a separate draft',()=>{
 const initial=createTimelineDraft('project-a',episode),remote={...episode,shots:[...episode.shots].reverse()};
 assert.equal(reconcileTimelineDraft(initial,'project-a',remote).clips[0].shotId,'shot-b');
 const dirty={...initial,clips:[...initial.clips].reverse()};
 assert.equal(reconcileTimelineDraft(dirty,'project-b',episode).projectId,'project-b');
 assert.equal(reconcileTimelineDraft(dirty,'project-a',{...episode,id:'episode-b'}).episodeId,'episode-b');
});
