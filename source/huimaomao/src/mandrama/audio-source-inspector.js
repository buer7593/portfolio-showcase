import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const fail=(statusCode,message)=>Object.assign(new Error(message),{statusCode,code:statusCode===422?'AUDIO_SOURCE_VALIDATION_FAILED':'AUDIO_SOURCE_INSPECTOR_UNAVAILABLE',expose:true});
const extensions={'audio/mpeg':'.mp3','audio/wav':'.wav','audio/ogg':'.ogg','audio/mp4':'.m4a','audio/aac':'.aac','audio/flac':'.flac'};
export function createAudioSourceInspector({runCommand,ffmpegPath='ffmpeg',ffprobePath='ffprobe',timeoutMs=120000}){
  async function inspectFile(file){
    try{
      const metadata=JSON.parse(await runCommand(ffprobePath,['-v','error','-protocol_whitelist','file','-show_entries','format=duration:stream=index,codec_type,duration,sample_rate,channels','-of','json',file],{capture:true,timeoutMs}));
      const audio=metadata.streams?.find(s=>s.codec_type==='audio'),duration=Number(audio?.duration)>0?Number(audio.duration):Number(metadata.format?.duration);
      if(!audio||!Number.isSafeInteger(audio.index)||!(Number(audio.sample_rate)>0)||!(audio.channels>0)||!Number.isFinite(duration)||duration<=0)throw fail(422,'音频缺少有效音轨或时长');
      const progress=await runCommand(ffmpegPath,['-nostdin','-hide_banner','-loglevel','error','-xerror','-progress','pipe:1','-nostats','-protocol_whitelist','file','-i',file,'-map','0:'+audio.index,'-vn','-sn','-dn','-threads','1','-f','null','-'],{capture:true,timeoutMs});
      const times=[...progress.matchAll(/^out_time_us=(\d+)\s*$/gm)].map(m=>Number(m[1]));
      if(!progress.includes('progress=end')||!times.some(t=>t>0))throw fail(422,'音频没有可完整解码的采样');
      return{durationMs:Math.round(duration*1000),sampleRate:Number(audio.sample_rate),channels:audio.channels,decodedDurationMs:Math.round(times.at(-1)/1000),decodeVerified:true};
    }catch(error){
      if(error?.code==='ENOENT')throw fail(503,'当前服务缺少音频解码工具');
      if(error?.code==='ETIMEDOUT')throw fail(422,'音频完整解码超时，素材尚未通过校验');
      throw fail(422,'音频无法完整解码，素材尚未通过校验');
    }
  }
  async function inspectBuffer({buffer,mime}){
    if(!Buffer.isBuffer(buffer)||!buffer.length||buffer.length>512*1024*1024||!extensions[mime])throw fail(422,'音频源文件为空、超过512MB或格式不受支持');
    const directory=await mkdtemp(path.join(os.tmpdir(),'hmm-audio-inspect-'));
    try{const file=path.join(directory,'source'+extensions[mime]);await writeFile(file,buffer,{flag:'wx',mode:0o600});return await inspectFile(file);}
    finally{
      if(path.dirname(path.resolve(directory))!==path.resolve(os.tmpdir())||!path.basename(directory).startsWith('hmm-audio-inspect-'))throw fail(500,'音频校验临时目录检查失败');
      await rm(directory,{recursive:true,force:true});
    }
  }
  return{inspectFile,inspectBuffer};
}
