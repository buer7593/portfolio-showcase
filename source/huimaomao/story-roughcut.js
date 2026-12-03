const ROUGHCUT_IMAGE_TYPES = Object.freeze({
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp"
});

const ROUGHCUT_AUDIO_TYPES = Object.freeze({
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/ogg": ".ogg",
  "audio/aac": ".aac"
});

const ROUGHCUT_IMAGE_LIMIT_BYTES = 4 * 1024 * 1024;
const ROUGHCUT_IMAGES_TOTAL_LIMIT_BYTES = 24 * 1024 * 1024;
const ROUGHCUT_AUDIO_LIMIT_BYTES = 16 * 1024 * 1024;

function normalizeRoughcutMediaRequest(body = {}, roughcut = {}) {
  const timeline = Array.isArray(roughcut.shots) ? roughcut.shots : [];
  const images = Array.isArray(body.images) ? body.images : [];
  if (timeline.length < 1) throw requestError(409, "请先生成静态粗剪时间轴");
  if (images.length !== timeline.length) {
    throw requestError(400, `请为 ${timeline.length} 个镜头各上传一张关键帧`);
  }

  let totalImageBytes = 0;
  const normalizedImages = timeline.map((shot, index) => {
    const source = images[index] || {};
    const decoded = decodeStoryMediaDataUrl(source.dataUrl, ROUGHCUT_IMAGE_TYPES, ROUGHCUT_IMAGE_LIMIT_BYTES, "关键帧图片");
    totalImageBytes += decoded.buffer.length;
    return {
      shotNumber: index + 1,
      duration: clampDuration(shot.duration),
      motion: normalizeMotion(shot.motion),
      subtitle: body.subtitlesEnabled === false ? "" : cleanSubtitle(shot.subtitle),
      extension: decoded.extension,
      buffer: decoded.buffer
    };
  });
  if (totalImageBytes > ROUGHCUT_IMAGES_TOTAL_LIMIT_BYTES) {
    throw requestError(413, "全部关键帧合计不能超过 24 MB");
  }

  let audio = null;
  if (body.audio?.dataUrl) {
    const decoded = decodeStoryMediaDataUrl(body.audio.dataUrl, ROUGHCUT_AUDIO_TYPES, ROUGHCUT_AUDIO_LIMIT_BYTES, "临时音频");
    audio = { extension: decoded.extension, buffer: decoded.buffer };
  }

  return {
    images: normalizedImages,
    audio,
    subtitlesEnabled: body.subtitlesEnabled !== false,
    totalDuration: Math.round(normalizedImages.reduce((sum, item) => sum + item.duration, 0) * 10) / 10
  };
}

function decodeStoryMediaDataUrl(value, allowedTypes, limitBytes, label) {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(String(value || ""));
  if (!match) throw requestError(400, `${label}格式无效`);
  const type = match[1].toLowerCase();
  const extension = allowedTypes[type];
  if (!extension) throw requestError(415, `${label}格式不受支持`);
  const buffer = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (!buffer.length) throw requestError(400, `${label}内容为空`);
  if (buffer.length > limitBytes) throw requestError(413, `${label}不能超过 ${Math.round(limitBytes / 1024 / 1024)} MB`);
  return { type, extension, buffer };
}

function buildRoughcutAss(shots = {}, options = {}) {
  const font = String(options.font || "Microsoft YaHei").replace(/,/g, "");
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${font},54,&H00FFFFFF,&H000000FF,&H00101010,&H90000000,-1,0,0,0,100,100,0,0,1,4,1,2,70,70,150,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
  ];
  let cursor = 0;
  for (const shot of shots) {
    const start = cursor;
    const end = cursor + clampDuration(shot.duration);
    cursor = end;
    if (!shot.subtitle) continue;
    lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${escapeAssText(shot.subtitle)}`);
  }
  return `${lines.join("\n")}\n`;
}

function buildRoughcutFfmpegArgs(plan, files = {}) {
  const args = ["-hide_banner", "-y", "-loglevel", "error", "-xerror"];
  for (const image of plan.images) {
    args.push("-loop", "1", "-t", String(image.duration), "-i", image.file);
  }
  const audioInputIndex = plan.audio ? plan.images.length : -1;
  if (plan.audio) args.push("-i", plan.audio.file);

  const filters = [];
  for (let index = 0; index < plan.images.length; index += 1) {
    const image = plan.images[index];
    filters.push(
      `[${index}:v]${motionFilter(image.motion)},trim=duration=${image.duration},setpts=PTS-STARTPTS,format=yuv420p[v${index}]`
    );
  }
  filters.push(`${plan.images.map((_, index) => `[v${index}]`).join("")}concat=n=${plan.images.length}:v=1:a=0[base]`);
  const hasSubtitles = Boolean(files.subtitleFile && plan.images.some((item) => item.subtitle));
  if (hasSubtitles) filters.push(`[base]ass=${escapeFfmpegFilterValue(files.subtitleFile)}[video]`);

  args.push("-filter_complex", filters.join(";"), "-map", hasSubtitles ? "[video]" : "[base]");
  if (plan.audio) args.push("-map", `${audioInputIndex}:a:0?`, "-af", "apad", "-c:a", "aac", "-b:a", "192k");
  args.push(
    "-t", String(plan.totalDuration),
    "-r", "25",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "22",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    files.outputFile || "roughcut.mp4"
  );
  return args;
}

function motionFilter(value) {
  const common = "scale=1200:2134:force_original_aspect_ratio=increase,crop=1200:2134";
  if (value === "push") {
    return `${common},zoompan=z='min(zoom+0.00045,1.05)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=25,setsar=1`;
  }
  if (value === "pan") {
    return `${common},zoompan=z='1.04':x='min(on*0.35,iw-iw/zoom)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=25,setsar=1`;
  }
  return `${common},crop=1080:1920:(iw-ow)/2:(ih-oh)/2,setsar=1,fps=25`;
}

function normalizeMotion(value) {
  const text = String(value || "");
  if (/推|zoom/i.test(text)) return "push";
  if (/移|pan/i.test(text)) return "pan";
  return "still";
}

function cleanSubtitle(value) {
  return String(value || "").replace(/[\u0000\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}

function clampDuration(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.min(15, Math.max(0.5, Math.round(number * 10) / 10));
}

function assTime(seconds) {
  const centiseconds = Math.max(0, Math.round(Number(seconds || 0) * 100));
  const hours = Math.floor(centiseconds / 360000);
  const minutes = Math.floor((centiseconds % 360000) / 6000);
  const secs = Math.floor((centiseconds % 6000) / 100);
  const cents = centiseconds % 100;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cents).padStart(2, "0")}`;
}

function escapeAssText(value) {
  return cleanSubtitle(value).replace(/([{}])/g, "\\$1");
}

function escapeFfmpegFilterValue(value) {
  return String(value || "").replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function requestError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export {
  ROUGHCUT_AUDIO_LIMIT_BYTES,
  ROUGHCUT_IMAGE_LIMIT_BYTES,
  ROUGHCUT_IMAGES_TOTAL_LIMIT_BYTES,
  buildRoughcutAss,
  buildRoughcutFfmpegArgs,
  decodeStoryMediaDataUrl,
  normalizeRoughcutMediaRequest
};
