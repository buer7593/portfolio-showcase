import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const digest = value => createHash('sha256').update(value).digest('hex');
export function imageMime(buffer) {
  if (buffer?.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (buffer?.[0] === 255 && buffer?.[1] === 216) return 'image/jpeg';
  if (buffer?.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a/.test(buffer?.toString('ascii', 0, 6))) return 'image/gif';
  if (buffer?.toString('ascii', 4, 8) === 'ftyp' && /avif|avis/.test(buffer.toString('ascii', 8, 24))) return 'image/avif';
  return '';
}

function run(command, args, input, { timeoutMs = 30000, maxBytes = 256 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = []; let size = 0, done = false;
    const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); if (error) { child.kill(); reject(error); } else resolve(value); };
    const timer = setTimeout(() => finish(Error('Image codec deadline exceeded')), timeoutMs);
    child.on('error', error => finish(error));
    child.stdin.on('error', () => {});
    child.stdout.on('data', b => { size += b.length; if (size > maxBytes) finish(Error('Image codec output limit')); else chunks.push(b); });
    child.on('close', code => code === 0 ? finish(null, Buffer.concat(chunks)) : finish(Error('Image codec failed')));
    child.stdin.end(input);
  });
}

async function codec(args, buffer) {
  for (const command of (process.platform === 'win32' ? ['magick'] : ['magick', 'convert'])) {
    try { return await run(command, args, buffer); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  throw Error('Lossless image encoder unavailable');
}

async function inspect(buffer) {
  const geometry = (await codec(['-', '-format', '%w,%h,%n,%[orientation],%[profiles];', 'info:'], buffer)).toString();
  // Multi-frame images are retained byte-for-byte; never flatten an animation.
  const fields = geometry.split(',');
  if (Number(fields[2]) !== 1 || geometry.split(';').filter(Boolean).length !== 1) throw Error('Multi-frame original retained');
  const pixels = await codec(['-', '-depth', '16', 'rgba:-'], buffer);
  // Keep embedded colour profiles and EXIF bytes in addition to decoded pixels.
  const profiles = {};
  for (const name of ['icc', 'exif']) {
    if (geometry.toLowerCase().includes(name)) profiles[name] = digest(await codec(['-', name + ':-'], buffer));
  }
  return { geometry, pixels: digest(pixels), pixelBytes: pixels.length, profiles };
}

export async function prepareLosslessImage(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(Error('图片内容为空'), { expose: true, statusCode: 422 });
  const detectedMime = imageMime(buffer);
  const mime = detectedMime || options.mime || 'application/octet-stream';
  let result = { buffer, mime, compressed: false, verification: null };
  const formats = options.allowedMimes || ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];
  // Provider opt-in: an accepted JPEG already within the upload limit needs no
  // re-encoding. Preserve the exact bytes without claiming pixel verification.
  if (options.reuseJpegWithinLimit === true && detectedMime === 'image/jpeg'
      && formats.includes(detectedMime) && Number.isFinite(options.limitBytes)
      && buffer.length <= options.limitBytes) {
    return { ...result, verification: { before: null, after: null } };
  }
  try {
    if (!detectedMime || buffer.length > (options.processingLimitBytes ?? 64 * 1024 * 1024)) throw Error('Original retained');
    const snapshot = options.inspect || inspect;
    const before = await snapshot(buffer);
    result.verification = { before };
    const encode = options.encode || (async (data, target) => codec(target === 'image/png'
      ? ['-', '-define', 'png:compression-level=9', 'png:-']
      : ['-', '-define', 'webp:lossless=true', '-define', 'webp:exact=true', 'webp:-'], data));
    for (const target of ['image/png', 'image/webp'].filter(m => formats.includes(m))) {
      const candidate = await encode(buffer, target);
      if (!Buffer.isBuffer(candidate) || candidate.length >= result.buffer.length || !candidate.length || imageMime(candidate) !== target) continue;
      if (JSON.stringify(before) !== JSON.stringify(await snapshot(candidate))) continue;
      result = {
        buffer: candidate,
        mime: target,
        compressed: true,
        verification: { before, after: await snapshot(candidate) }
      };
    }
  } catch { /* Failed verification or unsupported codecs retain the original. */ }
  if (!formats.includes(result.mime)) throw Object.assign(Error('当前上传通道不支持该原图格式；不能通过有损转码适配'), { expose: true, statusCode: 422 });
  if (Number.isFinite(options.limitBytes) && result.buffer.length > options.limitBytes) {
    throw Object.assign(Error(`${options.label || '图片'}无损压缩后仍超过上传上限 ${options.limitBytes} 字节；已保留原图，请选择较小文件，未自动缩图或降低画质`), { expose: true, statusCode: 413 });
  }
  if (!result.verification) result.verification = { before: null, after: null };
  if (result.verification.before && !result.verification.after) {
    result.verification.after = result.verification.before;
  }
  return result;
}

export async function optimizeUploadTemp(upload, options = {}) {
  if (!/^\.(upload|requirement)-/.test(path.basename(upload.tempPath))) throw Error('Only owned upload temporary files can be optimized');
  const info = await stat(upload.tempPath);
  if (info.size > (options.processingLimitBytes ?? 64 * 1024 * 1024)) {
    if (Number.isFinite(options.limitBytes) && info.size > options.limitBytes) throw Object.assign(Error('图片超过上传上限，原图保留；不会自动缩图或降低画质'), { expose: true, statusCode: 413 });
    return upload;
  }
  const original = await readFile(upload.tempPath);
  if (!imageMime(original)) return upload;
  const prepared = await prepareLosslessImage(original, options);
  if (!prepared.compressed) return upload;
  const destination = upload.tempPath + '.lossless';
  await writeFile(destination, prepared.buffer, { flag: 'wx', mode: 0o600 });
  try { await rm(upload.tempPath); }
  catch (error) { await rm(destination, { force: true }); throw error; }
  return { ...upload, tempPath: destination, bytes: prepared.buffer.length, mime: prepared.mime,
    sha1: createHash('sha1').update(prepared.buffer).digest('hex'), sha256: digest(prepared.buffer), header: prepared.buffer.subarray(0,64) };
}

// Signed uploads must first pass their original byte/MIME contract. Optimize a
// separate stored copy only afterwards; never change the signed object in place.
export async function prepareCompletedImageUpload(upload, options = {}) {
  if (!upload.mime?.startsWith('image/') || upload.bytes > 64 * 1024 * 1024) return upload;
  let source;
  try { source = await options.load(upload.objectKey); } catch { return upload; }
  if (!Buffer.isBuffer(source) || source.length !== upload.bytes) {
    throw Object.assign(Error('上传原文件字节数校验失败'), { expose: true, statusCode: 422 });
  }
  const originalSha = digest(source);
  if (upload.sha256 && upload.sha256 !== originalSha) {
    throw Object.assign(Error('上传原文件 SHA-256 校验失败'), { expose: true, statusCode: 422 });
  }
  const original = { ...upload, sha256: originalSha };
  try {
    const prepared = await prepareLosslessImage(source, options);
    if (!prepared.compressed) return original;
    const sha256 = digest(prepared.buffer);
    const stored = await options.persist({ ...prepared, sha256 });
    if (!stored?.objectKey || stored.objectKey === upload.objectKey) throw Error('Separate image copy required');
    return { ...original, ...stored, mime: prepared.mime, bytes: prepared.buffer.length, sha256 };
  } catch { return original; }
}

export async function handleLosslessImageUpload(req, res, { limitBytes = 48 * 1024 * 1024, allowedMimes } = {}) {
  const chunks = []; let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limitBytes) throw Object.assign(Error('图片超过无损处理请求上限；请保留原图使用分片上传'), { expose: true, statusCode: 413 });
    chunks.push(chunk);
  }
  const source = Buffer.concat(chunks);
  if (!imageMime(source)) throw Object.assign(Error('不是支持的图片内容'), { expose: true, statusCode: 422 });
  const prepared = await prepareLosslessImage(source, { allowedMimes });
  res.writeHead(200, { 'Content-Type': prepared.mime, 'Content-Length': prepared.buffer.length, 'Cache-Control': 'no-store', 'X-Image-Compressed': String(prepared.compressed) });
  res.end(prepared.buffer);
}
