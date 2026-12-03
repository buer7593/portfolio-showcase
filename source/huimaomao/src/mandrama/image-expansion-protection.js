import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const MAX_SIDE = 8192;
const MAX_PIXELS = 16 * 1024 * 1024;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_MASK_BYTES = 4 * 1024 * 1024;
const MAX_ENCODED_BYTES = MAX_PIXELS * 4 + 1024 * 1024;
const MAX_FEATHER = 128;
const FORMAT = new Map([
  ['image/png', { extension: '.png', demuxer: 'png_pipe', codec: 'png' }],
  ['image/jpeg', { extension: '.jpg', demuxer: 'jpeg_pipe', codec: 'mjpeg' }],
  ['image/webp', { extension: '.webp', demuxer: 'webp_pipe', codec: 'webp' }],
]);
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const executeFile = promisify(execFile);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fail(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code, expose: true });
}

function invalid(message) {
  throw fail(422, 'EXPANSION_INVALID', message);
}

function strict(value, fields, label) {
  if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).some((key) => !fields.includes(key))) {
    invalid(`${label}无效`);
  }
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid(`${label}无效`);
  return value;
}

function identity(value, label) {
  if (typeof value !== 'string' || value !== value.trim() || !value || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) invalid(`${label}无效`);
  return value;
}

function sourceBinding(value) {
  strict(value, ['assetId', 'assetVersionId', 'sha256'], '扩图原图版本');
  if (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) invalid('扩图原图或遮罩SHA无效');
  return {
    assetId: identity(value.assetId, '扩图素材ID'),
    assetVersionId: identity(value.assetVersionId, '扩图素材版本ID'),
    sha256: value.sha256,
  };
}

function dimensions(width, height, label) {
  integer(width, 1, MAX_SIDE, `${label}宽度`);
  integer(height, 1, MAX_SIDE, `${label}高度`);
  if (width * height > MAX_PIXELS) invalid(`${label}超过1600万像素`);
  return { width, height };
}

/** All coordinates are integer pixels in the padded raster, from its top left. */
export function normalizeExpansionProtection(value) {
  strict(value, ['version', 'source', 'rect', 'featherPx'], '扩图保护参数');
  if (value.version !== 1) invalid('扩图保护版本不受支持');
  strict(value.rect, ['x', 'y', 'width', 'height'], '扩图原图坐标');
  return {
    version: 1,
    source: sourceBinding(value.source),
    rect: {
      x: integer(value.rect.x, 0, MAX_SIDE - 1, '扩图原图横坐标'),
      y: integer(value.rect.y, 0, MAX_SIDE - 1, '扩图原图纵坐标'),
      ...dimensions(value.rect.width, value.rect.height, '扩图原图'),
    },
    featherPx: integer(value.featherPx, 0, MAX_FEATHER, '扩图羽化宽度'),
  };
}

function geometry(expansion, width, height) {
  const size = dimensions(width, height, '扩图目标');
  const { rect, featherPx } = expansion;
  const padding = {
    left: rect.x,
    top: rect.y,
    right: width - rect.x - rect.width,
    bottom: height - rect.y - rect.height,
  };
  if (padding.right < 0 || padding.bottom < 0) invalid('扩图原图矩形超出目标画布');
  if (!Object.values(padding).some(Boolean)) invalid('扩图目标必须在原图至少一侧留出扩展区域');
  const inset = Object.fromEntries(Object.entries(padding).map(([side, pixels]) => [side, pixels ? featherPx : 0]));
  const core = {
    x: rect.x + inset.left,
    y: rect.y + inset.top,
    width: rect.width - inset.left - inset.right,
    height: rect.height - inset.top - inset.bottom,
  };
  if (core.width < 1 || core.height < 1) invalid('羽化宽度无法保留原图内核，请缩小羽化宽度');
  return { ...size, rect, padding, inset, core, featherPx };
}

function checkedInput(asset, binding, label, expectedMime, byteLimit = MAX_SOURCE_BYTES) {
  if (!Buffer.isBuffer(asset?.buffer) || !asset.buffer.length || asset.buffer.length > byteLimit || !FORMAT.has(asset.mime) || (expectedMime && asset.mime !== expectedMime)) {
    invalid(`${label}文件或格式无效`);
  }
  if (digest(asset.buffer) !== binding.sha256) throw fail(409, 'EXPANSION_INPUT_CHANGED', `${label}字节与固定版本SHA不一致`);
  return asset;
}

async function decode(codec, asset, expected, label) {
  const image = await codec.decode(asset);
  dimensions(image?.width, image?.height, label);
  if (!Buffer.isBuffer(image.pixels) || image.pixels.length !== image.width * image.height * 4) invalid(`${label}RGBA像素不完整`);
  if (image.width !== expected.width || image.height !== expected.height) invalid(`${label}的实际尺寸与已确认尺寸不一致`);
  return image.pixels;
}

async function verifyPadded(codec, asset, layout, sourcePixels) {
  const { width, height, rect } = layout;
  const pixels = await decode(codec, asset, layout, '扩图送模型的原图');
  const startX = rect.x * 4;
  const endX = (rect.x + rect.width) * 4;
  const sourceStride = rect.width * 4;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    const sourceY = y - rect.y;
    const sourceRow = sourceY * sourceStride;
    const inSource = sourceY >= 0 && sourceY < rect.height;
    if (inSource && !pixels.subarray(row + startX, row + endX).equals(sourcePixels.subarray(sourceRow, sourceRow + sourceStride))) {
      invalid('扩图送模型的原图像素与固定原图版本不一致');
    }
    for (let x = 0; x < width * 4; x += 4) {
      if (inSource && x >= startX && x < endX) { x = endX - 4; continue; }
      if (pixels.readUInt32LE(row + x) !== 0) invalid('扩图新增区必须是纯透明像素');
    }
  }
}

async function verifyMask(codec, asset, layout) {
  const { width, height, rect } = layout;
  const pixels = await decode(codec, asset, layout, '扩图遮罩');
  for (let y = 0; y < height; y += 1) {
    const insideY = y >= rect.y && y < rect.y + rect.height;
    for (let x = 0; x < width; x += 1) {
      const inside = insideY && x >= rect.x && x < rect.x + rect.width;
      if (pixels[(y * width + x) * 4 + 3] !== (inside ? 255 : 0)) invalid('扩图遮罩范围与固定原图坐标不一致');
    }
  }
}

async function readVerifiedInputs({ binding, original, padded, mask, codec }) {
  if (binding?.alphaSemantics !== 'zero-edits') invalid('扩图遮罩透明像素的语义无效');
  const expansion = normalizeExpansionProtection(binding.expansion);
  const paddedBinding = sourceBinding(binding.source);
  const maskBinding = sourceBinding(binding.mask);
  if (new Set([expansion.source.assetId, paddedBinding.assetId, maskBinding.assetId]).size !== 3) invalid('扩图原图、补边输入和遮罩需要独立固定版本');
  const layout = geometry(expansion, binding.width, binding.height);
  checkedInput(original, expansion.source, '扩图原图');
  checkedInput(padded, paddedBinding, '扩图补边输入', 'image/png');
  checkedInput(mask, maskBinding, '扩图遮罩', 'image/png', MAX_MASK_BYTES);
  const sourcePixels = await decode(codec, original, layout.rect, '扩图原图');
  await verifyPadded(codec, padded, layout, sourcePixels);
  await verifyMask(codec, mask, layout);
  return { expansion, layout, sourcePixels, paddedBinding, maskBinding };
}

/** Preflight for estimate, confirmation and dispatch. Asset scope is checked by the caller. */
export async function verifyExpansionInputs(input) {
  const { expansion, layout } = await readVerifiedInputs(input);
  return { expansion, width: layout.width, height: layout.height, padding: layout.padding, protectedRect: layout.core };
}

async function encodeArtifact(codec, maxBytes, label, { pixels, width, height }) {
  const buffer = await codec.encode({ pixels, width, height });
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 8).equals(PNG_SIGNATURE) || buffer.length > maxBytes) {
    invalid(`${label}不能编码为允许大小内的PNG`);
  }
  return { buffer, mime: 'image/png', width, height, sha256: digest(buffer) };
}

/** Build the provider's padded input and zero-edits mask from the pinned original. */
export async function createExpansionInputs({ original, rect, target, featherPx, codec }) {
  strict(target, ['width', 'height'], '扩图目标尺寸');
  const expansion = normalizeExpansionProtection({
    version: 1,
    source: original?.binding || { assetId: original?.assetId || original?.id, assetVersionId: original?.assetVersionId, sha256: original?.sha256 },
    rect,
    featherPx,
  });
  const layout = geometry(expansion, target.width, target.height);
  const { width, height } = layout;
  checkedInput(original, expansion.source, '扩图原图');
  const pixels = await decode(codec, original, rect, '扩图原图');
  const paddedPixels = Buffer.alloc(width * height * 4);
  const maskPixels = Buffer.alloc(width * height * 4);
  const sourceStride = rect.width * 4;
  for (let y = 0; y < rect.height; y += 1) {
    const offset = y * sourceStride;
    const targetOffset = ((rect.y + y) * width + rect.x) * 4;
    pixels.copy(paddedPixels, targetOffset, offset, offset + sourceStride);
    maskPixels.fill(255, targetOffset, targetOffset + sourceStride);
  }
  const padded = await encodeArtifact(codec, MAX_SOURCE_BYTES, '扩图补边输入', { pixels: paddedPixels, width, height });
  const mask = await encodeArtifact(codec, MAX_MASK_BYTES, '扩图遮罩', { pixels: maskPixels, width, height });
  return { expansion, padded, mask };
}

function coreDigest(pixels, strideWidth, { x, y, width, height }) {
  const hash = createHash('sha256');
  for (let row = y; row < y + height; row += 1) {
    const offset = (row * strideWidth + x) * 4;
    hash.update(pixels.subarray(offset, offset + width * 4));
  }
  return hash.digest('hex');
}

/** Feather in premultiplied alpha to avoid coloring transparent boundaries. */
function blendPixel(result, resultOffset, original, originalOffset, weight) {
  const sourceAlpha = original[originalOffset + 3] * weight;
  const resultAlpha = result[resultOffset + 3] * (1 - weight);
  const alpha = sourceAlpha + resultAlpha;
  for (let channel = 0; channel < 3; channel += 1) {
    result[resultOffset + channel] = alpha ? Math.round((original[originalOffset + channel] * sourceAlpha + result[resultOffset + channel] * resultAlpha) / alpha) : 0;
  }
  result[resultOffset + 3] = Math.round(alpha);
}

function applyProtection(generated, original, layout) {
  const { rect, featherPx, inset, width, core } = layout;
  const left = inset.left;
  const right = rect.width - inset.right;
  for (let y = 0; y < rect.height; y += 1) {
    const targetRow = ((rect.y + y) * width + rect.x) * 4;
    const sourceRow = y * rect.width * 4;
    const sourceCoreRow = y >= inset.top && y < rect.height - inset.bottom;
    if (sourceCoreRow) {
      original.copy(generated, targetRow + left * 4, sourceRow + left * 4, sourceRow + right * 4);
      if (core.width === rect.width) continue;
    }
    const distanceY = Math.min(inset.top ? y : Infinity, inset.bottom ? rect.height - 1 - y : Infinity);
    for (let x = 0; x < rect.width; x += 1) {
      if (sourceCoreRow && x === left) { x = right - 1; continue; }
      const distance = Math.min(distanceY, inset.left ? x : Infinity, inset.right ? rect.width - 1 - x : Infinity);
      if (distance === 0) continue;
      const t = distance / featherPx;
      const weight = t * t * (3 - 2 * t);
      blendPixel(generated, targetRow + x * 4, original, sourceRow + x * 4, weight);
    }
  }
}

function countVisibleExpansion(pixels, { width, height, rect }) {
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    const inSourceRows = y >= rect.y && y < rect.y + rect.height;
    for (let x = 0; x < width; x += 1) {
      if (inSourceRows && x === rect.x) { x += rect.width - 1; continue; }
      if (pixels[(y * width + x) * 4 + 3] > 0) count += 1;
    }
  }
  return count;
}

/** Verify again at archive and write only a lossless PNG matching the protected pixels. */
export async function protectExpansionOutput({ generated, ...input }) {
  const { expansion, layout, sourcePixels, paddedBinding, maskBinding } = await readVerifiedInputs(input);
  if (!Buffer.isBuffer(generated?.buffer) || !generated.buffer.length || generated.buffer.length > MAX_SOURCE_BYTES || !FORMAT.has(generated.mime)) {
    throw fail(502, 'EXPANSION_RESULT_INVALID', '供应商扩图成果不是受支持的静态图片');
  }
  const providerSha256 = digest(generated.buffer);
  let resultPixels;
  try {
    const result = await input.codec.decode(generated);
    if (!result || result.width !== layout.width || result.height !== layout.height || !Buffer.isBuffer(result.pixels) || result.pixels.length !== layout.width * layout.height * 4) {
      throw fail(422, 'EXPANSION_RESULT_SIZE', '供应商没有返回已确认的完整扩图尺寸');
    }
    resultPixels = result.pixels;
  } catch (error) {
    if (error?.statusCode === 503) throw error;
    throw fail(502, error?.code === 'EXPANSION_RESULT_SIZE' ? error.code : 'EXPANSION_RESULT_INVALID',
      error?.code === 'EXPANSION_RESULT_SIZE' ? error.message : '供应商扩图成果无法完整解码');
  }
  const visibleExpandedPixels = countVisibleExpansion(resultPixels, layout);
  if (visibleExpandedPixels === 0) throw fail(502, 'EXPANSION_RESULT_EMPTY', '供应商未在扩图区域返回可见像素');
  applyProtection(resultPixels, sourcePixels, layout);
  const { width, height, rect, padding, core, featherPx } = layout;
  const originalCore = { ...core, x: core.x - rect.x, y: core.y - rect.y };
  const expectedCoreSha256 = coreDigest(sourcePixels, rect.width, originalCore);
  const expectedPixelsSha256 = digest(resultPixels);
  const buffer = await input.codec.encode({ pixels: resultPixels, width, height });
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 8).equals(PNG_SIGNATURE) || buffer.length > MAX_ENCODED_BYTES) {
    throw fail(502, 'EXPANSION_OUTPUT_VERIFY', '扩图合成结果无法编码为有效PNG');
  }
  const outputPixels = await decode(input.codec, { buffer, mime: 'image/png' }, layout, '扩图合成成果');
  const protectedCoreSha256 = coreDigest(outputPixels, width, core);
  if (protectedCoreSha256 !== expectedCoreSha256 || digest(outputPixels) !== expectedPixelsSha256) {
    throw fail(502, 'EXPANSION_OUTPUT_VERIFY', '扩图PNG回读校验失败，成果未保存');
  }
  const sha256 = digest(buffer);
  return {
    buffer,
    mime: 'image/png',
    width,
    height,
    sha256,
    proof: {
      version: expansion.version,
      source: expansion.source,
      padded: paddedBinding,
      mask: maskBinding,
      providerSha256,
      outputSha256: sha256,
      outputRgbaSha256: expectedPixelsSha256,
      width,
      height,
      sourceRect: rect,
      padding,
      visibleExpandedPixels,
      protectedRect: core,
      protectedRgbaSha256: protectedCoreSha256,
      featherPx,
      featherMethod: 'smoothstep-premultiplied-alpha-v1',
    },
  };
}

async function command(executable, args, options = {}) {
  const { stdout } = await executeFile(executable, args, { timeout: options.timeoutMs || 30000, maxBuffer: 256 * 1024, windowsHide: true });
  return options.capture ? stdout : undefined;
}

async function workingDirectory(action) {
  const directory = await mkdtemp(path.join(tmpdir(), 'hmm-image-expansion-'));
  try {
    return await action(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function isStaticPng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const bytes = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const end = offset + bytes + 12;
    if (end > buffer.length || ['acTL', 'fcTL', 'fdAT'].includes(type)) return false;
    if (type === 'IEND') return bytes === 0 && end === buffer.length;
    offset = end;
  }
  return false;
}

function isStaticWebp(buffer) {
  if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP' || buffer.readUInt32LE(4) + 8 !== buffer.length) return false;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const bytes = buffer.readUInt32LE(offset + 4);
    const end = offset + bytes + (bytes % 2) + 8;
    const type = buffer.toString('ascii', offset, offset + 4);
    if (end > buffer.length || type === 'ANIM' || type === 'ANMF' || (type === 'VP8X' && (bytes < 1 || (buffer[offset + 8] & 2)))) return false;
    offset = end;
  }
  return offset === buffer.length;
}

/** FFmpeg reads and writes local files only. No orientation, resizing or lossy encoding. */
export function createExpansionFfmpegCodec({ ffmpegPath = 'ffmpeg', ffprobePath = 'ffprobe', runCommand = command } = {}) {
  const options = { timeoutMs: 30000 };
  const ffmpegOptions = ['-nostdin', '-n', '-hide_banner', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'file'];
  async function run(executable, args, overrides = {}) {
    try {
      return await runCommand(executable, args, { ...options, ...overrides });
    } catch (error) {
      if (error?.code === 'ENOENT') throw fail(503, 'EXPANSION_CODEC_UNAVAILABLE', '当前服务缺少扩图像素解码工具');
      throw fail(422, 'EXPANSION_CODEC_FAILED', '扩图输入无法完整解码或编码');
    }
  }
  return {
    async decode({ buffer, mime }) {
      const format = FORMAT.get(mime);
      if (!format || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_ENCODED_BYTES) invalid('扩图输入大小或图片格式无效');
      if (mime === 'image/png' && !isStaticPng(buffer)) invalid('扩图仅支持完整的静态PNG');
      if (mime === 'image/webp' && !isStaticWebp(buffer)) invalid('扩图仅支持完整的静态WebP');
      return workingDirectory(async (directory) => {
        const file = path.join(directory, `source${format.extension}`);
        const raw = path.join(directory, 'source.rgba');
        await writeFile(file, buffer, { flag: 'wx', mode: 0o600 });
        const probe = JSON.parse(await run(ffprobePath, ['-v', 'error', '-protocol_whitelist', 'file', '-f', format.demuxer, '-show_streams', '-of', 'json', file], { capture: true }));
        const streams = probe.streams || [];
        const stream = streams[0];
        if (streams.length !== 1 || stream?.codec_name !== format.codec || Number(stream.nb_frames || 1) > 1) invalid('扩图仅支持PNG、JPEG和WebP静态图片');
        const { width, height } = dimensions(stream.width, stream.height, '扩图图片');
        await run(ffmpegPath, [...ffmpegOptions, '-noautorotate', '-f', format.demuxer, '-i', file, '-map', '0:v:0', '-frames:v', '1', '-pix_fmt', 'rgba', '-threads', '1', '-f', 'rawvideo', raw]);
        if ((await stat(raw)).size !== width * height * 4) invalid('扩图图片的RGBA像素不完整');
        return { width, height, pixels: await readFile(raw) };
      });
    },
    async encode({ pixels, width, height }) {
      dimensions(width, height, '扩图PNG');
      if (!Buffer.isBuffer(pixels) || pixels.length !== width * height * 4) invalid('扩图PNG的RGBA像素不完整');
      return workingDirectory(async (directory) => {
        const raw = path.join(directory, 'source.rgba');
        const png = path.join(directory, 'result.png');
        await writeFile(raw, pixels, { flag: 'wx', mode: 0o600 });
        await run(ffmpegPath, [...ffmpegOptions, '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${width}x${height}`, '-i', raw,
          '-frames:v', '1', '-c:v', 'png', '-pix_fmt', 'rgba', '-threads', '1', '-flags:v', '+bitexact', '-compression_level', '6', '-f', 'image2', '-update', '1', png]);
        if ((await stat(png)).size > MAX_ENCODED_BYTES) invalid('扩图PNG超出允许体积');
        return readFile(png);
      });
    },
  };
}
