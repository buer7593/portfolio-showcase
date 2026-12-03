import { workflowHash } from './video-workflow.js';

const RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4', '21:9']);
const RESOLUTIONS = new Set(['1K', '2K', '4K']);

export function verifiedExpansionTargets(config, binding, now = Date.now()) {
  if (!binding || binding.operation !== 'image_mask_edit' || binding.maskProtocol !== 'alpha-png-v1') return [];
  let evidence;
  try { evidence = typeof config === 'string' ? JSON.parse(config) : config; } catch { return []; }
  if (!evidence || evidence.bindingSha256 !== workflowHash(binding) ||
      typeof evidence.sourceReference !== 'string' || !evidence.sourceReference.trim() || evidence.sourceReference.length > 500 ||
      !Number.isFinite(Date.parse(evidence.verifiedAt)) || Date.parse(evidence.verifiedAt) > now ||
      !Number.isFinite(Date.parse(evidence.expiresAt)) || Date.parse(evidence.expiresAt) <= now ||
      !Array.isArray(evidence.targets) || !evidence.targets.length || evidence.targets.length > 100) return [];
  const shapes = new Set();
  const settings = new Set();
  const targets = [];
  for (const item of evidence.targets) {
    if (!item || Object.keys(item).sort().join(',') !== 'height,ratio,resolution,width') return [];
    const { width, height, ratio, resolution } = item;
    if (![width, height].every(size => Number.isSafeInteger(size) && size > 0 && size <= 8192) ||
        width * height > 16 * 1024 * 1024 || !RATIOS.has(ratio) || !RESOLUTIONS.has(resolution)) return [];
    const shape = `${width}x${height}`;
    const setting = `${ratio}:${resolution}`;
    if (shapes.has(shape) || settings.has(setting)) return [];
    shapes.add(shape);
    settings.add(setting);
    targets.push({ width, height, ratio, resolution });
  }
  return targets;
}

export function expansionOutputOptions(targets, { width, height }) {
  const match = targets.find(target => target.width === width && target.height === height);
  return match ? { ratio: match.ratio, resolution: match.resolution } : null;
}
