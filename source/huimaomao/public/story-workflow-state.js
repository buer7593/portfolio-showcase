const STORY_WORKFLOW_SOURCE_LIMIT = 12000;

const STORY_WORKFLOW_STAGES = Object.freeze([
  { id: "story", label: "故事诊断", next: "storyboard" },
  { id: "storyboard", label: "分镜与状态", next: "visuals" },
  { id: "visuals", label: "视觉设定", next: "roughcut" },
  { id: "roughcut", label: "静态粗剪", next: "prompts" },
  { id: "prompts", label: "平台提示词", next: "acceptance" },
  { id: "acceptance", label: "验收交付", next: null }
]);

const STORY_WORKFLOW_PLATFORMS = Object.freeze([
  { id: "generic", label: "通用视频模型" },
  { id: "kling", label: "可灵" },
  { id: "jimeng", label: "即梦" },
  { id: "runway", label: "Runway" },
  { id: "veo-flow", label: "Veo / Flow" }
]);

function normalizeStoryWorkflowSource(value) {
  return String(value || "").replace(/\u0000/g, "").trim().slice(0, STORY_WORKFLOW_SOURCE_LIMIT);
}

function storyWorkflowSourceError(value) {
  const source = normalizeStoryWorkflowSource(value);
  if (!source) return "请先输入故事或剧情梗概";
  if (String(value || "").length > STORY_WORKFLOW_SOURCE_LIMIT) {
    return `故事内容不能超过 ${STORY_WORKFLOW_SOURCE_LIMIT} 字`;
  }
  return "";
}

function normalizeStoryWorkflowStage(value) {
  const stage = String(value || "").trim();
  return STORY_WORKFLOW_STAGES.some((item) => item.id === stage) ? stage : "";
}

function normalizeStoryWorkflowPlatform(value) {
  const platform = String(value || "").trim();
  return STORY_WORKFLOW_PLATFORMS.some((item) => item.id === platform) ? platform : "generic";
}

function storyWorkflowPlatformLabel(value) {
  const platform = normalizeStoryWorkflowPlatform(value);
  return STORY_WORKFLOW_PLATFORMS.find((item) => item.id === platform)?.label || "通用视频模型";
}

function storyWorkflowCanRun(record, stage) {
  const normalizedStage = normalizeStoryWorkflowStage(stage);
  if (!normalizedStage) return false;
  if (normalizedStage === "story") return true;
  if (!record || typeof record !== "object") return false;
  const approvals = new Set(Array.isArray(record.approvedStages) ? record.approvedStages : []);
  if (normalizedStage === "storyboard") return approvals.has("story") && Boolean(record.selectedDirectionId);
  const index = STORY_WORKFLOW_STAGES.findIndex((item) => item.id === normalizedStage);
  return index > 0 && approvals.has(STORY_WORKFLOW_STAGES[index - 1].id);
}

function storyWorkflowNextStage(stage) {
  return STORY_WORKFLOW_STAGES.find((item) => item.id === normalizeStoryWorkflowStage(stage))?.next || null;
}

function invalidateStoryWorkflowFrom(record = {}, stage) {
  const normalizedStage = normalizeStoryWorkflowStage(stage);
  const index = STORY_WORKFLOW_STAGES.findIndex((item) => item.id === normalizedStage);
  if (index < 0) return { ...record };
  const invalidated = new Set(STORY_WORKFLOW_STAGES.slice(index).map((item) => item.id));
  const outputs = { ...(record.outputs || {}) };
  for (const id of invalidated) delete outputs[id];
  return {
    ...record,
    outputs,
    approvedStages: (Array.isArray(record.approvedStages) ? record.approvedStages : [])
      .filter((id) => !invalidated.has(id)),
    selectedDirectionId: index === 0 ? "" : record.selectedDirectionId,
    status: "draft",
    currentStage: normalizedStage
  };
}

function buildStoryWorkflowRequestBody(provider, options = {}) {
  const stage = normalizeStoryWorkflowStage(options.stage);
  if (!stage) throw new Error("未知的漫剧工作流阶段");
  const record = options.record && typeof options.record === "object" ? options.record : {};
  const sourceStory = normalizeStoryWorkflowSource(options.sourceStory || record.sourceStory);
  const platform = normalizeStoryWorkflowPlatform(options.platform || record.platform);
  const feedback = String(options.feedback || "").trim().slice(0, 4000);
  const userPrompt = storyWorkflowUserPrompt({ record, sourceStory, platform, feedback });
  const visualReferenceImages = stage === "visuals"
    ? (Array.isArray(options.referenceImages) ? options.referenceImages : [])
        .filter((value) => typeof value === "string" && value.startsWith("data:image/"))
        .slice(0, 4)
    : [];
  const userContent = visualReferenceImages.length
    ? [
        { type: "text", text: `${userPrompt}\n\n本阶段附带视觉参考图。只分析与已确认分镜有关的角色、场景、道具和风格约束，并在 referenceDigest 中按图片顺序给出可复用摘要。` },
        ...visualReferenceImages.map((imageUrl) => ({
          type: "image_url",
          image_url: { url: imageUrl }
        }))
      ]
    : userPrompt;
  const body = {
    model: provider.model,
    stream: false,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: storyWorkflowSystemPrompt(stage, platform) },
      { role: "user", content: userContent }
    ]
  };
  if (provider.reasoningEffort) body.reasoning_effort = provider.reasoningEffort;
  else body.temperature = 0.2;
  return body;
}

function parseStoryWorkflowResponse(stage, content) {
  const normalizedStage = normalizeStoryWorkflowStage(stage);
  if (!normalizedStage) throw new Error("未知的漫剧工作流阶段");
  const raw = String(content || "").trim();
  if (!raw) throw new Error("漫剧工作流模型没有返回内容");
  let parsed;
  try {
    parsed = JSON.parse(extractJsonObject(raw));
  } catch {
    throw new Error("漫剧工作流模型返回了无法解析的 JSON");
  }
  return normalizeStageOutput(normalizedStage, parsed);
}

function validateStoryWorkflowOutputAgainstRecord(stage, output, record = {}) {
  const expectedShots = objectArray(record.outputs?.storyboard?.shots).length;
  if (!expectedShots || !["visuals", "roughcut", "prompts", "acceptance"].includes(stage)) return output;
  const actualShots = stage === "visuals"
    ? objectArray(output.shotKeyframes).length
    : objectArray(output.shots).length;
  if (actualShots !== expectedShots) {
    throw new Error(`${STORY_WORKFLOW_STAGES.find((item) => item.id === stage)?.label || stage}必须与 ${expectedShots} 个已确认分镜逐一对应`);
  }
  if (stage === "roughcut") {
    const total = objectArray(output.shots).reduce((sum, shot) => sum + Number(shot.duration || 0), 0);
    const expectedDuration = Number(record.outputs?.storyboard?.durationSeconds || 0);
    if (expectedDuration && Math.abs(total - expectedDuration) > 0.6) {
      throw new Error(`静态粗剪镜头时长合计必须为 ${expectedDuration} 秒`);
    }
  }
  return output;
}

function storyWorkflowMarkdown(record = {}) {
  const outputs = record.outputs || {};
  const story = outputs.story || {};
  const storyboard = outputs.storyboard || {};
  const visuals = outputs.visuals || {};
  const roughcut = outputs.roughcut || {};
  const prompts = outputs.prompts || {};
  const acceptance = outputs.acceptance || {};
  const lines = [
    `# ${cleanText(story.title, record.title || "AI漫剧工作流")}`,
    "",
    `- 目标平台：${storyWorkflowPlatformLabel(record.platform)}`,
    `- 当前状态：${record.status === "completed" ? "已完成" : "进行中"}`,
    "",
    "## 一句话故事",
    "",
    cleanText(story.logline, record.sourceStory),
    "",
    "## 导演方案",
    ""
  ];
  for (const option of objectArray(story.directorOptions)) {
    const selected = option.id === record.selectedDirectionId ? "（已选）" : "";
    lines.push(`### ${cleanText(option.id)} ${cleanText(option.name)}${selected}`, "", cleanText(option.summary), "");
  }
  lines.push("## 逐秒分镜", "");
  for (const shot of objectArray(storyboard.shots)) {
    lines.push(
      `### 镜头 ${numberValue(shot.shotNumber)}｜${numberValue(shot.startSecond)}—${numberValue(shot.endSecond)} 秒`,
      "",
      `- 画面：${cleanText(shot.visual)}`,
      `- 动作：${cleanText(shot.action)}`,
      `- 声音：${cleanText(shot.audio)}`,
      `- 证据：${cleanText(shot.evidence)}`,
      ""
    );
  }
  lines.push("## 视觉设定", "", `- 全局风格：${cleanText(visuals.styleBible)}`, `- 色彩与光线：${cleanText(visuals.colorAndLighting)}`, "");
  for (const shot of objectArray(visuals.shotKeyframes)) {
    lines.push(`### 关键帧 ${numberValue(shot.shotNumber)}`, "", cleanText(shot.imagePrompt), "", `- 参考要求：${textArray(shot.referenceRequirements).join("；")}`, "");
  }
  lines.push("## 静态粗剪", "", `- 成片：${cleanText(roughcut.media?.videoUrl, "尚未合成")}`, `- 合成方式：${cleanText(roughcut.media?.audioMode, "静态关键帧 + 字幕时间轴")}`, "");
  for (const shot of objectArray(roughcut.shots)) {
    lines.push(`- 镜头 ${numberValue(shot.shotNumber)}｜${numberValue(shot.duration)} 秒｜${cleanText(shot.motion)}｜字幕：${cleanText(shot.subtitle, "无")}`);
  }
  lines.push("", "## 平台提示词", "", "### 全局提示词", "", cleanText(prompts.globalPrompt), "", "### 全局负面约束", "", cleanText(prompts.negativePrompt), "");
  for (const shot of objectArray(prompts.shots)) {
    lines.push(`### 镜头 ${numberValue(shot.shotNumber)}`, "", cleanText(shot.videoPrompt), "", `- 连续性锁定：${textArray(shot.continuityLocks).join("；")}`, "");
  }
  lines.push("## 逐镜验收", "");
  for (const shot of objectArray(acceptance.shots)) {
    lines.push(`### 镜头 ${numberValue(shot.shotNumber)}`, "");
    for (const item of textArray(shot.passConditions)) lines.push(`- 通过：${item}`);
    for (const item of textArray(shot.rejectConditions)) lines.push(`- 退回：${item}`);
    lines.push("");
  }
  lines.push("## 失败规则库", "");
  for (const item of objectArray(acceptance.failureWriteback)) {
    lines.push(`- **${cleanText(item.tag, "未分类")}**：${cleanText(item.symptom)} → ${cleanText(item.correctionRule)}`);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function storyWorkflowSystemPrompt(stage, platform) {
  return [
    "你是AI漫剧项目的导演工作流引擎。目标不是追求空泛的电影感，而是让陌生观众只看一次就能复述故事。",
    "所有判断必须写成可以被画面或声音证明的事件。不得用紧张、诡异、不安等抽象词替代可见动作。",
    "每个镜头只承担一个主要剧情信息；关键人物、空间、道具必须保持连续；不可违反条件必须明确。",
    "只返回一个 JSON 对象，不要使用 Markdown，不要解释 JSON 之外的内容。",
    `当前阶段：${stage}；目标视频平台：${storyWorkflowPlatformLabel(platform)}。`,
    stageSchemaPrompt(stage)
  ].join("\n");
}

function storyWorkflowUserPrompt({ record, sourceStory, platform, feedback }) {
  const context = {
    sourceStory,
    platform: storyWorkflowPlatformLabel(platform),
    selectedDirectionId: record.selectedDirectionId || "",
    approvedStages: record.approvedStages || [],
    previousOutputs: record.outputs || {},
    visualReferenceDigest: record.visualReferenceDigest || record.outputs?.visuals?.referenceDigest || [],
    userFeedback: feedback || "（无）"
  };
  return [
    "根据以下项目上下文生成当前阶段结果。用户反馈优先于此前推测；重跑当前阶段时必须修正反馈指出的问题。",
    JSON.stringify(context)
  ].join("\n");
}

function stageSchemaPrompt(stage) {
  if (stage === "story") {
    return `返回结构：${JSON.stringify({
      title: "片名",
      logline: "一句话故事",
      format: { durationSeconds: 36, ratio: "9:16", genre: "悬疑", protagonistCount: 1, sceneCount: 1 },
      storyBeats: [{ beat: "事实/注意力转移/异常/证据/反转", event: "可见或可听事件", visualEvidence: "证明事件的画面" }],
      extracted: { characters: [{ name: "人物", role: "剧情功能", visibleFacts: ["可见事实"] }], locations: [{ name: "空间", continuityRules: ["空间连续性"] }], props: [{ name: "道具", initialState: "开始状态", changes: ["状态变化"], finalState: "结尾状态", irreversibleRules: ["不可违反条件"] }] },
      risks: ["可读性或连续性风险"],
      directorOptions: [{ id: "A", name: "方案名", summary: "处理摘要", audienceKnowledge: "观众何时知道什么", characterKnowledge: "角色何时知道什么", visualStrategy: "视觉策略", soundStrategy: "声音策略", endingEffect: "反转效果", strengths: ["优势"], risks: ["风险"] }]
    })}。directorOptions 必须恰好 3 个且 id 为 A、B、C；durationSeconds 必须为 30 至 45 秒。`;
  }
  if (stage === "storyboard") {
    return `只基于已确认故事和 selectedDirectionId 返回：${JSON.stringify({ selectedDirectionId: "A", durationSeconds: 36, shots: [{ shotNumber: 1, startSecond: 0, endSecond: 4, duration: 4, shotSize: "中景", visual: "画面", action: "单一动作", audio: "对白/环境音/音效", storyPurpose: "唯一信息", evidence: "观众据此确认什么", continuityIn: ["进入状态"], continuityOut: ["离开状态"] }], propTimeline: [{ object: "道具", states: [{ time: "0-4秒", state: "状态", evidence: "画面证据" }], irreversibleRules: ["不可违反条件"] }], continuityRules: ["全片连续性"] })}。总时长必须 30 至 45 秒，shots 必须 6 至 8 个、时间连续无重叠。`;
  }
  if (stage === "visuals") {
    return `只基于已确认分镜返回：${JSON.stringify({ referenceDigest: [{ imageNumber: 1, roles: ["角色/场景/道具/风格"], reusableConstraints: ["后续阶段可直接复用的客观视觉约束"] }], styleBible: "媒介、画风、年代、质感与构图规则", colorAndLighting: "全片色彩和光线锁定", characters: [{ name: "角色", appearanceLock: "稳定外观", costumeLock: "服装", forbiddenChanges: ["禁止变化"] }], locations: [{ name: "场景", layoutLock: "空间布局", anchorObjects: ["锚点物件"] }], props: [{ name: "道具", appearanceLock: "外观锁定", stateVariants: ["合法状态"] }], shotKeyframes: [{ shotNumber: 1, imagePrompt: "竖屏静态关键帧提示词", referenceRequirements: ["需要复用的角色/场景/道具参考"], continuityLocks: ["本镜头视觉锁定"], negativePrompt: "本镜头禁用项" }] })}。shotKeyframes 必须与分镜逐一对应；referenceDigest 只总结实际附带图片，不臆造未提供内容；不生成图片，不自动产生付费任务。`;
  }
  if (stage === "roughcut") {
    return `只基于已确认分镜和视觉设定返回：${JSON.stringify({ durationSeconds: 36, format: { ratio: "9:16", width: 1080, height: 1920, fps: 25 }, shots: [{ shotNumber: 1, duration: 4, motion: "静止/轻微推近/轻微平移", transition: "硬切/淡入淡出", subtitle: "本镜字幕或空字符串", audioCue: "临时对白/旁白/音效提示" }], storyQuestions: [{ question: "看一次后应能回答的问题", expectedAnswer: "明确答案" }], renderNotes: ["粗剪检查重点"] })}。shots 必须与分镜逐一对应，总时长一致；只允许克制的静态图运动，不新增剧情。`;
  }
  if (stage === "prompts") {
    return `只基于已确认粗剪，针对目标平台返回：${JSON.stringify({ platform: "平台名", globalPrompt: "全片共享约束", negativePrompt: "全片禁用内容", shots: [{ shotNumber: 1, videoPrompt: "视频生成提示词", referenceRequirements: ["参考锁定"], cameraMotion: "必要且克制的运镜", motionLimits: ["禁止运动"], continuityLocks: ["连续性锁定"] }] })}。shots 必须与已确认粗剪逐一对应，不得新增剧情。`;
  }
  return `只基于全部已确认结果返回：${JSON.stringify({ storyQuestions: [{ question: "观看一次后应能回答的问题", expectedAnswer: "明确答案" }], globalChecks: ["全片通过条件"], shots: [{ shotNumber: 1, passConditions: ["逐帧可观察的通过条件"], rejectConditions: ["出现即退回的错误"] }], failureWriteback: [{ tag: "失败标签", symptom: "可观察症状", likelyCause: "最可能原因", correctionRule: "写回工作流的短规则", writeTo: "workflow" }] })}。逐镜条件必须覆盖关键动作、道具状态、连续性和禁用条件。`;
}

function normalizeStageOutput(stage, value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("漫剧工作流返回结构无效");
  if (stage === "story") {
    const directorOptions = objectArray(value.directorOptions).slice(0, 3).map((item, index) => ({ ...item, id: ["A", "B", "C"][index], name: cleanText(item.name, `导演方案 ${index + 1}`), summary: cleanText(item.summary), strengths: textArray(item.strengths), risks: textArray(item.risks) }));
    if (directorOptions.length !== 3) throw new Error("故事诊断必须返回 3 个导演方案");
    return { ...value, title: cleanText(value.title, "未命名漫剧"), logline: cleanText(value.logline), format: { ...(value.format || {}), durationSeconds: clampNumber(value.format?.durationSeconds, 30, 45, 36), ratio: "9:16" }, storyBeats: objectArray(value.storyBeats), risks: textArray(value.risks), directorOptions };
  }
  if (stage === "storyboard") {
    const shots = normalizeShots(value.shots, 8);
    if (shots.length < 6 || shots.length > 8) throw new Error("逐秒分镜必须包含 6 至 8 个镜头");
    return { ...value, durationSeconds: clampNumber(value.durationSeconds, 30, 45, 36), shots, propTimeline: objectArray(value.propTimeline), continuityRules: textArray(value.continuityRules) };
  }
  if (stage === "visuals") {
    const shotKeyframes = objectArray(value.shotKeyframes).slice(0, 8).map((shot, index) => ({ ...shot, shotNumber: index + 1, imagePrompt: cleanText(shot.imagePrompt), referenceRequirements: textArray(shot.referenceRequirements), continuityLocks: textArray(shot.continuityLocks), negativePrompt: cleanText(shot.negativePrompt) }));
    if (!shotKeyframes.length) throw new Error("视觉设定缺少逐镜关键帧提示词");
    const referenceDigest = objectArray(value.referenceDigest).slice(0, 4).map((item, index) => ({
      imageNumber: index + 1,
      roles: textArray(item.roles).slice(0, 8),
      reusableConstraints: textArray(item.reusableConstraints).slice(0, 20)
    }));
    return { ...value, referenceDigest, styleBible: cleanText(value.styleBible), colorAndLighting: cleanText(value.colorAndLighting), characters: objectArray(value.characters), locations: objectArray(value.locations), props: objectArray(value.props), shotKeyframes };
  }
  if (stage === "roughcut") {
    const shots = objectArray(value.shots).slice(0, 8).map((shot, index) => ({ ...shot, shotNumber: index + 1, duration: Math.max(0.5, numberValue(shot.duration)), motion: cleanText(shot.motion, "静止"), transition: cleanText(shot.transition, "硬切"), subtitle: cleanText(shot.subtitle), audioCue: cleanText(shot.audioCue) }));
    if (!shots.length) throw new Error("静态粗剪缺少镜头时间轴");
    return { ...value, durationSeconds: clampNumber(value.durationSeconds, 30, 45, 36), format: { ...(value.format || {}), ratio: "9:16", width: 1080, height: 1920, fps: 25 }, shots, storyQuestions: objectArray(value.storyQuestions), renderNotes: textArray(value.renderNotes) };
  }
  if (stage === "prompts") {
    const shots = objectArray(value.shots).map((shot, index) => ({ ...shot, shotNumber: index + 1, continuityLocks: textArray(shot.continuityLocks), motionLimits: textArray(shot.motionLimits), referenceRequirements: textArray(shot.referenceRequirements) }));
    if (!shots.length) throw new Error("平台提示词缺少逐镜内容");
    return { ...value, globalPrompt: cleanText(value.globalPrompt), negativePrompt: cleanText(value.negativePrompt), shots };
  }
  const shots = objectArray(value.shots).map((shot, index) => ({ ...shot, shotNumber: index + 1, passConditions: textArray(shot.passConditions), rejectConditions: textArray(shot.rejectConditions) }));
  if (!shots.length) throw new Error("验收结果缺少逐镜条件");
  return { ...value, storyQuestions: objectArray(value.storyQuestions), globalChecks: textArray(value.globalChecks), shots, failureWriteback: objectArray(value.failureWriteback).map((item) => ({ ...item, writeTo: "workflow" })) };
}

function normalizeShots(value, limit) {
  return objectArray(value).slice(0, limit).map((shot, index) => ({ ...shot, shotNumber: index + 1, startSecond: numberValue(shot.startSecond), endSecond: numberValue(shot.endSecond), duration: numberValue(shot.duration) }));
}

function extractJsonObject(value) {
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return value;
  return value.slice(start, end + 1);
}

function cleanText(value, fallback = "") {
  return String(value || fallback).replace(/\s+/g, " ").trim();
}

function textArray(value) {
  return (Array.isArray(value) ? value : []).map((item) => cleanText(item)).filter(Boolean);
}

function objectArray(value) {
  return (Array.isArray(value) ? value : []).filter((item) => item && typeof item === "object" && !Array.isArray(item));
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number * 10) / 10) : 0;
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
}

export {
  STORY_WORKFLOW_PLATFORMS,
  STORY_WORKFLOW_SOURCE_LIMIT,
  STORY_WORKFLOW_STAGES,
  buildStoryWorkflowRequestBody,
  invalidateStoryWorkflowFrom,
  normalizeStoryWorkflowPlatform,
  normalizeStoryWorkflowSource,
  normalizeStoryWorkflowStage,
  parseStoryWorkflowResponse,
  storyWorkflowCanRun,
  storyWorkflowMarkdown,
  storyWorkflowNextStage,
  storyWorkflowPlatformLabel,
  storyWorkflowSourceError,
  validateStoryWorkflowOutputAgainstRecord
};
