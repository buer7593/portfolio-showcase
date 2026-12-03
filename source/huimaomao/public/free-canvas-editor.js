import { freeCanvasTitle, saveFreeCanvasTitle } from './free-canvas-hub.js?v=20261202-jimeng-visual-v3';
import {
  applyCanvasGenerationState, canvasOperationNeedsReconcile, generationSlotLabel, makeCanvasGenerationJob,
  outstandingCanvasGenerationSlots, rejectCanvasOperation
} from './free-canvas-generation-state.js?v=20261130-canvas-direct';

const MAX_LAYERS = 500;
const MAX_SIZE = 16384;
const MAX_EXPORT_AREA = 64 * 1024 * 1024;
const LEVELS = { image: '图片', text: '文字', frame: '画框', group: '编组' };
const BLENDS = [
  ['source-over', '正常'], ['multiply', '正片叠底'], ['screen', '滤色'], ['overlay', '叠加'],
  ['darken', '变暗'], ['lighten', '变亮'], ['soft-light', '柔光'], ['hard-light', '强光'],
  ['color-dodge', '颜色减淡'], ['color-burn', '颜色加深'], ['difference', '差值'], ['exclusion', '排除'],
  ['hue', '色相'], ['saturation', '饱和度'], ['color', '颜色'], ['luminosity', '明度'],
];
// An empty image uses the existing frame shape until an asset is available.
const DRAFT_IMAGE_PREFIX = 'image-placeholder:';
const isImageDraft = layer => layer?.type === 'frame' && layer.id.startsWith(DRAFT_IMAGE_PREFIX);
const isImageNode = layer => layer?.type === 'image' || isImageDraft(layer);
const FONT = 'Arial, Microsoft YaHei, sans-serif';
const FULL_CROP = { x: 0, y: 0, width: 1, height: 1 };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const copy = (value) => structuredClone(value);
function media(id, variant, assetVersionId, projectId) {
  const query = new URLSearchParams({ id, variant, delivery: 'canvas' });
  if (assetVersionId) query.set('assetVersionId', assetVersionId);
  if (projectId) query.set('projectId', projectId);
  return `/api/asset-library/media?${query}`;
}
const initialDocument = () => ({ viewport: { x: 0, y: 0, zoom: 1 }, layers: [] });

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(text, label) {
  const element = createElement('button', '', text);
  element.type = 'button';
  if (label) {
    element.title = label;
    element.setAttribute('aria-label', label);
  }
  return element;
}

const iconShapes = {
  select: '<path d="m5 3 14 9-7 1.5L9 20 5 3Z"/>',
  hand: '<path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-2c-3 0-4-2-6-5l-2-3a1.5 1.5 0 0 1 2-2l2 1Z"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="9" r="1.3"/><path d="m4 16 4-4 4 4 3-3 5 5"/>',
  imageAdd: '<path d="M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M15 6h6m-3-3v6M4 16l4-4 4 4 3-3 5 5"/>',
  assets: '<path d="M8 6 6 4H3.8C2.8 4 2 4.8 2 5.8v12.4c0 1 .8 1.8 1.8 1.8h16.4c1 0 1.8-.8 1.8-1.8V7.8c0-1-.8-1.8-1.8-1.8H8Z"/><path d="m7 15 3-3 3 3 2-2 3 3"/>',
  text: '<path d="M5 7V5h14v2M12 5v14m-4 0h8"/>',
  frame: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  undo: '<path d="m8 5-5 5 5 5m-5-5h11a6 6 0 0 1 6 6v2"/>',
  redo: '<path d="m16 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v2"/>',
  upload: '<path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4M12 16V4m-5 5 5-5 5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  fit: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  map: '<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2V6Zm6-2v14m6-12v14"/>',
};
function icon(name) {
  const template = createElement('template');
  template.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconShapes[name]}</svg>`;
  return template.content.firstElementChild;
}
function iconButton(name, label) {
  const control = button('', label);
  control.className = 'fce-icon-button';
  control.removeAttribute('title');
  control.dataset.tooltip = label;
  control.append(icon(name));
  return control;
}

function hierarchy(layers) {
  const children = new Map();
  for (const layer of layers) {
    const parent = layer.parentId || null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(layer);
  }
  return (parent = null) => children.get(parent) || [];
}

function assetsFrom(result) {
  if (Array.isArray(result)) return result.flatMap(assetsFrom);
  if (typeof result === 'string') return [{ id: result }];
  if (!result || typeof result !== 'object') return [];
  if (result.assets || result.results || result.asset) return assetsFrom(result.assets || result.results || result.asset);
  const id = result.assetId || result.id;
  if (!id || (result.mimeType && !result.mimeType.startsWith('image/')) || result.mediaKind === 'video' || result.type === 'video') return [];
  return [{ ...result, id }];
}

function sourceNodes(snapshot) {
  return (snapshot.canvas?.nodes || []).filter((node) => node.data?.assetId && ['image', 'reference'].includes(node.data.kind));
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片读取失败'));
    image.src = url;
  });
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function displayName(layer) {
  return layer.name || LEVELS[layer.type];
}

function numbers(layer) {
  return {
    x: layer.x, y: layer.y, width: layer.width, height: layer.height,
    rotation: layer.rotation || 0, scaleX: layer.scaleX ?? 1, scaleY: layer.scaleY ?? 1,
    opacity: layer.opacity ?? 1, visible: !layer.hidden,
    globalCompositeOperation: layer.blendMode || 'source-over',
  };
}

function croppedImage(image, crop = FULL_CROP) {
  return {
    image,
    cropX: crop.x * image.naturalWidth,
    cropY: crop.y * image.naturalHeight,
    cropWidth: crop.width * image.naturalWidth,
    cropHeight: crop.height * image.naturalHeight,
  };
}

function makeNode(Konva, layer, { interactive, image, locked = false }) {
  const attrs = { ...numbers(layer), listening: interactive, draggable: interactive && !locked };
  if (isImageDraft(layer)) return new Konva.Rect({ ...attrs, fill: '#181a1f', cornerRadius: 15 });
  if (layer.type === 'image') {
    const visual = image ? croppedImage(image, layer.crop) : { fill: '#292f34', stroke: '#46505a', strokeWidth: 1, dash: [6, 4] };
    return new Konva.Image({ ...attrs, ...visual });
  }
  if (layer.type === 'text') {
    return new Konva.Text({ ...attrs, text: layer.text || '', fontFamily: layer.fontFamily || FONT, fontSize: layer.fontSize || 48, fill: layer.fill || '#edf3f5', wrap: 'word', lineHeight: 1.2 });
  }
  const frame = layer.type === 'frame';
  const group = new Konva.Group({ ...attrs, ...(frame ? { clip: { x: 0, y: 0, width: layer.width, height: layer.height } } : {}) });
  if (frame) {
    group.add(new Konva.Rect({ width: layer.width, height: layer.height, fill: layer.fill && layer.fill !== 'transparent' ? layer.fill : (interactive ? '#ffffff08' : 'transparent'), ...(interactive ? { stroke: '#7a9aa9', strokeWidth: 2, strokeScaleEnabled: false, dash: [5, 4] } : {}) }));
  }
  return group;
}

function bitmap(width, height) {
  const bitmap = createElement('canvas');
  bitmap.width = width;
  bitmap.height = height;
  return bitmap;
}

function pngBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('浏览器无法生成图片。'));
  }, 'image/png'));
}

function paintStroke(context, stroke, width, height) {
  const [first, ...points] = stroke.points;
  const x = first.x * width;
  const y = first.y * height;
  if (stroke.shape === 'rectangle') {
    const end = points.at(-1);
    if (end) context.fillRect(x, y, (end.x - first.x) * width, (end.y - first.y) * height);
    return;
  }
  const diameter = stroke.size * Math.max(width, height);
  context.lineWidth = diameter;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  if (points.length) {
    context.moveTo(x, y);
    for (const point of points) context.lineTo(point.x * width, point.y * height);
    context.stroke();
  } else {
    context.arc(x, y, diameter / 2, 0, Math.PI * 2);
    context.fill();
  }
}

async function refineDialog(root, image, tool, title, expansionTargets = []) {
  const expanding = tool === 'expand';
  const cleanup = tool === 'cleanup';
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;
  const maxSide = 8192;
  const maxArea = 16 * 1024 * 1024;
  const fits = (width, height) => width <= maxSide && height <= maxSide && width * height <= maxArea;
  if (!fits(sourceWidth, sourceHeight)) throw new Error('此工具支持最长边不超过 8192 像素、总面积不超过 1600 万像素的图片。');
  const targets = expansionTargets.filter(({ width, height }) => fits(width, height)
    && width >= sourceWidth && height >= sourceHeight && (width > sourceWidth || height > sourceHeight));
  if (expanding && !targets.length) throw new Error('当前可用的扩图尺寸无法容纳这张原图。');
  const dialog = createElement('dialog', 'fce-dialog');
  dialog.setAttribute('aria-label', title);
  const form = createElement('form', 'fce-dialog-form');
  const heading = createElement('header');
  const close = button('关闭');
  heading.append(createElement('h2', '', title), close);
  const previewBox = createElement('div', 'fce-mask-area');
  const preview = bitmap(1, 1);
  preview.setAttribute('aria-label', expanding ? '扩图尺寸预览' : '遮罩绘制区');
  preview.classList.toggle('fce-mask-paint', !expanding);
  previewBox.append(preview);
  const controls = createElement('div', expanding ? 'fce-expansion-fields' : 'fce-row-actions');
  const status = createElement('p', 'fce-muted');
  status.setAttribute('role', 'status');
  const error = createElement('p', 'fce-refine-error');
  error.setAttribute('role', 'alert');
  const prompt = createElement('textarea');
  prompt.placeholder = expanding ? '描述要补全的画面' : '描述如何修改标记区域';
  prompt.setAttribute('aria-label', '修改提示词');
  prompt.maxLength = 4000;
  if (cleanup) prompt.value = '移除标记区域内的瑕疵或多余内容，自然补全并保持其余区域。';
  const footer = createElement('footer');
  const prepare = button('继续');
  prepare.type = 'submit';
  prepare.className = 'fce-primary';
  footer.append(prepare);
  form.append(heading, controls, previewBox, status, prompt, error, footer);
  dialog.append(form);
  root.append(dialog);
  const strokes = [];
  let stroke;
  let pointer;
  let submitting = false;
  const padding = { left: 0, top: 0, right: 0, bottom: 0 };
  const targetSelect = expanding ? createElement('select') : null;
  const shape = createElement('select');
  shape.setAttribute('aria-label', '遮罩工具');
  shape.add(new Option('画笔', 'brush'));
  shape.add(new Option('矩形选区', 'rectangle'));
  const brush = labeledInput('画笔宽度（%）', { type: 'number', min: 1, max: 30, value: 5 });
  const reset = button('清空遮罩');
  const undo = button('撤回笔划');
  const context = preview.getContext('2d');
  const dimensions = () => ({ width: sourceWidth + padding.left + padding.right, height: sourceHeight + padding.top + padding.bottom });

  function draw() {
    const { width, height } = dimensions();
    const scale = Math.min(660 / width, 360 / height, 1);
    const displayWidth = Math.max(1, Math.round(width * scale));
    const displayHeight = Math.max(1, Math.round(height * scale));
    if (preview.width !== displayWidth) preview.width = displayWidth;
    if (preview.height !== displayHeight) preview.height = displayHeight;
    context.clearRect(0, 0, displayWidth, displayHeight);
    context.fillStyle = '#526e80';
    if (expanding) context.fillRect(0, 0, displayWidth, displayHeight);
    context.drawImage(image, padding.left * scale, padding.top * scale, sourceWidth * scale, sourceHeight * scale);
    context.fillStyle = context.strokeStyle = '#ff9e789e';
    for (const item of strokes) paintStroke(context, item, displayWidth, displayHeight);
    if (stroke) paintStroke(context, stroke, displayWidth, displayHeight);
    const target = targets.find(item => item.width === width && item.height === height);
    if (targetSelect) targetSelect.value = target ? `${width}x${height}` : '';
    status.textContent = expanding
      ? `输出尺寸 ${width} × ${height} 像素。${target ? '浅蓝区域将由模型补全。' : '请选择可用尺寸，或将四边调整到该尺寸。'}`
      : '橙色区域会重新生成。原图将保留。';
    reset.disabled = undo.disabled = strokes.length === 0;
    prepare.disabled = submitting || (expanding ? !target : strokes.length === 0);
  }

  function getPoint(event) {
    const rect = preview.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1), y: clamp((event.clientY - rect.top) / rect.height, 0, 1) };
  }

  if (expanding) {
    const targetField = createElement('label', 'fce-field');
    targetSelect.setAttribute('aria-label', '可用输出尺寸');
    const placeholder = new Option('请选择输出尺寸', '');
    placeholder.disabled = true;
    targetSelect.add(placeholder);
    for (const { width, height, resolution } of targets) {
      targetSelect.add(new Option(`${width} × ${height} · ${resolution}`, `${width}x${height}`));
    }
    targetField.append(createElement('span', '', '可用输出尺寸'), targetSelect);
    controls.before(targetField);
    const paddingInputs = {};
    for (const [name, edge] of [['左侧', 'left'], ['上方', 'top'], ['右侧', 'right'], ['下方', 'bottom']]) {
      const field = labeledInput(`${name}（px）`, { type: 'number', min: 0, max: maxSide, value: 0 });
      const input = field.querySelector('input');
      input.addEventListener('input', () => { padding[edge] = clamp(Number.parseInt(input.value, 10) || 0, 0, maxSide); draw(); });
      paddingInputs[edge] = input;
      controls.append(field);
    }
    targetSelect.addEventListener('change', () => {
      const [width, height] = targetSelect.value.split('x').map(Number);
      padding.left = Math.floor((width - sourceWidth) / 2);
      padding.top = Math.floor((height - sourceHeight) / 2);
      padding.right = width - sourceWidth - padding.left;
      padding.bottom = height - sourceHeight - padding.top;
      for (const [edge, input] of Object.entries(paddingInputs)) input.value = padding[edge];
      draw();
    });
  } else {
    controls.append(shape, brush, undo, reset);
    reset.addEventListener('click', () => { strokes.length = 0; draw(); });
    undo.addEventListener('click', () => { strokes.pop(); draw(); });
    shape.addEventListener('change', () => { brush.hidden = shape.value === 'rectangle'; });
    preview.addEventListener('pointerdown', (event) => {
      if (submitting || event.button !== 0 || stroke) return;
      event.preventDefault();
      pointer = event.pointerId;
      preview.setPointerCapture(pointer);
      stroke = { shape: shape.value, size: clamp(Number(brush.querySelector('input').value) || 5, 1, 30) / 100, points: [getPoint(event)] };
      draw();
    });
    preview.addEventListener('pointermove', (event) => {
      if (!stroke || pointer !== event.pointerId) return;
      if (stroke.shape === 'rectangle') stroke.points[1] = getPoint(event);
      else stroke.points.push(getPoint(event));
      draw();
    });
    const finish = (event) => {
      if (!stroke || pointer !== event.pointerId) return;
      if (event.type === 'pointerup') {
        if (stroke.shape === 'rectangle') {
          const point = getPoint(event);
          if (Math.abs(point.x - stroke.points[0].x) * sourceWidth >= 1 && Math.abs(point.y - stroke.points[0].y) * sourceHeight >= 1) {
            stroke.points[1] = point;
            strokes.push(stroke);
          }
        } else strokes.push(stroke);
      }
      stroke = null;
      pointer = null;
      draw();
    };
    preview.addEventListener('pointerup', finish);
    preview.addEventListener('pointercancel', finish);
    preview.addEventListener('lostpointercapture', finish);
  }
  draw();
  return new Promise((resolve) => {
    let result = null;
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(result); }, { once: true });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (prepare.disabled) return;
      const instruction = prompt.value.trim();
      if (!instruction) {
        error.textContent = '请输入修改提示词。';
        prompt.focus();
        return;
      }
      submitting = true;
      close.disabled = true;
      error.textContent = '';
      draw();
      const { width, height } = dimensions();
      try {
        if (expanding) {
          result = { prompt: instruction, expansion: {
            version: 1,
            rect: { x: padding.left, y: padding.top, width: sourceWidth, height: sourceHeight },
            target: { width, height },
            featherPx: Math.min(16, Math.floor(Math.min(sourceWidth, sourceHeight) / 4))
          } };
          dialog.close();
          return;
        }
        const mask = bitmap(width, height);
        const alpha = mask.getContext('2d');
        alpha.fillStyle = cleanup ? '#000' : '#fff';
        alpha.fillRect(0, 0, width, height);
        alpha.fillStyle = alpha.strokeStyle = '#fff';
        if (!cleanup) alpha.globalCompositeOperation = 'destination-out';
        for (const item of strokes) paintStroke(alpha, item, width, height);
        if (cleanup) {
          const pixels = alpha.getImageData(0, 0, width, height);
          for (let offset = 0; offset < pixels.data.length; offset += 4) {
            const shade = pixels.data[offset] >= 128 ? 255 : 0;
            pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = shade;
          }
          alpha.putImageData(pixels, 0, 0);
        }
        const maskBlob = await pngBlob(mask);
        if (maskBlob.size > 4 * 1024 * 1024) throw new Error('遮罩超过 4 MB，请缩小标记范围或简化笔划。');
        if (!dialog.open) return;
        result = { prompt: instruction, maskBlob, width, height };
        dialog.close();
      } catch (cause) {
        error.textContent = cause.message;
        submitting = false;
        close.disabled = false;
        draw();
      }
    });
    dialog.showModal();
  });
}

function labeledInput(label, attributes, onChange) {
  const wrapper = createElement('label', 'fce-field');
  wrapper.append(createElement('span', '', label));
  const input = createElement('input');
  Object.assign(input, attributes);
  wrapper.append(input);
  if (onChange) input.addEventListener('change', () => onChange(input.value, input));
  return wrapper;
}

let editorStyle;
function loadEditorStyle() {
  if (!editorStyle) editorStyle = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./free-canvas-editor.css?v=20261202-jimeng-visual-v3', import.meta.url);
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', () => {
      link.remove();
      editorStyle = undefined;
      reject(new Error('自由画布样式暂时无法加载。'));
    }, { once: true });
    document.head.append(link);
  });
  return editorStyle;
}

export async function mountFreeCanvasEditor(container, options) {
  const [{ default: Konva }] = await Promise.all([import('./vendor/konva.js'), loadEditorStyle()]);
  const snapshot = options.project;
  const readOnly = options.readOnly === true || options.workspace?.canWrite === false || snapshot.workspace?.canWrite === false;
  const projectId = snapshot.project.id;
  const teamScoped = (options.workspace || snapshot.workspace)?.kind === 'team';
  const projectPath = `/api/creative/projects/${encodeURIComponent(projectId)}`;
  let revision = snapshot.pixelCanvas?.revision ?? 0;
  let canvas = copy(snapshot.pixelCanvas?.document || initialDocument());
  let savedVersion = 0;
  let editVersion = 0;
  let inFlight = null;
  let saveTimer;
  let conflict = false;
  let disposed = false;
  let selected = new Set();
  let mode = 'select';
  let spaceDown = false;
  let busy = '';
  let message = '';
  let undo = [];
  let redo = [];
  let stageNodes = new Map();
  let previewNodes = new Map();
  let previewFrame;
  let mediaFailures = new Set();
  const imageCache = new Map();
  const cleanup = new AbortController();
  const root = createElement('section', 'free-canvas-editor');
  root.setAttribute('aria-label', '自由画布');

  const header = createElement('header', 'fce-header');
  const back = button('‹ 返回', '返回创意工作区');
  const identity = createElement('div', 'fce-identity');
  const brand = createElement('img', 'fce-brand');
  brand.src = '/logo.svg';
  brand.alt = '绘猫猫';
  const title = createElement('input', 'fce-title');
  title.type = 'text';
  title.value = freeCanvasTitle(snapshot.project);
  title.maxLength = 120;
  title.readOnly = readOnly;
  title.setAttribute('aria-label', '画布标题');
  title.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) title.blur();
    if (event.key === 'Escape') { title.value = freeCanvasTitle(snapshot.project); title.blur(); }
  });
  title.addEventListener('change', () => {
    const next = title.value.trim() || freeCanvasTitle(snapshot.project);
    try { saveFreeCanvasTitle(projectId, next); title.value = next; }
    catch { title.value = freeCanvasTitle(snapshot.project); showNotice('浏览器未能保存画布标题。'); }
  });
  identity.append(brand, title);
  const saveStatus = createElement('span', 'fce-save-status', '已保存');
  saveStatus.setAttribute('role', 'status');
  const retry = button('重试保存');
  const recover = button('载入最新版本');
  const backup = button('下载当前编辑');
  const exportButton = button('导出 PNG');
  exportButton.className = 'fce-primary';
  const drawerProgressBtn = button('进度');
  drawerProgressBtn.hidden = true;
  const headerLeft = createElement('div', 'fce-header-group');
  const headerRight = createElement('div', 'fce-header-group');
  headerRight.classList.add('fce-header-actions');
  headerLeft.append(back, identity, saveStatus, retry, backup, recover);
  headerRight.append(drawerProgressBtn, exportButton);
  header.append(headerLeft, headerRight);
  const agentToggle = button('Agent 对话');
  agentToggle.setAttribute('aria-controls', 'projectConversationDock');
  agentToggle.setAttribute('aria-expanded', 'false');
  function showAgentError(error) { showNotice(error.message || 'Agent 对话暂时无法打开。'); }
  if (options.onAgentToggle) {
    headerRight.append(agentToggle);
    agentToggle.addEventListener('click', async () => {
      agentToggle.disabled = true;
      try { await options.onAgentToggle(agentToggle.getAttribute('aria-expanded') !== 'true'); }
      catch (error) { showAgentError(error); }
      finally { agentToggle.disabled = false; }
    });
  }

  const body = createElement('div', 'fce-body');
  const tools = createElement('div', 'fce-tools');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', '画布工具');
  const selectButton = iconButton('select', '选择（V）');
  const panButton = iconButton('hand', '移动视图（H 或按住空格）');
  const addImageButton = iconButton('imageAdd', '新建图片节点');
  const assetButton = iconButton('assets', '从素材库添加图片');
  const textButton = iconButton('text', '添加文字（T）');
  const frameButton = iconButton('frame', '添加画框（F）');
  const importButton = iconButton('upload', '导入创意节点中的图片素材');
  const layersToggle = iconButton('layers', '展开或收起图层与属性抽屉');
  layersToggle.setAttribute('aria-pressed', 'false');
  const undoButton = iconButton('undo', '撤销（Ctrl 或 Cmd + Z）');
  const redoButton = iconButton('redo', '重做（Ctrl 或 Cmd + Shift + Z）');
  tools.append(selectButton, panButton, createElement('hr'), addImageButton, assetButton, textButton, frameButton,
    importButton, layersToggle, createElement('hr'), undoButton, redoButton);

  const work = createElement('div', 'fce-work');
  const stageHost = createElement('div', 'fce-stage');
  stageHost.tabIndex = 0;
  stageHost.setAttribute('aria-label', '绘图区域，使用图层列表可通过键盘编辑');
  const nodeUI = createElement('div', 'fce-node-ui');
  const pendingUI = createElement('div', 'fce-node-ui fce-pending-ui');
  const creationMenu = createElement('div', 'fce-popover fce-create-menu');
  creationMenu.hidden = true;
  creationMenu.setAttribute('aria-label', '新建节点');
  const hud = createElement('div', 'fce-hud');
  const quickMode = iconButton('select', '切换选择与抓手工具');
  const zoomOut = button('−', '缩小（−）');
  const zoomIn = button('+', '放大（+）');
  const zoomLabel = button('100%', '缩放到 100%');
  const fit = iconButton('fit', '适合画面');
  const toggleMap = iconButton('map', '小地图');
  toggleMap.setAttribute('aria-pressed', 'false');
  const minimap = button('', '小地图，点击跳转画布位置');
  minimap.className = 'fce-minimap';
  minimap.hidden = true;
  const mapCanvas = bitmap(170, 107);
  minimap.append(mapCanvas);
  hud.append(quickMode, zoomOut, zoomLabel, zoomIn, fit, toggleMap);
  const selectionBar = createElement('div', 'fce-selection-bar');
  selectionBar.hidden = true;
  const notice = createElement('div', 'fce-notice');
  notice.setAttribute('role', 'status');
  work.append(stageHost, pendingUI, nodeUI, selectionBar, creationMenu, notice, hud, minimap);

  const side = createElement('aside', 'fce-side');
  side.setAttribute('aria-label', '图层和属性');
  side.hidden = true;
  const setDrawerOpen = (open) => {
    side.hidden = !open;
    layersToggle.setAttribute('aria-pressed', String(!side.hidden));
  };
  layersToggle.addEventListener('click', () => setDrawerOpen(side.hidden));
  drawerProgressBtn.addEventListener('click', () => setDrawerOpen(true));
  const layerHead = createElement('div', 'fce-layer-head');
  const layerCount = createElement('span', 'fce-layer-count');
  const groupButton = button('编组', '编组选中图层（Ctrl 或 Cmd + G）');
  const ungroupButton = button('解组', '解组选中图层（Ctrl 或 Cmd + Shift + G）');
  const closeDrawer = button('×', '收起抽屉');
  closeDrawer.addEventListener('click', () => setDrawerOpen(false));
  layerHead.append(createElement('h2', '', '图层'), layerCount, groupButton, ungroupButton, closeDrawer);
  const layerList = createElement('ul', 'fce-layers');
  layerList.setAttribute('aria-label', '图层列表');
  const inspector = createElement('div', 'fce-inspector');
  const progress = createElement('section', 'fce-generation-progress');
  progress.setAttribute('aria-label', '生成进度');
  const progressHeading = createElement('div', 'fce-progress-heading');
  const refreshProgress = button('查询进度');
  const progressNote = createElement('p', 'fce-progress-note');
  progressNote.setAttribute('role', 'status');
  const progressList = createElement('ul');
  progressHeading.append(createElement('h2', '', '生成进度'), refreshProgress);
  progress.append(progressHeading, progressNote, progressList);
  side.append(layerHead, layerList, inspector, progress);
  body.append(tools, work, side);
  root.append(header, body);
  container.append(root);

  const stage = new Konva.Stage({ container: stageHost, width: 1, height: 1 });
  const scene = new Konva.Layer();
  const world = new Konva.Group();
  const transformer = new Konva.Transformer({
    borderStroke: '#a3d8ec', anchorStroke: '#a3d8ec', anchorFill: '#182931', anchorSize: 8,
    anchorCornerRadius: 2, rotateAnchorOffset: 26, flipEnabled: false, ignoreStroke: true,
    boundBoxFunc(previous, next) { return next.width < 6 || next.height < 6 ? previous : next; },
  });
  const guides = new Konva.Group({ listening: false });
  const guideX = new Konva.Line({ stroke: '#8ccee9', strokeWidth: 1, dash: [4, 4], visible: false });
  const guideY = guideX.clone();
  guides.add(guideX, guideY);
  scene.add(world, guides, transformer);
  stage.add(scene);

  let generationPrompt;
  let generatePanel;
  let updateComposer = () => {};
  let focusedGeneration;
  const draftNodes = new Map();
  const pendingNodes = new Map();
  const selectLayer = (id) => canvas.layers.find((layer) => layer.id === id);
  const getImage = (assetId, variant, assetVersionId) => {
    const url = media(assetId, variant, assetVersionId, teamScoped || assetVersionId ? snapshot.project.assetProjectId : undefined);
    if (!imageCache.has(url)) {
      const loading = loadImage(url).catch((error) => {
        imageCache.delete(url);
        throw error;
      });
      imageCache.set(url, loading);
    }
    return imageCache.get(url);
  };

  function showNotice(text = '') {
    message = text;
    if (disposed) return;
    const failures = mediaFailures.size ? `${mediaFailures.size} 个图片素材无法读取。` : '';
    notice.textContent = [text, failures].filter(Boolean).join(' ');
    notice.hidden = !notice.textContent;
  }

  function saveState(value, error = false) {
    if (disposed) return;
    saveStatus.textContent = value;
    saveStatus.classList.toggle('fce-save-error', error);
    retry.hidden = !error || conflict;
    recover.hidden = !conflict;
    backup.hidden = !conflict;
  }

  function markDirty() {
    if (readOnly) return;
    editVersion += 1;
    if (conflict) return;
    if (!inFlight) saveState('等待保存');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { flush(); }, 650);
  }

  async function flush() {
    if (readOnly) return true;
    clearTimeout(saveTimer);
    if (conflict) return false;
    if (inFlight) return inFlight;
    if (savedVersion === editVersion) return true;
    inFlight = Promise.resolve().then(async () => {
      try {
        while (savedVersion !== editVersion) {
          const sentVersion = editVersion;
          const draft = copy(canvas);
          saveState('保存中…');
          const response = await options.request(`${projectPath}/pixel-canvas`, { method: 'PATCH', body: { revision, document: draft } });
          if (!Number.isInteger(response?.pixelCanvas?.revision) || response.pixelCanvas.revision < revision) {
            throw new Error('保存回执缺少有效的画布版本');
          }
          revision = response.pixelCanvas.revision;
          savedVersion = sentVersion;
        }
        saveState('已保存');
        return true;
      } catch (error) {
        conflict = error?.status === 409 || error?.statusCode === 409 || /CONFLICT|REVISION_MISMATCH/.test(error?.code || '');
        saveState(conflict ? '其他窗口已更新' : '保存失败', true);
        showNotice(conflict ? '当前编辑仍保留。可以先下载编辑，再载入最新版本。' : error.message || '请重试保存。');
        return false;
      } finally {
        inFlight = null;
      }
    });
    return inFlight;
  }

  function commit(change) {
    if (readOnly) return;
    const before = copy(canvas.layers);
    change();
    if (JSON.stringify(before) === JSON.stringify(canvas.layers)) return;
    undo.push(before);
    if (undo.length > 60) undo.shift();
    redo = [];
    markDirty();
    render();
  }

  function stepHistory(from, to) {
    if (readOnly || !from.length) return;
    if (from.at(-1).length + outstandingCanvasGenerationSlots(canvas).length > MAX_LAYERS) {
      showNotice('当前生成批次仍需要空余图层。等结果回填或移除图层后再试。');
      return;
    }
    to.push(canvas.layers);
    canvas.layers = from.pop();
    markDirty();
    render();
  }

  let generationTimer;
  let generationQuery;
  let reconcileOffset = 0;
  let generationQueryError = '';
  const activeSubmissions = new Set();
  const inaccessibleOperations = new Set();
  const pendingOperations = () => (canvas.generationJobs || []).filter(job =>
    job.operationId && !activeSubmissions.has(job.operationId) && !inaccessibleOperations.has(job.operationId)
    && outstandingCanvasGenerationSlots({ generationJobs: [job] }).length);

  function scheduleGenerationQuery(delay = 6000) {
    clearTimeout(generationTimer);
    if (readOnly || disposed || conflict || document.hidden || !options.readOperationState || !pendingOperations().length) return;
    generationTimer = setTimeout(() => { void queryGeneration(); }, delay);
  }

  function renderGenerationProgress() {
    if (disposed) return;
    const jobs = canvas.generationJobs || [];
    progress.hidden = !jobs.length;
    drawerProgressBtn.hidden = !jobs.length;
    if (jobs.length) drawerProgressBtn.textContent = `进度 (${jobs.length})`;
    pendingNodes.clear();
    const rows = [];
    for (const job of [...jobs].reverse()) {
      const row = createElement('li', 'fce-generation-job');
      if (job.operationId) row.dataset.operationId = job.operationId;
      else row.dataset.confirmationId = job.confirmationId;
      const head = createElement('div', 'fce-row-actions');
      head.append(createElement('strong', '', job.title || 'AI 生图'));
      const active = job.slots.some(slot => ['awaiting_submission', 'pending', 'submitting', 'queued', 'running', 'archiving'].includes(slot.state));
      if (!readOnly && !active) {
        const dismiss = button('移除占位');
        dismiss.addEventListener('click', () => {
          canvas = { ...canvas, generationJobs: (canvas.generationJobs || []).filter(item => item !== job) };
          render();
          markDirty();
        });
        head.append(dismiss);
      }
      row.append(head);
      const statuses = createElement('div', 'fce-job-slots');
      for (const slot of job.slots) {
        const state = generationSlotLabel[slot.state];
        const slotLabel = createElement('span', 'fce-job-slot', `${slot.index + 1} ${state}`);
        slotLabel.dataset.state = slot.state;
        if (slot.error) slotLabel.append(createElement('small', '', slot.error));
        statuses.append(slotLabel);
        if (['succeeded', 'cancelled'].includes(slot.state)) continue;
        const failed = slot.state === 'failed';
        const tile = createElement('div', `fce-node-card fce-generation-tile${failed ? ' is-failed' : ' is-generating'}`);
        tile.setAttribute('role', 'status');
        tile.append(icon('image'), createElement('span', '', state));
        if (slot.error) tile.title = slot.error;
        pendingNodes.set(tile, slot);
      }
      row.append(statuses);
      rows.push(row);
    }
    progressList.replaceChildren(...rows);
    progressNote.textContent = generationQueryError;
    refreshProgress.hidden = readOnly || !options.readOperationState || !pendingOperations().length;
    refreshProgress.disabled = Boolean(generationQuery) || conflict;
    pendingUI.replaceChildren(...pendingNodes.keys());
    positionNodeUI();
  }

  function acceptGenerationState(state) {
    if (readOnly || disposed || conflict || Konva.isDragging() || transformer.isTransforming()) return;
    const projected = applyCanvasGenerationState(canvas, state);
    if (!projected) return;
    canvas = projected.document;
    if (projected.addedLayers.length) {
      const result = focusedGeneration && projected.addedLayers.find(layer => layer.id === focusedGeneration.resultId);
      if (result) {
        result.name = focusedGeneration.name;
        if (!selected.size) selected = new Set([result.id]);
        focusedGeneration = undefined;
      }
      // A result is an asynchronous insertion, independent of the user's last edit.
      for (const stack of [undo, redo]) for (const past of stack) past.push(...copy(projected.addedLayers));
      render();
    } else renderGenerationProgress();
    markDirty();
  }

  async function queryGeneration() {
    if (generationQuery || readOnly || disposed || conflict || !options.readOperationState) return;
    const pending = pendingOperations();
    if (!pending.length) return;
    clearTimeout(generationTimer);
    generationQueryError = '';
    generationQuery = Promise.resolve().then(async () => {
      const start = reconcileOffset % pending.length;
      const page = [...pending.slice(start), ...pending.slice(0, start)].slice(0, 4);
      reconcileOffset += page.length;
      for (const { operationId, tool } of page) {
        if (disposed || conflict) break;
        try {
          const state = await options.readOperationState(tool, operationId);
          acceptGenerationState(state);
          if (!disposed && !conflict && canvasOperationNeedsReconcile(state)) {
            acceptGenerationState(await options.reconcileGenerationOperation(operationId));
          }
        } catch (error) {
          if (error.status === 403) inaccessibleOperations.add(operationId);
          else if (!disposed) generationQueryError = error.status === 404 ? '尚未查到原操作，稍后会继续查询。'
            : error.message || '部分操作结果暂时无法查询。';
        }
      }
    }).catch(error => {
      if (!disposed) generationQueryError = error.message || '生成状态暂时无法查询。';
    }).finally(() => {
      generationQuery = undefined;
      if (!disposed) {
        renderGenerationProgress();
        scheduleGenerationQuery(generationQueryError ? 15000 : 6000);
      }
    });
    refreshProgress.disabled = true;
    return generationQuery;
  }

  const generationTracking = {
    async beforeSubmit(input, draftId) {
      if (readOnly || disposed || !await flush() || disposed) throw new Error('画布占位尚未保存，请完成保存后再提交。');
      const draft = selectLayer(draftId);
      const target = isImageDraft(draft) && !isLocked(draft) && !isHidden(draft) ? draft : null;
      const bounds = { width: stage.width(), height: stage.height() };
      const job = makeCanvasGenerationJob(input, canvas, bounds);
      const index = target ? canvas.layers.indexOf(target) : -1;
      if (target) {
        const { x, y, width, height } = stageNodes.get(target.id).getClientRect({ relativeTo: world, skipStroke: true });
        Object.assign(job.slots[0], { x: clamp(x, -1e7, 1e7), y: clamp(y, -1e7, 1e7),
          width: clamp(Math.round(width), 1, MAX_SIZE), height: clamp(Math.round(height), 1, MAX_SIZE) });
        focusedGeneration = { resultId: `generated:${input.operationId}:0`, name: displayName(target) };
        canvas.layers.splice(index, 1);
        selected.delete(target.id);
      }
      activeSubmissions.add(input.operationId);
      canvas.generationJobs = [...(canvas.generationJobs || []), job];
      render();
      markDirty();
      if (!await flush() || disposed) {
        if (target && !disposed) {
          canvas.layers.splice(index, 0, target);
          selected.add(target.id);
          canvas.generationJobs = canvas.generationJobs.filter(item => item !== job);
          focusedGeneration = undefined;
          markDirty();
          render();
        } else generationTracking.onRejected(input.operationId, '画布占位尚未保存，操作未提交。');
        generationTracking.afterSubmit(input.operationId);
        throw new Error('画布占位尚未保存，请完成保存后再提交。');
      }
    },
    onState: acceptGenerationState,
    onRejected(operationId, error) {
      const rejected = rejectCanvasOperation(canvas, operationId, error);
      if (disposed || !rejected) return;
      canvas = rejected;
      renderGenerationProgress();
      markDirty();
    },
    afterSubmit(operationId) {
      activeSubmissions.delete(operationId);
      renderGenerationProgress();
      scheduleGenerationQuery(0);
    }
  };
  refreshProgress.addEventListener('click', queryGeneration);
  document.addEventListener('visibilitychange', () => scheduleGenerationQuery(0), { signal: cleanup.signal });

  function chain(layer) {
    const result = [];
    for (let current = layer; current && !result.includes(current); current = selectLayer(current.parentId)) result.push(current);
    return result;
  }

  const isLocked = (layer) => readOnly || chain(layer).some((ancestor) => ancestor.locked);
  const isHidden = (layer) => chain(layer).some((ancestor) => ancestor.hidden);
  const hasSelectedAncestor = (layer) => chain(layer).slice(1).some((ancestor) => selected.has(ancestor.id));
  const selectedLayers = () => canvas.layers.filter((layer) => selected.has(layer.id));
  const editableLayers = () => selectedLayers().filter((layer) => !isLocked(layer) && !hasSelectedAncestor(layer));

  function setSelection(id, extend = false, focusRow = false) {
    if (!extend) selected = new Set(id ? [id] : []);
    else if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    renderSelection();
    if (focusRow) findRowButton(id)?.focus();
  }

  function updateLayer(id, properties) {
    commit(() => Object.assign(selectLayer(id), properties));
  }

  let mapFrame;
  let mapProjection;
  function updateMap() {
    if (minimap.hidden || mapFrame || disposed) return;
    mapFrame = requestAnimationFrame(() => {
      mapFrame = 0;
      if (minimap.hidden || disposed) return;
      const { x, y, zoom } = canvas.viewport;
      const view = { x: -x / zoom, y: -y / zoom, width: stage.width() / zoom, height: stage.height() / zoom };
      const items = canvas.layers.filter((layer) => !isHidden(layer) && ['image', 'text', 'frame'].includes(layer.type));
      const shapes = items.map((layer) => ({ layer, rect: stageNodes.get(layer.id)?.getClientRect({ relativeTo: world, skipStroke: true }) })).filter(({ rect }) => rect);
      const rects = [view, ...shapes.map(({ rect }) => rect)];
      const left = Math.min(...rects.map((rect) => rect.x));
      const top = Math.min(...rects.map((rect) => rect.y));
      const width = Math.max(...rects.map((rect) => rect.x + rect.width)) - left;
      const height = Math.max(...rects.map((rect) => rect.y + rect.height)) - top;
      const ratio = Math.min((mapCanvas.width - 12) / width, (mapCanvas.height - 12) / height);
      const offsetX = (mapCanvas.width - width * ratio) / 2 - left * ratio;
      const offsetY = (mapCanvas.height - height * ratio) / 2 - top * ratio;
      mapProjection = { ratio, offsetX, offsetY };
      const ctx = mapCanvas.getContext('2d');
      ctx.clearRect(0, 0, mapCanvas.width, mapCanvas.height);
      const coords = (rect) => [rect.x * ratio + offsetX, rect.y * ratio + offsetY, Math.max(1, rect.width * ratio), Math.max(1, rect.height * ratio)];
      for (const { layer, rect } of shapes) {
        ctx.fillStyle = selected.has(layer.id) ? '#9acae0' : layer.type === 'frame' ? '#3e5663' : '#61737d';
        ctx.fillRect(...coords(rect));
      }
      ctx.strokeStyle = '#9ad1e7';
      ctx.strokeRect(...coords(view));
    });
  }

  function setViewport(next) {
    canvas.viewport = { x: clamp(next.x, -1e7, 1e7), y: clamp(next.y, -1e7, 1e7), zoom: next.zoom };
    applyViewport();
    markDirty();
  }

  function applyViewport() {
    const { x, y, zoom } = canvas.viewport;
    world.position({ x, y });
    world.scale({ x: zoom, y: zoom });
    work.style.setProperty('--fce-grid', `${clamp(22 * zoom, 9, 95)}px`);
    work.style.setProperty('--fce-grid-x', `${x}px`);
    work.style.setProperty('--fce-grid-y', `${y}px`);
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    transformer.forceUpdate();
    scene.batchDraw();
    scheduleVisiblePreviews();
    updateMap();
    positionSelectionBar();
  }

  function zoomAt(zoom, point = { x: stage.width() / 2, y: stage.height() / 2 }) {
    zoom = clamp(zoom, 0.05, 8);
    const current = canvas.viewport;
    if (zoom === current.zoom) return;
    const ratio = zoom / current.zoom;
    setViewport({ x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio, zoom });
  }

  function fitLayers() {
    const bounds = world.getClientRect({ relativeTo: world });
    if (!bounds.width || !bounds.height) return;
    const zoom = clamp(Math.min((stage.width() - 90) / bounds.width, (stage.height() - 90) / bounds.height, 1), 0.05, 8);
    setViewport({ x: (stage.width() - bounds.width * zoom) / 2 - bounds.x * zoom, y: (stage.height() - bounds.height * zoom) / 2 - bounds.y * zoom, zoom });
  }

  function setMode(next) {
    mode = next;
    const panning = mode === 'pan' || spaceDown;
    stageHost.classList.toggle('fce-panning', panning);
    selectButton.setAttribute('aria-pressed', String(mode === 'select'));
    panButton.setAttribute('aria-pressed', String(mode === 'pan'));
    quickMode.replaceChildren(icon(mode === 'pan' ? 'hand' : 'select'));
    transformer.visible(!panning);
    for (const [id, node] of stageNodes) node.draggable(!panning && !isLocked(selectLayer(id)));
    scene.batchDraw();
    updateSelectionBar();
  }

  function scheduleVisiblePreviews() {
    if (previewFrame || disposed) return;
    previewFrame = requestAnimationFrame(() => {
      previewFrame = undefined;
      const margin = 160;
      for (const [id, entry] of previewNodes) {
        if (entry.requested) continue;
        const { layer, node } = entry;
        const { x, y, width, height } = node.getClientRect({ skipStroke: true });
        if (x > stage.width() + margin || y > stage.height() + margin || x + width < -margin || y + height < -margin) continue;
        entry.requested = true;
        getImage(layer.assetId, 'preview', layer.assetVersionId).then((image) => {
          if (disposed || previewNodes.get(id) !== entry) return;
          node.setAttrs({ ...croppedImage(image, layer.crop), strokeEnabled: false, fill: 'transparent' });
          scene.batchDraw();
        }).catch(() => {
          if (disposed || previewNodes.get(id) !== entry) return;
          mediaFailures.add(id);
          showNotice(message);
        });
      }
    });
  }

  function renderScene() {
    transformer.nodes([]);
    world.destroyChildren();
    stageNodes = new Map();
    previewNodes = new Map();
    mediaFailures = new Set();
    const children = hierarchy(canvas.layers);
    const add = (layer, parent, inheritedLock, inheritedHide) => {
      const locked = readOnly || inheritedLock || layer.locked;
      const hidden = inheritedHide || layer.hidden;
      const node = makeNode(Konva, layer, { interactive: true, locked });
      stageNodes.set(layer.id, node);
      parent.add(node);
      for (const event of ['pointerclick', 'dragstart', 'dragmove', 'dragend']) node.on(event, makeLayerListener(layer, node, event));
      if (layer.type === 'image' && !hidden) previewNodes.set(layer.id, { layer, node, requested: false });
      if (layer.type === 'frame' || layer.type === 'group') children(layer.id).forEach((child) => add(child, node, locked, hidden));
    };
    children().forEach((layer) => add(layer, world, false, false));
    scheduleVisiblePreviews();
    setMode(mode);
    showNotice(message);
  }

  function snapDrag(layer, node, bypass) {
    guideX.hide();
    guideY.hide();
    if (bypass || selected.size > 1) return;
    const { x, y, zoom } = canvas.viewport;
    const tolerance = 6 / zoom;
    const visibleSiblings = hierarchy(canvas.layers)(layer.parentId || null).filter((other) => other.id !== layer.id && !other.hidden && other.opacity !== 0);
    const options = { relativeTo: world, skipStroke: true };
    const bounds = node.getClientRect(options);
    const candidates = visibleSiblings.map((other) => stageNodes.get(other.id).getClientRect(options));
    const edges = (box, axis) => {
      const start = box[axis];
      const length = axis === 'x' ? box.width : box.height;
      return [start, start + length / 2, start + length];
    };
    const match = (axis) => {
      let nearest;
      const target = [...new Set(candidates.flatMap((rect) => edges(rect, axis)))];
      for (const value of edges(bounds, axis)) {
        for (const edge of target) {
          const delta = edge - value;
          if (Math.abs(delta) <= tolerance && (!nearest || Math.abs(delta) < Math.abs(nearest.delta))) nearest = { delta, edge };
        }
      }
      return nearest;
    };
    const horizontal = match('x');
    const vertical = match('y');
    if (horizontal || vertical) {
      const absolute = node.absolutePosition();
      node.absolutePosition({ x: absolute.x + (horizontal?.delta || 0) * zoom, y: absolute.y + (vertical?.delta || 0) * zoom });
    }
    if (horizontal) {
      const column = x + horizontal.edge * zoom;
      guideX.points([column, 0, column, stage.height()]);
      guideX.show();
    }
    if (vertical) {
      const row = y + vertical.edge * zoom;
      guideY.points([0, row, stage.width(), row]);
      guideY.show();
    }
  }

  function makeLayerListener(layer, node, type) {
    return (event) => {
      if (type === 'pointerclick') {
        if (mode === 'pan' || spaceDown || performance.now() - lastPan < 130) return;
        event.cancelBubble = true;
        const id = event.evt.altKey && layer.parentId ? layer.parentId : layer.id;
        setSelection(id, event.evt.shiftKey || event.evt.ctrlKey || event.evt.metaKey);
        return;
      }
      if (event.target !== node) return;
      event.cancelBubble = true;
      if (type === 'dragstart') {
        if (!selected.has(layer.id)) setSelection(layer.id);
      } else if (type === 'dragmove') {
        snapDrag(layer, node, event.evt?.altKey);
        updateMap();
        scene.batchDraw();
        positionSelectionBar();
      } else {
        guideX.hide();
        guideY.hide();
        commitTransform(transformer.nodes().includes(node) ? transformer.nodes() : [node]);
        scene.batchDraw();
      }
    };
  }

  function commitTransform(nodes) {
    lastDrag = performance.now();
    const moving = new Set(nodes);
    const scale = (value) => Math.sign(value || 1) * clamp(Math.abs(value), 0.001, 100);
    commit(() => {
      for (const [id, node] of stageNodes) {
        if (!moving.has(node)) continue;
        const layer = selectLayer(id);
        Object.assign(layer, {
          x: clamp(node.x(), -1e7, 1e7), y: clamp(node.y(), -1e7, 1e7), rotation: node.rotation() % 360,
          scaleX: scale(node.scaleX()), scaleY: scale(node.scaleY()),
        });
      }
    });
  }

  transformer.on('transformend', () => commitTransform(transformer.nodes()));

  function renderTransformer() {
    const layers = editableLayers().filter((layer) => !isHidden(layer));
    const nested = layers.length > 1 || layers.some((layer) => layer.type === 'group' || layer.type === 'frame');
    transformer.keepRatio(nested);
    transformer.enabledAnchors(nested ? ['top-left', 'top-right', 'bottom-left', 'bottom-right'] : ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right']);
    transformer.nodes(layers.map((layer) => stageNodes.get(layer.id)).filter(Boolean));
    scene.batchDraw();
  }

  function findRowButton(id, action = 'select') {
    return [...layerList.querySelectorAll('button[data-layer]')].find((element) => element.dataset.layer === id && element.dataset.action === action);
  }

  function rowAction(layer, action, glyph, label, execute) {
    const control = button(glyph, label);
    control.dataset.layer = layer.id;
    control.dataset.action = action;
    control.addEventListener('click', execute);
    return control;
  }

  function renderLayers() {
    const focus = layerList.contains(document.activeElement) ? { ...document.activeElement.dataset } : null;
    const children = hierarchy(canvas.layers);
    const rows = [];
    const addRows = (parent, depth) => {
      for (const layer of [...children(parent)].reverse()) {
        const row = createElement('li', 'fce-layer');
        row.style.setProperty('--fce-depth', Math.min(depth, 5));
        row.classList.toggle('fce-selected', selected.has(layer.id));
        const name = rowAction(layer, 'select', `${LEVELS[layer.type]}  ${displayName(layer)}`, `选择图层 ${displayName(layer)}`, (event) => {
          setSelection(layer.id, event.shiftKey || event.ctrlKey || event.metaKey, true);
        });
        name.className = 'fce-layer-name';
        name.textContent = displayName(layer);
        name.setAttribute('aria-pressed', String(selected.has(layer.id)));
        const layerType = isImageDraft(layer) ? 'image' : layer.type;
        const type = createElement('span', 'fce-layer-type', { image: '▧', text: 'T', frame: '▣', group: '⊞' }[layerType]);
        type.title = LEVELS[layerType];
        type.setAttribute('aria-hidden', 'true');
        const visibility = rowAction(layer, 'visible', layer.hidden ? '◌' : '●', `${layer.hidden ? '显示' : '隐藏'} ${displayName(layer)}`, () => updateLayer(layer.id, { hidden: !layer.hidden }));
        const lock = rowAction(layer, 'lock', layer.locked ? '◆' : '◇', `${layer.locked ? '解锁' : '锁定'} ${displayName(layer)}`, () => updateLayer(layer.id, { locked: !layer.locked }));
        const parentLayer = selectLayer(layer.parentId);
        visibility.disabled = isLocked(layer);
        lock.disabled = readOnly || (!!parentLayer && isLocked(parentLayer));
        visibility.setAttribute('aria-pressed', String(!layer.hidden));
        lock.setAttribute('aria-pressed', String(!!layer.locked));
        row.append(type, name, visibility, lock);
        rows.push(row);
        addRows(layer.id, depth + 1);
      }
    };
    addRows(null, 0);
    layerList.replaceChildren(...rows);
    layerCount.textContent = String(canvas.layers.length);
    if (focus) findRowButton(focus.layer, focus.action)?.focus({ preventScroll: true });
  }

  function renderInspector() {
    const layers = selectedLayers();
    const layer = layers.length === 1 ? layers[0] : null;
    const heading = createElement('h2', '', '属性');
    if (!layer) {
      inspector.replaceChildren(heading, createElement('p', 'fce-muted', layers.length ? `已选 ${layers.length} 个图层` : '选择图层以查看和编辑属性。'));
      if (editableLayers().length) {
        const remove = button('删除所选图层');
        remove.addEventListener('click', removeSelected);
        inspector.append(remove);
      }
      return;
    }
    const disabled = isLocked(layer);
    const update = (properties) => updateLayer(layer.id, properties);
    const panel = createElement('div', 'fce-property-panel');
    const grid = createElement('div', 'fce-property-grid');
    const input = (label, key, min, max, step = 1) => labeledInput(label, { type: 'number', min, max, step, value: Math.round((layer[key] ?? 0) * 100) / 100, disabled }, (value) => {
      if (value !== '' && Number.isFinite(Number(value))) update({ [key]: clamp(Number(value), min, max) });
    });
    const name = labeledInput('名称', { value: displayName(layer), maxLength: 120, disabled }, (value) => update({ name: value.trim() || LEVELS[layer.type] }));
    grid.append(input('横向', 'x', -1e7, 1e7, 'any'), input('纵向', 'y', -1e7, 1e7, 'any'));
    if (layer.type !== 'group') grid.append(input('宽度', 'width', 1, MAX_SIZE), input('高度', 'height', 1, MAX_SIZE));
    grid.append(input('旋转（°）', 'rotation', -36000, 36000, 'any'));
    grid.append(labeledInput('不透明度（%）', { type: 'number', min: 0, max: 100, value: Math.round((layer.opacity ?? 1) * 100), disabled }, (value) => {
      if (value !== '' && Number.isFinite(Number(value))) update({ opacity: clamp(Number(value), 0, 100) / 100 });
    }));
    panel.append(name, grid);
    if (layer.type === 'text') {
      const text = createElement('textarea');
      text.value = layer.text || '';
      text.disabled = disabled;
      text.maxLength = 4000;
      text.setAttribute('aria-label', '文字内容');
      text.addEventListener('change', () => update({ text: text.value }));
      panel.append(text, input('字号', 'fontSize', 1, 1024), labeledInput('颜色', { type: 'color', value: layer.fill || '#edf3f5', disabled }, (value) => update({ fill: value })));
    }
    if (layer.type === 'frame' && !isImageDraft(layer)) {
      const fill = labeledInput('画框底色', { type: 'color', value: /^#[\da-f]{6}$/i.test(layer.fill || '') ? layer.fill : '#ffffff', disabled }, (value) => update({ fill: value }));
      const clear = button('设为透明');
      clear.disabled = disabled || !layer.fill || layer.fill === 'transparent';
      clear.addEventListener('click', () => update({ fill: 'transparent' }));
      panel.append(fill, clear);
    }
    if (layer.type === 'image') {
      if (options.onAgentReference && layer.assetId) {
        const reference = button('引用到 Agent');
        reference.addEventListener('click', () => {
          void options.onAgentReference({ id: layer.assetId, name: displayName(layer) }).catch(showAgentError);
        });
        panel.append(reference);
      }
      const mix = createElement('label', 'fce-field');
      const select = createElement('select');
      select.setAttribute('aria-label', '混合模式');
      select.disabled = disabled;
      for (const [value, label] of BLENDS) select.add(new Option(label, value));
      select.value = layer.blendMode || 'source-over';
      select.addEventListener('change', () => update({ blendMode: select.value }));
      mix.append(createElement('span', '', '混合模式'), select);
      panel.append(mix, cropControls(layer, disabled, update));
    }
    const actions = createElement('div', 'fce-row-actions');
    const siblings = hierarchy(canvas.layers)(layer.parentId || null);
    const index = siblings.indexOf(layer);
    for (const [label, offset] of [['上移', 1], ['下移', -1]]) {
      const action = button(label);
      action.disabled = disabled || !siblings[index + offset];
      action.addEventListener('click', () => {
        const positions = [layer, siblings[index + offset]].map((item) => canvas.layers.indexOf(item));
        commit(() => {
          [canvas.layers[positions[0]], canvas.layers[positions[1]]] = [canvas.layers[positions[1]], canvas.layers[positions[0]]];
        });
      });
      actions.append(action);
    }
    const remove = button('删除');
    remove.disabled = disabled;
    remove.addEventListener('click', removeSelected);
    actions.append(remove);
    panel.append(actions);
    if (!readOnly && layer.type === 'image' && options.onRefine) panel.append(refineControls(layer));
    if (!readOnly && layer.type === 'image' && snapshot.pixelCanvas?.assetProjectId && options.onArchive) {
      const archive = button('复制到项目素材', '将原图复制到项目素材并保留当前素材');
      archive.addEventListener('click', () => operation('archive', async () => {
        if (!await flush() || disposed) return;
        const result = await options.onArchive({ projectId, assetId: layer.assetId });
        if (result?.asset?.id) showNotice('原图已复制到项目素材。');
        else if (result) showNotice(result.message || '未收到复制回执。');
      }));
      panel.append(archive);
    }
    inspector.replaceChildren(heading, panel);
  }

  function cropControls(layer, disabled, update) {
    const details = createElement('details', 'fce-details');
    details.append(createElement('summary', '', '裁剪'));
    details.open = !!layer.crop;
    const fields = createElement('div', 'fce-property-grid');
    const names = [['左', 'x'], ['上', 'y'], ['宽度', 'width'], ['高度', 'height']];
    for (const [label, key] of names) {
      fields.append(labeledInput(`${label}（%）`, { type: 'number', min: 0, max: 100, step: 'any', value: Math.round((layer.crop || FULL_CROP)[key] * 10000) / 100, disabled }, (value) => {
        if (value === '' || !Number.isFinite(Number(value))) return;
        const crop = { ...(layer.crop || FULL_CROP), [key]: clamp(Number(value) / 100, key.length === 1 ? 0 : 0.001, key.length === 1 ? 0.999 : 1) };
        crop.width = Math.min(crop.width, 1 - crop.x);
        crop.height = Math.min(crop.height, 1 - crop.y);
        update({ crop });
      }));
    }
    const reset = button('重置裁剪');
    reset.disabled = disabled || !layer.crop;
    reset.addEventListener('click', () => commit(() => { delete layer.crop; }));
    details.append(fields, reset);
    return details;
  }

  function renderDraftNodes() {
    draftNodes.clear();
    for (const layer of canvas.layers) {
      if (!isImageDraft(layer) || isHidden(layer)) continue;
      const tile = createElement('div', 'fce-node-card');
      const label = createElement('span', 'fce-node-label');
      label.append(icon('image'), displayName(layer));
      const center = createElement('span', 'fce-node-icon');
      center.append(icon('image'));
      tile.append(label, center);
      if (!isLocked(layer) && !layer.parentId) {
        for (const [side, direction] of [['left', -1], ['right', 1]]) {
          const anchor = iconButton('plus', direction < 0 ? '向左添加衍生节点' : '向右添加衍生节点');
          anchor.classList.add('fce-node-anchor', `is-${side}`);
          anchor.addEventListener('click', () => {
            const box = stageNodes.get(layer.id).getClientRect({ relativeTo: world, skipStroke: true });
            const distance = direction < 0 ? 278 : box.width + 42;
            addImageDraft({ x: box.x + direction * distance, y: box.y });
          });
          tile.append(anchor);
        }
      }
      draftNodes.set(layer.id, tile);
    }
    nodeUI.replaceChildren(...draftNodes.values());
  }

  function positionNodeUI() {
    const { x, y, zoom } = canvas.viewport;
    const place = (tile, box) => {
      tile.style.transform = `translate3d(${box.x}px, ${box.y}px, 0)`;
      tile.style.width = `${Math.max(1, box.width)}px`;
      tile.style.height = `${Math.max(1, box.height)}px`;
    };
    for (const [id, tile] of draftNodes) {
      const box = stageNodes.get(id)?.getClientRect({ skipStroke: true });
      if (!box) continue;
      const isSelected = selected.has(id) && mode === 'select' && !spaceDown;
      tile.classList.toggle('is-selected', isSelected);
      place(tile, box);
    }
    for (const [tile, slot] of pendingNodes) {
      place(tile, { x: x + slot.x * zoom, y: y + slot.y * zoom, width: slot.width * zoom, height: slot.height * zoom });
    }
    if (!generatePanel) return;
    const images = selectedLayers().filter(layer => isImageNode(layer) && !isHidden(layer));
    const canCompose = mode === 'select' && !spaceDown && (images.length || !selected.size);
    generatePanel.hidden = !canCompose;
    const anchor = images.length
      ? stageNodes.get(images.at(-1).id)?.getClientRect({ skipStroke: true }) : null;
    const width = generatePanel.offsetWidth;
    const height = generatePanel.offsetHeight;
    const centered = (stage.width() - width) / 2;
    const left = clamp(anchor ? anchor.x + (anchor.width - width) / 2 : centered, 54, Math.max(54, stage.width() - width - 10));
    const top = clamp(anchor ? anchor.y + anchor.height + 13 : stage.height() * .57, 55, Math.max(55, stage.height() - height - 52));
    generatePanel.style.left = `${Math.round(left)}px`;
    generatePanel.style.top = `${Math.round(top)}px`;
  }

  function positionSelectionBar() {
    positionNodeUI();
    if (selectionBar.hidden) return;
    const nodes = [...selected].map(id => stageNodes.get(id)).filter(Boolean);
    if (!nodes.length || !stage.width() || !stage.height()) { selectionBar.hidden = true; return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity;
    for (const node of nodes) {
      const box = node.getClientRect({ skipStroke: true });
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
    }
    if (!Number.isFinite(minX)) { selectionBar.hidden = true; return; }
    const barW = selectionBar.offsetWidth || 320;
    const barH = selectionBar.offsetHeight || 38;
    const center = (minX + maxX) / 2;
    const left = clamp(center - barW / 2, 12, Math.max(12, stage.width() - barW - 12));
    const top = clamp(minY - barH - 12, 68, Math.max(68, stage.height() - barH - 110));
    selectionBar.style.left = `${Math.round(left)}px`;
    selectionBar.style.top = `${Math.round(top)}px`;
  }

  let runSelectionFusion;
  function updateSelectionBar() {
    const layers = selectedLayers();
    updateComposer();
    if (!layers.length || mode === 'pan' || spaceDown) {
      selectionBar.hidden = true;
      selectionBar.replaceChildren();
      positionSelectionBar();
      return;
    }
    const items = [];
    const single = layers.length === 1 ? layers[0] : null;
    if (isImageDraft(single)) {
      selectionBar.hidden = true;
      positionSelectionBar();
      return;
    }
    if (single?.type === 'image') {
      if (options.onAgentReference && single.assetId) {
        const refBtn = button('引用到 Agent');
        refBtn.addEventListener('click', () => {
          void options.onAgentReference({ id: single.assetId, name: displayName(single) }).catch(showAgentError);
        });
        items.push(refBtn);
      }
      if (!readOnly && options.onRefine && !isLocked(single)) {
        const toolsList = options.refineTools || [{ id: 'upscale', label: '高清放大' }, { id: 'remove-background', label: '去背景' }];
        const order = ['mask-edit', 'remove-background', 'expand', 'cleanup', 'upscale'];
        for (const { id, label } of [...toolsList].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))) {
          const btn = button(label);
          btn.addEventListener('click', () => runRefineTool(single, id, label));
          items.push(btn);
        }
      }
    } else if (layers.length > 1) {
      const images = layers.filter(layer => layer.type === 'image' && !isHidden(layer));
      if (!readOnly && runSelectionFusion && images.length === layers.length && images.length >= 2 && images.length <= 3) {
        const fuseBtn = button('多图融合');
        fuseBtn.className = 'fce-primary';
        fuseBtn.addEventListener('click', () => runSelectionFusion());
        items.push(fuseBtn);
      }
      if (options.onAgentReference && images.some(item => item.assetId)) {
        const batchRef = button('引用到 Agent');
        batchRef.addEventListener('click', () => {
          void Promise.all(images.filter(item => item.assetId).map(item =>
            options.onAgentReference({ id: item.assetId, name: displayName(item) }))).catch(showAgentError);
        });
        items.push(batchRef);
      }
      if (canGroup()) {
        const grp = button('编组');
        grp.addEventListener('click', () => wrapSelection('group'));
        items.push(grp);
      }
    } else if (single?.type === 'group' && !isLocked(single)) {
      const ungrp = button('解组');
      ungrp.addEventListener('click', ungroup);
      items.push(ungrp);
    }
    const propBtn = button('属性');
    propBtn.addEventListener('click', () => setDrawerOpen(true));
    items.push(propBtn);
    if (editableLayers().length) {
      const del = button('删除');
      del.className = 'fce-danger';
      del.addEventListener('click', removeSelected);
      items.push(del);
    }
    selectionBar.replaceChildren(...items);
    selectionBar.hidden = !items.length;
    positionSelectionBar();
  }

  function renderSelection() {
    selected = new Set([...selected].filter(selectLayer));
    renderTransformer();
    renderLayers();
    renderInspector();
    groupButton.disabled = !canGroup();
    ungroupButton.disabled = !editableLayers().some((layer) => layer.type === 'group');
    undoButton.disabled = !undo.length;
    redoButton.disabled = !redo.length;
    exportButton.disabled = !canvas.layers.some(layer => !isImageDraft(layer)) || busy === 'export';
    if (generationPrompt && document.activeElement !== generationPrompt) generationPrompt.value = canvas.prompt || '';
    updateMap();
    updateSelectionBar();
  }

  function render() {
    renderScene();
    renderDraftNodes();
    renderSelection();
    renderGenerationProgress();
  }

  function newLayer(type, attributes) {
    const { x, y, zoom } = canvas.viewport;
    const defaults = { image: [480, 360], text: [420, 116], frame: [1080, 1080], group: [1, 1] };
    const [width, height] = defaults[type];
    return {
      id: crypto.randomUUID(), type, name: LEVELS[type],
      x: Math.round((stage.width() / 2 - x) / zoom - width / 2), y: Math.round((stage.height() / 2 - y) / zoom - height / 2),
      width, height, opacity: 1, ...attributes,
    };
  }

  function hasSpace(count = 1) {
    if (readOnly) return false;
    if (canvas.layers.length + outstandingCanvasGenerationSlots(canvas).length + count <= MAX_LAYERS) return true;
    showNotice(`画布最多可添加 ${MAX_LAYERS} 个图层。`);
    return false;
  }

  function createImageDraft(position) {
    const names = new Set(canvas.layers.filter(isImageNode).map(displayName));
    let number = 1;
    while (names.has(`图片 ${number}`)) number += 1;
    const zoom = canvas.viewport.zoom;
    const width = 236;
    const height = 168;
    const centerY = stage.height() * .43;
    return newLayer('frame', {
      id: `${DRAFT_IMAGE_PREFIX}${crypto.randomUUID()}`, name: `图片 ${number}`, width, height,
      x: Math.round((stage.width() / 2 - canvas.viewport.x) / zoom - width / 2),
      y: Math.round((centerY - canvas.viewport.y) / zoom - height / 2), ...position,
    });
  }

  function addImageDraft(position) {
    if (!hasSpace()) return;
    const layer = createImageDraft(position);
    setMode('select');
    commit(() => { canvas.layers.push(layer); selected = new Set([layer.id]); });
  }

  function addText(position) {
    if (!hasSpace()) return;
    const layer = newLayer('text', { text: '输入文字', fontSize: 48, fill: '#edf3f5', ...position });
    setMode('select');
    commit(() => { canvas.layers.push(layer); selected = new Set([layer.id]); });
    const input = inspector.querySelector('textarea');
    input?.focus();
    input?.select();
  }

  function canGroup() {
    const layers = editableLayers();
    return layers.length > 1 && layers.every((layer) => (layer.parentId || null) === (layers[0].parentId || null));
  }

  function wrapSelection(type) {
    if (!hasSpace()) return;
    const layers = editableLayers();
    if (type === 'group' && !canGroup()) return;
    if (type === 'frame' && (!layers.length || layers.some((layer) => (layer.parentId || null) !== (layers[0].parentId || null)))) {
      const frame = newLayer('frame');
      commit(() => { canvas.layers.push(frame); selected = new Set([frame.id]); });
      fitLayers();
      return;
    }
    const layerParent = selectLayer(layers[0].parentId);
    const parent = stageNodes.get(layerParent?.id) || world;
    const rects = layers.map((layer) => stageNodes.get(layer.id).getClientRect({ relativeTo: parent }));
    const x = Math.floor(Math.min(...rects.map((rect) => rect.x))) - 12;
    const y = Math.floor(Math.min(...rects.map((rect) => rect.y))) - 12;
    const width = clamp(Math.ceil(Math.max(...rects.map((rect) => rect.x + rect.width)) - x) + 12, 1, MAX_SIZE);
    const height = clamp(Math.ceil(Math.max(...rects.map((rect) => rect.y + rect.height)) - y) + 12, 1, MAX_SIZE);
    const wrapper = newLayer(type, { x, y, width, height, ...(layerParent ? { parentId: layerParent.id } : {}) });
    const index = canvas.layers.indexOf(layers.at(-1));
    commit(() => {
      canvas.layers.splice(index, 0, wrapper);
      for (const layer of layers) Object.assign(layer, { parentId: wrapper.id, x: layer.x - x, y: layer.y - y });
      selected = new Set([wrapper.id]);
    });
  }

  function ungroup() {
    const groups = editableLayers().filter((layer) => layer.type === 'group');
    const children = hierarchy(canvas.layers);
    if (groups.some((group) => children(group.id).some((child) => isLocked(child)))) {
      showNotice('请先解锁编组中的图层。');
      return;
    }
    const matrices = groups.flatMap((group) => children(group.id).map((child) => {
      const groupNode = stageNodes.get(group.id);
      const node = stageNodes.get(child.id);
      return [child, groupNode.getTransform().copy().multiply(node.getTransform()).decompose()];
    }));
    if (matrices.some(([, attrs]) => Math.abs(attrs.skewX) > 0.00001 || Math.abs(attrs.skewY) > 0.00001)) {
      showNotice('该编组含非等比变换，解组会改变外观。');
      return;
    }
    const childSet = new Set(matrices.map(([child]) => child.id));
    const groupSet = new Set(groups.map((group) => group.id));
    commit(() => {
      const order = canvas.layers.flatMap((layer) => groupSet.has(layer.id) ? children(layer.id) : childSet.has(layer.id) ? [] : [layer]);
      for (const [child, attrs] of matrices) {
        const group = selectLayer(child.parentId);
        const { x, y, rotation, scaleX, scaleY } = attrs;
        Object.assign(child, { x, y, rotation, scaleX, scaleY, opacity: (group.opacity ?? 1) * (child.opacity ?? 1), hidden: !!(group.hidden || child.hidden) });
        if (group.parentId) child.parentId = group.parentId;
        else delete child.parentId;
      }
      canvas.layers = order;
      selected = childSet;
    });
  }

  function removeSelected() {
    const ids = new Set(editableLayers().map((layer) => layer.id));
    const containsLocked = canvas.layers.some((layer) => layer.locked && chain(layer).slice(1).some((ancestor) => ids.has(ancestor.id)));
    if (containsLocked) {
      showNotice('请先解锁所选编组或画框内的图层。');
      return;
    }
    commit(() => { canvas.layers = canvas.layers.filter((layer) => !chain(layer).some((ancestor) => ids.has(ancestor.id))); });
  }

  async function addAssets(result, { positionById, sourceLayerIds, skipExisting = false } = {}) {
    const assets = assetsFrom(result);
    if (!assets.length || !hasSpace(assets.length)) return false;
    const entries = await Promise.all(assets.map(async (asset) => {
      let size = { width: Number(asset.width), height: Number(asset.height) };
      if (!(size.width > 0 && size.height > 0)) {
        const image = await getImage(asset.id, 'original');
        size = { width: image.naturalWidth, height: image.naturalHeight };
      }
      const scale = Math.min(1, MAX_SIZE / size.width, MAX_SIZE / size.height);
      return { asset, width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
    }));
    const newEntries = skipExisting ? entries.filter(({ asset }) => !canvas.layers.some(layer => layer.assetId === asset.id)) : entries;
    if (disposed || !newEntries.length || !hasSpace(newEntries.length)) return false;
    const emptyCanvas = canvas.layers.length === 0;
    const layers = newEntries.map(({ asset, width, height }, index) => {
      const position = positionById?.get(asset.id);
      const layer = newLayer('image', {
        assetId: asset.id, url: media(asset.id, 'preview'), name: String(asset.name || asset.title || asset.filename || '图片').slice(0, 120), width, height,
        ...(asset.assetVersionId ? { assetVersionId: asset.assetVersionId } : {}),
        ...(sourceLayerIds?.length ? { sourceLayerIds } : {}),
      });
      Object.assign(layer, position || { x: layer.x + (480 - width) / 2 + index * 28, y: layer.y + (360 - height) / 2 + index * 28 });
      return layer;
    });
    setMode('select');
    commit(() => { canvas.layers.push(...layers); selected = new Set(layers.map((layer) => layer.id)); });
    if (emptyCanvas) fitLayers();
    return true;
  }

  async function operation(name, action) {
    if (busy || disposed) return;
    busy = name;
    updateComposer();
    root.setAttribute('aria-busy', 'true');
    showNotice('');
    exportButton.disabled = true;
    try {
      await action();
    } catch (error) {
      showNotice(error.message || '操作失败，请重试。');
    } finally {
      busy = '';
      if (!disposed) {
        root.removeAttribute('aria-busy');
        updateComposer();
        exportButton.disabled = !canvas.layers.some(layer => !isImageDraft(layer));
      }
    }
  }

  function pick() {
    return operation('pick', async () => addAssets(await options.pickAssets({ projectId, assetProjectId: snapshot.pixelCanvas?.assetProjectId })));
  }

  function importNodes() {
    return operation('import', async () => {
      const known = new Set(canvas.layers.map((layer) => layer.assetId));
      const nodes = sourceNodes(snapshot).filter((node) => !known.has(node.data.assetId));
      const unique = [...new Map(nodes.map((node) => [node.data.assetId, node])).values()];
      if (!unique.length) return showNotice('没有新的节点图片可导入。');
      const positionById = new Map(unique.map((node) => [node.data.assetId, node.position]));
      await addAssets(unique.map((node) => ({ assetId: node.data.assetId, title: node.data.title })), { positionById });
    });
  }

  function chooseInDialog(title, renderContent) {
    if (disposed) return Promise.resolve(null);
    const dialog = createElement('dialog', 'fce-dialog');
    dialog.setAttribute('aria-label', title);
    const content = createElement('div', 'fce-dialog-form');
    const header = createElement('header');
    const close = button('关闭');
    header.append(createElement('h2', '', title), close);
    content.append(header);
    dialog.append(content);
    root.append(dialog);
    return new Promise(resolve => {
      let selectedValue = null;
      const dismiss = () => dialog.close();
      dialog.addEventListener('close', () => {
        cleanup.signal.removeEventListener('abort', dismiss);
        dialog.remove();
        resolve(selectedValue);
      }, { once: true });
      cleanup.signal.addEventListener('abort', dismiss, { once: true });
      close.addEventListener('click', dismiss);
      renderContent(content, value => { selectedValue = value; dismiss(); });
      dialog.showModal();
    });
  }

  function openGenerationHistory() {
    return operation('history', async () => {
      const { batches } = await options.readGenerationHistory();
      const picked = await chooseInDialog('生成记录', (content, choose) => {
        if (!batches.length) content.append(createElement('p', '', '当前画布没有生成记录。'));
        const list = createElement('ol', 'fce-generation-history');
        const batchLabels = { succeeded: '已完成', running: '进行中', unknown: '结果待核对', partial: '部分成功', failed: '失败' };
        for (const batch of batches) {
          const row = createElement('li', 'fce-generation-job');
          const date = new Date(batch.createdAt).toLocaleString();
          row.append(createElement('strong', '', `${batch.model} · ${batchLabels[batch.status] || batch.status}`), createElement('time', '', date));
          for (const item of batch.items) {
            const done = item.status === 'succeeded' && item.assetId;
            const isPresent = done && canvas.layers.some(layer => layer.assetId === item.assetId);
            const line = createElement('div', 'fce-row-actions');
            const status = done ? (isPresent ? '已在画布' : '已入库') : generationSlotLabel[item.status] || item.status;
            line.append(createElement('span', '', `${item.index + 1} ${status}${item.reason ? ` · ${item.reason}` : ''}`));
            if (done && !readOnly && !isPresent) {
              const add = button('添加到画布');
              add.addEventListener('click', () => choose({ item, batch }));
              line.append(add);
            }
            row.append(line);
          }
          list.append(row);
        }
        content.append(list);
      });
      if (!picked || disposed || readOnly) return;
      const { item, batch } = picked;
      const tracked = canvas.generationJobs?.find(job => job.operationId === batch.operationId);
      const title = tracked?.title || 'AI 生图';
      const name = batch.count > 1 ? `${title} ${item.index + 1}` : title;
      if (canvas.layers.some(layer => layer.assetId === item.assetId)) return showNotice('该成果已在画布中。');
      if (await addAssets({ ...item, name }, { sourceLayerIds: tracked?.sourceLayerIds, skipExisting: true })) {
        showNotice('已从生成记录添加新图层。');
      }
    });
  }

  function runRefineTool(layer, id, label) {
    return operation('refine', async () => {
      if (id !== 'upscale') await options.refineCapabilities(id);
      if (disposed) return;
      if (!await flush() || disposed) return;
      let parameters = {};
      if (['mask-edit', 'cleanup', 'expand'].includes(id)) {
        showNotice('正在读取原图…');
        const expansionInput = id === 'expand' ? await options.prepareExpansionSource({ assetId: layer.assetId, assetVersionId: layer.assetVersionId }) : null;
        if (disposed) return;
        const source = expansionInput?.source ?? layer;
        const image = await getImage(source.assetId, 'original', source.assetVersionId);
        if (disposed) return;
        parameters = await refineDialog(root, image, id, label, expansionInput?.targets);
        if (!parameters || disposed) return showNotice('');
        if (expansionInput) parameters.expansionSource = source;
      }
      showNotice(`正在${label}…`);
      const data = await options.onRefine({ projectId, tool: id, assetId: layer.assetId, layerId: layer.id, layer: copy(layer), generationTracking, ...parameters });
      if (id === 'upscale' && data && !disposed) {
        if (await addAssets(data, { sourceLayerIds: [layer.id], skipExisting: true })) return showNotice('结果已添加为新图层。');
      }
      showNotice('');
    });
  }

  function refineControls(layer) {
    const details = createElement('details', 'fce-details');
    details.append(createElement('summary', '', '细化图片'));
    const tools = options.refineTools || [{ id: 'upscale', label: '高清放大' }, { id: 'remove-background', label: '去背景' }];
    for (const { id, label } of tools) {
      const run = button(label);
      run.disabled = isLocked(layer);
      run.addEventListener('click', () => runRefineTool(layer, id, label));
      details.append(run);
    }
    return details;
  }

  const closeChooser = () => {
    if (!activeChooser) return;
    activeChooser.menu.hidden = true;
    activeChooser.trigger.setAttribute('aria-expanded', 'false');
    activeChooser = null;
  };
  let activeChooser;
  function chooser(trigger, items) {
    const menu = createElement('div', 'fce-popover');
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    const wrap = createElement('div', 'fce-chooser');
    wrap.append(trigger, menu);
    trigger.addEventListener('click', () => {
      const wasOpen = activeChooser?.menu === menu;
      closeChooser();
      if (wasOpen) return;
      menu.replaceChildren(...items().map(({ label, action, selected }) => {
        const option = button(label);
        if (selected !== undefined) option.setAttribute('aria-pressed', String(selected));
        option.addEventListener('click', () => { closeChooser(); trigger.focus(); action(); });
        return option;
      }));
      if (!menu.childElementCount) return;
      activeChooser = { menu, trigger };
      menu.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      menu.querySelector('button')?.focus();
    });
    return wrap;
  }

  if (!readOnly && options.onGenerate) {
    generatePanel = createElement('div', 'fce-node-composer');
    generatePanel.setAttribute('aria-label', '画布生图栏');
    generationPrompt = createElement('textarea', 'fce-composer-input');
    generationPrompt.placeholder = '上传参考图、输入文字或 @ 主体，描述你想生成的图片';
    generationPrompt.setAttribute('aria-label', '图片提示词');
    generationPrompt.rows = 2;
    generationPrompt.maxLength = 5000;
    generationPrompt.addEventListener('input', () => { canvas.prompt = generationPrompt.value; markDirty(); });

    let models = [];
    let model;
    let ratio = '';
    let count = 1;
    let loadingModels;
    let useSelection = true;
    let manualReferences = [];
    let previewKey;
    const imagesSelected = () => selectedLayers().filter(layer => layer.type === 'image' && !isHidden(layer));
    const canFuse = () => {
      const count = imagesSelected().length;
      return count === selected.size && count >= 2 && count <= 3;
    };
    const referenceImages = () => {
      const selectedImages = useSelection ? imagesSelected().map(layer => ({
        id: layer.assetId, name: displayName(layer), assetVersionId: layer.assetVersionId
      })) : [];
      return [...new Map([...selectedImages, ...manualReferences].map(asset => [asset.id, asset])).values()];
    };
    const addReferences = (load) => operation('references', async () => {
      const incoming = assetsFrom(await load());
      if (disposed) return;
      manualReferences = [...new Map([...manualReferences, ...incoming].map(asset => [asset.id, asset])).values()].slice(0, 8);
      updateComposer();
    });
    const assetPicker = () => options.pickAssets({ projectId, assetProjectId: snapshot.pixelCanvas?.assetProjectId });
    const referenceTrigger = iconButton('plus', '添加参考图');
    referenceTrigger.classList.add('fce-reference-add');
    const fileInput = createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.multiple = true;
    fileInput.hidden = true;
    fileInput.addEventListener('change', () => {
      const files = [...fileInput.files].slice(0, 8);
      fileInput.value = '';
      if (files.length) void addReferences(() => options.uploadReferences(files));
    });
    const referenceChoices = () => [
      ...(options.pickAssets ? [{ label: '从素材库选择', action: () => addReferences(assetPicker) }] : []),
      ...(options.uploadReferences ? [{ label: '上传本地图片', action: () => fileInput.click() }] : []),
    ];
    const thumbList = createElement('div', 'fce-reference-thumbs');
    const referenceStrip = createElement('div', 'fce-composer-reference');
    referenceStrip.append(chooser(referenceTrigger, referenceChoices), fileInput, thumbList);
    const composerTop = createElement('div', 'fce-composer-top');
    composerTop.append(referenceStrip);
    if (options.readGenerationHistory) {
      const history = button('生成记录');
      history.addEventListener('click', openGenerationHistory);
      composerTop.append(history);
    }

    const modelTrigger = button('模型 ▾', '选择生图模型');
    const formatTrigger = button('比例 · 1张 ▾', '选择比例和生成数量');
    const mentionTrigger = button('@', '添加参考主体');
    const generate = iconButton('arrow', '生成图片');
    generate.classList.add('fce-composer-send');
    const fuse = button('融合');
    const bar = createElement('div', 'fce-composer-bar');
    function selectModel(next) {
      model = next;
      ratio = next.ratios.includes(ratio) ? ratio : next.defaultRatio;
      count = Math.min(count, next.maxOutputs);
      updateComposer();
    }
    function formatChoices() {
      if (!model) return [];
      return [
        ...model.ratios.map(value => ({ label: `比例 ${value}`, selected: ratio === value,
          action() { ratio = value; updateComposer(); } })),
        ...Array.from({ length: model.maxOutputs }, (_, index) => ({ label: `${index + 1} 张`, selected: count === index + 1,
          action() { count = index + 1; updateComposer(); } })),
      ];
    }
    bar.append(
      chooser(modelTrigger, () => models.length
        ? models.map(item => ({ label: item.label, selected: model === item, action: () => selectModel(item) }))
        : [{ label: '重新读取模型', action: () => void ensureModelsLoaded() }]),
      chooser(formatTrigger, formatChoices),
      chooser(mentionTrigger, () => [
        { label: '带入画布选中图', selected: useSelection, action() { useSelection = !useSelection; updateComposer(); } },
        ...referenceChoices(),
      ]),
      fuse, generate,
    );
    updateComposer = () => {
      modelTrigger.textContent = model ? `${model.label} ▾` : loadingModels ? '加载模型…' : '模型 ▾';
      formatTrigger.textContent = `${ratio || '比例'} · ${count}张 ▾`;
      formatTrigger.disabled = !model;
      fuse.hidden = !canFuse();
      generate.disabled = fuse.disabled = !model || busy === 'generate';
      const images = referenceImages();
      const key = JSON.stringify(images.map(asset => [asset.id, asset.assetVersionId, asset.name]));
      if (key !== previewKey) {
        previewKey = key;
        thumbList.replaceChildren(...images.slice(0, 4).map(asset => {
          const img = createElement('img');
          img.src = media(asset.id, 'thumb', asset.assetVersionId, teamScoped || asset.assetVersionId ? snapshot.project.assetProjectId : undefined);
          img.alt = '';
          const manuallyAdded = manualReferences.some(item => item.id === asset.id);
          if (!manuallyAdded) {
            img.title = asset.name || '画布参考图';
            return img;
          }
          const remove = button('', `移除 ${asset.name || '参考图'}`);
          remove.append(img, createElement('span', '', '×'));
          remove.addEventListener('click', () => {
            manualReferences = manualReferences.filter(item => item.id !== asset.id);
            updateComposer();
            referenceTrigger.focus();
          });
          return remove;
        }));
        if (images.length > 4) thumbList.append(createElement('span', 'fce-muted', `+${images.length - 4}`));
      }
    };
    async function ensureModelsLoaded() {
      if (models.length || disposed) return;
      if (loadingModels) return loadingModels;
      loadingModels = Promise.resolve().then(async () => {
        const capabilities = await options.generationCapabilities();
        if (disposed) return;
        models = (capabilities.models || []).filter(item => item.available);
        if (models.length) selectModel(models[0]);
        else showNotice('当前没有可用的生图模型。');
      }).catch(error => showNotice(error.message || '暂时无法读取主站模型。')).finally(() => {
        loadingModels = undefined;
        if (!disposed) updateComposer();
      });
      updateComposer();
      return loadingModels;
    }
    void ensureModelsLoaded();
    const runGeneration = (fusion = false) => operation('generate', async () => {
      await ensureModelsLoaded();
      const prompt = generationPrompt.value.trim();
      if (!prompt) return generationPrompt.focus();
      if (!model) return;
      const source = fusion || useSelection ? imagesSelected() : [];
      const ids = fusion ? [...source.map(layer => layer.assetId), ...referenceImages().map(asset => asset.id)]
        : referenceImages().map(asset => asset.id);
      const referenceAssetIds = [...new Set(ids)];
      if (fusion && !canFuse()) throw new Error('请选择 2 至 3 个可见图片图层，保留它们在画布中的排布。');
      if (referenceAssetIds.length + Number(fusion) > model.maxReferences) throw new Error('所选图片超出当前模型支持的参考图数量。');
      const draftId = selected.size === 1 && selectedLayers().find(isImageDraft)?.id;
      if (!await flush() || disposed) return;
      let compositionBlob;
      if (fusion) {
        showNotice('正在读取原图并合成排布参考…');
        ({ blob: compositionBlob } = await rasterize({ assetLayers: source }));
        if (disposed) return;
      }
      showNotice('正在提交画布生图…');
      await options.onGenerate({
        projectId, prompt, model: model.model, referenceAssetIds,
        generationTracking: { ...generationTracking, beforeSubmit: input => generationTracking.beforeSubmit(input, draftId) },
        sourceLayers: source.map(layer => ({ id: layer.id, assetId: layer.assetId, assetVersionId: layer.assetVersionId })),
        count, options: { aspectRatio: ratio },
        ...(compositionBlob ? { compositionBlob } : {}),
      });
      showNotice('');
    });
    runSelectionFusion = () => runGeneration(true);
    generate.addEventListener('click', () => runGeneration());
    fuse.addEventListener('click', runSelectionFusion);
    generationPrompt.addEventListener('keydown', event => {
      if (event.key === '@' && !event.isComposing && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        mentionTrigger.click();
      }
    });
    generatePanel.append(composerTop, generationPrompt, bar);
    work.append(generatePanel);
  } else if (readOnly && options.readGenerationHistory) {
    const history = button('生成记录');
    history.className = 'fce-readonly-history';
    history.addEventListener('click', openGenerationHistory);
    side.append(history);
  }

  async function rasterize({ frame, assetLayers } = {}) {
    const include = assetLayers ? new Set(assetLayers.flatMap((layer) => chain(layer).map((ancestor) => ancestor.id))) : null;
    const layers = copy(canvas.layers.filter((layer) => !isImageDraft(layer) && (!include || include.has(layer.id))));
    const children = hierarchy(layers);
    const roots = frame ? [{ ...frame, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 }] : children();
    const sources = new Map();
    const prepare = async (layer) => {
      if (layer.hidden || layer.opacity === 0) return;
      if (layer.type === 'image') {
        try {
          const image = await getImage(layer.assetId, 'original', layer.assetVersionId);
          sources.set(layer.id, image);
        } catch {
          throw new Error(`无法读取「${displayName(layer)}」的原图。`);
        }
      } else if (layer.type === 'group' || layer.type === 'frame') {
        await Promise.all(children(layer.id).map(prepare));
      }
    };
    await Promise.all(roots.map(prepare));
    if (disposed) throw new Error('自由画布已关闭。');
    const scratch = new Konva.Stage({ container: createElement('div'), width: 1, height: 1 });
    const exportLayer = new Konva.Layer();
    const exportWorld = new Konva.Group();
    scratch.add(exportLayer);
    exportLayer.add(exportWorld);
    try {
      const bounds = [];
      const rectOptions = { relativeTo: exportWorld, skipStroke: true };
      const add = (layer, parent, insideFrame) => {
        if (layer.hidden || layer.opacity === 0) return;
        const attrs = assetLayers && layer.type === 'frame' ? { ...layer, fill: 'transparent' } : layer;
        const node = makeNode(Konva, attrs, { interactive: false, image: sources.get(layer.id) });
        parent.add(node);
        if (layer.type === 'frame' && !assetLayers && !insideFrame) bounds.push(node.getChildren()[0].getClientRect(rectOptions));
        if (layer.type === 'image' || layer.type === 'text') {
          if (!insideFrame || assetLayers) bounds.push(node.getClientRect(rectOptions));
        } else {
          children(layer.id).forEach((child) => add(child, node, insideFrame || layer.type === 'frame'));
        }
      };
      roots.forEach((layer) => add(layer, exportWorld, false));
      if (!bounds.length) throw new Error('添加可见图层后再导出。');
      const x = Math.floor(Math.min(...bounds.map((rect) => rect.x)));
      const y = Math.floor(Math.min(...bounds.map((rect) => rect.y)));
      const width = Math.ceil(Math.max(...bounds.map((rect) => rect.x + rect.width))) - x;
      const height = Math.ceil(Math.max(...bounds.map((rect) => rect.y + rect.height))) - y;
      if (!width || !height) throw new Error('可见内容的导出区域为空。');
      if (!assetLayers && (width > MAX_SIZE || height > MAX_SIZE || width * height > MAX_EXPORT_AREA)) {
        throw new Error('导出范围过大。选择较小的画框后再导出。');
      }
      const pixelRatio = assetLayers ? Math.min(1, 2048 / Math.max(width, height)) : 1;
      const blob = await scratch.toBlob({ x, y, width, height, pixelRatio, mimeType: 'image/png' });
      if (!blob) throw new Error('浏览器无法生成 PNG。');
      return { blob, width, height };
    } finally {
      scratch.destroy();
    }
  }

  async function toPng() {
    const selectedFrame = selected.size === 1 && selectedLayers().find((layer) => layer.type === 'frame' && !isImageDraft(layer) && !isHidden(layer));
    showNotice('正在读取原图并导出…');
    const { blob, width, height } = await rasterize({ frame: selectedFrame });
    if (disposed) return;
    const name = String(selectedFrame?.name || freeCanvasTitle(snapshot.project)).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
    download(blob, `${name}.png`);
    showNotice(`PNG 已生成 · ${width} × ${height}`);
  }

  const events = { signal: cleanup.signal };
  let gesture;
  let lastPan = -Infinity;
  let lastDrag = -Infinity;
  stageHost.addEventListener('pointerdown', (event) => {
    stageHost.focus({ preventScroll: true });
    if (event.button !== 1 && !spaceDown && mode !== 'pan') return;
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    stageHost.setPointerCapture(event.pointerId);
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, viewport: { ...canvas.viewport } };
  }, { ...events, capture: true });
  stageHost.addEventListener('pointermove', (event) => {
    if (gesture?.id !== event.pointerId) return;
    const { x, y, viewport } = gesture;
    canvas.viewport = { x: viewport.x + event.clientX - x, y: viewport.y + event.clientY - y, zoom: viewport.zoom };
    applyViewport();
  }, events);
  function endPan(event) {
    if (gesture?.id !== event.pointerId) return;
    const { viewport } = gesture;
    if (viewport.x !== canvas.viewport.x || viewport.y !== canvas.viewport.y) markDirty();
    lastPan = performance.now();
    gesture = null;
  }
  stageHost.addEventListener('pointerup', endPan, events);
  stageHost.addEventListener('pointercancel', endPan, events);
  stageHost.addEventListener('lostpointercapture', endPan, events);
  stageHost.addEventListener('wheel', (event) => {
    event.preventDefault();
    const rect = stageHost.getBoundingClientRect();
    zoomAt(canvas.viewport.zoom * Math.exp(-clamp(event.deltaY, -180, 180) * 0.003), { x: event.clientX - rect.left, y: event.clientY - rect.top });
  }, { ...events, passive: false });
  stage.on('pointerclick', (event) => {
    if (event.target === stage && mode === 'select' && !spaceDown && !Konva.isDragging() && performance.now() - Math.max(lastPan, lastDrag) >= 130) setSelection();
  });

  document.addEventListener('pointerdown', event => {
    if (activeChooser && !activeChooser.trigger.parentElement.contains(event.target)) closeChooser();
    if (!creationMenu.contains(event.target)) creationMenu.hidden = true;
  }, events);
  stage.on('dblclick dbltap', event => {
    if (readOnly || event.target !== stage || mode !== 'select' || spaceDown) return;
    const point = stage.getPointerPosition();
    if (!point) return;
    const viewport = canvas.viewport;
    const position = { x: Math.round((point.x - viewport.x) / viewport.zoom), y: Math.round((point.y - viewport.y) / viewport.zoom) };
    const actions = [
      ['新建图片节点', () => addImageDraft(position)],
      ['文字', () => addText(position)],
      ['画框', () => {
        if (!hasSpace()) return;
        const frame = newLayer('frame', { width: 420, height: 300, ...position });
        commit(() => { canvas.layers.push(frame); selected = new Set([frame.id]); });
      }],
    ];
    creationMenu.replaceChildren(...actions.map(([label, action]) => {
      const item = button(label);
      item.addEventListener('click', () => { creationMenu.hidden = true; action(); stageHost.focus(); });
      return item;
    }));
    creationMenu.style.left = `${clamp(point.x, 12, stage.width() - 156)}px`;
    creationMenu.style.top = `${clamp(point.y, 52, stage.height() - 124)}px`;
    creationMenu.hidden = false;
    creationMenu.querySelector('button')?.focus();
  });

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (activeChooser || !creationMenu.hidden)) {
      const focus = activeChooser?.trigger || stageHost;
      closeChooser();
      creationMenu.hidden = true;
      focus.focus();
      event.preventDefault();
      return;
    }
    if (event.target.matches('input, textarea, select, [contenteditable]') || event.isComposing) return;
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (key === ' ' && event.target === stageHost) {
      event.preventDefault();
      spaceDown = true;
      setMode(mode);
      return;
    }
    if (mod && key === 'z') stepHistory(event.shiftKey ? redo : undo, event.shiftKey ? undo : redo);
    else if (mod && key === 'y') stepHistory(redo, undo);
    else if (mod && key === 'g') event.shiftKey ? ungroup() : wrapSelection('group');
    else if (mod || event.altKey) return;
    else if (key === 'v') setMode('select');
    else if (key === 'h') setMode('pan');
    else if (key === 't' && !event.repeat) addText();
    else if (key === 'f' && !event.repeat) wrapSelection('frame');
    else if (key === 'escape') setSelection();
    else if (key === 'delete' || key === 'backspace') removeSelected();
    else if (key === '+' || key === '=') zoomAt(canvas.viewport.zoom * 1.2);
    else if (key === '-') zoomAt(canvas.viewport.zoom / 1.2);
    else if (key === '0') fitLayers();
    else if (event.target === stageHost && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
      const amount = event.shiftKey ? 10 : 1;
      const vector = { arrowup: [0, -amount], arrowdown: [0, amount], arrowleft: [-amount, 0], arrowright: [amount, 0] }[key];
      const layers = editableLayers();
      if (layers.length) commit(() => layers.forEach((layer) => { layer.x += vector[0]; layer.y += vector[1]; }));
      else setViewport({ ...canvas.viewport, x: canvas.viewport.x + vector[0] * 10, y: canvas.viewport.y + vector[1] * 10 });
    } else return;
    event.preventDefault();
  }, events);
  const clearSpace = () => { if (spaceDown) { spaceDown = false; setMode(mode); } };
  window.addEventListener('keyup', (event) => { if (event.code === 'Space') clearSpace(); }, events);
  window.addEventListener('blur', clearSpace, events);
  window.addEventListener('beforeunload', (event) => {
    if (editVersion !== savedVersion) { event.preventDefault(); event.returnValue = true; }
  }, events);

  back.addEventListener('click', async () => {
    if (await flush()) options.onBack?.();
    else if (conflict && window.confirm('当前编辑尚未保存。确认离开自由画布？')) options.onBack?.();
  });
  retry.addEventListener('click', async () => { if (await flush()) showNotice(''); });
  backup.addEventListener('click', () => download(new Blob([JSON.stringify(canvas, null, 2)], { type: 'application/json' }), '自由画布-当前编辑.json'));
  recover.addEventListener('click', () => operation('recover', async () => {
    if (!window.confirm('载入最新版本会替换当前编辑，确认继续？')) return;
    const latest = await options.request(projectPath, { method: 'GET' });
    if (disposed) return;
    if (!Number.isInteger(latest.pixelCanvas?.revision) || !latest.pixelCanvas.document) throw new Error('无法读取最新的自由画布版本。');
    canvas = copy(latest.pixelCanvas.document);
    revision = latest.pixelCanvas.revision;
    savedVersion = editVersion;
    conflict = false;
    selected.clear();
    undo = [];
    redo = [];
    applyViewport();
    saveState('已保存');
    render();
    scheduleGenerationQuery(0);
  }));
  selectButton.addEventListener('click', () => { setMode('select'); stageHost.focus(); });
  panButton.addEventListener('click', () => { setMode('pan'); stageHost.focus(); });
  assetButton.hidden = readOnly || !options.pickAssets;
  assetButton.addEventListener('click', pick);
  importButton.hidden = readOnly || !sourceNodes(snapshot).length;
  for (const control of [addImageButton, textButton, frameButton, groupButton, ungroupButton, undoButton, redoButton]) control.hidden = readOnly;
  importButton.addEventListener('click', importNodes);
  addImageButton.addEventListener('click', () => addImageDraft());
  textButton.addEventListener('click', () => addText());
  quickMode.addEventListener('click', () => { setMode(mode === 'select' ? 'pan' : 'select'); stageHost.focus(); });
  frameButton.addEventListener('click', () => wrapSelection('frame'));
  groupButton.addEventListener('click', () => wrapSelection('group'));
  ungroupButton.addEventListener('click', ungroup);
  undoButton.addEventListener('click', () => stepHistory(undo, redo));
  redoButton.addEventListener('click', () => stepHistory(redo, undo));
  exportButton.addEventListener('click', () => operation('export', toPng));
  zoomOut.addEventListener('click', () => zoomAt(canvas.viewport.zoom / 1.2));
  zoomIn.addEventListener('click', () => zoomAt(canvas.viewport.zoom * 1.2));
  zoomLabel.addEventListener('click', () => zoomAt(1));
  fit.addEventListener('click', fitLayers);
  toggleMap.addEventListener('click', () => {
    minimap.hidden = !minimap.hidden;
    toggleMap.setAttribute('aria-pressed', String(!minimap.hidden));
    updateMap();
  });
  minimap.addEventListener('click', (event) => {
    if (event.detail === 0) return fitLayers();
    if (!mapProjection) return;
    const rect = mapCanvas.getBoundingClientRect();
    const { ratio, offsetX, offsetY } = mapProjection;
    const x = ((event.clientX - rect.left) * mapCanvas.width / rect.width - offsetX) / ratio;
    const y = ((event.clientY - rect.top) * mapCanvas.height / rect.height - offsetY) / ratio;
    const { zoom } = canvas.viewport;
    setViewport({ x: stage.width() / 2 - x * zoom, y: stage.height() / 2 - y * zoom, zoom });
  });

  const resize = new ResizeObserver(([entry]) => {
    if (disposed) return;
    stage.size({ width: Math.max(1, Math.floor(entry.contentRect.width)), height: Math.max(1, Math.floor(entry.contentRect.height)) });
    scheduleVisiblePreviews();
    updateMap();
    positionSelectionBar();
  });
  resize.observe(stageHost);
  const initialSize = stageHost.getBoundingClientRect();
  stage.size({ width: Math.max(1, Math.floor(initialSize.width)), height: Math.max(1, Math.floor(initialSize.height)) });
  saveState(readOnly ? '仅查看' : '已保存');
  if (!canvas.layers.length && !outstandingCanvasGenerationSlots(canvas).length) {
    const first = createImageDraft();
    canvas.layers.push(first);
    selected.add(first.id);
    // Save the starter node with the first user edit, not merely by opening a canvas.
  } else if (canvas.layers.length === 1 && isImageDraft(canvas.layers[0])) selected.add(canvas.layers[0].id);
  applyViewport();
  render();
  scheduleGenerationQuery(0);

  if (!readOnly && snapshot.pixelCanvas?.revision === 1) {
    const pristine = (layer) => layer?.type === 'image' && /^reference-\d+$/.test(layer.id) && layer.width === 240 && layer.height === 240 && !layer.crop;
    const seedLayers = canvas.layers.filter(pristine);
    Promise.allSettled(seedLayers.map(async (layer) => {
      const image = await getImage(layer.assetId, 'preview', layer.assetVersionId);
      const ratio = 240 / Math.max(image.naturalWidth, image.naturalHeight);
      return { id: layer.id, width: Math.max(1, Math.round(image.naturalWidth * ratio)), height: Math.max(1, Math.round(image.naturalHeight * ratio)) };
    })).then((results) => {
      if (disposed || revision !== 1 || editVersion !== 0) return;
      let changed = false;
      for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        const { id, width, height } = result.value;
        const layer = selectLayer(id);
        if (pristine(layer) && (width !== layer.width || height !== layer.height)) {
          Object.assign(layer, { width, height });
          changed = true;
        }
      }
      if (changed) { markDirty(); render(); }
    });
  }

  return {
    flush,
    setAgentOpen(open) { agentToggle.setAttribute('aria-expanded', String(open)); },
    showAgentError,
    insertAgentImage: readOnly ? undefined : async asset => {
      if (disposed) return false;
      if (canvas.layers.some(layer => layer.type === 'image' && layer.assetId === asset.id)) return true;
      if (!await addAssets(asset, { skipExisting: true })) {
        return !disposed && canvas.layers.some(layer => layer.type === 'image' && layer.assetId === asset.id);
      }
      return flush();
    },
    destroy() {
      if (disposed) return;
      flush();
      disposed = true;
      clearTimeout(generationTimer);
      cleanup.abort();
      resize.disconnect();
      if (mapFrame) cancelAnimationFrame(mapFrame);
      if (previewFrame) cancelAnimationFrame(previewFrame);
      stage.destroy();
      root.remove();
      imageCache.clear();
    },
  };
}
