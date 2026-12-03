import { uploadAssetFiles } from "./request-lifecycle.js?v=20261130-team-pixel-canvas";
import { canvasOperationState } from "./free-canvas-generation-state.js?v=20261130-canvas-direct";

const refineTools = [
  { id: "upscale", label: "高清放大" },
  { id: "remove-background", label: "去背景" },
  { id: "mask-edit", label: "局部重绘" },
  { id: "expand", label: "AI 扩图" },
  { id: "cleanup", label: "去瑕疵" }
];

const ciTool = { "remove-background": "matting", cleanup: "cleanup" };

function operationButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function displayQuote(quote) {
  const amount = quote.total ?? Number(quote.unitMicros) / 1e6;
  if (!Number.isFinite(amount) || !quote.currency) throw new Error("缺少可核对的本次报价。");
  return `${amount} ${quote.currency === "platform-credit" ? "平台积分" : quote.currency}`;
}

function binding(source) {
  if (!source?.assetId || !source.assetVersionId || !source.sha256) throw new Error("无法核对所选图片的原图版本。");
  return { assetId: source.assetId, assetVersionId: source.assetVersionId, sha256: source.sha256 };
}

function outputAsset(output, projectId, label) {
  const id = output.assetId;
  const params = new URLSearchParams({ id, projectId, variant: "original" });
  if (output.assetVersionId) params.set("assetVersionId", output.assetVersionId);
  return { ...output, id, name: label, referenceUrl: `/api/asset-library/media?${params}` };
}

function openUpscaleDialog({ call, prepareSource, assetId, assetVersionId, projectId, signal }) {
  if (signal.aborted) return null;
  const tool = "upscale";
  const title = "高清放大";
  const key = `hmm-free-canvas-upscale:${projectId}:${assetId}:${assetVersionId || ""}`;
  let operationId;
  try { operationId = sessionStorage.getItem(key) || undefined; } catch { /* The current dialog can still recover its operation. */ }

  const dialog = document.createElement("dialog");
  dialog.className = "free-canvas-tool-dialog";
  dialog.setAttribute("aria-label", title);
  const heading = document.createElement("h2");
  heading.textContent = title;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const actions = document.createElement("div");
  const close = operationButton("关闭", () => dialog.close());
  const magnify = document.createElement("select");
  magnify.append(new Option("2 倍", "2"), new Option("4 倍", "4"));
  const magnifyField = document.createElement("label");
  magnifyField.append("放大倍率", magnify);
  magnifyField.hidden = true;
  dialog.append(heading, magnifyField, status, actions);
  document.body.append(dialog);
  dialog.showModal();

  let source;
  let receipt;
  let latest;
  let result;
  let busy = false;
  const closeOnNavigation = () => dialog.close();
  const completed = new Promise(resolve => {
    dialog.addEventListener("close", () => {
      signal.removeEventListener("abort", closeOnNavigation);
      dialog.remove();
      resolve(result || null);
    }, { once: true });
  });
  signal.addEventListener("abort", closeOnNavigation, { once: true });

  function remember(id) {
    operationId = id;
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch { /* Continue with the current dialog's receipt. */ }
  }

  function accept(data) {
    const next = data.receipt;
    const quote = next.quote ? displayQuote(next.quote) : "";
    latest = data;
    receipt = next;
    const state = receipt.status;
    const labels = {
      estimated: "估价已保存。请确认本次费用。", approved: "费用已确认。提交后开始处理。",
      archiving: "结果正在入库，请查询原操作。", submitting: "提交状态尚未确认，请查询原操作。",
      unknown: "处理结果尚未确认，请查询原操作。", succeeded: "结果已保存，可添加为独立图层。",
      cancelled: "操作已取消。", failed: "图片处理失败。"
    };
    status.textContent = `${labels[state] || "请检查原操作状态。"}${quote ? ` 本次 ${quote}。` : ""}`;
    if (receipt.target?.width && receipt.target?.height) {
      status.append(` 目标尺寸 ${receipt.target.width} × ${receipt.target.height}。`);
    }
  }

  async function readStatus() {
    try { accept(await call(tool, `status?operationId=${encodeURIComponent(operationId)}`)); }
    catch (error) {
      if (error.status === 404 && !receipt) {
        remember(undefined);
        return readCapabilities();
      }
      throw error;
    }
  }

  async function readCapabilities() {
    const capabilities = await call(tool, "capabilities");
    if (!capabilities.supported) {
      status.textContent = capabilities.reason || "当前环境未开放这项图片处理能力。";
      return;
    }
    const factors = (capabilities.magnifications || []).filter(value => [2, 4].includes(value));
    if (!factors.length) {
      status.textContent = "当前账号没有已核验的放大倍率。";
      return;
    }
    magnify.replaceChildren(...factors.map(value => new Option(`${value} 倍`, String(value))));
    source = await prepareSource(assetId, assetVersionId);
    status.textContent = "选择倍率，再获取本次估价。";
  }

  function run(fn) {
    if (busy || !dialog.open) return;
    busy = true;
    render();
    void Promise.resolve().then(fn).catch(error => {
      status.textContent = error.message || "图片处理暂时不可用。";
    }).finally(() => {
      busy = false;
      if (dialog.open) render();
    });
  }

  function render() {
    const controls = [];
    const state = receipt?.status;
    magnifyField.hidden = !source || Boolean(operationId);
    magnify.disabled = busy || magnify.options.length === 1;
    if (!operationId && source) {
      controls.push(operationButton("获取估价", () => run(async () => {
        if (!dialog.open || signal.aborted) return;
        const original = binding(source.source);
        remember(crypto.randomUUID());
        accept(await call(tool, "estimate", {
          operationId, expectedRevision: source.revision, source: original, magnify: Number(magnify.value)
        }));
      })));
    }
    if (state === "estimated") {
      controls.push(operationButton("确认本次费用", () => run(async () => {
        const { quote, estimateSha256 } = receipt;
        accept(await call(tool, "confirm", {
          operationId, estimateSha256, expectedRevision: latest.revision, maximumCost: quote.total, currency: quote.currency
        }));
      })));
    }
    if (state === "approved") {
      controls.push(operationButton("按已确认费用提交", () => run(async () => {
        const estimateSha256 = receipt.estimateSha256;
        receipt = { ...receipt, status: "submitting" };
        accept(await call(tool, "submit", { operationId, estimateSha256, expectedRevision: latest.revision }));
      })));
    }
    if (operationId) controls.push(operationButton("查询原操作", () => run(readStatus)));
    if (state === "succeeded" && (latest.output || receipt.output)?.assetId) {
      controls.push(operationButton("添加为新图层", () => {
        result = outputAsset(latest.output || receipt.output, projectId, title);
        remember(undefined);
        dialog.close();
      }));
    }
    for (const control of controls) control.disabled = busy;
    actions.replaceChildren(...controls, close);
  }

  status.textContent = operationId ? "正在查询原操作…" : "正在读取图片处理能力…";
  run(operationId ? readStatus : readCapabilities);
  return completed;
}

function requireExpansionCapability(capabilities) {
  if (!capabilities.expansion?.supported) throw new Error(capabilities.expansion?.reason || "当前通道没有可用的扩图模型。");
}

export function createFreeCanvasOperations({ project, request, signal, readOnly = false, workspace }) {
  readOnly ||= workspace?.canWrite === false || project.workspace?.canWrite === false;
  const backingProjectId = project.project.assetProjectId;
  const root = `/api/creative/projects/${encodeURIComponent(project.project.id)}/pixel-canvas/tools/`;
  const call = (tool, path, body) => {
    signal.throwIfAborted();
    if (readOnly && body !== undefined) throw new Error("当前画布为只读。");
    return request(`${root}${tool}/${path}`, {
      signal, ...(body === undefined ? {} : { method: "POST", body })
    });
  };
  const generationCapabilities = () => call("generation", "capabilities");
  const readGenerationHistory = () => call("generation", "status");
  if (readOnly) return { readGenerationHistory };

  async function prepareBoundSource(assetId, assetVersionId) {
    const data = await call("source", "prepare", { assetId });
    const { source, originalSource } = data;
    if (assetVersionId && (originalSource || source)?.assetVersionId !== assetVersionId) {
      throw new Error("图层固定的原图版本已变化。请选择对应原图后重试。");
    }
    return data;
  }

  async function prepareSource(assetId, assetVersionId) {
    return (await prepareBoundSource(assetId, assetVersionId)).source;
  }

  async function uploadPng(blob, name) {
    const [asset] = await uploadAssetFiles([new File([blob], name, { type: "image/png" })], { projectId: backingProjectId, signal });
    return asset.id;
  }

  async function submit(tool, body, tracking, { title, ratio, sourceLayerIds, actor, count = 1 }) {
    const operationId = crypto.randomUUID();
    await tracking.beforeSubmit({ operationId, tool, actor, count, ratio, title, sourceLayerIds });
    try {
      const receipt = await call(tool, "submit", { operationId, ...body });
      tracking.onState(canvasOperationState(tool, receipt, operationId));
    } catch (error) {
      // A lost response may have already committed the operation. The saved ID
      // allows status recovery without issuing a second provider submission.
      if ([400, 401, 403, 404, 413, 422, 429].includes(error.status)) tracking.onRejected(operationId, error.message);
      throw error;
    } finally {
      tracking.afterSubmit(operationId);
    }
  }

  return {
    refineTools, readGenerationHistory, generationCapabilities,
    async readOperationState(tool, operationId) {
      const receipt = await call(tool, `status?operationId=${encodeURIComponent(operationId)}`);
      return canvasOperationState(tool, receipt, operationId);
    },
    async reconcileGenerationOperation(operationId) {
      return canvasOperationState("generation", await call("generation", "reconcile", { operationId }), operationId);
    },
    async prepareExpansionSource({ assetId, assetVersionId }) {
      const capabilities = await generationCapabilities();
      requireExpansionCapability(capabilities);
      return { source: binding(await prepareSource(assetId, assetVersionId)), targets: capabilities.expansion.targets };
    },
    async refineCapabilities(tool) {
      if (!ciTool[tool]) return null;
      const capabilities = await call(ciTool[tool], "capabilities");
      if (!capabilities.supported) throw new Error(capabilities.reason || "当前环境未开放这项图片处理能力。");
      return capabilities;
    },
    async onGenerate({ prompt, model, referenceAssetIds = [], count, options = {}, compositionBlob, generationTracking, sourceLayers = [] }) {
      const capabilities = await generationCapabilities();
      const selected = capabilities.models?.find(item => item.model === model && item.available);
      if (!selected) throw new Error("主站当前未开放所选生图模型。");
      const maximum = selected.maxReferences - Number(Boolean(compositionBlob));
      const references = referenceAssetIds;
      if (references.length > maximum) throw new Error(`所选模型本次最多支持 ${maximum} 张独立参考图。`);
      const ratio = options.aspectRatio || selected.defaultRatio;
      if (!selected.ratios.includes(ratio) || count > selected.maxOutputs) throw new Error("画幅或数量不受所选模型支持。");
      const ids = [];
      if (compositionBlob) {
        if (compositionBlob.type !== "image/png") throw new Error("排布参考图需要使用 PNG。");
        ids.push(await uploadPng(compositionBlob, "画布排布参考.png"));
      }
      for (const assetId of references) {
        const sourceLayer = sourceLayers.find(layer => layer.assetId === assetId);
        ids.push(binding(await prepareSource(assetId, sourceLayer?.assetVersionId)).assetId);
      }
      const title = compositionBlob ? "排布融合" : "AI 生图";
      await submit("generation", { request: { model, prompt, count, ratio, resolution: selected.defaultResolution, name: title, referenceAssetIds: [...new Set(ids)] } },
        generationTracking, { title, ratio, count, actor: capabilities.actor, sourceLayerIds: sourceLayers.map(layer => layer.id) });
    },
    ...(project.pixelCanvas?.assetProjectId ? { onArchive: ({ assetId }) => call("archive", "save", { assetId }) } : {}),
    async onRefine({ tool, assetId, layerId, layer, maskBlob, prompt, expansion, expansionSource, generationTracking }) {
      if (tool === "upscale") {
        return openUpscaleDialog({ call, prepareSource: prepareBoundSource, assetId, assetVersionId: layer.assetVersionId, projectId: backingProjectId, signal });
      }
      const title = refineTools.find(item => item.id === tool)?.label;
      const sourceLayerIds = [layerId];
      if (ciTool[tool]) {
        if (tool === "cleanup" && (maskBlob?.type !== "image/png" || maskBlob.size > 4 * 1024 * 1024)) {
          throw new Error("去瑕疵遮罩需要使用 4 MB 以内的黑白 PNG。");
        }
        const source = await prepareSource(assetId, layer.assetVersionId);
        const body = { source: binding(source) };
        if (tool === "cleanup") body.maskAssetId = await uploadPng(maskBlob, "画布去瑕疵遮罩.png");
        await submit(ciTool[tool], body, generationTracking, { title, ratio: `${source.width || layer.width}:${source.height || layer.height}`, sourceLayerIds });
        return;
      }
      const expands = tool === "expand";
      if (!expands && tool !== "mask-edit") throw new Error("这项图片处理尚不可用。");
      if (!expands && (maskBlob?.type !== "image/png" || maskBlob.size > 4 * 1024 * 1024)) {
        throw new Error("遮罩需要使用 4 MB 以内的透明 PNG。");
      }
      if (expands && (!expansion || !expansionSource)) throw new Error("请从已核对的原图设置扩图边界和目标尺寸。");
      const capabilities = await generationCapabilities();
      if (expands) requireExpansionCapability(capabilities);
      const model = capabilities.models?.find(item => item.available && item.maskEditing?.supported && (!expands || (
        capabilities.expansion.models.includes(item.model) && (capabilities.fixture || item.maskEditing.expansionTargets?.some(
          target => target.width === expansion.target.width && target.height === expansion.target.height
        ))
      )));
      if (!model) throw new Error(expands ? "所选扩图尺寸已不可用，请重新打开扩图。" : "主站当前没有可用的透明遮罩编辑模型。");
      const plan = { source: binding(expands ? expansionSource : await prepareSource(assetId, layer.assetVersionId)) };
      if (expands) plan.expansion = expansion;
      else plan.maskAssetId = await uploadPng(maskBlob, "画布编辑遮罩.png");
      const { maskEdit, outputOptions } = await call("mask", "prepare", plan);
      if (!maskEdit?.source?.assetId) throw new Error("服务器尚未确认本次原图和遮罩。");
      await submit("generation", { request: { model: model.model, prompt, count: 1, name: title, maskEdit, ...outputOptions } },
        generationTracking, { title, actor: capabilities.actor, ratio: `${maskEdit.width}:${maskEdit.height}`, sourceLayerIds });
    }
  };
}
