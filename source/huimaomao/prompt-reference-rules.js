const CHINESE_NUMBERS = new Map([
  ["一", 1],
  ["二", 2],
  ["三", 3],
  ["四", 4],
  ["五", 5],
  ["六", 6],
  ["七", 7],
  ["八", 8],
  ["九", 9],
  ["十", 10],
  ["十一", 11],
  ["十二", 12],
  ["十三", 13],
  ["十四", 14]
]);

const SCOPE_DEFINITIONS = [
  { id: "headwear", kind: "region", label: "头饰", pattern: /头饰|发饰|帽子|头冠|皇冠|角饰/giu },
  { id: "face", kind: "region", label: "脸部与五官", pattern: /脸(?:部|型)?|五官|面容|长相|眼睛|眼型|鼻子|嘴唇|妆容/giu },
  { id: "hair", kind: "region", label: "发型与头发", pattern: /发型|头发|发色|刘海|辫子|马尾|发丝/giu },
  { id: "costume", kind: "region", label: "服装", pattern: /服装|衣服|衣着|裙子|裙装|外套|上衣|裤子|鞋子|穿搭/giu },
  { id: "accessories", kind: "region", label: "配饰与结构件", pattern: /配饰|饰品|首饰|肩饰|胸饰|耳饰|项链|手套|腰带|结构件/giu },
  { id: "pose", kind: "region", label: "姿势与动作", pattern: /姿势|姿态|动作|手势|站姿|坐姿|体态/giu },
  { id: "expression", kind: "region", label: "表情与神态", pattern: /表情|神态|眼神|情绪/giu },
  { id: "character", kind: "region", label: "人物与角色造型", pattern: /人物|角色|主体|人设|角色造型/giu },
  { id: "background", kind: "region", label: "背景与环境", pattern: /背景|环境|场景|建筑|天空|地面/giu },
  { id: "props", kind: "region", label: "道具与物件", pattern: /道具|武器|物件|物品|手持物|装备/giu },
  { id: "text", kind: "region", label: "画面文字", pattern: /文字|标题|标识|标志|logo|水印/giu },
  { id: "style", kind: "global_attribute", label: "画风与渲染风格", pattern: /画风|风格|渲染风格|美术风格|视觉风格|表现风格/giu },
  { id: "material", kind: "global_attribute", label: "材质与质感", pattern: /材质|质感|纹理|金属感|布料感|皮肤质感/giu },
  { id: "lighting", kind: "global_attribute", label: "光影与灯光", pattern: /光影|灯光|照明|光线|明暗|曝光/giu },
  { id: "palette", kind: "global_attribute", label: "配色与色彩", pattern: /配色|色彩|颜色|色调|色系|饱和度/giu },
  { id: "composition", kind: "global_attribute", label: "构图与空间关系", pattern: /构图|布局|位置关系|空间关系|景别/giu },
  { id: "camera", kind: "global_attribute", label: "镜头与视角", pattern: /镜头|视角|角度|透视|焦段|机位/giu },
  { id: "detail", kind: "global_attribute", label: "细节与完成度", pattern: /细节|完成度|精细度|清晰度/giu }
];

const FULL_IMAGE_DETAIL_KEYS = new Map([
  ["subject", "主体与数量"],
  ["identity", "身份与识别特征"],
  ["faceHair", "脸部与发型"],
  ["costume", "服装与配饰"],
  ["poseExpression", "姿势与表情"],
  ["props", "道具与物件"],
  ["composition", "构图、视角与空间关系"],
  ["background", "场景与背景"],
  ["styleMaterial", "画风、渲染与材质"],
  ["lightingPalette", "光影与配色"]
]);

const OPERATION_DEFINITIONS = [
  { id: "refine", pattern: /细化|优化|完善|提升(?:细节|完成度|精细度|清晰度)?/giu },
  { id: "preserve", pattern: /保留|保持|不变|不要改变|一致/giu },
  { id: "replace", pattern: /替换|换成|改成|转换成|转为/giu },
  { id: "remove", pattern: /去掉|删除|移除|不要|不能有/giu },
  { id: "add", pattern: /加上|添加|增加|补上/giu },
  { id: "combine", pattern: /融合|结合|混合/giu },
  { id: "reference", pattern: /参考|借鉴|类似|按照|依据|照着/giu }
];

const INDEXED_IMAGE_PATTERNS = [
  /第\s*(十一|十二|十三|十四|[一二三四五六七八九十]|\d{1,2})\s*张\s*(?:参考)?(?:图(?:片)?|图片)/giu,
  /(?:参考)?(?:图(?:片)?|图片)\s*(十一|十二|十三|十四|[一二三四五六七八九十]|\d{1,2})/giu
];

const GENERIC_REFERENCE_PATTERN = /参考图(?:片)?|参考图片|原图|这张图|该图|附图/giu;
const ALL_REFERENCES_PATTERN = /所有(?:参考)?图(?:片)?|全部(?:参考)?图(?:片)?|每张(?:参考)?图(?:片)?|全部图片|所有图片/giu;
const FULL_IMAGE_PATTERN = /全图|整张图|完整(?:地)?参考(?:这张|该张|参考)?图|(?:照着|按照|依据)(?:这张|该张|参考)?图(?:的)?整体(?:效果|画面|内容)|参考(?:这张|该张|参考)?图(?:的)?全部内容/giu;
const REFINEMENT_ACTION_PATTERN = /细化|优化|完善|提升(?:细节|完成度|精细度|清晰度)?/giu;
const REFINEMENT_FULL_TARGET_PATTERN = /^(?:(?:这|该)(?:一)?(?:张|幅)?(?:图|图片)(?:本身)?|整张图|整个画面|完整画面|全图)$/u;
const REFINEMENT_TARGET_BOUNDARY_PATTERN = /(?:，|,|。|；|;|\n|但(?:是)?|不过|然而|同时|并且|以及|不要|不能|不可|不许|保持|保留|不改变|不修改)/u;

function resetAndTest(pattern, value) {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

function numberFromToken(value) {
  if (CHINESE_NUMBERS.has(value)) return CHINESE_NUMBERS.get(value);
  const numeric = Number(value);
  return Number.isInteger(numeric) ? numeric : 0;
}

function unique(values) {
  return [...new Set(values)];
}

function scopeMatches(value) {
  const matches = [];
  for (const definition of SCOPE_DEFINITIONS) {
    if (resetAndTest(definition.pattern, value)) matches.push(definition);
  }
  return matches;
}

function operationMatches(value) {
  const matches = [];
  for (const definition of OPERATION_DEFINITIONS) {
    if (resetAndTest(definition.pattern, value)) matches.push(definition.id);
  }
  return unique(matches);
}

function customScopeId(label) {
  return `custom:${label}`;
}

function extractCustomScope(context) {
  const normalized = String(context || "").replace(/\s+/g, "");
  const referenceMatch = /(?:参考)?(?:图(?:片)?|图片)(?:(?:十一|十二|十三|十四|[一二三四五六七八九十])|\d{1,2})?/u.exec(normalized);
  let candidate = referenceMatch ? normalized.slice(referenceMatch.index + referenceMatch[0].length) : "";
  candidate = candidate.replace(/^(?:中|里|里面)?的?/u, "");
  candidate = candidate.split(
    /(?:其他|其余|保持|不变|不要|不能|进行|用于|生成|制作|替换|换成|改成|转换成|参考|借鉴|照着|按照|，|,|。|；|;)/u
  )[0];
  candidate = candidate.replace(/(?:部分|区域|细节)$/u, "");

  if (!candidate) {
    const operationMatch = /(?:把|将)([\p{Script=Han}A-Za-z0-9·_-]{1,24}?)(?:换成|替换成|改成|转换成)/u.exec(normalized);
    candidate = operationMatch?.[1] || "";
  }
  if (!candidate || candidate.length > 24) return "";
  if (/^(?:全图|整张图|整体|全部|内容|效果|图片|参考图|帮我|请帮我|请你|帮忙)$/u.test(candidate)) return "";
  return customScopeId(candidate);
}

function refinementTargetText(value) {
  REFINEMENT_ACTION_PATTERN.lastIndex = 0;
  const action = REFINEMENT_ACTION_PATTERN.exec(String(value || ""));
  if (!action) return "";
  let target = String(value || "").slice(action.index + action[0].length).trim();
  target = target.split(REFINEMENT_TARGET_BOUNDARY_PATTERN)[0].trim();
  target = target.replace(/^(?:一下(?:子)?|下)\s*/u, "").trim();
  return target;
}

function contextBeforeRefinement(value) {
  REFINEMENT_ACTION_PATTERN.lastIndex = 0;
  const action = REFINEMENT_ACTION_PATTERN.exec(String(value || ""));
  return action ? String(value || "").slice(0, action.index) : String(value || "");
}

function customRefinementScope(targetValue) {
  let candidate = String(targetValue || "").replace(/\s+/g, "").trim();
  candidate = candidate
    .replace(/^(?:这|该)(?:一)?(?:张|幅|个|名|位|座|栋|把|件|套|处|块|辆|只|种)?/u, "")
    .replace(/^(?:图|图片|画面)(?:中|里|里面)?的?/u, "")
    .replace(/(?:本身|部分|区域|细节)$/u, "");
  if (!candidate || candidate.length > 24) return "";
  if (/^(?:图|图片|画面|全图|整体|全部|内容|效果|一下|角色|人物|场景|环境|背景)$/u.test(candidate)) {
    return "";
  }
  return customScopeId(candidate);
}

function refinementDirective(prompt) {
  const targetText = refinementTargetText(prompt);
  if (!targetText) {
    return resetAndTest(REFINEMENT_ACTION_PATTERN, prompt)
      ? {
          scopeKind: "ambiguous",
          scopes: [],
          operations: ["refine"],
          sourceText: ""
        }
      : null;
  }

  const matchedScopes = scopeMatches(targetText);
  const meaningfulScopes = matchedScopes.filter((item) => item.id !== "detail");
  if (meaningfulScopes.length) {
    return {
      scopeKind: meaningfulScopes.some((item) => item.kind === "region") ? "region" : "global_attribute",
      scopes: unique(meaningfulScopes.map((item) => item.id)),
      operations: ["refine"],
      sourceText: targetText
    };
  }
  if (resetAndTest(REFINEMENT_FULL_TARGET_PATTERN, targetText)) {
    return {
      scopeKind: "full_image",
      scopes: [],
      operations: ["refine"],
      sourceText: targetText
    };
  }
  if (matchedScopes.some((item) => item.id === "detail")) {
    return {
      scopeKind: "global_attribute",
      scopes: ["detail"],
      operations: ["refine"],
      sourceText: targetText
    };
  }
  const customScope = customRefinementScope(targetText);
  return {
    scopeKind: customScope ? "region" : "ambiguous",
    scopes: customScope ? [customScope] : [],
    operations: ["refine"],
    sourceText: targetText
  };
}

function indexedImageMentions(prompt) {
  const matches = [];
  for (const pattern of INDEXED_IMAGE_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of prompt.matchAll(pattern)) {
      matches.push({
        imageIndex: numberFromToken(match[1]),
        start: match.index,
        end: match.index + match[0].length,
        raw: match[0]
      });
    }
  }
  return matches
    .filter((item) => item.imageIndex > 0)
    .sort((left, right) => left.start - right.start || left.end - right.end)
    .filter((item, index, all) => index === 0
      || item.start !== all[index - 1].start
      || item.end !== all[index - 1].end);
}

function mentionContext(prompt, mentions, index) {
  const mention = mentions[index];
  const clauseStart = Math.max(
    prompt.lastIndexOf("，", mention.start - 1),
    prompt.lastIndexOf(",", mention.start - 1),
    prompt.lastIndexOf("。", mention.start - 1),
    prompt.lastIndexOf("；", mention.start - 1),
    prompt.lastIndexOf(";", mention.start - 1),
    prompt.lastIndexOf("\n", mention.start - 1)
  ) + 1;
  const punctuationAfter = [
    prompt.indexOf("，", mention.end),
    prompt.indexOf(",", mention.end),
    prompt.indexOf("。", mention.end),
    prompt.indexOf("；", mention.end),
    prompt.indexOf(";", mention.end),
    prompt.indexOf("\n", mention.end)
  ].filter((value) => value >= 0);
  const clauseEnd = punctuationAfter.length ? Math.min(...punctuationAfter) : prompt.length;
  const nextMentionStart = mentions[index + 1]?.start ?? prompt.length;
  const end = Math.min(clauseEnd, nextMentionStart);
  return prompt.slice(clauseStart, end);
}

function targetFromContext(imageIndex, context) {
  const matchedScopes = scopeMatches(context);
  const customScope = matchedScopes.length ? "" : extractCustomScope(context);
  const scopes = customScope
    ? [{ id: customScope, kind: "region" }]
    : matchedScopes;
  const explicitFullImage = resetAndTest(FULL_IMAGE_PATTERN, context);
  const scopeKind = scopes.length
    ? (scopes.some((item) => item.kind === "region") ? "region" : "global_attribute")
    : explicitFullImage ? "full_image" : "ambiguous";
  return {
    imageIndex,
    scopeKind,
    scopes: unique(scopes.map((item) => item.id)),
    operations: operationMatches(context),
    sourceText: context.trim()
  };
}

function mergeTargets(targets) {
  const merged = new Map();
  for (const target of targets) {
    const existing = merged.get(target.imageIndex);
    if (!existing) {
      merged.set(target.imageIndex, { ...target });
      continue;
    }
    const scopes = unique([...existing.scopes, ...target.scopes]);
    const scopeKind = existing.scopeKind === "full_image" || target.scopeKind === "full_image"
      ? "full_image"
      : scopes.length
        ? ([existing.scopeKind, target.scopeKind].includes("region") ? "region" : "global_attribute")
        : "ambiguous";
    merged.set(target.imageIndex, {
      imageIndex: target.imageIndex,
      scopeKind,
      scopes,
      operations: unique([...existing.operations, ...target.operations]),
      sourceText: [existing.sourceText, target.sourceText].filter(Boolean).join("；")
    });
  }
  return [...merged.values()].sort((left, right) => left.imageIndex - right.imageIndex);
}

function inheritSingleScope(targets, allScopes) {
  if (allScopes.length !== 1) return targets;
  return targets.map((target) => target.scopeKind === "ambiguous"
    ? {
        ...target,
        scopeKind: allScopes[0].kind,
        scopes: [allScopes[0].id]
      }
    : target);
}

function analyzePromptReferenceIntent(promptValue, imageCountValue) {
  const prompt = String(promptValue || "").trim();
  const imageCount = Math.max(0, Math.floor(Number(imageCountValue) || 0));
  const mentions = indexedImageMentions(prompt);
  const hasAllReferences = resetAndTest(ALL_REFERENCES_PATTERN, prompt);
  const hasGenericReference = resetAndTest(GENERIC_REFERENCE_PATTERN, prompt)
    || hasAllReferences
    || resetAndTest(FULL_IMAGE_PATTERN, prompt);
  const hasReferenceLanguage = mentions.length > 0 || hasGenericReference;
  const refinement = refinementDirective(prompt);

  if (!hasReferenceLanguage || imageCount === 0) {
    return {
      hasReferenceLanguage,
      requiresVisualAnalysis: false,
      ambiguous: false,
      ambiguityReason: "",
      imageCount,
      selectedImageIndexes: [],
      targets: []
    };
  }

  let targets = mentions.map((mention, index) => {
    const context = mentionContext(prompt, mentions, index);
    return targetFromContext(
      mention.imageIndex,
      refinement ? contextBeforeRefinement(context) : context
    );
  });
  const allScopes = scopeMatches(prompt);
  if (!refinement) targets = inheritSingleScope(targets, allScopes);

  if (!mentions.length) {
    const genericPattern = hasAllReferences
      ? ALL_REFERENCES_PATTERN
      : resetAndTest(GENERIC_REFERENCE_PATTERN, prompt)
        ? GENERIC_REFERENCE_PATTERN
        : FULL_IMAGE_PATTERN;
    genericPattern.lastIndex = 0;
    const genericMatch = genericPattern.exec(prompt);
    const genericContext = genericMatch
      ? mentionContext(prompt, [{
          start: genericMatch.index,
          end: genericMatch.index + genericMatch[0].length
        }], 0)
      : prompt;
    const scopedGenericContext = refinement ? contextBeforeRefinement(genericContext) : genericContext;
    const matchedGenericScopes = scopeMatches(scopedGenericContext);
    const genericCustomScope = matchedGenericScopes.length ? "" : extractCustomScope(scopedGenericContext);
    const genericScopes = genericCustomScope
      ? [{ id: genericCustomScope, kind: "region" }]
      : matchedGenericScopes;
    const genericTargetIndexes = hasAllReferences
      ? Array.from({ length: imageCount }, (_, index) => index + 1)
      : imageCount === 1 ? [1] : [];
    if (!genericTargetIndexes.length) {
      return {
        hasReferenceLanguage: true,
        requiresVisualAnalysis: false,
        ambiguous: true,
        ambiguityReason: "用户未唯一指定多张参考图中的目标图片",
        imageCount,
        selectedImageIndexes: [],
        targets: []
      };
    }
    const explicitFullImage = resetAndTest(FULL_IMAGE_PATTERN, scopedGenericContext);
    const scopeKind = genericScopes.length
      ? (genericScopes.some((item) => item.kind === "region") ? "region" : "global_attribute")
      : explicitFullImage ? "full_image" : "ambiguous";
    targets = genericTargetIndexes.map((imageIndex) => ({
      imageIndex,
      scopeKind,
      scopes: unique(genericScopes.map((item) => item.id)),
      operations: operationMatches(scopedGenericContext),
      sourceText: scopedGenericContext.trim()
    }));
  }

  if (refinement) {
    const mentionedIndexes = unique(mentions.map((mention) => mention.imageIndex));
    const refinementTargetIndexes = hasAllReferences
      ? Array.from({ length: imageCount }, (_, index) => index + 1)
      : mentionedIndexes.length === 1
        ? mentionedIndexes
        : !mentions.length && imageCount === 1
          ? [1]
          : [];
    if (refinementTargetIndexes.length) {
      targets = mergeTargets([
        ...targets,
        ...refinementTargetIndexes.map((imageIndex) => ({
          imageIndex,
          ...refinement
        }))
      ]);
    }
  }

  targets = mergeTargets(targets);
  const invalidTarget = targets.find((target) => target.imageIndex < 1 || target.imageIndex > imageCount);
  if (invalidTarget) {
    return {
      hasReferenceLanguage: true,
      requiresVisualAnalysis: false,
      ambiguous: true,
      ambiguityReason: `用户指定的参考图 ${invalidTarget.imageIndex} 不存在`,
      imageCount,
      selectedImageIndexes: [],
      targets
    };
  }

  const ambiguousTarget = targets.find((target) => target.scopeKind === "ambiguous");
  if (ambiguousTarget) {
    return {
      hasReferenceLanguage: true,
      requiresVisualAnalysis: false,
      ambiguous: true,
      ambiguityReason: `用户未明确参考图 ${ambiguousTarget.imageIndex} 的区域、属性或全图范围`,
      imageCount,
      selectedImageIndexes: [],
      targets
    };
  }

  return {
    hasReferenceLanguage: true,
    requiresVisualAnalysis: targets.length > 0,
    ambiguous: false,
    ambiguityReason: "",
    imageCount,
    selectedImageIndexes: unique(targets.map((target) => target.imageIndex)),
    targets
  };
}

function scopeLabel(scopeId) {
  if (String(scopeId).startsWith("custom:")) return String(scopeId).slice("custom:".length);
  return SCOPE_DEFINITIONS.find((item) => item.id === scopeId)?.label || scopeId;
}

function scopedReferenceSystemPrompt(intent) {
  const allowed = intent.targets.map((target) => ({
    imageIndex: target.imageIndex,
    scopeKind: target.scopeKind,
    scopes: target.scopeKind === "full_image"
      ? [...FULL_IMAGE_DETAIL_KEYS.keys()]
      : target.scopes,
    operations: target.operations
  }));
  return [
    "你是受严格范围控制的参考图视觉拆解器。先服从用户原文，再服从服务器给出的允许分析范围。",
    "你只能分析允许范围内的图片区域或全局属性，不得描述、推断或输出任何未授权区域的信息。",
    "region 表示充分拆解指定区域的造型、结构、颜色、材质和可见细节；global_attribute 表示可观察全图但只提取指定维度；full_image 表示完整拆解全图。",
    "如果 scopeKind 不是 full_image，即使你看见其他明显内容，也必须忽略，不得写入结果。",
    ...refinementSystemInstructions(intent),
    "不得推断姓名、故事、世界观、职业或图片中无法直接确认的信息。",
    "只返回 JSON，不要 Markdown，不要解释。JSON 格式：",
    JSON.stringify({
      referenceAnalyses: [{
        imageIndex: 1,
        scopeKind: "region",
        details: { headwear: "可直接用于生图的充分视觉描述" }
      }]
    }),
    "details 的键只能使用服务器允许的 scopes。full_image 使用给出的全图字段；与画面无关或不可见的字段可省略。",
    `本次允许范围：${JSON.stringify(allowed)}`
  ].join("\n");
}

function refinementSystemInstructions(intent) {
  const targets = intent.targets.filter((target) => target.operations.includes("refine"));
  if (!targets.length) return [];
  const lines = [
    "refine 表示只描述原画面中可见且需要保真的事实，用于提升完成度；不得提出重设计方案，不得凭空增加、删除、替换或改变主要内容。"
  ];
  for (const target of targets) {
    if (target.scopeKind === "full_image") {
      lines.push(
        `参考图${target.imageIndex}是全图细化：完整拆解主体、数量、设计、构图、镜头、空间关系、场景、物件、光影、配色和材质，并把这些内容视为必须保持的原始结构。`
      );
      continue;
    }
    if (target.scopes.includes("background")) {
      lines.push(
        `参考图${target.imageIndex}是场景细化：拆解布局、空间层次、建筑、地形、植被、道具、天气、光影、配色和材质；人物只能作为空间定位参照，不得重新设计人物。`
      );
    }
    if (target.scopes.includes("character")) {
      lines.push(
        `参考图${target.imageIndex}是角色细化：拆解身份识别特征、脸部、发型、服装、配饰、体型、姿势、表情、配色和材质；不得迁移背景或无关场景内容。`
      );
    }
  }
  return lines;
}

function scopedReferenceUserText(prompt, intent, options = {}) {
  return [
    "用户原始提示词：",
    prompt,
    `目标生图模型：${options.imageModel || "unknown"}`,
    `画面比例：${options.aspectRatio || "unknown"}`,
    `输出分辨率：${options.imageSize || options.resolution || "unknown"}`,
    "请严格按允许范围拆解随后的参考图。图片前的编号标签是其原始上传顺序。"
  ].join("\n");
}

function parseJsonObject(value) {
  const text = String(value || "").trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  if (!text) throw new Error("视觉拆解结果为空");
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("视觉拆解结果必须是 JSON 对象");
  }
  return parsed;
}

function cleanDetail(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 1200);
}

function validateScopedReferenceAnalysis(value, intent) {
  const parsed = typeof value === "string" ? parseJsonObject(value) : value;
  const items = Array.isArray(parsed?.referenceAnalyses) ? parsed.referenceAnalyses : [];
  if (!items.length) throw new Error("视觉拆解结果缺少 referenceAnalyses");
  const allowedTargets = new Map(intent.targets.map((target) => [target.imageIndex, target]));
  const normalized = [];

  for (const item of items) {
    const imageIndex = Math.floor(Number(item?.imageIndex));
    const target = allowedTargets.get(imageIndex);
    if (!target) throw new Error(`视觉拆解越权引用参考图 ${imageIndex || "unknown"}`);
    if (item?.scopeKind !== target.scopeKind) {
      throw new Error(`参考图 ${imageIndex} 的拆解范围类型不匹配`);
    }
    const allowedKeys = target.scopeKind === "full_image"
      ? new Set(FULL_IMAGE_DETAIL_KEYS.keys())
      : new Set(target.scopes);
    const details = {};
    for (const [key, rawValue] of Object.entries(item?.details || {})) {
      if (!allowedKeys.has(key)) throw new Error(`参考图 ${imageIndex} 返回了未授权字段 ${key}`);
      const cleaned = cleanDetail(rawValue);
      if (cleaned) details[key] = cleaned;
    }
    const requiredKeys = target.scopeKind === "full_image" ? [] : target.scopes;
    const missing = requiredKeys.filter((key) => !details[key]);
    if (missing.length) {
      throw new Error(`参考图 ${imageIndex} 缺少指定范围：${missing.join(", ")}`);
    }
    if (target.scopeKind === "full_image" && Object.keys(details).length < 4) {
      throw new Error(`参考图 ${imageIndex} 的全图拆解不完整`);
    }
    normalized.push({
      imageIndex,
      scopeKind: target.scopeKind,
      details
    });
  }

  const missingImages = intent.selectedImageIndexes.filter((imageIndex) =>
    !normalized.some((item) => item.imageIndex === imageIndex));
  if (missingImages.length) {
    throw new Error(`视觉拆解缺少参考图：${missingImages.join(", ")}`);
  }
  return { referenceAnalyses: normalized };
}

function composeScopedReferencePrompt(originalPrompt, analysis, intent, options = {}) {
  const original = String(originalPrompt || "").trim();
  if (!original) return "";
  const blocks = [];
  for (const item of analysis.referenceAnalyses) {
    const target = intent.targets.find((candidate) => candidate.imageIndex === item.imageIndex);
    const details = Object.entries(item.details).map(([key, value]) => {
      const label = target?.scopeKind === "full_image"
        ? FULL_IMAGE_DETAIL_KEYS.get(key) || key
        : scopeLabel(key);
      return `${label}：${value}`;
    });
    const rangeLabel = target?.scopeKind === "full_image"
      ? "全图拆解"
      : `定向拆解（仅限${target.scopes.map(scopeLabel).join("、")}）`;
    blocks.push(`参考图${item.imageIndex}${rangeLabel}：${details.join("；")}`);
  }

  const model = String(options.imageModel || "").toLowerCase();
  const adapter = model.includes("banana") || model.includes("gemini")
    ? "按原始上传顺序理解参考图，仅把上述拆解用于用户指定的区域、属性或全图范围；比例和分辨率由接口参数控制。"
    : "按原始上传顺序理解参考图，仅把上述拆解用于用户指定的区域、属性或全图范围。";
  const suffix = String(options.qualitySuffix || "").trim();
  const refinementConstraints = intent.targets
    .map(refinementPromptConstraint)
    .filter(Boolean);
  return [
    original,
    blocks.join("\n"),
    adapter,
    ...refinementConstraints,
    "未在用户原文及上述授权拆解中出现的参考图信息不得迁移，无法确定的内容保持用户原始指令。",
    suffix
  ].filter(Boolean).join("\n");
}

function refinementPromptConstraint(target) {
  if (!target.operations.includes("refine")) return "";
  if (target.scopeKind === "full_image") {
    return `参考图${target.imageIndex}细化约束：保留原有主体身份与设计、数量、布局、镜头、构图、空间关系、物体数量和主要位置；只提升纹理、材质、结构、光影与清晰度，不得擅自增加、删除、替换主要元素。`;
  }
  if (target.scopes.includes("background")) {
    return `参考图${target.imageIndex}场景细化约束：保留原场景布局、镜头、构图、空间关系、物体数量和主要位置；只提升场景细节与完成度，人物仅作空间定位参照，不得重新设计人物。`;
  }
  if (target.scopes.includes("character")) {
    return `参考图${target.imageIndex}角色细化约束：保留角色身份、原有造型、配色、姿势、表情与构图；只提升角色细节与完成度，不得迁移背景或无关场景内容。`;
  }
  if (target.scopeKind === "global_attribute") {
    return `参考图${target.imageIndex}属性细化约束：只提升${target.scopes.map(scopeLabel).join("、")}，其他主体、设计、构图和内容保持原始指令。`;
  }
  return `参考图${target.imageIndex}对象细化约束：只细化${target.scopes.map(scopeLabel).join("、")}，保留其原有设计、数量、形状和主要位置，不改变其他画面内容。`;
}

export {
  analyzePromptReferenceIntent,
  composeScopedReferencePrompt,
  scopedReferenceSystemPrompt,
  scopedReferenceUserText,
  validateScopedReferenceAnalysis
};
