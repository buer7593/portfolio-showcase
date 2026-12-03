import Ajv from "ajv";
import {
  AGENT_TOOL_CONTRACTS,
  agentToolContract,
} from "../../agent-tool-contracts.js";
import { HttpError } from "./errors.js";

const STAGE_REQUESTS = [
  [/(?:引用|复用|导入|使用).{0,12}(?:已有|资产库)?.{0,8}视频|(?:reuse|reference|import).{0,16}video/u, "mandrama.video.reference"],
  [/(?:导入|接入).{0,12}(?:原文|内容|小说|剧本)|import.{0,12}(?:content|script|novel)/u, "mandrama.content.import"],
  [/总设定|世界观|系列设定|series\s+(?:settings|setup)/u, "mandrama.series.update"],
  [/(?:更新|修改|保存|写入).{0,8}(?:分集|章节)|(?:update|save).{0,8}episode/u, "mandrama.episode.update"],
  [/(?:审批|批准|确认).{0,8}(?:分集|剧本)|(?:approve|confirm).{0,8}episode/u, "mandrama.episode.approve"],
  [/(?:关联|绑定).{0,8}(?:资产|素材)|(?:link|bind).{0,8}assets?/u, "mandrama.assets.link"],
  [/(?:更新|修改|保存|写入).{0,8}分镜|(?:update|save).{0,8}storyboard/u, "mandrama.storyboard.update"],
];

// A complete film needs these stages in the same bounded catalog. Selecting a
// catalog never authorizes execution; the Skill allowlist and approvals still apply.
const FILM_TOOLS = new Set([
  'mandrama.context.get', 'mandrama.content.import', 'mandrama.episode.approve',
  'mandrama.assets.link', 'mandrama.storyboard.update', 'mandrama.video.capabilities',
  'mandrama.video.estimate', 'mandrama.video.submit', 'mandrama.video.select',
  'mandrama.delivery.render', 'mandrama.delivery.status',
]);

function normalizeContract(contract) {
  if (contract.localPure === true && (
    contract.risk !== "read"
    || contract.requiresConfirmation !== false
    || contract.paid === true
    || contract.executionAuthority !== "none"
    || contract.shellAllowed !== false
    || contract.providerCallsAllowed !== false
    || contract.writesAuthoritativeState !== false
  )) {
    throw new Error(`Unsafe local-pure tool contract: ${contract.id}`);
  }
  return Object.freeze({
    name: contract.id,
    version: String(contract.version),
    riskLevel: contract.risk,
    requiresConfirmation: contract.requiresConfirmation,
    permissions: [...contract.permissions],
    adminOnly: contract.adminOnly === true,
    isPaid: contract.paid === true,
    localPure: contract.localPure === true,
    executionAuthority: contract.executionAuthority || "tool_client",
    shellAllowed: contract.shellAllowed !== false,
    providerCallsAllowed: contract.providerCallsAllowed !== false,
    writesAuthoritativeState: contract.writesAuthoritativeState !== false,
    successCheck: contract.successCheck,
    inputSchema: contract.inputSchema,
  });
}

export class ToolRegistry {
  constructor() {
    this.ajv = new Ajv({ allErrors: true, strict: true });
    this.tools = new Map();
    for (const contract of AGENT_TOOL_CONTRACTS) {
      const tool = normalizeContract(contract);
      if (!tool.inputSchema) throw new Error(`Missing schema for ${tool.name}`);
      this.tools.set(tool.name, {
        ...tool,
        validate: this.ajv.compile(tool.inputSchema),
      });
    }
  }

  list({ role } = {}) {
    return [...this.tools.values()]
      .filter((tool) => role === "admin" || !tool.adminOnly)
      .map(({ validate, ...tool }) => tool);
  }

  selectForGoal(goal, role, limit = 15, allowedTools = null, projectId = '') {
    const text = String(goal).toLowerCase();
    const domains = [];
    const addDomain = (pattern, domain) => {
      if (pattern.test(text)) domains.push(domain);
    };
    addDomain(/生图|图片|绘图|超分|多视角|三视图|upscale|image|draw/u, "image");
    addDomain(/视频|剪辑|渲染|video|ffmpeg/u, "video");
    addDomain(/配音|语音|音色|朗读|speech|tts|voiceover/u, "speech");
    addDomain(/故事|漫剧|分镜|剧本|编剧|成片|镜头|story|script/u, "story");
    addDomain(/画布|节点|连线|编组|评论|覆盖层|\b(?:canvas|nodes?|edges?|groups?|comments?|overlays?)\b/u, "canvas");
    addDomain(/角色|人物|character/u, "character");
    addDomain(/资产|素材|asset/u, "asset");
    addDomain(/mcp|connector|连接器|外部工具/u, "mcp");
    addDomain(/excel|表格|工作表|大图|局部|查看图片|inspect/u, "file");
    addDomain(/需求|requirement/u, "requirement");
    addDomain(/提示词|prompt/u, "prompt");
    addDomain(/历史|记录|history/u, "history");
    addDomain(/导演|镜头编译|能力登记|依赖预检|director|shot compile|capability registry|preflight/u, "mandrama_fusion");

    const allowed = allowedTools ? new Set(allowedTools) : null;
    const available = this.list({ role })
      .filter((tool) => !projectId || tool.name !== 'image.generate')
      .filter((tool) => !allowed || allowed.has(tool.name));
    const scores = new Map(
      available.map((tool, index) => [
        tool.name,
        (tool.name === "account.get_context" ? 100 : 0) - index / 100,
      ]),
    );
    const mentionedTools = new Set(text.match(/[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*/g) || []);
    const requestedStages = new Set(STAGE_REQUESTS.filter(([pattern]) => pattern.test(text)).map(([, name]) => name));
    const completeFilm = Boolean(projectId) && /成片|短片|short\s*film|story.{0,12}(?:to|into).{0,8}film/u.test(text);
    for (const tool of available) {
      if (completeFilm && (FILM_TOOLS.has(tool.name)
          || (domains.includes('mcp') && ['mcp.list', 'mcp.call'].includes(tool.name)))) {
        scores.set(tool.name, scores.get(tool.name) + 300);
      }
      const domain = tool.name.split(".")[0];
      if(projectId&&/已有|现有|existing/u.test(text)&&/镜头|分镜|成片|视频|shot|video/u.test(text)&&['mandrama.fusion.planning.intake','mandrama.fusion.shot.compile_dry_run','mandrama.fusion.render.preflight'].includes(tool.name))scores.set(tool.name,scores.get(tool.name)+280);
      if(projectId&&domains.includes('image')&&/多视角|三视图|视图集合|multi.?view|three.?views?/u.test(text)&&tool.name.startsWith('mandrama.elements.views_'))scores.set(tool.name,scores.get(tool.name)+150);
      if(projectId&&domains.includes('speech')&&(tool.name.startsWith('mandrama.speech.')||['mandrama.context.get','mandrama.get'].includes(tool.name)))scores.set(tool.name,scores.get(tool.name)+150);
      if(projectId&&domains.includes('image')&&(tool.name.startsWith('mandrama.image.')||['mandrama.context.get','mandrama.get'].includes(tool.name))){const upscale=tool.name.startsWith('mandrama.image.upscale_');if(!upscale||/超分|upscale|super.?resolution/u.test(text))scores.set(tool.name,scores.get(tool.name)+(upscale?200:125));}
      if (domains.includes("canvas") && (tool.name.startsWith("mandrama.canvas.") || tool.name === "mandrama.context.get")) scores.set(tool.name, scores.get(tool.name) + 125);
      if (domain === "mandrama" && (domains.includes("story") || domains.includes("video"))) {
        scores.set(tool.name, scores.get(tool.name) + 45);
        if (tool.name === "mandrama.get") scores.set(tool.name, scores.get(tool.name) + 65);
        if (tool.name === "mandrama.context.get") scores.set(tool.name, scores.get(tool.name) + 75);
        if (tool.name.startsWith("mandrama.script.") && /剧本|编剧|创意|故事|script/.test(text)) scores.set(tool.name, scores.get(tool.name) + 45);
        if ((tool.name.startsWith("mandrama.video.") || tool.name.startsWith("mandrama.delivery.")) && /视频|成片|生成镜头|重做|导出|video/.test(text)) scores.set(tool.name, scores.get(tool.name) + 50);
      }
      if (domains.includes(domain)) scores.set(tool.name, scores.get(tool.name) + 50);
      if (domains.includes("image") && ["asset", "character", "prompt"].includes(domain)) {
        scores.set(tool.name, scores.get(tool.name) + 20);
      }
      if (domains.includes("file") && ["excel_review_manifest", "excel_read_sheet", "excel_extract_images", "inspect_image"].includes(tool.name)) {
        scores.set(tool.name, scores.get(tool.name) + 60);
      }
      if (domains.includes("video") && ["story", "asset"].includes(domain)) {
        scores.set(tool.name, scores.get(tool.name) + 20);
      }
      if (tool.name.startsWith("mandrama.fusion.")) {
        if (domains.includes("mandrama_fusion")) scores.set(tool.name, scores.get(tool.name) + 80);
        if (domains.includes("story") || domains.includes("video") || domains.includes("prompt")) {
          scores.set(tool.name, scores.get(tool.name) + 25);
        }
      }
      if (mentionedTools.has(tool.name)) scores.set(tool.name, scores.get(tool.name) + 1_000);
      else if (requestedStages.has(tool.name)) scores.set(tool.name, scores.get(tool.name) + 200);
    }
    return available
      .sort((left, right) => scores.get(right.name) - scores.get(left.name))
      .slice(0, limit);
  }

  get(name) {
    if (!agentToolContract(name)) {
      throw new HttpError(400, "unknown_tool", `Unknown tool: ${name}`);
    }
    return this.tools.get(name);
  }

  validateArguments(name, argumentsValue) {
    const tool = this.get(name);
    if (!tool.validate(argumentsValue)) {
      throw new HttpError(
        400,
        "invalid_tool_arguments",
        `Invalid arguments for ${name}`,
        tool.validate.errors,
      );
    }
    return tool;
  }
}
