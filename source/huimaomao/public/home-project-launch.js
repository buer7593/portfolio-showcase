import { createFreeCanvas } from "./free-canvas-hub.js?v=20261202-unified-canvas";

function blankProjectTitle(launchId) {
  const token = String(launchId || "").replace(/[^A-Za-z0-9]/g, "").slice(-10) || "newproject";
  return `未命名画布 · ${token}`;
}

export function resolveHomeCreationTarget({ intent } = {}) {
  return intent === "script" ? "script" : "canvas";
}

export function describeHomeCreationReview() {
  return { action: "开始创作", hint: "在新画布中开始 Agent 对话。涉及费用的生成仍需确认。" };
}

export function createHomeProjectLauncher({ request, enterProject, enterScriptProject, sendMessage, prepareTask, uploadFiles, storage, storageKey = "hmm-home-project-launch-v2" }) {
  const attempts = new Map();
  function load(id) {
    if (attempts.has(id)) return attempts.get(id);
    let saved;
    try { saved = JSON.parse(storage?.getItem(`${storageKey}:${id}`) || "null"); } catch { /* Storage is optional. */ }
    const attempt = saved && typeof saved === "object" ? saved : {};
    attempts.set(id, attempt);
    return attempt;
  }
  function remember(id, attempt) {
    const { pending, ...saved } = attempt;
    try { storage?.setItem(`${storageKey}:${id}`, JSON.stringify(saved)); } catch { /* The in-memory retry still works. */ }
  }
  async function run(input, attempt) {
    const content = String(input.content || "").trim();
    const mode = ["image", "video"].includes(input.mode) ? input.mode : "auto";
    const intent = ["auto", "image", "video", "character", "story", "assets", "script", "storyboard", "previs", "style", "prompt"].includes(input.intent) ? input.intent : mode;
    const selected = input.skillSelection;
    const skillOptions = selected?.skillVersionId ? {
      skillVersionId: String(selected.skillVersionId), skillName: String(selected.skillName || '').slice(0,200),
      skillVersion: selected.skillVersion, manualSkill: selected.manualSkill === true,
      ...(selected.manualSkill === true ? {skillInputs:structuredClone(selected.skillInputs || {})} : {})
    } : {};
    if (skillOptions.skillVersionId?.length > 200) throw new Error('技能版本标识无效，请重新选择。');
    const skillSignature = JSON.stringify(skillOptions);
    if (attempt.skillSignature && attempt.skillSignature !== skillSignature) throw new Error('这次创作已绑定技能版本和输入，请沿原选择核对，避免改变未知请求。');
    attempt.skillSignature = skillSignature;
    if (attempt.projectId && attempt.intent && attempt.intent !== intent) throw new Error("这次创作已建立项目，请沿原方向重试，或从项目列表继续，避免错接项目。");
    attempt.intent = intent;
    const generationOptions = Object.fromEntries(Object.entries(input.generationOptions || {}).filter(([key, value]) =>
      ["modelId", "ratio", "resolution", "outputCount", "duration", "webSearch"].includes(key) &&
      ((typeof value === "string" && value.length <= 200) || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)))
    ));
    if (!input.blank && !input.prepareOnly && !content) throw new Error("请先描述你的创作想法。");
    const title = content.replace(/\s+/g, " ").slice(0, 80) || blankProjectTitle(input.launchId);
    let snapshot;
    if (!attempt.projectId) {
      if (intent === "script" && ["creating", "unknown"].includes(attempt.creationState)) {
        throw new Error("上次创建项目的结果尚未确认，请先在项目列表核对，避免重复创建。");
      }
      attempt.creationState = "creating";
      remember(input.launchId, attempt);
      try {
        snapshot = intent === "script" ? await request("/api/mandrama/projects", {
          method: "POST", body: {
            title,
            canvasMode: "free", entryIntent: intent,
            creationContext: { mode, intent, content: content.slice(0, 12000), generationOptions }
          }
        }) : await createFreeCanvas({ launchId: input.launchId, title, assetProjectId: input.assetProjectId,
          source: { type: "blank" } }, request);
        if (!snapshot.project?.id) throw new Error("项目创建结果无效，请在画布列表核对。");
        attempt.projectId = snapshot.project.id;
        attempt.creationState = "created";
      } catch (error) {
        attempt.creationState = error.status >= 400 && error.status < 500 ? "rejected" : "unknown";
        remember(input.launchId, attempt);
        throw error;
      }
      remember(input.launchId, attempt);
    }
    let assets = Array.isArray(input.attachments) ? input.attachments.filter(item => item?.id) : [];
    if (input.files?.length) {
      if (!attempt.uploadedAssets) {
        if (!uploadFiles) throw new Error("素材上传暂不可用，已创建的项目会保留。");
        const uploaded = await uploadFiles(input.files, attempt.projectId);
        attempt.uploadedAssets = Array.isArray(uploaded) ? uploaded : uploaded?.assets || uploaded?.items || [];
        remember(input.launchId, attempt);
      }
      assets = [...assets, ...attempt.uploadedAssets];
    }
    assets = [...new Map(assets.map(item => [item.id, item])).values()];
    if (intent === "script") {
      if (!enterScriptProject) throw new Error("编剧工作台入口尚未连接，输入内容已保留。");
      const base = `/api/mandrama/projects/${encodeURIComponent(attempt.projectId)}`;
      let current = await request(`${base}/script`);
      const missingAssets = assets.filter(asset => !(current.project.freeAssets || []).some(existing => existing.id === asset.id));
      if (missingAssets.length) {
        await request(`${base}/canvas-assets`, { method: "POST", body: { expectedRevision: current.project.revision, assetIds: missingAssets.map(asset => asset.id) } });
      }
      // Keep the exact first-save command for an interrupted response. The server's
      // operation receipt makes retries safe without overwriting subsequent edits.
      if (content && !attempt.scriptPrepared) {
        if (!attempt.scriptSeed && current.document.revision === 0) {
          attempt.scriptSeed = { expectedRevision: 0, operationId: `home-script:${input.launchId}`, draft: { ...current.document.draft, brief: content }, label: "首页创作想法" };
          remember(input.launchId, attempt);
        }
        if (attempt.scriptSeed) await request(`${base}/script/save`, { method: "POST", body: attempt.scriptSeed });
        attempt.scriptPrepared = true;
        remember(input.launchId, attempt);
      }
      await enterScriptProject(attempt.projectId);
      return { accepted: true, projectId: attempt.projectId };
    }
    await enterProject(attempt.projectId, { snapshot, openAgent: !input.blank || input.prepareOnly });
    if (attempt.submitted) return { accepted: true, projectId: attempt.projectId };
    const generationPreference = { ...generationOptions, kind: mode, modelId: generationOptions.modelId || "auto" };
    if (prepareTask && (!input.blank || input.prepareOnly)) {
      await prepareTask({ projectId: attempt.projectId, intent, content, generationPreference, skillOptions, attachmentAssets: assets, attachmentAssetIds: assets.map(item => item.id) });
    } else if (!prepareTask && input.prepareOnly) {
      throw new Error("画布任务准备入口暂不可用，已创建的项目和草稿会保留，请重试。");
    }
    if (input.blank || input.prepareOnly) return { accepted: true, projectId: attempt.projectId };
    const accepted = await sendMessage(content, {
      projectId: attempt.projectId,
      projectVersion: "current",
      ...skillOptions,
      generationPreference,
      attachmentAssets: assets,
      attachmentAssetIds: assets.map(item => item.id),
      idempotencyKey: `home-message:${input.launchId}`,
      conversationIdempotencyKey: `home-conversation:${input.launchId}`
    });
    if (accepted !== true) return { accepted: false, projectId: attempt.projectId, error: "项目已打开，首条对话未发送成功，草稿已保留，请在项目对话中重试。" };
    attempt.submitted = true;
    remember(input.launchId, attempt);
    return { accepted: true, projectId: attempt.projectId };
  }
  return {
    start(input) {
      if (!input?.launchId) return Promise.reject(new Error("缺少本次创作的标识，请重新发起。"));
      const attempt = load(input.launchId);
      if (attempt.pending) return attempt.pending;
      attempt.pending = run(input, attempt).finally(() => { delete attempt.pending; });
      return attempt.pending;
    }
  };
}
