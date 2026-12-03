import {createEpisode,normalizeShot} from '../../mandrama-store.js';
export function applyCanvasStoryWorkflow(project,input){
  if(project.canvasMode!=='free')throw Object.assign(Error('此入口用于自由创作项目'),{status:400});
  if(!['script','storyboard','video'].includes(input.key))throw Object.assign(Error('不支持的故事工作流'),{status:400});
  const instanceId=String(input.instanceId||'');
  if(!/^[a-zA-Z0-9-]{8,160}$/.test(instanceId))throw Object.assign(Error('工作流标识无效'),{status:400});
  const content=String(input.content||'').trim().slice(0,12000);
  if(!content)throw Object.assign(Error('请先填写内容'),{status:400});
  const bindings={...(project.canvasWorkflowBindings||{})};
  const episodes=[...project.episodes];
  let index=episodes.findIndex(e=>e.id===bindings[instanceId]);
  const previous=index>=0?episodes[index]:null;
  if(previous?.script?.content===content)return project;
  if(previous && (previous.assets?.length || previous.roughcut || previous.delivery || previous.dynamic?.candidates?.length || previous.shots?.some(s=>s.staticFrame || s.staticCandidates?.length || s.assetIds?.length)))throw Object.assign(Error('此工作流已有制作成果，请在原项目工具中修订，或新建技能工作流以保留已有成果'),{status:409,statusCode:409});
  const episode=createEpisode({...previous,title:previous?.title||({script:'创作剧本',storyboard:'分镜制作',video:'动态镜头方案'})[input.key],script:{content,version:Number(previous?.script?.version||0)+1}},index>=0?index:episodes.length);
  if(previous){episode.id=previous.id;episode.version=Number(previous.version||1)+1;}
  if(input.key!=='script')episode.shots=content.split(/\n+/).filter(v=>v.trim()).slice(0,100).map((line,i)=>normalizeShot({number:i+1,purpose:line,imagePrompt:line,motionPrompt:input.key==='video'?line:'',durationSeconds:5},i));
  if(index>=0)episodes[index]=episode;else episodes.push(episode);
  bindings[instanceId]=episode.id;
  return {...project,episodes,canvasWorkflowBindings:bindings};
}
