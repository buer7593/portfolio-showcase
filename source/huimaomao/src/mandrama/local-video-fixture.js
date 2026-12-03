import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';

const exec=promisify(execFile),hash=value=>createHash('sha256').update(value).digest('hex');
/** Explicit loopback acceptance fixture. It never replaces a failed real provider. */
export function createLocalVideoFixture({directory,ffmpegPath='ffmpeg',onSubmit=()=>{}}){
  if(process.env.NODE_ENV!=='test'||process.env.HOST!=='127.0.0.1'||process.env.MANDRAMA_LOCAL_VIDEO_FIXTURE!=='1')throw Error('本地视频夹具只允许显式启用的回环测试环境');
  const location=(owner,id)=>path.join(directory,hash(owner).slice(0,32),hash(id));
  const model={connectionId:'local-fixture',model:'local-fixture-video',label:'本地验收素材（非 AI 生成）',providerRevision:1,unitPricePerSecond:0.1,modes:['text','first_frame'],resolutions:['720p'],durations:[5,6,7,8,9,10]};
  return {
    async capabilities(){return {models:[model],fixture:true,reason:''};},
    async prepare(owner,input){return {...input,model:model.model,connectionId:model.connectionId,provider:'local-fixture',providerRevision:1};},
    async validate(owner,input){if(input.duration<2||input.duration>15)throw Error('夹具视频时长无效');},
    async submit(owner,request,operationId){
      const dir=location(owner,operationId);await mkdir(dir,{recursive:true});
      const task={id:operationId,request,status:'queued',createdAt:new Date().toISOString()};
      try{await writeFile(path.join(dir,'task.json'),JSON.stringify(task),{flag:'wx'});onSubmit(task);}catch(error){if(error.code!=='EEXIST')throw error;}
      return task;
    },
    async get(owner,operationId,attempt){
      const dir=location(owner,operationId);let task;try{task=JSON.parse(await readFile(path.join(dir,'task.json'),'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}
      if(task.request.prompt.includes('[fixture-failure]'))return {id:operationId,status:'failed',error:'本地夹具：模拟供应商明确失败'};
      const file=path.join(dir,'video.mp4');
      if(task.status!=='succeeded'){
        await exec(ffmpegPath,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t',String(task.request.duration),'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',file],{windowsHide:true,timeout:60000,maxBuffer:1000000});
        task={...task,status:'succeeded',artifactHash:hash(await readFile(file)),bytes:(await stat(file)).size};await writeFile(path.join(dir,'task.json'),JSON.stringify(task),'utf8');
      }
      const videoUrl=`/api/mandrama/projects/${attempt.projectId}/episodes/${attempt.episodeId}/media?file=${attempt.candidateId}.mp4`;
      return {id:operationId,status:'succeeded',artifactHash:task.artifactHash,videoUrl,downloadUrl:`${videoUrl}&download=1`,durationSeconds:task.request.duration,progress:100,fixture:true};
    },
    async open(owner,operationId,artifactHash){const dir=location(owner,operationId),file=path.join(dir,'video.mp4');const bytes=await readFile(file);if(hash(bytes)!==artifactHash)throw Error('本地夹具视频校验失败');return {file,bytes:bytes.length,artifactHash};}
  };
}
