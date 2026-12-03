const REQUIREMENT_ANALYSIS_VERSION = 1;
const REQUIREMENT_SOURCE_LIMIT = 120000;
const REQUIREMENT_REFERENCE_ANALYSIS_LIMIT = 12;
const REQUIREMENT_CHUNK_TARGET_CHARS = 90000;
const REQUIREMENT_CHUNK_HARD_CHARS = 120000;
const REQUIREMENT_CHUNK_TARGET_PARAGRAPHS = 1500;
const REQUIREMENT_CHUNK_HARD_PARAGRAPHS = 2000;
const REQUIREMENT_ANALYSIS_MAX_TOTAL_CHARS = 1200000;
const REQUIREMENT_ANALYSIS_MAX_TOTAL_PARAGRAPHS = 20000;
const REQUIREMENT_ANALYSIS_MAX_CHUNKS = 16;
const REQUIREMENT_LONG_PARAGRAPH_PART_CHARS = 60000;

const REQUIREMENT_CATEGORIES = [
  "deliverable",
  "dimension",
  "theme",
  "style",
  "styleFreedom",
  "mandatory",
  "prohibition",
  "dynamic",
  "adaptation",
  "acceptance",
  "reference",
  "other"
];

const REQUIREMENT_CATEGORY_LABELS = {
  deliverable: "交付物",
  dimension: "尺寸",
  theme: "主题",
  style: "美术风格",
  styleFreedom: "风格自由度",
  mandatory: "硬性要求",
  prohibition: "禁止项",
  dynamic: "动态要求",
  adaptation: "适配场景",
  acceptance: "验收标准",
  reference: "参考资料",
  other: "其他"
};

function normalizeRequirementSource(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .trim();
}

function normalizeRequirementParagraphs(value) {
  const source = Array.isArray(value)
    ? value
    : normalizeRequirementSource(value).split("\n");
  const prepared = source
    .map((item, index) => ({
      number: typeof item === "object" ? positiveInteger(item?.number) : 0,
      sourceParagraphNumber: typeof item === "object"
        ? positiveInteger(item?.sourceParagraphNumber || item?.number)
        : index + 1,
      partIndex: typeof item === "object" ? positiveInteger(item?.partIndex) : 0,
      text: cleanRequirementText(typeof item === "string" ? item : item?.text)
    }))
    .filter((item) => item.text);
  const canPreserveNumbers = prepared.length > 0
    && prepared.every((item) => item.number > 0 && item.text.length <= REQUIREMENT_LONG_PARAGRAPH_PART_CHARS)
    && new Set(prepared.map((item) => item.number)).size === prepared.length;
  if (canPreserveNumbers) {
    return prepared.map((item) => ({
      number: item.number,
      text: item.text,
      ...(item.sourceParagraphNumber && item.sourceParagraphNumber !== item.number
        ? { sourceParagraphNumber: item.sourceParagraphNumber }
        : {}),
      ...(item.partIndex ? { partIndex: item.partIndex } : {})
    }));
  }
  const normalized = [];
  for (const item of prepared) {
    const parts = splitRequirementParagraph(item.text, REQUIREMENT_LONG_PARAGRAPH_PART_CHARS);
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      normalized.push({
        number: normalized.length + 1,
        text: parts[partIndex],
        ...(parts.length > 1
          ? { sourceParagraphNumber: item.sourceParagraphNumber, partIndex: partIndex + 1 }
          : {})
      });
    }
  }
  return normalized;
}

function splitRequirementParagraph(value, maxChars = REQUIREMENT_LONG_PARAGRAPH_PART_CHARS) {
  const text = cleanRequirementText(value);
  if (!text || text.length <= maxChars) return text ? [text] : [];
  const parts = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars + 1);
    const minimumBreak = Math.floor(maxChars * 0.55);
    let breakAt = -1;
    const sentenceMatches = [...window.matchAll(/[。！？!?；;]\s*/g)];
    for (const match of sentenceMatches) {
      const candidate = (match.index || 0) + match[0].length;
      if (candidate >= minimumBreak && candidate <= maxChars) breakAt = candidate;
    }
    if (breakAt < minimumBreak) {
      const whitespace = window.lastIndexOf(" ", maxChars);
      breakAt = whitespace >= minimumBreak ? whitespace + 1 : maxChars;
    }
    parts.push(remaining.slice(0, breakAt).trim());
    remaining = remaining.slice(breakAt).trim();
  }
  if (remaining) parts.push(remaining);
  return parts.filter(Boolean);
}

function planRequirementAnalysisChunks(value, options = {}) {
  const paragraphs = normalizeRequirementParagraphs(value);
  const totalChars = paragraphs.reduce((sum, item) => sum + item.text.length, 0);
  const totalParagraphs = paragraphs.length;
  const referenceCount = Math.max(
    0,
    Math.min(REQUIREMENT_REFERENCE_ANALYSIS_LIMIT, Math.floor(Number(options.referenceCount) || 0))
  );
  const chunks = [];
  let current = [];
  let currentChars = 0;
  let overflow = false;
  const flush = () => {
    if (!current.length) return;
    if (chunks.length >= REQUIREMENT_ANALYSIS_MAX_CHUNKS) {
      overflow = true;
      current = [];
      currentChars = 0;
      return;
    }
    chunks.push({
      id: `chunk-${chunks.length + 1}`,
      index: chunks.length,
      startParagraph: current[0].number,
      endParagraph: current[current.length - 1].number,
      paragraphCount: current.length,
      charCount: currentChars
    });
    current = [];
    currentChars = 0;
  };
  for (const paragraph of paragraphs) {
    const nextChars = currentChars + paragraph.text.length;
    if (current.length && (
      current.length >= REQUIREMENT_CHUNK_TARGET_PARAGRAPHS
      || nextChars > REQUIREMENT_CHUNK_TARGET_CHARS
    )) {
      flush();
    }
    if (overflow) break;
    current.push(paragraph);
    currentChars += paragraph.text.length;
    if (
      current.length >= REQUIREMENT_CHUNK_HARD_PARAGRAPHS
      || currentChars >= REQUIREMENT_CHUNK_HARD_CHARS
    ) {
      flush();
    }
  }
  flush();
  const exceedsScope = totalChars > REQUIREMENT_ANALYSIS_MAX_TOTAL_CHARS
    || totalParagraphs > REQUIREMENT_ANALYSIS_MAX_TOTAL_PARAGRAPHS
    || overflow;
  const status = exceedsScope ? "requires_scope" : chunks.length > 1 ? "chunked" : "single";
  const analysisCalls = status === "requires_scope"
    ? 0
    : Math.max(1, chunks.length) + requirementMergeRequestCount(chunks.length);
  const digestCalls = status === "requires_scope" || referenceCount === 0 ? 0 : 1;
  return {
    status,
    totalChars,
    totalParagraphs,
    chunkCount: overflow ? REQUIREMENT_ANALYSIS_MAX_CHUNKS + 1 : chunks.length,
    estimatedRequestCount: analysisCalls + digestCalls,
    referenceDigestRequired: digestCalls > 0,
    chunks: exceedsScope ? [] : chunks,
    limits: {
      chunkTargetChars: REQUIREMENT_CHUNK_TARGET_CHARS,
      chunkHardChars: REQUIREMENT_CHUNK_HARD_CHARS,
      chunkTargetParagraphs: REQUIREMENT_CHUNK_TARGET_PARAGRAPHS,
      chunkHardParagraphs: REQUIREMENT_CHUNK_HARD_PARAGRAPHS,
      maxTotalChars: REQUIREMENT_ANALYSIS_MAX_TOTAL_CHARS,
      maxTotalParagraphs: REQUIREMENT_ANALYSIS_MAX_TOTAL_PARAGRAPHS,
      maxChunks: REQUIREMENT_ANALYSIS_MAX_CHUNKS
    }
  };
}

function requirementMergeRequestCount(chunkCount) {
  let remaining = Math.max(0, Math.floor(Number(chunkCount) || 0));
  let calls = 0;
  while (remaining > 1) {
    calls += Math.floor(remaining / 4) + (remaining % 4 > 1 ? 1 : 0);
    remaining = Math.ceil(remaining / 4);
  }
  return calls;
}

function requirementSourceError(value) {
  const source = normalizeRequirementSource(value);
  if (source.length < 8) return "需求文档没有可分析的正文";
  if (source.length > REQUIREMENT_SOURCE_LIMIT) {
    return `需求正文不能超过 ${REQUIREMENT_SOURCE_LIMIT} 个字符`;
  }
  return "";
}

function detectRequirementAnchors(paragraphs) {
  const normalized = normalizeRequirementParagraphs(paragraphs);
  const anchors = new Map();
  for (const paragraph of normalized) {
    const bracketed = paragraph.text.match(/【\s*内容\s*(\d{1,2})\s*】/i);
    if (!bracketed) continue;
    const sourceLabel = `内容${Number(bracketed[1])}`;
    if (!anchors.has(sourceLabel)) {
      anchors.set(sourceLabel, {
        sourceLabel,
        sourceOrder: paragraph.number,
        title: deriveRequirementTitle(paragraph.text, sourceLabel)
      });
    }
  }
  return [...anchors.values()].sort((left, right) => left.sourceOrder - right.sourceOrder);
}

function scanRequirementRisks(paragraphs) {
  const normalized = normalizeRequirementParagraphs(paragraphs);
  const definitions = [
    {
      id: "confidential",
      severity: "high",
      label: "保密内容",
      pattern: /绝密|严格保密|切勿泄露|禁止传播|不得传播|保密信息/i
    },
    {
      id: "ai-restricted",
      severity: "high",
      label: "限制使用 AI",
      pattern: /(?:禁止|严禁|禁用|不得|不准|不允许|不可以|不可|不能|切勿).{0,16}(?:AI|人工智能|大模型)|(?:AI|人工智能|大模型).{0,8}(?:禁用|禁止使用|不得使用)/i
    },
    {
      id: "third-party-restricted",
      severity: "high",
      label: "限制第三方协助",
      pattern: /禁止第三方|严禁第三方|本人全权完成|必须本人完成/i
    },
    {
      id: "deadline",
      severity: "medium",
      label: "交付时间待确认",
      pattern: /提交时间|截止时间|交付时间|对齐.*时间/i
    }
  ];

  const risks = [];
  for (const definition of definitions) {
    const evidence = normalized
      .filter((paragraph) => definition.pattern.test(paragraph.text))
      .map((paragraph) => ({ paragraph: paragraph.number, quote: paragraph.text }))
      .slice(0, 6);
    if (evidence.length) risks.push({ ...definition, evidence });
  }
  return risks;
}

function buildRequirementAnalysisRequestBody(provider, options = {}) {
  const paragraphs = normalizeRequirementParagraphs(options.paragraphs);
  const sourceError = requirementSourceError(paragraphs.map((item) => item.text).join("\n"));
  if (sourceError) throw new Error(sourceError);
  const anchors = detectRequirementAnchors(paragraphs);
  const riskFlags = scanRequirementRisks(paragraphs);
  const assets = normalizeRequirementAssets(options.assets);
  const sourcePrompt = [
    "请分析下面按原文顺序编号的美术需求。段落编号是证据引用的唯一依据。",
    "原文段落：",
    ...paragraphs.map((paragraph) => `[P${paragraph.number}] ${paragraph.text}`),
    "",
    `本地检测到的内容锚点：${JSON.stringify(anchors)}`,
    `本地检测到的风险提示：${JSON.stringify(riskFlags.map((item) => ({ id: item.id, evidence: item.evidence })))}`,
    `附件清单：${JSON.stringify(assets)}`,
    options.referenceDigest
      ? `参考图一次性视觉摘要（只作为约束，不得据此补写原文需求）：${String(options.referenceDigest).slice(0, 100000)}`
      : "",
    options.repairContext
      ? [
          "",
          "上一轮输出未通过结构校验。请依据原文重新输出完整 JSON，不要解释。",
          `校验错误：${cleanRequirementText(options.repairContext.error).slice(0, 1200)}`,
          `上一轮输出：${String(options.repairContext.content || "").slice(0, 16000)}`
        ].join("\n")
      : ""
  ].filter(Boolean).join("\n");

  const body = {
    model: provider.model,
    stream: false,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: requirementAnalysisSystemPrompt() },
      {
        role: "user",
        content: Array.isArray(options.referenceImages) && options.referenceImages.length
          ? [
              { type: "text", text: sourcePrompt },
              ...options.referenceImages.slice(0, REQUIREMENT_REFERENCE_ANALYSIS_LIMIT).map((url) => ({
                type: "image_url",
                image_url: { url, detail: "high" }
              }))
            ]
          : sourcePrompt
      }
    ]
  };
  if (provider.reasoningEffort) body.reasoning_effort = provider.reasoningEffort;
  else body.temperature = 0.1;
  return body;
}

function requirementAnalysisSystemPrompt() {
  const shape = {
    overview: {
      projectTitle: "项目名称",
      summary: "不超过 120 字的项目概要",
      primaryGoal: "核心目标",
      audience: "使用场景或受众；没有则写待确认"
    },
    workItems: [{
      id: "content-1",
      sourceLabel: "内容1",
      sourceOrder: 5,
      title: "工作项名称",
      summary: "该工作项的简要说明"
    }],
    requirements: [{
      id: "requirement-1",
      scope: "global | content-1 | pending",
      category: REQUIREMENT_CATEGORIES.join(" | "),
      text: "一条独立、可执行的需求",
      evidence: [{ paragraph: 5, quote: "对应原文摘录" }]
    }],
    externalLinks: [{
      label: "链接用途",
      url: "https://example.com",
      evidence: [{ paragraph: 1, quote: "包含链接的原文" }]
    }]
  };
  return [
    "你是游戏和数字内容团队的资深美术需求制片，负责把文档拆成可执行、可追溯的生产需求。",
    "只依据用户提交的原文、附件名称和附图工作，不得补写原文没有的主题、尺寸、交付物或验收标准。",
    "每条确定结论必须引用至少一个真实段落编号；证据不足的推测必须放入 scope=pending，不得伪装成确定要求。",
    "先识别全局要求，再按原文出现顺序识别【内容1】【内容2】等工作项。不得按关键词命中顺序或模型偏好重排。",
    "sourceLabel 必须保留原文标签，sourceOrder 必须填写该工作项首次明确标题所在的段落编号。",
    "工作项标题必须是交付物或任务名称，不得把“符合主题即可”中的“主题”当作标题，也不得输出“主题：即可”。",
    "“符合主题即可、风格不限制、写实或风格化均可”等句子属于 styleFreedom，不属于 theme。",
    "把尺寸、主题、风格、禁止项、动态要求、适配场景和验收要求分成独立语句；不要把整段原文复制成一个需求。",
    "当同一文档对 AI 有总体禁用和局部允许例外时，分别记录作用范围，不得互相覆盖。",
    "内容标签之前的要求只有在语义上明确适用于全部工作项时才归入 global；否则依据上下文归入最近的工作项或 pending。",
    "附件名称用于识别资料用途，但不能仅凭文件名推断未写明的设计要求。PSD 仅作为源文件元数据。",
    "只返回 JSON 对象，不要使用 Markdown，不要解释。结构必须严格如下：",
    JSON.stringify(shape),
    "requirements 中每个对象只表达一个意思，text 不超过 220 字；同义重复只保留一次。",
    "category 必须使用给定枚举；scope 必须是 global、某个 workItems.id 或 pending。",
    "workItems 至少包含原文中所有【内容N】锚点，requirements 至少包含一条全局或工作项要求。"
  ].join("\n");
}

function parseRequirementAnalysisResponse(content, context = {}) {
  const raw = String(content || "").trim();
  if (!raw) throw new Error("需求拆解模型没有返回内容");
  let parsed;
  try {
    parsed = JSON.parse(extractJsonObject(raw));
  } catch {
    throw new Error("需求拆解模型返回了无法解析的 JSON");
  }
  return normalizeRequirementAnalysis(parsed, context);
}

function normalizeRequirementAnalysis(value = {}, context = {}) {
  const paragraphs = normalizeRequirementParagraphs(context.paragraphs);
  const paragraphMap = new Map(paragraphs.map((item) => [item.number, item.text]));
  const anchors = detectRequirementAnchors(paragraphs);
  const rawWorkItems = Array.isArray(value.workItems) ? value.workItems : [];
  const requestedWorkItemCounts = new Map();
  for (const item of rawWorkItems) {
    const requested = sanitizeRequirementIdentifier(item?.id, 80);
    if (requested) requestedWorkItemCounts.set(requested, (requestedWorkItemCounts.get(requested) || 0) + 1);
  }
  const usedWorkItemIds = new Set();
  const workItems = rawWorkItems.map((item, index) => {
    const sourceLabel = normalizeSourceLabel(item?.sourceLabel) || `内容${index + 1}`;
    const anchor = anchors.find((candidate) => candidate.sourceLabel === sourceLabel);
    const requestedId = sanitizeRequirementIdentifier(item?.id, 80);
    const id = uniqueRequirementIdentifier(normalizeWorkItemId("", sourceLabel, index), usedWorkItemIds, 80);
    let title = cleanRequirementText(item?.title).slice(0, 120);
    if (!title || invalidRequirementTitle(title)) {
      title = anchor?.title || `${sourceLabel}待确认`;
    }
    return {
      id,
      sourceLabel,
      sourceOrder: anchor?.sourceOrder || positiveInteger(item?.sourceOrder) || 10000 + index,
      title,
      summary: cleanRequirementText(item?.summary).slice(0, 360),
      _requestedId: requestedId
    };
  });

  for (const anchor of anchors) {
    if (!workItems.some((item) => item.sourceLabel === anchor.sourceLabel)) {
      throw new Error(`模型遗漏了原文工作项 ${anchor.sourceLabel}`);
    }
  }
  workItems.sort((left, right) => left.sourceOrder - right.sourceOrder || left.sourceLabel.localeCompare(right.sourceLabel, "zh-CN"));
  if (!workItems.length) throw new Error("需求拆解结果没有工作项");

  const workItemByScope = new Map();
  for (const item of workItems) {
    workItemByScope.set(item.id, item.id);
    workItemByScope.set(item.sourceLabel, item.id);
    workItemByScope.set(item.sourceLabel.replace(/\s+/g, ""), item.id);
    if (item._requestedId && requestedWorkItemCounts.get(item._requestedId) === 1) {
      workItemByScope.set(item._requestedId, item.id);
    }
  }

  const seen = new Set();
  const usedRequirementIds = new Set();
  const requirements = (Array.isArray(value.requirements) ? value.requirements : [])
    .map((item, index) => {
      let scope = cleanRequirementText(item?.scope);
      scope = workItemByScope.get(scope) || (["global", "pending"].includes(scope) ? scope : "pending");
      let category = REQUIREMENT_CATEGORIES.includes(item?.category) ? item.category : "other";
      const text = cleanRequirementText(item?.text).slice(0, 320);
      if (!text) return null;
      if (/符合主题即可|风格不限制|写实.*风格化.*(?:均可|等等|等)/i.test(text)) {
        category = "styleFreedom";
      }
      const evidence = normalizeRequirementEvidence(item?.evidence, paragraphMap);
      if (!evidence.length) throw new Error(`需求“${text.slice(0, 24)}”缺少有效原文证据`);
      const key = `${scope}\n${category}\n${text.replace(/\s+/g, "")}`;
      if (seen.has(key)) return null;
      seen.add(key);
      return {
        id: uniqueRequirementIdentifier(normalizeRequirementId(item?.id, index), usedRequirementIds, 100),
        scope,
        category,
        text,
        evidence
      };
    })
    .filter(Boolean)
    .sort((left, right) => minimumEvidenceParagraph(left) - minimumEvidenceParagraph(right));

  if (!requirements.length) throw new Error("需求拆解结果没有可验证的需求项");

  const overview = {
    projectTitle: cleanRequirementText(value.overview?.projectTitle || context.title || "未命名需求").slice(0, 120),
    summary: cleanRequirementText(value.overview?.summary).slice(0, 360),
    primaryGoal: cleanRequirementText(value.overview?.primaryGoal).slice(0, 240),
    audience: cleanRequirementText(value.overview?.audience || "待确认").slice(0, 160)
  };
  const externalLinks = normalizeExternalLinks(value.externalLinks, paragraphMap);
  for (const item of workItems) delete item._requestedId;
  return {
    version: REQUIREMENT_ANALYSIS_VERSION,
    overview,
    workItems,
    requirements,
    externalLinks
  };
}

function buildRequirementConceptPrompt(analysis = {}, workItemId, goal = "concept") {
  const workItems = Array.isArray(analysis.workItems) ? analysis.workItems : [];
  const workItem = workItems.find((item) => item.id === workItemId) || workItems[0];
  if (!workItem) throw new Error("请先选择要生成概念图的工作项");
  const requirements = (Array.isArray(analysis.requirements) ? analysis.requirements : [])
    .filter((item) => item.scope === "global" || item.scope === workItem.id)
    .filter((item) => item.category !== "reference");
  const grouped = new Map();
  for (const requirement of requirements) {
    const label = REQUIREMENT_CATEGORY_LABELS[requirement.category] || "其他";
    if (!grouped.has(label)) grouped.set(label, []);
    grouped.get(label).push(requirement.text);
  }
  const goalLabel = goal === "reference" ? "视觉参考图" : "概念设计图";
  return [
    `${goalLabel}，项目：${analysis.overview?.projectTitle || "未命名需求"}`,
    `当前工作项：${workItem.sourceLabel || ""} ${workItem.title || ""}`.trim(),
    workItem.summary ? `工作项说明：${workItem.summary}` : "",
    ...[...grouped.entries()].map(([label, items]) => `${label}：${items.join("；")}`),
    "仅表现当前工作项，不要混入其他工作项的尺寸、交付物或主题。",
    "画面需清楚表达核心造型、主体关系、材质和构图方向，细节服务于需求，不添加未在需求中出现的角色或叙事。"
  ].filter(Boolean).join("\n").slice(0, 5000);
}

function normalizeRequirementAssets(value) {
  return (Array.isArray(value) ? value : []).map((asset) => ({
    id: cleanRequirementText(asset?.id).slice(0, 120),
    kind: cleanRequirementText(asset?.kind).slice(0, 40),
    name: cleanRequirementText(asset?.originalName || asset?.name).slice(0, 240),
    category: classifyRequirementAsset(asset),
    purpose: cleanRequirementText(asset?.purpose).slice(0, 240),
    uploaded: asset?.uploaded !== false,
    size: Math.max(0, Number(asset?.size) || 0)
  })).slice(0, 80);
}

function classifyRequirementAsset(asset = {}) {
  const kind = cleanRequirementText(asset.kind).toLowerCase();
  const extension = cleanRequirementText(asset.extension).toLowerCase();
  const name = cleanRequirementText(asset.originalName || asset.name);
  const purpose = cleanRequirementText(asset.purpose);
  const searchable = `${name} ${purpose}`;
  if (kind === "source") return "需求原文";
  if (kind === "source-metadata" || [".psd", ".psb"].includes(extension) || /\.(?:psd|psb)$/i.test(name)) {
    return "PSD 源文件";
  }
  if (/头像框/.test(searchable)) return "头像框模板";
  if (/角色原画|原画|安琪拉|亚瑟/.test(searchable)) return "角色原画";
  if (/亲密度|聊天横幅|横幅.*道具|喇叭ui/i.test(searchable)) return "亲密度模板";
  return kind === "reference" ? "参考图" : "其他附件";
}

function normalizeRequirementEvidence(value, paragraphMap) {
  const seen = new Set();
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const paragraph = positiveInteger(item?.paragraph);
      const actual = paragraphMap.get(paragraph);
      if (!actual || seen.has(paragraph)) return null;
      seen.add(paragraph);
      return { paragraph, quote: actual.slice(0, 500) };
    })
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeExternalLinks(value, paragraphMap) {
  const seen = new Set();
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const url = String(item?.url || "").trim();
      if (!/^https?:\/\//i.test(url) || seen.has(url)) return null;
      seen.add(url);
      return {
        label: cleanRequirementText(item?.label || "外部参考").slice(0, 120),
        url: url.slice(0, 2000),
        evidence: normalizeRequirementEvidence(item?.evidence, paragraphMap)
      };
    })
    .filter((item) => item && item.evidence.length)
    .slice(0, 30);
}

function deriveRequirementTitle(text, sourceLabel) {
  const escaped = sourceLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const title = cleanRequirementText(text)
    .replace(new RegExp(`^.*?【\\s*${escaped}\\s*】\\s*`, "i"), "")
    .replace(/[。；;]+$/g, "")
    .trim();
  return invalidRequirementTitle(title) || !title ? `${sourceLabel}待确认` : title.slice(0, 120);
}

function invalidRequirementTitle(value) {
  const title = cleanRequirementText(value);
  return !title
    || /^主题\s*[:：]?\s*(?:即可)?$/i.test(title)
    || title === "即可"
    || /^要求$/i.test(title);
}

function normalizeSourceLabel(value) {
  const match = cleanRequirementText(value).match(/内容\s*(\d{1,2})/i);
  return match ? `内容${Number(match[1])}` : "";
}

function normalizeWorkItemId(value, sourceLabel, index) {
  const requested = String(value || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (requested) return requested.slice(0, 80);
  const match = sourceLabel.match(/\d+/);
  return match ? `content-${Number(match[0])}` : `work-item-${index + 1}`;
}

function normalizeRequirementId(value, index) {
  const requested = String(value || "").trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return (requested || `requirement-${index + 1}`).slice(0, 100);
}

function sanitizeRequirementIdentifier(value, maxLength = 100) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength);
}

function uniqueRequirementIdentifier(value, used, maxLength = 100) {
  const base = sanitizeRequirementIdentifier(value, maxLength) || "item";
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    const suffixText = `-${suffix}`;
    candidate = `${base.slice(0, Math.max(1, maxLength - suffixText.length))}${suffixText}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function requirementAnalysesEqual(left, right) {
  return stableRequirementStringify(left || null) === stableRequirementStringify(right || null);
}

function requirementAnalysisChangeState(record = {}, nextAnalysis, options = {}) {
  const currentRevision = Math.max(0, Math.floor(Number(record.manualRevision) || 0));
  const analysisProvided = options.analysisProvided === true;
  const changed = analysisProvided && !requirementAnalysesEqual(record.analysis, nextAnalysis);
  return {
    analysisChanged: changed,
    manualRevision: currentRevision + (changed ? 1 : 0)
  };
}

function normalizeRequirementAuthorizationView(value = {}) {
  const status = value.status === "authorized" ? "authorized" : value.status === "revoked" ? "revoked" : "required";
  return {
    status,
    authorized: status === "authorized",
    authorizationId: cleanRequirementText(value.authorizationId).slice(0, 120),
    authorizedAt: cleanRequirementText(value.authorizedAt).slice(0, 80),
    authorizedBy: cleanRequirementText(value.authorizedBy).slice(0, 120),
    revokedAt: cleanRequirementText(value.revokedAt).slice(0, 80),
    revokedBy: cleanRequirementText(value.revokedBy).slice(0, 120),
    contentChangedAfterAuthorization: status === "authorized" && Boolean(value.contentChangedAfterAuthorization),
    policy: "project-lifetime-until-admin-revokes"
  };
}

function requirementAuthorizationLabel(value = {}) {
  const authorization = normalizeRequirementAuthorizationView(value);
  if (authorization.status === "authorized" && authorization.contentChangedAfterAuthorization) {
    return "项目已授权；内容已变更，但授权仍然有效，直至管理员手动撤销";
  }
  if (authorization.status === "authorized") return "项目已授权，永久有效，直至管理员手动撤销";
  if (authorization.status === "revoked") return "项目授权已由管理员撤销";
  return "检测到高风险条款，需要项目级授权";
}

function stableRequirementStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableRequirementStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableRequirementStringify(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

function minimumEvidenceParagraph(item) {
  return Math.min(...(item.evidence || []).map((evidence) => evidence.paragraph), 100000);
}

function extractJsonObject(value) {
  const fenced = String(value || "").match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const source = fenced || String(value || "");
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  return start >= 0 && end > start ? source.slice(start, end + 1) : source;
}

function cleanRequirementText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function positiveInteger(value) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export {
  REQUIREMENT_ANALYSIS_MAX_CHUNKS,
  REQUIREMENT_ANALYSIS_MAX_TOTAL_CHARS,
  REQUIREMENT_ANALYSIS_MAX_TOTAL_PARAGRAPHS,
  REQUIREMENT_ANALYSIS_VERSION,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_CATEGORY_LABELS,
  REQUIREMENT_CHUNK_HARD_CHARS,
  REQUIREMENT_CHUNK_HARD_PARAGRAPHS,
  REQUIREMENT_CHUNK_TARGET_CHARS,
  REQUIREMENT_CHUNK_TARGET_PARAGRAPHS,
  REQUIREMENT_REFERENCE_ANALYSIS_LIMIT,
  REQUIREMENT_SOURCE_LIMIT,
  buildRequirementAnalysisRequestBody,
  buildRequirementConceptPrompt,
  classifyRequirementAsset,
  detectRequirementAnchors,
  normalizeRequirementAuthorizationView,
  normalizeRequirementAnalysis,
  normalizeRequirementParagraphs,
  normalizeRequirementSource,
  parseRequirementAnalysisResponse,
  planRequirementAnalysisChunks,
  requirementAnalysesEqual,
  requirementAnalysisChangeState,
  requirementAuthorizationLabel,
  requirementSourceError,
  scanRequirementRisks,
  splitRequirementParagraph
};
