import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {MANDRAMA_LIMITS,assertDeliveryBounds} from '../../public/mandrama-limits.js';

const executeFile = promisify(execFile);
const MAX_MEDIA_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const FPS = 30;

function failure(message, statusCode = 422) {
  return Object.assign(new Error(message), { statusCode, code: "MANDRAMA_VIDEO_DELIVERY_INVALID" });
}
function id(value, label) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) throw failure(`${label}无效`);
  return value;
}
function number(value, label, minimum, maximum) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) throw failure(`${label}无效`);
  return value;
}
function within(root, target) {
  const relative = path.relative(root, target);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw failure("交付路径越界");
  return target;
}
function timestamp(seconds) {
  const milliseconds = Math.round(seconds * 1000);
  return `${String(Math.floor(milliseconds / 3600000)).padStart(2, "0")}:${String(Math.floor(milliseconds / 60000) % 60).padStart(2, "0")}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, "0")},${String(milliseconds % 1000).padStart(3, "0")}`;
}
async function hashFile(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** The resolver, owned by the caller, must authorize project/candidate access. No remote URLs are accepted here. */
export function createVideoDeliveryService({ rootDir, ffmpegPath = "ffmpeg", ffprobePath = "ffprobe", subtitleFontPath = process.env.MANDRAMA_SUBTITLE_FONT_PATH, resolveVideo, resolveAudio, now = () => new Date() } = {}) {
  if (!rootDir || !path.isAbsolute(rootDir) || typeof resolveVideo !== "function") throw failure("交付服务配置无效", 500);
  const root = path.resolve(rootDir);
  async function command(binary, args, directory) {
    try {
      return await executeFile(binary, args, { cwd: directory, shell: false, windowsHide: true, timeout: 15 * 60 * 1000, maxBuffer: 2 * 1024 * 1024 });
    } catch (error) {
      throw Object.assign(failure(error.code === "ENOENT" ? "交付所需 FFmpeg/FFprobe 不可用" : "视频处理失败，请检查媒体是否损坏或参数是否兼容", 503), { cause: error });
    }
  }
  async function probe(file, directory) {
    const result = await command(ffprobePath, ["-v", "error", "-protocol_whitelist", "file", "-show_streams", "-show_format", "-of", "json", file], directory);
    try { return JSON.parse(result.stdout); } catch { throw failure("无法读取视频元数据"); }
  }
  async function materialize(source, file) {
    const buffer = Buffer.isBuffer(source) ? source : source?.buffer;
    if (Buffer.isBuffer(buffer)) {
      if (!buffer.length || buffer.length > MAX_MEDIA_BYTES) throw failure("媒体文件大小超限");
      await writeFile(file, buffer, { flag: "wx" });
      return buffer.length;
    }
    const sourcePath = typeof source === "string" ? source : source?.path;
    if (typeof sourcePath !== "string" || !path.isAbsolute(sourcePath) || /^[a-z]+:\/\//i.test(sourcePath) || sourcePath.startsWith("\\\\") || sourcePath.startsWith("//")) throw failure("交付只接受已授权的本地媒体");
    const info = await lstat(sourcePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > MAX_MEDIA_BYTES) throw failure("媒体文件无效或大小超限");
    await copyFile(sourcePath, file);
    return info.size;
  }

  return {
    async render({ owner, projectId, episodeId, renderId, clips, width = 1280, height = 720, subtitlesEnabled = true, audioAssetId, audioVolume = 1, originalVolume = 1, audioTrack } = {}) {
      if (typeof owner !== "string" || !owner.trim() || owner.length > 512) throw failure("账户标识无效");
      id(projectId, "项目编号"); id(episodeId, "分集编号"); id(renderId, "交付版本编号");
      assertDeliveryBounds(clips);
      number(width, "画面宽度", 64, 3840); number(height, "画面高度", 64, 3840);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width % 2 || height % 2) throw failure("画面尺寸必须为偶数整数");
      number(audioVolume, "配乐音量", 0, 4); number(originalVolume, "原声音量", 0, 4);
      if (typeof subtitlesEnabled !== "boolean") throw failure("字幕开关无效");
      if (audioAssetId && typeof resolveAudio !== "function") throw failure("音频素材解析服务不可用", 503);
      if (audioAssetId) id(audioAssetId, "音频素材编号");
      if(audioTrack){
        if(!audioAssetId||audioTrack.assetId!==audioAssetId||!/^[a-f0-9]{64}$/.test(audioTrack.sha256||'')||typeof audioTrack.loop!=='boolean')throw failure('配乐快照无效');
        for(const key of ['inSeconds','outSeconds','offsetSeconds','fadeInSeconds','fadeOutSeconds'])number(audioTrack[key],key,0,7200);
        number(audioTrack.volume,'配乐音量',0,2);
        if(audioTrack.outSeconds-audioTrack.inSeconds<.05||(audioTrack.loop&&audioTrack.outSeconds-audioTrack.inSeconds>120))throw failure('配乐裁切或循环范围无效');
      }
      for (const clip of clips) {
        id(clip?.shotId, "镜头编号"); id(clip?.candidateId, "候选编号");
        if (clip.inSeconds != null) number(clip.inSeconds, "裁切起点", 0, 7200);
        if (clip.outSeconds != null) number(clip.outSeconds, "裁切终点", 0, 7200);
        if (clip.durationSeconds != null) number(clip.durationSeconds, "镜头时长", 0.05, 7200);
        if (clip.subtitle != null && (typeof clip.subtitle !== "string" || clip.subtitle.length > 2000 || clip.subtitle.includes("\0"))) throw failure("字幕内容无效");
        if(clip.subtitleCues!=null&&(!Array.isArray(clip.subtitleCues)||clip.subtitleCues.length>100||clip.subtitleCues.some(c=>!c||typeof c.text!=='string'||!c.text.trim()||c.text.length>500||c.text.includes('\0')||!Number.isFinite(c.inSeconds)||!Number.isFinite(c.outSeconds)||c.inSeconds<0||c.outSeconds-c.inSeconds<.05)))throw failure('定时字幕无效');
      }
      await mkdir(root, { recursive: true });
      const realRoot = await realpath(root);
      const ownerHash = createHash("sha256").update(owner).digest("hex").slice(0, 32);
      // Create each component separately and reject symlinked ancestors before writing beneath it.
      let parent = realRoot;
      for (const component of [ownerHash, projectId, episodeId]) {
        const next = within(realRoot, path.join(parent, component));
        await mkdir(next).catch(error => { if (error.code !== "EEXIST") throw error; });
        const info = await lstat(next);
        if (!info.isDirectory() || info.isSymbolicLink() || await realpath(next) !== next) throw failure("交付目录无效");
        parent = next;
      }
      const directory = within(realRoot, path.join(parent, renderId));
      await mkdir(directory).catch(error => { if (error.code === "EEXIST") throw failure("该交付版本已存在，禁止覆盖，请查询原结果或创建新版本", 409); throw error; });
      const context = { owner, projectId, episodeId };
      const prepared = [];
      let totalBytes = 0;
      let totalDuration = 0;
      // Failed render directories are retained for diagnosis; no existing media are removed or overwritten.
      for (let index = 0; index < clips.length; index += 1) {
        const clip = clips[index];
        const input = `input-${index}.media`;
        totalBytes += await materialize(await resolveVideo(clip, context), path.join(directory, input));
        if (totalBytes > MAX_TOTAL_BYTES) throw failure("交付输入总大小超限");
        const metadata = await probe(input, directory);
        const video = metadata.streams?.find(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic);
        const duration = Number(video?.duration || metadata.format?.duration);
        if (!video || !Number.isFinite(duration) || duration <= 0) throw failure("镜头缺少可播放视频流或有效时长");
        const start = clip.inSeconds ?? 0;
        const end = clip.outSeconds ?? (clip.durationSeconds == null ? duration : start + clip.durationSeconds);
        const length = end - start;
        if (length < 0.05 || start >= duration || end > duration + 0.04) throw failure(`镜头 ${clip.shotId} 输入时长不足或裁切范围无效`);
        if (clip.durationSeconds != null && Math.abs(length - clip.durationSeconds) > 0.001) throw failure("裁切终点与镜头时长冲突");
        totalDuration += length;
        if (totalDuration > MANDRAMA_LIMITS.delivery.maxDurationSeconds) throw failure("成片总时长不能超过两小时");
        prepared.push({ ...clip, input, durationSeconds: length, inSeconds: start, outSeconds: end, hasAudio: metadata.streams.some(stream => stream.codec_type === "audio") });
      }
      let audioInput = null;
      if (audioAssetId) {
        audioInput = "background.media";
        totalBytes += await materialize(await resolveAudio(audioAssetId, {...context,expectedSha256:audioTrack?.sha256,...(audioTrack?.assetVersionId?{assetVersionId:audioTrack.assetVersionId}:{})}), path.join(directory, audioInput));
        if (totalBytes > MAX_TOTAL_BYTES) throw failure("交付输入总大小超限");
        const metadata = await probe(audioInput, directory);
        if (!metadata.streams?.some(stream => stream.codec_type === "audio")) throw failure("配乐素材缺少音轨");
        const duration=Number(metadata.format?.duration||metadata.streams.find(s=>s.codec_type==='audio')?.duration);
        if(audioTrack&&(audioTrack.outSeconds>duration+.04||audioTrack.offsetSeconds>=totalDuration||audioTrack.fadeInSeconds>(audioTrack.loop?totalDuration-audioTrack.offsetSeconds:Math.min(audioTrack.outSeconds-audioTrack.inSeconds,totalDuration-audioTrack.offsetSeconds))||audioTrack.fadeOutSeconds>(audioTrack.loop?totalDuration-audioTrack.offsetSeconds:Math.min(audioTrack.outSeconds-audioTrack.inSeconds,totalDuration-audioTrack.offsetSeconds))))throw failure('配乐裁切、入点或淡入淡出超出实际播放范围');
      }
      const common = ["-nostdin", "-n", "-hide_banner", "-loglevel", "error", "-xerror"];
      const encoding = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"];
      for (let index = 0; index < prepared.length; index += 1) {
        const clip = prepared[index];
        const args = [...common, "-protocol_whitelist", "file", "-i", clip.input];
        if (!clip.hasAudio) args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
        const video = `[0:v:0]trim=start=${clip.inSeconds}:duration=${clip.durationSeconds},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS}[v]`;
        const audio = `[${clip.hasAudio ? "0" : "1"}:a:0]atrim=start=${clip.hasAudio ? clip.inSeconds : 0}:duration=${clip.durationSeconds},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${originalVolume},apad,atrim=duration=${clip.durationSeconds}[a]`;
        args.push("-filter_complex", `${video};${audio}`, "-map", "[v]", "-map", "[a]", ...encoding, "-t", String(clip.durationSeconds), `clip-${index}.mp4`);
        await command(ffmpegPath, args, directory);
      }
      await writeFile(path.join(directory, "clips.txt"), prepared.map((_clip, index) => `file 'clip-${index}.mp4'`).join("\n"), { flag: "wx" });
      let cursor = 0;
      const subtitles = [];
      for (const clip of prepared) {
        const clean=text=>String(text||'').replace(/\r/g,'').replace(/-->/g,'→').replace(/\n{2,}/g,'\n').trim();
        const cues=Array.isArray(clip.subtitleCues)?clip.subtitleCues:[{inSeconds:clip.inSeconds,outSeconds:clip.outSeconds,text:clip.subtitle}];
        for(const cue of [...cues].sort((a,b)=>a.inSeconds-b.inSeconds)){
          const start=Math.max(clip.inSeconds,cue.inSeconds),end=Math.min(clip.outSeconds,cue.outSeconds),text=clean(cue.text);
          if(subtitlesEnabled&&text&&end-start>=.05)subtitles.push(`${subtitles.length+1}\n${timestamp(cursor+start-clip.inSeconds)} --> ${timestamp(cursor+end-clip.inSeconds)}\n${text}\n`);
        }
        cursor += clip.durationSeconds;
      }
      let subtitleFilter = "subtitles=subtitles.srt";
      if (subtitles.length) {
        await writeFile(path.join(directory, "subtitles.srt"), `${subtitles.join("\n")}\n`, { flag: "wx" });
        if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(subtitles.join(''))) {
          const choices = subtitleFontPath ? [subtitleFontPath] : process.platform === 'win32'
            ? [path.join(process.env.WINDIR || 'C:/Windows', 'Fonts/msyh.ttc')]
            : ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc', '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'];
          let font;
          for (const candidate of choices) { try { const info = await lstat(candidate); if (info.isFile() && !info.isSymbolicLink()) { font = candidate; break; } } catch {} }
          if (!font) throw failure('成片包含中文字幕，但未找到中文字体；请配置 MANDRAMA_SUBTITLE_FONT_PATH 后重试', 503);
          await mkdir(path.join(directory, 'fonts'));
          await copyFile(font, path.join(directory, 'fonts', `subtitle${path.extname(font) || '.ttf'}`));
          const fontName = /msyh/i.test(font) ? 'Microsoft YaHei' : /wqy/i.test(font) ? 'WenQuanYi Zen Hei' : 'Noto Sans CJK SC';
          subtitleFilter += `:fontsdir=fonts:force_style='FontName=${fontName},FontSize=20,Outline=1,MarginV=18'`;
        }
      }
      const finalArgs = [...common, "-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", "clips.txt"];
      if (audioInput) finalArgs.push("-protocol_whitelist", "file", "-i", audioInput);
      // AAC priming in the concatenated clips can offset the video timestamps.
      // Normalize before subtitles and the final duration limit, so the first
      // source frame starts at zero and the last planned frame is retained.
      const filters = [`[0:v]setpts=PTS-STARTPTS,${subtitles.length ? `${subtitleFilter},` : ""}format=yuv420p[v]`];
      if (audioInput){
        const track=audioTrack,sourceLength=track?track.outSeconds-track.inSeconds:0,played=track?(track.loop?totalDuration-track.offsetSeconds:Math.min(sourceLength,totalDuration-track.offsetSeconds)):totalDuration;
        const editing=track?`atrim=start=${track.inSeconds}:end=${track.outSeconds},asetpts=N/SR/TB,`:'';
        const loop=track?.loop?`aloop=loop=-1:size=${Math.round(sourceLength*48000)},`:'';
        const fades=track?`${track.fadeInSeconds?`afade=t=in:st=0:d=${track.fadeInSeconds},`:''}${track.fadeOutSeconds?`afade=t=out:st=${played-track.fadeOutSeconds}:d=${track.fadeOutSeconds},`:''}`:'';
        const delay=track?.offsetSeconds?`adelay=delays=${Math.round(track.offsetSeconds*1000)}:all=1,`:'';
        filters.push(`[1:a]${editing}aresample=48000,aformat=channel_layouts=stereo,${loop}atrim=duration=${played},${fades}volume=${track?track.volume:audioVolume},${delay}asetpts=N/SR/TB,apad,atrim=duration=${totalDuration}[bg]`, `[0:a][bg]amix=inputs=2:duration=longest:normalize=0,atrim=duration=${totalDuration}[a]`);
      }
      finalArgs.push("-filter_complex", filters.join(";"), "-map", "[v]", "-map", audioInput ? "[a]" : "0:a:0", ...encoding, "-t", String(totalDuration), "-movflags", "+faststart", "render.partial.mp4");
      await command(ffmpegPath, finalArgs, directory);
      const output = await probe("render.partial.mp4", directory);
      const video = output.streams?.find(stream => stream.codec_type === "video");
      const audio = output.streams?.find(stream => stream.codec_type === "audio");
      const measured = Number(output.format?.duration);
      if (!video || video.width !== width || video.height !== height || !audio || !Number.isFinite(measured) || Math.abs(measured - totalDuration) > Math.max(0.15, prepared.length / FPS)) throw failure("成片质检失败：尺寸、音轨或时长不符合要求");
      const videoStart=Number(video.start_time),videoDuration=Number(video.duration);
      if(!Number.isFinite(videoStart)||Math.abs(videoStart)>.001||!Number.isFinite(videoDuration)||Math.abs(videoDuration-totalDuration)>1/FPS+.000001)throw failure('成片质检失败：视频画面起点或时长不符合时间线');
      const file = path.join(directory, "render.mp4");
      await rename(path.join(directory, "render.partial.mp4"), file);
      const result = {
        renderId, file, directory, artifactHash: await hashFile(file), bytes: (await stat(file)).size,
        durationSeconds: measured, plannedDurationSeconds: totalDuration, width, height,
        subtitleFile: subtitles.length ? path.join(directory, "subtitles.srt") : null,
        subtitleSha256:subtitles.length?await hashFile(path.join(directory,'subtitles.srt')):null,
        clips: prepared.map(({ input, hasAudio, ...clip }) => ({ ...clip, sourceHasAudio: hasAudio })),
        audioAssetId: audioAssetId || null, audioVolume, originalVolume,...(audioTrack?{audioTrack}:{}),
        source: "ffmpeg-dynamic-video", qualityChecks: { video: true, audio: true, dimensions: true, duration: true },
        createdAt: new Date(now()).toISOString()
      };
      await writeFile(path.join(directory, "artifact.json"), JSON.stringify(result, null, 2), { flag: "wx" });
      return result;
    }
  };
}
