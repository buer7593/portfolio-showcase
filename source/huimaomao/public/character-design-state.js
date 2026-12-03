import { activeGenerationModel, DEFAULT_GENERATION_MODEL, isGptImage26, gptImage26Size } from "./generation-submit-state.js?v=20261109-image26";
import { gptImage2NativeSize } from "./gpt-image-2-size-policy.js?v=20260730-cos-shanghai-primary-v1";

const CHARACTER_DESIGN_SOURCE_LIMIT = 12000;
const CHARACTER_DESIGN_IMAGE_LIMIT = 4;
const CHARACTER_REFERENCE_ALLOWED_DOMAINS = ["huaban.com", "pinterest.com", "artstation.com"];
const CHARACTER_DESIGN_ANALYSIS_VERSION = 2;
const CHARACTER_PRESENTATION_MODES = new Set([
  "character_board",
  "full_body",
  "turnaround",
  "custom"
]);
const DEFAULT_CHARACTER_PRESENTATION = Object.freeze({
  mode: "character_board",
  sourceSpecified: false,
  description: "3:4 竖版精美角色设定板，以一个完整全身角色为绝对主体，辅以少量无文字局部细节特写，纯净中性背景"
});
const CHARACTER_DESIGN_QUALITY_CONTRACT = [
  "达到高端商业游戏、动画或影视角色概念设计完成度",
  "角色主轮廓清晰且一眼可辨，服装结构符合身份、行动与穿着逻辑",
  "视觉母题统一，材质分区和表面差异明确，主色、辅助色与点缀色层级清楚",
  "细节密度主次受控，面部、手部、服装连接关系与核心道具造型完整精细",
  "光影只服务于设计展示与材质辨识，画面干净、克制、精致"
].join("；");
const CHARACTER_DESIGN_NEGATIVE_CONTRACT = [
  "禁止改变人物身份与不可变核心",
  "禁止无意义配件、廉价堆饰、过度复杂化、材质混成一片",
  "禁止肢体畸变、错误手指、重复部件、悬空结构和核心道具残缺",
  "禁止文字、数字、标注、水印、边框、界面元素、漫画分镜和多角色拼贴"
].join("；");
const CHARACTER_REFERENCE_USE_CONTRACT = "若附带参考图，只吸收与本方向相符的轮廓、服装结构、材质工艺和配色启发，不复制参考作品中的人物身份、具体造型、签名水印或艺术家风格。";

const CHARACTER_DESIGN_FACETS = [
  { id: "identity", label: "身份" },
  { id: "body", label: "体态" },
  { id: "faceHair", label: "脸发" },
  { id: "costume", label: "服装" },
  { id: "materials", label: "材质" },
  { id: "props", label: "道具" },
  { id: "palette", label: "配色" },
  { id: "constraints", label: "禁区" }
];

const FACET_STATUSES = new Set(["confirmed", "inferred", "missing"]);
const CHARACTER_GENERATION_MODELS = new Set([
  "gpt-image-2.6-sunburst",
  "gpt-image-2.6-flare",
  "nano-banana-pro-4k-vip",
  "nano-banana-2-4k-cl"
]);

function normalizeCharacterDesignSource(value) {
  return String(value || "").replace(/\r\n/g, "\n").trim();
}

function characterDesignSourceError(value, options = {}) {
  const source = normalizeCharacterDesignSource(value);
  const imageCount = Math.max(0, Number(options.imageCount) || 0);
  if (source.length < 8 && imageCount === 0) return "请至少输入 8 个字，或上传一张角色图片";
  if (source.length > CHARACTER_DESIGN_SOURCE_LIMIT) {
    return `输入内容不能超过 ${CHARACTER_DESIGN_SOURCE_LIMIT} 个字符`;
  }
  return "";
}

function characterDesignFailureMessage(error, options = {}) {
  const statusCode = Number(error?.statusCode || error?.status || 0);
  const message = String(error?.message || "").trim();
  const recordSaved = options.recordSaved === true;
  if (recordSaved && [401, 403].includes(statusCode)) {
    return "任务已保存，但角色拆解连接授权异常，请联系管理员检查连接。";
  }
  if (recordSaved && (
    [408, 429, 502, 503, 504].includes(statusCode)
    || /请求超时|timeout|timed out|network|failed to fetch|load failed|connection|gateway|upstream|service unavailable/i.test(message)
  )) {
    return "任务已保存，拆解服务暂时不可用，请稍后在该任务上重试。";
  }
  if (recordSaved) return "任务已保存，但拆解失败，请稍后在该任务上重试。";
  return `拆解失败：${message || "请求失败"}`;
}

function characterDesignRetryRecordId(record, sourceText, options = {}) {
  if (!record?.id) return undefined;
  if (Array.isArray(options.clarifications)) return record.id;
  const normalizedSource = normalizeCharacterDesignSource(sourceText);
  if (
    record.status === "failed"
    && normalizedSource
    && normalizeCharacterDesignSource(record.sourceText) === normalizedSource
  ) {
    return record.id;
  }
  return undefined;
}

function selectCharacterDesignFailureRecord(records, options = {}) {
  const list = Array.isArray(records) ? records : [];
  const submittedRecordId = String(options.submittedRecordId || "").trim();
  if (submittedRecordId) {
    const submitted = list.find((record) => record?.id === submittedRecordId && record.status === "failed");
    if (submitted) return submitted;
  }

  const previousRecordIds = new Set(
    (Array.isArray(options.previousRecordIds) ? options.previousRecordIds : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  );
  const normalizedSource = normalizeCharacterDesignSource(options.sourceText);
  const newFailures = list.filter((record) => (
    record?.id && record.status === "failed" && !previousRecordIds.has(record.id)
  ));
  const matchingFailure = newFailures.find((record) => (
    normalizeCharacterDesignSource(record.sourceText) === normalizedSource
  ));
  if (normalizedSource) return matchingFailure || null;
  return newFailures[0] || null;
}

function normalizeCharacterDesignSourceImages(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => typeof item === "string" ? item : item?.dataUrl)
    .filter((item) => /^data:image\/(?:jpeg|png|webp);base64,/i.test(String(item || "")))
    .slice(0, CHARACTER_DESIGN_IMAGE_LIMIT);
}

function normalizeCharacterClarifications(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => ({
      question: cleanText(item?.question).slice(0, 600),
      answer: cleanText(item?.answer).slice(0, 1000)
    }))
    .filter((item) => item.question && item.answer)
    .slice(0, 5);
}

function buildCharacterDesignRequestBody(provider, options = {}) {
  const sourceText = normalizeCharacterDesignSource(options.sourceText);
  const sourceImages = normalizeCharacterDesignSourceImages(options.sourceImages);
  const clarifications = normalizeCharacterClarifications(options.clarifications);
  const sourcePrompt = [
    "资料性质：请结合全部文字与附图自行识别，可判断为人物设定、剧本片段、世界观资料或混合资料，不要要求用户预先分类。",
    "原始文字内容：",
    sourceText || "（未提供文字，请只依据附图中可以直接观察到的视觉信息工作）",
    `附图数量：${sourceImages.length}`,
    ...(clarifications.length ? [
      "用户针对上一轮待确认问题的明确反馈（这些答复优先于推测和附图中的歧义，不得再次询问已经回答的问题）：",
      JSON.stringify(clarifications)
    ] : [])
  ].join("\n");
  const body = {
    model: provider.model,
    stream: false,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: characterDesignSystemPrompt()
      },
      {
        role: "user",
        content: sourceImages.length
          ? [
              { type: "text", text: sourcePrompt },
              ...sourceImages.map((url) => ({
                type: "image_url",
                image_url: { url, detail: "high" }
              }))
            ]
          : sourcePrompt
      }
    ]
  };

  if (provider.reasoningEffort) {
    body.reasoning_effort = provider.reasoningEffort;
  } else {
    body.temperature = 0.2;
  }
  return body;
}

function buildCharacterReferenceSearchRequestBody(provider, options = {}) {
  const analysis = options.analysis && typeof options.analysis === "object" ? options.analysis : {};
  const compactBrief = {
    characterName: cleanText(analysis.characterName, "未命名角色"),
    oneLine: cleanText(analysis.oneLine),
    immutableCore: cleanTextArray(analysis.immutableCore, 12),
    facets: Object.fromEntries(CHARACTER_DESIGN_FACETS.map(({ id }) => [
      id,
      cleanText(analysis.facets?.[id]?.value)
    ])),
    searchGroups: normalizeObjectArray(analysis.searchGroups, 6).map((group) => ({
      category: cleanText(group.category),
      intent: cleanText(group.intent),
      queries: cleanTextArray(group.queries, 4)
    })),
    directions: normalizeObjectArray(analysis.directions, 4).map((direction) => ({
      title: cleanText(direction.title),
      concept: cleanText(direction.concept),
      silhouette: cleanText(direction.silhouette),
      palette: cleanTextArray(direction.palette, 5),
      materials: cleanTextArray(direction.materials, 6)
    }))
  };

  return {
    model: provider.model,
    stream: false,
    reasoning: { effort: provider.reasoningEffort || "medium" },
    tools: [{
      type: "web_search",
      search_context_size: "high",
      filters: { allowed_domains: CHARACTER_REFERENCE_ALLOWED_DOMAINS }
    }],
    tool_choice: "auto",
    include: ["web_search_call.action.sources"],
    max_output_tokens: 5000,
    input: [
      "你是角色概念设计项目的视觉资料研究员。必须使用 web_search 查找真实存在、可公开访问的参考图，严禁编造网址。",
      "检索范围必须是游戏人物设计、动漫人物设计、影视人物概念设计、角色设定图、服装结构、材质工艺、职业道具和姿态轮廓；不要返回真人照片、现实人物写真、普通商品照或无关风景图。",
      "只允许检索并汇总 huaban.com、pinterest.com、artstation.com 的角色设计作品，禁止 Behance、站酷、普通图库或其他网站。",
      "来源配额目标：花瓣 huaban.com 至少 3 张，Pinterest pinterest.com 至少 3 张，其余由 ArtStation artstation.com 补足；结果排序必须先花瓣、再 Pinterest、最后 ArtStation。",
      "每张图必须提供来源页面 URL 和可由浏览器直接加载或下载的图片 URL。无法确认图片 URL 时不要输出该项。",
      "不要按单一画师风格模仿，不要使用在世艺术家的姓名作为设计指令。",
      "返回一个 JSON 对象，不要使用 Markdown。结构为：",
      JSON.stringify({
        summary: "本轮参考资料如何覆盖角色设计需求",
        items: [{
          title: "参考图标题",
          sourcePageUrl: "真实来源页面的 https URL",
          imageUrl: "可直接加载或下载的真实 https 图片 URL",
          thumbnailUrl: "可选的真实 https 缩略图 URL",
          category: "轮廓/服装/材质/道具/姿态/色彩之一",
          query: "找到此图时使用的检索词",
          whyRelevant: "这张图具体能支持哪些设计决策",
          licenseNote: "已知授权或使用说明；未知则写需自行核对"
        }]
      }),
      "输出 6 至 10 张高相关参考图，并确保 sourcePageUrl 属于上述三个允许域名且能在本次 web_search 的来源中找到。宁可少返回，也不要使用其他来源凑数。",
      "角色设计简报：",
      JSON.stringify(compactBrief)
    ].join("\n")
  };
}

function characterDesignSystemPrompt() {
  return [
    "你是游戏与动画项目的资深角色概念设计总监，负责把用户提交的文字与图片资料拆成可执行的视觉设计简报。",
    "用户不会预先选择资料类型。你必须自行识别人物设定、剧本片段、世界观资料或混合资料，主动汇总散落其中的角色信息，再完成拆解；不得反过来要求用户先分类。",
    "只依据用户提供的文字和附图工作；不得把推测写成已确认事实。文字明确说明或图片中可直接观察到的视觉特征可以标为 confirmed，身份、经历、关系、性格等无法从图片直接确认的信息不得仅凭图片标为 confirmed。",
    "文字与图片冲突时，以文字中的明确要求和否定约束为准，并把需要用户裁决的冲突写入 questions。推测项必须标为 inferred，资料未提供且无法可靠推断的项标为 missing。",
    "如果用户提供了针对上一轮 questions 的明确反馈，这些答复视为 confirmed，并优先于此前推测或附图歧义；已经回答的问题不得原样重复出现在新 questions 中。",
    "必须保留人物身份、剧情功能、关系、时代文化、身体特征、核心道具和用户明确的否定要求；这些内容必须进入 immutableCore 或对应 facet，不能在设计方向中被替换。",
    "生成 4 个自适应方向：先从当前角色资料中选择四组最有价值、彼此正交的视觉变量，再分别展开。差异可以来自轮廓比例、服装结构、功能层级、视觉母题、材质工艺、配色层级、道具语言或细节密度，但不得更换人物身份与核心设定。",
    "四个方向不能只是改颜色、增加装饰或更换同义词；每个方向必须具有独立的设计主张、可辨识轮廓、功能合理的服装结构、统一视觉母题、明确材质分区、色彩主次、核心焦点和受控细节密度。",
    "精美设计以结构、层级和完成度为先，不等同于装饰越多越好。避免无意义配件、廉价堆饰、过度复杂化、材质混成一片或为了华丽破坏角色行动逻辑。",
    "presentation 只负责识别用户明确要求的画面形式。用户明确要求单人立绘时使用 full_body，明确要求正侧背或三视图时使用 turnaround，其他明确版式使用 custom；用户未明确指定时必须返回 character_board、sourceSpecified=false，由程序采用默认精美角色设定板。",
    "检索词用于后续图片搜索，应具体、视觉化，并同时包含中文词和适合国际素材站的英文词。不要写艺术家姓名或在世艺术家的风格。",
    "generationPrompt 是每个方向的基础中文生图描述，必须以角色身份和不可变核心开头，再写本方向的完整造型；建议 200 至 600 个中文字符。不要填充 8K、masterpiece、渲染引擎、软件名或艺术家姓名，程序会在后续追加统一的构图、质量和负面契约。",
    "只返回一个 JSON 对象，不要使用 Markdown，不要解释。JSON 结构必须严格如下：",
    JSON.stringify({
      characterName: "人物名称；未知则写未命名角色",
      oneLine: "一句话角色定位",
      immutableCore: ["不可改变的核心事实"],
      presentation: {
        mode: "character_board | full_body | turnaround | custom",
        sourceSpecified: false,
        description: "用户明确版式要求；未指定时写默认精美角色设定板"
      },
      facets: Object.fromEntries(CHARACTER_DESIGN_FACETS.map(({ id }) => [
        id,
        { value: "简洁视觉描述；缺失时说明需要确认", status: "confirmed | inferred | missing" }
      ])),
      questions: ["只列真正影响设计方向的待确认问题，最多 5 条"],
      searchGroups: [
        { category: "轮廓或服装等分类", intent: "为什么要找这类参考", queries: ["中文检索词", "English search query"] }
      ],
      directions: [
        {
          title: "方向名称",
          concept: "设计主张、视觉母题与核心焦点",
          silhouette: "形状语言、体态比例与轮廓识别点",
          palette: ["主色", "辅助色", "点缀色或材质本色"],
          materials: ["主要材质与表面工艺"],
          visualChanges: ["服装结构、功能层级、道具语言、材质分区、细节密度等具体变化"],
          generationPrompt: "以人物身份和不可变核心开头的完整基础生图描述"
        }
      ]
    }),
    "facets 必须包含全部 8 个键；searchGroups 输出 4 至 6 组；directions 必须恰好输出 4 项。",
    "每个方向必须至少包含 2 个配色层级、1 种明确材质、3 项具体 visualChanges 和非空 generationPrompt；四个方向的 concept、silhouette、palette、materials 与 visualChanges 组合不得重复。"
  ].join("\n");
}

function parseCharacterDesignResponse(content) {
  const raw = String(content || "").trim();
  if (!raw) throw new Error("角色拆解模型没有返回内容");
  const json = extractJsonObject(raw);
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("角色拆解模型返回了无法解析的 JSON");
  }
  return normalizeCharacterDesignAnalysis(parsed);
}

function parseCharacterReferenceSearchResponse(content, sourceUrls = []) {
  const raw = String(content || "").trim();
  if (!raw) throw new Error("参考图检索模型没有返回内容");
  const json = extractJsonObject(raw);
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("参考图检索模型返回了无法解析的 JSON");
  }
  return normalizeCharacterReferenceSearchResults(parsed, sourceUrls);
}

function normalizeCharacterReferenceSearchResults(value = {}, sourceUrls = []) {
  const payload = Array.isArray(value) ? { items: value } : value;
  const verifiedSources = new Set(sourceUrls.map(canonicalSourceUrlKey).filter(Boolean));
  const seenImages = new Set();
  const items = normalizeObjectArray(payload.items, 12).map((item, index) => {
    const sourcePageUrl = normalizePublicHttpsUrl(item.sourcePageUrl || item.source_page_url);
    const imageUrl = normalizePublicHttpsUrl(item.imageUrl || item.directImageUrl || item.direct_image_url);
    const thumbnailUrl = normalizePublicHttpsUrl(item.thumbnailUrl || item.thumbnail_url) || imageUrl;
    if (!sourcePageUrl || !imageUrl || seenImages.has(imageUrl)) return null;
    seenImages.add(imageUrl);
    let sourceDomain = "";
    try {
      sourceDomain = new URL(sourcePageUrl).hostname.replace(/^www\./i, "");
    } catch {
      return null;
    }
    if (!characterReferenceDomainPriority(sourceDomain).allowed) return null;
    return {
      id: `reference-${index + 1}`,
      title: cleanText(item.title, sourceDomain),
      sourcePageUrl,
      imageUrl,
      thumbnailUrl,
      sourceDomain,
      category: cleanText(item.category, "综合参考"),
      query: cleanText(item.query),
      whyRelevant: cleanText(item.whyRelevant || item.why_relevant, "支持角色视觉设计判断"),
      licenseNote: cleanText(item.licenseNote || item.license_note, "需自行核对"),
      sourceVerified: verifiedSources.has(canonicalSourceUrlKey(sourcePageUrl))
    };
  }).filter(Boolean).sort((left, right) => (
    characterReferenceDomainPriority(left.sourceDomain).priority
    - characterReferenceDomainPriority(right.sourceDomain).priority
  ));

  if (!items.length) throw new Error("参考图检索没有返回可用的图片地址");
  return {
    version: 1,
    summary: cleanText(payload.summary, `找到 ${items.length} 张角色设计参考图`),
    items
  };
}

function characterReferenceDomainPriority(value) {
  const domain = String(value || "").toLowerCase().replace(/^www\./, "");
  const priority = CHARACTER_REFERENCE_ALLOWED_DOMAINS.findIndex((allowed) => (
    domain === allowed || domain.endsWith(`.${allowed}`)
  ));
  return { allowed: priority >= 0, priority: priority >= 0 ? priority : Number.MAX_SAFE_INTEGER };
}

function canonicalSourceUrlKey(value) {
  const normalized = normalizePublicHttpsUrl(value);
  if (!normalized) return "";
  try {
    const parsed = new URL(normalized);
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = decodeURIComponent(parsed.pathname).replace(/\/+$/, "") || "/";
    return `${hostname}${pathname}${parsed.search}`;
  } catch {
    return "";
  }
}

function normalizePublicHttpsUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    parsed.hash = "";
    return parsed.href.slice(0, 2048);
  } catch {
    return "";
  }
}

function normalizeCharacterDesignAnalysis(value = {}) {
  const facets = {};
  for (const definition of CHARACTER_DESIGN_FACETS) {
    facets[definition.id] = normalizeFacet(value.facets?.[definition.id]);
  }

  const characterName = cleanText(value.characterName, "未命名角色");
  const oneLine = cleanText(value.oneLine, "等待补充角色定位");
  const immutableCore = cleanTextArray(value.immutableCore, 12);
  const presentation = normalizeCharacterPresentation(value.presentation);
  const rawDirections = normalizeObjectArray(value.directions, 4).map((direction, index) => ({
    id: String(index + 1),
    title: cleanText(direction.title),
    concept: cleanText(direction.concept),
    silhouette: cleanText(direction.silhouette),
    palette: cleanTextArray(direction.palette, 5),
    materials: cleanTextArray(direction.materials, 6),
    visualChanges: cleanTextArray(direction.visualChanges, 8),
    generationPrompt: cleanText(direction.generationPrompt)
  }));

  validateCharacterDirections(rawDirections);
  const promptContext = {
    characterName,
    oneLine,
    immutableCore,
    facets,
    presentation
  };
  const directions = rawDirections.map((direction) => ({
    ...direction,
    generationPrompt: composeCharacterGenerationPrompt(promptContext, direction)
  }));

  return {
    version: CHARACTER_DESIGN_ANALYSIS_VERSION,
    characterName,
    oneLine,
    immutableCore,
    presentation,
    facets,
    questions: cleanTextArray(value.questions, 5),
    searchGroups: normalizeObjectArray(value.searchGroups, 6).map((group) => ({
      category: cleanText(group.category, "综合参考"),
      intent: cleanText(group.intent),
      queries: cleanTextArray(group.queries, 4)
    })).filter((group) => group.queries.length),
    directions
  };
}

function normalizeCharacterPresentation(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("角色拆解模型必须返回 presentation 画面形式");
  }
  const sourceSpecified = value.sourceSpecified === true;
  if (!sourceSpecified) return { ...DEFAULT_CHARACTER_PRESENTATION };
  const mode = String(value.mode || "").trim();
  const description = cleanText(value.description);
  if (!CHARACTER_PRESENTATION_MODES.has(mode) || !description) {
    throw new Error("用户指定的角色画面形式无效");
  }
  return { mode, sourceSpecified: true, description };
}

function validateCharacterDirections(directions) {
  if (directions.length !== 4) {
    throw new Error("角色拆解模型必须返回 4 个完整设计方向");
  }
  for (const direction of directions) {
    if (
      !direction.title
      || !direction.concept
      || !direction.silhouette
      || direction.palette.length < 2
      || direction.materials.length < 1
      || direction.visualChanges.length < 3
      || !direction.generationPrompt
    ) {
      throw new Error("每个角色方向必须包含设计主张、轮廓、配色、材质、至少 3 项具体变化和基础生图提示词");
    }
  }
  const signatures = directions.map(characterDirectionSignature);
  if (new Set(signatures).size !== directions.length) {
    throw new Error("四个角色设计方向必须具有彼此不同的视觉方案");
  }
}

function characterDirectionSignature(direction) {
  return [
    direction.concept,
    direction.silhouette,
    direction.palette.join("|"),
    direction.materials.join("|"),
    direction.visualChanges.join("|")
  ].join("::").toLowerCase();
}

function composeCharacterGenerationPrompt(analysis, direction) {
  const basePrompt = cleanText(direction.generationPrompt).slice(0, 700);
  const lockedCore = analysis.immutableCore.length
    ? analysis.immutableCore.join("、")
    : [analysis.characterName, analysis.oneLine].filter(Boolean).join("，");
  const constraints = analysis.facets?.constraints?.status === "missing"
    ? ""
    : cleanText(analysis.facets?.constraints?.value);
  const sections = [
    basePrompt,
    `不可改变的角色核心：${lockedCore}。`,
    `本方向设计主张：${direction.concept}。`,
    `轮廓与比例：${direction.silhouette}。`,
    `配色层级：${direction.palette.join("、")}。`,
    `材质与工艺：${direction.materials.join("、")}。`,
    `具体设计变化：${direction.visualChanges.join("；")}。`,
    characterPresentationPrompt(analysis.presentation),
    `质量要求：${CHARACTER_DESIGN_QUALITY_CONTRACT}。`,
    `参考图使用边界：${CHARACTER_REFERENCE_USE_CONTRACT}`,
    ...(constraints ? [`原文禁区：${constraints}。`] : []),
    `负面约束：${CHARACTER_DESIGN_NEGATIVE_CONTRACT}。`
  ];
  return cleanGenerationPrompt(sections.filter(Boolean).join("\n"));
}

function characterPresentationPrompt(presentation) {
  if (presentation.mode === "full_body") {
    return `画面形式：${presentation.description}。以单个完整全身角色为主体，不添加局部拼贴、三视图或说明文字。`;
  }
  if (presentation.mode === "turnaround") {
    return `画面形式：${presentation.description}。保持正面、侧面、背面比例和服装结构一致，采用中立站姿与干净背景，不添加说明文字。`;
  }
  if (presentation.mode === "custom") {
    return `画面形式：严格遵循用户明确要求“${presentation.description}”，不得追加冲突版式。`;
  }
  return "画面形式：3:4 竖版精美角色设定板，以一个完整全身角色为绝对主体，采用正面或轻微 3/4 站姿；辅以 2 至 3 个无文字局部细节放大，用于展示面部、服装结构或核心道具；纯净中性背景，不做漫画分镜或多角色排版。";
}

function characterDesignCompleteness(analysis = {}) {
  const facets = analysis.facets || {};
  const weights = CHARACTER_DESIGN_FACETS.map(({ id }) => {
    const status = facets[id]?.status;
    if (status === "confirmed") return 1;
    if (status === "inferred") return 0.5;
    return 0;
  });
  return Math.round((weights.reduce((sum, value) => sum + value, 0) / CHARACTER_DESIGN_FACETS.length) * 100);
}

function buildCharacterDirectionGenerationPayloads(analysis = {}, references = [], options = {}) {
  const directions = Array.isArray(analysis.directions) ? analysis.directions : [];
  const images = (Array.isArray(references) ? references : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 4);
  if (directions.length !== 4 || directions.some((direction) => !cleanGenerationPrompt(direction?.generationPrompt))) {
    throw new Error("需要 4 个完整设计方向才能分别生图");
  }

  const model = normalizeCharacterGenerationModel(options.model);
  const gptImageSize = isGptImage26(model) ? gptImage26Size("2K", "3:4") : gptImage2NativeSize("2K", "3:4");
  return directions.map((direction) => ({
    model,
    ...(isGptImage26(model) ? { quality: "high" } : {}),
    prompt: cleanGenerationPrompt(direction.generationPrompt),
    originalPrompt: cleanGenerationPrompt(direction.generationPrompt),
    images: [...images],
    aspectRatio: model.startsWith("nano-banana") ? "3:4" : cleanText(options.aspectRatio, gptImageSize),
    ...(model.startsWith("nano-banana") ? { imageSize: "2K" } : {}),
    ratio: "3:4",
    resolution: "2K",
    optimizePrompt: false,
    replyType: "async"
  }));
}

function characterAssetFromResult(designRecord, generationRecord, { includeContext = true } = {}) {
  const sourceHistoryId = String(generationRecord?.localId || "").trim();
  const linkedIds = Array.isArray(designRecord?.generationHistoryIds) ? designRecord.generationHistoryIds : [];
  if (!sourceHistoryId || !linkedIds.includes(sourceHistoryId) || generationRecord.status !== "succeeded"
    || !(generationRecord.storedImage || /^\/api\/stored-image\?file=/.test(generationRecord.url || ""))) return null;

  const analysis = designRecord.analysis || {};
  const originalPrompt = cleanGenerationPrompt(generationRecord.payload?.originalPrompt || generationRecord.payload?.prompt);
  const matches = originalPrompt && Array.isArray(analysis.directions)
    ? analysis.directions.filter((item) => cleanGenerationPrompt(item?.generationPrompt) === originalPrompt) : [];
  const direction = matches.length === 1 ? matches[0] : null;
  const characterName = cleanText(designRecord.title || analysis.characterName, "未命名角色").slice(0, 64);
  const directionTitle = cleanText(direction?.title).slice(0, 45);
  const dna = direction && CHARACTER_DESIGN_FACETS.map(({ id, label }) => {
    const facet = analysis.facets?.[id];
    const value = facet?.status === "missing" ? "" : cleanText(facet?.value).slice(0, 80);
    return value ? label + "：" + value : "";
  }).filter(Boolean).join("；");
  // Match the original generation prompt before attaching DNA from a possibly edited design.
  const notes = includeContext ? [
    directionTitle && "设计方向：" + directionTitle,
    dna && "角色 DNA：" + dna,
    originalPrompt && "生图提示词：" + originalPrompt.slice(0, 1100)
  ].filter(Boolean).join("\n") : "";
  return {
    sourceHistoryId,
    name: directionTitle ? characterName + " · " + directionTitle : characterName + " · 角色设定图",
    tags: directionTitle && includeContext ? ["AI生图", "角色设计", directionTitle] : ["AI生图", "角色设计"],
    notes
  };
}

function normalizeCharacterGenerationModel(model) {
  const normalized = activeGenerationModel(model);
  if (normalized === "nano-banana-pro") return "nano-banana-pro-4k-vip";
  if (normalized === "nano-banana-2") return "nano-banana-2-4k-cl";
  return CHARACTER_GENERATION_MODELS.has(normalized) ? normalized : DEFAULT_GENERATION_MODEL;
}

function normalizeFacet(value) {
  if (typeof value === "string") {
    return { value: cleanText(value, "需要确认"), status: "inferred" };
  }
  const status = FACET_STATUSES.has(value?.status) ? value.status : "missing";
  return {
    value: cleanText(value?.value, status === "missing" ? "需要确认" : "未提供描述"),
    status
  };
}

function extractJsonObject(value) {
  const withoutFence = value.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  if (withoutFence.startsWith("{") && withoutFence.endsWith("}")) return withoutFence;
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  return start >= 0 && end > start ? withoutFence.slice(start, end + 1) : withoutFence;
}

function cleanText(value, fallback = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, 1600);
}

function cleanGenerationPrompt(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 3000);
}

function cleanTextArray(value, limit) {
  return (Array.isArray(value) ? value : [])
    .map((item) => cleanText(item))
    .filter(Boolean)
    .slice(0, limit);
}

function normalizeObjectArray(value, limit) {
  return (Array.isArray(value) ? value : [])
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .slice(0, limit);
}

export {
  CHARACTER_DESIGN_FACETS,
  CHARACTER_DESIGN_IMAGE_LIMIT,
  CHARACTER_DESIGN_SOURCE_LIMIT,
  CHARACTER_REFERENCE_ALLOWED_DOMAINS,
  buildCharacterDesignRequestBody,
  buildCharacterDirectionGenerationPayloads,
  buildCharacterReferenceSearchRequestBody,
  characterAssetFromResult,
  characterDesignCompleteness,
  characterDesignFailureMessage,
  characterDesignRetryRecordId,
  characterDesignSourceError,
  normalizeCharacterDesignAnalysis,
  normalizeCharacterReferenceSearchResults,
  normalizeCharacterDesignSource,
  normalizeCharacterDesignSourceImages,
  normalizeCharacterClarifications,
  normalizeCharacterGenerationModel,
  parseCharacterDesignResponse,
  parseCharacterReferenceSearchResponse,
  selectCharacterDesignFailureRecord
};
