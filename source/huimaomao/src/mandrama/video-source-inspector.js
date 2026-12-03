import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:statusCode===422?'VIDEO_SOURCE_VALIDATION_FAILED':'VIDEO_SOURCE_INSPECTOR_UNAVAILABLE',expose:true});
const extensions={'video/mp4':'.mp4','video/webm':'.webm','video/quicktime':'.mov'};
export function createVideoSourceInspector({runCommand,ffmpegPath='ffmpeg',ffprobePath='ffprobe',timeoutMs=120000}){
  async function inspectFile(file){
    try{
      const parsed=JSON.parse(await runCommand(ffprobePath,['-v','error','-protocol_whitelist','file','-show_entries','format=duration:stream=index,codec_type,width,height,duration,avg_frame_rate,r_frame_rate','-of','json',file],{capture:true,timeoutMs}));
      const video=parsed.streams?.find(s=>s.codec_type==='video'&&s.width>0&&s.height>0);
      const duration=Number(video?.duration)>0?Number(video.duration):Number(parsed.format?.duration);
      if(!video||!Number.isSafeInteger(video.index)||!Number.isSafeInteger(video.width)||!Number.isSafeInteger(video.height)||!Number.isFinite(duration)||duration<=0)throw fail(422,'视频缺少有效画面、尺寸或时长');
      const progress=await runCommand(ffmpegPath,['-nostdin','-hide_banner','-loglevel','error','-xerror','-progress','pipe:1','-nostats','-protocol_whitelist','file','-i',file,'-map','0:'+video.index,'-map','0:a?','-sn','-dn','-threads','1','-f','null','-'],{capture:true,timeoutMs});
      const frames=[...progress.matchAll(/^frame=(\d+)\s*$/gm)].map(match=>Number(match[1]));
      if(!progress.includes('progress=end')||!frames.some(n=>n>0))throw fail(422,'视频没有可完整解码的画面');
      const [numerator,denominator='1']=String(video.avg_frame_rate||video.r_frame_rate||'').split('/'),fps=Number(numerator)/Number(denominator);
      return{width:video.width,height:video.height,durationMs:Math.round(duration*1000),fps:Number.isFinite(fps)&&fps>0?fps:null,decodedFrames:frames.at(-1),decodeVerified:true};
    }catch(error){
      if(error?.code==='ENOENT')throw fail(503,'当前服务缺少视频解码工具');
      if(error?.code==='ETIMEDOUT')throw fail(422,'视频完整解码超时，素材尚未通过校验');
      throw fail(422,'视频无法完整解码，素材尚未通过校验');
    }
  }
  async function inspectBuffer({buffer,mime}){
    if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>512*1024*1024||!extensions[mime])throw fail(422,'视频源文件为空、超过512MB或格式不受支持');
    const directory=await mkdtemp(path.join(os.tmpdir(),'hmm-video-inspect-'));
    try{
      const file=path.join(directory,'source'+extensions[mime]);await writeFile(file,buffer,{flag:'wx',mode:0o600});
      return await inspectFile(file);
    }finally{
      if(path.dirname(path.resolve(directory))!==path.resolve(os.tmpdir())||!path.basename(directory).startsWith('hmm-video-inspect-'))throw fail(500,'视频校验临时目录检查失败');
      await rm(directory,{recursive:true,force:true});
    }
  }
  return{inspectFile,inspectBuffer};
}
