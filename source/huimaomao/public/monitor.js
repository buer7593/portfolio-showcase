import { mountMainSiteFeatureAdmin } from "/main-site-features-admin.js?v=20261109-local-features";
import { withRequestDeadline } from "/request-lifecycle.js?v=20260929-request-v1";
import { MODEL_RELAY_ROUTE_DEFINITIONS, modelRelayRouteDefinition, modelRelayRouteOperation, modelRelayModelSupportsRoute, banana21ConnectionIssue, modelRelayImageRouteMatches, modelRelayArkRouteMatches, arkRelayRouteForModel } from "/model-relay-route-definitions.js?v=20261129-ark-switch";
import {
  displayMessageForCheck as displayMonitorMessage,
  enrichCheckForDisplay as enrichMonitorCheck,
  isTerminalTask,
  isTaskHistoryTerminal,
  taskCompletionLabel,
  taskDefaultDetailTab,
  taskMatchesResultFilter,
  taskMatchesPlanFilter,
  taskPlanActionState,
  taskPlanDisplayState,
  taskPlanStatusText,
  partitionTaskHistory,
  taskOperationLabels
} from "./monitor-display-state.js?v=20260815-task-center-nonblocking-v1";

const MAIN_SITE_FEATURE_DEFINITIONS = Object.freeze([
  { id: "homeView", label: "首页", subtitle: "工作台 / 工具导航", group: "首页", status: "available", nav: true },
  { id: "agentWorkspaceView", label: "绘猫猫 Agent", subtitle: "AI 协作 / 对话 / 执行 / 确认", group: "AI 协作", status: "available", nav: true },
  { id: "chatView", label: "飞鸽", subtitle: "飞鸽 / 实时聊天", group: "AI 协作", status: "available", nav: true },
  { id: "characterDesignView", label: "角色设计", subtitle: "图像处理 / 角色设计", group: "图像处理", status: "available", nav: true },
  { id: "imageStudio", label: "AI 生图", subtitle: "图像处理 / AI 生图", group: "图像处理", status: "available", nav: true },
  { id: "assetLibraryView", label: "资产库", subtitle: "图像处理 / 分类资产 / 生产复用", group: "图像处理", status: "available", nav: true },
  { id: "inspirationArchiveView", label: "灵感存档", subtitle: "创作资料 / 提示词 / UI 模板 / 参考图", group: "创作资料", status: "available", nav: true },
  { id: "mandramaView", label: "漫剧制作", subtitle: "内容接入 / 分集剧本 / 分镜 / 资产 / 粗剪 / 动态镜头 / 交付", group: "漫剧生产", status: "available", nav: true },
  { id: "requirementsView", label: "需求管理工具", subtitle: "生产管理 / 原文证据 / 美术交付", group: "生产管理", status: "available", nav: true },
  { id: "tripoView", label: "Tripo 3D", subtitle: "3D 模型 / Tripo 3D", group: "3D 模型", status: "available", nav: true },
  { id: "threeDSoon", label: "Meshy 3D", subtitle: "3D 模型 / Meshy 3D 入口预留", group: "3D 模型", status: "placeholder", nav: true },
  { id: "threeDSoon-hunyuan", label: "混元 3D", subtitle: "3D 模型 / 混元 3D 入口预留", group: "3D 模型", status: "placeholder", nav: true, viewId: "threeDSoon" },
  { id: "assetLibraryTrashView", label: "回收站", subtitle: "图像处理 / 资产库 / 30 天恢复", group: "图像处理", status: "reserved", nav: false },
  { id: "videoGenerationView", label: "视频生成", subtitle: "视频生成 / 文生视频 / 多媒体参考", group: "漫剧生产", status: "reserved", nav: false },
  { id: "videoWorkflowView", label: "生产中枢", subtitle: "生产管理 / 检查点 / 审批 / 质检", group: "生产管理", status: "reserved", nav: false },
  { id: "storyWorkflowView", label: "漫剧工作流", subtitle: "导演 / 分镜 / 视觉 / 粗剪 / 动态化 / 验收", group: "漫剧生产", status: "reserved", nav: false },
  { id: "scriptWorkbenchView", label: "编剧工作台", subtitle: "故事设定 / 分集大纲 / 剧本正文", group: "漫剧生产", status: "reserved", nav: false }
]);
const MAIN_SITE_FEATURE_STATUS_LABELS = Object.freeze({ available: "已上线", placeholder: "入口预留", reserved: "内部预留" });

const ADMIN_STATUS_META = Object.freeze({
  ok: Object.freeze({ label: "正常", icon: "✓" }),
  info: Object.freeze({ label: "信息", icon: "i" }),
  pending: Object.freeze({ label: "处理中", icon: "…" }),
  warning: Object.freeze({ label: "警告", icon: "!" }),
  critical: Object.freeze({ label: "失败", icon: "×" }),
  unknown: Object.freeze({ label: "未知", icon: "?" })
});
const ADMIN_VIEW_LABELS = Object.freeze({ overview: "仪表盘", users: "用户与权限", "model-relays": "模型服务", site: "网站服务", cloud: "腾讯云资源", alerts: "告警中心", tasks: "研发任务中心", releases: "更新日志", logs: "巡检日志" });
const normalizeAdminStatus = value => Object.hasOwn(ADMIN_STATUS_META, String(value || "unknown").trim().toLowerCase()) ? String(value || "unknown").trim().toLowerCase() : "unknown";
const statusBadgeHtml = (value, label) => { const status=normalizeAdminStatus(value),meta=ADMIN_STATUS_META[status]; return `<span class="admin-status-badge ${status}" data-status="${status}" aria-label="状态：${label || meta.label}"><span aria-hidden="true">${meta.icon}</span>${label || meta.label}</span>`; };
const emptyStateHtml = (message="暂无数据", actionLabel="") => `<div class="admin-state admin-empty-state" role="status"><strong>${message}</strong>${actionLabel ? `<span class="admin-empty-action">${actionLabel}</span>` : ""}</div>`;
const errorStateHtml = (message="读取失败", actionLabel="重试") => `<div class="admin-state admin-error-state" role="alert"><strong>${message}</strong>${actionLabel ? `<span class="admin-empty-action">${actionLabel}</span>` : ""}</div>`;
const mountAdminShell = ({ documentRef=document, initialState={} }={}) => {
  const host=documentRef.querySelector("#adminScopeBar"); let current={view:String(initialState.view || "overview"),site:String(initialState.site || "全部站点"),environment:String(initialState.environment || "全局范围"),timeRange:String(initialState.timeRange || "实时")};
  const render=()=>{if(!host)return;const viewLabel=ADMIN_VIEW_LABELS[current.view] || current.view;host.dataset.view=current.view;host.innerHTML=`<span class="admin-scope-item" data-scope-key="view"><small>业务域</small><strong>${viewLabel}</strong></span><span class="admin-scope-item" data-scope-key="site"><small>站点</small><strong>${current.site}</strong></span><span class="admin-scope-item" data-scope-key="environment"><small>环境</small><strong>${current.environment}</strong></span><span class="admin-scope-item" data-scope-key="timeRange"><small>时间</small><strong>${current.timeRange}</strong></span>`;host.setAttribute("aria-label",`当前范围：${viewLabel}，${current.site}，${current.environment}，${current.timeRange}`);};
  const setScope=patch=>{current={...current,...patch};render();return current;}; render(); documentRef.addEventListener("admin:view",event=>setScope({view:event.detail?.view || current.view})); documentRef.addEventListener("admin:scope",event=>setScope(event.detail || {})); return {setScope,getScope:()=>({...current})};
};

let updateLogReadEpoch=0,updateLogMorePending=false,updateLogHeadPending=false;
function beginUpdateLogRead(reset=false){
  const read={epoch:++updateLogReadEpoch,kind:state.updateKind,reset};updateLogHeadPending=true;updateLogMorePending=false;
  nodes.updateKindFilter.setAttribute('aria-busy','true');setBusy(nodes.loadOlderReleases,false);
  if(reset){state.releases=[];state.releaseNextCursor=null;state.releaseTotal=0;renderReleases();}
  return read;
}
function isCurrentUpdateLogRead(read){return read&&read.epoch===updateLogReadEpoch&&read.kind===state.updateKind;}
function finishUpdateLogRead(read){if(!isCurrentUpdateLogRead(read))return;updateLogHeadPending=false;nodes.updateKindFilter.setAttribute('aria-busy','false');if(!state.releases.length)renderReleases();}
function applyUpdateLogSnapshot(page,read){
  if(!isCurrentUpdateLogRead(read))return;
  const keepWindow=!read.reset&&state.releases.length>30,oldCursor=state.releaseNextCursor;
  if(keepWindow){const byId=new Map([...state.releases,...(page.items||[])].map(row=>[row.id,row]));state.releases=[...byId.values()].sort((a,b)=>new Date(b.occurredAt||b.deployedAt||b.completedAt)-new Date(a.occurredAt||a.deployedAt||a.completedAt));}
  else state.releases=page.items||[];
  state.releaseTotal=Number(page.total||0);state.releaseNextCursor=keepWindow?oldCursor:(page.nextCursor||null);finishUpdateLogRead(read);renderReleases();
}

const relayCallLogState={epoch:0,controller:null,filters:{},items:[],cursor:null,loading:false,total:0};
function syncRelayCallLogProviders(){
  const select=document.querySelector('#relayCallLogForm [name="providerId"]');if(!select)return;
  const previous=select.value;select.replaceChildren(new Option('全部站点',''),...state.modelRelayProviders.map(p=>new Option(p.displayName||p.id,p.id)));
  if(previous&&!Array.from(select.options).some(o=>o.value===previous))select.add(new Option(previous,previous));select.value=previous;
}
function relayCallLogIdentifier(value, label) {
  if (!value) return "<code>—</code>";
  const safe = escapeHtml(value);
  return `<span class="relay-call-log-id"><code tabindex="0" title="${safe}" aria-label="${label} ${safe}">${safe}</code><button type="button" data-copy-log-id="${safe}" aria-label="复制${label}">复制</button></span>`;
}
function relayCallLogFailure(row) {
  if (row.outcome !== "failure") return "";
  const reasons = {
    UPSTREAM_BILLING_REQUIRED: "上游要求启用或恢复计费。请核对 API Key 所属项目的结算状态。",
    UPSTREAM_FREE_TIER_QUOTA: "上游返回免费层级配额限制。请核对 API Key 所属项目和模型权限。",
    UPSTREAM_RATE_LIMIT: "上游返回每分钟配额限制。请等待限额恢复并检查并发。",
    UPSTREAM_QUOTA_EXHAUSTED: "上游返回配额耗尽。请核对该项目与模型的配额和用量。",
    UPSTREAM_NO_RESPONSE: "未取得上游响应，当前记录无法判定请求是否被接收。",
    UPSTREAM_RESPONSE_READ_FAILED: "已收到上游响应，但未能完整读取。上游处理结果仍未知。",
    UPSTREAM_RESPONSE_TOO_LARGE: "上游响应超过应用读取上限。当前没有可用的生成结果。",
    UPSTREAM_SAFETY_BLOCK: "上游安全过滤拦截了图像。请检查提示词或参考图。",
    UPSTREAM_NO_IMAGE: "上游响应中没有可用图像。",
    UPSTREAM_TASK_FAILED: "上游已报告任务失败，当前记录没有更细的原因。",
    NETWORK_TIMEOUT: "等待上游超时，任务最终状态未知。",
    NETWORK_DNS: "上游域名解析失败。请检查接入地址或 DNS。",
    NETWORK_TLS: "上游 TLS 校验失败。请检查证书与接入地址。",
    NETWORK_CONNECTION: "连接或响应传输中断，任务最终状态未知。",
    INVALID_RESPONSE: "上游响应格式或图像无效。",
    UPSTREAM_HTTP_400: "请求被拒绝。请核对模型、参数和参考图格式。",
    UPSTREAM_HTTP_401: "认证失败。请检查接入点凭据是否有效。",
    UPSTREAM_HTTP_402: "上游要求检查项目结算。",
    UPSTREAM_HTTP_403: "请求被拒绝。请核对 API Key 权限与模型开放范围。",
    UPSTREAM_HTTP_404: "接口或模型未找到。请检查地址和模型 ID。",
    UPSTREAM_HTTP_429: "收到 HTTP 429，当前记录无法区分限流、配额或支出限制。",
    UPSTREAM_HTTP_502: "记录为 HTTP 502，当前记录未保存更细的连接或响应原因。",
    UPSTREAM_HTTP_503: "请求因服务暂不可用而失败，当前记录无更细原因。",
    UPSTREAM_HTTP_504: "等待服务响应超时，当前记录无更细原因。"
  };
  const reason = Object.hasOwn(reasons, row.errorCode) ? reasons[row.errorCode] : "此次调用未完成，当前记录无更细原因。";
  const followup = row.taskState === "unknown"
    ? (row.taskId ? "请先查询原任务。" : "请先核对请求编号或供应商记录，再决定是否重发。")
    : "";
  const diagnostics = [row.errorCode, row.httpStatus ? `HTTP ${Number(row.httpStatus)}` : ""].filter(Boolean).join(" · ");
  return `<small class="relay-call-log-failure">${escapeHtml(reason + followup)}</small>`
    + (diagnostics ? `<small>${escapeHtml(diagnostics)}</small>` : "");
}
function renderRelayCallLogs(){
  const body=document.querySelector('#relayCallLogRows');if(!body)return;
  const phase={invoke:'调用',submit:'提交',poll:'结果查询'},outcome={pending:'处理中',success:'成功',failure:'失败'},task={pending:'尚无最终结果',accepted:'提交已接收，任务未完成',succeeded:'已完成',failed:'失败',running:'任务处理中',unknown:'未确认最终状态'};
  const existing=new Map(Array.from(body.children).filter(row=>row.dataset.logId).map(row=>[row.dataset.logId,row]));
  const ids=new Set(relayCallLogState.items.map(row=>String(row.id)));
  for(const row of Array.from(body.children))if(!ids.has(row.dataset.logId))row.remove();
  if(!relayCallLogState.items.length){
    let empty=body.firstChild;if(!empty){empty=document.createElement('tr');body.appendChild(empty);}
    const html='<td colspan="8">'+(relayCallLogState.loading?'正在读取调用日志…':'没有匹配的调用记录。')+'</td>';
    if(empty.innerHTML!==html)empty.innerHTML=html;
  }else relayCallLogState.items.forEach((row,index)=>{
    const id=String(row.id),element=existing.get(id)||document.createElement('tr');
    const html=`<td>${escapeHtml(formatTime(row.startedAt))}</td><td>${escapeHtml(row.providerName||row.providerId)}<small>${escapeHtml(row.connectionName||row.connectionId)}</small></td><td>${escapeHtml(row.model||'—')}</td><td>${escapeHtml(phase[row.phase]||row.phase)}<small>${escapeHtml(task[row.taskState]||row.taskState)}</small></td><td><span class="badge ${row.outcome==='failure'?'critical':row.outcome==='success'?'ok':'unknown'}">${escapeHtml(outcome[row.outcome]||row.outcome)}</span></td><td>${Number(row.durationMs)||0} ms</td><td>${relayCallLogIdentifier(row.requestId, "请求编号")}</td><td>${relayCallLogIdentifier(row.taskId, "任务编号")}${relayCallLogFailure(row)}</td>`;
    element.dataset.logId=id;
    if(element.dataset.rowSignature!==html){element.innerHTML=html;element.dataset.rowSignature=html;}
    if(body.children[index]!==element)body.insertBefore(element,body.children[index]||null);
  });
  const more=document.querySelector('#relayCallLogMore');more.hidden=!relayCallLogState.cursor;more.disabled=relayCallLogState.loading;
}
async function loadRelayCallLogs(reset=true){
  if(!reset&&(relayCallLogState.loading||!relayCallLogState.cursor))return;
  const form=document.querySelector('#relayCallLogForm'),status=document.querySelector('#relayCallLogStatus');
  let newScope=false;
  if(reset){
    const filters=Object.fromEntries(new FormData(form));
    try{for(const key of ['start','end'])if(filters[key])filters[key]=new Date(filters[key]).toISOString();}catch{status.textContent='请输入有效的查询时间。';return;}
    newScope=JSON.stringify(filters)!==JSON.stringify(relayCallLogState.filters);
    relayCallLogState.controller?.abort();relayCallLogState.filters=filters;
    if(newScope){relayCallLogState.items=[];relayCallLogState.cursor=null;relayCallLogState.total=0;}
  }
  const oldItems=relayCallLogState.items,oldCursor=relayCallLogState.cursor;
  const epoch=++relayCallLogState.epoch,controller=new AbortController();relayCallLogState.controller=controller;relayCallLogState.loading=true;status.textContent='正在读取调用日志…';renderRelayCallLogs();
  const query=new URLSearchParams(Object.entries(relayCallLogState.filters).filter(([,v])=>v));if(!reset)query.set('cursor',relayCallLogState.cursor);query.set('limit','50');
  try{
    const result=await requestJson('/api/admin/model-relays/call-logs?'+query,{signal:controller.signal});if(epoch!==relayCallLogState.epoch)return;
    const incoming=result.items||[],byId=new Map(oldItems.map(row=>[row.id,row]));let added=0,updated=0;
    // A previously pending row can cease being a change after the request finishes.
    if(reset&&oldItems.length){const floor=incoming.at(-1)?.id;for(const row of oldItems)if((floor===undefined||row.id>=floor)&&!incoming.some(item=>item.id===row.id))byId.delete(row.id);}
    for(const row of incoming){const previous=byId.get(row.id);if(!previous)added++;else if(JSON.stringify(previous)!==JSON.stringify(row))updated++;byId.set(row.id,row);}
    relayCallLogState.items=[...byId.values()].sort((a,b)=>b.id-a.id);
    const overlaps=incoming.some(row=>oldItems.some(previous=>previous.id===row.id));
    relayCallLogState.cursor=reset&&oldItems.length&&overlaps?oldCursor:result.nextCursor;
    relayCallLogState.total=result.total;
    const label=result.view==='requests'?'原始请求':'新增与变化结果';
    status.textContent='新增 '+added+' 条，更新 '+updated+' 条；已显示 '+relayCallLogState.items.length+' 条，共 '+result.total+' 条'+label+'。'+(relayCallLogState.filters.requestId?'按请求编号追溯时显示原始请求。':'');
  }catch(error){if(epoch===relayCallLogState.epoch&&!controller.signal.aborted)status.textContent='调用日志读取失败：'+error.message+'。请重试查询或加载更多。';}
  finally{if(epoch===relayCallLogState.epoch){relayCallLogState.loading=false;renderRelayCallLogs();}}
}

document.querySelector('#relayCallLogForm')?.addEventListener('submit',event=>{event.preventDefault();loadRelayCallLogs(true);});
document.querySelector("#relayCallLogRows")?.addEventListener("click", async event => {
  const button = event.target.closest("[data-copy-log-id]");
  if (!button) return;
  const status = document.querySelector("#relayCallLogCopyStatus");
  try {
    await navigator.clipboard.writeText(button.dataset.copyLogId);
    status.textContent = `已${button.getAttribute("aria-label")}。`;
  } catch {
    const code = button.previousElementSibling;
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = "无法访问剪贴板，已选中完整编号，可手动复制。";
  }
});
document.querySelector('#relayCallLogMore')?.addEventListener('click',()=>loadRelayCallLogs(false));

const relayWorkbench = { page: "stations", filter: "all", query: "", providerId: "", detail: "overview", entries: new Map(), media: new Map(), mounted: [], returnFocus: null };
function dismissRelayMoreMenus(event) {
  const openMenus = [...document.querySelectorAll("details.rw-more[open]")];
  if (event.type === "pointerdown") {
    for (const menu of openMenus) if (!menu.contains(event.target)) menu.open = false;
  } else if (event.key === "Escape" && openMenus.length) {
    const menu = openMenus.find(item => item.contains(document.activeElement)) || openMenus.at(-1);
    for (const item of openMenus) item.open = false;
    event.preventDefault();
    event.stopPropagation();
    menu.querySelector("summary")?.focus();
  }
}
document.addEventListener("pointerdown", dismissRelayMoreMenus);
document.addEventListener("keydown", dismissRelayMoreMenus, true);

const relayWorkbenchTypes = [["llm", "LLM"], ["image", "图像"], ["video", "视频"], ["audio", "音频"]];
import {
  buildUpdateLogDisplayEntries
} from "./release-log-display-state.js?v=20260803-local-update-log-v1";
import { appendItemsInFrames, createTaskTablePager } from "./task-table-pager.js?v=20260813-task-pager-v1";

const TASK_BUSINESS_TIME_ZONE = "Asia/Shanghai";
const taskBusinessDateFormatter = new Intl.DateTimeFormat("en", {
  timeZone: TASK_BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

const statusText = {
  ok: "正常",
  info: "正常",
  warning: "警告",
  critical: "严重",
  unknown: "未知"
};

const cloudPermissionHints = {
  "tencent.monitor_api": {
    message: "云监控权限未开通或当前密钥无读取权限，需要补充 monitor:DescribeBaseMetrics。",
    requiredActions: ["monitor:DescribeBaseMetrics"]
  },
  "tencent.cdn_config": {
    message: "CDN 查询权限缺失，需要补充 cdn:DescribeDomainsConfig。",
    requiredActions: ["cdn:DescribeDomainsConfig"]
  },
  "tencent.cdn_data": {
    message: "CDN 流量数据查询权限缺失，需要补充 cdn:DescribeCdnData。",
    requiredActions: ["cdn:DescribeCdnData"]
  },
  "tencent.lighthouse_api": {
    message: "轻量服务器查询权限缺失，需要补充 lighthouse:DescribeInstances，并确认 LIGHTHOUSE_REGION 为真实地域。",
    requiredActions: ["lighthouse:DescribeInstances"]
  }
};

const taskStageMeta = [
  ["backlog", "任务清单"],
  ["requirements", "建立需求"],
  ["execution", "执行"],
  ["local_acceptance", "本地验收"],
  ["release", "部署上线"]
];

const taskStatusText = {
  open: "进行中",
  local_completed: "本地完成",
  completed_no_release: "已完成（无需上线）",
  ready_to_deploy: "待上线",
  deploying: "部署中",
  production_acceptance: "生产验收",
  deployed: "已上线",
  rolled_back: "已回滚",
  cancelled: "已取消"
};

const taskPriorityText = {
  urgent: "紧急",
  high: "高",
  medium: "中",
  low: "低"
};

const taskPlanStateText = {
  missing: "缺方案",
  draft: "方案草稿",
  pending_confirmation: "待确认",
  confirmed: "方案已确认",
  legacy_required: "旧任务待补",
  legacy_exempt: "历史豁免"
};

const taskClaimStatusText = {
  working: "实施中",
  testing: "测试中",
  ready_for_integration: "待集成",
  recovery_needed: "需要恢复",
  released: "已释放",
  taken_over: "已接管"
};

const modelRelayRouteLabels = Object.freeze(Object.fromEntries(MODEL_RELAY_ROUTE_DEFINITIONS.map(item => [item.routeId, item.label])));
const modelRelayModes = Object.freeze([
  ["openai", "OpenAI 兼容"], ["gemini", "Gemini 兼容"], ["async_task", "异步任务接口"],
  ["laozhang", "LaoZhang 原生"], ["apimart", "ApiMart 媒体接口"]
]);
const modelRelayRouteIds = Object.keys(modelRelayRouteLabels);
const modelRelayRouteTypes = Object.freeze(Object.fromEntries(MODEL_RELAY_ROUTE_DEFINITIONS.map(item => [item.routeId, item.modality])));
const modelRelayCapabilityLabels = Object.freeze({ llm: "LLM", image: "图像", video: "视频", audio: "音频" });
const modelRelayServiceModalityLabels = Object.freeze({ ...modelRelayCapabilityLabels, platform: "平台工具" });
const modelRelayServiceAvailabilityLabels = Object.freeze({ offered: "明确提供", conditional: "条件提供", unconfirmed: "待核实", retired: "已下线" });
const modelRelayCapabilityOperations = Object.freeze({
  llm: ["text_generation"], image: ["image_generation", "image_edit"],
  video: ["video_generation"], audio: ["speech_synthesis", "speech_recognition"]
});
const relayDiscoveryStateLabels = Object.freeze({ connected: "已接入", new: "新增", classify: "待分类", unsupported: "不支持" });
const relayDiscoveryCategoryLabels = Object.freeze({
  directory_verified: "目录已读取",
  directory_requires_review: "目录已读取，需要核对",
  manual_required: "协议未提供目录接口",
  missing_credentials: "缺少已保存密钥",
  failed: "目录读取失败"
});
const modelRelayDiscoveryCapabilityLabels = modelRelayCapabilityLabels;
const MODEL_RELAY_DISCOVERY_MAX_DOCUMENT_BYTES = 512 * 1024;

const state = {
  latestRun: null,
  openAlerts: [],
  config: null,
  history: [],
  users: [],
  invites: [],
  releases: [],
  releaseTotal: 0,
  releaseNextCursor: null,
  updateKind: "all",
  tasks: [],
  taskHistoryCursor: null,
  taskHistoryLoading: false,
  taskHistoryEpoch: 0,
  taskHistoryError: "",
  taskHistoryTotal: 0,
  taskClaims: [],
  taskBranches: [],
  taskClaimsAvailable: false,
  taskClaimServerTime: null,
  taskClaimStreamUrl: "/api/admin/task-claims/stream",
  taskClaimConnection: "connecting",
  selectedTaskClaim: null,
  selectedTaskClaimConflicts: [],
  selectedTaskBranches: [],
  projects: [],
  activeProjectKey: localStorage.getItem("admin-task-project") || "",
  taskPolicy: null,
  selectedTask: null,
  selectedTaskEvents: [],
  selectedTaskPlans: [],
  selectedTaskPlan: null,
  selectedTaskHandoffs: [],
  modelRelayProviders: [],
  modelRelayConnections: [],
  modelRelayRoutes: [],
  modelRelayAdapters: [],
  modelRelayAudit: [],
  modelRelayError: "",
  modelRelayLoadState: "loading",
  modelRelayLoaded: false,
  modelRelayDiscoveries: [],
  selectedModelRelayDiscoveryId: "",
  editingProviderId: "",
  admin: null,
  activeView: "overview",
  selectedDetailKey: null
};

let taskClaimEventSource = null;
let taskClaimRefreshTimer = null;
let taskClaimViewEpoch = 0;
const taskClaimRefreshFlights = new Map();

function taskClaimReadContext() {
  return JSON.stringify([taskClaimViewEpoch, state.taskHistoryEpoch, state.activeProjectKey]);
}
function isCurrentTaskClaimRead(context) {
  return state.activeView === "tasks" && context === taskClaimReadContext();
}

const nodes = {
  lastUpdated: document.querySelector("#lastUpdated"),
  overallStatus: document.querySelector("#overallStatus"),
  overallSummary: document.querySelector("#overallSummary"),
  openAlertCount: document.querySelector("#openAlertCount"),
  intervalText: document.querySelector("#intervalText"),
  webhookText: document.querySelector("#webhookText"),
  cloudConfigText: document.querySelector("#cloudConfigText"),
  cdnDomainText: document.querySelector("#cdnDomainText"),
  siteChecks: document.querySelector("#siteChecks"),
  cloudChecks: document.querySelector("#cloudChecks"),
  alertList: document.querySelector("#alertList"),
  detailPanel: document.querySelector("#detailPanel"),
  siteDetailPanel: document.querySelector("#siteDetailPanel"),
  siteDetailHint: document.querySelector("#siteDetailHint"),
  cloudDetailPanel: document.querySelector("#cloudDetailPanel"),
  cloudDetailHint: document.querySelector("#cloudDetailHint"),
  logDetailPanel: document.querySelector("#logDetailPanel"),
  releaseDetailPanel: document.querySelector("#releaseDetailPanel"),
  releaseList: document.querySelector("#releaseList"),
  releaseCount: document.querySelector("#releaseCount"),
  loadOlderReleases: document.querySelector("#loadOlderReleases"),
  updateKindFilter: document.querySelector("#updateKindFilter"),
  taskPolicyState: document.querySelector("#taskPolicyState"),
  taskClaimConnection: document.querySelector("#taskClaimConnection"),
  pageTitleBlock: document.querySelector("#pageTitleBlock"),
  pageTitle: document.querySelector("#pageTitle"),
  pageSubtitle: document.querySelector("#pageSubtitle"),
  taskTotal: document.querySelector("#taskTotal"),
  taskProjectList: document.querySelector("#taskProjectList"),
  allProjectCard: document.querySelector('[data-project-key=""]'),
  allProjectCount: document.querySelector("#allProjectCount"),
  activeProjectEyebrow: document.querySelector("#activeProjectEyebrow"),
  activeProjectName: document.querySelector("#activeProjectName"),
  activeProjectDescription: document.querySelector("#activeProjectDescription"),
  newProjectButton: document.querySelector("#newProjectButton"),
  editProjectButton: document.querySelector("#editProjectButton"),
  projectDialog: document.querySelector("#projectDialog"),
  projectForm: document.querySelector("#projectForm"),
  projectDialogTitle: document.querySelector("#projectDialogTitle"),
  archiveProjectButton: document.querySelector("#archiveProjectButton"),
  newTaskProjectSelect: document.querySelector("#newTaskProjectSelect"),
  taskDetailProjectSelect: document.querySelector("#taskDetailProjectSelect"),
  taskSearch: document.querySelector("#taskSearch"),
  taskNamespaceFilter: document.querySelector("#taskNamespaceFilter"),
  taskStageFilter: document.querySelector("#taskStageFilter"),
  taskPriorityFilter: document.querySelector("#taskPriorityFilter"),
  taskModuleFilter: document.querySelector("#taskModuleFilter"),
  taskOwnerFilter: document.querySelector("#taskOwnerFilter"),
  taskPlanFilter: document.querySelector("#taskPlanFilter"),
  taskResultFilter: document.querySelector("#taskResultFilter"),
  taskResetButton: document.querySelector("#taskResetButton"),
  taskCompletedCount: document.querySelector("#taskCompletedCount"),
  taskUnfinishedCount: document.querySelector("#taskUnfinishedCount"),
  taskBlockedCount: document.querySelector("#taskBlockedCount"),
  taskAnomalyCount: document.querySelector("#taskAnomalyCount"),
  taskList: document.querySelector("#taskList"),
  newTaskButton: document.querySelector("#newTaskButton"),
  newTaskDialog: document.querySelector("#newTaskDialog"),
  newTaskForm: document.querySelector("#newTaskForm"),
  taskDetailDialog: document.querySelector("#taskDetailDialog"),
  taskDetailForm: document.querySelector("#taskDetailForm"),
  taskDetailKey: document.querySelector("#taskDetailKey"),
  taskDetailTitle: document.querySelector("#taskDetailTitle"),
  taskDetailBadges: document.querySelector("#taskDetailBadges"),
  taskClaimDetail: document.querySelector("#taskClaimDetail"),
  taskClaimDetailBody: document.querySelector("#taskClaimDetailBody"),
  taskClaimDetailStatus: document.querySelector("#taskClaimDetailStatus"),
  taskClaimConflictList: document.querySelector("#taskClaimConflictList"),
  taskClaimTakeoverFields: document.querySelector("#taskClaimTakeoverFields"),
  taskClaimTakeoverReference: document.querySelector("#taskClaimTakeoverReference"),
  taskClaimTakeoverReason: document.querySelector("#taskClaimTakeoverReason"),
  taskClaimNoActiveWrites: document.querySelector("#taskClaimNoActiveWrites"),
  taskClaimReleaseButton: document.querySelector("#taskClaimReleaseButton"),
  taskClaimTakeoverButton: document.querySelector("#taskClaimTakeoverButton"),
  taskBranchDetailBody: document.querySelector("#taskBranchDetailBody"),
  taskBranchDetailStatus: document.querySelector("#taskBranchDetailStatus"),
  taskEventList: document.querySelector("#taskEventList"),
  taskRequirementSaveButton: document.querySelector("#taskRequirementSaveButton"),
  taskRequirementTransitionButton: document.querySelector("#taskRequirementTransitionButton"),
  taskHandoffTransitionButton: document.querySelector("#taskHandoffTransitionButton"),
  taskAcceptanceSaveButton: document.querySelector("#taskAcceptanceSaveButton"),
  taskAcceptanceTransitionButton: document.querySelector("#taskAcceptanceTransitionButton"),
  taskBlockButton: document.querySelector("#taskBlockButton"),
  taskCancelButton: document.querySelector("#taskCancelButton"),
  taskOperationsMenu: document.querySelector("#taskOperationsMenu"),
  taskPlanRevisionSelect: document.querySelector("#taskPlanRevisionSelect"),
  taskPlanStatus: document.querySelector("#taskPlanStatus"),
  taskNewPlanButton: document.querySelector("#taskNewPlanButton"),
  taskCopyPackageMarkdownButton: document.querySelector("#taskCopyPackageMarkdownButton"),
  taskSavePlanButton: document.querySelector("#taskSavePlanButton"),
  taskSubmitPlanButton: document.querySelector("#taskSubmitPlanButton"),
  taskConfirmPlanButton: document.querySelector("#taskConfirmPlanButton"),
  taskRecordHandoffButton: document.querySelector("#taskRecordHandoffButton"),
  taskHandoffList: document.querySelector("#taskHandoffList"),
  taskTabs: Array.from(document.querySelectorAll("[data-task-tab]")),
  taskTabPanels: Array.from(document.querySelectorAll("[data-task-tab-panel]")),
  accessDetailPanel: document.querySelector("#accessDetailPanel"),
  accountLifecyclePanel: document.querySelector('#accountLifecyclePanel'),
  accountLifecycleTitle: document.querySelector('#accountLifecycleTitle'),
  accountLifecycleEffect: document.querySelector('#accountLifecycleEffect'),
  accountLifecycleReason: document.querySelector('#accountLifecycleReason'),
  accountLifecycleApply: document.querySelector('#accountLifecycleApply'),
  accountLifecycleConsent: document.querySelector('#accountLifecycleConsent'),
  accountLifecycleResult: document.querySelector('#accountLifecycleResult'),
  accountLifecycleReconcile: document.querySelector('#accountLifecycleReconcile'),
  accountLifecycleEndTracking: document.querySelector('#accountLifecycleEndTracking'),
  accountLifecycleEventsButton: document.querySelector('#accountLifecycleEventsButton'),
  accountLifecycleEvents: document.querySelector('#accountLifecycleEvents'),
  modelRelayLlmRouteBoard: document.querySelector("#modelRelayLlmRouteBoard"),
  modelRelayImageRouteBoard: document.querySelector("#modelRelayImageRouteBoard"),
  modelRelayVideoRouteBoard: document.querySelector("#modelRelayVideoRouteBoard"),
  modelRelayAudioRouteBoard: document.querySelector("#modelRelayAudioRouteBoard"),
  modelRelayProviderList: document.querySelector("#modelRelayProviderList"),
  modelRelayCreateButton: document.querySelector("[data-model-relay-create]"),
  modelRelayAuditList: document.querySelector("#modelRelayAuditList"),
  modelRelayDiscoveryForm: document.querySelector("#modelRelayDiscoveryForm"),
  modelRelayDiscoveryList: document.querySelector("#modelRelayDiscoveryList"),
  modelRelayDiscoveryDetail: document.querySelector("#modelRelayDiscoveryDetail"),
  modelRelayDialog: document.querySelector("#modelRelayDialog"),
  modelRelayForm: document.querySelector("#modelRelayForm"),
  modelRelayDialogTitle: document.querySelector("#modelRelayDialogTitle"),
  modelRelayConnectionList: document.querySelector("[data-model-relay-connection-list]"),
  modelRelayAddConnectionButton: document.querySelector("[data-model-relay-add-connection]"),
  modelRelayServiceCatalogList: document.querySelector("[data-model-relay-service-list]"),
  modelRelayAddServiceButton: document.querySelector("[data-model-relay-add-service]"),
  runHistory: document.querySelector("#runHistory"),
  userList: document.querySelector("#userList"),
  inviteList: document.querySelector("#inviteList"),
  inviteNote: document.querySelector("#inviteNote"),
  newInviteBox: document.querySelector("#newInviteBox"),
  createInviteButton: document.querySelector("#createInviteButton"),
  refreshButton: document.querySelector("#refreshButton"),
  runButton: document.querySelector("#runButton"),
  navItems: Array.from(document.querySelectorAll("[data-view]")),
  viewPanels: Array.from(document.querySelectorAll("[data-view-panel]")),
  quickStartCard: document.querySelector("#quickStartCard")
};

const adminShell = mountAdminShell({ initialState: { view: state.activeView } });

const accountLifecycle={target:null,pending:null,busy:false,restoredActor:''};
nodes.accountLifecycleReason?.addEventListener('input',renderAccountLifecycleControls);
nodes.accountLifecycleConsent?.addEventListener('change',renderAccountLifecycleControls);
nodes.accountLifecycleApply?.addEventListener('click',applyAccountLifecycle);
nodes.accountLifecycleReconcile?.addEventListener('click',reconcileAccountLifecycle);
nodes.accountLifecycleEndTracking?.addEventListener('click',endAccountLifecycleTracking);
nodes.accountLifecycleEventsButton?.addEventListener('click',()=>loadAccountLifecycleEvents().catch(error=>{nodes.accountLifecycleResult.textContent=error.message;}));
nodes.refreshButton.addEventListener("click", () => refresh());
nodes.runButton.addEventListener("click", () => runNow());
nodes.createInviteButton.addEventListener("click", () => createInvite());
nodes.modelRelayForm?.addEventListener("submit", (event) => saveModelRelayDraft(event));
nodes.modelRelayAddConnectionButton?.addEventListener("click", () => addModelRelayConnectionEditor());
nodes.modelRelayAddServiceButton?.addEventListener("click", () => addModelRelayServiceEditor());
nodes.modelRelayCreateButton?.addEventListener("click", () => openNewModelRelayProviderDialog());
nodes.modelRelayDiscoveryForm?.addEventListener("submit", (event) => createModelRelayDiscovery(event));
nodes.modelRelayDiscoveryForm?.elements.type?.addEventListener("change", () => updateModelRelayDiscoverySourceFields());
updateModelRelayDiscoverySourceFields();
nodes.loadOlderReleases?.addEventListener("click", () => loadOlderReleases());
nodes.updateKindFilter?.addEventListener("change", () => {
  state.updateKind = nodes.updateKindFilter.value || "all";
  refreshUpdateLog();
});
nodes.newTaskButton?.addEventListener("click", () => openNewTaskDialog());
nodes.newTaskForm?.addEventListener("submit", (event) => createTask(event));
nodes.newTaskForm?.elements.namespace?.addEventListener("change", (event) => {
  const key = defaultProjectKeyForNamespace(event.target.value);
  if (state.projects.some((project) => project.projectKey === key)) {
    nodes.newTaskForm.elements.projectKey.value = key;
  }
});
nodes.newProjectButton?.addEventListener("click", () => openProjectDialog());
nodes.editProjectButton?.addEventListener("click", () => {
  const project = state.projects.find((item) => item.projectKey === state.activeProjectKey);
  if (project) openProjectDialog(project);
});
nodes.projectForm?.addEventListener("submit", (event) => saveProject(event));
nodes.archiveProjectButton?.addEventListener("click", () => archiveProject());
nodes.allProjectCard?.addEventListener("click", () => selectTaskProject(""));
nodes.taskRequirementSaveButton?.addEventListener("click", () => saveSelectedTask());
nodes.taskRequirementTransitionButton?.addEventListener("click", () => transitionSelectedTask());
nodes.taskHandoffTransitionButton?.addEventListener("click", () => transitionSelectedTask());
nodes.taskAcceptanceSaveButton?.addEventListener("click", () => saveSelectedTask());
nodes.taskAcceptanceTransitionButton?.addEventListener("click", () => transitionSelectedTask());
nodes.taskBlockButton?.addEventListener("click", () => toggleSelectedTaskBlocked());
nodes.taskCancelButton?.addEventListener("click", () => cancelSelectedTask());
nodes.taskPlanRevisionSelect?.addEventListener("change", () => selectTaskPlanRevision());
nodes.taskNewPlanButton?.addEventListener("click", () => createTaskPlanRevision());
nodes.taskCopyPackageMarkdownButton?.addEventListener("click", () => copyTaskExecutionPackage("markdown"));
nodes.taskSavePlanButton?.addEventListener("click", () => saveSelectedTaskPlan());
nodes.taskSubmitPlanButton?.addEventListener("click", () => submitSelectedTaskPlan());
nodes.taskConfirmPlanButton?.addEventListener("click", () => confirmSelectedTaskPlan());
nodes.taskRecordHandoffButton?.addEventListener("click", () => recordTaskHandoff());
nodes.taskClaimReleaseButton?.addEventListener("click", () => releaseSelectedTaskClaim());
nodes.taskClaimTakeoverButton?.addEventListener("click", () => takeoverSelectedTaskClaim());
nodes.taskTabs.forEach((button) => {
  button.addEventListener("click", () => setTaskDetailTab(button.dataset.taskTab));
});
[nodes.taskSearch, nodes.taskNamespaceFilter, nodes.taskStageFilter, nodes.taskPriorityFilter, nodes.taskModuleFilter, nodes.taskOwnerFilter, nodes.taskPlanFilter, nodes.taskResultFilter]
  .forEach((control) => {
    control?.addEventListener(control === nodes.taskSearch ? "input" : "change", () => scheduleTaskListRender());
  });
nodes.taskResetButton?.addEventListener("click", () => {
  nodes.taskSearch.value = "";
  nodes.taskNamespaceFilter.value = "";
  nodes.taskStageFilter.value = "";
  nodes.taskPriorityFilter.value = "";
  nodes.taskModuleFilter.value = "";
  nodes.taskOwnerFilter.value = "";
  nodes.taskPlanFilter.value = "";
  nodes.taskResultFilter.value = "";
  renderTaskList();
});
const adminDialogSessions = new WeakMap();
document.querySelectorAll("[data-dialog-close]").forEach((button) => {
  button.addEventListener("click", () => {
    if(button.dataset.dialogClose === "modelRelayDialog")requestRelayLegacyClose();
    else requestAdminDialogClose(document.querySelector(`#${button.dataset.dialogClose}`));
  });
});
let taskDetailRequest = null;
let taskDetailGeneration = 0;
function cancelTaskDetailRead() {
  taskDetailGeneration += 1;
  taskDetailRequest?.abort();
  taskDetailRequest = null;
}
nodes.taskDetailDialog.addEventListener("close", () => {
  if (!nodes.taskDetailDialog.open) cancelTaskDetailRead();
});
document.querySelector("#retryTaskDetail").addEventListener("click", () => {
  openTaskDetail(nodes.taskDetailDialog.dataset.taskKey);
});
const monitorShell = document.querySelector(".app-shell");
const sidebarToggle = document.querySelector(".sidebar-toggle");
const monitorSidebar = document.querySelector("#monitorSidebar");
const compactNavigation = window.matchMedia("(max-width: 960px)");
function syncNavigation() {
  const expanded = compactNavigation.matches
    ? monitorShell.classList.contains("nav-open")
    : !monitorShell.classList.contains("nav-collapsed");
  sidebarToggle.setAttribute("aria-expanded", String(expanded));
  sidebarToggle.setAttribute("aria-label", expanded ? "收起导航" : "展开导航");
  monitorSidebar.inert = compactNavigation.matches && !expanded;
  document.querySelector(".admin-nav-backdrop").hidden=!(compactNavigation.matches && expanded);
}
sidebarToggle.addEventListener("click", () => {
  monitorShell.classList.toggle(compactNavigation.matches ? "nav-open" : "nav-collapsed");
  syncNavigation();
});
compactNavigation.addEventListener("change", () => {
  monitorShell.classList.remove("nav-open");
  syncNavigation();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && monitorShell.classList.contains("nav-open")) {
    monitorShell.classList.remove("nav-open");
    syncNavigation();
    sidebarToggle.focus();
  }
});
syncNavigation();
nodes.navItems.forEach((item) => {
  item.setAttribute("title", item.querySelector("strong")?.textContent || "");
  item.setAttribute("aria-label", item.querySelector("strong")?.textContent || "");
  item.addEventListener("click", (event) => {
    event.preventDefault();
    setActiveView(item.dataset.view);
  });
});
nodes.quickStartCard?.addEventListener("click", () => setActiveView("site"));
nodes.quickStartCard?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    setActiveView("site");
  }
});
document.querySelectorAll("[data-detail-card]").forEach((card) => {
  card.addEventListener("click", () => setActiveView(card.dataset.detailCard));
  card.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setActiveView(card.dataset.detailCard);
    }
  });
});

const monitorRefreshFlights=new Map(),monitorRefreshQueued=new Map();
let monitorStarted=false;
setActiveView(initialViewFromHash(), { updateHash: false });
const initialRefresh = (async () => await refresh())();
monitorStarted=true;
connectTaskClaimStream();
initialRefresh.catch(error => showPanelMessage(nodes.detailPanel, `刷新失败：${error.message}`));
setInterval(() => {if(document.visibilityState!=="hidden")return refresh({ silent: true, includeClaims: state.taskClaimConnection !== "connected" });}, 60_000);

// Keep monitor-specific scheduling here; other consumers of the shared loader are unchanged.
async function runMonitorLoad(options) {
  options.onBusyChange?.(true);
  const critical = {};
  const deferred = {};
  const entries = [
    ...Object.entries(options.critical || {}).map(([name, load]) => ({name, load, phase: "critical"})),
    ...Object.entries(options.deferred || {}).map(([name, load]) => ({name, load, phase: "deferred"}))
  ];
  const priority = options.priority || [];
  const rank = name => { const index = priority.indexOf(name); return index < 0 ? priority.length : index; };
  entries.sort((a, b) => rank(a.name) - rank(b.name));
  const pending = entries.map(async ({name, load, phase}) => {
    try {
      const result = await load();
      if (phase === "critical") {
        critical[name] = result;
        options.onCritical?.({ [name]: result });
      }
      else {
        deferred[name] = result;
        options.onDeferred?.(name, result);
      }
    } catch (error) {
      options.onError?.(name, error, phase);
    }
  });
  try {
    await Promise.all(pending);
    return { critical, deferred };
  } finally {
    options.onBusyChange?.(false);
  }
}

async function requestMonitorJson(url, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await requestJson(url, { signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("请求超时，请点击刷新重试");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function refresh(options = {}) {
  const view=options.view||state.activeView,projectKey=options.projectKey??state.activeProjectKey,key=JSON.stringify([view,projectKey]);
  if(monitorRefreshFlights.has(key)){
    if(!options.force)return monitorRefreshFlights.get(key);
    if(!monitorRefreshQueued.has(key))monitorRefreshQueued.set(key,monitorRefreshFlights.get(key).then(()=>{
      monitorRefreshQueued.delete(key);if(state.activeView!==view||state.activeProjectKey!==projectKey)return;
      return refresh({...options,view,projectKey,force:false});
    }));return monitorRefreshQueued.get(key);
  }
  const pending=loadMonitorPanels({...options,view,projectKey}).finally(()=>{if(monitorRefreshFlights.get(key)===pending)monitorRefreshFlights.delete(key);});monitorRefreshFlights.set(key,pending);return pending;
}

async function loadMonitorPanels(options = {}) {
  const projectKey = options.projectKey??state.activeProjectKey,view=options.view||state.activeView;
  let releaseRead;
  if(view==="model-relays"){state.modelRelayLoadState = "loading";renderModelRelayLoadState();}
  const checksPanel = monitorCheckPanels()[view];
  if (checksPanel && state.activeView === view) {
    checksPanel.hint.textContent = "正在读取";
    if (!state.latestRun) showDetailState(checksPanel.detail, "正在读取巡检数据…", "loading");
  }
  const claimsRequest = options.includeClaims === false
    ? () => Promise.resolve({ items: state.taskClaims, serverTime: state.taskClaimServerTime, streamUrl: state.taskClaimStreamUrl })
    : () => requestMonitorJson("/api/admin/task-claims?status=active");
  const priorityByView = {
    "model-relays": ["modelRelays", "modelRelayDiscoveries"],
    tasks: ["tasks", "projects", "claims"], releases: ["releases"],
    users: ["users"], logs: ["monitorHistory"],
    overview: ["summary"], site: ["summary"], cloud: ["summary"], alerts: ["summary"]
  };
  const critical = {
      tasks: () => requestMonitorJson(taskListUrl("unfinished", { pageSize: 200,projectKey })),
      projects: () => requestMonitorJson("/api/admin/task-projects"),
      claims: claimsRequest
    };
  const deferred = {
      taskHistory: () => requestMonitorJson(taskListUrl("terminal", { pageSize: 50,projectKey })),
      summary: () => requestMonitorJson("/api/admin/monitor/summary"),
      monitorHistory: () => requestMonitorJson("/api/admin/monitor/history?limit=50&summaryOnly=1"),
      users: () => requestMonitorJson("/api/admin/users"),
      releases: () => { releaseRead=beginUpdateLogRead(false);return requestMonitorJson(updateLogUrl("",releaseRead.kind)); },
      branches: () => readTaskBranches(),
      modelRelays: () => requestMonitorJson("/api/admin/model-relays"),
      modelRelayDiscoveries: () => requestMonitorJson("/api/admin/model-relay-discoveries"),
      identity:()=>requestMonitorJson("/api/auth/session")
    };
  const dependencies={overview:['summary','monitorHistory'],logs:['monitorHistory'],site:['summary'],cloud:['summary'],alerts:['summary'],users:['users'],tasks:['tasks','projects','claims','taskHistory','branches'],releases:['releases'],'model-relays':['modelRelays','modelRelayDiscoveries']};
  const wanted=new Set(dependencies[view]||['summary']);if(!state.admin?.username)wanted.add('identity');
  const selected=loaders=>Object.fromEntries(Object.entries(loaders).filter(([name])=>wanted.has(name)));
  return runMonitorLoad({priority:priorityByView[view]||[],critical:selected(critical),deferred:selected(deferred),
    onBusyChange: (busy) => {if(state.activeView===view&&state.activeProjectKey===projectKey)setBusy(nodes.refreshButton,busy);},
    onError(name, error, phase) {
      if(name==="releases"){if(!isCurrentUpdateLogRead(releaseRead))return;finishUpdateLogRead(releaseRead);}
      if (name === "modelRelays") {
        state.modelRelayLoadState = "error";
        renderModelRelayLoadState();
        return;
      }
      if (name === "summary" && checksPanel && state.activeView === view) {
        checksPanel.hint.textContent = "读取失败";
        showDetailState(checksPanel.detail, "巡检数据暂时无法读取。点击顶部刷新重试。", "error");
      } else if (!options.silent) showDeferredLoadError(name, error, phase);
    },
    onCritical(results) {
      if (projectKey !== state.activeProjectKey) return;
      if (results.claims) applyTaskClaims(results.claims);
      if (results.projects) state.projects = results.projects.items || [];
      if (results.projects && state.activeProjectKey && !state.projects.some((project) => project.projectKey === state.activeProjectKey)) {
        state.activeProjectKey = "";
        localStorage.removeItem("admin-task-project");
      }
      if (results.tasks) {
        const currentKeys=new Set((results.tasks.items||[]).map(task=>task.taskKey));
        const retainedHistory = state.tasks.filter(task=>isTaskHistoryTerminal(task)&&!currentKeys.has(task.taskKey));
        state.tasks = sortTasksByCreatedAt(mergeCollaborationIntoTasks([
          ...(results.tasks.items || []),
          ...retainedHistory
        ]));
        state.taskPolicy = results.tasks.policy || state.taskPolicy;
      }
      renderTaskProjects();
      renderTaskList();
      renderTaskClaimConnection();
    },
    onDeferred(name, result) {
      if (name === "taskHistory" && projectKey !== state.activeProjectKey) return;
      applyDeferredAdminResult(name, result, {releaseRead});
    }
  });
}

function taskListUrl(completion, options = {}) {
  const params = new URLSearchParams({ completion, pageSize: String(options.pageSize || 50) });
  const projectKey=options.projectKey??state.activeProjectKey;
  if (projectKey) params.set("projectKey", projectKey);
  if (options.cursor) params.set("cursor", options.cursor);
  return `/api/admin/tasks?${params}`;
}

function showDeferredLoadError(name, error, phase) {
  if (phase === "critical") {
    showPanelMessage(nodes.detailPanel, `关键数据 ${name} 加载失败：${error.message}`);
    return;
  }
  const targets = {
    summary: nodes.detailPanel,
    monitorHistory: nodes.logDetailPanel,
    users: nodes.accessDetailPanel,
    releases: nodes.releaseDetailPanel,
    modelRelays: nodes.modelRelayProviderList,
    modelRelayDiscoveries: nodes.modelRelayDiscoveryDetail
  };
  showPanelMessage(targets[name], `${name} 暂时不可用：${error.message}`);
}

function applyDeferredAdminResult(name, result, context = {}) {
  if(name==="identity"){if(result.user?.username){state.admin ||= result.user;document.querySelector("#adminAccountName").textContent=result.user.username;}return;}
  if (name === "summary") {
    state.latestRun = result.latestRun;
    state.openAlerts = result.openAlerts || [];
    state.config = result.config || {};
    renderOverview();
  } else if (name === "monitorHistory") {
    state.history = result.items || [];
    renderHistory();
  } else if (name === "users") {
    state.admin = result.admin || null;
    state.users = result.users || [];
    state.invites = result.invites || [];
    renderUsers();
    renderInvites();
  } else if (name === "releases") {
    applyUpdateLogSnapshot(result,context.releaseRead);
  } else if (name === "taskHistory") {
    const unfinished=state.tasks.filter(task=>!isTaskHistoryTerminal(task)),unfinishedKeys=new Set(unfinished.map(task=>task.taskKey));
    const previous=state.tasks.filter(isTaskHistoryTerminal),incoming=result.items||[],oldCursor=state.taskHistoryCursor;
    const completeSnapshot=!result.nextCursor&&Number(result.total||0)<=incoming.length;
    const byKey=new Map([...(completeSnapshot?[]:previous),...incoming].filter(task=>!unfinishedKeys.has(task.taskKey)).map(task=>[task.taskKey,task]));
    state.tasks=sortTasksByCreatedAt(mergeCollaborationIntoTasks([...unfinished,...byKey.values()]));
    const keepWindow=!completeSnapshot&&(previous.length>incoming.length||state.taskHistoryLoading);
    state.taskHistoryCursor=keepWindow?oldCursor:(result.nextCursor||null);state.taskHistoryTotal=Number(result.total||0);
    if(!previous.length)state.taskHistoryError='';
    state.taskPolicy=result.policy||state.taskPolicy;renderTaskList();
  } else if (name === "branches") {
    state.taskBranches = result.items || [];
  } else if (name === "modelRelays") {
    state.modelRelayProviders = result.providers || [];
    state.modelRelayConnections = result.connections || [];
    state.modelRelayRoutes = result.routes || [];
    state.modelRelayAdapters = result.adapters || [];
    state.arkModels = result.arkModels || [];
    state.modelRelayAudit = result.audit || [];
    state.modelRelayDiagnostics = result.diagnostics || [];
    state.modelRelayError = result.error || "";
    state.modelRelayLoaded = !result.error;
    state.modelRelayLoadState = result.error ? "error" : "ready";
    renderModelRelays();
    renderModelRelayLoadState();
  } else if (name === "modelRelayDiscoveries") {
    state.modelRelayDiscoveries = result.items || [];
    if (!state.modelRelayDiscoveries.some((item) => item.id === state.selectedModelRelayDiscoveryId)) {
      state.selectedModelRelayDiscoveryId = state.modelRelayDiscoveries[0]?.id || "";
    }
    renderModelRelayDiscoveries();
  }
}

async function readTaskClaims() {
  try {
    return await requestJson("/api/admin/task-claims?status=active");
  } catch (error) {
    return {
      items: state.taskClaims,
      serverTime: state.taskClaimServerTime,
      streamUrl: state.taskClaimStreamUrl,
      unavailable: true,
      error: error.message
    };
  }
}

function applyTaskClaims(result = {}) {
  state.taskClaims = (result.items || [])
    .map((item) => item?.activeClaim || item?.claim || item)
    .filter((item) => item?.taskKey && !["released", "taken_over"].includes(item.status));
  state.taskClaimServerTime = result.serverTime || state.taskClaimServerTime;
  state.taskClaimStreamUrl = result.streamUrl || state.taskClaimStreamUrl;
  state.taskClaimsAvailable = !result.unavailable;
  if (result.unavailable) state.taskClaimConnection = "disconnected";
  if (!result.unavailable && state.taskClaimConnection !== "connected") {
    state.taskClaimConnection = "polling";
  }
}

async function readTaskBranches() {
  try {
    return await requestMonitorJson("/api/admin/task-branches?limit=1000");
  } catch {
    return { items: state.taskBranches, unavailable: true };
  }
}

function mergeCollaborationIntoTasks(tasks) {
  const claimsByTask = new Map(state.taskClaims.map((claim) => [claim.taskKey, claim]));
  const branchesByTask = new Map();
  for (const branch of state.taskBranches) {
    if (!branchesByTask.has(branch.taskKey)) branchesByTask.set(branch.taskKey, []);
    branchesByTask.get(branch.taskKey).push(branch);
  }
  return tasks.map((task) => ({
    ...task,
    branchLifecycles: branchesByTask.get(task.taskKey) || [],
    activeClaim: state.taskClaimsAvailable
      ? claimsByTask.get(task.taskKey) || null
      : task.activeClaim || claimsByTask.get(task.taskKey) || null
  }));
}

function connectTaskClaimStream() {
  if(state.activeView!=="tasks"){taskClaimEventSource?.close();taskClaimEventSource=null;clearTimeout(taskClaimRefreshTimer);return;}
  if (typeof EventSource !== "function") {
    state.taskClaimConnection = "polling";
    renderTaskClaimConnection();
    return;
  }
  taskClaimEventSource?.close();
  state.taskClaimConnection = "connecting";
  renderTaskClaimConnection();
  const streamUrl = new URL(state.taskClaimStreamUrl || "/api/admin/task-claims/stream", window.location.href);
  streamUrl.searchParams.set("status", "active");
  taskClaimEventSource = new EventSource(streamUrl.href);
  taskClaimEventSource.addEventListener("open", () => {
    state.taskClaimConnection = "connected";
    renderTaskClaimConnection();
  });
  taskClaimEventSource.addEventListener("ready", scheduleTaskClaimRefresh);
  taskClaimEventSource.addEventListener("message", scheduleTaskClaimRefresh);
  ["claim", "task-claim", "task_claim", "claim.changed", "task-claim-changed", "task_claim_changed"].forEach((eventName) => {
    taskClaimEventSource.addEventListener(eventName, scheduleTaskClaimRefresh);
  });
  taskClaimEventSource.addEventListener("error", () => {
    state.taskClaimConnection = "disconnected";
    renderTaskClaimConnection();
  });
}

function scheduleTaskClaimRefresh() {
  clearTimeout(taskClaimRefreshTimer);
  const context = taskClaimReadContext();
  taskClaimRefreshTimer = setTimeout(() => {
    if (isCurrentTaskClaimRead(context)) refreshTaskClaims();
  }, 150);
}

async function refreshTaskClaims() {
  if (state.activeView !== "tasks") return;
  const context = taskClaimReadContext(), existing = taskClaimRefreshFlights.get(context);
  if (existing) { existing.queued = true; return existing.promise; }
  const flight = { queued: false, promise: null };
  flight.promise = (async () => {
    const focusedTaskKey = document.activeElement?.closest?.("[data-task-key]")?.dataset.taskKey || "";
    const result = await readTaskClaims();
    if (!isCurrentTaskClaimRead(context)) return;
    applyTaskClaims(result);
    state.tasks = sortTasksByCreatedAt(mergeCollaborationIntoTasks(state.tasks));
    renderTaskList();
    renderTaskClaimConnection();
    if (focusedTaskKey) {
      Array.from(nodes.taskList.querySelectorAll("[data-task-key]")).find(
        (row) => row.dataset.taskKey === focusedTaskKey
      )?.querySelector(".task-title-button")?.focus();
    }
    if (state.selectedTask?.taskKey) await reloadSelectedTaskClaim(context);
  })().finally(() => {
    taskClaimRefreshFlights.delete(context);
    if (flight.queued && isCurrentTaskClaimRead(context)) return refreshTaskClaims();
  });
  taskClaimRefreshFlights.set(context, flight);
  return flight.promise;
}

function renderTaskClaimConnection() {
  if (!nodes.taskClaimConnection) return;
  const status = state.taskClaimConnection;
  const labels = {
    connected: "协作状态实时连接",
    connecting: "协作状态连接中",
    polling: "协作状态定时刷新",
    disconnected: "实时连接中断 · 60 秒轮询"
  };
  nodes.taskClaimConnection.className = `task-claim-connection is-${status}`;
  nodes.taskClaimConnection.querySelector("span").textContent = labels[status] || labels.polling;
}

async function loadOlderReleases() {
  if(!state.releaseNextCursor||updateLogMorePending)return;
  const read={epoch:updateLogReadEpoch,kind:state.updateKind},cursor=state.releaseNextCursor;
  updateLogMorePending=true;setBusy(nodes.loadOlderReleases,true);
  try{
    const page=await requestJson(updateLogUrl(cursor,read.kind));
    if(!isCurrentUpdateLogRead(read)||cursor!==state.releaseNextCursor)return;
    const existing=new Set(state.releases.map(row=>row.id));state.releases.push(...(page.items||[]).filter(row=>!existing.has(row.id)));
    state.releaseTotal=Number(page.total||state.releaseTotal);state.releaseNextCursor=page.nextCursor||null;renderReleases();
  }catch(error){if(isCurrentUpdateLogRead(read))showPanelMessage(nodes.releaseDetailPanel,`更早日志加载失败：${error.message}`);}
  finally{if(isCurrentUpdateLogRead(read)){updateLogMorePending=false;setBusy(nodes.loadOlderReleases,false);}}
}
async function refreshUpdateLog() {
  const read=beginUpdateLogRead(true);
  try{const page=await requestJson(updateLogUrl('',read.kind));applyUpdateLogSnapshot(page,read);}
  catch(error){if(isCurrentUpdateLogRead(read))showPanelMessage(nodes.releaseDetailPanel,`更新日志加载失败：${error.message}`);}
  finally{finishUpdateLogRead(read);}
}
function updateLogUrl(cursor = '',kind=state.updateKind) {
  const params=new URLSearchParams({limit:'30',kind});if(cursor)params.set('cursor',cursor);return `/api/admin/update-log?${params}`;
}

async function runNow() {
  setBusy(nodes.runButton, true);
  nodes.runButton.textContent = "巡检中...";
  try {
    const result = await requestJson("/api/admin/monitor/run", { method: "POST" });
    state.latestRun = result.run;
    await refresh({ silent: true, force: true });
    setActiveView("logs");
    showDetails(result.run, { target: nodes.detailPanel });
  } catch (error) {
    showPanelMessage(nodes.detailPanel, `手动巡检失败：${error.message}`);
  } finally {
    setBusy(nodes.runButton, false);
    nodes.runButton.textContent = "立即巡检";
  }
}

const alertActions = new Map();
const monitorCheckSelection = new WeakMap();
let selectedAlertKey = null;

function monitorCheckPanels() {
  return {
    site: { list: nodes.siteChecks, detail: nodes.siteDetailPanel, hint: nodes.siteDetailHint, label: "网站检查项", filter: /^(site|data|image|image_relay|cos|cdn)\./ },
    cloud: { list: nodes.cloudChecks, detail: nodes.cloudDetailPanel, hint: nodes.cloudDetailHint, label: "云资源检查项", filter: /^(server|tencent)\./ }
  };
}

function alertIncidentId(alert) {
  return JSON.stringify([alert.key, alert.openedAt || ""]);
}

async function acknowledgeAlert(alert) {
  const incident = alertIncidentId(alert);
  if (alert.acknowledgedAt || ["pending", "confirmed"].includes(alertActions.get(incident))) return;
  alertActions.set(incident, "pending");
  renderAlerts();
  try {
    await requestJson(`/api/admin/monitor/alerts/${encodeURIComponent(alert.key)}/ack`, { method: "POST" });
    alertActions.set(incident, "confirmed");
    renderAlerts();
    await refresh({ silent: true, force: true, view: "alerts" });
  } catch {
    if (alertActions.get(incident) === "pending") alertActions.set(incident, "failed");
    renderAlerts();
  }
}

async function createInvite() {
  setBusy(nodes.createInviteButton, true);
  try {
    const result = await requestJson("/api/admin/invites", {
      method: "POST",
      body: JSON.stringify({ note: nodes.inviteNote.value.trim() })
    });
    nodes.newInviteBox.hidden = false;
    nodes.newInviteBox.textContent = `新邀请码：${result.invite.code}`;
    nodes.inviteNote.value = "";
    await refresh({ silent: true, force: true });
  } catch (error) {
    nodes.newInviteBox.hidden = false;
    nodes.newInviteBox.textContent = `生成失败：${error.message}`;
  } finally {
    setBusy(nodes.createInviteButton, false);
  }
}

function renderOverview() {
  const run = state.latestRun;
  const status = normalizeStatus(run?.status || run?.summary?.status);
  nodes.lastUpdated.textContent = run ? `最近巡检：${formatTime(run.finishedAt)}` : "暂无巡检结果";
  nodes.overallStatus.textContent = statusText[status] || "未知";
  nodes.overallStatus.className = status;
  nodes.overallSummary.textContent = run?.summary
    ? `${run.summary.ok || 0} 正常 / ${run.summary.warning || 0} 警告 / ${run.summary.critical || 0} 严重`
    : "等待第一次自动巡检";
  nodes.openAlertCount.textContent = String(state.openAlerts.length);
  const alertStatuses = state.openAlerts.map(alert => normalizeStatus(alert.severity || alert.status));
  nodes.openAlertCount.closest(".metric-card").dataset.status = alertStatuses.includes("critical") ? "critical"
    : alertStatuses.includes("warning") ? "warning" : alertStatuses.length ? "unknown" : run ? "ok" : "unknown";
  nodes.intervalText.textContent = state.config?.intervalMs ? `${Math.round(state.config.intervalMs / 60000)} 分钟` : "-";
  nodes.webhookText.textContent = state.config?.alertWebhookConfigured ? `${state.config.alertWebhookType || "webhook"} 已配置` : "Webhook 未配置";
  nodes.cloudConfigText.textContent = state.config?.tencentCloudConfigured ? "已配置" : "未配置";
  nodes.cdnDomainText.textContent = `CDN 域名 ${state.config?.cdnMonitorDomain || "-"}`;

  const checks = run?.checks || [];
  for (const panel of Object.values(monitorCheckPanels())) {
    renderChecks(panel, checks.filter(check => panel.filter.test(check.name)), run?.finishedAt);
  }
  renderAlerts();
  renderSoybeanOverview();
  restoreSelectedCard();
}

function renderChecks({ list: container, detail, hint, label }, checks, checkedAt) {
  const selectedKey = monitorCheckSelection.get(container);
  const focusedKey = container.contains(document.activeElement) ? document.activeElement.dataset.detailKey : null;
  const selected = checks.find(check => check.name === selectedKey);
  const showCheck = check => {
    const value = enrichCheckForDisplay(check);
    hint.textContent = labelForCheck(check.name);
    renderDetailSummary(detail, [
      ["检查项", hint.textContent], ["状态", statusText[normalizeStatus(check.status)]],
      ["检查时间", checkedAt && formatTime(checkedAt)], ["检查说明", displayMessageForCheck(check)],
      ...checkMetricFields(value.details)
    ], value, check.name);
  };
  if (selected) showCheck(selected);
  else {
    monitorCheckSelection.delete(container);
    hint.textContent = checks.length ? "等待选择检查项" : "暂无检查项";
    const message = selectedKey ? "上次选择的检查项已不在最新巡检中，请选择其他检查项。"
      : checks.length ? `选择上方的${label}，查看状态、时间和指标。` : `当前巡检没有${label}。`;
    showDetailState(detail, message, "empty");
  }
  if (!checks.length) { container.innerHTML = emptyStateHtml("暂无检查项"); return; }
  container.replaceChildren(...checks.map((check) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "check-card";
    card.dataset.detailKey = check.name;
    card.classList.toggle("selected-card", check.name === selectedKey);
    card.setAttribute("aria-controls", detail.id);
    card.setAttribute("aria-pressed", String(check.name === selectedKey));
    const status = normalizeStatus(check.status);
    card.innerHTML = `
      <div class="check-title">
        <span>${escapeHtml(labelForCheck(check.name))}</span>
        ${statusBadgeHtml(status, statusText[status] || "未知")}
      </div>
      <p>${escapeHtml(displayMessageForCheck(check))}</p>
    `;
    card.addEventListener("click", () => {
      monitorCheckSelection.set(container, check.name);
      container.querySelectorAll(".check-card").forEach(item => {
        item.classList.toggle("selected-card", item === card);
        item.setAttribute("aria-pressed", String(item === card));
      });
      showCheck(check);
      detail.scrollIntoView({ block: "nearest" });
    });
    return card;
  }));
  if (focusedKey) container.querySelector(`[data-detail-key="${cssEscape(focusedKey)}"]`)?.focus({ preventScroll: true });
}

function renderAlerts() {
  const currentIncidents = new Set(state.openAlerts.map(alertIncidentId));
  for (const [id, action] of alertActions) {
    if (!currentIncidents.has(id) && action !== "pending") alertActions.delete(id);
  }
  const focus = document.activeElement;
  const focusedKey = nodes.alertList.contains(focus) ? focus.closest("[data-detail-key]")?.dataset.detailKey : null;
  if (!state.openAlerts.length) {
    nodes.alertList.innerHTML = emptyStateHtml("当前没有打开中的告警");
    selectedAlertKey = null;
    showDetailState(nodes.detailPanel, "当前没有打开中的告警。", "empty");
    return;
  }
  nodes.alertList.replaceChildren(...state.openAlerts.map((alert) => {
    const row = document.createElement("div");
    row.className = "list-row";
    row.dataset.detailKey = alert.key;
    row.classList.toggle("selected-card", alert.key === selectedAlertKey);
    const action = alertActions.get(alertIncidentId(alert));
    const confirmed = Boolean(alert.acknowledgedAt) || action === "confirmed";
    const pending = action === "pending";
    const failure = action === "failed" && !confirmed;
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(labelForCheck(alert.name || alert.key))}</strong>
        <span>${escapeHtml(displayMessageForCheck(alert))}</span>
        <span>${escapeHtml(formatTime(alert.lastSeenAt))}</span>
        <p class="admin-alert-feedback" role="status" data-tone="${failure ? "error" : confirmed ? "success" : "neutral"}">${failure ? "未能确认告警，请刷新状态后重试。" : confirmed ? "已确认，告警仍处于打开状态。" : pending ? "正在确认告警…" : ""}</p>
      </div>
      <div class="row-actions"><button type="button" data-alert-details aria-controls="detailPanel" aria-expanded="${alert.key === selectedAlertKey}">查看告警详情</button><button type="button" data-alert-ack aria-disabled="${confirmed || pending}">${confirmed ? "已确认" : pending ? "确认中…" : "确认告警"}</button></div>
    `;
    const openDetails = () => {
      selectDetailCard(row);
      selectedAlertKey = alert.key;
      nodes.alertList.querySelectorAll("[data-alert-details]").forEach(button => {
        button.setAttribute("aria-expanded", String(row.contains(button)));
      });
      renderAlertDetail(alert);
      nodes.detailPanel.scrollIntoView({ block: "nearest" });
    };
    row.querySelector("[data-alert-details]").addEventListener("click", openDetails);
    const acknowledge = row.querySelector("[data-alert-ack]");
    acknowledge.addEventListener("click", () => acknowledgeAlert(alert));
    row.addEventListener("click", event => {
      if (!event.target.closest("button")) openDetails();
    });
    return row;
  }));
  if (focusedKey) {
    const selector = focus.matches("[data-alert-ack]") ? "[data-alert-ack]" : "[data-alert-details]";
    nodes.alertList.querySelector(`[data-detail-key="${cssEscape(focusedKey)}"] ${selector}`)?.focus({ preventScroll: true });
  }
  const selected = state.openAlerts.find(alert => alert.key === selectedAlertKey);
  if (selected) renderAlertDetail(selected);
  else {
    const message = selectedAlertKey ? "这条告警已不在打开列表中，请选择其他告警或查看巡检日志。" : "选择一条告警以查看异常和巡检信息。";
    selectedAlertKey = null;
    showDetailState(nodes.detailPanel, message, "empty");
  }
}

function renderAlertDetail(alert) {
  const name = alert.name || alert.key;
  const severity = normalizeStatus(alert.severity || alert.status);
  const confirmed = Boolean(alert.acknowledgedAt) || alertActions.get(alertIncidentId(alert)) === "confirmed";
  const checks = state.latestRun?.checks;
  const latestRun = Array.isArray(checks) && checks.some(check => check.name === name) ? state.latestRun : null;
  const detail = enrichCheckForDisplay(alert);
  const summary = renderDetailSummary(nodes.detailPanel, [
    ["检查项", labelForCheck(name)],
    ["严重程度", statusText[severity]],
    ["告警状态", "打开"],
    ["确认状态", confirmed ? "已确认" : "待确认"],
    ["异常说明", displayMessageForCheck(alert)],
    ["首次发现", alert.openedAt && formatTime(alert.openedAt)],
    ["最后发现", alert.lastSeenAt && formatTime(alert.lastSeenAt)],
    ["确认时间", alert.acknowledgedAt && formatTime(alert.acknowledgedAt)],
    ...checkMetricFields(detail.details)
  ], detail, alertIncidentId(alert));
  if (latestRun) {
    const link = document.createElement("button");
    link.type = "button";
    link.textContent = "查看含此检查项的最新巡检";
    link.addEventListener("click", () => {
      setActiveView("logs");
      showDetails(latestRun, { target: nodes.logDetailPanel });
    });
    summary.after(link);
  }
}

const inviteStatusLabels = { open: "未使用", used: "已使用", revoked: "已撤销" };
let selectedInviteDetail = null;

function renderUsers() {
  document.querySelector('#adminAccountName').textContent=state.admin?.username||'管理员';
  restoreAccountLifecycleTracking();
  const rows = [
    ...(state.admin ? [{ ...state.admin, status: "active", createdAt: "-", lastLoginAt: "-", source: "env" }] : []),
    ...state.users
  ];
  if (!rows.length) {
    nodes.userList.innerHTML = emptyStateHtml("暂无用户");
    return;
  }
  const table=document.createElement("table");table.className="admin-user-table";
  table.innerHTML='<thead><tr><th>用户名</th><th>角色</th><th>状态</th><th>来源</th><th>创建时间</th><th>最近登录</th><th>操作</th></tr></thead><tbody></tbody>';
  table.querySelector("tbody").replaceChildren(...rows.map(user=>{
    const row=document.createElement("tr");row.dataset.detailKey=`user:${user.username}`;
    row.innerHTML=`<td><strong>${escapeHtml(user.username)}</strong></td><td><span class="badge ${user.role==='admin'?'critical':'ok'}">${escapeHtml(user.role)}</span></td><td>${escapeHtml(user.status||'active')}</td><td>${escapeHtml(user.source||'invite')}</td><td>${escapeHtml(formatTime(user.createdAt))}</td><td>${escapeHtml(formatTime(user.lastLoginAt))}</td><td><button type="button">查看详情</button></td>`;
    row.addEventListener("click",()=>{selectedInviteDetail=null;selectDetailCard(row);showDetails(user,{target:nodes.accessDetailPanel});selectAccountLifecycleTarget('user',user);});
    return row;
  }));
  nodes.userList.replaceChildren(table);
}

function renderInvites() {
  if (selectedInviteDetail !== null) {
    const selected = state.invites.find(invite => invite.id === selectedInviteDetail);
    if (selected) {
      renderInviteDetail(selected);
      const target = accountLifecycle.target;
      if (!accountLifecycle.pending && target?.kind === "invite" && target.entity.id === selected.id
          && target.entity.lifecycleVersion !== selected.lifecycleVersion) selectAccountLifecycleTarget("invite", selected);
    } else {
      selectedInviteDetail = null;
      showDetailState(nodes.accessDetailPanel, "所选邀请码已不在最新列表中。", "empty");
      if (accountLifecycle.target?.kind === "invite" && !accountLifecycle.pending) {
        accountLifecycle.target = null;
        nodes.accountLifecyclePanel.hidden = true;
        renderAccountLifecycleControls();
      }
    }
  }
  if (!state.invites.length) {
    nodes.inviteList.innerHTML = emptyStateHtml("暂无邀请码");
    return;
  }
  nodes.inviteList.replaceChildren(...state.invites.map((invite) => {
    const row = document.createElement("div");
    row.className = "list-row";
    row.dataset.detailKey = `invite:${invite.id || invite.codePreview}`;
    row.classList.toggle("selected-card", selectedInviteDetail === invite.id);
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(invite.codePreview || "-")} <span class="badge ${invite.status === "open" ? "ok" : "unknown"}">${escapeHtml(inviteStatusLabels[invite.status] || "未知状态")}</span></strong>
        <span>备注：${escapeHtml(invite.note || "-")}</span>
        <span>创建：${escapeHtml(formatTime(invite.createdAt))} / 使用人：${escapeHtml(invite.usedBy || "-")}</span>
      </div>
      <button type="button" data-invite-details>查看邀请码详情</button>
    `;
    const openDetails = () => {
      selectDetailCard(row);
      selectedInviteDetail = invite.id;
      renderInviteDetail(invite);
      selectAccountLifecycleTarget('invite',invite);
    };
    row.querySelector("[data-invite-details]").addEventListener("click", openDetails);
    row.addEventListener("click", event => {
      if (!event.target.closest("button")) openDetails();
    });
    return row;
  }));
}

function renderInviteDetail(invite) {
  const revokeHint = {
    open: "未使用时可撤销",
    used: "已使用的邀请码不可撤销",
    revoked: "已撤销，无需再次操作"
  };
  renderDetailSummary(nodes.accessDetailPanel, [
    ["邀请码", invite.codePreview],
    ["状态", inviteStatusLabels[invite.status] || "未知状态"],
    ["兑换规则", "仅可兑换一次"],
    ["创建时间", invite.createdAt && formatTime(invite.createdAt)],
    ["创建人", invite.createdBy],
    ["使用人", invite.usedBy],
    ["使用时间", invite.usedAt && formatTime(invite.usedAt)],
    ["撤销时间", invite.revokedAt && formatTime(invite.revokedAt)],
    ["撤销条件", revokeHint[invite.status] || "状态待核对"],
    ["备注", invite.note]
  ]);
}

function lifecycleStorageKey(){return 'hmm-account-lifecycle:'+String(state.admin?.username||'');}
function restoreAccountLifecycleTracking(){
  if(!nodes.accountLifecyclePanel||!state.admin?.username||accountLifecycle.restoredActor===state.admin.username)return;
  accountLifecycle.restoredActor=state.admin.username;
  try{const pending=JSON.parse(sessionStorage.getItem(lifecycleStorageKey())||'null');if(pending&&/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(pending.operationId)&&/^[a-f0-9]{64}$/.test(pending.requestSha256)){accountLifecycle.pending=pending;nodes.accountLifecyclePanel.hidden=false;nodes.accountLifecycleResult.textContent='有待核对的原操作。请先核对结果，不会自动重新发送。';}}
  catch{try{sessionStorage.removeItem(lifecycleStorageKey());}catch{ /* Storage access must not break the account list. */ }}
  renderAccountLifecycleControls();
}
function selectAccountLifecycleTarget(kind,entity){
  if(!nodes.accountLifecyclePanel)return;nodes.accountLifecyclePanel.hidden=false;
  if(accountLifecycle.pending){nodes.accountLifecycleResult.textContent='请先核对原操作；结束本机跟踪不会取消服务器操作。';return;}
  accountLifecycle.target={kind,entity};nodes.accountLifecycleReason.value='';nodes.accountLifecycleConsent.checked=false;nodes.accountLifecycleResult.textContent='';
  const user=kind==='user',eligible=/^[a-f0-9]{64}$/.test(entity.lifecycleVersion||'')&&(user?entity.role==='user'&&['active','disabled'].includes(entity.status):entity.status==='open');
  accountLifecycle.target.eligible=eligible;
  nodes.accountLifecycleTitle.textContent=user?`账号：${entity.username}`:`邀请码：${entity.codePreview}`;
  nodes.accountLifecycleApply.textContent=user?(entity.status==='active'?'停用账号':'恢复账号'):'撤销邀请码';
  nodes.accountLifecycleEffect.textContent=!eligible?(user?'这里只管理普通账号；站点管理员不支持在此停用。':'只有尚未使用的邀请码可以撤销。'):user?(entity.status==='active'?'停用后不能登录，现有会话和项目访问密钥失效。作品、团队关系与记录保留。':'恢复后需要重新登录并重新签发项目访问密钥；旧会话和旧密钥不会恢复有效。'):'撤销后此邀请码不能注册新账号；使用记录和已有账号保留。';
  renderAccountLifecycleControls();
}
function renderAccountLifecycleControls(){
  if(!nodes.accountLifecyclePanel)return;const pending=Boolean(accountLifecycle.pending),busy=accountLifecycle.busy;
  nodes.accountLifecycleApply.disabled=busy||pending||!accountLifecycle.target?.eligible||!nodes.accountLifecycleConsent.checked||!nodes.accountLifecycleReason.value.trim();
  nodes.accountLifecycleConsent.disabled=busy||pending;nodes.accountLifecycleReason.disabled=busy||pending;
  nodes.accountLifecycleReconcile.hidden=!pending;nodes.accountLifecycleEndTracking.hidden=!pending;nodes.accountLifecycleReconcile.disabled=busy;nodes.accountLifecycleEndTracking.disabled=busy;
}
function clearAccountLifecyclePending(){sessionStorage.removeItem(lifecycleStorageKey());accountLifecycle.pending=null;}
async function completeAccountLifecycle(receipt){
  const pending=accountLifecycle.pending;if(!pending||receipt.operationId!==pending.operationId||receipt.requestSha256!==pending.requestSha256)throw Error('原操作回执不匹配，请继续核对');
  clearAccountLifecyclePending();accountLifecycle.target=null;nodes.accountLifecycleConsent.checked=false;nodes.accountLifecycleReason.value='';nodes.accountLifecycleResult.textContent='已取得原操作回执；请在最新列表核对当前状态。';
  if (receipt.action === "invite.revoke" && receipt.after) {
    selectedInviteDetail = receipt.after.id;
    renderInviteDetail(receipt.after);
  } else {
    selectedInviteDetail = null;
    showDetails(receipt, { target: nodes.accessDetailPanel });
  }
  try{const panels=await refresh({silent:true,force:true,view:"users"});if(!panels?.deferred?.users)throw Error('账号列表刷新未完成');await loadAccountLifecycleEvents();}
  catch{nodes.accountLifecycleResult.textContent='原操作已完成，刷新列表失败，请手动刷新后核对当前状态。';}
}
async function applyAccountLifecycle(){
  if(nodes.accountLifecycleApply.disabled||accountLifecycle.busy||accountLifecycle.pending)return;
  const {kind,entity}=accountLifecycle.target,body={action:kind==='user'?'user.status':'invite.revoke',...(kind==='user'?{username:entity.username,status:entity.status==='active'?'disabled':'active'}:{inviteId:entity.id}),expectedVersion:entity.lifecycleVersion,reason:nodes.accountLifecycleReason.value.trim(),operationId:'account-'+crypto.randomUUID()};
  accountLifecycle.busy=true;renderAccountLifecycleControls();nodes.accountLifecycleResult.textContent='正在执行…';
  try{
    const canonical={action:body.action,targetId:kind==='user'?entity.username:entity.id,status:body.status||'revoked',expectedVersion:body.expectedVersion,reason:body.reason};
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(canonical))),requestSha256=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    const pending={operationId:body.operationId,requestSha256};
    try{sessionStorage.setItem(lifecycleStorageKey(),JSON.stringify(pending));}catch{throw Object.assign(Error('无法保存操作编号，请允许本页存储后再试'),{notSent:true});}
    accountLifecycle.pending=pending;
    const result=await requestJson('/api/admin/account-lifecycle/commands',{method:'POST',body:JSON.stringify(body)});await completeAccountLifecycle(result.receipt);
  }catch(error){
    if(accountLifecycle.pending)try{const result=await requestJson('/api/admin/account-lifecycle/commands/'+encodeURIComponent(accountLifecycle.pending.operationId));await completeAccountLifecycle(result.receipt);return;}
    catch{if(error.status>=400&&error.status<500&&![408,429].includes(error.status)){clearAccountLifecyclePending();accountLifecycle.target=null;nodes.accountLifecycleConsent.checked=false;nodes.accountLifecycleResult.textContent=error.message+'；请在列表中重新选择并核对最新状态。';}else nodes.accountLifecycleResult.textContent='结果未核实，原操作编号已保留。请核对原操作结果，不会自动重试。';}
    else nodes.accountLifecycleResult.textContent=error.message;
  }finally{accountLifecycle.busy=false;renderAccountLifecycleControls();}
}
async function reconcileAccountLifecycle(){
  if(!accountLifecycle.pending||accountLifecycle.busy)return;accountLifecycle.busy=true;renderAccountLifecycleControls();
  try{const result=await requestJson('/api/admin/account-lifecycle/commands/'+encodeURIComponent(accountLifecycle.pending.operationId));await completeAccountLifecycle(result.receipt);}
  catch(error){nodes.accountLifecycleResult.textContent=error.status===404?'原操作尚无回执，请稍后核对。不会自动重试或取消服务器操作。':error.message;}
  finally{accountLifecycle.busy=false;renderAccountLifecycleControls();}
}
function endAccountLifecycleTracking(){
  if(!accountLifecycle.pending||accountLifecycle.busy)return;const id=accountLifecycle.pending.operationId;clearAccountLifecyclePending();accountLifecycle.target=null;nodes.accountLifecycleConsent.checked=false;nodes.accountLifecycleResult.textContent=`已结束本机跟踪（${id}）；服务器操作可能仍会完成。请刷新列表核对，不会重试原操作。`;renderAccountLifecycleControls();
}
async function loadAccountLifecycleEvents(){
  const result=await requestJson('/api/admin/account-lifecycle/events?limit=30');
  nodes.accountLifecycleEvents.replaceChildren(...result.records.map(receipt=>{const row=document.createElement('button');row.type='button';row.className='list-row';row.textContent=`${formatTime(receipt.createdAt)} · ${receipt.actor} · ${receipt.action} · ${receipt.targetId}`;row.addEventListener('click',()=>showDetails(receipt,{target:nodes.accessDetailPanel}));return row;}));
}

function updateModelRelayDiscoverySourceFields() {
  if (!nodes.modelRelayDiscoveryForm) return;
  const type = nodes.modelRelayDiscoveryForm.elements.type.value;
  for (const field of nodes.modelRelayDiscoveryForm.querySelectorAll("[data-discovery-source]")) {
    field.hidden = field.dataset.discoverySource !== type;
  }
}

function selectedModelRelayDiscovery() {
  return state.modelRelayDiscoveries.find((item) => item.id === state.selectedModelRelayDiscoveryId) || null;
}

function modelRelayDiscoveryEvidence(channel) {
  return [
    ...(channel.evidence || []),
    ...(channel.endpoints || []).flatMap((endpoint) => endpoint.evidence || []),
    ...(channel.models || []).flatMap((model) => model.evidence || [])
  ].slice(0, 20);
}

function renderModelRelayDiscoveries() {
  if (!nodes.modelRelayDiscoveryList || !nodes.modelRelayDiscoveryDetail) return;
  if (!state.modelRelayDiscoveries.length) {
    nodes.modelRelayDiscoveryList.innerHTML = emptyStateHtml("尚无识别草稿。");
    nodes.modelRelayDiscoveryDetail.innerHTML = emptyStateHtml("粘贴网站、Markdown 或上传 .md 文件开始识别。");
    return;
  }
  nodes.modelRelayDiscoveryList.replaceChildren(...state.modelRelayDiscoveries.map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `model-relay-discovery-item${item.id === state.selectedModelRelayDiscoveryId ? " active" : ""}`;
    button.innerHTML = `<strong>${escapeHtml(item.discovery?.supplier?.displayName || item.supplierId || "未知供应商")}</strong><span>修订 ${escapeHtml(String(item.revision))} · ${escapeHtml(item.status || "draft")}</span><small>${escapeHtml((item.documentSha256 || "").slice(0, 12))}</small>`;
    button.addEventListener("click", () => {
      state.selectedModelRelayDiscoveryId = item.id;
      renderModelRelayDiscoveries();
    });
    return button;
  }));
  const item = selectedModelRelayDiscovery();
  if (!item) return;
  const discovery = item.discovery || {};
  const warnings = [...(discovery.warnings || []), ...(discovery.issues || [])];
  const diffText = item.appliedDiscoveryRevision == null
    ? "尚未应用；现有用途路由保持不变"
    : item.appliedDiscoveryRevision === item.revision
      ? `当前草稿修订 ${item.revision} 已应用到能力通道；用途路由未自动切换`
      : `草稿修订 ${item.revision} 与已应用修订 ${item.appliedDiscoveryRevision} 存在差异`;
  const channels = (discovery.channels || []).map((channel) => {
    const evidence = modelRelayDiscoveryEvidence(channel);
    return `<article class="model-relay-discovery-channel ${channel.canApply ? "ready" : "blocked"}">
      <header><strong>${escapeHtml(modelRelayDiscoveryCapabilityLabels[channel.capabilityType] || channel.capabilityType)}</strong><span class="badge ${channel.canApply ? "ok" : "error"}">${channel.canApply ? "可应用" : "已阻止"}</span></header>
      <dl><div><dt>供应商</dt><dd>${escapeHtml(discovery.supplier?.displayName || item.supplierId)}</dd></div><div><dt>协议</dt><dd>${escapeHtml(channel.protocolFamily || "unknown")}</dd></div><div><dt>运行适配器</dt><dd>${escapeHtml(channel.adapterId || "unknown")}</dd></div><div><dt>置信度</dt><dd>${escapeHtml(`${Math.round(Number(channel.confidence || 0) * 100)}%`)}</dd></div><div><dt>Base URL</dt><dd><code>${escapeHtml(channel.baseUrl || "-")}</code></dd></div><div><dt>模型</dt><dd>${escapeHtml((channel.models || []).map((model) => model.id).join("、") || "未知")}</dd></div></dl>
      <details><summary>规格与字段映射</summary><pre>${escapeHtml(JSON.stringify({ specifications: channel.specifications || {}, fieldMappings: channel.fieldMappings || [] }, null, 2))}</pre></details>
      <details><summary>原文依据（${evidence.length}）</summary><ul>${evidence.map((entry) => `<li><strong>${escapeHtml(entry.field || "字段")}</strong><q>${escapeHtml(entry.quote || "")}</q><small>${escapeHtml(entry.sourceLocation || "")}</small></li>`).join("") || "<li>无原文依据</li>"}</ul></details>
      ${(channel.issues || []).length ? `<p class="model-relay-discovery-warning">阻止原因：${escapeHtml(channel.issues.join("、"))}</p>` : ""}
    </article>`;
  }).join("");
  nodes.modelRelayDiscoveryDetail.innerHTML = `
    <div class="model-relay-discovery-summary"><div><strong>${escapeHtml(discovery.supplier?.displayName || item.supplierId)}</strong><span>供应商身份 ${escapeHtml(discovery.supplier?.supplierId || item.supplierId)} · 文档 SHA ${escapeHtml((item.documentSha256 || "").slice(0, 16))}</span></div><span class="badge ${item.canApply ? "ok" : "error"}">${item.canApply ? "验证通过" : "禁止应用"}</span></div>
    <p class="model-relay-discovery-diff"><strong>差异：</strong>${escapeHtml(diffText)}</p>
    ${warnings.length ? `<div class="model-relay-discovery-warning"><strong>警告：</strong>${escapeHtml(warnings.join("；"))}</div>` : ""}
    <div class="model-relay-discovery-channels">${channels || `<div class="empty-state">没有可审阅的能力通道。</div>`}</div>
    <div class="model-relay-discovery-actions">
      <label>API Key（仅本次探测/应用使用，不回填）<input data-discovery-api-key type="password" autocomplete="new-password"></label>
      <div><button type="button" data-action="catalog-draft">填入服务目录草稿</button><button type="button" data-action="reparse">重新解析</button><button type="button" data-action="probe">非付费探测</button><button class="primary" type="button" data-action="apply" ${item.canApply ? "" : "disabled"}>应用能力通道</button><button type="button" data-action="rollback" ${item.applicationRevision ? "" : "disabled"}>追加式回滚</button></div>
    </div>`;
  nodes.modelRelayDiscoveryDetail.querySelector('[data-action="reparse"]')?.addEventListener("click", () => reparseModelRelayDiscovery(item));
  nodes.modelRelayDiscoveryDetail.querySelector('[data-action="catalog-draft"]')?.addEventListener("click", () => openModelRelayCatalogDraft(item));
  nodes.modelRelayDiscoveryDetail.querySelector('[data-action="probe"]')?.addEventListener("click", () => probeModelRelayDiscovery(item));
  nodes.modelRelayDiscoveryDetail.querySelector('[data-action="apply"]')?.addEventListener("click", () => applyModelRelayDiscovery(item));
  nodes.modelRelayDiscoveryDetail.querySelector('[data-action="rollback"]')?.addEventListener("click", () => rollbackModelRelayDiscovery(item));
}

async function createModelRelayDiscovery(event) {
  event.preventDefault();
  const form = nodes.modelRelayDiscoveryForm;
  const type = form.elements.type.value;
  let source;
  if (type === "url") source = { type, url: form.elements.url.value.trim() };
  else if (type === "markdown") {
    const content = form.elements.content.value;
    if (new TextEncoder().encode(content).byteLength > MODEL_RELAY_DISCOVERY_MAX_DOCUMENT_BYTES) return showAdminNotice("Markdown 文档不能超过 512 KiB");
    source = { type, content };
  }
  else {
    const file = form.elements.documentFile.files?.[0];
    if (!file || !/\.md$/i.test(file.name)) return showAdminNotice("请选择 .md 文件");
    if (file.size > MODEL_RELAY_DISCOVERY_MAX_DOCUMENT_BYTES) return showAdminNotice(".md 文件不能超过 512 KiB");
    const content = await file.text();
    if (new TextEncoder().encode(content).byteLength > MODEL_RELAY_DISCOVERY_MAX_DOCUMENT_BYTES) return showAdminNotice(".md 文件不能超过 512 KiB");
    source = { type: "md_file", filename: file.name, mimeType: file.type || "text/markdown", content };
  }
  const submit = form.querySelector('[type="submit"]');
  setBusy(submit, true);
  try {
    const result = await requestJson("/api/admin/model-relay-discoveries", { method: "POST", body: JSON.stringify({ source }) });
    state.selectedModelRelayDiscoveryId = result.discovery?.id || "";
    await reloadModelRelayDiscoveries();
  } catch (error) { showAdminNotice(`文档识别失败：${error.message}`); }
  finally { setBusy(submit, false); }
}

async function reloadModelRelayDiscoveries() {
  const result = await requestJson("/api/admin/model-relay-discoveries");
  state.modelRelayDiscoveries = result.items || [];
  if (!state.modelRelayDiscoveries.some((item) => item.id === state.selectedModelRelayDiscoveryId)) state.selectedModelRelayDiscoveryId = state.modelRelayDiscoveries[0]?.id || "";
  renderModelRelayDiscoveries();
}

async function reparseModelRelayDiscovery(item) {
  try {
    await requestJson(`/api/admin/model-relay-discoveries/${encodeURIComponent(item.id)}/reparse`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(item.revision) }) });
    await reloadModelRelayDiscoveries();
  } catch (error) { showAdminNotice(`重新解析失败：${error.message}`); }
}

async function probeModelRelayDiscovery(item) {
  const input = nodes.modelRelayDiscoveryDetail.querySelector("[data-discovery-api-key]");
  const apiKey = input?.value || "";
  try {
    await requestJson(`/api/admin/model-relay-discoveries/${encodeURIComponent(item.id)}/probe`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(item.revision), apiKey }) });
    if (input) input.value = "";
    await reloadModelRelayDiscoveries();
  } catch (error) { if (input) input.value = ""; showAdminNotice(`非付费探测失败：${error.message}`); }
}

async function applyModelRelayDiscovery(item) {
  if (!confirm("应用该识别草稿到供应商能力通道？现有 LLM/图片用途路由不会自动切换。")) return;
  const input = nodes.modelRelayDiscoveryDetail.querySelector("[data-discovery-api-key]");
  const apiKey = input?.value || "";
  try {
    await requestJson(`/api/admin/model-relay-discoveries/${encodeURIComponent(item.id)}/apply`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(item.revision), apiKey }) });
    if (input) input.value = "";
    await reloadModelRelayDiscoveries();
  } catch (error) { if (input) input.value = ""; showAdminNotice(`能力通道应用失败：${error.message}`); }
}

async function rollbackModelRelayDiscovery(item) {
  const raw = prompt("输入要恢复的发现修订号（将追加新应用记录，不删除历史）", String(item.appliedDiscoveryRevision || item.revision));
  if (raw == null || !confirm(`确认追加式回滚到发现修订 ${raw}？现有用途路由仍不会自动切换。`)) return;
  try {
    await requestJson(`/api/admin/model-relay-discoveries/${encodeURIComponent(item.id)}/rollback`, { method: "POST", body: JSON.stringify({ targetRevision: Number(raw) }) });
    await reloadModelRelayDiscoveries();
  } catch (error) { showAdminNotice(`追加式回滚失败：${error.message}`); }
}

function modelRelayConnectionById(id) {
  return state.modelRelayConnections.find((connection) => String(connection.id || connection.connectionId) === String(id)) || null;
}

function modelRelayProviderById(id) {
  return state.modelRelayProviders.find((provider) => String(provider.id || provider.providerId) === String(id)) || null;
}

function modelRelayConnectionLabel(id) {
  const connection = modelRelayConnectionById(id);
  if (!connection) return "未配置";
  const provider = modelRelayProviderById(connection.providerId);
  return `${provider?.displayName || connection.providerId || "中转站"} / ${connection.displayName || connection.connectionId}`;
}

function modelRelayLegacyRouteModel(connection, routeId) {
  const model = connection?.modelMap?.[routeId] || "";
  if (!modelRelayRouteDefinition(routeId)?.legacy) return "";
  if (!model || !connection.modelCatalogAuthoritative) return model;
  const operation = modelRelayRouteOperation(routeId);
  return (connection.models || []).some((item) => item.upstreamModel === model
    && modelRelayModelSupportsRoute(item, routeId)) ? model : "";
}

function modelRelayConnectionSupports(connection, routeId) {
  if (!connection || connection.enabled === false || !connection.apiKeyConfigured) return false;
  const operation = modelRelayRouteOperation(routeId);
  const models = (connection.models || []).filter(model => modelRelayModelSupportsRoute(model, routeId));
  if (models.length) return true;
  if (connection.modelCatalogAuthoritative || !modelRelayRouteDefinition(routeId)?.legacy) return false;
  return Boolean(connection.modelMap?.[routeId] && connection.supportedRouteIds?.includes(routeId));
}

function modelRelayAvailableModels(routeId) {
  const operation = modelRelayRouteOperation(routeId);
  return state.modelRelayConnections.flatMap((connection) => {
    const provider = modelRelayProviderById(connection.providerId);
    if (!(provider?.appliedEnabled !== false && provider?.state !== "archived" && !provider?.archivedAt && provider?.appliedRevision
      && connection.providerRevision === provider.appliedRevision
      && modelRelayConnectionSupports(connection, routeId))) return [];
    const models = (connection.models || []).filter(model => modelRelayModelSupportsRoute(model, routeId)
      && modelRelayImageRouteMatches(connection, routeId, model.upstreamModel)
      && modelRelayArkRouteMatches(connection, routeId, model.upstreamModel) && !modelRelayProtocolIssue(connection, model));
    if (models.length) return models.map((model) => ({ connection, model: model.upstreamModel }));
    if (connection.modelCatalogAuthoritative || !modelRelayRouteDefinition(routeId)?.legacy) return [];
    const legacyModel = connection.modelMap?.[routeId];
    return legacyModel && modelRelayArkRouteMatches(connection, routeId, legacyModel) ? [{ connection, model: legacyModel }] : [];
  });
}

function modelRelayProtocolIssue(connection, model) {
  if (model.modality === "image" && (model.adapterId || connection.compatibilityMode) !== connection.compatibilityMode) return "模型协议与接入点不兼容";
  return banana21ConnectionIssue(connection, model.upstreamModel);
}

function relayReferenceOperationSuggestion(model, detected, compatibilityMode) {
  if (compatibilityMode !== "apimart" || (model?.adapterId || compatibilityMode) !== "apimart"
      || model?.modality !== "image" || detected?.modality !== "image"
      || model.upstreamModel !== detected.upstreamModel || detected.source !== "apimart_documented_image_profile"
      || !detected.operations?.includes("image_edit") || model.operations?.includes("image_edit")) return [];
  return ["image_edit"];
}

function applyRelayReferenceOperationSuggestion(model, detected, compatibilityMode) {
  const missing = relayReferenceOperationSuggestion(model, detected, compatibilityMode);
  return missing.length ? { ...model, operations: [...(model.operations || []), ...missing] } : model;
}

function relayReferenceCapabilityNotice(connection, modelName) {
  if (connection?.compatibilityMode !== "apimart") return "";
  const model = connection.models?.find(item => item.upstreamModel === modelName && item.modality === "image");
  return model?.operations?.includes("image_generation") && !model.operations.includes("image_edit")
    ? "参考图编辑未配置：带参考图的请求会被拦截。请核对该模型的支持操作。" : "";
}

function relayProtocolDescription(connection, modelName, modality) {
  const model = connection?.models?.find(item => item.upstreamModel === modelName);
  const mode = model?.adapterId || connection?.compatibilityMode;
  let label = modelRelayModes.find(([id]) => id === mode)?.[1] || mode || "未选择";
  if (mode === "apimart") {
    const type = model?.modality || modality;
    if (type === "image") label = model?.operations?.includes("image_edit") && !model.operations.includes("image_generation") ? "ApiMart 参考图编辑（异步任务）" : "ApiMart 图像生成（异步任务）";
    else if (type === "audio") label = model?.operations?.includes("speech_synthesis") ? "ApiMart 语音合成" : model?.operations?.includes("speech_recognition") ? "ApiMart 语音识别" : "ApiMart 音频（操作待确认）";
  }
  return `${label}${model?.operations?.length ? " · " + model.operations.join(" / ") : ""}`;
}

function showModelRelayError(error, title = "配置操作失败") {
  const box = document.querySelector("#modelRelayAdminError");
  const details = [title, error.message, error.code && `错误码：${error.code}`, error.response?.causeCode,
    error.response?.requestId && `请求编号：${error.response.requestId}`, error.response?.suggestion].filter(Boolean).join("\n");
  if (box) { box.hidden = false; box.textContent = details; box.scrollIntoView({ block: "nearest" }); }
  else showAdminNotice(details);
}

function modelRelayAvailableConnections(routeId) {
  return [...new Set(modelRelayAvailableModels(routeId).map(({ connection }) => connection))];
}


function relayWorkbenchRestore() {
  for (const [element, home] of relayWorkbench.mounted) home.append(element);
  relayWorkbench.mounted = [];
}

function relayWorkbenchPage(page) {
  relayWorkbench.page = page;
  document.querySelectorAll("[data-relay-panel]").forEach(panel => { panel.hidden = panel.dataset.relayPanel !== page; if (panel.dataset.relayPanel === "import" && page === "import") panel.open = true; });
  document.querySelectorAll("[data-relay-page]").forEach(button => { if (button.dataset.relayPage === page) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current"); });
  if (page === "catalog") renderRelayModelCatalog();
  if (page === "activity") { syncRelayCallLogProviders();loadRelayCallLogs(true); }
}

function renderMainSiteFeatureDirectory() {
  const host = document.querySelector("#mainSiteFeatureDirectory");
  if (!host) return;
  const entries = MAIN_SITE_FEATURE_DEFINITIONS.filter(item => item.nav);
  host.innerHTML = `
    <header class="main-site-feature-directory-head">
      <div><h2 id="mainSiteFeatureDirectoryTitle">主站功能目录</h2><p>固定入口来自主站导航与实际视图 ID。预留入口单独标记，动态扩展功能在下方独立管理。</p></div>
      <span class="badge">${entries.length} 个固定入口</span>
    </header>
    <div class="main-site-feature-directory-grid">
      ${entries.map(item => {
        const viewId = item.viewId || item.id;
        const status = MAIN_SITE_FEATURE_STATUS_LABELS[item.status] || item.status;
        return `<article class="main-site-feature-directory-item ${item.status}" data-main-site-feature-id="${escapeHtml(item.id)}">
          <div><strong>${escapeHtml(item.label)}</strong><code>#${escapeHtml(viewId)}</code></div>
          <p>${escapeHtml(item.subtitle)}</p>
          <footer><span>${escapeHtml(item.group)}</span><span class="badge ${item.status === "available" ? "ok" : "unknown"}">${escapeHtml(status)}</span></footer>
        </article>`;
      }).join("")}
    </div>`;
}

function renderRelayModelCatalog() {
  const host = document.querySelector("#relayModelCatalogBody");
  if (!host) return;
  const query = (document.querySelector("#relayCatalogSearch")?.value || "").trim().toLowerCase();
  const filter = document.querySelector("#relayCatalogState")?.value || "all";
  const rows = relayCatalogRows().filter(row => `${row.provider.displayName} ${row.connection.displayName} ${row.model?.upstreamModel || ""}`.toLowerCase().includes(query)
    && (filter === "all" || (filter === "enabled" ? row.model?.enabled !== false && row.model : row.model?.enabled === false)));
  host.innerHTML = rows.map(row => {
    const {provider, connection, model, key, source, ark} = row;
    const status = source === "ark"
      ? (!ark.configured ? "认证未配置" : ark.policy?.enabled === false ? "已接入 · 停用" : ark.runtime?.lastCode ? "最近请求失败" : ark.runtime?.lastAt ? "有调用记录" : "尚无调用证据")
      : (provider.revision !== provider.appliedRevision ? "待应用草稿（非当前生效）" : !provider.enabled || !connection.enabled ? "站点或接入点停用" : model ? modelRelayProtocolIssue(connection,model) || model.unavailableReason || (model.enabled === false ? "已接入 · 停用" : "已启用 · 调用状态未知") : "未接入");
    const protocol = source === "ark" ? `${ark.protocol} · ${ark.configured ? "认证已配置" : "认证未配置"}` : (model ? relayProtocolDescription(connection, model.upstreamModel) : "—");
    const action = source === "ark" ? "管理即梦模型" : "进入站点详情";
    return `<tr><td>${escapeHtml(provider.displayName)}<small>${escapeHtml(connection.displayName || connection.id)}</small></td><td><code>${escapeHtml(model?.upstreamModel || "尚未接入模型")}</code></td><td>${escapeHtml(modelRelayCapabilityLabels[model?.modality] || "—")}</td><td>${escapeHtml(protocol)}</td><td>${escapeHtml(status)}</td><td><button type="button" data-catalog-open="${key}">${action}</button></td></tr>`;
  }).join("") || '<tr><td colspan="6">没有匹配模型。可先新增站点，或清除筛选。</td></tr>';
  host.querySelectorAll("[data-catalog-open]").forEach(button => button.addEventListener("click", () => {
    const row = relayCatalogRows().find(item => item.key === button.dataset.catalogOpen);
    if (!row) return;
    if (row.source === "ark") {
      openArkModelManagement(button);
      return;
    }
    openRelayWorkbench(row.provider.id, "models");
  }));
}

let arkManagementReturnFocus = null;

function openArkModelManagement(returnFocus = null, selectedModel = "") {
  const dialog = document.querySelector("#arkModelManagementDialog");
  if (!dialog) return;
  arkManagementReturnFocus = returnFocus || document.activeElement;
  renderArkModelManagement();
  wireRelayDialogDismiss(dialog, () => dialog.close());
  if (!dialog.open) dialog.showModal();
  if (selectedModel) {
    const target = [...dialog.querySelectorAll("[data-ark-model]")]
      .find(card => card.dataset.arkModel === selectedModel);
    target?.scrollIntoView({ block: "start" });
  }
}

document.querySelectorAll("[data-ark-close]").forEach(button => {
  button.addEventListener("click", () => document.querySelector("#arkModelManagementDialog")?.close());
});

document.querySelector("#arkModelManagementDialog")?.addEventListener("close", () => {
  const target = arkManagementReturnFocus;
  arkManagementReturnFocus = null;
  if (target?.isConnected) target.focus();
});

function renderArkModelManagement() {
  const host=document.querySelector("#arkModelManagementRows");if(!host)return;
  const labels={disabled:"已停用",unconfigured:"未配置认证",unverified:"尚无调用证据",last_request_failed:"最近请求失败",task_failed:"最近任务失败或终止",request_observed:"有调用记录"};
  host.innerHTML=(state.arkModels||[]).map(row=>`<article class="ark-model-card" data-ark-model="${escapeHtml(row.model)}">
    <header><div><strong>${escapeHtml(row.displayName)}</strong><code>${escapeHtml(row.model)}</code></div><span class="badge ${row.policy.enabled?"ok":"unknown"}">${escapeHtml(labels[row.state]||"待核对")}</span></header>
    <p>${row.modality==="video"?"视频":"图像"} · ${escapeHtml(row.protocol)} · ${row.configured?"认证已配置（非调用验收）":"认证未配置"}</p>
    <p>规格：${escapeHtml((row.capabilities.resolutions||[]).join(" / "))} · ${row.publicGateOpen?"普通用户全局开关已开":"普通用户全局开关关闭"}</p>
    <dl><div><dt>请求成功 / 失败</dt><dd>${Number(row.runtime.successCount)||0} / ${Number(row.runtime.failureCount)||0}</dd></div>
      <div><dt>最近成功</dt><dd>${escapeHtml(row.runtime.lastSuccessAt?formatTime(row.runtime.lastSuccessAt):"尚无记录")}</dd></div>
      <div><dt>最近失败</dt><dd>${escapeHtml(row.runtime.lastFailureAt?formatTime(row.runtime.lastFailureAt):"尚无记录")}</dd></div>
      <div><dt>最近任务状态 / 耗时</dt><dd>${escapeHtml(({queued:"排队中",running:"处理中",succeeded:"已完成",failed:"失败",expired:"过期",cancelled:"已取消"})[row.runtime.lastTaskStatus]||"未获任务状态")} / ${row.runtime.lastDurationMs==null?"—":Number(row.runtime.lastDurationMs)+" ms"}</dd></div></dl>
    <form data-ark-policy><fieldset><legend>新请求权限 · 修订 ${Number(row.policy.revision)}</legend>
      <label><input name="enabled" type="checkbox" ${row.policy.enabled?"checked":""}>启用此模型</label>
      <label><input name="admin" type="checkbox" ${row.policy.allowedRoles.includes("admin")?"checked":""}>管理员</label>
      <label><input name="user" type="checkbox" ${row.policy.allowedRoles.includes("user")?"checked":""}>普通用户（仍受全局开关限制）</label>
      <button type="submit">预览变更</button></fieldset>
      <div data-ark-preview hidden><p data-ark-diff></p><button type="button" data-ark-confirm class="primary">确认保存</button><button type="button" data-ark-cancel>取消</button></div>
      <p role="status" data-ark-feedback></p></form></article>`).join("") || '<p>即梦目录暂未读取；刷新后重试。</p>';
  host.querySelectorAll("[data-ark-model]").forEach(card=>{
    const row=state.arkModels.find(item=>item.model===card.dataset.arkModel),form=card.querySelector("form"),preview=card.querySelector("[data-ark-preview]"),feedback=card.querySelector("[data-ark-feedback]");let pending=null,busy=false;
    form.addEventListener("change",()=>{pending=null;preview.hidden=true;});
    form.addEventListener("submit",event=>{event.preventDefault();if(busy)return;pending={enabled:form.elements.enabled.checked,allowedRoles:["admin","user"].filter(role=>form.elements[role].checked),expectedRevision:row.policy.revision};card.querySelector("[data-ark-diff]").textContent=`${row.displayName}：${row.policy.enabled?"启用":"停用"} → ${pending.enabled?"启用":"停用"}；允许角色 ${row.policy.allowedRoles.join("、")||"无"} → ${pending.allowedRoles.join("、")||"无"}。仅影响后续新生成，历史任务仍可查询和归档。`;preview.hidden=false;feedback.textContent="请核对后确认；不会发起生成。";});
    card.querySelector("[data-ark-cancel]").addEventListener("click",()=>{pending=null;preview.hidden=true;feedback.textContent="已取消，配置未改变。";});
    card.querySelector("[data-ark-confirm]").addEventListener("click",async()=>{
      if(!pending||busy)return;busy=true;form.querySelectorAll("input,button").forEach(node=>node.disabled=true);feedback.textContent="正在保存…";
      try{const saved=await requestJson(`/api/admin/model-relays/ark-models/${encodeURIComponent(row.model)}`,{method:"PATCH",body:JSON.stringify(pending)});pending=null;feedback.textContent=`已保存修订 ${saved.policy.revision}。`;
        try{await reloadModelRelays();}catch{feedback.textContent="配置已保存，目录刷新失败；请刷新查看，不要重复提交。";}
      }catch(error){feedback.textContent=`保存失败：${error.message}。请刷新读取最新修订后重试。`;pending=null;preview.hidden=true;}
      finally{busy=false;form.querySelectorAll("input,button").forEach(node=>node.disabled=false);}
    });
  });
}

function renderArkStationCard() {
  const host = nodes.modelRelayProviderList;
  const rows = Array.isArray(state.arkModels) ? state.arkModels : [];
  if (!host || !rows.length) return;
  const imageModels = rows.filter(row => row.modality === "image");
  const videoModels = rows.filter(row => row.modality === "video");
  const imageStatus = imageModels.length
    ? imageModels.some(row => row.configured && row.policy?.enabled !== false) ? ["正在使用", "is-routed"] : ["已接入", "is-connected"]
    : ["未登记", "is-empty"];
  const videoStatus = videoModels.length
    ? videoModels.some(row => row.configured && row.policy?.enabled !== false) ? ["正在使用", "is-routed"] : ["已接入", "is-connected"]
    : ["未登记", "is-empty"];
  const needsAttention = rows.some(row => !row.configured || ["unverified", "last_request_failed", "task_failed"].includes(row.state));
  const card = document.createElement("article");
  card.className = "relay-profile-card ark-provider-card";
  card.dataset.providerId = "ark";
  card.innerHTML = `
    <div class="rw-card-overview">
      <div class="rw-card-head" data-ark-open tabindex="0" role="button" aria-label="查看即梦站点详情">
        <span class="rw-provider-icon" aria-hidden="true">即</span>
        <div class="rw-card-title">
          <h3>即梦</h3>
          <small>火山方舟官方接入 · ${rows.length} 个模型</small>
        </div>
      </div>
      <div class="rw-capability-strip" aria-label="即梦能力覆盖">
        <span class="rw-capability is-empty"><i aria-hidden="true"></i><strong>LLM</strong><small>未登记</small></span>
        <span class="rw-capability ${imageStatus[1]}"><i aria-hidden="true"></i><strong>图像</strong><small>${imageStatus[0]}</small></span>
        <span class="rw-capability ${videoStatus[1]}"><i aria-hidden="true"></i><strong>视频</strong><small>${videoStatus[0]}</small></span>
        <span class="rw-capability is-empty"><i aria-hidden="true"></i><strong>音频</strong><small>未登记</small></span>
      </div>
      <div class="rw-card-metrics"><span><b>1</b><small>接入点</small></span><span><b>${rows.length}</b><small>模型</small></span></div>
      <div class="rw-card-status">
        <span class="badge ${rows.some(row => row.configured) ? "ok" : "unknown"}">${rows.some(row => row.configured) ? "已接入" : "待配置"}</span>
        <small>${needsAttention ? "有模型待核验" : "状态稳定"}</small>
      </div>
      <div class="rw-card-actions">
        <button type="button" data-ark-open>配置站点</button>
        <button type="button" data-ark-catalog>查看模型</button>
      </div>
    </div>`;
  const open = event => openArkModelManagement(event.currentTarget);
  const head = card.querySelector(".rw-card-head[data-ark-open]");
  const configure = card.querySelector("button[data-ark-open]");
  configure.addEventListener("click", open);
  head.addEventListener("click", open);
  head.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open(event);
    }
  });
  card.querySelector("[data-ark-catalog]").addEventListener("click", () => relayWorkbenchPage("catalog"));
  const empty = host.querySelector("#relayWorkbenchEmpty");
  if (empty) host.insertBefore(card, empty);
  else host.append(card);
  relayWorkbenchFilter();
}

document.querySelector("#arkModelManagementRefresh")?.addEventListener("click",async event=>{
  const button=event.currentTarget;button.disabled=true;
  try{await reloadModelRelays();}catch(error){const status=document.querySelector("#arkModelManagementStatus");if(status)status.textContent=`读取失败：${error.message}`;}
  finally{button.disabled=false;}
});

function relayCatalogRows() {
  const providerRows = state.modelRelayProviders.flatMap(provider => (provider.connections || []).flatMap(connection =>
    (connection.models?.length ? connection.models : [null]).map(model => ({provider,connection,model,source:"provider",
      key:encodeURIComponent(JSON.stringify([provider.id,connection.id,model?.id || model?.upstreamModel || ""]))}))));
  const arkProvider = {id:"ark",providerId:"ark",displayName:"即梦",enabled:true,revision:0,appliedRevision:0};
  const arkConnection = {id:"ark-official",connectionId:"ark-official",providerId:"ark",displayName:"火山方舟官方接入",compatibilityMode:"ark",enabled:true};
  const arkRows = (state.arkModels || []).map(ark => ({
    provider:arkProvider,
    connection:arkConnection,
    source:"ark",
    ark,
    model:{id:`ark:${ark.model}`,upstreamModel:ark.model,modality:ark.modality,enabled:ark.policy?.enabled !== false,available:ark.configured !== false},
    key:encodeURIComponent(JSON.stringify(["ark","ark-official",ark.model]))
  }));
  return [...providerRows,...arkRows];
}
function relayModelDependencies(connection, model) {
  return state.modelRelayRoutes.filter(route => route.connectionId === connection.id
    && (route.model || connection.modelMap?.[route.routeId]) === model.upstreamModel);
}
function prepareRelayCatalogChange(rows, action) {
  if (!rows.length) return relayCatalogMessage("请先勾选要管理的模型");
  if (new Set(rows.map(row=>`${row.provider.id}/${row.connection.id}`)).size !== 1) return relayCatalogMessage("为保证一次操作原子生效，请只选择同一接入点的模型。");
  relayCatalogMessage("");
  openRelaySetup(rows[0].provider,rows[0].connection.id,{ change:{ keys:rows.map(row=>row.key), action } });
}
function relayCatalogMessage(message) {
  const target=document.querySelector("#relayWorkbenchDetail[open] #relayDetailFeedback") || document.querySelector("#relayCatalogFeedback");
  if(target){target.textContent=message;target.hidden=!message;if(message)target.scrollIntoView({block:"nearest"});}
}

document.querySelector("#relayCatalogSearch")?.addEventListener("input",renderRelayModelCatalog);
document.querySelector("#relayCatalogState")?.addEventListener("change",renderRelayModelCatalog);

function relayWorkbenchFilter() {
  let visible = 0;
  for (const { card, provider, connections } of relayWorkbench.entries.values()) {
    const haystack = [provider.displayName, provider.id, ...connections.flatMap(c => [c.displayName, ...Object.values(c.modelMap || {}), ...(c.models || []).map(m => m.upstreamModel)])].join(" ").toLowerCase();
    const needsAttention = provider.state === "draft" || provider.revision !== provider.appliedRevision || (provider.id === "gemini" && connections.some(c => /grsai/i.test(c.baseUrl || "")));
    const matchesFilter = relayWorkbench.filter === "all" ? true : relayWorkbench.filter === "attention" ? needsAttention : (provider.offeredCapabilityTypes || []).includes(relayWorkbench.filter);
    const matches = matchesFilter && haystack.includes(relayWorkbench.query.toLowerCase());
    card.hidden = !matches; if (matches) visible++;
  }
  const arkModels = Array.isArray(state.arkModels) ? state.arkModels : [];
  const arkCard = document.querySelector(".ark-provider-card");
  if (arkCard) {
    const arkHaystack = ["即梦", "火山方舟", "ark", ...arkModels.map(item => `${item.displayName} ${item.model} ${item.modality}`)].join(" ").toLowerCase();
    const arkNeedsAttention = arkModels.some(item => !item.configured || ["unverified", "last_request_failed", "task_failed"].includes(item.state));
    const arkMatchesFilter = relayWorkbench.filter === "all"
      ? true
      : relayWorkbench.filter === "attention"
        ? arkNeedsAttention
        : arkModels.some(item => item.modality === relayWorkbench.filter);
    const arkMatches = arkMatchesFilter && arkHaystack.includes(relayWorkbench.query.toLowerCase());
    arkCard.hidden = !arkMatches;
    if (arkMatches) visible++;
  }
  let empty = document.querySelector("#relayWorkbenchEmpty");
  if (!empty && nodes.modelRelayProviderList) { empty = document.createElement("p"); empty.id = "relayWorkbenchEmpty"; empty.className = "empty-state"; nodes.modelRelayProviderList.append(empty); }
  if (empty) { empty.textContent = "没有匹配的中转站，试试其他名称或筛选条件。"; empty.hidden = visible > 0 || (!relayWorkbench.entries.size && !arkModels.length); }
}

function renderRelayWorkbench() {
  const cards = [...(nodes.modelRelayProviderList?.querySelectorAll(".relay-profile-card") || [])];
  relayWorkbench.entries.clear();
  cards.forEach((card, index) => {
    const provider = state.modelRelayProviders[index]; if (!provider) return;
    const id = String(provider.id || provider.providerId);
    const connections = provider.connections || state.modelRelayConnections.filter(c => c.providerId === id);
    const source = document.createElement("div"); source.hidden = true; source.className = "rw-detail-source";
    source.append(...card.childNodes); card.append(source);
    const hasDraft = provider.state === "draft" || provider.revision !== provider.appliedRevision;
    const suspect = id === "gemini" && connections.some(c => /grsai/i.test(c.baseUrl || ""));
    const notice = suspect ? "接入点归属待核对，请查看详情" : hasDraft ? "存在未应用草稿，保存不会切换业务路由" : "账号调用验证与配置状态分开，不自动启用能力";
    const overview = document.createElement("div"); overview.className = "rw-card-overview";
    const offered = provider.offeredCapabilityTypes || [];
    const connected = provider.connectedCapabilityTypes || [];
    const routed = provider.routedCapabilityTypes || [];
    const modelCount = connections.reduce((n,c) => n + Number(c.modelCount ?? c.models?.length ?? Object.keys(c.modelMap || {}).length), 0);
    const capabilityStatus = (key) => {
      if (routed.includes(key)) return ["正在使用", "is-routed"];
      if (connected.includes(key)) return ["已接入", "is-connected"];
      if (offered.includes(key)) return ["目录提供", "is-offered"];
      return ["未登记", "is-empty"];
    };
    overview.innerHTML = `
      <div class="rw-card-head" data-rw-open tabindex="0" role="button" aria-label="查看 ${escapeHtml(provider.displayName || id)} 能力详情">
        <span class="rw-provider-icon" aria-hidden="true">${escapeHtml((provider.displayName || id).slice(0,1))}</span>
        <div class="rw-card-title">
          <h3>${escapeHtml(provider.displayName || id)}</h3>
          <small>${escapeHtml(String(provider.serviceCount ?? provider.serviceCatalog?.length ?? 0))} 项服务 · 修订 ${escapeHtml(String(provider.revision || "—"))}</small>
        </div>
      </div>
      <div class="rw-capability-strip" aria-label="能力覆盖">
        ${relayWorkbenchTypes.map(([key,name]) => {
          const [status,kind] = capabilityStatus(key);
          return `<span class="rw-capability ${kind}" title="${name}：${status}"><i aria-hidden="true"></i><strong>${name}</strong><small>${status}</small></span>`;
        }).join("")}
      </div>
      <div class="rw-card-metrics"><span><b>${connections.length}</b><small>接入点</small></span><span><b>${modelCount}</b><small>模型</small></span></div>
      <div class="rw-card-status">
        <span class="badge ${provider.appliedEnabled === false || !provider.appliedRevision ? "unknown" : "ok"}">${!provider.appliedRevision ? "未应用" : provider.appliedEnabled === false ? "停用" : "已应用"}</span>
        <small>调用未核验</small>
      </div>
      <div class="rw-card-actions">
        <button type="button" data-rw-onboard>${connections.length ? "配置站点" : "接入站点"}</button>
        <details class="rw-more"><summary>更多</summary><div class="rw-more-menu">
        <button type="button" data-rw-capability aria-label="查看 ${escapeHtml(provider.displayName || id)} 能力">能力详情</button>
        ${id==='apimart'&&provider.appliedRevision?'<button type="button" data-rw-billing>账户计费</button>':''}
        ${provider.appliedRevision&&provider.appliedConnections?.some(c=>c.models?.some(m=>m.modality==='video'&&m.enabled!==false&&m.available!==false))?'<button type="button" data-rw-video-prices>视频报价</button>':''}
        ${provider.appliedRevision&&provider.appliedConnections?.some(c=>c.models?.some(m=>m.modality==='image'&&m.enabled!==false&&m.available!==false))?'<button type="button" data-rw-image-prices>生图报价</button>':''}
        </div></details>
      </div>
      ${hasDraft || suspect ? `<div class="rw-card-note warning"><span aria-hidden="true">!</span>${escapeHtml(notice)}</div>` : ""}`;
    card.prepend(overview);
    relayWorkbench.entries.set(id, { card, provider, connections, source });
    const head = overview.querySelector("[data-rw-open]");
    const openOverview = () => { relayWorkbench.returnFocus = head; if(connections.length) openRelayWorkbench(id, "models"); else openRelaySetup(provider, ""); };
    head.addEventListener("click", openOverview);
    head.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openOverview(); } });
    overview.querySelectorAll("button").forEach(button => button.addEventListener("click", () => {
      relayWorkbench.returnFocus = button;
      if(button.hasAttribute("data-rw-onboard")){
        if(connections.length) openRelayWorkbench(id, "models");
        else openRelaySetup(provider, "");
        return;
      }
      if(button.hasAttribute('data-rw-billing')){openApiMartBilling().catch(error=>showAdminNotice(error.message));return;}
      if(button.hasAttribute('data-rw-video-prices')){openVideoPriceManager(id).catch(error=>showAdminNotice(error.message));return;}
      if(button.hasAttribute('data-rw-image-prices')){openMediaPriceManager(id,'image').catch(error=>showAdminNotice(error.message));return;}
      openRelayWorkbench(id, "overview");
    }));
  });
  const stats = document.querySelector("#relayWorkbenchStats");
  if (stats) {
    const entries = [...relayWorkbench.entries.values()];
    const arkRows = Array.isArray(state.arkModels) ? state.arkModels : [];
    const arkNeedsAttention = arkRows.some(row => !row.configured || ["unverified", "last_request_failed", "task_failed"].includes(row.state));
    const reviewCount = entries.filter(({provider, connections}) => provider.state === "draft" || provider.revision !== provider.appliedRevision || (provider.id === "gemini" && connections.some(c => /grsai/i.test(c.baseUrl || "")))).length + (arkNeedsAttention ? 1 : 0);
    const modelCount = entries.reduce((total, {connections}) => total + connections.reduce((count, connection) => count + Number(connection.modelCount ?? connection.models?.length ?? Object.keys(connection.modelMap || {}).length), 0), 0);
    stats.innerHTML = `<span><b>${entries.length + (arkRows.length ? 1 : 0)}</b><small>中转站</small></span><span><b>${entries.reduce((n,{connections})=>n+connections.length,0) + (arkRows.length ? 1 : 0)}</b><small>接入点</small></span><span><b>${modelCount + arkRows.length}</b><small>模型配置</small></span><span class="rw-stat-attention"><b>${reviewCount}</b><small>待处理</small></span>`;
    const attention = document.querySelector("#relayWorkbenchAttention"); if (attention) attention.textContent = String(reviewCount);
    const health = document.querySelector("#relayWorkbenchHealth"); if (health) health.textContent = reviewCount ? `${reviewCount} 项需要处理` : "配置状态稳定";
    const liveState = document.querySelector(".relay-live-state"); if (liveState) liveState.classList.toggle("has-attention", reviewCount > 0);
  }
  relayWorkbenchFilter();
  if (document.querySelector("#relayWorkbenchDetail")?.open) openRelayWorkbench(relayWorkbench.providerId, relayWorkbench.detail);
}

async function openVideoPriceManager(providerId){return openMediaPriceManager(providerId,'video');}
async function openMediaPriceManager(providerId,kind){
  const isImage=kind==='image',noun=isImage?'生图':'视频',root='/api/admin/model-relays/'+(isImage?'image-prices':'video-prices'),dialogClass=isImage?'relay-image-prices-dialog':'relay-video-prices-dialog';
  if(document.querySelector('.'+dialogClass))return;
  const identity=await requestJson('/api/auth/session');
  if(identity.user?.role!=='admin'||!identity.user.username)throw Error('仅站点管理员可以管理'+noun+'报价');
  if(document.querySelector('.'+dialogClass))return;
  const node=(tag,text)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;return element;};
  const dialog=node('dialog');dialog.className=dialogClass;dialog.setAttribute('aria-label','项目'+noun+'报价');
  const style=node('style');style.textContent='.relay-video-prices-dialog{width:min(900px,94vw);max-height:90vh;overflow:auto;border:1px solid #414548;border-radius:16px;padding:24px;background:#191b1c;color:#eee}.relay-video-prices-dialog::backdrop{background:#000a}.relay-video-prices-dialog header,.relay-video-prices-dialog .quote-actions{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}.relay-video-prices-dialog form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:16px 0}.relay-video-prices-dialog label{display:grid;gap:6px;min-width:0}.relay-video-prices-dialog input,.relay-video-prices-dialog select{width:100%;box-sizing:border-box;min-width:0;background:#111;color:#eee;border:1px solid #414548;border-radius:9px;padding:10px}.relay-video-prices-dialog button{background:#292d2f;color:#eee;border:1px solid #414548;border-radius:9px;padding:9px 13px;cursor:pointer}.relay-video-prices-dialog :disabled{opacity:.5;cursor:default}.relay-video-prices-dialog article{padding:14px;margin-top:10px;border:1px solid #414548;border-radius:12px;overflow-wrap:anywhere}.relay-video-prices-dialog :focus-visible{outline:2px solid #94bfc6;outline-offset:2px}@media(max-width:640px){.relay-video-prices-dialog{padding:16px}.relay-video-prices-dialog form{grid-template-columns:minmax(0,1fr)}}';
  style.textContent=style.textContent.replaceAll('.relay-video-prices-dialog','.'+dialogClass);
  const header=node('header'),close=node('button','关闭');close.type='button';close.onclick=()=>dialog.close();header.append(node('h2','项目'+noun+'报价'),close);
  const status=node('p','正在读取报价…');status.setAttribute('role','status');
  const form=node('form'),actions=node('div'),output=node('section');actions.className='quote-actions';
  const save=node('button','保存此规格报价'),deactivate=node('button','停用该模型报价'),refresh=node('button','刷新报价'),reconcile=node('button','核对原操作结果'),end=node('button','结束本机跟踪');
  save.type='submit';form.id=isImage?'image-price-form':'video-price-form';save.setAttribute('form',form.id);for(const button of [deactivate,refresh,reconcile,end])button.type='button';reconcile.hidden=end.hidden=true;actions.append(save,deactivate,refresh,reconcile,end);
  dialog.append(style,header,node('p',isImage?'为当前应用的生图用途配置每张报价。保存报价不会生成图片；项目仍需确认本次金额。':'为已应用视频接入配置按秒报价。保存报价不会生成视频；项目仍需确认本次金额。'),status,form,actions,output);document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const field=(title,type,options)=>{const label=node('label'),input=node(type==='select'?'select':'input');input.setAttribute('aria-label',title);if(type!=='select')input.type=type;if(options)input.replaceChildren(...options.map(([value,text])=>new Option(text,value)));label.append(node('span',title),input);form.append(label);return input;};
  const connection=field(isImage?'当前接入点':'应用接入点',isImage?'text':'select'),model=field(isImage?'生图模型':'视频模型','select');if(isImage)connection.readOnly=true;
  const currency=field('报价币种','select',[['USD','美元 USD'],['CNY','人民币 CNY'],['platform-credit','平台积分']]);
  const source=field('报价来源','text'),expires=field('有效至','datetime-local');source.maxLength=500;source.placeholder='报价文档或用量记录编号';
  const resolution=field('报价分辨率','select',(isImage?['1K','2K','4K']:['480p','720p','1080p']).map(value=>[value,value]));
  const mode=isImage?null:field('报价生成方式','select',[['text','文字生成'],['first_frame','首帧图生视频'],['first_last_frame','首尾帧过渡'],['reference','参考生成'],['edit','视频编辑'],['extend','视频续写']]);
  const ratio=field('报价画幅','select',['16:9','9:16','1:1','4:3','3:4','21:9'].map(value=>[value,value]));
  const audio=isImage?null:field('报价音频','select',[['false','无音频'],['true','带音频']]),rate=field(isImage?'每张单价':'每秒单价','number');rate.min='0.000001';rate.step='0.000001';
  let snapshot={revision:0,catalog:{}},provider,connections=[],bindings=[],pending=null,busy=false,needsRefresh=false;
  const storageKey='hmm-'+kind+'-price-command:'+identity.user.username;
  const key=()=>isImage?model.value:connection.value+'/'+model.value,selected=()=>snapshot.catalog[key()]??snapshot.catalog[model.value],binding=()=>bindings.find(row=>row.model===model.value),spec=()=>isImage?{resolution:resolution.value,ratio:ratio.value}:{resolution:resolution.value,mode:mode.value,ratio:ratio.value,generateAudio:audio.value==='true'};
  const matches=(a,b)=>(isImage?['resolution','ratio']:['resolution','mode','ratio','generateAudio']).every(name=>a[name]===b[name]);
  const localTime=value=>{const date=new Date(value);date.setMinutes(date.getMinutes()-date.getTimezoneOffset());return date.toISOString().slice(0,16);};
  const controls=()=>{for(const input of form.querySelectorAll('input,select'))input.disabled=busy||Boolean(pending)||needsRefresh;save.disabled=busy||Boolean(pending)||needsRefresh||!model.value||(isImage&&!binding());deactivate.disabled=busy||Boolean(pending)||needsRefresh||!selected();refresh.disabled=busy;reconcile.hidden=end.hidden=!pending;reconcile.disabled=end.disabled=busy;};
  const render=()=>{output.replaceChildren();const quote=selected();if(quote&&typeof quote==='object'){const article=node('article');article.append(node('strong',`${quote.model||model.value} · ${quote.currency}`),node('p',quote.sourceReference),node('p','有效至 '+new Date(quote.expiresAt).toLocaleString()));for(const row of quote.rates||[])article.append(node('p',isImage?`${row.resolution} · ${row.ratio} · ${row.unitPricePerImage} ${quote.currency}/张`:`${row.resolution} · ${row.mode} · ${row.ratio} · ${row.generateAudio?'带音频':'无音频'} · ${row.unitPricePerSecond} ${quote.currency}/秒`));output.append(article);}else output.append(node('p','该模型尚无完整规格报价。'));controls();};
  const fillRate=()=>{const quote=selected(),current=quote?.rates?.find(row=>matches(row,spec()));rate.value=current?String(isImage?current.unitPricePerImage:current.unitPricePerSecond):'';};
  const fillQuote=()=>{const quote=selected();if(isImage){const current=binding()?.binding;connection.value=current?current.connectionId+' · 应用修订 '+current.providerRevision:'未应用接入点（可停用旧报价）';}currency.value=quote?.currency||'USD';source.value=quote?.sourceReference||'';expires.value=localTime(quote?.expiresAt||Date.now()+86400000);fillRate();render();};
  const fillModels=()=>{if(isImage){const previous=model.value,models=[...new Set([...bindings.map(row=>row.model),...Object.keys(snapshot.catalog)])];model.replaceChildren(...models.map(value=>new Option(value,value)));if(models.includes(previous))model.value=previous;fillQuote();return;}const chosen=connections.find(row=>row.connectionId===connection.value);model.replaceChildren(...(chosen?.models||[]).filter(row=>row.modality==='video'&&row.enabled!==false&&row.available!==false&&row.operations?.includes('video_generation')).map(row=>new Option(row.upstreamModel,row.upstreamModel)));fillQuote();};
  connection.onchange=fillModels;model.onchange=fillQuote;for(const input of [resolution,mode,ratio,audio].filter(Boolean))input.onchange=fillRate;
  currency.onchange=()=>{if(selected()?.currency&&selected().currency!==currency.value)status.textContent='更改币种后，本次保存只保留当前规格；其他规格需要重新报价。';};
  const load=async()=>{const [bundle,prices]=await Promise.all([requestJson('/api/admin/model-relays'),requestJson(root)]);if(!dialog.isConnected)return;snapshot=prices;bindings=prices.bindings||[];provider=bundle.providers.find(row=>row.id===providerId);connections=(provider?.appliedConnections||[]).filter(row=>row.enabled!==false&&row.models?.some(m=>m.modality==='video'&&m.enabled!==false&&m.available!==false));const previous=connection.value;connection.replaceChildren(...connections.map(row=>new Option(row.displayName||row.connectionId,row.connectionId)));if(connections.some(row=>row.connectionId===previous))connection.value=previous;needsRefresh=false;fillModels();status.textContent=`报价目录修订 ${snapshot.revision} · ${prices.storage==='database'?'已持久保存':'沿用启动配置'}。`;};
  const digest=async value=>{const sort=v=>Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(sort(value))));return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');};
  const clearPending=()=>{sessionStorage.removeItem(storageKey);pending=null;};
  const complete=async receipt=>{if(receipt.operationId!==pending?.operationId||receipt.requestSha256!==pending?.requestSha256)throw Error('报价回执与原操作不匹配');clearPending();status.textContent='报价操作已完成。';try{await load();}catch{needsRefresh=true;status.textContent='报价操作已完成，刷新失败，请手动刷新核对。';}};
  const query=async()=>{const value=await requestJson(root+'/commands/'+encodeURIComponent(pending.operationId));await complete(value.receipt);};
  const mutate=async args=>{
    if(busy||pending||needsRefresh)return;busy=true;controls();
    try{const body={...args,expectedRevision:snapshot.revision,operationId:kind+'-quote-'+crypto.randomUUID()},requestSha256=await digest({...args,expectedRevision:snapshot.revision});const saved={operationId:body.operationId,requestSha256};sessionStorage.setItem(storageKey,JSON.stringify(saved));pending=saved;controls();
      try{const result=await requestJson(root+'/commands',{method:'POST',body:JSON.stringify(body)});await complete(result.receipt);}
      catch(error){try{await query();}catch{if(error.status>=400&&error.status<500&&![408,429].includes(error.status)){clearPending();needsRefresh=true;status.textContent=error.message+'；请刷新报价后重新核对。';}else status.textContent='结果尚未核实，原操作编号已保存；只核对回执，不会自动重试。';}}
    }catch{status.textContent='无法保存操作编号或报价数据，请检查页面存储与输入后再试。';}
    finally{busy=false;controls();}
  };
  form.onsubmit=event=>{
    event.preventDefault();const current=selected(),amount=Number(rate.value),entry={...spec(),[isImage?'unitPricePerImage':'unitPricePerSecond']:amount};
    let expiresAt;try{expiresAt=new Date(expires.value).toISOString();}catch{status.textContent='请填写有效的报价期限。';return;}
    if(!source.value.trim()||!Number.isFinite(amount)||amount<=0){status.textContent='请填写报价来源和有效的'+(isImage?'每张':'每秒')+'单价。';return;}
    const active=binding();if(isImage&&!active){status.textContent='当前生图用途没有已应用接入点，请刷新后核对。';return;}
    const sameBinding=!isImage||current?.bindingSha256===active.bindingSha256;
    const retained=current?.currency===currency.value&&sameBinding?(current.rates||[]).filter(row=>!matches(row,entry)):[];
    const target=isImage?{bindingSha256:active.bindingSha256}:{providerId,providerRevision:provider.appliedRevision,connectionId:connection.value,model:model.value};
    const quote={schemaVersion:1,quoteId:'quote-'+crypto.randomUUID(),...target,currency:currency.value,sourceReference:source.value.trim(),verifiedAt:new Date().toISOString(),expiresAt,rates:[...retained,entry]};
    void mutate({action:'save',...(isImage?{model:model.value}:{}),quote});
  };
  deactivate.onclick=()=>{const quoteKey=Object.hasOwn(snapshot.catalog,key())?key():model.value;void mutate(isImage?{action:'deactivate',model:model.value}:{action:'deactivate',quoteKey});};
  refresh.onclick=async()=>{if(busy)return;busy=true;controls();try{await load();}catch(error){status.textContent=error.message;}finally{busy=false;controls();}};
  reconcile.onclick=async()=>{if(busy||!pending)return;busy=true;controls();try{await query();}catch(error){status.textContent=error.status===404?'原操作尚无回执，请稍后核对；不会自动重新提交。':error.message;}finally{busy=false;controls();}};
  end.onclick=()=>{if(busy||!pending)return;try{clearPending();needsRefresh=true;status.textContent='已结束本机跟踪，服务器操作可能仍会完成；请刷新后核对。';controls();}catch{status.textContent='页面存储不可用，原操作仍待核对。';}};
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&/^[A-Za-z0-9._:-]{8,128}$/.test(saved.operationId)&&/^[a-f0-9]{64}$/.test(saved.requestSha256))pending=saved;}catch{ /* Viewing does not require storage access. */ }
  controls();try{await load();if(pending)status.textContent='有待核对的原报价操作；不会自动重新提交。';}catch(error){status.textContent=error.message;}controls();
}

async function openApiMartBilling(){
  if(document.querySelector('.relay-billing-dialog'))return;
  const dialog=document.createElement('dialog');dialog.className='relay-billing-dialog';dialog.setAttribute('aria-label','ApiMart 账户计费');
  const style=document.createElement('style');style.textContent=`.relay-billing-dialog{box-sizing:border-box;width:min(880px,calc(100vw - 32px));max-height:88dvh;overflow:auto;padding:24px;border:1px solid #3b3b3b;border-radius:16px;background:#171717;color:#eee;font:14px/1.6 system-ui}.relay-billing-dialog::backdrop{background:#0009}.relay-billing-dialog *{box-sizing:border-box}.relay-billing-dialog header{display:flex;gap:16px;align-items:center;justify-content:space-between}.relay-billing-dialog h2{font-size:20px;margin:0}.relay-billing-dialog p,.relay-billing-dialog small{color:#aaa}.relay-billing-dialog button,.relay-billing-dialog input,.relay-billing-dialog select{font:inherit;min-height:38px;max-width:100%;min-width:0;padding:8px 10px;border:1px solid #444;border-radius:8px;background:#262626;color:inherit}.relay-billing-dialog button{cursor:pointer}.relay-billing-dialog :disabled{opacity:.5}.relay-billing-dialog label{display:grid;gap:6px;min-width:0}.relay-billing-dialog form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:16px 0}.relay-billing-dialog article{padding:16px;border:1px solid #333;border-radius:12px;margin-top:12px;overflow-wrap:anywhere}.relay-billing-dialog dl{display:grid;grid-template-columns:1fr 1fr;gap:8px}.relay-billing-dialog dt{color:#aaa}.relay-billing-dialog dd{margin:0}.relay-billing-dialog :focus-visible{outline:2px solid #94bfc6;outline-offset:2px}@media(max-width:640px){.relay-billing-dialog{padding:16px}.relay-billing-dialog form{grid-template-columns:minmax(0,1fr)}}`;
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const header=node('header'),close=node('button','关闭');close.type='button';close.onclick=()=>dialog.close();header.append(node('h2','ApiMart 账户计费'),close);
  const status=node('p','正在读取应用配置…');status.setAttribute('role','status');const form=node('form'),output=node('section');dialog.append(style,header,node('p','读取当前应用密钥的额度和模型用量。公开参考价不等于账户实际报价；生产生成仍需独立费用确认。'),status,form,output);document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  function field(title,type){const label=node('label'),input=node(type==='select'?'select':'input');if(type!=='select')input.type=type;label.append(node('span',title),input);form.append(label);return input;}
  const connection=field('应用接入点','select'),model=field('查询模型','select'),start=field('开始时间','datetime-local'),end=field('结束时间','datetime-local'),submit=node('button','读取账户计费');submit.type='submit';submit.disabled=true;form.append(submit);
  const localTime=date=>{const d=new Date(date);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16);};const minute=Math.floor(Date.now()/60000)*60000;start.value=localTime(minute-86400000);end.value=localTime(minute);
  let provider,connections=[];
  function models(){const c=connections.find(c=>c.connectionId===connection.value);const values=(c?.models||[]).filter(m=>m.enabled!==false&&m.available!==false);model.replaceChildren(...values.map(m=>new Option(m.upstreamModel,m.upstreamModel)));submit.disabled=!values.length;}
  connection.onchange=models;
  const section=(title,values)=>{const article=node('article'),list=node('dl');article.append(node('h3',title));for(const [label,value] of values){list.append(node('dt',label),node('dd',String(value)));}article.append(list);output.append(article);};
  const unavailable=row=>row.code||'上游响应未核实';
  form.onsubmit=async event=>{event.preventDefault();form.querySelectorAll('input,select,button').forEach(el=>el.disabled=true);status.textContent='正在读取官方计费接口…';output.replaceChildren();
    try{
      const query=new URLSearchParams({providerRevision:String(provider.appliedRevision),model:model.value,start:new Date(start.value).toISOString(),end:new Date(end.value).toISOString()});
      const {report,fixture}=await requestJson('/api/admin/model-relays/connections/'+encodeURIComponent(connection.value)+'/billing?'+query,{timeoutMs:20000});
      if(!dialog.isConnected)return;
      status.textContent=(fixture?'本地隔离夹具 · ':'')+(report.allReadsAvailable?'官方只读接口已返回。':'部分接口尚不可用。')+(report.cache.hit?'使用 60 秒内缓存。':'')+'账户实际报价仍未核实。';
      for(const [title,row] of [['当前调用密钥额度',report.tokenBalance],['账号整体额度',report.accountBalance]])section(title,row.available?[['余额币种',row.balanceCurrency==='unverified'?'尚未核实':row.balanceCurrency],['剩余额度',row.unlimited?'密钥额度不设限':row.remainingBalance],['已用额度',row.usedBalance],['剩余平台积分',row.remainingCredits],['已用平台积分',row.usedCredits]]:[['状态',unavailable(row)]]);
      const usage=report.usage;section('指定模型用量',usage.available?[['模型',usage.model],['统计范围','当前 API Key'],['支出（USD）',usage.total.amount],['已计费请求',usage.total.requests],['平台积分',usage.total.credits],['数据时效','60 秒缓存；最近一分钟可能不完整'],['单次任务费用','不能仅凭共享密钥汇总确定']]:[['状态',unavailable(usage)]]);
      const price=report.publicPrice;section('公开参考价',price.available?[['账户会员','未核实'],['计费方式',price.billingType],['金额单位','尚未核实'],...Object.entries(price.resolutionDisplayPrices).map(([key,value])=>[key,value]),...Object.entries(price.tokenRates||{}).map(([key,value])=>[key,value]),['可用于批准生成','尚不能作为账户报价']]:[['状态',unavailable(price)]]);
      output.append(node('small','回读时间：'+new Date(report.capturedAt).toLocaleString()+' · 应用修订 '+report.binding.providerRevision));
    }catch(error){status.textContent=error.message;}finally{form.querySelectorAll('input,select,button').forEach(el=>el.disabled=false);submit.disabled=!model.options.length;}
  };
  try{const bundle=await requestJson('/api/admin/model-relays');provider=bundle.providers.find(p=>p.id==='apimart');connections=(provider?.appliedConnections||[]).filter(c=>c.enabled!==false);connection.replaceChildren(...connections.map(c=>new Option(c.displayName||c.connectionId,c.connectionId)));models();status.textContent=connections.length?'选择已应用接入点、模型及时间后读取。':'ApiMart 尚无已应用接入点。';}catch(error){status.textContent=error.message;}
}

function openRelayWorkbench(id, tab = "models") {
  if(tab === "endpoints") tab = "models";
  relayWorkbenchRestore();
  const entry = relayWorkbench.entries.get(id); const dialog = document.querySelector("#relayWorkbenchDetail");
  if (!entry || !dialog) { dialog?.close(); return; }
  relayWorkbench.providerId = id; relayWorkbench.detail = tab;
  const { provider, connections, source } = entry;
  document.querySelector("#relayWorkbenchTitle").textContent = provider.displayName || id;
  document.querySelector("#relayWorkbenchSummary").textContent = `${connections.length} 个接入点 · ${provider.revision > 0 && provider.revision !== provider.appliedRevision ? "有未应用草稿，请先处理" : provider.appliedRevision ? "配置已生效" : "尚未接入"} · 模型归属于下方各接入点`;
  document.querySelector("#relayDetailFeedback").textContent = "";
  document.querySelectorAll("[data-relay-detail]").forEach(b => { if (b.dataset.relayDetail === tab) b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current"); });
  const body = document.querySelector("#relayWorkbenchBody"); body.replaceChildren();
  const mount = selector => { const element = source.querySelector(selector); if(element) { relayWorkbench.mounted.push([element, source]); body.append(element); } return element; };
  if (tab === "overview") {
    const matrix = document.createElement("div"); matrix.className = "rw-matrix-wrap";
    matrix.innerHTML = `<h3>服务能力对照</h3><p>区分站点提供、当前配置、调用验证和业务使用。</p><table class="rw-matrix"><thead><tr><th>能力</th><th>站点提供</th><th>当前接入</th><th>调用验证</th><th>正在使用</th></tr></thead><tbody>${relayWorkbenchTypes.map(([key,name])=>`<tr><th>${name}</th><td>${(provider.offeredCapabilityTypes || []).includes(key)?"已登记":"—"}</td><td>${(provider.connectedCapabilityTypes || []).includes(key)?"已配置":"—"}</td><td>未核验</td><td>${(provider.routedCapabilityTypes || []).includes(key)?"使用中":"—"}</td></tr>`).join("")}</tbody></table><p class="rw-footnote">站点完整服务范围以目录来源及核对日期为准，条件支持不代表该账号已开通。</p>`; body.append(matrix);
    const catalog = mount(".model-relay-service-summary"); if(catalog)catalog.open=true;
    mount(".relay-model-state");
  } else if (tab === "models") {
    const list=document.createElement("div");list.className="rw-site-models";list.innerHTML='<div class="rw-section-head"><h3>站点模型管理</h3><button type="button" data-detail-add-connection>添加接入点</button></div><p class="rw-footnote">接入点保存此站点的 API 地址、协议和密钥。修改连接后选择模型，最后一次确认生效；主站路由另行绑定。</p>';
    list.querySelector("[data-detail-add-connection]").addEventListener("click",()=>openRelaySetup(provider, ""));
    for(const connection of connections) {
      const models=connection.models?.length || connection.modelCatalogAuthoritative ? (connection.models || []) : Object.entries(connection.modelMap || {}).map(([purpose,upstreamModel])=>({upstreamModel,modality:modelRelayRouteTypes[purpose],enabled:true}));
      const section=document.createElement("section");section.className="rw-model-list rw-connection-models";
      const probeAt=connection.lastProbeAt || connection.lastCheckedAt || connection.lastDiscoveryAt || "尚未检测";
      const status=connection.enabled === false ? "接入点停用" : provider.enabled === false ? "站点停用" : connection.status || "已配置 · 调用未核验";
      section.innerHTML=`<header class="rw-connection-model-head"><div><h4>${escapeHtml(connection.displayName || connection.id)}</h4><p><code>${escapeHtml(connection.baseUrl || "未填写 Base URL")}</code></p><small>${escapeHtml(relayProtocolDescription(connection))} · ${escapeHtml(status)} · 最近检测 ${escapeHtml(String(probeAt))}</small></div><button type="button" data-detail-edit-connection="${escapeHtml(connection.id)}">编辑接入点</button></header><div class="rw-model-list-meta"><span>模型 ${models.length}</span><span>映射 ${Object.keys(connection.modelMap || {}).length}</span><span>凭据 ${connection.apiKeyConfigured ? "已配置（脱敏）" : "未配置"}</span></div>${models.length ? `<div class="rw-site-model-rows">${models.map(model=>{const modelId=model.id || model.upstreamModel;const rowKey=encodeURIComponent(JSON.stringify([provider.id,connection.id,modelId || ""]));return `<div class="rw-site-model-row"><div><code>${escapeHtml(model.upstreamModel || modelId || "未填写")}</code><small>${escapeHtml(modelRelayCapabilityLabels[model.modality] || model.modality || "待分类")} · ${model.enabled === false ? "已停用" : "已启用"} · ${escapeHtml(modelRelayProtocolIssue(connection,model) || model.unavailableReason || "调用状态未知")}</small></div><div class="rw-site-model-actions"><button type="button" data-detail-model-edit="${rowKey}">编辑</button><button type="button" data-detail-model-toggle="${rowKey}">${model.enabled === false ? "启用" : "停用"}</button><button type="button" data-detail-model-remove="${rowKey}">移除</button></div></div>`;}).join("")}</div>` : '<p class="rw-footnote">尚未配置模型。可编辑接入点后获取目录，或在接入流程中人工添加。</p>'}`;
      section.querySelector("[data-detail-edit-connection]").textContent="修改连接";
      section.querySelector("[data-detail-edit-connection]").addEventListener("click",()=>openRelaySetup(provider,connection.id,{step:1}));
      const manage=document.createElement("button");manage.type="button";manage.dataset.detailManageModels=connection.id;manage.textContent="管理模型";
      manage.addEventListener("click",()=>openRelaySetup(provider,connection.id));
      section.querySelector(".rw-connection-model-head").append(manage);
      for(const actions of section.querySelectorAll(".rw-site-model-actions")){
        const more=document.createElement("details");more.className="rw-more";
        const summary=document.createElement("summary");summary.textContent="更多";more.append(summary);
        const menu=document.createElement("div");menu.className="rw-more-menu";
        menu.append(actions.querySelector("[data-detail-model-toggle]"),actions.querySelector("[data-detail-model-remove]"));more.append(menu);actions.append(more);
      }
      if(Object.keys(connection.modelMap || {}).length){
        const mappings=document.createElement("details");mappings.className="rw-model-mappings";
        mappings.innerHTML=`<summary>查看模型映射（主站用途 → 上游模型）</summary><dl>${Object.entries(connection.modelMap).map(([purpose,model])=>`<dt>${escapeHtml(modelRelayRouteLabels[purpose] || purpose)}</dt><dd><code>${escapeHtml(model)}</code></dd>`).join("")}</dl>`;
        section.append(mappings);
      }
      for(const action of ["edit","toggle","remove"]) section.querySelectorAll(`[data-detail-model-${action}]`).forEach(button=>button.addEventListener("click",()=>{
        const row=relayCatalogRows().find(item=>item.key===button.dataset[`detailModel${action[0].toUpperCase()+action.slice(1)}`]);
        if(!row) return;
        if(action==="edit") openRelaySetup(row.provider,row.connection.id,{modelId:row.model?.id});
        else prepareRelayCatalogChange([row],action==="remove"?"remove":row.model.enabled===false?"enable":"disable");
      }));
      list.append(section);
    } body.append(list);
    if(provider.revision > 0 && provider.revision !== provider.appliedRevision){
      const legacy=document.createElement("details");legacy.className="rw-legacy-draft";legacy.open=true;
      legacy.innerHTML='<summary>处理未应用草稿</summary><p>此站点保留了旧流程的整站草稿。先核对并应用草稿，再使用上方统一配置流程；下方模型可能尚未生效。</p>';
      body.prepend(legacy);
      const actions=mount(".relay-profile-actions");if(actions){actions.querySelector('[data-action="edit"]').textContent="核对旧草稿";legacy.append(actions);}
    }
  } else {
    const note=document.createElement("p");note.className="rw-footnote";note.textContent="在“连接与模型”中管理模型时可非付费获取目录。下方真实媒体测试会产生费用，需另行确认；已提交的操作只查询，不重复生成。";body.append(note);mount(".relay-media-test");
  }
  wireRelayDialogDismiss(dialog,()=>dialog.close());
  if(!dialog.open)dialog.showModal();
}

document.querySelectorAll("[data-relay-page]").forEach(b=>b.addEventListener("click",()=>relayWorkbenchPage(b.dataset.relayPage)));
document.querySelectorAll("[data-relay-filter]").forEach(b=>b.addEventListener("click",()=>{relayWorkbench.filter=b.dataset.relayFilter;document.querySelectorAll("[data-relay-filter]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));relayWorkbenchFilter();}));
function focusRelayAttention(filter) {
  relayWorkbenchPage("stations");
  const target = document.querySelector(`[data-relay-filter="${filter}"]`);
  target?.click();
  // Reveal the result even when an earlier search would hide it.
  const search = document.querySelector("#relayWorkbenchSearch");
  if (search) search.value = "";
  relayWorkbench.query = "";
  relayWorkbenchFilter();
  target?.focus({ preventScroll: true });
  document.querySelector("#modelRelayProviderList")?.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "start"
  });
}
document.querySelectorAll("[data-relay-focus]").forEach(button => {
  button.addEventListener("click", () => focusRelayAttention(button.dataset.relayFocus));
});
document.querySelector("#relayWorkbenchSearch")?.addEventListener("input",event=>{relayWorkbench.query=event.target.value;relayWorkbenchFilter();});
document.addEventListener("keydown", event => { if (event.key === "/" && !/input|textarea|select/i.test(event.target?.tagName || "")) { event.preventDefault(); document.querySelector("#relayWorkbenchSearch")?.focus(); } if (event.key === "Escape" && document.activeElement?.id === "relayWorkbenchSearch") { document.activeElement.value=""; relayWorkbench.query=""; relayWorkbenchFilter(); } });
document.querySelectorAll("[data-relay-detail]").forEach(b=>b.addEventListener("click",()=>openRelayWorkbench(relayWorkbench.providerId,b.dataset.relayDetail)));
document.querySelectorAll("[data-relay-close]").forEach(b=>b.addEventListener("click",()=>document.querySelector("#relayWorkbenchDetail").close()));
document.querySelector("#relayWorkbenchDetail")?.addEventListener("close",()=>{relayWorkbenchRestore();relayWorkbench.returnFocus?.focus();});

function confirmRelayRouteChange(routeId, connectionId, model) {
  const dialog=document.querySelector("#relayWorkbenchRoute");
  if(!dialog || dialog.open)return Promise.resolve(false);
  const current=state.modelRelayRoutes.find(r=>r.routeId===routeId); const target=modelRelayConnectionById(connectionId);
  const from=modelRelayConnectionById(current?.connectionId);
  const definition=modelRelayRouteDefinition(routeId), clearing=connectionId == null && model == null;
  const ark = definition?.consumer === "ark_model" ? state.arkModels.find(row => arkRelayRouteForModel(row.model)?.routeId === routeId) : null;
  const fromModel = current?.model || modelRelayLegacyRouteModel(from, routeId);
  const scheme = (endpoint, endpointModel, endpointId) => {
    const official = !endpoint && Boolean(ark) && !endpointModel;
    const provider = endpoint ? modelRelayProviderById(endpoint.providerId) : null;
    return [
      ["服务商", official ? "火山方舟官方" : provider?.displayName || endpoint?.providerId || "未配置"],
      ["接入点", official ? "官方默认接入" : endpoint?.displayName || endpointId || "未配置"],
      ["模型", official ? ark.model : endpointModel || "未配置"],
      ["协议", official ? ark.protocol : relayProtocolDescription(endpoint, endpointModel)]
    ];
  };
  const before = scheme(from, fromModel, current?.connectionId);
  const after = scheme(target, model, connectionId);
  const showScheme = (fields, compared) => `<dl class="admin-detail-summary">${fields.map(([label, value], index) =>
    `<dt>${label}</dt><dd${value !== compared[index][1] ? ' class="relay-route-diff-changed"' : ""}>${escapeHtml(value)}</dd>`
  ).join("")}</dl>`;
  const diff=document.querySelector("#relayWorkbenchRouteDiff");
  diff.innerHTML=`<p>${escapeHtml(modelRelayRouteLabels[routeId] || routeId)}</p><section><small>当前方案</small>${showScheme(before, after)}</section><section class="target"><small>切换后</small>${showScheme(after, before)}</section>`;
  const legacy=definition?.legacy !== false;
  document.querySelector("#relayWorkbenchRouteTitle").textContent=ark?"确认切换即梦服务商":clearing?"确认清空用途绑定":legacy?"确认路由切换":"确认用途配置";
  dialog.querySelector('[value="confirm"]').textContent=ark||legacy&&!clearing?"确认切换":clearing?"确认清空":"确认保存";
  dialog.querySelector('[aria-label]').setAttribute("aria-label",clearing?"取消清空用途绑定":legacy?"取消路由切换":"取消用途配置");
  const impact = dialog.querySelector("#relayWorkbenchRouteImpact");
  impact.textContent = ark ? "只改变此型号的新请求。已提交任务仍由原服务商查询。"
    : clearing ? "清空该用途的绑定。历史任务、模型及接入点保留。"
      : legacy ? "只改变该用途的后续请求。已提交任务使用原接入点。"
        : definition.configurationNote;
  dialog.returnValue="cancel";
  return new Promise(resolve=>{dialog.addEventListener("close",()=>resolve(dialog.returnValue==="confirm"),{once:true});dialog.showModal();});
}

const relayRouteRenderSignatures = new WeakMap();

function renderModelRelayRoutes(container, routes) {
  if (!container) return;
  // Background refresh must not discard a route selection still being edited.
  const signature = JSON.stringify([routes, state.modelRelayConnections, state.modelRelayError]);
  if (relayRouteRenderSignatures.get(container) === signature) return;
  relayRouteRenderSignatures.set(container, signature);
  if (state.modelRelayError) {
    container.innerHTML = errorStateHtml(`模型中转配置暂不可用：${escapeHtml(state.modelRelayError)}`, "点击顶部刷新重试");
    return;
  }
  if (!routes.length) {
    container.innerHTML = emptyStateHtml("尚未登记该模态的受管业务用途。");
    return;
  }
  container.replaceChildren(...routes.map((route) => {
    const card = document.createElement("article");
    card.className = "relay-route-card";
    card.dataset.routeId = route.routeId;
    card.tabIndex = -1;
    card.classList.toggle("relay-route-target", relaySetup?.suspended && relaySetup.bindingRouteId === route.routeId);
    const currentConnection = modelRelayConnectionById(route.connectionId);
    const currentProvider = modelRelayProviderById(currentConnection?.providerId);
    const routeLabel = modelRelayRouteLabels[route.routeId] || route.routeId;
    const definition = modelRelayRouteDefinition(route.routeId);
    const candidates = modelRelayAvailableModels(route.routeId);
    const providers = [...new Map(candidates.map(({ connection }) => [connection.providerId, modelRelayProviderById(connection.providerId)]).filter(([, provider]) => provider)).values()];
    const currentModel = route.model || modelRelayLegacyRouteModel(currentConnection, route.routeId);
    card.innerHTML = `
      <div class="relay-route-purpose">
        <h4>${escapeHtml(routeLabel)}</h4>
        <small>配置版本 <span>v${escapeHtml(String(route.revision || "-"))}</span></small>
        ${definition?.configurationNote ? `<p class="relay-route-usage" data-route-usage>${escapeHtml(definition.configurationNote)}</p><small class="relay-route-config-state">${route.connectionId ? "路由配置已保存" : "待添加模型"} · ${definition.consumer === "configuration_only" ? "业务入口待接入" : "调用条件另行校验"}</small>` : ""}
      </div>
      <div class="relay-route-current">
        <small class="relay-route-label">当前接入</small>
        <div class="relay-route-identity"><strong>${escapeHtml(currentConnection ? (currentProvider?.displayName || currentConnection.providerId || "中转站") : "未配置接入点")}</strong>${currentConnection ? `<span>${escapeHtml(currentConnection.displayName || currentConnection.connectionId || currentConnection.id)}</span>` : ""}</div>
        <code class="relay-route-model">${escapeHtml(currentModel || "未配置模型")}</code>
        ${currentProvider ? `<button type="button" class="relay-route-detail-link" data-route-site-detail="${escapeHtml(currentProvider.id || currentProvider.providerId)}">进入站点详情</button>` : ""}
      </div>
      <div class="relay-route-actions" title="仅人工切换，不自动故障转移">
        <label><span class="relay-route-label">中转站</span><select data-route-provider aria-label="${escapeHtml(routeLabel)}：选择中转站"><option value="">选择中转站</option>${providers.map((provider) => `<option value="${escapeHtml(provider.id || provider.providerId)}" ${String(provider.id || provider.providerId) === String(currentConnection?.providerId) ? "selected" : ""}>${escapeHtml(provider.displayName || provider.id || provider.providerId)}</option>`).join("")}</select></label>
        <label><span class="relay-route-label">接入点</span><select data-route-connection aria-label="${escapeHtml(routeLabel)}：选择新的接入点"></select></label>
        <label><span class="relay-route-label">具体模型</span><select data-route-model aria-label="${escapeHtml(routeLabel)}：选择具体模型"></select></label>
        <p class="relay-route-protocol" data-route-protocol role="status"></p>
        ${!candidates.length ? `<div class="relay-route-empty" role="status"><p>暂无已启用并应用、支持此用途的模型。请到站点配置中添加模型并声明“${escapeHtml(definition?.operation || route.routeId)}”操作。</p><button type="button" data-route-add-model>前往站点添加模型</button></div>` : ""}
        <p data-route-operation-notice role="status" hidden></p>
        <button type="button" data-route-manage-operation hidden>管理该模型的参考图能力</button>
        <button class="primary" type="button" data-route-switch aria-label="${escapeHtml(routeLabel)}：${definition?.legacy === false ? "保存配置" : "切换方案"}" ${providers.length ? "" : "disabled"}>${definition?.legacy === false ? "保存配置" : "切换方案"}</button>
        <button type="button" data-route-clear aria-label="${escapeHtml(routeLabel)}：清空用途" ${currentConnection ? "" : "disabled"}>清空</button>
      </div>`;
    const providerSelect = card.querySelector("[data-route-provider]");
    const connectionSelect = card.querySelector("[data-route-connection]");
    const modelSelect = card.querySelector("[data-route-model]");
    const switchButton = card.querySelector("[data-route-switch]");
    const clearButton = card.querySelector("[data-route-clear]");
    card.querySelector("[data-route-add-model]")?.addEventListener("click", () => focusRelayAttention("all"));
    card.querySelector("[data-route-site-detail]")?.addEventListener("click", event => openRelayWorkbench(event.currentTarget.dataset.routeSiteDetail, "models"));
    card.querySelector("[data-route-manage-operation]").addEventListener("click", () => {
      const connection = modelRelayConnectionById(connectionSelect.value);
      const provider = modelRelayProviderById(connection?.providerId);
      const model = connection?.models?.find(item => item.upstreamModel === modelSelect.value);
      if (provider && model) openRelaySetup(provider, connection.id || connection.connectionId, { modelId: model.id });
    });
    const updateSwitch = () => {
      const notice = relayReferenceCapabilityNotice(modelRelayConnectionById(connectionSelect.value), modelSelect.value);
      const noticeElement = card.querySelector("[data-route-operation-notice]");
      noticeElement.textContent = notice;
      noticeElement.hidden = !notice;
      card.querySelector("[data-route-manage-operation]").hidden = !notice;
      switchButton.disabled = !connectionSelect.value || !modelSelect.value
        || (String(connectionSelect.value) === String(route.connectionId) && String(modelSelect.value) === String(currentModel));
      card.querySelector("[data-route-protocol]").textContent = modelSelect.value
        ? `自动调用协议：${relayProtocolDescription(modelRelayConnectionById(connectionSelect.value), modelSelect.value, modelRelayRouteTypes[route.routeId])}`
        : "请选择新接入点的兼容模型；不会沿用旧模型或协议。";
    };
    const fillModels = (restoreCurrent = false) => {
      const selectedProviderId = providerSelect.value;
      const selectedConnectionId = connectionSelect.value;
      const options = candidates.filter(({ connection }) => String(connection.providerId) === selectedProviderId
        && String(connection.id || connection.connectionId) === selectedConnectionId)
        .map(({ model }) => model);
      modelSelect.replaceChildren(new Option(options.length ? "选择兼容模型" : "无兼容模型", ""), ...[...new Set(options)].map((model) => new Option(model, model)));
      if (restoreCurrent && selectedConnectionId === String(route.connectionId) && currentModel
        && modelSelect.querySelector(`option[value="${CSS.escape(currentModel)}"]`)) modelSelect.value = currentModel;
      modelSelect.disabled = !options.length;
      updateSwitch();
    };
    const fillConnections = (restoreCurrent = false) => {
      const selectedProviderId = providerSelect.value;
      const connections = [...new Map(candidates
        .filter(({ connection }) => String(connection.providerId) === selectedProviderId)
        .map(({ connection }) => [connection.id || connection.connectionId, connection])).values()];
      connectionSelect.replaceChildren(new Option("选择接入点", ""), ...connections.map((connection) => new Option(
        connection.displayName || connection.connectionId || connection.id,
        connection.id || connection.connectionId
      )));
      if (restoreCurrent && selectedProviderId === String(currentConnection?.providerId)) connectionSelect.value = String(route.connectionId || "");
      connectionSelect.disabled = !connections.length;
      fillModels(restoreCurrent);
    };
    providerSelect.addEventListener("change", () => fillConnections(false));
    connectionSelect.addEventListener("change", () => fillModels(false));
    modelSelect.addEventListener("change", updateSwitch);
    fillConnections(true);
    switchButton.addEventListener("click", () => switchModelRelayRoute(route.routeId, connectionSelect.value, modelSelect.value, route.revision));
    clearButton?.addEventListener("click", () => clearModelRelayRoute(route.routeId, route.revision));
    if(relaySetup?.suspended && relaySetup.bindingRouteId===route.routeId)attachRelayBindingReturn(card,relaySetup);
    return card;
  }));
}

const arkRouteRenderSignatures = new WeakMap();

function renderArkModelRoutes(container, modality) {
  if (!container) return;
  const rows = (state.arkModels || []).filter(row => row.modality === modality);
  const cards = rows.map(row => {
    const definition = arkRelayRouteForModel(row.model);
    const route = state.modelRelayRoutes.find(item => item.routeId === definition?.routeId);
    return { row, route, candidates: route ? modelRelayAvailableModels(route.routeId) : [] };
  });
  const signature = JSON.stringify(cards);
  if (arkRouteRenderSignatures.get(container) === signature && container.querySelectorAll(".ark-relay-route").length === cards.length) return;
  arkRouteRenderSignatures.set(container, signature);
  container.querySelectorAll(".ark-relay-route").forEach(card => card.remove());
  for (const { row, route, candidates } of cards) {
    const label = row.displayName || row.model;
    const enabled = row.policy?.enabled !== false;
    const current = modelRelayConnectionById(route?.connectionId);
    const currentProvider = current && modelRelayProviderById(current.providerId);
    const providerName = providerId => modelRelayProviderById(providerId)?.displayName || providerId;
    const currentIndex = route?.connectionId ? candidates.findIndex(item =>
      (item.connection.connectionId || item.connection.id) === route.connectionId && item.model === route.model) : -1;
    const currentValue = currentIndex >= 0 ? String(currentIndex) : route?.connectionId ? "unavailable" : "ark";
    const card = document.createElement("article");
    card.className = "relay-route-card ark-relay-route";
    card.dataset.routeId = route?.routeId || `ark-${row.model}`;
    card.innerHTML = `
      <div class="relay-route-purpose">
        <h4>${escapeHtml(label)}</h4>
        <small>配置版本 <span>v${escapeHtml(String(route?.revision || 0))}</span></small>
      </div>
      <div class="relay-route-current">
        <small class="relay-route-label">当前接入</small>
        <div class="relay-route-identity"><strong>${escapeHtml(currentProvider?.displayName || (route?.connectionId ? "接入点不可用" : "即梦"))}</strong><span>${escapeHtml(current?.displayName || (route?.connectionId ? route.connectionId : "火山方舟官方接入"))}</span></div>
        <code class="relay-route-model">${escapeHtml(route?.model || row.model)}</code>
        <div class="ark-route-meta"><span class="badge ${enabled ? "ok" : "unknown"}">${enabled ? "已启用" : "已停用"}</span></div>
        <small>${row.publicGateOpen ? "普通用户全局开关已开" : "普通用户全局开关关闭"}</small>
        <button type="button" class="relay-route-detail-link" data-ark-route-detail>进入站点详情</button>
      </div>
      <div class="relay-route-actions">
        ${route ? `<label><span class="relay-route-label">服务商接入</span><select data-ark-route-provider aria-label="${escapeHtml(label)}：服务商接入">
          <option value="ark">火山方舟官方（默认）</option>
          ${currentValue === "unavailable" ? '<option value="unavailable" disabled>当前接入点不可用</option>' : ""}
          ${candidates.map(({ connection, model }, index) => `<option value="${index}">${escapeHtml(providerName(connection.providerId))} · ${escapeHtml(connection.displayName)} · ${escapeHtml(model)}</option>`).join("")}
        </select></label>` : ""}
        <p class="relay-route-protocol" data-ark-route-protocol role="status"></p>
        ${route ? `<button class="primary" type="button" data-ark-route-switch aria-label="${escapeHtml(label)}：切换方案" disabled>切换方案</button>` : ""}
        <button type="button" data-ark-route-manage aria-label="${escapeHtml(label)}：管理模型权限">管理该模型权限</button>
      </div>`;
    const protocol = card.querySelector("[data-ark-route-protocol]");
    card.querySelector("[data-ark-route-manage]").addEventListener("click", event => openArkModelManagement(event.currentTarget, row.model));
    card.querySelector("[data-ark-route-detail]").addEventListener("click", event => {
      if (currentProvider) openRelayWorkbench(currentProvider.id || currentProvider.providerId, "models");
      else openArkModelManagement(event.currentTarget, row.model);
    });
    const choice = card.querySelector("[data-ark-route-provider]");
    const button = card.querySelector("[data-ark-route-switch]");
    if (choice && button) {
      const update = () => {
        const candidate = candidates[choice.value];
        protocol.textContent = candidate
          ? `${providerName(candidate.connection.providerId)} · ${row.modality === "video" ? "异步视频任务，运行中仅可查询" : "图像生成与参考图编辑"}`
          : choice.value === "unavailable" ? "当前接入点不可用，请重新选择。" : row.protocol;
        button.disabled = choice.value === currentValue || choice.value === "unavailable";
      };
      choice.value = currentValue;
      choice.addEventListener("change", update);
      button.addEventListener("click", async () => {
        const candidate = candidates[choice.value];
        button.disabled = true;
        try {
          if (candidate) await switchModelRelayRoute(route.routeId, candidate.connection.connectionId || candidate.connection.id, candidate.model, route.revision);
          else if (choice.value === "ark") await clearModelRelayRoute(route.routeId, route.revision);
        } finally { update(); }
      });
      update();
    } else {
      protocol.textContent = row.protocol;
    }
    container.append(card);
  }
}

function renderModelRelayLoadState() {
  const loading = state.modelRelayLoadState === "loading";
  const failed = state.modelRelayLoadState === "error";
  const health = document.querySelector("#relayWorkbenchHealth");
  const status = document.querySelector("#modelRelayLoadStatus");
  const list = nodes.modelRelayProviderList;
  if (list) list.setAttribute("aria-busy", String(loading));
  document.querySelector(".relay-live-state")?.classList.toggle("is-loading", loading);
  if (health && loading) health.textContent = state.modelRelayLoaded ? "正在更新配置" : "正在加载配置";
  if (health && failed) health.textContent = "配置加载失败";
  if (status) {
    status.hidden = !loading && !failed;
    status.textContent = failed
      ? (state.modelRelayLoaded ? "更新失败，仍显示上次配置；请点击顶部刷新重试。" : "中转站配置加载失败或超时，请点击顶部刷新重试。")
      : (state.modelRelayLoaded ? "正在更新，保留上次配置。" : "正在获取中转站与接入点配置…");
    status.setAttribute("role", failed ? "alert" : "status");
  }
  if (!state.modelRelayLoaded) {
    const message = failed ? "配置未加载，请刷新重试。" : "正在加载用途路由…";
    for (const board of [nodes.modelRelayLlmRouteBoard, nodes.modelRelayImageRouteBoard, nodes.modelRelayVideoRouteBoard, nodes.modelRelayAudioRouteBoard]) {
      if (board) board.innerHTML = failed ? errorStateHtml(message) : `<div class="admin-state admin-loading-state" role="status"><strong>${message}</strong></div>`;
    }
  }
}

function renderModelRelayRelationBar() {
  const providers = Array.isArray(state.modelRelayProviders) ? state.modelRelayProviders : [];
  const connections = Array.isArray(state.modelRelayConnections) ? state.modelRelayConnections : [];
  const routes = Array.isArray(state.modelRelayRoutes) ? state.modelRelayRoutes : [];
  const arkModels = Array.isArray(state.arkModels) ? state.arkModels : [];
  const connectionCount = (connections.length || providers.reduce((total, provider) => total + (Array.isArray(provider.connections) ? provider.connections.length : 0), 0)) + (arkModels.length ? 1 : 0);
  const modelCount = providers.reduce((total, provider) => {
    const providerModels = Array.isArray(provider.models) ? provider.models.length : 0;
    const catalogModels = Array.isArray(provider.serviceCatalog) ? provider.serviceCatalog.reduce((count, service) => count + (Array.isArray(service.modelFamilies) && service.modelFamilies.length ? service.modelFamilies.length : 1), 0) : 0;
    return total + providerModels + catalogModels;
  }, 0) || connections.reduce((total, connection) => total + Number(connection.modelCount || connection.availableModelCount || 0), 0);
  const values = {
    relayRelationSiteCount: providers.length + (arkModels.length ? 1 : 0),
    relayRelationConnectionCount: connectionCount,
    relayRelationModelCount: modelCount + arkModels.length,
    relayRelationRouteCount: routes.length
  };
  for (const [id, value] of Object.entries(values)) {
    const node = document.getElementById(id);
    if (node) node.textContent = String(value);
  }
}

function renderModelRelays() {
  renderModelRelayRelationBar();
  renderArkModelManagement();
  relayWorkbenchRestore();
  for (const [type, container] of [["llm", nodes.modelRelayLlmRouteBoard], ["image", nodes.modelRelayImageRouteBoard], ["video", nodes.modelRelayVideoRouteBoard], ["audio", nodes.modelRelayAudioRouteBoard]]) {
    renderModelRelayRoutes(container, state.modelRelayRoutes.filter((route) => modelRelayRouteTypes[route.routeId] === type
      && modelRelayRouteDefinition(route.routeId)?.consumer !== "ark_model"));
    if (type === "image" || type === "video") renderArkModelRoutes(container, type);
  }
  if (nodes.modelRelayProviderList) {
    if (!state.modelRelayProviders.length && !(state.arkModels || []).length) {
    nodes.modelRelayProviderList.innerHTML = emptyStateHtml("尚未配置中转站。");
    } else {
      nodes.modelRelayProviderList.replaceChildren(...state.modelRelayProviders.map((provider) => {
        const connections = provider.connections || state.modelRelayConnections.filter((connection) => connection.providerId === (provider.id || provider.providerId));
        const hasDraft = provider.state === "draft" || provider.revision !== provider.appliedRevision;
        const offeredCapabilityTypes = provider.offeredCapabilityTypes || [];
        const connectedCapabilityTypes = provider.connectedCapabilityTypes || provider.capabilityTypes || [...new Set(connections.flatMap((connection) => connection.capabilityTypes || []))];
        const routedCapabilityTypes = provider.routedCapabilityTypes || [];
        const serviceCatalog = provider.serviceCatalog || [];
        const capabilityTags = (types, emptyText) => types.length ? types.map((type) => `<span>${escapeHtml(modelRelayServiceModalityLabels[type] || type)}</span>`).join("") : `<span>${escapeHtml(emptyText)}</span>`;
        const card = document.createElement("article");
        card.className = `relay-profile-card${hasDraft ? " draft" : ""}`;
        card.innerHTML = `
          <div class="rw-card-overview">
            <div class="relay-profile-head rw-card-head"><span class="rw-provider-icon" aria-hidden="true">${escapeHtml(String(provider.displayName || provider.id || "?").slice(0, 1).toUpperCase())}</span><div><h3>${escapeHtml(provider.displayName || provider.id)}</h3><small>${escapeHtml(String(provider.serviceCount ?? serviceCatalog.length))} 项服务 · 修订 ${escapeHtml(String(provider.revision || "-"))}</small></div><span class="badge ${provider.enabled === false ? "unknown" : "ok"}">${provider.enabled === false ? "停用" : "启用"}</span></div>
            <div class="rw-capability-strip model-relay-capability-layers">
              <div class="rw-capability"><strong>站点提供</strong><div class="model-relay-capability-tags">${capabilityTags(offeredCapabilityTypes, "尚未登记")}</div></div>
              <div class="rw-capability"><strong>当前接入</strong><div class="model-relay-capability-tags">${capabilityTags(connectedCapabilityTypes, "尚未接入")}</div></div>
              <div class="rw-capability"><strong>正在使用</strong><div class="model-relay-capability-tags">${capabilityTags(routedCapabilityTypes, "尚未路由")}</div></div>
              <div class="rw-capability"><strong>接入点</strong><small>${escapeHtml(String(provider.endpointCount ?? connections.length))} 个连接</small></div>
            </div>
            <div class="rw-card-metrics"><div><b>${escapeHtml(String(connections.length))}</b><small>接入点</small></div><div><b>${escapeHtml(String(serviceCatalog.length))}</b><small>服务</small></div></div>
            <div class="rw-card-status"><small>${hasDraft ? "存在未应用草稿" : "已应用配置"}</small><small>${hasDraft ? "应用后才会进入路由" : "可进入模型目录与路由"}</small></div>
            <div class="relay-profile-actions rw-card-actions"><button type="button" data-action="edit">编辑草稿</button><button class="primary" type="button" data-action="apply" ${hasDraft ? "" : "disabled"}>应用草稿</button><button type="button" data-action="archive">归档</button></div>
          </div>
          <div class="rw-card-details">
            <details class="model-relay-service-summary"><summary>完整服务目录（${escapeHtml(String(serviceCatalog.length))}）</summary><div>${serviceCatalog.length ? serviceCatalog.map((service) => `<section><div><strong>${escapeHtml(service.displayName)}</strong><span class="badge ${service.availability === "offered" ? "ok" : "unknown"}">${escapeHtml(modelRelayServiceAvailabilityLabels[service.availability] || service.availability)}</span></div><small>${escapeHtml(modelRelayServiceModalityLabels[service.modality] || service.modality)} · ${escapeHtml((service.operations || []).join("、") || "未列操作")}</small><p>${escapeHtml((service.modelFamilies || []).join("、") || "未列模型族")}</p>${service.sourceUrl ? `<a href="${escapeHtml(service.sourceUrl)}" target="_blank" rel="noopener noreferrer">官方/公开来源</a>` : ""}<small>核对日期：${escapeHtml(service.verifiedAt || "未记录")}${service.notes ? ` · ${escapeHtml(service.notes)}` : ""}</small></section>`).join("") : "<small>尚未登记服务目录。</small>"}</div></details>
            <div class="model-relay-connection-summary"><small>${hasDraft ? "以下为接入点草稿，未应用项不计入当前接入" : "已应用接入点"}</small>${connections.length ? connections.map((connection) => `<section><strong>${escapeHtml(connection.displayName || connection.connectionId)}</strong><small>${escapeHtml(modelRelayModes.find(([id]) => id === connection.compatibilityMode)?.[1] || connection.compatibilityMode || "-")} · ${connection.apiKeyConfigured ? "密钥已配置" : "未配置密钥"}</small><code>${escapeHtml(connection.baseUrl || "-")}</code><div class="model-relay-capability-tags">${(connection.capabilityTypes || []).map((type) => `<span>${escapeHtml(modelRelayCapabilityLabels[type] || type)}</span>`).join("")}</div><small>${escapeHtml(String(connection.availableModelCount || 0))}/${escapeHtml(String(connection.modelCount || 0))} 个模型配置完整（待调用验收） · 指纹 ${escapeHtml(connection.apiKeyFingerprint || "-")}</small></section>`).join("") : "<small>未配置接入点 / 不可路由</small>"}</div>
          </div>`;
        card.querySelector('[data-action="edit"]').addEventListener("click", () => openModelRelayDialog(provider));
        card.querySelector('[data-action="apply"]').addEventListener("click", () => applyModelRelayDraft(provider));
        card.querySelector('[data-action="archive"]').addEventListener("click", () => archiveModelRelayProvider(provider));
        if (provider.id === "gemini" && connections.some(connection => /grsai/i.test(connection.baseUrl || ""))) {
          const warning = document.createElement("p");
          warning.className = "relay-model-state";
          warning.textContent = "归属待核对：此卡含 GRSAI 地址，不代表 Google 官方账号。请核对引用后在正确站点配置；本次不会跨站复制密钥。";
          card.append(warning);
        }
        appendRelayMediaTest(card, provider);
        return card;
      }));
    }
  }
  if (nodes.modelRelayAuditList) {
    nodes.modelRelayAuditList.replaceChildren(...(state.modelRelayAudit.length ? state.modelRelayAudit.slice(0, 50).map((entry) => {
      const row = document.createElement("div");
      row.className = "list-row";
      const eventName = {task_bound:"关联任务记录",provider_draft_saved:"保存配置草稿",provider_applied:"应用中转站配置",provider_archived:"归档中转站",route_switched:"切换用途路由",provider_model_mapping_migrated:"更新模型映射",connection_probed:"检查接入点"}[entry.eventType || entry.action] || "模型中转操作";
      row.innerHTML = `<div><strong>${escapeHtml(eventName)}</strong><span>${escapeHtml(entry.summary || entry.providerId || entry.connectionId || entry.routeId || "-")}</span><span>${escapeHtml(formatTime(entry.createdAt))} · ${escapeHtml(entry.actor || "system")}</span><details><summary>技术详情</summary><code>${escapeHtml(entry.eventType || entry.action || "配置变更")}</code></details></div>`;
      return row;
    }) : [Object.assign(document.createElement("div"), { className: "empty-state", textContent: "暂无模型中转操作记录。" })]));
  }
  renderRelayWorkbench();
  renderArkStationCard();
  renderRelayModelCatalog();
  syncRelayCallLogProviders();
  const diagnostics = document.querySelector("#relayDiagnostics");
  if (diagnostics) {
    diagnostics.replaceChildren(...(state.modelRelayDiagnostics || []).map(item => {
      const row = document.createElement("article"); row.className = "relay-diagnostic";
      row.textContent = `${formatTime(item.at)} · ${item.code} ${item.causeCode || ""}\n${item.message}\n请求编号：${item.requestId} · 阶段：${item.stage}`;
      return row;
    }));
    if (!diagnostics.childElementCount) diagnostics.textContent = "本次服务运行期间暂无失败诊断；重启后清空。历史配置审计保留在下方。";
  }
}

function modelRelayEditorId() {
  return `endpoint-${crypto.randomUUID()}`;
}

function openModelRelayCatalogDraft(item) {
  const supplierId = item.discovery?.supplier?.supplierId || item.supplierId;
  const provider = state.modelRelayProviders.find((candidate) => candidate.id === supplierId || candidate.providerId === supplierId);
  if (!provider) return showAdminNotice("请先建立对应中转站，再把识别结果填入服务目录草稿。");
  const serviceCatalog = (item.discovery?.serviceCatalogDraft?.services || []).map((service) => ({
    ...service,
    notes: `${service.notes || ""} 识别草稿 ${item.id} 修订 ${item.revision}；保存不会创建接入点或切换路由。`.trim()
  }));
  if (!serviceCatalog.length) return showAdminNotice("当前识别结果没有可填入的结构化服务目录。");
  openModelRelayDialog({ ...provider, serviceCatalog });
}

function modelRelayServiceEditorId() {
  return `service-${crypto.randomUUID()}`;
}

function addModelRelayServiceEditor(value = {}) {
  if (!nodes.modelRelayServiceCatalogList) return;
  const editor = document.createElement("fieldset");
  editor.className = "model-relay-service-editor";
  editor.dataset.serviceId = value.id || modelRelayServiceEditorId();
  editor.innerHTML = `
    <legend>站点服务</legend>
    <button class="model-relay-remove-service" type="button" aria-label="移除服务">移除</button>
    <div class="task-form-grid">
      <label>服务标识<input name="serviceId" maxlength="160" pattern="[A-Za-z0-9][A-Za-z0-9._:-]*" value="${escapeHtml(value.id || editor.dataset.serviceId)}" required></label>
      <label>名称<input name="serviceDisplayName" maxlength="160" value="${escapeHtml(value.displayName || "")}" required></label>
      <label>模态<select name="serviceModality">${Object.entries(modelRelayServiceModalityLabels).map(([id, label]) => `<option value="${id}" ${value.modality === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label>状态<select name="serviceAvailability">${Object.entries(modelRelayServiceAvailabilityLabels).map(([id, label]) => `<option value="${id}" ${value.availability === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="wide">模型族（每行一项）<textarea name="serviceModelFamilies" rows="2">${escapeHtml((value.modelFamilies || []).join("\n"))}</textarea></label>
      <label class="wide">支持操作（每行一项）<textarea name="serviceOperations" rows="2">${escapeHtml((value.operations || []).join("\n"))}</textarea></label>
      <label class="wide">来源网址<input name="serviceSourceUrl" type="url" maxlength="2048" value="${escapeHtml(value.sourceUrl || "")}" placeholder="https://..."></label>
      <label>核对日期<input name="serviceVerifiedAt" type="date" value="${escapeHtml(value.verifiedAt || "")}"></label>
      <label class="wide">备注<textarea name="serviceNotes" rows="2" maxlength="1000">${escapeHtml(value.notes || "")}</textarea></label>
    </div>`;
  editor.querySelector(".model-relay-remove-service").addEventListener("click", () => editor.remove());
  nodes.modelRelayServiceCatalogList.append(editor);
}

function collectModelRelayServiceCatalog() {
  return Array.from(nodes.modelRelayServiceCatalogList?.querySelectorAll(".model-relay-service-editor") || []).map((editor) => ({
    id: editor.querySelector('[name="serviceId"]').value.trim(),
    modality: editor.querySelector('[name="serviceModality"]').value,
    displayName: editor.querySelector('[name="serviceDisplayName"]').value.trim(),
    modelFamilies: editor.querySelector('[name="serviceModelFamilies"]').value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
    operations: editor.querySelector('[name="serviceOperations"]').value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
    availability: editor.querySelector('[name="serviceAvailability"]').value,
    sourceUrl: editor.querySelector('[name="serviceSourceUrl"]').value.trim(),
    verifiedAt: editor.querySelector('[name="serviceVerifiedAt"]').value,
    notes: editor.querySelector('[name="serviceNotes"]').value.trim()
  }));
}

function appendRelayMediaTest(card, provider) {
  const cached = relayWorkbench.media.get(provider.id);
  if (cached && (cached.dataset.providerRevision === String(provider.appliedRevision) || cached.querySelector('[name="media-task"]')?.value)) { card.append(cached); return; }
  const labels = {video_generation:"视频生成", speech_synthesis:"语音合成 TTS", speech_recognition:"语音识别 STT"};
  const choices = (provider.appliedConnections || []).filter(connection => connection.enabled !== false && connection.apiKeyConfigured)
    .flatMap(connection => (connection.models || []).filter(model => model.enabled && model.available)
      .flatMap(model => (model.operations || []).filter(operation => labels[operation]).map(operation => ({connection, model, operation}))));
  const panel = document.createElement("details");
  panel.className = "relay-media-test";
  panel.dataset.providerRevision = String(provider.appliedRevision);
  relayWorkbench.media.set(provider.id, panel);
  panel.innerHTML = `<summary>视频 / 音频单项测试</summary><p>只测试已应用配置。会产生真实费用，保存配置不会触发调用；价格以供应商为准，不自动重试。</p>${choices.length ? `<label>接入点 / 模型 / 操作<select name="media-choice">${choices.map((choice,index) => `<option value="${index}">${escapeHtml(choice.connection.displayName)} / ${escapeHtml(choice.model.upstreamModel)} / ${labels[choice.operation]}</option>`).join("")}</select></label><label>提示词或语音文本<textarea name="media-text" maxlength="4000"></textarea></label><label data-media-voice>音色<input name="media-voice" placeholder="按该模型文档填写"></label><label data-media-file>音频文件（最大25 MiB）<input name="media-file" type="file" accept="audio/*"></label><label data-media-duration>视频时长（秒）<input name="media-duration" type="number" min="1" max="120" value="4"></label><button type="button" data-action="media-submit">确认费用后单次调用</button>` : "<p>暂无已应用且满足操作约束的媒体模型。请先配置模型、接口和账号权限，再应用草稿。</p>"}<label>操作记录 ID<input name="media-task" placeholder="media:请求ID"></label><button type="button" data-action="media-query">只查询记录（不重新生成）</button><p class="relay-media-result" role="status"></p>`;
  card.append(panel);
  const output = panel.querySelector(".relay-media-result");
  const taskInput = panel.querySelector('[name="media-task"]');
  const render = result => {
    output.textContent = `状态：${({queued:"排队中",running:"生成中",succeeded:"成功",failed:"失败",submitting:"提交中",submission_uncertain:"提交结果不确定，请核查上游记录，勿重提"})[result.status] || result.status || "已返回"}${result.text ? ` · ${result.text}` : ""}${result.code ? ` · ${result.code}` : ""}`;
    if (result.audioBase64) {
      const audio = document.createElement("audio"); audio.controls = true;
      audio.src = `data:${result.contentType};base64,${result.audioBase64}`; output.append(audio);
    }
    if (result.url && /^https:\/\//.test(result.url)) {
      const link = document.createElement("a"); link.href = result.url; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "查看视频结果"; output.append(link);
    }
  };
  panel.querySelector('[data-action="media-query"]').addEventListener("click", async event => {
    const taskId = taskInput.value.trim();
    if (!taskId) return;
    event.target.disabled = true;
    try {
      const result = await requestJson(`/api/admin/model-relays/providers/${encodeURIComponent(provider.id)}/operation?taskId=${encodeURIComponent(taskId)}`);
      render(result);
    } catch(error) { output.textContent = `查询失败：${error.message}；不会重新提交。`; }
    finally { event.target.disabled = false; }
  });
  if (!choices.length) return;
  const select = panel.querySelector('[name="media-choice"]');
  const refresh = () => {
    const operation = choices[Number(select.value)].operation;
    panel.querySelector('[data-media-voice]').hidden = operation !== "speech_synthesis";
    panel.querySelector('[data-media-file]').hidden = operation !== "speech_recognition";
    panel.querySelector('[data-media-duration]').hidden = operation !== "video_generation";
  };
  select.addEventListener("change",refresh); refresh();
  panel.querySelector('[data-action="media-submit"]').addEventListener("click", async event => {
    const submit = event.currentTarget;
    if (submit.disabled) return;
    submit.disabled = true; select.disabled = true;
    let submitted = false;
    try {
    const {connection,model,operation} = choices[Number(select.value)];
    const input = {}; const text = panel.querySelector('[name="media-text"]').value.trim();
    if (operation === "speech_recognition") {
      const file = panel.querySelector('[name="media-file"]').files[0];
      if (!file || file.size > 25*1024*1024) return showAdminNotice("请选择不超过25 MiB的音频文件");
      input.file = {filename:file.name,contentType:file.type,base64:await new Promise((resolve,reject) => {const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=()=>reject(new Error("音频文件读取失败"));reader.readAsDataURL(file);})};
    } else if (operation === "speech_synthesis") {
      input.input = text; input.voice = panel.querySelector('[name="media-voice"]').value.trim();
      if (!text || !input.voice) return showAdminNotice("请填写语音文本和音色");
    } else {
      if (!text) return showAdminNotice("请填写提示词");
      input.prompt = text;
      input[model.constraints?.videoOperation === "laozhang_sora" ? "seconds" : "duration"] = Number(panel.querySelector('[name="media-duration"]').value);
    }
    if (!confirm(`真实付费调用：${provider.displayName} / ${connection.displayName} / ${model.upstreamModel} / ${labels[operation]}，仅1次。费用按该账号实际计费，未设置价格上限。是否确认？`)) return;
    submitted = true;
    const requestId = crypto.randomUUID(); taskInput.value = `media:${requestId}`;
    output.textContent = "提交中，请保留操作记录ID。结果不确定时只查询，不自动重试。";
    try {
      const result = await requestJson(`/api/admin/model-relays/connections/${encodeURIComponent(connection.connectionId)}/operation`, {method:"POST", body:JSON.stringify({requestId,expectedRevision:connection.providerRevision,model:model.upstreamModel,operation,input,feeConfirmed:true,confirmation:`${connection.connectionId}/${model.upstreamModel}/${operation}/1`})});
      render(result);
    } catch(error) { output.textContent = `${error.message}；操作ID已保留，请先查询记录和上游账单，勿重复提交。`; }
    // Keep this single-call control locked even after uncertain responses.
    } catch(error) { output.textContent = error.message || "输入文件读取失败，未提交"; }
    finally { if (!submitted) {submit.disabled=false;select.disabled=false;} }
  });
}

let relaySetup = null;

function showRelayBindingBlockers(session, routes) {
  const host=session.dialog.querySelector("[data-setup-bindings]");
  host.hidden=!routes.length;
  host.replaceChildren();
  if(!routes.length)return;
  setupStatus(session,"暂不能停用或移除：以下主站功能仍绑定这些模型。");
  host.innerHTML='<p>先切换到其他模型，或清空不再使用的用途绑定。当前模型选择会保留，处理后可返回继续。</p>';
  for(const route of new Map(routes.map(route=>[route.routeId,route])).values()){
    const connection=modelRelayConnectionById(route.connectionId) || session.connection;
    const provider=modelRelayProviderById(connection.providerId) || session.source;
    const label=modelRelayRouteLabels[route.routeId] || route.routeId;
    const model=route.model || connection.modelMap?.[route.routeId] || "未配置模型";
    const row=document.createElement("div");row.className="relay-binding-reference";
    row.innerHTML=`<div><strong>主站功能：${escapeHtml(label)}</strong><p>站点：${escapeHtml(provider.displayName || provider.id)} → 接入点：${escapeHtml(connection.displayName || connection.id)} → 模型：<code>${escapeHtml(model)}</code></p></div><button type="button" data-binding-go aria-label="前往处理绑定：${escapeHtml(label)}">前往处理绑定</button>`;
    row.querySelector("button").addEventListener("click",()=>openRelayBindingRoute(session,route.routeId));
    host.append(row);
  }
  host.scrollIntoView({block:"nearest"});
}
function openRelayBindingRoute(session, routeId) {
  if(session.busy || session.uncertain)return;
  session.suspended=true;session.bindingRouteId=routeId;
  session.dialog.close();
  document.querySelector("#relayWorkbenchDetail")?.close();
  relayWorkbenchPage("routes");
  const banner=document.createElement("section");banner.className="relay-binding-return";banner.setAttribute("aria-label","返回模型配置");
  banner.innerHTML=`<div><strong>正在处理模型引用</strong><p data-binding-return-status>已保留 ${escapeHtml(session.source.displayName)} / ${escapeHtml(session.connection.displayName)} 的未提交修改。处理完绑定后，返回继续停用或移除。</p></div><button type="button" data-binding-return>返回模型配置</button>`;
  document.querySelector('[data-relay-panel="routes"]').before(banner);session.bindingBanner=banner;
  banner.querySelector("button").addEventListener("click",()=>resumeRelaySetup(session));
  for(const card of document.querySelectorAll(".relay-route-card")){
    card.classList.toggle("relay-route-target",card.dataset.routeId===routeId);
    if(card.dataset.routeId===routeId){attachRelayBindingReturn(card,session);card.scrollIntoView({block:"center"});card.focus({preventScroll:true});}
  }
}
function attachRelayBindingReturn(card,session) {
  const footer=document.createElement("div");footer.className="relay-binding-route-return";
  footer.innerHTML='<p data-binding-return-status>处理后返回模型配置，继续确认停用或移除。</p><button type="button" data-binding-return>返回模型配置</button>';
  footer.querySelector("button").disabled=Boolean(session.busy || session.bindingBusy);
  footer.querySelector("button").addEventListener("click",()=>resumeRelaySetup(session));card.append(footer);
}
function relayBindingReturnFeedback(session,message) {
  session.bindingBanner.querySelector("[data-binding-return-status]").textContent=message;
  document.querySelectorAll(".relay-binding-route-return [data-binding-return-status]").forEach(node=>{node.textContent=message;});
}
async function resumeRelaySetup(session) {
  if(session.busy || session.bindingBusy)return;
  session.busy=true;setRelayBindingBusy(true);relayBindingReturnFeedback(session,"正在核对最新绑定，模型修改尚未提交…");
  try{
    await reloadModelRelays();
    const current=modelRelayProviderById(session.source.id);
    session.configConflict=!current || current.revision!==session.source.revision || current.appliedRevision!==session.source.appliedRevision;
    session.suspended=false;session.bindingBanner.remove();session.bindingBanner=null;
    document.querySelector("#relayWorkbenchDetail")?.close();
    relayWorkbenchPage("stations");
    session.dialog.showModal();session.step=2;showRelaySetupStep(session);
    if(prepareRelaySetupSummary(session))setupStatus(session,"绑定已核对，当前修改已保留。点击“下一步：预览影响”继续确认。");
    document.querySelectorAll(".relay-route-target").forEach(card=>card.classList.remove("relay-route-target"));
    document.querySelectorAll(".relay-binding-route-return").forEach(node=>node.remove());
  }catch{relayBindingReturnFeedback(session,"无法读取最新绑定，未提交模型修改。请稍后再次点击返回重试。");}
  finally{session.busy=false;session.bindingBusy=false;setRelayBindingBusy(false);}
}
function setRelayBindingBusy(busy) {
  if(!relaySetup?.suspended)return;
  relaySetup.bindingBusy=busy;
  document.querySelectorAll("[data-binding-return]").forEach(button=>{button.disabled=busy;});
}

const relayDismissBindings = new WeakSet();
let relayLegacySession = null;
function relayLegacySnapshot() {
  return JSON.stringify([...nodes.modelRelayForm.querySelectorAll("input,select,textarea")].map(input=>[input.name,input.type==="checkbox"?input.checked:input.value]));
}
function requestRelayLegacyClose() {
  if(!relayLegacySession)return;
  if(nodes.modelRelayForm.querySelector('[type="submit"]').disabled){document.querySelector("#modelRelaySaveStatus").textContent="正在处理草稿，请等待结果后退出。";return;}
  if(relayLegacySnapshot()===relayLegacySession.snapshot){nodes.modelRelayDialog.close();return;}
  nodes.modelRelayDialog.querySelector("[data-legacy-discard-prompt]").hidden=false;
  nodes.modelRelayDialog.querySelector("[data-legacy-keep]").focus();
}
function wireRelayDialogDismiss(dialog, dismiss) {
  if(relayDismissBindings.has(dialog))return;
  relayDismissBindings.add(dialog);
  const outside=event=>{const rect=dialog.getBoundingClientRect();return event.target===dialog && (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom);};
  let startedOutside=false;
  dialog.addEventListener("pointerdown",event=>{startedOutside=outside(event);});
  dialog.addEventListener("click",event=>{if(startedOutside && outside(event))dismiss();startedOutside=false;});
  dialog.addEventListener("cancel",event=>{event.preventDefault();dismiss();});
}
function relaySetupSnapshot(session) {
  const fields=[...session.dialog.querySelectorAll('[name^="setup-"]')].filter(input=>!['setup-search','setup-pending','setup-manual-type'].includes(input.name));
  return JSON.stringify([fields.map(input=>[input.name,input.type==="checkbox"?input.checked:input.value]),session.rows.filter(row=>row.original||row.manual||row.selected).map(row=>[row.selected,row.model])]);
}
function requestRelaySetupClose(session) {
  if(session.busy){setupStatus(session,"正在处理，请等待结果后再退出。");return;}
  if(session.uncertain && !session.completed){setupStatus(session,"提交结果尚未核实，请先查询接入结果，避免丢失原操作编号。");return;}
  if(session.completed || relaySetupSnapshot(session)===session.initialSnapshot){session.dialog.close();return;}
  session.dialog.querySelector("[data-setup-discard-prompt]").hidden=false;
  session.dialog.querySelector("[data-setup-keep]").focus();
}
function openRelaySetup(provider = null, connectionId = "", options = {}) {
  if (provider?.revision > 0 && provider.revision !== provider.appliedRevision) {
    const target=document.querySelector("#relayWorkbenchStatus");
    if(target)target.textContent="该站点有未应用的整站草稿，请先进入站点详情处理。";
    if(!document.querySelector("#relayWorkbenchDetail")?.open)openRelayWorkbench(provider.id,"models");
    relayCatalogMessage("请先展开下方“处理未应用草稿”核对并应用，再继续配置；本次未执行更改。");
    return;
  }
  if (relaySetup) { if(relaySetup.suspended)relaySetup.bindingBanner.querySelector("button").focus(); return; }
  const source = provider ? structuredClone(provider) : {id:`relay-${crypto.randomUUID()}`,displayName:"",enabled:true,revision:0,connections:[],serviceCatalog:[]};
  const connection = structuredClone(source.connections.find(item=>item.id===connectionId) || {
    id:`endpoint-${crypto.randomUUID()}`,displayName:source.connections.length ? `接入点 ${source.connections.length+1}` : "默认接入点",baseUrl:"",compatibilityMode:"openai",enabled:true,models:[],capabilities:{},modelMap:{}
  });
  const dialog=document.createElement("dialog"); dialog.id="relaySetupDialog"; dialog.className="relay-setup-dialog";
  const session={dialog,source,connection,returnFocus:document.activeElement,step:options.step===1 ? 1 : provider && connectionId ? 2 : 1,sequence:0,stale:false,discoveryLoaded:false,busy:false,uncertain:false,
    rows:(connection.models || []).map(model=>({key:crypto.randomUUID(),model:structuredClone(model),selected:true}))};
  relaySetup=session;
  dialog.setAttribute("aria-labelledby","relaySetupTitle");
  dialog.innerHTML=`<header class="relay-setup-header"><div><small>${provider ? escapeHtml(source.displayName)+" / "+escapeHtml(connection.displayName) : "连接 → 选择模型 → 确认生效"}</small><h2 id="relaySetupTitle">${provider ? connectionId ? options.step===1 ? "修改连接" : "管理模型" : "添加接入点" : "新增中转站"}</h2></div><button type="button" data-setup-close aria-label="关闭接入流程">关闭</button></header>
    <ol class="relay-setup-steps"><li data-setup-indicator="1">1 连接设置</li><li data-setup-indicator="2">2 获取与选择模型</li><li data-setup-indicator="3">3 预览并确认</li></ol>
    <p id="relaySetupStatus" class="relay-setup-status" role="status" aria-live="polite" tabindex="-1"></p>
    <section data-setup-bindings hidden class="relay-binding-blockers" aria-label="阻止停用或移除的绑定"></section>
    <section data-setup-discard-prompt hidden class="relay-discard-prompt" aria-label="退出确认"><p>有未保存的修改。退出后这些输入将丢失。</p><button type="button" data-setup-keep>继续编辑</button><button type="button" data-setup-discard>放弃修改并退出</button></section>
    <section data-setup-step="1"><h3>填写服务商提供的连接信息</h3><p>${provider ? "当前站点固定；为这个账号或 API 地址配置连接。" : "一个中转站代表一个服务商。首次接入会同时创建默认接入点。"}</p><div class="task-form-grid">
      <label>站点名称<input name="setup-site" maxlength="160" required ${provider ? "readonly" : ""} value="${escapeHtml(source.displayName)}"></label>
      <label>接入点名称<input name="setup-name" maxlength="80" required value="${escapeHtml(connection.displayName)}" placeholder="如：默认接入点"></label>
      <label class="wide">API 地址<input name="setup-url" type="url" required value="${escapeHtml(connection.baseUrl)}" placeholder="https://api.example.com/v1"></label>
      <label>兼容协议<select name="setup-mode">${modelRelayModes.map(([id,label])=>`<option value="${id}" ${connection.compatibilityMode===id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <div class="relay-key-state">
        <div><strong>API Key</strong> <span class="badge ${connection.apiKeyConfigured ? "ok" : "unknown"}">${connection.apiKeyConfigured ? "已配置" : "未配置"}</span></div>
        <p id="relaySetupCredentialHint">${connection.apiKeyConfigured ? "未填写新密钥时保留原密钥。实际调用状态请查看调用检测。" : "需要凭据的接口可在这里填写密钥。保存后可单独检测调用。"}</p>
        ${connection.apiKeyConfigured ? '<button type="button" data-setup-replace-key aria-controls="relaySetupCredentialInput" aria-expanded="false">更换密钥</button>' : ""}
        <label id="relaySetupCredentialInput" ${connection.apiKeyConfigured ? "hidden" : ""}>${connection.apiKeyConfigured ? "新 API Key" : "API Key"}<input name="setup-key" type="password" autocomplete="off" aria-describedby="relaySetupCredentialHint"></label>
      </div>
      <label><input name="setup-provider-enabled" type="checkbox" ${source.enabled!==false?"checked disabled":""}>启用此站点</label>
      <label><input name="setup-connection-enabled" type="checkbox" ${connection.enabled!==false?"checked":""}>启用此接入点</label>
    </div><p>密钥由服务端加密保存，浏览器不持久保存。读取模型目录不会发起付费生成。</p></section>
    <section data-setup-step="2"><div class="relay-setup-model-head"><div><h3>选择要接入的模型</h3><p>勾选代表保留或接入；启用状态单独核对。未勾选的已有模型将被移除接入配置。</p></div><button type="button" data-setup-discover>获取站点模型（非付费）</button></div>
      <div class="relay-catalog-toolbar"><label>搜索模型<input type="search" name="setup-search" placeholder="搜索上游模型名"></label><details class="relay-setup-bulk"><summary>批量选择</summary><button type="button" data-setup-select>全选筛选结果</button><button type="button" data-setup-unselect>取消筛选结果勾选</button></details><label class="relay-evidence-filter"><input type="checkbox" name="setup-pending">仅显示待处理</label><span data-setup-count role="status"></span></div>
      <p data-setup-discovery-note>可获取站点目录，也可在下方人工添加。不支持目录的站点无需反复尝试。</p>
      <div class="relay-setup-models"></div>
      <details class="relay-setup-manual-wrap"><summary>目录没有找到？手动添加模型</summary><fieldset class="relay-setup-manual"><legend>人工添加模型</legend><label>上游模型名<input name="setup-manual-name" maxlength="120" placeholder="填写站点实际模型 ID"></label><label>能力<select name="setup-manual-type">${Object.entries(modelRelayCapabilityLabels).map(([id,label])=>`<option value="${id}">${label}</option>`).join("")}</select></label><button type="button" data-setup-manual>添加并勾选</button></fieldset></details>
    </section>
    <section data-setup-step="3"><h3>确认本次更改</h3><div data-setup-summary></div><p>确认后所选接入配置立即生效，但不会替你切换主站功能路由。目录可用不代表真实调用已验证。</p></section>
    <section data-setup-complete hidden><h3>接入配置已生效</h3><p>模型已归入当前站点的接入点，可返回查看；需要主站使用时再绑定功能。</p><button type="button" data-setup-catalog>返回此站点，查看模型</button><button type="button" data-setup-routes>去绑定主站功能</button></section>
    <footer class="relay-setup-footer"><div class="relay-setup-submit-meta" data-setup-submit-meta hidden><strong class="relay-setup-submit-state" data-setup-submit-state></strong> <code data-setup-operation-id hidden></code></div><button type="button" data-setup-cancel>取消</button><button type="button" data-setup-back>上一步</button><button type="button" data-setup-next class="primary">下一步</button><button type="button" data-setup-check hidden>查询接入结果（不重试提交）</button></footer>`;
  document.body.append(dialog);
  const field=name=>dialog.querySelector(`[name="setup-${name}"]`);
  dialog.querySelector("[data-setup-replace-key]")?.addEventListener("click", event => {
    const toggle = event.currentTarget;
    const inputGroup = dialog.querySelector("#relaySetupCredentialInput");
    const opening = inputGroup.hidden;
    inputGroup.hidden = !opening;
    toggle.setAttribute("aria-expanded", String(opening));
    toggle.textContent = opening ? "取消更换" : "更换密钥";
    if (opening) field("key").focus();
    else if (field("key").value) {
      field("key").value = "";
      field("key").dispatchEvent(new Event("input"));
    }
  });
  for (const name of ["url","mode","key"]) field(name).addEventListener("input",()=>{
    session.sequence++; session.stale=session.discoveryLoaded;
    for (const row of session.rows) invalidateRelayModelEvidence(row);
    session.rows=session.rows.filter(row=>row.original || row.manual);
    if (name==="mode") for (const row of session.rows) if(row.model.modality!=="llm") row.model.adapterId=field("mode").value;
    setupStatus(session,"连接参数已修改，请重新获取目录或人工添加模型；旧目录结果不能提交。"); renderRelaySetupRows(session);
  });
  session.rows.forEach(row=>row.original=true);
  session.initialSnapshot=relaySetupSnapshot(session);
  field("search").addEventListener("input",()=>renderRelaySetupRows(session));
  field("pending").addEventListener("change",()=>renderRelaySetupRows(session));
  for(const action of ["close","cancel"])dialog.querySelector(`[data-setup-${action}]`).addEventListener("click",()=>requestRelaySetupClose(session));
  wireRelayDialogDismiss(dialog,()=>requestRelaySetupClose(session));
  dialog.querySelector("[data-setup-keep]").addEventListener("click",()=>{dialog.querySelector("[data-setup-discard-prompt]").hidden=true;dialog.querySelector("[data-setup-cancel]").focus();});
  dialog.querySelector("[data-setup-discard]").addEventListener("click",()=>{if(!session.busy && !session.uncertain)dialog.close();});
  dialog.addEventListener("close",()=>{if(session.suspended)return;clearTimeout(session.discoveryRetryTimer);session.sequence++;field("key").value="";relaySetup=null;dialog.remove();if(session.returnFocus?.isConnected)session.returnFocus.focus();else document.querySelector('#relayWorkbenchDetail[open] [data-relay-close]')?.focus();});
  dialog.querySelector("[data-setup-back]").addEventListener("click",()=>{if(session.busy || session.uncertain)return;session.step--;showRelaySetupStep(session);});
  dialog.querySelector("[data-setup-next]").addEventListener("click",async()=>{
    if(session.busy || session.uncertain)return;
    if(session.step===1){if(!validateRelaySetupConnection(session))return; session.step=2;}
    else if(session.step===2){if(!prepareRelaySetupSummary(session))return;session.step=3;}
    else {await confirmRelaySetup(session);return;}
    showRelaySetupStep(session);
  });
  dialog.querySelector("[data-setup-discover]").addEventListener("click",()=>discoverRelaySetup(session));
  for(const action of ["select","unselect"])dialog.querySelector(`[data-setup-${action}]`).addEventListener("click",()=>{
    const query=field("search").value.toLowerCase();for(const row of session.rows)if(row.model.upstreamModel.toLowerCase().includes(query)&&(!field("pending").checked||relayEvidenceNeedsReview(row)))row.selected=action==="select";renderRelaySetupRows(session);
  });
  dialog.querySelector("[data-setup-manual]").addEventListener("click",()=>{
    const name=field("manual-name").value.trim(),type=field("manual-type").value;
    if(!name)return setupStatus(session,"请填写站点实际的上游模型名。");
    if(session.rows.some(row=>row.model.upstreamModel===name&&row.model.modality===type))return setupStatus(session,"该模型已在列表中，请直接勾选。");
    session.rows.push({key:crypto.randomUUID(),selected:true,manual:true,model:{id:`model-${crypto.randomUUID()}`,upstreamModel:name,modality:type,adapterId:type==="llm"?"openai":field("mode").value,operations:[],enabled:true,source:"manual_configuration"}});
    field("manual-name").value="";field("search").value="";renderRelaySetupRows(session);setupStatus(session,"人工模型已勾选，请核对操作和启用状态后进入确认。");
  });
  dialog.querySelector("[data-setup-catalog]").addEventListener("click",async()=>{
    if(session.busy)return;session.busy=true;
    try{await reloadModelRelays();dialog.close();relayWorkbenchPage("stations");openRelayWorkbench(source.id,"models");}
    catch{setupStatus(session,"配置已生效，但站点读取失败。请稍后再次点击返回，不要重复保存。");}
    finally{session.busy=false;}
  });
  dialog.querySelector("[data-setup-routes]").addEventListener("click",()=>{dialog.close();document.querySelector("#relayWorkbenchDetail")?.close();relayWorkbenchPage("routes");});
  dialog.querySelector("[data-setup-check]").addEventListener("click",()=>checkRelaySetupResult(session));
  if(options.change){
    const selected=new Set(options.change.keys);
    for(const row of session.rows){const key=encodeURIComponent(JSON.stringify([source.id,connection.id,row.model.id || row.model.upstreamModel]));if(selected.has(key)){if(options.change.action==="remove")row.selected=false;else row.model.enabled=options.change.action==="enable";}}
    if(prepareRelaySetupSummary(session))session.step=3;
  }
  if(options.modelId){const target=session.rows.find(row=>row.model.id===options.modelId);if(target)field("search").value=target.model.upstreamModel;}
  renderRelaySetupRows(session);showRelaySetupStep(session);dialog.showModal();
}

function setupStatus(session,message){session.dialog.querySelector("#relaySetupStatus").textContent=message;}

function setRelaySubmitState(session, tone = "", label = "", message, { focus = false, checking = false } = {}) {
  const { dialog } = session;
  const meta = dialog.querySelector("[data-setup-submit-meta]");
  const stateLabel = dialog.querySelector("[data-setup-submit-state]");
  const id = dialog.querySelector("[data-setup-operation-id]");
  const confirm = dialog.querySelector("[data-setup-next]");
  const back = dialog.querySelector("[data-setup-back]");
  const check = dialog.querySelector("[data-setup-check]");
  const status = dialog.querySelector("#relaySetupStatus");
  meta.hidden = !tone;
  stateLabel.dataset.tone = tone;
  stateLabel.textContent = label;
  id.hidden = tone !== "uncertain";
  id.textContent = tone === "uncertain" ? session.submitted?.requestId || "" : "";
  status.dataset.tone = tone;
  confirm.disabled = tone === "saving" || tone === "uncertain" || session.configConflict === true;
  if (session.step === 3) confirm.textContent = tone === "saving" ? "正在保存…" : "确认并生效";
  back.disabled = tone === "saving" || tone === "uncertain";
  check.hidden = tone !== "uncertain";
  check.disabled = checking;
  check.textContent = checking ? "正在查询回执…" : "查询接入结果（不重试提交）";
  if (message) setupStatus(session, message);
  if (focus) status.focus();
}
function validateRelaySetupConnection(session){
  for(const name of ["site","name","url"]){const input=session.dialog.querySelector(`[name="setup-${name}"]`);if(!input.reportValidity())return false;}
  return true;
}
function showRelaySetupStep(session){
  setRelaySubmitState(session);
  session.dialog.querySelectorAll("[data-setup-step]").forEach(section=>section.hidden=Number(section.dataset.setupStep)!==session.step);
  session.dialog.querySelectorAll("[data-setup-indicator]").forEach(item=>{item.setAttribute("aria-current",Number(item.dataset.setupIndicator)===session.step ? "step" : "false");});
  session.dialog.querySelector("[data-setup-back]").hidden=session.step===1;
  session.dialog.querySelector("[data-setup-next]").textContent=session.step===3 ? "确认并生效" : session.step===1 ? "下一步：选择模型" : "下一步：预览影响";
  const heading=session.dialog.querySelector(`[data-setup-step="${session.step}"] h3`);
  if(heading){heading.tabIndex=-1;heading.focus();}
}
function relayEvidenceField(row,field){
  const manual=row.manualFields;
  if(manual && Object.hasOwn(manual,field))return {status:"manual",value:manual[field],evidence:[]};
  return field==="modality" ? row.identification?.modality : row.identification?.operations?.[field];
}
function relayEvidenceNeedsReview(row){
  if(!row.identification)return !row.original && !(row.model.operations || []).length;
  const type=relayEvidenceField(row,"modality");
  if(!["confirmed","manual"].includes(type?.status))return true;
  return (modelRelayCapabilityOperations[row.model.modality] || []).some(op=>!["confirmed","manual"].includes(relayEvidenceField(row,op)?.status)) || (row.identification.unsupported?.length>0&&!row.manualUnsupportedReviewed);
}
function invalidateRelayModelEvidence(row){
  row.operationSuggestion=null;
  if(row.identification){
    row.identification=null;row.manualFields={};
    row.model.modality="";row.model.operations=[];row.model.source="manual_configuration";row.model.verifiedAt="";
    row.evidenceInvalidated=true;
  }
}
function changeRelayModelType(row,type,mode){
  row.model.modality=type;row.model.adapterId=type==="llm"?"openai":mode;
  row.manualFields={...(row.manualFields || {}),modality:type};
  // Preserve only individually evidenced operations, never default all operations from a type.
  row.model.operations=(modelRelayCapabilityOperations[type] || []).filter(op=>{
    const field=relayEvidenceField(row,op);return ["confirmed","manual"].includes(field?.status)&&field.value===true;
  });
  row.manual=true;
}
function relayModelEvidenceHtml(row,labels){
  const evidence=row.identification;
  if(!evidence)return row.evidenceInvalidated?'<p class="relay-evidence-note">模型或连接已变化，旧识别依据已失效。请重新获取或人工核对。</p>':"";
  const type=relayEvidenceField(row,"modality");
  const fields=[["modality","模型类型",type],...(modelRelayCapabilityOperations[row.model.modality]||[]).map(op=>[op,labels[op],relayEvidenceField(row,op)])];
  const status={confirmed:"有依据",pending:"待确认",conflict:"证据冲突",manual:"人工确认"};
  const sources={account_model_metadata:"接口显式元数据",existing_model_metadata:"已保存配置",apimart_model_category:"ApiMart 分类/能力标签",apimart_documented_image_profile:"ApiMart 官方模型文档",grsai_official_model_catalog:"GRSAI 官方模型目录"};
  const detail=fields.map(([key,label,current])=>{
    const original=key==="modality"?evidence.modality:evidence.operations?.[key];
    const facts=original?.evidence||[];
    return `<li><strong>${label}</strong><span class="relay-evidence-state" data-state="${escapeHtml(current?.status || "pending")}">${status[current?.status]||"待确认"}</span>${current?.status==="confirmed"&&typeof current.value==="boolean"?current.value?"已确认支持":"已确认不支持":""}<ul>${facts.length?facts.map(f=>`<li>${escapeHtml(sources[f.source]||f.source)} · <code>${escapeHtml(f.location)}</code> = ${escapeHtml(String(f.value))}${f.sourceUrl?` · <a href="${escapeHtml(f.sourceUrl)}" target="_blank" rel="noopener noreferrer">查看来源</a>`:""}${f.sha256?`<small>文档 SHA-256：${escapeHtml(f.sha256)}</small>`:""}</li>`).join(""):"<li>当前目录或文档没有提供可确认的字段依据。</li>"}</ul></li>`;
  }).join("");
  const missing=relayEvidenceNeedsReview(row);
  return `<div class="relay-model-evidence"><p><span class="relay-evidence-state" data-state="${evidence.status=== "conflict" && missing?"conflict":missing?"pending":"confirmed"}">${missing?evidence.status==="conflict"?"存在冲突，请核对":"部分字段待确认":"识别字段已核对"}</span>类型与操作分别判断；未勾选新候选不会接入。</p><details><summary>查看判断依据与待确认字段</summary><ul>${detail}</ul>${evidence.documentStatus==="unavailable"?"<p>官方文档暂不可用，已保留接口目录；没有用名称推测。</p>":""}${evidence.unsupported?.length?`<p>当前适配器或元数据尚不支持：${evidence.unsupported.map(escapeHtml).join("、")}。需核对协议或补充适配，不能视为可调用。</p>`:""}</details>${missing && row.model.modality?'<button type="button" data-row-confirm-fields>人工确认当前操作选择</button><small>只确认本行勾选/未勾选的操作，不接入、不保存。</small>':""}</div>`;
}

function renderRelaySetupRows(session){
  const dialog=session.dialog,query=dialog.querySelector('[name="setup-search"]').value.toLowerCase();
  const labels={text_generation:"文本生成",image_generation:"图像生成",image_edit:"参考图编辑",video_generation:"视频生成",speech_synthesis:"语音合成",speech_recognition:"语音识别"};
  const focused=document.activeElement,focusRow=focused?.closest?.("[data-setup-row]")?.dataset.setupRow;
  const focusSelector=focused?.matches?.("[data-row-type]")?"[data-row-type]":focused?.matches?.("[data-row-op]")?`[data-row-op="${focused.dataset.rowOp}"]`:focused?.matches?.("[data-row-confirm-fields]")?"[data-row-confirm-fields]":focused?.matches?.("[data-row-name]")?"[data-row-name]":"";
  const pendingOnly=dialog.querySelector('[name="setup-pending"]')?.checked;
  const visible=session.rows.filter(row=>row.model.upstreamModel.toLowerCase().includes(query)&&(!pendingOnly||relayEvidenceNeedsReview(row)));
  dialog.querySelector(".relay-setup-models").innerHTML=visible.map(row=>{
    const m=row.model,ops=modelRelayCapabilityOperations[m.modality] || [];
    const suggested=relayReferenceOperationSuggestion(m,row.operationSuggestion,dialog.querySelector('[name="setup-mode"]').value);
    return `<fieldset class="relay-setup-model" data-setup-row="${row.key}"><legend><label><input type="checkbox" data-row-selected ${row.selected?"checked":""}>${escapeHtml(m.upstreamModel)}</label></legend>
      <div class="relay-setup-row-fields"><label>上游模型 ID<input data-row-name maxlength="120" value="${escapeHtml(m.upstreamModel)}"></label><label>模型类型<select data-row-type><option value="">待分类，请选择</option>${Object.entries(modelRelayCapabilityLabels).map(([id,label])=>`<option value="${id}" ${m.modality===id?"selected":""}>${label}</option>`).join("")}</select></label><label><input type="checkbox" data-row-enabled ${m.enabled!==false?"checked":""}>确认后启用</label><small>${row.original ? "已接入配置" : "新接入候选"} · ${escapeHtml(m.adapterId || "协议随接入点解析")}</small></div>
      <div class="relay-setup-operations">${ops.map(op=>`<label><input type="checkbox" data-row-op="${op}" ${(m.operations || []).includes(op)?"checked":""}>${labels[op]}</label>`).join("")}</div>
      ${relayModelEvidenceHtml(row,labels)}
      ${suggested.length?`<div class="relay-profile-actions"><button type="button" data-row-adopt-operation aria-label="为 ${escapeHtml(m.upstreamModel)} 补齐参考图编辑">补齐参考图编辑（官方文档）</button><small>只补充本次草稿，预览并确认后生效。</small></div>`:""}
      ${m.modality==="video"?`<label>已核实的视频接口<select data-row-video><option value="">请选择</option>${["apimart_video","laozhang_sora","laozhang_seedance"].map(op=>`<option ${m.constraints?.videoOperation===op?"selected":""}>${op}</option>`).join("")}</select></label>`:""}
      ${m.modality==="audio"?`<label><input type="checkbox" data-row-audio ${m.constraints?.audioEndpointConfirmed?"checked":""}>已核实账号支持该音频接口</label>`:""}
      </fieldset>`;
  }).join("") || '<p class="empty-state">尚无匹配模型。获取目录或人工添加后，勾选要接入的模型。</p>';
  dialog.querySelector("[data-setup-count]").textContent=`已勾选 ${session.rows.filter(row=>row.selected).length} / ${session.rows.length} 项，当前显示 ${visible.length} 项`;
  dialog.querySelectorAll("[data-setup-row]").forEach(element=>{
    const row=session.rows.find(item=>item.key===element.dataset.setupRow);
    element.querySelector("[data-row-adopt-operation]")?.addEventListener("click",()=>{
      const updated=applyRelayReferenceOperationSuggestion(row.model,row.operationSuggestion,dialog.querySelector('[name="setup-mode"]').value);
      if(updated===row.model){renderRelaySetupRows(session);setupStatus(session,"模型或协议已变化，请重新获取目录后核对能力。");return;}
      row.model=updated;row.operationSuggestion=null;renderRelaySetupRows(session);
      setupStatus(session,"已补齐参考图编辑能力，尚未保存。请下一步预览并确认生效。");
    });
    element.querySelector("[data-row-confirm-fields]")?.addEventListener("click",()=>{
      row.manualFields={...(row.manualFields || {})};
      for(const op of modelRelayCapabilityOperations[row.model.modality] || []){
        if(!["confirmed","manual"].includes(relayEvidenceField(row,op)?.status))row.manualFields[op]=(row.model.operations || []).includes(op);
      }
      row.manualUnsupportedReviewed=true;row.manual=true;renderRelaySetupRows(session);setupStatus(session,"本行待确认操作已人工核对，尚未接入或保存；需主动勾选模型后预览确认。");
    });
    element.addEventListener("input",event=>{
      if(event.target.matches("[data-row-name]")){invalidateRelayModelEvidence(row);row.model.upstreamModel=event.target.value.trim();row.manual=true;}
    });
    element.addEventListener("change",event=>{
      const target=event.target;
      if(target.matches("[data-row-name]")){row.model.upstreamModel=target.value.trim();renderRelaySetupRows(session);return;}
      if(target.matches("[data-row-selected]"))row.selected=target.checked;
      if(target.matches("[data-row-enabled]"))row.model.enabled=target.checked;
      if(target.matches("[data-row-type]")){changeRelayModelType(row,target.value,dialog.querySelector('[name="setup-mode"]').value);renderRelaySetupRows(session);return;}
      if(target.matches("[data-row-op]")){
        row.model.operations=[...element.querySelectorAll("[data-row-op]:checked")].map(input=>input.dataset.rowOp);
        row.manualFields={...(row.manualFields || {}),[target.dataset.rowOp]:target.checked};row.manual=true;
        renderRelaySetupRows(session);return;
      }
      if(target.matches("[data-row-video]"))row.model.constraints={...row.model.constraints,videoOperation:target.value};
      if(target.matches("[data-row-audio]"))row.model.constraints={...row.model.constraints,audioEndpointConfirmed:target.checked};
      dialog.querySelector("[data-setup-count]").textContent=`已勾选 ${session.rows.filter(item=>item.selected).length} / ${session.rows.length} 项，当前显示 ${visible.length} 项`;
    });
  });
  if(focusRow&&focusSelector){
    const replacement=dialog.querySelector(`[data-setup-row="${focusRow}"] ${focusSelector}`);
    (replacement || dialog.querySelector('[name="setup-pending"]'))?.focus();
  }
}

let relaySetupDiscoveryReadyAt=0;
function updateRelaySetupDiscoveryButton(session){
  if(relaySetup!==session)return;
  const remaining=Math.max(0,relaySetupDiscoveryReadyAt-Date.now());
  const button=session.dialog.querySelector("[data-setup-discover]");
  button.disabled=session.busy || remaining>0;
  button.textContent=session.busy ? "正在获取站点模型…" : remaining>0 ? `请 ${Math.ceil(remaining/1000)} 秒后重试` : "获取站点模型（非付费）";
  clearTimeout(session.discoveryRetryTimer);
  if(remaining>0)session.discoveryRetryTimer=setTimeout(()=>updateRelaySetupDiscoveryButton(session),Math.min(remaining,1000));
}

async function discoverRelaySetup(session){
  if(session.busy || !validateRelaySetupConnection(session))return;
  if(Date.now()<relaySetupDiscoveryReadyAt){updateRelaySetupDiscoveryButton(session);setupStatus(session,"目录获取正在冷却，请稍候再试；已保留当前输入和模型。");return;}
  const dialog=session.dialog,field=name=>dialog.querySelector(`[name="setup-${name}"]`).value.trim();
  const sequence=++session.sequence;session.busy=true;relaySetupDiscoveryReadyAt=Date.now()+1500;updateRelaySetupDiscoveryButton(session);
  setupStatus(session,"正在只读获取站点目录，尚未保存站点或更改路由…");
  try{
    const result=await requestJson("/api/admin/model-relays/model-preview",{method:"POST",body:JSON.stringify({providerId:session.source.id,expectedRevision:session.source.revision,connection:{id:session.connection.id,baseUrl:field("url"),compatibilityMode:field("mode"),apiKey:field("key")}})});
    if(relaySetup!==session || sequence!==session.sequence)return;
    const discovery=result.discovery;
    if(!discovery)throw new Error("目录响应缺少模型数据");
    if(["failed","missing_credentials","manual_required"].includes(discovery.statusCategory)){
      setupStatus(session,`${relayDiscoveryCategoryLabels[discovery.statusCategory]}：${(discovery.limitations || []).join("、")}。可修改连接后重试，或直接人工添加。`);return;
    }
    session.rows=session.rows.filter(row=>row.original || row.manual);
    const existing=new Set(session.rows.map(row=>`${row.model.modality}:${row.model.upstreamModel}`));
    const models=[...(discovery.models || []),...(discovery.unclassifiedModels || []).map(item=>({...item,modality:"",operations:[]}))];
    for(const model of models){
      const key=`${model.modality}:${model.upstreamModel}`;
      const prior=session.rows.find(item=>item.model.upstreamModel===model.upstreamModel && (item.original || item.manual));
      if(prior){
        prior.operationSuggestion=model;
        if(!prior.manual){prior.identification=model.identification;prior.manualFields={};}
        continue;
      }
      if(existing.has(key)){
        const row=session.rows.find(item=>`${item.model.modality}:${item.model.upstreamModel}`===key);
        if(row)row.operationSuggestion=model;
        continue;
      }
      existing.add(key);
      const {identification,...safeModel}=model;
      session.rows.push({key:crypto.randomUUID(),selected:false,identification,manualFields:{},model:{...safeModel,id:model.id || `model-${crypto.randomUUID()}`,adapterId:model.modality==="llm"?"openai":field("mode"),enabled:true}});
    }
    session.discoveryLoaded=true;session.stale=false;renderRelaySetupRows(session);
    const directoryCount=new Set([...(discovery.models || []),...(discovery.unclassifiedModels || [])].map(item=>item.upstreamModel)).size;
    setupStatus(session,directoryCount ? `目录已获取，共 ${directoryCount} 项。已有模型保持，新候选请主动勾选并核对能力，尚未接入或启用。` : "站点返回空目录，可人工添加；没有创建空成功记录。");
  }catch(error){if(relaySetup===session && sequence===session.sequence){
    if(error.status===429){relaySetupDiscoveryReadyAt=Math.max(relaySetupDiscoveryReadyAt,Date.now()+2000);setupStatus(session,"目录请求暂时受限，请稍候再试；已保留当前输入和模型，不会自动重复提交。");}
    else setupStatus(session,`获取失败：${error.message}。可保留输入并重试，或人工添加。`);
  }}
  finally{session.busy=false;updateRelaySetupDiscoveryButton(session);}
}

function prepareRelaySetupSummary(session){
  showRelayBindingBlockers(session,[]);
  if(session.configConflict){setupStatus(session,"站点配置已被其他操作更新。当前输入仍保留，但不能覆盖新配置；请取消并重新进入此站点核对。");return false;}
  if(!validateRelaySetupConnection(session))return false;
  const selected=session.rows.filter(row=>row.selected);
  if(new Set(selected.map(row=>`${row.model.modality}:${row.model.upstreamModel}`)).size!==selected.length){setupStatus(session,"有重复的模型与能力组合，请修改后再确认。");return false;}
  for(const row of selected){
    if(row.identification && relayEvidenceNeedsReview(row) && (!row.original || row.manual)){
      setupStatus(session,`请先核对 ${row.model.upstreamModel} 的待确认或冲突字段；可展开判断依据，选择操作后人工确认。`);return false;
    }
    if(!row.model.upstreamModel || !modelRelayCapabilityOperations[row.model.modality] || !(row.model.operations || []).length){setupStatus(session,`请先为 ${row.model.upstreamModel || "所选模型"} 填写模型 ID、选择能力和支持操作。`);return false;}
  }
  if(!session.source.revision && !selected.length){setupStatus(session,"请至少勾选一个模型；不支持目录时可人工添加。");return false;}
  const old=session.connection.models || [],next=selected.map(row=>row.model);
  const removed=old.filter(model=>!next.some(item=>item.upstreamModel===model.upstreamModel&&item.modality===model.modality));
  const disabled=old.filter(model=>model.enabled!==false&&next.some(item=>item.upstreamModel===model.upstreamModel&&item.modality===model.modality&&item.enabled===false));
  const blocked=[...removed,...disabled].flatMap(model=>relayModelDependencies(session.connection,model));
  if(blocked.length){showRelayBindingBlockers(session,blocked);return false;}
  const added=next.filter(model=>!old.some(item=>item.upstreamModel===model.upstreamModel&&item.modality===model.modality));
  const referenceAdded=next.filter(model=>model.operations?.includes("image_edit")&&old.some(item=>item.upstreamModel===model.upstreamModel&&item.modality===model.modality&&!item.operations?.includes("image_edit")));
  const modeField=session.dialog.querySelector('[name="setup-mode"]');
  const protocolLabel=modeField.value==="apimart"&&next.length&&next.every(model=>model.modality==="image") ? "ApiMart 图像生成（异步任务）" : modeField.selectedOptions[0].textContent;
  session.dialog.querySelector("[data-setup-summary]").innerHTML=`<dl><dt>站点 / 接入点</dt><dd>${escapeHtml(session.dialog.querySelector('[name="setup-site"]').value)} / ${escapeHtml(session.dialog.querySelector('[name="setup-name"]').value)}</dd><dt>协议</dt><dd>${escapeHtml(protocolLabel)}</dd><dt>本次变化</dt><dd>新增 ${added.length} · 移除 ${removed.length} · 停用 ${disabled.length} · 确认后启用 ${next.filter(model=>model.enabled!==false).length}</dd>${referenceAdded.length?`<dt>新增支持操作</dt><dd>${referenceAdded.map(model=>`<code>${escapeHtml(model.upstreamModel)}</code>：参考图编辑`).join("、")}</dd>`:""}<dt>主站路由</dt><dd>不自动改变；现有 ${state.modelRelayRoutes.filter(route=>route.connectionId===session.connection.id).length} 项引用由服务端再次校验</dd></dl><ul>${next.map(model=>`<li><code>${escapeHtml(model.upstreamModel)}</code> · ${escapeHtml(modelRelayCapabilityLabels[model.modality])} · ${model.enabled===false?"停用":"启用"}</li>`).join("") || "<li>移除本接入点的全部模型配置；不删除历史修订或生成记录</li>"}</ul>${removed.length?`<p>将移除：${removed.map(model=>escapeHtml(model.upstreamModel)).join("、")}</p>`:""}`;
  setupStatus(session,"请核对本次变化。确认后统一生效，不需要再保存一次草稿。");return true;
}

function relaySetupPayload(session){
  const dialog=session.dialog,field=name=>dialog.querySelector(`[name="setup-${name}"]`).value.trim();
  const connection={...session.connection,displayName:field("name"),baseUrl:field("url"),compatibilityMode:field("mode"),enabled:dialog.querySelector('[name="setup-connection-enabled"]').checked,models:session.rows.filter(row=>row.selected).map(row=>structuredClone(row.model))};
  if(field("key"))connection.apiKey=field("key");
  const provider={...session.source,displayName:field("site"),enabled:dialog.querySelector('[name="setup-provider-enabled"]').checked,connections:session.source.connections.map(item=>item.id===connection.id?connection:structuredClone(item))};
  if(!provider.connections.some(item=>item.id===connection.id))provider.connections.push(connection);
  session.requestId ||= crypto.randomUUID();
  return {requestId:session.requestId,expectedRevision:session.source.revision,provider};
}
function relaySetupComplete(session){
  session.completed=true;session.uncertain=false;
  setRelaySubmitState(session, "success", "已生效", "已生效，主站路由未自动切换。");
  session.dialog.querySelector("[data-setup-discard-prompt]").hidden=true;
  session.dialog.querySelectorAll("[data-setup-step]").forEach(section=>section.hidden=true);
  session.dialog.querySelector("[data-setup-complete]").hidden=false;
  session.dialog.querySelector(".relay-setup-footer").hidden=true;
  session.dialog.querySelector('[name="setup-key"]').value="";
  session.submitted = null;
}
async function confirmRelaySetup(session){
  if(session.busy || session.uncertain || !prepareRelaySetupSummary(session))return;
  session.busy=true;session.submitted=relaySetupPayload(session);
  setRelaySubmitState(session, "saving", "保存中", "正在保存并生效，请勿重复提交…");
  try{
    const result=await requestJson(`/api/admin/model-relays/providers/${encodeURIComponent(session.source.id)}/configuration`,{method:"POST",body:JSON.stringify(session.submitted)});
    if(result.requestId!==session.submitted.requestId || !result.provider || result.provider.revision!==result.provider.appliedRevision)throw new Error("接入结果未确认");
    relaySetupComplete(session);
    try{await reloadModelRelays();}catch{setupStatus(session,"已确认生效，但目录刷新失败。请手动刷新，不要再次提交。");}
  }catch(error){
    const revisionConflict = error.status === 409 && error.code === "MODEL_RELAY_REVISION_CONFLICT";
    const rejected = [400, 401, 403, 404, 422].includes(error.status) || revisionConflict;
    if (rejected) {
      session.configConflict = revisionConflict;
      session.requestId = null;
      session.submitted = null;
      const next = revisionConflict ? "请重新打开此站点，核对最新配置后再提交。" : "请返回修改，当前生效配置保持不变。";
      setRelaySubmitState(session, "error", "未生效", `未生效：${error.message}。 ${next}`, { focus: true });
    } else {
      session.uncertain = true;
      // Only the request identifier is needed for readback. Discard the payload.
      session.submitted = { requestId: session.submitted.requestId };
      session.dialog.querySelector('[name="setup-key"]').value = "";
      setRelaySubmitState(session, "uncertain", "结果待核对", "提交结果需核对。提交已锁定，请查询原操作的结果，不自动重试。", { focus: true });
    }
  }finally{session.busy=false;}
}
async function checkRelaySetupResult(session){
  if(session.busy || !session.uncertain || !session.submitted)return;
  session.busy=true;
  setRelaySubmitState(session, "uncertain", "结果待核对", "正在查询原操作的回执…", { checking: true });
  try{
    const receipt=await requestJson(`/api/admin/model-relays/providers/${encodeURIComponent(session.source.id)}/configuration?requestId=${encodeURIComponent(session.submitted.requestId)}`);
    if(receipt.requestId!==session.submitted.requestId || !receipt.provider || receipt.provider.revision!==receipt.provider.appliedRevision)throw new Error("成功回执不完整");
    relaySetupComplete(session);
    try {
      await reloadModelRelays();
      const current=modelRelayProviderById(session.source.id);
      if(current?.revision!==receipt.provider.revision)setupStatus(session,"本次操作已确认成功；请以站点目录的当前配置为准。");
    } catch {
      setupStatus(session,"已确认生效，但目录刷新失败。请手动刷新，不要再次提交。");
    }
  }catch(error){
    const note = error.status === 404 ? "暂未找到成功回执。" : "暂时无法读取回执。";
    setRelaySubmitState(session, "uncertain", "结果待核对", `${note}原提交仍锁定，请稍后仅重试查询。`, { focus: true });
  }finally{session.busy=false;}
}

function openNewModelRelayProviderDialog() {
  openRelaySetup();
}

function modelRelayModesForProvider() {
  return modelRelayModes;
}

function addModelRelayConnectionEditor(value = {}) {
  if (!nodes.modelRelayConnectionList) return;
  const connectionId = value.id || value.connectionId || modelRelayEditorId();
  const editor = document.createElement("fieldset");
  editor.className = "model-relay-connection-editor";
  editor.dataset.connectionId = connectionId;
  const selectedCapabilities = value.capabilities || {};
  const modelMap = value.modelMap || {};
  const allowedModes = modelRelayModesForProvider();
  const compatibilityMode = allowedModes.some(([id]) => id === value.compatibilityMode)
    ? value.compatibilityMode
    : allowedModes[0]?.[0];
  editor.innerHTML = `
    <legend>接入点</legend>
    <button class="model-relay-remove-connection" type="button" aria-label="移除接入点">移除</button>
    <div class="task-form-grid">
      <label>接入点名称<input name="connectionDisplayName" maxlength="80" value="${escapeHtml(value.displayName || "")}" required></label>
      <label>兼容模式<select name="compatibilityMode">${allowedModes.map(([id, label]) => `<option value="${id}" ${compatibilityMode === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <label class="wide">Base URL<input name="baseUrl" type="url" autocomplete="off" value="${escapeHtml(value.baseUrl || "")}" required></label>
      <label class="wide">API Key（编辑时留空表示不更换）<input name="apiKey" type="password" autocomplete="new-password"></label>
      <label class="relay-enabled"><input name="connectionEnabled" type="checkbox" ${value.enabled !== false ? "checked" : ""}> 启用该接入点</label>
    </div>
    <section class="model-relay-model-catalog"><h4>四模态模型配置</h4><p>图像协议随接入点联动，按模型声明支持操作。已配置不等于调用成功；新增发现默认停用，应用不会切换现有路由。</p><div class="relay-model-rows"></div><button type="button" data-action="add-model">添加模型</button></section>
    <details class="model-relay-route-mapping"><summary>用途兼容映射</summary><div class="model-relay-capability-grid">${modelRelayRouteIds.map((routeId) => `<label><input type="checkbox" name="capability" value="${routeId}" ${selectedCapabilities[routeId]?.length ? "checked" : ""}> ${modelRelayRouteLabels[routeId]}<input name="model-${routeId}" maxlength="120" placeholder="上游模型名" value="${escapeHtml(modelMap[routeId] || "")}"></label>`).join("")}</div></details>
    <div class="model-relay-probe"><small>${value.probeResult ? `最近检测：${escapeHtml(value.probeResult.level || "-")}` : "尚未检测。检测不会调用真实生成。"}</small><div><button type="button" data-action="models" ${state.editingProviderId === "apimart" && (value.id || value.connectionId) ? "" : "hidden"}>读取图像模型</button><button type="button" data-action="discover" ${value.id || value.connectionId ? "" : "disabled"}>同步账号模型（非付费）</button><button type="button" data-action="probe" ${value.id || value.connectionId ? "" : "disabled"}>非付费检测</button></div></div><div class="relay-discovery-preview" aria-live="polite"></div>`;
  editor.querySelector(".model-relay-remove-connection").addEventListener("click", () => removeModelRelayConnectionEditor(connectionId));
  editor.querySelector('[data-action="probe"]').addEventListener("click", () => probeModelRelayConnection(value.id || value.connectionId));
  editor.querySelector('[data-action="models"]').addEventListener("click", () => loadApiMartModels(editor, value.id || value.connectionId));
  editor.querySelector('[data-action="discover"]').addEventListener("click", () => discoverRelayModelsInEditor(editor, value.id || value.connectionId));
  editor.querySelector('[data-action="add-model"]').addEventListener("click", () => addRelayModelRow(editor, {modality: "llm", operations: ["text_generation"], enabled: false}));
  (value.models || []).forEach((model) => addRelayModelRow(editor, model));
  const refreshProtocol = () => {
    editor.querySelectorAll(".relay-model-row").forEach(row => row.dispatchEvent(new Event("relay-protocol-change")));
  };
  editor.querySelector('[name="compatibilityMode"]').addEventListener("change", refreshProtocol);
  editor.querySelector('[name="baseUrl"]').addEventListener("input", refreshProtocol);
  editor.dataset.persistedBaseUrl = value.baseUrl || "";
  editor.dataset.apiKeyConfigured = value.apiKeyConfigured ? "true" : "false";
  nodes.modelRelayConnectionList.append(editor);
  if (nodes.modelRelayAddConnectionButton) nodes.modelRelayAddConnectionButton.disabled = false;
}

function addRelayModelRow(editor, model = {}) {
  const row = document.createElement("fieldset");
  row.className = "relay-model-row";
  row.dataset.id = model.id || `model-${crypto.randomUUID()}`;
  row.dataset.source = model.source || "manual_configuration";
  row.dataset.verifiedAt = model.verifiedAt || "";
  const constraints = model.constraints || {};
  const connectionMode = editor.querySelector('[name="compatibilityMode"]').value;
  const defaultAdapter = model.adapterId || (model.modality === "llm" ? "openai" : connectionMode);
  row.innerHTML = `<legend>模型与操作</legend><div class="task-form-grid">
    <label>上游模型名<input name="catalog-model" value="${escapeHtml(model.upstreamModel || "")}" maxlength="120" required></label>
    <label>能力<select name="catalog-modality">${Object.entries(modelRelayCapabilityLabels).map(([id,label]) => `<option value="${id}" ${model.modality === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    <label>调用协议（按接入点联动）<select name="catalog-adapter">${modelRelayModes.map(([id,label]) => `<option value="${id}" ${defaultAdapter === id ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    <label><input name="catalog-enabled" type="checkbox" ${model.enabled === true ? "checked" : ""}>启用配置（不代表已测试）</label>
    <div class="wide relay-model-operations">${Object.entries(modelRelayCapabilityOperations).flatMap(([type,ops]) => ops.map(op => `<label data-modality="${type}"><input type="checkbox" name="catalog-operation" value="${op}" ${(model.operations || []).includes(op) ? "checked" : ""}>${escapeHtml(({text_generation:"文本生成",image_generation:"图像生成",image_edit:"参考图编辑",video_generation:"视频生成",speech_synthesis:"语音合成 TTS",speech_recognition:"语音识别 STT"})[op])}</label>`)).join("")}</div>
    <details class="wide"><summary>账号与媒体接口约束</summary><div class="task-form-grid">
      <label>视频接口<select name="catalog-video"><option value="">未确认</option>${["apimart_video","laozhang_sora","laozhang_seedance"].map(op => `<option value="${op}" ${constraints.videoOperation === op ? "selected" : ""}>${op}</option>`).join("")}</select></label>
      <label>账号分组<input name="catalog-group" maxlength="100" value="${escapeHtml(constraints.accountGroup || "")}"></label>
      <label>计费模式<input name="catalog-billing" maxlength="100" value="${escapeHtml(constraints.billingMode || "")}" placeholder="按供应商控制台填写"></label>
      <label><input name="catalog-audio-confirmed" type="checkbox" ${constraints.audioEndpointConfirmed ? "checked" : ""}>已核实账号支持该音频接口</label>
    </div></details>
  </div><small class="relay-model-state">${escapeHtml(model.unavailableReason || "尚未进行真实调用验收")}</small><small>来源：${escapeHtml(model.source || "人工配置")} · 核对时间：${escapeHtml(model.verifiedAt || "未核对")}</small><div class="relay-profile-actions"><button type="button" data-action="use-llm">填入五项 LLM 用途草稿</button><button type="button" data-action="remove-model">移除模型</button></div>`;
  const refreshOperations = () => {
    const modality = row.querySelector('[name="catalog-modality"]').value;
    const protocol = row.querySelector('[name="catalog-adapter"]');
    const connectionMode = editor.querySelector('[name="compatibilityMode"]').value;
    const allowed = modality === "image" ? [connectionMode] : modality === "llm" ? ["openai", "gemini"] : ["apimart", "laozhang"];
    const prior = protocol.value;
    protocol.replaceChildren(...modelRelayModes.filter(([id]) => allowed.includes(id)).map(([id, label]) => new Option(label, id)));
    protocol.value = allowed.includes(prior) ? prior : allowed[0];
    protocol.disabled = modality === "image";
    row.querySelectorAll('[data-modality]').forEach(label => { label.hidden = label.dataset.modality !== modality; });
    row.querySelector('[data-action="use-llm"]').hidden = modality !== "llm";
    const name = row.querySelector('[name="catalog-model"]');
    const issue = banana21ConnectionIssue({
      compatibilityMode: connectionMode,
      providerId: state.editingProviderId,
      baseUrl: editor.querySelector('[name="baseUrl"]').value.trim()
    }, name.value);
    name.setCustomValidity(row.querySelector('[name="catalog-enabled"]').checked ? issue : "");
    row.querySelector(".relay-model-state").textContent = issue || "协议随接入点联动；配置可用不代表真实调用已验收。";
  };
  row.addEventListener("relay-protocol-change", refreshOperations);
  row.querySelector('[name="catalog-model"]').addEventListener("input", refreshOperations);
  row.querySelector('[name="catalog-enabled"]').addEventListener("change", refreshOperations);
  row.querySelector('[name="catalog-modality"]').addEventListener("change", refreshOperations);
  row.querySelector('[data-action="remove-model"]').addEventListener("click", () => {
    const name = row.querySelector('[name="catalog-model"]').value.trim();
    const modality = row.querySelector('[name="catalog-modality"]').value;
    for (const routeId of modelRelayRouteIds.filter((id) => modelRelayRouteTypes[id] === modality)) {
      const modelInput = editor.querySelector(`[name="model-${routeId}"]`);
      const capabilityInput = editor.querySelector(`[name="capability"][value="${routeId}"]`);
      if (modelInput?.value.trim() === name) modelInput.value = "";
      if (capabilityInput) capabilityInput.checked = false;
    }
    row.remove();
  });
  row.querySelector('[data-action="use-llm"]').addEventListener("click", () => {
    const name = row.querySelector('[name="catalog-model"]').value.trim();
    if (!name) return showAdminNotice("请先填写上游模型名");
    for (const routeId of modelRelayRouteIds.filter(id => modelRelayRouteTypes[id] === "llm")) {
      editor.querySelector(`[name="capability"][value="${routeId}"]`).checked = true;
      editor.querySelector(`[name="model-${routeId}"]`).value = name;
    }
    row.querySelector('[name="catalog-enabled"]').checked = true;
    row.querySelector('[name="catalog-operation"][value="text_generation"]').checked = true;
    row.querySelector(".relay-model-state").textContent = "已填入用途草稿；保存并应用后才成为候选，当前路由未切换。";
  });
  editor.querySelector(".relay-model-rows").append(row);
  refreshOperations();
}

function collectRelayModelRows(editor) {
  return [...editor.querySelectorAll(".relay-model-row")].map(row => {
    const modality = row.querySelector('[name="catalog-modality"]').value;
    const constraints = {};
    for (const [key,name] of [["accountGroup","catalog-group"],["billingMode","catalog-billing"],["videoOperation","catalog-video"]]) {
      const value = row.querySelector(`[name="${name}"]`).value.trim(); if (value) constraints[key] = value;
    }
    if (row.querySelector('[name="catalog-audio-confirmed"]').checked) constraints.audioEndpointConfirmed = true;
    return {id:row.dataset.id, modality, upstreamModel:row.querySelector('[name="catalog-model"]').value.trim(), adapterId:row.querySelector('[name="catalog-adapter"]').value,
      operations:[...row.querySelectorAll('[name="catalog-operation"]:checked')].map(input => input.value).filter(op => modelRelayCapabilityOperations[modality].includes(op)),
      enabled:row.querySelector('[name="catalog-enabled"]').checked, constraints, source:row.dataset.source, verifiedAt:row.dataset.verifiedAt};
  });
}

function defaultRelayModelAdapter(editor, modality) {
  if (modality === "llm") return "openai";
  return editor.querySelector('[name="compatibilityMode"]').value;
}

function relayDiscoveryDefaultOperations(modality) {
  if (modality === "llm") return ["text_generation"];
  if (modality === "image") return ["image_generation"];
  return [];
}

function relayDiscoveryModelState(editor, model, existing) {
  const modality = model.modality || "";
  if (!modality) return "classify";
  if (existing.has(`${modality}:${model.upstreamModel}`)) return "connected";
  const operations = model.operations?.length ? model.operations : relayDiscoveryDefaultOperations(modality);
  if (!operations.length) return "unsupported";
  const adapterId = model.adapterId || defaultRelayModelAdapter(editor, modality);
  const adapter = state.modelRelayAdapters.find((item) => item.id === adapterId);
  const supported = adapter?.operations?.[modality];
  if (Array.isArray(supported) && !operations.some((operation) => supported.includes(operation))) return "unsupported";
  return "new";
}

async function discoverRelayModelsInEditor(editor, connectionId, { providerRevision = null, automatic = false } = {}) {
  if (providerRevision == null && (editor.querySelector('[name="baseUrl"]').value.trim() !== editor.dataset.persistedBaseUrl || editor.querySelector('[name="apiKey"]').value)) {
    return showAdminNotice("检测使用已保存的地址和密钥；请先保存接入点草稿，再同步账号模型。");
  }
  const button = editor.querySelector('[data-action="discover"]');
  const preview = editor.querySelector(".relay-discovery-preview");
  button.disabled = true; preview.textContent = automatic ? "草稿已保存，正在自动读取账号模型目录…" : "正在读取账号模型目录，不调用生成接口…";
  try {
    const query = providerRevision == null ? "" : `?providerRevision=${encodeURIComponent(providerRevision)}`;
    const {discovery} = await requestJson(`/api/admin/model-relays/connections/${encodeURIComponent(connectionId)}/model-discovery${query}`);
    const models = [...(discovery.models || []), ...(discovery.unclassifiedModels || []).map(model=>({...model,modality:"",operations:[]}))];
    const category = relayDiscoveryCategoryLabels[discovery.statusCategory] || discovery.statusCategory || "目录状态未核实";
    const displayed = models.slice(0, 200);
    preview.innerHTML = `<p data-discovery-summary>${escapeHtml(category)} · ${escapeHtml(String(models.length))} 项。目录成功不代表调用成功。</p><small>${escapeHtml((discovery.limitations || []).join(" · "))}</small><div class="relay-discovery-tools"><input data-discovery-search type="search" placeholder="搜索模型 ID" aria-label="搜索模型目录"><select data-discovery-filter aria-label="按发现状态筛选"><option value="all">全部状态</option><option value="new">新增</option><option value="classify">待分类</option><option value="connected">已接入</option><option value="unsupported">不支持</option></select><button type="button" data-discovery-select-all>全选当前结果</button></div><div class="relay-discovery-options">${displayed.map((model,index) => `<div class="relay-discovery-option" data-discovery-item data-model-index="${index}" data-model-name="${escapeHtml(model.upstreamModel)}"><input type="checkbox" data-discovery-model value="${index}" aria-label="${escapeHtml(model.upstreamModel)}：选择加入草稿"><div class="relay-discovery-model"><strong>${escapeHtml(model.upstreamModel)}</strong><small>${model.modality ? `${escapeHtml(modelRelayCapabilityLabels[model.modality] || model.modality)} · ${escapeHtml((model.operations || []).join(" / ") || "操作待确认")}` : "目录未提供模态；请选择分类和操作"}</small></div><span class="relay-discovery-state" data-discovery-state></span>${model.modality ? "" : `<select data-discovery-classification aria-label="${escapeHtml(model.upstreamModel)}：确认模型分类"><option value="">待人工分类</option>${Object.entries(modelRelayCapabilityLabels).map(([id,label])=>`<option value="${id}">${label}</option>`).join("")}</select>`}</div>`).join("")}</div>${models.length>200?"<small>仅展示前200项；未展示项不会自动加入。</small>":""}<div class="relay-discovery-actions"><button type="button" data-discovery-add>将所选项加入草稿（默认停用）</button><small data-discovery-action-status role="status"></small></div>`;
    const options = preview.querySelector(".relay-discovery-options");
    const search = preview.querySelector("[data-discovery-search]");
    const filter = preview.querySelector("[data-discovery-filter]");
    const summary = preview.querySelector("[data-discovery-summary]");
    const actionStatus = preview.querySelector("[data-discovery-action-status]");
    const items = () => [...options.querySelectorAll("[data-discovery-item]")];
    const itemModel = (item) => models[Number(item.dataset.modelIndex)];
    const itemModality = (item) => itemModel(item).modality || item.querySelector("[data-discovery-classification]")?.value || "";
    const itemState = (item, existing) => relayDiscoveryModelState(editor, {...itemModel(item), modality: itemModality(item)}, existing);
    const refresh = () => {
      const existing = new Set(collectRelayModelRows(editor).map((model) => `${model.modality}:${model.upstreamModel}`));
      const counts = {connected:0,new:0,classify:0,unsupported:0};
      const term = search.value.trim().toLowerCase();
      for (const item of items()) {
        const modelState = itemState(item, existing);
        counts[modelState]++;
        const input = item.querySelector("[data-discovery-model]");
        const classification = item.querySelector("[data-discovery-classification]");
        item.dataset.state = modelState;
        item.querySelector("[data-discovery-state]").textContent = relayDiscoveryStateLabels[modelState];
        input.disabled = modelState === "connected" || modelState === "unsupported";
        if (input.disabled) input.checked = false;
        if (classification) classification.disabled = modelState === "connected";
        item.hidden = (filter.value !== "all" && filter.value !== modelState)
          || Boolean(term && !item.dataset.modelName.toLowerCase().includes(term));
      }
      summary.textContent = `${category} · ${models.length} 项；已接入 ${counts.connected}，新增 ${counts.new}，待分类 ${counts.classify}，不支持 ${counts.unsupported}。`;
    };
    const visibleOptions = () => items().filter((item) => !item.hidden);
    search.addEventListener("input", refresh);
    filter.addEventListener("change", refresh);
    options.addEventListener("change", (event) => {
      if (event.target.matches("[data-discovery-classification]")) refresh();
    });
    preview.querySelector("[data-discovery-select-all]").addEventListener("click", () => {
      const visible = visibleOptions().map((item) => item.querySelector("[data-discovery-model]")).filter((input) => !input.disabled);
      const checked = visible.some((input) => input.checked);
      visible.forEach((input) => { input.checked = !checked; });
    });
    preview.querySelector("[data-discovery-add]").addEventListener("click", () => {
      const existing = new Set(collectRelayModelRows(editor).map((model) => `${model.modality}:${model.upstreamModel}`));
      let added = 0;
      preview.querySelectorAll("[data-discovery-model]:checked").forEach((input) => {
        const item = input.closest("[data-discovery-item]");
        const original = itemModel(item);
        const modality = itemModality(item);
        if (!modelRelayCapabilityOperations[modality]) {
          actionStatus.textContent = "有待分类模型尚未选择模态，已跳过。";
          return;
        }
        const operations = original.operations?.length ? original.operations : relayDiscoveryDefaultOperations(modality);
        const model = {...original,modality,operations}; const identity = `${model.modality}:${model.upstreamModel}`;
        if (existing.has(identity)) return;
        const adapterId = defaultRelayModelAdapter(editor, model.modality);
        addRelayModelRow(editor, {...model, adapterId, enabled:false}); existing.add(identity); added++;
      });
      actionStatus.textContent = `已加入 ${added} 项停用草稿；原配置保持不变，请核对操作和协议后手动启用。`;
      refresh();
    });
    refresh();
  } catch(error) { preview.textContent = `模型目录读取失败：${error.message}`; }
  finally { button.disabled = false; }
}

function removeModelRelayConnectionEditor(connectionId) {
  nodes.modelRelayConnectionList?.querySelector(`[data-connection-id="${CSS.escape(connectionId)}"]`)?.remove();
  if (nodes.modelRelayAddConnectionButton) nodes.modelRelayAddConnectionButton.disabled = false;
}

function openModelRelayDialog(provider = null, options = {}) {
  if (!provider) return;
  nodes.modelRelayForm.reset();
  nodes.modelRelayConnectionList.replaceChildren();
  nodes.modelRelayServiceCatalogList?.replaceChildren();
  const form = nodes.modelRelayForm.elements;
  state.editingProviderId = provider?.id || provider?.providerId || "";
  nodes.modelRelayDialogTitle.textContent = options.create ? "新增中转站" : `编辑 ${provider.displayName || state.editingProviderId}`;
  form.providerId.value = state.editingProviderId;
  form.providerId.readOnly = !options.create;
  form.revision.value = String(provider?.revision || 0);
  form.displayName.value = provider?.displayName || "";
  form.enabled.checked = provider?.enabled !== false;
  (provider?.serviceCatalog || []).forEach((service) => addModelRelayServiceEditor(service));
  const connections = provider?.connections || state.modelRelayConnections.filter((connection) => connection.providerId === state.editingProviderId);
  if (nodes.modelRelayAddConnectionButton) nodes.modelRelayAddConnectionButton.disabled = false;
  const defaultConnection = state.editingProviderId === "apimart" ? {
    displayName: "ApiMart 图像连接",
    compatibilityMode: "apimart",
    baseUrl: "https://api.apimart.ai/v1",
    capabilities: {
      nano_banana_pro: ["generation"],
      nano_banana_2: ["generation"],
      gpt_image_2: ["generation"]
    },
    modelMap: {
      nano_banana_pro: "gemini-3-pro-image-preview",
      nano_banana_2: "gemini-3.1-flash-image-preview",
      gpt_image_2: "gpt-image-2-ext"
    },
    models: []
  } : {
    displayName: "主接入点",
    compatibilityMode: "openai",
    baseUrl: "",
    capabilities: {},
    modelMap: {},
    models: []
  };
  (connections.length ? connections : options.create ? [defaultConnection] : [])
    .forEach((connection) => addModelRelayConnectionEditor(connection));
  const legacyDialog=nodes.modelRelayDialog;
  relayLegacySession={snapshot:relayLegacySnapshot(),returnFocus:document.activeElement};
  if(!legacyDialog.querySelector("[data-legacy-discard-prompt]")){
    const prompt=document.createElement("section");prompt.className="relay-discard-prompt";prompt.dataset.legacyDiscardPrompt="";prompt.hidden=true;
    prompt.innerHTML='<p>有未保存的草稿修改。是否放弃并退出？</p><button type="button" data-legacy-keep>继续编辑</button><button type="button" data-legacy-discard>放弃修改并退出</button>';
    nodes.modelRelayForm.querySelector("header").after(prompt);
    prompt.querySelector("[data-legacy-keep]").onclick=()=>{prompt.hidden=true;nodes.modelRelayForm.querySelector('[name="displayName"]').focus();};
    prompt.querySelector("[data-legacy-discard]").onclick=()=>{if(!nodes.modelRelayForm.querySelector('[type="submit"]').disabled)legacyDialog.close();};
    wireRelayDialogDismiss(legacyDialog,requestRelayLegacyClose);
    legacyDialog.addEventListener("close",()=>{for(const key of legacyDialog.querySelectorAll('[name="apiKey"]'))key.value="";relayLegacySession?.returnFocus?.focus();relayLegacySession=null;});
  }
  legacyDialog.querySelector("[data-legacy-discard-prompt]").hidden=true;
  nodes.modelRelayDialog.showModal();
}

function collectModelRelayConnections() {
  return Array.from(nodes.modelRelayConnectionList.querySelectorAll(".model-relay-connection-editor")).map((editor) => {
    const input = editor.querySelector('[name="apiKey"]');
    const apiKey = input.value.trim();
    const capabilities = {};
    const modelMap = {};
    for (const routeId of modelRelayRouteIds) {
      if (!editor.querySelector(`[name="capability"][value="${routeId}"]`).checked) continue;
      capabilities[routeId] = ["configured"];
      modelMap[routeId] = editor.querySelector(`[name="model-${routeId}"]`).value.trim();
    }
    const models = collectRelayModelRows(editor);
    const connection = { id: editor.dataset.connectionId, displayName: editor.querySelector('[name="connectionDisplayName"]').value.trim(), compatibilityMode: editor.querySelector('[name="compatibilityMode"]').value, baseUrl: editor.querySelector('[name="baseUrl"]').value.trim(), enabled: editor.querySelector('[name="connectionEnabled"]').checked, apiKeyConfigured: editor.dataset.apiKeyConfigured === "true", capabilities, modelMap, models };
    if (apiKey) connection.apiKey = apiKey;
    return connection;
  });
}

async function saveModelRelayDraft(event) {
  event.preventDefault();
  const form = nodes.modelRelayForm.elements;
  const providerId = form.providerId.value.trim();
  if (!providerId) return;
  const saveButton = nodes.modelRelayForm.querySelector('button[type="submit"]');
  const saveStatus = document.querySelector("#modelRelaySaveStatus");
  const editors = [...nodes.modelRelayConnectionList.querySelectorAll(".model-relay-connection-editor")];
  const discoveryTargets = editors.filter((editor) => {
    const apiKey = editor.querySelector('[name="apiKey"]').value.trim();
    const baseUrl = editor.querySelector('[name="baseUrl"]').value.trim();
    const hasSavedCredential = editor.dataset.apiKeyConfigured === "true";
    return Boolean(apiKey || (hasSavedCredential && baseUrl !== editor.dataset.persistedBaseUrl));
  }).map((editor) => editor.dataset.connectionId);
  const payload = { expectedRevision: Number(form.revision.value || 0), provider: { id: providerId, displayName: form.displayName.value.trim(), enabled: form.enabled.checked, serviceCatalog: collectModelRelayServiceCatalog(), connections: collectModelRelayConnections() } };
  if (saveButton) saveButton.disabled = true;
  if (saveStatus) saveStatus.textContent = "正在保存草稿…";
  try {
    const result = await requestJson(`/api/admin/model-relays/providers/${encodeURIComponent(providerId)}/drafts`, { method: "POST", body: JSON.stringify(payload) });
    const savedProvider = result.provider;
    const savedRevision = Number(savedProvider?.revision);
    if (!savedProvider || !Number.isSafeInteger(savedRevision) || savedRevision < 1) throw new Error("保存响应缺少有效修订号");
    form.revision.value = String(savedRevision);
    form.providerId.readOnly = true;
    state.editingProviderId = savedProvider.id || providerId;
    nodes.modelRelayDialogTitle.textContent = `编辑 ${savedProvider.displayName || form.displayName.value.trim() || state.editingProviderId}`;
    for (const editor of editors) {
      const savedConnection = (savedProvider.connections || []).find((connection) => String(connection.id || connection.connectionId) === String(editor.dataset.connectionId));
      editor.dataset.persistedBaseUrl = savedConnection?.baseUrl || editor.querySelector('[name="baseUrl"]').value.trim();
      editor.dataset.apiKeyConfigured = savedConnection?.apiKeyConfigured ? "true" : editor.dataset.apiKeyConfigured;
      editor.querySelector('[name="apiKey"]').value = "";
    }
    if(relayLegacySession)relayLegacySession.snapshot=relayLegacySnapshot();
    let refreshWarning = "";
    try { await reloadModelRelays(); }
    catch { refreshWarning = " 草稿已保存，但列表刷新失败；请稍后手动刷新，不要重复保存。"; }
    if (saveStatus) saveStatus.textContent = `草稿修订 v${savedRevision} 已保存，尚未应用。${discoveryTargets.length ? ` 正在同步 ${discoveryTargets.length} 个接入点的账号模型目录…` : " 地址和密钥未变化，未自动同步模型。"}${refreshWarning}`;
    for (const connectionId of discoveryTargets) {
      const editor = editors.find((item) => item.dataset.connectionId === connectionId);
      if (editor) await discoverRelayModelsInEditor(editor, connectionId, { providerRevision: savedRevision, automatic: true });
    }
    if (saveStatus) saveStatus.textContent = `草稿修订 v${savedRevision} 已保存，尚未应用。${discoveryTargets.length ? "账号模型目录同步已完成，请核对、勾选并再次保存。" : "地址和密钥未变化，未自动同步模型。"}${refreshWarning}`;
  } catch (error) {
    if (saveStatus) saveStatus.textContent = `保存失败：${error.message}`;
    showModelRelayError(error, "模型草稿保存失败");
  } finally {
    if (saveButton) saveButton.disabled = false;
  }
}

async function probeModelRelayConnection(connectionId) {
  if (!connectionId) return;
  try {
    await requestJson(`/api/admin/model-relays/connections/${encodeURIComponent(connectionId)}/probe`, { method: "POST", body: "{}" });
    await reloadModelRelays();
  } catch (error) { showModelRelayError(error, "接入点检测失败"); }
}

async function loadApiMartModels(editor, connectionId) {
  if (!connectionId) return;
  const button = editor.querySelector('[data-action="models"]');
  button.disabled = true;
  try {
    const result = await requestJson(`/api/admin/model-relays/connections/${encodeURIComponent(connectionId)}/models`);
    const models = result.models || [];
    if (!models.length) throw new Error("没有返回可用图像模型");
    const listId = `apimart-models-${connectionId}`.replace(/[^A-Za-z0-9_-]/g, "-");
    let datalist = editor.querySelector("datalist");
    if (!datalist) {
      datalist = document.createElement("datalist");
      datalist.id = listId;
      editor.append(datalist);
    }
    datalist.replaceChildren(...models.map((model) => Object.assign(document.createElement("option"), {
      value: model.id,
      label: model.displayName || model.id
    })));
    editor.querySelectorAll('input[name^="model-"]').forEach((input) => input.setAttribute("list", listId));
    showAdminNotice(`已读取 ${models.length} 个 ApiMart 图像模型，可在模型名输入框选择。`);
  } catch (error) {
    showAdminNotice(`读取 ApiMart 图像模型失败：${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function applyModelRelayDraft(provider) {
  if (!confirm(`应用“${provider.displayName}”的草稿？同一修订中的全部接入点会一并生效。`)) return;
  try {
    await requestJson(`/api/admin/model-relays/providers/${encodeURIComponent(provider.id || provider.providerId)}/apply`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(provider.revision) }) });
    await reloadModelRelays();
  } catch (error) { showModelRelayError(error, "草稿应用失败"); }
}

async function switchModelRelayRoute(routeId, connectionId, model, revision) {
  if(relaySetup?.suspended && (relaySetup.bindingBusy || relaySetup.busy))return;
  if (!connectionId || !model) return;
  const current = state.modelRelayRoutes.find(route => route.routeId === routeId);
  if (String(current?.connectionId) === String(connectionId) && String(current?.model || "") === String(model)) return;
  if (!(await confirmRelayRouteChange(routeId, connectionId, model))) return;
  setRelayBindingBusy(true);
  try {
    await requestJson(`/api/admin/model-relay-routes/${encodeURIComponent(routeId)}`, { method: "PUT", body: JSON.stringify({ connectionId, model, expectedRevision: Number(revision) }) });
    await reloadModelRelays();
  } catch (error) { showModelRelayError(error, "路由切换失败"); }
  finally { setRelayBindingBusy(false); }
}

async function clearModelRelayRoute(routeId, revision) {
  if(relaySetup?.suspended && (relaySetup.bindingBusy || relaySetup.busy))return;
  if (!(await confirmRelayRouteChange(routeId, null, null))) return;
  setRelayBindingBusy(true);
  try {
    await requestJson(`/api/admin/model-relay-routes/${encodeURIComponent(routeId)}`, {
      method: "PUT",
      body: JSON.stringify({ connectionId: null, model: null, expectedRevision: Number(revision) })
    });
    await reloadModelRelays();
  } catch (error) { showModelRelayError(error, "清空用途失败"); }
  finally { setRelayBindingBusy(false); }
}

async function archiveModelRelayProvider(provider) {
  if (!confirm(`归档“${provider.displayName}”？被用途路由引用的中转站无法归档。`)) return;
  try {
    await requestJson(`/api/admin/model-relays/providers/${encodeURIComponent(provider.id || provider.providerId)}/archive`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(provider.revision) }) });
    await reloadModelRelays();
  } catch (error) { showAdminNotice(`中转站归档失败：${error.message}`); }
}

async function reloadModelRelays() {
  const relays = await requestJson("/api/admin/model-relays?includeDiagnostics=1");
  state.modelRelayProviders = relays.providers || [];
  state.modelRelayConnections = relays.connections || [];
  state.modelRelayRoutes = relays.routes || [];
  state.modelRelayAdapters = relays.adapters || [];
  state.arkModels = relays.arkModels || [];
  state.modelRelayAudit = relays.audit || [];
  state.modelRelayDiagnostics = relays.diagnostics || [];
  state.modelRelayError = "";
  state.modelRelayLoaded = true;
  state.modelRelayLoadState = "ready";
  renderModelRelays();
  renderModelRelayLoadState();
}

let monitorRunDetailEpoch=0;
function renderHistory() {
  renderSoybeanOverview();
  if (!state.history.length) {
    nodes.runHistory.innerHTML = emptyStateHtml("暂无巡检日志");
    return;
  }
  nodes.runHistory.replaceChildren(...state.history.map((run) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "run-row";
    row.dataset.detailKey = `run:${run.id || run.startedAt || run.finishedAt}`;
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(formatTime(run.finishedAt))}</strong>
        <span>${escapeHtml(`${run.summary?.ok || 0} 正常 / ${run.summary?.warning || 0} 警告 / ${run.summary?.critical || 0} 严重`)}</span>
      </div>
      <span class="badge ${normalizeStatus(run.status)}">${escapeHtml(statusText[normalizeStatus(run.status)] || "未知")}</span>
    `;
    row.addEventListener("click", async () => {
      selectDetailCard(row);const selected=row.dataset.detailKey;const epoch=++monitorRunDetailEpoch;
      if(Array.isArray(run.checks)){showDetails(run,{target:nodes.logDetailPanel});return;}
      nodes.logDetailPanel.textContent='正在读取本次巡检明细…';
      try{const result=await requestMonitorJson('/api/admin/monitor/history?runId='+encodeURIComponent(run.id));if(epoch!==monitorRunDetailEpoch||state.selectedDetailKey!==selected)return;if(!result.run)throw Error('巡检明细不存在');showDetails(result.run,{target:nodes.logDetailPanel});}
      catch(error){if(epoch===monitorRunDetailEpoch&&state.selectedDetailKey===selected)nodes.logDetailPanel.textContent='巡检明细读取失败：'+error.message+'。请再次点击该记录重试。';}
    });
    return row;
  }));
}

function renderTaskProjects() {
  if (!nodes.taskProjectList) return;
  nodes.allProjectCount.textContent = `${state.tasks.length} 项`;
  nodes.allProjectCard?.classList.toggle("active", !state.activeProjectKey);
  nodes.taskProjectList.replaceChildren(...state.projects.map((project) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `task-project-card${state.activeProjectKey === project.projectKey ? " active" : ""}`;
    card.dataset.projectKey = project.projectKey;
    card.style.setProperty("--project-color", project.color);
    card.innerHTML = `
      <span><i></i><strong>${escapeHtml(project.name)}</strong><em>${project.unfinishedCount} 未完成</em></span>
      <small>${escapeHtml(project.owner || "未指定")} · ${project.totalCount} 项</small>
      <span class="task-project-progress"><i style="width:${project.progressPercent}%"></i></span>
      <small>${project.progressPercent}% · ${project.dueAt ? `截止 ${escapeHtml(project.dueAt)}` : "未设截止日期"}</small>
    `;
    card.addEventListener("click", () => selectTaskProject(project.projectKey));
    card.addEventListener("dblclick", () => openProjectDialog(project));
    return card;
  }));
  syncTaskProjectSelects();
  renderActiveProjectContext();
}

function defaultProjectKeyForNamespace(namespace) {
  return { HM: "huimaomao", TAPD: "tapd-rd", LOCAL: "local-tools" }[namespace] || "unassigned";
}

async function reloadTaskProjects() {
  const result = await requestJson("/api/admin/task-projects");
  state.projects = result.items || [];
  renderTaskProjects();
}

function openProjectDialog(project = null) {
  nodes.projectForm.reset();
  nodes.projectForm.dataset.projectKey = project?.projectKey || "";
  nodes.projectDialogTitle.textContent = project ? "编辑项目" : "新建项目";
  const form = nodes.projectForm.elements;
  form.projectKey.disabled = Boolean(project);
  form.projectKey.value = project?.projectKey || "";
  form.name.value = project?.name || "";
  form.description.value = project?.description || "";
  form.owner.value = project?.owner || "未指定";
  form.color.value = project?.color || "#52d6c4";
  form.startAt.value = project?.startAt || "";
  form.dueAt.value = project?.dueAt || "";
  form.sortOrder.value = String(project?.sortOrder ?? 40);
  form.revision.value = String(project?.revision || "");
  nodes.archiveProjectButton.hidden = !project || project.projectKey === "unassigned";
  beginAdminDialog(nodes.projectDialog);
  nodes.projectDialog.showModal();
}

async function saveProject(event) {
  event.preventDefault();
  const form = nodes.projectForm.elements;
  const projectKey = nodes.projectForm.dataset.projectKey;
  const input = {
    name: form.name.value.trim(),
    description: form.description.value.trim(),
    owner: form.owner.value.trim(),
    color: form.color.value,
    startAt: form.startAt.value,
    dueAt: form.dueAt.value,
    sortOrder: Number(form.sortOrder.value || 0)
  };
  try {
    if (projectKey) {
      await requestJson(`/api/admin/task-projects/${encodeURIComponent(projectKey)}`, {
        method: "PATCH",
        body: JSON.stringify({
          revision: Number(form.revision.value),
          patch: input
        })
      });
    } else {
      await requestJson("/api/admin/task-projects", {
        method: "POST",
        body: JSON.stringify({ ...input, projectKey: form.projectKey.value.trim().toLowerCase() })
      });
    }
    nodes.projectDialog.close();
    await reloadTaskProjects();
    if (!projectKey) selectTaskProject(form.projectKey.value.trim().toLowerCase());
  } catch (error) {
    showAdminNotice(`项目保存失败：${error.message}`);
  }
}

async function archiveProject() {
  const projectKey = nodes.projectForm.dataset.projectKey;
  if (!projectKey || !confirm("归档后项目卡片将隐藏，历史任务仍永久保留。确认归档？")) return;
  try {
    await requestJson(`/api/admin/task-projects/${encodeURIComponent(projectKey)}`, {
      method: "PATCH",
      body: JSON.stringify({
        revision: Number(nodes.projectForm.elements.revision.value),
        patch: { archived: true }
      })
    });
    nodes.projectDialog.close();
    state.activeProjectKey = "";
    localStorage.removeItem("admin-task-project");
    await reloadTaskProjects();
    renderTaskList();
  } catch (error) {
    showAdminNotice(`项目归档失败：${error.message}`);
  }
}

function selectTaskProject(projectKey) {
  state.taskHistoryEpoch += 1;
  state.taskHistoryLoading = false;
  state.taskHistoryError = "";
  state.activeProjectKey = String(projectKey || "");
  if (state.activeProjectKey) localStorage.setItem("admin-task-project", state.activeProjectKey);
  else localStorage.removeItem("admin-task-project");
  state.taskHistoryCursor = null;
  state.taskHistoryTotal = 0;
  state.tasks = state.tasks.filter((task) => !isTaskHistoryTerminal(task));
  renderTaskProjects();
  renderTaskList();
  refresh({ silent: true, includeClaims: false, force: true });
}

function renderActiveProjectContext() {
  const project = state.projects.find((item) => item.projectKey === state.activeProjectKey);
  nodes.activeProjectEyebrow.textContent = project ? project.projectKey.toUpperCase() : "ALL PROJECTS";
  nodes.activeProjectName.textContent = project?.name || "全部任务";
  nodes.activeProjectDescription.textContent = project?.description || "跨项目查看任务状态与交付进度";
  if (state.activeView === "tasks") {
    nodes.pageSubtitle.textContent = project
      ? `${project.name} · ${project.unfinishedCount} 项未完成`
      : "项目任务与交付进度";
  }
  nodes.editProjectButton.hidden = !project;
}

function syncTaskProjectSelects() {
  const options = state.projects.map((project) => new Option(project.name, project.projectKey));
  [nodes.newTaskProjectSelect, nodes.taskDetailProjectSelect].forEach((select) => {
    if (!select) return;
    const selected = select.value;
    select.replaceChildren(...options.map((option) => option.cloneNode(true)));
    select.value = state.projects.some((project) => project.projectKey === selected)
      ? selected
      : (state.activeProjectKey || state.projects[0]?.projectKey || "");
  });
}

function scopedTasks() {
  return state.activeProjectKey
    ? state.tasks.filter((task) => task.projectKey === state.activeProjectKey)
    : state.tasks;
}

let taskListRenderFrame = null;
function scheduleTaskListRender() {
  if (taskListRenderFrame !== null) return;
  taskListRenderFrame = requestAnimationFrame(() => {
    taskListRenderFrame = null;
    renderTaskList();
  });
}

function renderTaskList() {
  if (!nodes.taskList) return;
  const projectTasks = scopedTasks();
  syncTaskFilterOptions(nodes.taskModuleFilter, projectTasks.map((task) => task.module), "全部模块");
  syncTaskFilterOptions(nodes.taskOwnerFilter, projectTasks.map(taskClaimOwner), "全部处理人");

  const query = String(nodes.taskSearch?.value || "").trim().toLowerCase();
  const namespaceFilter = nodes.taskNamespaceFilter?.value || "";
  const stageFilter = nodes.taskStageFilter?.value || "";
  const priorityFilter = nodes.taskPriorityFilter?.value || "";
  const moduleFilter = nodes.taskModuleFilter?.value || "";
  const ownerFilter = nodes.taskOwnerFilter?.value || "";
  const planFilter = nodes.taskPlanFilter?.value || "";
  const resultFilter = nodes.taskResultFilter?.value || "";
  const filtered = projectTasks.filter((task) => {
    if (namespaceFilter && task.namespace !== namespaceFilter) return false;
    if (stageFilter && task.stage !== stageFilter) return false;
    if (priorityFilter && task.priority !== priorityFilter) return false;
    if (moduleFilter && task.module !== moduleFilter) return false;
    if (ownerFilter && taskClaimOwner(task) !== ownerFilter) return false;
    if (!taskMatchesPlanFilter(task, planFilter)) return false;
    if (!taskMatchesResultFilter(task, resultFilter)) return false;
    if (!query) return true;
    return [
      task.taskKey,
      ...(task.aliases || []),
      task.title,
      task.module,
      task.versionCode,
      task.createdBy,
      taskClaimOwner(task),
      task.activeClaim?.deviceName,
      task.activeClaim?.branch,
      ...(task.activeClaim?.files || [])
    ]
      .some((value) => String(value || "").toLowerCase().includes(query));
  });

  nodes.taskTotal.textContent = `共 ${projectTasks.length} 项任务`;
  nodes.taskCompletedCount.textContent = String(
    projectTasks.filter((task) => ["completed", "archive_pending"].includes(task.completionState)).length
  );
  nodes.taskUnfinishedCount.textContent = String(
    projectTasks.filter((task) => !isTaskHistoryTerminal(task)).length
  );
  nodes.taskBlockedCount.textContent = String(
    projectTasks.filter((task) => task.completionState === "blocked").length
  );
  nodes.taskAnomalyCount.textContent = String(
    projectTasks.filter((task) => task.completionState === "state_anomaly").length
  );
  nodes.taskPolicyState.textContent = "任务中心仅登记协作与审计，不控制实施或发布";
  nodes.taskPolicyState.classList.add("ready");

  document.querySelectorAll("[data-task-stage-count]").forEach((item) => {
    const count = projectTasks.filter((task) => task.stage === item.dataset.taskStageCount).length;
    item.querySelector("small").textContent = `${count} 项`;
  });

  const pager = createTaskTablePager(filtered, { isHistory: isTaskHistoryTerminal });
  const loadedPages = Math.max(1, Math.ceil(partitionTaskHistory(filtered).history.length / 50));
  for (let page = 1; page < loadedPages; page += 1) pager.nextHistoryPage();
  const snapshot = pager.snapshot();
  const unfinished = document.createElement("section");
  unfinished.className = "task-active-group";
  unfinished.innerHTML = `
    <div class="task-active-heading">
      <div><small>UNFINISHED</small><strong>未完成任务</strong></div>
      <span>${snapshot.unfinished.length} 项 · 按业务优先级排序</span>
    </div>
  `;
  unfinished.append(taskTable(snapshot.unfinished, "暂无未完成任务"));
  const history = document.createElement("section");
  history.className = "task-history-group";
  history.innerHTML = `
    <div class="task-history-heading">
      <div><small>COMPLETED</small><strong>已完成与历史记录</strong></div>
      <span>已加载 ${snapshot.historyTotal} 条匹配记录 · 历史共 ${state.taskHistoryTotal || snapshot.historyTotal} 项</span>
    </div>
  `;
  history.append(taskTable(snapshot.history, "暂无历史任务"));
  if (state.taskHistoryError) {
    const notice = document.createElement("p");
    notice.setAttribute("role", "alert");
    notice.textContent = `历史任务加载失败：${state.taskHistoryError}`;
    history.append(notice);
  }
  if (state.taskHistoryCursor) {
    const hint = document.createElement("p");
    hint.textContent = "筛选仅作用于已加载记录；加载更多可继续查找。";
    history.append(hint);
    const more = document.createElement("button");
    more.type = "button";
    more.className = "task-history-more task-secondary-button";
    more.disabled = state.taskHistoryLoading;
    more.textContent = state.taskHistoryLoading ? "正在加载…" : state.taskHistoryError ? "重试加载" : "再加载 50 条";
    more.addEventListener("click", () => loadTaskHistoryPage());
    history.append(more);
  }
  nodes.taskList.replaceChildren(unfinished, history);
}

async function loadTaskHistoryPage() {
  if (state.taskHistoryLoading || !state.taskHistoryCursor) return;
  const epoch = state.taskHistoryEpoch;
  const projectKey = state.activeProjectKey;
  const cursor = state.taskHistoryCursor;
  const isCurrent = () => epoch === state.taskHistoryEpoch && projectKey === state.activeProjectKey;
  state.taskHistoryError = "";
  state.taskHistoryLoading = true;
  renderTaskList();
  try {
    const result = await requestJson(taskListUrl("terminal", { pageSize: 50, cursor }));
    if (!isCurrent()) return;
    const unfinished = state.tasks.filter((task) => !isTaskHistoryTerminal(task));
    const previous = state.tasks.filter(isTaskHistoryTerminal);
    const byKey = new Map([...previous, ...(result.items || [])].map((task) => [task.taskKey, task]));
    state.tasks = sortTasksByCreatedAt(mergeCollaborationIntoTasks([...unfinished, ...byKey.values()]));
    state.taskHistoryCursor = result.nextCursor || null;
    state.taskHistoryTotal = Number(result.total || byKey.size);
    state.taskPolicy = result.policy || state.taskPolicy;
  } catch (error) {
    if (isCurrent()) state.taskHistoryError = error.message;
  } finally {
    if (isCurrent()) {
      state.taskHistoryLoading = false;
      renderTaskList();
    }
  }
}

function taskTable(tasks, emptyMessage) {
  const table = document.createElement("table");
  table.className = "task-list-table";
  table.innerHTML = `
    <thead>
      <tr>
        <th scope="col">编号</th>
        <th scope="col">标题</th>
        <th scope="col">优先级</th>
        <th scope="col">当前流程</th>
        <th scope="col">任务结果</th>
        <th scope="col">所属模块</th>
        <th scope="col">当前处理人</th>
        <th scope="col">期日</th>
        <th scope="col">版本代号</th>
      </tr>
    </thead>
  `;
  const body = document.createElement("tbody");
  if (!tasks.length) {
    body.innerHTML = `<tr><td class="task-list-empty" colspan="9">${escapeHtml(emptyMessage)}</td></tr>`;
  } else {
    appendItemsInFrames(tasks, {
      batchSize: 40,
      // A newer search replaces the table; stop building rows for discarded tables.
      schedule: (callback) => requestAnimationFrame(() => { if (table.isConnected) callback(); }),
      append: (batch) => body.append(...batch.map(taskListRow))
    });
  }
  table.append(body);
  return table;
}

function taskListRow(task) {
  const row = document.createElement("tr");
  const stateConflict = task.stateConsistency?.status === "conflict";
  const blockedHandoff = task.stateConsistency?.status === "blocked_handoff";
  row.className = [
    task.completionState === "blocked" ? "blocked" : "",
    ["completed", "archive_pending"].includes(task.completionState) ? "deployed" : "",
    task.completionState === "state_anomaly" || stateConflict ? "anomaly" : ""
  ].filter(Boolean).join(" ");
  row.dataset.taskKey = task.taskKey;
  const stageLabel = taskStageMeta.find(([stage]) => stage === task.stage)?.[1] || task.stage;
  const statusLabel = stateConflict
    ? "状态冲突"
    : blockedHandoff
      ? "待恢复交接"
      : task.branchArchivePending || task.completionState === "archive_pending"
        ? "已完成 · 分支待归档"
      : task.completionState === "state_anomaly"
    ? "待核验"
    : task.completionState === "awaiting_plan"
      ? "待方案"
      : task.blocked
        ? "阻塞"
        : taskStatusText[task.status] || task.status;
  const resultLabel = taskCompletionLabel(task);
  const planDisplayState = taskPlanDisplayState(task);
  const planLabel = planDisplayState
    ? taskPlanStateText[planDisplayState] || planDisplayState
    : "";
  const operationLabels = taskOperationLabels(task, scopedTasks());
  const claim = task.activeClaim;
  const claimView = taskClaimView(claim);
  const claimedFiles = Array.isArray(claim?.files) ? claim.files : [];
  row.innerHTML = `
    <td><code>${escapeHtml(task.taskKey)}</code></td>
    <td>
      <button class="task-title-button" type="button">${escapeHtml(task.title)}</button>
      ${planDisplayState
        ? `<small class="task-plan-list-state ${escapeHtml(planDisplayState)}">${escapeHtml(planLabel)}</small>`
        : ""}
      ${operationLabels.map((label) => `
        <small class="task-plan-list-state">${escapeHtml(label)}</small>
      `).join("")}
      ${claim ? `<small class="task-claim-file-summary" title="${escapeHtml(claimedFiles.join("、"))}">${escapeHtml(claim.branch || "未登记分支")} · 占用 ${claimedFiles.length} 个文件</small>` : ""}
    </td>
    <td><span class="task-priority-badge ${escapeHtml(task.priority)}">${escapeHtml(taskPriorityText[task.priority] || task.priority)}</span></td>
    <td>
      <div class="task-flow-cell">
        <span class="task-stage-chip">${escapeHtml(stageLabel)}</span>
        <i aria-hidden="true"></i>
        <span class="task-status-chip ${escapeHtml(task.completionState || task.status)}">${escapeHtml(statusLabel)}</span>
      </div>
    </td>
    <td><span class="task-result-chip ${escapeHtml(task.completionState || "in_progress")}">${escapeHtml(resultLabel)}</span></td>
    <td>${escapeHtml(task.module || "-")}</td>
    <td>${claim ? `
      <div class="task-claim-compact ${escapeHtml(claimView.className)}" title="最近心跳：${escapeHtml(formatTime(claim.heartbeatAt || claim.lastHeartbeatAt))}">
        <span><i aria-hidden="true"></i><strong>${escapeHtml(taskClaimOwner(task))}</strong></span>
        <small>${escapeHtml(claim.deviceName || claim.deviceId || "未知设备")} · ${escapeHtml(claimView.label)}</small>
      </div>
    ` : `<span class="task-claim-unassigned">未认领</span>`}</td>
    <td><time>${escapeHtml(task.dueAt || "-")}</time></td>
    <td><code>${escapeHtml(task.versionCode || "待定")}</code></td>
  `;
  row.querySelector(".task-title-button").addEventListener("click", () => openTaskDetail(task.taskKey));
  return row;
}

function taskClaimOwner(task) {
  return String(task?.activeClaim?.executorUsername || task?.activeClaim?.executor || "未认领");
}

function taskClaimView(claim) {
  if (!claim) return { label: "未认领", className: "is-idle" };
  const expired = claim.leaseExpiresAt && new Date(claim.leaseExpiresAt).getTime() <= Date.now();
  const recovery = claim.status === "recovery_needed" || expired;
  if (recovery) return { label: "需要恢复", className: "is-recovery" };
  if (["released", "taken_over"].includes(claim.status)) {
    return { label: taskClaimStatusText[claim.status], className: "is-idle" };
  }
  return {
    label: taskClaimStatusText[claim.phase] || taskClaimStatusText[claim.status] || claim.phase || claim.status || "执行中",
    className: "is-online"
  };
}

function syncTaskFilterOptions(select, rawValues, emptyLabel) {
  if (!select) return;
  const selected = select.value;
  const values = [...new Set(rawValues.map((value) => String(value || "").trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "zh-CN"));
  select.replaceChildren(new Option(emptyLabel, ""), ...values.map((value) => new Option(value, value)));
  select.value = values.includes(selected) ? selected : "";
}

function openNewTaskDialog() {
  nodes.newTaskForm.reset();
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  nodes.newTaskForm.elements.dueAt.value = formatTaskBusinessDate(tomorrow);
  nodes.newTaskForm.elements.source.value = "绘猫猫管理员";
  nodes.newTaskForm.elements.projectKey.value = state.activeProjectKey ||
    defaultProjectKeyForNamespace(nodes.newTaskForm.elements.namespace.value);
  beginAdminDialog(nodes.newTaskDialog);
  nodes.newTaskDialog.showModal();
}

async function createTask(event) {
  event.preventDefault();
  const form = new FormData(nodes.newTaskForm);
  try {
    const result = await requestJson("/api/admin/tasks", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(form.entries()))
    });
    state.tasks.unshift(result.task);
    state.activeProjectKey = result.task.projectKey;
    localStorage.setItem("admin-task-project", state.activeProjectKey);
    await reloadTaskProjects();
    nodes.newTaskDialog.close();
    renderTaskList();
    await openTaskDetail(result.task.taskKey);
  } catch (error) {
    showAdminNotice(`任务登记失败：${error.message}`);
  }
}

async function openTaskDetail(taskKey) {
  const sameTask = nodes.taskDetailDialog.open && nodes.taskDetailDialog.dataset.taskKey === taskKey;
  const priorTab = sameTask ? nodes.taskTabs.find(button => button.classList.contains("active"))?.dataset.taskTab : "";
  const cached = sameTask ? {
    plans: state.selectedTaskPlans, plan: state.selectedTaskPlan, handoffs: state.selectedTaskHandoffs,
    claim: state.selectedTaskClaim, conflicts: state.selectedTaskClaimConflicts, branches: state.selectedTaskBranches
  } : null;
  if (!sameTask) beginAdminDialog(nodes.taskDetailDialog);
  cancelTaskDetailRead();
  const generation = taskDetailGeneration;
  const controller = new AbortController();
  taskDetailRequest = controller;
  const dialog = nodes.taskDetailDialog;
  const content = document.querySelector("#taskDetailContent");
  const status = document.querySelector("#taskDetailLoadStatus");
  const retry = document.querySelector("#retryTaskDetail");
  const tabs = document.querySelector("#taskDetailTabs");
  const gaps = document.querySelector("#taskDetailLoadGaps");
  const gapNotes = [...dialog.querySelectorAll("[data-task-load-gap]")];
  const isCurrent = () => generation === taskDetailGeneration && dialog.open && !controller.signal.aborted;
  dialog.dataset.taskKey = taskKey;
  content.hidden = !sameTask;
  content.disabled = true;
  tabs.hidden = !sameTask;
  gaps.hidden = true;
  gaps.replaceChildren();
  gapNotes.forEach(note => { note.hidden = true; });
  nodes.taskOperationsMenu.hidden = true;
  if (!sameTask) state.selectedTask = null;
  nodes.taskDetailKey.textContent = taskKey;
  if (!sameTask) nodes.taskDetailTitle.textContent = "正在读取任务…";
  status.textContent = "正在读取任务详情，可以随时关闭。";
  retry.hidden = true;
  if (!dialog.open) dialog.showModal();
  try {
    const encoded = encodeURIComponent(taskKey);
    const read = url => requestJson(url, { signal: controller.signal });
    const extra = Promise.allSettled([
      read(`/api/admin/tasks/${encoded}/plans`),
      read(`/api/admin/tasks/${encoded}/handoffs`),
      read(`/api/admin/task-claims/${encoded}`),
      readSingleTaskBranches(taskKey, { signal: controller.signal })
    ]);
    const result = await read(`/api/admin/tasks/${encoded}`);
    if (!isCurrent()) return;
    state.selectedTask = result.task;
    state.selectedTaskClaim = result.task.activeClaim || null;
    state.selectedTaskClaimConflicts = [];
    state.selectedTaskBranches = [];
    state.selectedTaskEvents = result.events || [];
    state.selectedTaskPlans = cached?.plans || [];
    state.selectedTaskPlan = cached?.plan || null;
    state.selectedTaskHandoffs = cached?.handoffs || [];
    fillTaskDetail();
    nodes.taskOperationsMenu.hidden = true;
    if (nodes.taskClaimDetailStatus) nodes.taskClaimDetailStatus.textContent = "读取中";
    if (nodes.taskClaimDetailBody) nodes.taskClaimDetailBody.textContent = "正在核对协作状态，尚不能确认是否存在活动认领。";
    if (nodes.taskBranchDetailStatus) nodes.taskBranchDetailStatus.textContent = "读取中";
    if (nodes.taskBranchDetailBody) nodes.taskBranchDetailBody.textContent = "正在核对分支登记。";
    setTaskDetailTab(priorTab || taskDefaultDetailTab(state.selectedTask));
    content.hidden = false;
    tabs.hidden = false;
    status.textContent = "任务已载入；正在读取方案、交接及协作信息，暂为只读。";
    const results = await extra;
    if (!isCurrent()) return;
    const [plans, handoffs, claimResult, branchResult] = results.map(item => item.status === "fulfilled" ? item.value : {});
    state.selectedTaskPlans = plans.items || (results[0].status === "rejected" && cached?.plans) || [];
    state.selectedTaskPlan = state.selectedTaskPlans.find(plan => plan.revision === cached?.plan?.revision) || state.selectedTaskPlans[0] || null;
    state.selectedTaskHandoffs = handoffs.items || (results[1].status === "rejected" && cached?.handoffs) || [];
    state.selectedTaskClaim = claimResult.claim || result.task.activeClaim || (results[2].status === "rejected" && cached?.claim) || null;
    state.selectedTaskClaimConflicts = claimResult.conflicts || (results[2].status === "rejected" && cached?.conflicts) || [];
    state.selectedTaskBranches = branchResult.items || (results[3].status === "rejected" && cached?.branches) || [];
    state.selectedTask.activeClaim = state.selectedTaskClaim;
    fillTaskDetail();
    if (results[2].status === "rejected") {
      if (nodes.taskClaimDetailStatus) nodes.taskClaimDetailStatus.textContent = "读取失败";
      if (nodes.taskClaimDetailBody) nodes.taskClaimDetailBody.textContent = "协作状态尚未确认，请重试；不能据此判断任务未被占用。";
    }
    if (results[3].status === "rejected") {
      if (nodes.taskBranchDetailStatus) nodes.taskBranchDetailStatus.textContent = "读取失败";
      if (nodes.taskBranchDetailBody) nodes.taskBranchDetailBody.textContent = "分支登记尚未确认，请重试。";
    }
    const sections = [["plans", "实施方案"], ["handoffs", "执行交接"], ["claim", "协作认领"], ["branches", "远端分支"]];
    const missing = sections.filter((_, index) => results[index].status === "rejected");
    gaps.replaceChildren(...missing.map(([, label]) => {
      const item = document.createElement("li");
      item.textContent = `${label}未能载入`;
      return item;
    }));
    gaps.hidden = !missing.length;
    gapNotes.forEach(note => { note.hidden = !missing.some(([key]) => key === note.dataset.taskLoadGap); });
    status.textContent = missing.length ? "已保留读到的任务详情。重新读取成功前，仅供查看。" : "任务详情已载入。";
    content.disabled = missing.length > 0;
    nodes.taskOperationsMenu.hidden = missing.length > 0 || isTerminalTask(state.selectedTask);
    retry.hidden = missing.length === 0;
  } catch (error) {
    if (!isCurrent()) return;
    status.textContent = sameTask ? "重新读取失败。已保留上次读取的任务详情，仅供查看。" : `任务读取失败：${error.message}`;
    if (!sameTask) nodes.taskDetailTitle.textContent = "暂时无法读取任务";
    retry.hidden = false;
    controller.abort();
  }
}

function fillTaskDetail() {
  const task = state.selectedTask;
  if (!task) return;
  const form = nodes.taskDetailForm.elements;
  const planDisplayState = taskPlanDisplayState(task);
  nodes.taskDetailKey.textContent = task.taskKey;
  nodes.taskDetailTitle.textContent = task.title;
  nodes.taskDetailBadges.innerHTML = `
    <span>${escapeHtml(taskStageMeta.find(([key]) => key === task.stage)?.[1] || task.stage)}</span>
    <span>${escapeHtml(taskStatusText[task.status] || task.status)}</span>
    <span class="${task.completionState === "state_anomaly" ? "blocked" : ""}">结果：${escapeHtml(taskCompletionLabel(task))}</span>
    <span>${escapeHtml(task.module)}</span>
    ${(task.aliases || []).length
      ? `<span>原编号：${escapeHtml(task.aliases.join("、"))}</span>`
      : ""}
    ${task.blocked ? `<span class="blocked">阻塞：${escapeHtml(task.blockedReason)}</span>` : ""}
    ${task.stateConsistency?.status === "conflict"
      ? `<span class="blocked">状态冲突：顶层已恢复，但最新交接仍为阻塞</span>`
      : ""}
    ${task.stateConsistency?.status === "blocked_handoff"
      ? `<span class="blocked">待恢复交接：先记录新的非阻塞交接</span>`
      : ""}
    ${planDisplayState
      ? `<span>方案记录：${escapeHtml(taskPlanStateText[planDisplayState] || planDisplayState)}</span>`
      : ""}
    ${task.releaseKey ? `<span>日志：${escapeHtml(task.releaseKey)}</span>` : ""}
    ${task.status === "deployed" && !task.releaseVerified ? `<span class="blocked">缺少匹配的永久更新日志</span>` : ""}
    ${task.verifiedLocalUpdateKey ? `<span>本地更新：${escapeHtml(task.verifiedLocalUpdateKey)}</span>` : ""}
    ${task.verifiedNoReleaseCompletionKey ? `<span>任务完成：${escapeHtml(task.verifiedNoReleaseCompletionKey)}</span>` : ""}
    ${task.status === "completed_no_release" && !task.noReleaseCompletionVerified
      ? `<span class="blocked">缺少匹配的无需上线完成记录</span>`
      : ""}
    ${task.status === "local_completed" && !task.localUpdateVerified
      ? `<span class="blocked">历史本地完成｜未补本地更新日志</span>`
      : ""}
  `;
  form.title.value = task.title || "";
  form.projectKey.value = task.projectKey || "";
  form.module.value = task.module || "";
  form.dueAt.value = task.dueAt || "";
  form.plannedDeployAt.value = task.plannedDeployAt || "";
  form.versionCode.value = task.versionCode || "";
  form.requirement.value = task.requirement || "";
  form.scope.value = task.scope || "";
  form.outOfScope.value = task.outOfScope || "";
  form.acceptanceCriteria.value = (task.acceptanceCriteria || []).join("\n");
  form.implementationSummary.value = task.implementationSummary || "";
  form.localAcceptanceStatus.value = task.localAcceptance?.status || "pending";
  form.localAcceptanceChecks.value = (task.localAcceptance?.checks || []).join("\n");
  form.localAcceptanceSummary.value = task.localAcceptance?.summary || "";
  form.rollbackPlan.value = task.rollbackPlan || "";
  form.productionValidation.value = task.productionValidation || "";
  renderTaskPlans();
  renderTaskHandoffs();
  renderTaskEvents();
  renderSelectedTaskClaim();
  renderSelectedTaskBranches();
  configureTaskActions();
  refreshAdminDialogBaseline(nodes.taskDetailDialog);
}

async function readSingleTaskClaim(taskKey) {
  try {
    const result = await requestJson(`/api/admin/task-claims/${encodeURIComponent(taskKey)}`);
    return {
      claim: result.claim || null,
      events: result.events || [],
      conflicts: result.conflicts || []
    };
  } catch (error) {
    const fallback = state.tasks.find((task) => task.taskKey === taskKey)?.activeClaim || null;
    return { claim: fallback, events: [], conflicts: [] };
  }
}

async function readSingleTaskBranches(taskKey, options = {}) {
  try {
    const result = await requestJson(`/api/admin/task-branches/${encodeURIComponent(taskKey)}`, options);
    const items = Array.isArray(result?.lifecycle) ? result.lifecycle
      : result?.lifecycle ? [result.lifecycle]
      : Array.isArray(result?.items) ? result.items
      : result?.lifecycle === null ? [] : null;
    if (!items || items.some(branch => !branch || typeof branch.branchName !== "string" || !branch.branchName)) {
      throw new Error("分支详情返回格式无效，请重试。");
    }
    return { ...result, items };
  } catch (error) {
    if (error.status === 404 && error.code === "TASK_BRANCH_NOT_FOUND") return { items: [], events: [] };
    throw error;
  }
}

function renderSelectedTaskBranches() {
  if (!nodes.taskBranchDetailBody) return;
  const branches = state.selectedTaskBranches || [];
  const statuses = { active: "进行中", integrated: "已集成", archive_ready: "可归档", archived: "已归档", blocked: "阻塞" };
  const primary = branches[0] || null;
  nodes.taskBranchDetailStatus.textContent = primary ? (statuses[primary.status] || primary.status) : "未登记";
  nodes.taskBranchDetailStatus.className = `task-claim-state ${primary?.status === "blocked" ? "is-recovery" : primary ? "is-live" : "is-idle"}`;
  if (!branches.length) {
    nodes.taskBranchDetailBody.innerHTML = `<p class="task-claim-empty">当前任务尚未登记远端分支生命周期。</p>`;
    return;
  }
  nodes.taskBranchDetailBody.innerHTML = branches.map((branch) => `
    <dl class="task-claim-facts task-branch-facts">
      <div class="wide"><dt>分支</dt><dd><code>${escapeHtml(branch.branchName)}</code></dd></div>
      <div><dt>生命周期</dt><dd>${escapeHtml(statuses[branch.status] || branch.status)}</dd></div>
      <div><dt>集成方式</dt><dd>${escapeHtml(branch.integrationMode || "-")}</dd></div>
      <div><dt>HEAD OID</dt><dd><code>${escapeHtml(branch.headSha || "-")}</code></dd></div>
      <div><dt>主线基准</dt><dd><code>${escapeHtml(branch.baseSha || "-")}</code></dd></div>
      <div><dt>工作树</dt><dd>${escapeHtml(branch.worktreePath || "已移除")}</dd></div>
      <div><dt>未提交修改</dt><dd>${branch.dirty ? "有，禁止归档" : "无"}</dd></div>
      <div><dt>活动认领</dt><dd>${escapeHtml((branch.activeClaimIds || []).join("、") || "无")}</dd></div>
      <div class="wide"><dt>阻塞原因</dt><dd>${escapeHtml((branch.blockers || []).join("、") || "无")}</dd></div>
      <div class="wide"><dt>归档引用</dt><dd><code>${escapeHtml(branch.archiveRef || "未归档")}</code></dd></div>
    </dl>
  `).join("");
}

async function reloadSelectedTaskClaim(context = taskClaimReadContext()) {
  const taskKey = state.selectedTask?.taskKey;
  if (!taskKey) return;
  const generation = taskDetailGeneration;
  const result = await readSingleTaskClaim(taskKey);
  if (!isCurrentTaskClaimRead(context) || generation !== taskDetailGeneration || state.selectedTask?.taskKey !== taskKey || !nodes.taskDetailDialog.open) return;
  state.selectedTaskClaim = result.claim;
  state.selectedTaskClaimConflicts = result.conflicts || [];
  state.selectedTask.activeClaim = result.claim;
  const task = state.tasks.find((item) => item.taskKey === taskKey);
  if (task) task.activeClaim = result.claim;
  renderSelectedTaskClaim();
  renderTaskList();
}

function renderSelectedTaskClaim() {
  if (!nodes.taskClaimDetailBody) return;
  const claim = state.selectedTaskClaim || state.selectedTask?.activeClaim || null;
  const view = taskClaimView(claim);
  nodes.taskClaimDetailStatus.className = `task-claim-state ${view.className}`;
  nodes.taskClaimDetailStatus.textContent = view.label;
  if (!claim) {
    nodes.taskClaimDetailBody.innerHTML = `<p class="task-claim-empty">当前没有协作者占用此任务。</p>`;
  } else {
    const files = Array.isArray(claim.files) ? claim.files : [];
    nodes.taskClaimDetailBody.innerHTML = `
      <dl class="task-claim-facts">
        <div><dt>执行者</dt><dd>${escapeHtml(claim.executorUsername || claim.executor || "-")}</dd></div>
        <div><dt>设备</dt><dd>${escapeHtml(claim.deviceName || claim.deviceId || "-")}</dd></div>
        <div><dt>当前阶段</dt><dd>${escapeHtml(taskClaimStatusText[claim.phase] || claim.phase || view.label)}</dd></div>
        <div><dt>工作分支</dt><dd><code>${escapeHtml(claim.branch || "-")}</code></dd></div>
        <div><dt>开始时间</dt><dd>${escapeHtml(formatTime(claim.startedAt))}</dd></div>
        <div><dt>最近心跳</dt><dd>${escapeHtml(formatTime(claim.heartbeatAt || claim.lastHeartbeatAt))}</dd></div>
        <div><dt>租约到期</dt><dd>${escapeHtml(formatTime(claim.leaseExpiresAt))}</dd></div>
        <div><dt>认领版本</dt><dd>${escapeHtml(claim.claimVersion ?? "-")}</dd></div>
        <div class="wide"><dt>占用文件</dt><dd>${files.length
          ? `<ul>${files.map((file) => `<li><code>${escapeHtml(file)}</code></li>`).join("")}</ul>`
          : "未登记文件范围"}</dd></div>
        <div class="wide"><dt>Codex 任务引用</dt><dd>${escapeHtml(claim.threadRef || "未登记")}</dd></div>
        <div class="wide"><dt>最后有效收据</dt><dd><code>${escapeHtml(claim.lastReceipt || "未登记")}</code></dd></div>
        ${claim.reconciliationRef ? `<div class="wide"><dt>恢复对账依据</dt><dd>${escapeHtml(claim.reconciliationRef)}</dd></div>` : ""}
        ${claim.takeoverReason ? `<div class="wide"><dt>接管原因</dt><dd>${escapeHtml(claim.takeoverReason)}</dd></div>` : ""}
      </dl>
    `;
  }
  renderTaskClaimConflicts(state.selectedTaskClaimConflicts);
  const canTakeover = Boolean(claim && taskClaimView(claim).className === "is-recovery");
  const canRelease = Boolean(claim && !["released", "taken_over"].includes(claim.status));
  nodes.taskClaimTakeoverFields.hidden = !canTakeover;
  nodes.taskClaimTakeoverButton.hidden = !canTakeover;
  nodes.taskClaimReleaseButton.hidden = !canRelease;
}

function renderTaskClaimConflicts(conflicts = []) {
  const entries = conflicts.flatMap((conflict) => {
    const files = conflict.files?.length ? conflict.files : [conflict.file || conflict.path || "未知文件"];
    return files.map((file) => ({ ...conflict, file }));
  });
  nodes.taskClaimConflictList.hidden = !conflicts.length;
  nodes.taskClaimConflictList.innerHTML = conflicts.length ? `
    <strong>存在重叠修改，不能并行</strong>
    <ul>${entries.map((conflict) => `
      <li><code>${escapeHtml(conflict.file)}</code> 已由
        ${escapeHtml(conflict.taskKey || "其他任务")} · ${escapeHtml(conflict.executorUsername || conflict.executor || "其他执行者")} 占用</li>
    `).join("")}</ul>
    <p>请等待交接，或由 integration owner 重新划分文件边界。其他不重叠文件不受影响。</p>
  ` : "";
}

async function releaseSelectedTaskClaim() {
  const task = state.selectedTask;
  const claim = state.selectedTaskClaim;
  if (!task || !claim || !confirm(`确认释放 ${task.taskKey} 的当前认领？`)) return;
  setBusy(nodes.taskClaimReleaseButton, true);
  try {
    await requestJson(`/api/admin/task-claims/${encodeURIComponent(task.taskKey)}/release`, {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: `claim-release-${crypto.randomUUID()}`,
        taskRevision: task.revision,
        claimId: claim.claimId,
        expectedClaimVersion: claim.claimVersion
      })
    });
    await refreshTaskClaims();
  } catch (error) {
    renderTaskClaimConflicts(error.conflicts || []);
    showAdminNotice(`认领释放失败：${error.message}`);
  } finally {
    setBusy(nodes.taskClaimReleaseButton, false);
  }
}

async function takeoverSelectedTaskClaim() {
  const task = state.selectedTask;
  const claim = state.selectedTaskClaim;
  const reference = nodes.taskClaimTakeoverReference.value.trim();
  const reason = nodes.taskClaimTakeoverReason.value.trim();
  if (!task || !claim) return;
  if (!reference || !reason || !nodes.taskClaimNoActiveWrites.checked) {
    showAdminNotice("明确接管前必须填写 handoff/Git 对账依据、接管理由，并确认没有活动写入。");
    return;
  }
  if (!confirm(`确认接管 ${task.taskKey}？此操作不会启动新的 Codex 任务。`)) return;
  setBusy(nodes.taskClaimTakeoverButton, true);
  try {
    await requestJson(`/api/admin/task-claims/${encodeURIComponent(task.taskKey)}/takeover`, {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: `claim-takeover-${crypto.randomUUID()}`,
        taskRevision: task.revision,
        originalClaimId: claim.claimId,
        newClaimId: crypto.randomUUID(),
        expectedClaimVersion: claim.claimVersion,
        reconciliationRef: reference,
        noActiveWriteConfirmed: true,
        reason,
        leaseMinutes: 30
      })
    });
    nodes.taskClaimTakeoverReference.value = "";
    nodes.taskClaimTakeoverReason.value = "";
    nodes.taskClaimNoActiveWrites.checked = false;
    await refreshTaskClaims();
  } catch (error) {
    renderTaskClaimConflicts(error.conflicts || []);
    showAdminNotice(`任务接管失败：${error.message}`);
  } finally {
    setBusy(nodes.taskClaimTakeoverButton, false);
  }
}

function setTaskDetailTab(name) {
  nodes.taskTabs.forEach((button) => button.classList.toggle("active", button.dataset.taskTab === name));
  nodes.taskTabPanels.forEach((panel) => {
    panel.hidden = panel.dataset.taskTabPanel !== name;
  });
}

function renderTaskPlans() {
  const select = nodes.taskPlanRevisionSelect;
  if (!select) return;
  select.replaceChildren(...state.selectedTaskPlans.map((plan) => new Option(
    taskPlanStatusText(state.selectedTask, plan, taskPlanStateText),
    String(plan.revision)
  )));
  if (state.selectedTaskPlan) select.value = String(state.selectedTaskPlan.revision);
  fillSelectedTaskPlan();
}

function selectTaskPlanRevision() {
  const session=adminDialogSessions.get(nodes.taskDetailDialog);
  if(session && [...session.drafts.keys()].some(input=>input.closest('.task-plan-fields'))){
    nodes.taskPlanRevisionSelect.value=String(state.selectedTaskPlan?.revision || "");
    showAdminNotice("当前方案有未保存修改，请先保存，或退出并放弃修改后再切换修订。");return;
  }
  const revision = Number(nodes.taskPlanRevisionSelect?.value || 0);
  state.selectedTaskPlan = state.selectedTaskPlans.find((plan) => plan.revision === revision) || null;
  fillSelectedTaskPlan();
}

function fillSelectedTaskPlan() {
  const form = nodes.taskDetailForm.elements;
  const plan = state.selectedTaskPlan;
  const lines = (items) => (items || []).join("\n");
  form.planVersion.value = plan?.planVersion || state.selectedTask?.versionCode || "";
  form.planObjective.value = plan?.objective || "";
  form.planBaselineEvidence.value = plan?.baselineEvidence || "";
  form.planRootCause.value = plan?.rootCause || "";
  form.planImplementationSteps.value = lines(plan?.implementationSteps);
  form.planFiles.value = lines(plan?.affectedSurfaces?.files);
  form.planModules.value = lines(plan?.affectedSurfaces?.modules);
  form.planApis.value = lines(plan?.affectedSurfaces?.apis);
  form.planDatabase.value = lines(plan?.affectedSurfaces?.database);
  form.planInfrastructure.value = lines(plan?.affectedSurfaces?.infrastructure);
  form.planMigration.value = plan?.migrationPlan || "";
  form.planCompatibility.value = plan?.compatibilityPlan || "";
  form.planSecurity.value = plan?.securityBoundaries || "";
  form.planTests.value = lines(plan?.testPlan);
  form.planDeployment.value = lines(plan?.deploymentPlan);
  form.planRollback.value = plan?.rollbackPlan || "";
  form.planStopConditions.value = lines(plan?.stopConditions);
  form.planDependencies.value = lines(plan?.dependencies);
  form.planRisks.value = lines(plan?.risks);
  form.planSourcePath.value = plan?.sourceDocumentPath || "";
  form.planSourceSha256.value = plan?.sourceDocumentSha256 || "";
  const latestRevision = state.selectedTaskPlans[0]?.revision || 0;
  const actions = taskPlanActionState(state.selectedTask, plan, latestRevision);
  const readOnly = actions.readOnly;
  document.querySelectorAll(".task-plan-fields input, .task-plan-fields textarea").forEach((control) => {
    control.readOnly = readOnly;
  });
  nodes.taskPlanStatus.textContent = taskPlanStatusText(state.selectedTask, plan, taskPlanStateText);
  nodes.taskPlanStatus.className = state.selectedTask?.status === "cancelled"
    ? "task-plan-status"
    : `task-plan-status ${plan?.status || "missing"}`;
  nodes.taskNewPlanButton.hidden = !actions.create;
  nodes.taskNewPlanButton.textContent = actions.createLabel || "创建实施方案";
  nodes.taskSavePlanButton.hidden = !actions.save;
  nodes.taskSavePlanButton.textContent = actions.saveLabel || "保存草稿";
  nodes.taskSubmitPlanButton.hidden = !actions.submit;
  nodes.taskSubmitPlanButton.textContent = actions.submitLabel || "提交给我确认";
  nodes.taskConfirmPlanButton.hidden = !actions.confirm;
  nodes.taskConfirmPlanButton.textContent = actions.confirmLabel || "确认并进入执行";
  refreshAdminDialogBaseline(nodes.taskDetailDialog);
}

function taskPlanFromForm() {
  const form = nodes.taskDetailForm.elements;
  const lines = (value) => String(value || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  return {
    planVersion: form.planVersion.value.trim(),
    objective: form.planObjective.value.trim(),
    baselineEvidence: form.planBaselineEvidence.value.trim(),
    rootCause: form.planRootCause.value.trim(),
    implementationSteps: lines(form.planImplementationSteps.value),
    affectedSurfaces: {
      files: lines(form.planFiles.value),
      modules: lines(form.planModules.value),
      apis: lines(form.planApis.value),
      database: lines(form.planDatabase.value),
      infrastructure: lines(form.planInfrastructure.value)
    },
    migrationPlan: form.planMigration.value.trim(),
    compatibilityPlan: form.planCompatibility.value.trim(),
    securityBoundaries: form.planSecurity.value.trim(),
    testPlan: lines(form.planTests.value),
    deploymentPlan: lines(form.planDeployment.value),
    rollbackPlan: form.planRollback.value.trim(),
    stopConditions: lines(form.planStopConditions.value),
    dependencies: lines(form.planDependencies.value),
    risks: lines(form.planRisks.value),
    sourceDocumentPath: form.planSourcePath.value.trim(),
    sourceDocumentSha256: form.planSourceSha256.value.trim().toLowerCase()
  };
}

async function createTaskPlanRevision() {
  const task = state.selectedTask;
  if (!task) return;
  const currentPlan = state.selectedTaskPlan;
  const message = !currentPlan
    ? "创建第一份实施方案？"
    : currentPlan.status === "pending_confirmation"
      ? "退回修改会保留当前待确认版本，并创建一份新的方案草稿。继续吗？"
      : "修改方案会保留当前已确认版本，并在新修订确认前暂停后续流转。继续吗？";
  if (!confirm(message)) return;
  try {
    const endpoint = state.selectedTaskPlan
      ? `/api/admin/tasks/${encodeURIComponent(task.taskKey)}/plans/${state.selectedTaskPlan.revision}/supersede`
      : `/api/admin/tasks/${encodeURIComponent(task.taskKey)}/plans`;
    const result = await requestJson(endpoint, {
      method: "POST",
      body: JSON.stringify({
        revision: task.revision,
        ...(state.selectedTaskPlan ? {} : { plan: {
          planVersion: task.versionCode,
          objective: task.requirement,
          sourceDocumentPath: "",
          sourceDocumentSha256: ""
        } })
      })
    });
    state.selectedTask = result.task;
    state.selectedTaskPlans.unshift(result.plan);
    state.selectedTaskPlan = result.plan;
    replaceTaskInState(result.task);
    renderTaskPlans();
    configureTaskActions();
    setTaskDetailTab("plan");
  } catch (error) {
    showAdminNotice(`方案修订创建失败：${error.message}`);
  }
}

async function saveSelectedTaskPlan(options = {}) {
  const task = state.selectedTask;
  const plan = state.selectedTaskPlan;
  if (!task || !plan) return null;
  try {
    const result = await requestJson(
      `/api/admin/tasks/${encodeURIComponent(task.taskKey)}/plans/${plan.revision}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          revision: task.revision,
          planRecordRevision: plan.recordRevision,
          patch: taskPlanFromForm()
        })
      }
    );
    state.selectedTask = result.task;
    replaceTaskInState(result.task);
    markAdminFieldsSaved(nodes.taskDetailDialog,'.task-plan-fields');
    replaceSelectedTaskPlan(result.plan);
    if (!options.silent) renderTaskPlans();
    return result;
  } catch (error) {
    showAdminNotice(`方案保存失败：${error.message}`);
    return null;
  }
}

async function submitSelectedTaskPlan() {
  const saved = await saveSelectedTaskPlan({ silent: true });
  if (!saved) return;
  try {
    const result = await requestJson(
      `/api/admin/tasks/${encodeURIComponent(saved.task.taskKey)}/plans/${saved.plan.revision}/submit`,
      {
        method: "POST",
        body: JSON.stringify({
          revision: saved.task.revision,
          planRecordRevision: saved.plan.recordRevision
        })
      }
    );
    state.selectedTask = result.task;
    replaceTaskInState(result.task);
    replaceSelectedTaskPlan(result.plan);
    await reloadSelectedTask();
    setTaskDetailTab(taskDefaultDetailTab(state.selectedTask));
    renderTaskList();
  } catch (error) {
    showAdminNotice(`方案不能提交确认：${error.message}`);
  }
}

async function confirmSelectedTaskPlan() {
  const task = state.selectedTask;
  const plan = state.selectedTaskPlan;
  if (!task || !plan) return;
  if (!confirm(`确认实施 ${task.taskKey} 的方案修订 ${plan.revision}？确认后内容不可修改。`)) return;
  try {
    const result = await requestJson(
      `/api/admin/tasks/${encodeURIComponent(task.taskKey)}/plans/${plan.revision}/confirm`,
      {
        method: "POST",
        body: JSON.stringify({
          revision: task.revision,
          planRecordRevision: plan.recordRevision,
          confirmation: "确认实施方案"
        })
      }
    );
    state.selectedTask = result.task;
    replaceTaskInState(result.task);
    replaceSelectedTaskPlan(result.plan);
    await reloadSelectedTask();
    setTaskDetailTab(taskDefaultDetailTab(state.selectedTask));
    renderTaskList();
  } catch (error) {
    showAdminNotice(`方案确认失败：${error.message}`);
  }
}

function replaceSelectedTaskPlan(plan) {
  const index = state.selectedTaskPlans.findIndex((item) => item.revision === plan.revision);
  if (index === -1) state.selectedTaskPlans.unshift(plan);
  else state.selectedTaskPlans.splice(index, 1, plan);
  state.selectedTaskPlans.sort((left, right) => right.revision - left.revision);
  state.selectedTaskPlan = plan;
}

async function copyTaskExecutionPackage(format = "json") {
  const task = state.selectedTask;
  if (!task) return;
  try {
    const result = await requestJson(
      `/api/admin/tasks/${encodeURIComponent(task.taskKey)}/execution-package`
    );
    const content = format === "markdown"
      ? formatTaskExecutionPackageMarkdown(result.executionPackage)
      : JSON.stringify(result.executionPackage, null, 2);
    await navigator.clipboard.writeText(content);
    showAdminNotice(`AI 执行包 ${format === "markdown" ? "Markdown" : "JSON"} 已经复制。`);
  } catch (error) {
    showAdminNotice(`AI 执行包复制失败：${error.message}`);
  }
}

function formatTaskExecutionPackageMarkdown(pkg) {
  const list = (items) => (items || []).map((item) => `- ${item}`).join("\n") || "- 无";
  const plan = pkg.confirmedPlan;
  return [
    `# ${pkg.task.taskKey} ${pkg.task.title}`,
    "",
    `- 阶段：${pkg.task.stage}`,
    `- 状态：${pkg.task.status}`,
    `- 版本：${pkg.task.versionCode || "待定"}`,
    `- 期日：${pkg.task.dueAt || "待定"}`,
    "",
    "## 需求",
    pkg.requirement.statement || "未填写",
    "",
    "### 范围",
    pkg.requirement.scope || "未填写",
    "",
    "### 明确不做",
    pkg.requirement.outOfScope || "未填写",
    "",
    "### 验收标准",
    list(pkg.requirement.acceptanceCriteria),
    "",
    "## 已确认实施方案",
    plan ? `- 修订：${plan.revision}\n- 版本：${plan.planVersion}\n- SHA-256：${plan.sourceDocumentSha256}` : "尚未确认",
    "",
    "### 实施步骤",
    list(plan?.implementationSteps),
    "",
    "### 测试计划",
    list(plan?.testPlan),
    "",
    "### 部署计划",
    list(plan?.deploymentPlan),
    "",
    "### 停止条件",
    list(plan?.stopConditions),
    "",
    "## 当前交接",
    `- 当前步骤：${pkg.progress.currentStep || 0}`,
    `- 下一动作：${pkg.progress.nextAction || "未填写"}`,
    `- 实施授权：${pkg.guardrails.implementationAuthorized ? "是" : "否"}`,
    `- 部署授权：${pkg.guardrails.deploymentAuthorized ? "是" : "否"}`,
    `- 付费调用授权：${pkg.guardrails.paidCallsAuthorized ? "是" : "否"}`,
    "",
    "### 阻塞项",
    list(pkg.progress.blockers),
    "",
    "### 禁止动作",
    list(pkg.guardrails.forbiddenActions)
  ].join("\n");
}

function renderTaskHandoffs() {
  if (!nodes.taskHandoffList) return;
  if (!state.selectedTaskHandoffs.length) {
    nodes.taskHandoffList.innerHTML = emptyStateHtml("暂无执行交接快照");
    return;
  }
  nodes.taskHandoffList.replaceChildren(...state.selectedTaskHandoffs.map((handoff) => {
    const item = document.createElement("article");
    item.innerHTML = `
      <div>
        <strong>步骤 ${escapeHtml(handoff.currentStep)} · ${escapeHtml(handoff.executionStatus)}</strong>
        <time>${escapeHtml(formatTime(handoff.recordedAt))}</time>
      </div>
      <p>${escapeHtml(handoff.nextAction)}</p>
      <small>${escapeHtml(handoff.lastExecutor)} · 方案 ID ${escapeHtml(handoff.planId)}</small>
    `;
    return item;
  }));
}

async function recordTaskHandoff() {
  const task = state.selectedTask;
  if (!task) return;
  const form = nodes.taskDetailForm.elements;
  const lines = (value) => String(value || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  const nextAction = form.handoffNextAction.value.trim();
  if (!nextAction) {
    showAdminNotice("下一动作不能为空。");
    return;
  }
  try {
    const result = await requestJson(`/api/admin/tasks/${encodeURIComponent(task.taskKey)}/handoffs`, {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: `handoff-${crypto.randomUUID()}`,
        executionStatus: form.handoffExecutionStatus.value,
        currentStep: Number(form.handoffCurrentStep.value || 0),
        completedSteps: lines(form.handoffCompletedSteps.value),
        nextAction,
        blockers: lines(form.handoffBlockers.value),
        changedFiles: lines(form.handoffChangedFiles.value),
        commits: lines(form.handoffCommits.value),
        evidence: lines(form.handoffEvidence.value),
        candidate: form.handoffCandidate.value.trim(),
        rollbackPoint: form.handoffRollbackPoint.value.trim()
      })
    });
    markAdminFieldsSaved(nodes.taskDetailDialog,'[data-task-tab-panel="handoff"]');
    state.selectedTaskHandoffs.unshift(result.item);
    renderTaskHandoffs();
  } catch (error) {
    showAdminNotice(`交接快照保存失败：${error.message}`);
  }
}

function renderTaskEvents() {
  if (!state.selectedTaskEvents.length) {
    nodes.taskEventList.innerHTML = emptyStateHtml("暂无流转记录");
    return;
  }
  nodes.taskEventList.replaceChildren(...state.selectedTaskEvents.map((event) => {
    const item = document.createElement("article");
    item.innerHTML = `
      <time>${escapeHtml(formatTime(event.recordedAt))}</time>
      <strong>${escapeHtml(event.summary)}</strong>
      <small>${escapeHtml(event.actor)} · ${escapeHtml(event.eventType)}</small>
    `;
    return item;
  }));
}

function configureTaskActions() {
  const task = state.selectedTask;
  if (!task) return;
  const terminal = isTerminalTask(task);
  const localTask = task.namespace === "LOCAL";
  const blockedHandoff = task.stateConsistency?.latestHandoffBlocked === true;
  nodes.taskBlockButton.textContent = task.blocked && blockedHandoff
    ? "先记录恢复交接"
    : task.blocked ? "恢复任务" : "标记阻塞";
  nodes.taskBlockButton.disabled = task.blocked && blockedHandoff;
  nodes.taskOperationsMenu.hidden = terminal;
  nodes.taskOperationsMenu.open = false;
  nodes.taskBlockButton.hidden = terminal;
  nodes.taskCancelButton.hidden = terminal;
  const transition = nextTaskTransition(task);
  document.querySelectorAll(".task-detail-fields input, .task-detail-fields textarea").forEach((control) => {
    control.readOnly = terminal;
  });
  document.querySelectorAll(
    "[data-task-tab-panel='acceptance'] input, [data-task-tab-panel='acceptance'] textarea"
  ).forEach((control) => {
    control.readOnly = terminal;
  });
  document.querySelectorAll(
    "[data-task-tab-panel='acceptance'] select, .task-handoff-fields input, .task-handoff-fields textarea, .task-handoff-fields select"
  ).forEach((control) => {
    control.disabled = terminal;
  });
  document.querySelectorAll("[data-production-only]").forEach((control) => {
    control.hidden = localTask;
  });

  nodes.taskRequirementSaveButton.hidden = terminal;
  nodes.taskRequirementTransitionButton.hidden = terminal || task.stage !== "backlog";
  nodes.taskRequirementTransitionButton.textContent = "进入建立需求";

  const canRecordHandoff = !terminal;
  nodes.taskRecordHandoffButton.hidden = !canRecordHandoff;
  nodes.taskCopyPackageMarkdownButton.hidden = !task.activePlanId;
  nodes.taskHandoffTransitionButton.hidden = terminal || transition.action !== "submit_local_acceptance";
  nodes.taskHandoffTransitionButton.disabled = task.blocked || blockedHandoff;
  nodes.taskHandoffTransitionButton.textContent = transition.label;

  nodes.taskAcceptanceSaveButton.hidden = terminal;
  const acceptanceActions = new Set([
    "approve_local_acceptance",
    "complete_local_task",
    "start_deployment",
    "start_production_acceptance"
  ]);
  const auditOnlyTransition = ["start_deployment", "start_production_acceptance"].includes(transition.action);
  nodes.taskAcceptanceTransitionButton.hidden = terminal || !acceptanceActions.has(transition.action);
  nodes.taskAcceptanceTransitionButton.disabled = !auditOnlyTransition && (task.blocked || blockedHandoff);
  nodes.taskAcceptanceTransitionButton.textContent = transition.label;
}

function nextTaskTransition(task) {
  if (task.status === "local_completed") return { action: "", label: "本地完成，无需上线" };
  if (task.status === "completed_no_release") return { action: "", label: "已完成，无需上线" };
  if (task.status === "deployed") return { action: "", label: "已上线" };
  if (task.status === "rolled_back") return { action: "", label: "已回滚" };
  if (task.status === "cancelled") return { action: "", label: "已取消" };
  if (task.stage === "backlog") return { action: "start_requirements", label: "进入建立需求" };
  if (task.stage === "requirements") return { action: "confirm_requirements", label: "确认需求并执行" };
  if (task.stage === "execution") return { action: "submit_local_acceptance", label: "提交本地验收" };
  if (task.stage === "local_acceptance" && task.namespace === "LOCAL") {
    return { action: "complete_local_task", label: "登记本地更新并完成" };
  }
  if (task.stage === "local_acceptance") return { action: "approve_local_acceptance", label: "通过并等待上线" };
  if (task.status === "ready_to_deploy") {
    return { action: "start_deployment", label: "登记服务器开始部署" };
  }
  if (task.status === "deploying") {
    return { action: "start_production_acceptance", label: "登记服务器进入生产验收" };
  }
  return { action: "", label: "等待永久更新日志" };
}

function taskPatchFromForm() {
  const form = nodes.taskDetailForm.elements;
  const lines = (value) => String(value || "").split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
  const patch = {
    title: form.title.value.trim(),
    projectKey: form.projectKey.value,
    module: form.module.value.trim(),
    dueAt: form.dueAt.value,
    plannedDeployAt: form.plannedDeployAt.value,
    versionCode: form.versionCode.value.trim(),
    requirement: form.requirement.value.trim(),
    scope: form.scope.value.trim(),
    outOfScope: form.outOfScope.value.trim(),
    acceptanceCriteria: lines(form.acceptanceCriteria.value),
    implementationSummary: form.implementationSummary.value.trim(),
    localAcceptance: {
      status: form.localAcceptanceStatus.value,
      checks: lines(form.localAcceptanceChecks.value),
      summary: form.localAcceptanceSummary.value.trim()
    },
    rollbackPlan: form.rollbackPlan.value.trim(),
    productionValidation: form.productionValidation.value.trim()
  };
  if (state.selectedTask?.namespace === "LOCAL") {
    delete patch.plannedDeployAt;
    delete patch.productionValidation;
  }
  return patch;
}

async function saveSelectedTask(options = {}) {
  const task = state.selectedTask;
  if (!task) return null;
  const patch = taskPatchFromForm();
  if (!patch.title || !patch.module || !patch.dueAt) {
    showAdminNotice("任务标题、所属模块和截止日期不能为空。");
    return null;
  }
  try {
    const result = await requestJson(`/api/admin/tasks/${encodeURIComponent(task.taskKey)}`, {
      method: "PATCH",
      body: JSON.stringify({ revision: task.revision, patch })
    });
    state.selectedTask = result.task;
    replaceTaskInState(result.task);
    markAdminFieldsSaved(nodes.taskDetailDialog,'[data-task-tab-panel="requirement"], [data-task-tab-panel="acceptance"]');
    await reloadTaskProjects();
    if (!options.silent) await reloadSelectedTask();
    renderTaskList();
    return result.task;
  } catch (error) {
    showAdminNotice(`任务保存失败：${error.message}`);
    return null;
  }
}

async function transitionSelectedTask() {
  let task = await saveSelectedTask({ silent: true });
  if (!task) return;
  const action = nextTaskTransition(task).action;
  if (!action) return;
  try {
    const result = await requestJson(`/api/admin/tasks/${encodeURIComponent(task.taskKey)}/transition`, {
      method: "POST",
      body: JSON.stringify({ revision: task.revision, action, payload: {} })
    });
    state.selectedTask = result.task;
    replaceTaskInState(result.task);
    await reloadSelectedTask();
    renderTaskList();
  } catch (error) {
    showAdminNotice(`任务不能流转：${error.message}`);
  }
}

async function toggleSelectedTaskBlocked() {
  const task = state.selectedTask;
  if (!task) return;
  if (task.blocked && task.stateConsistency?.latestHandoffBlocked) {
    showAdminNotice("最新交接仍为阻塞，请先记录新的非阻塞恢复交接，再恢复任务。");
    return;
  }
  const action = task.blocked ? "resume" : "block";
  const reason = task.blocked ? "管理员恢复任务" : prompt("请输入阻塞原因：", "");
  if (!task.blocked && !reason?.trim()) return;
  await runTaskTransition(action, { reason: reason?.trim(), comment: reason?.trim() });
}

async function cancelSelectedTask() {
  const reason = prompt("取消后不能继续流转，请填写取消原因：", "");
  if (!reason?.trim()) return;
  if (!confirm(`确认取消 ${state.selectedTask?.taskKey}？`)) return;
  await runTaskTransition("cancel", { reason: reason.trim() });
}

async function runTaskTransition(action, payload) {
  const task = state.selectedTask;
  if (!task) return;
  try {
    const result = await requestJson(`/api/admin/tasks/${encodeURIComponent(task.taskKey)}/transition`, {
      method: "POST",
      body: JSON.stringify({ revision: task.revision, action, payload })
    });
    state.selectedTask = result.task;
    replaceTaskInState(result.task);
    await reloadSelectedTask();
    renderTaskList();
  } catch (error) {
    showAdminNotice(`任务状态更新失败：${error.message}`);
  }
}

async function reloadSelectedTask() {
  const taskKey = state.selectedTask?.taskKey;
  if (!taskKey) return;
  if (!nodes.taskDetailDialog.open) return;
  const selectedRevision = state.selectedTaskPlan?.revision;
  const tab = [...nodes.taskTabs].find(button => button.classList.contains("active"))?.dataset.taskTab;
  await openTaskDetail(taskKey);
  if (state.selectedTask?.taskKey === taskKey && nodes.taskDetailDialog.open) {
    replaceTaskInState(state.selectedTask);
    state.selectedTaskPlan = state.selectedTaskPlans.find(plan => plan.revision === selectedRevision) || state.selectedTaskPlan;
    renderTaskPlans();
    if (tab) setTaskDetailTab(tab);
  }
}

function replaceTaskInState(task) {
  const index = state.tasks.findIndex((item) => item.taskKey === task.taskKey);
  const activeClaim = task.activeClaim || (index === -1 ? null : state.tasks[index].activeClaim) || null;
  const nextTask = { ...task, activeClaim };
  if (index === -1) state.tasks.unshift(nextTask);
  else state.tasks.splice(index, 1, nextTask);
  state.tasks = sortTasksByCreatedAt(state.tasks);
}

function sortTasksByCreatedAt(tasks) {
  return [...tasks].sort((left, right) => {
    const byTime = String(right.createdAt || "").localeCompare(String(left.createdAt || ""));
    if (byTime) return byTime;
    return Number(right.id || 0) - Number(left.id || 0);
  });
}

function riskText(value) {
  return { low: "低风险", medium: "中风险", high: "高风险", critical: "严重" }[value] || value;
}

function renderReleases() {
  const displayEntries = buildUpdateLogDisplayEntries(state.releases);
  const correctedCount = displayEntries.filter((item) => item.corrected).length;
  if (nodes.releaseCount) {
    nodes.releaseCount.textContent = correctedCount
      ? `共 ${state.releaseTotal} 条永久审计记录 · ${correctedCount} 条原记录已折叠校正`
      : `共 ${state.releaseTotal} 条永久审计记录`;
  }
  if (!state.releases.length) {
    nodes.releaseList.innerHTML = updateLogHeadPending ? `<div class="admin-state admin-loading-state" role="status"><strong>正在读取更新日志…</strong></div>` : emptyStateHtml("暂无更新记录");
    nodes.loadOlderReleases.hidden = true;
    return;
  }
  nodes.releaseList.replaceChildren(...displayEntries.map(({ entry, original, corrected }) => {
    const isLocal = entry.kind === "local";
    const isTaskCompletion = entry.kind === "task";
    const kindLabel = isLocal ? "本地更新" : isTaskCompletion ? "任务完成" : "产品上线";
    const kindClass = isLocal ? "local" : isTaskCompletion ? "task" : "production";
    const card = document.createElement("article");
    card.className = `release-card${corrected ? " release-card-corrected" : ""}${isLocal ? " release-card-local" : ""}${isTaskCompletion ? " release-card-task" : ""}`;
    card.dataset.detailKey = `update:${entry.id}`;
    const details = Array.isArray(entry.details) ? entry.details : [];
    const changedFiles = Array.isArray(entry.changedFiles) ? entry.changedFiles : [];
    const verificationSummary = String(entry.verification?.summary || "").trim();
    card.innerHTML = `
      <div class="release-card-summary" tabindex="0" role="button">
        <header>
          <div>
            <time>${escapeHtml(formatTime(entry.occurredAt || entry.deployedAt || entry.completedAt))}</time>
            <h3>${escapeHtml(entry.title)}</h3>
          </div>
          <div class="release-card-badges">
            <span class="update-kind-badge ${kindClass}">${kindLabel}</span>
            <span class="release-task-number">${entry.taskKey
              ? `任务编号：${escapeHtml(entry.taskKey)}${entry.taskKeySource === "release_key" ? "（历史匹配）" : ""}`
              : "历史日志｜未关联任务"}</span>
            ${corrected ? `<span class="release-correction-badge">已校正</span>` : ""}
            <span class="release-version">${escapeHtml(isLocal || isTaskCompletion
              ? `方案修订${entry.planRevision || "-"}`
              : entry.version)}</span>
          </div>
        </header>
        <p>${escapeHtml(entry.summary)}</p>
        ${details.length ? `<ul>${details.slice(0, 4).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
        ${(isLocal || isTaskCompletion) && verificationSummary ? `<p>验收：${escapeHtml(verificationSummary)}</p>` : ""}
        ${isLocal && changedFiles.length
          ? `<ul>${changedFiles.slice(0, 4).map((item) => `<li>变更文件：${escapeHtml(item)}</li>`).join("")}</ul>`
          : ""}
        <footer>
          <span>${isLocal || isTaskCompletion ? "完成人" : "发布人"}：${escapeHtml(entry.actor || (isLocal || isTaskCompletion ? "admin" : "deployment"))}</span>
          <span>${isLocal || isTaskCompletion
            ? `记录 ${escapeHtml(entry.updateKey || "-")}`
            : entry.commitSha
              ? `提交 ${escapeHtml(entry.commitSha.slice(0, 12))}`
              : "基础设施更新"}</span>
        </footer>
      </div>
      ${corrected && original ? releaseAuditRecordHtml(original) : ""}
    `;
    const summary = card.querySelector(".release-card-summary");
    const select = () => {
      selectDetailCard(card);
      showDetails(corrected ? { ...entry, correctedOriginalAuditRecord: original } : entry, {
        target: nodes.releaseDetailPanel
      });
    };
    summary.addEventListener("click", select);
    summary.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select();
      }
    });
    return card;
  }));
  nodes.loadOlderReleases.hidden = !state.releaseNextCursor;
}

function releaseAuditRecordHtml(original) {
  const details = Array.isArray(original?.details) ? original.details : [];
  return `
    <details class="release-audit-record">
      <summary>查看原始审计记录（永久保留）</summary>
      <div>
        <time>${escapeHtml(formatTime(original?.deployedAt))}</time>
        <strong>${escapeHtml(original?.title || "原始记录")}</strong>
        <p>${escapeHtml(original?.summary || "")}</p>
        ${details.length ? `<ul>${details.slice(0, 4).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
        <small>任务编号：${escapeHtml(original?.taskKey || "历史日志｜未关联任务")}${original?.taskKeySource === "release_key" ? "（历史匹配）" : ""}</small>
        <small>releaseKey：${escapeHtml(original?.releaseKey || "-")}</small>
      </div>
    </details>
  `;
}

function setActiveView(view, options = {}) {
  const nextView = nodes.viewPanels.some((panel) => panel.dataset.viewPanel === view) ? view : "overview";
  const changedView = state.activeView !== nextView;
  if (changedView) taskClaimViewEpoch += 1;
  state.activeView = nextView;
  adminShell.setScope({ view: nextView });
  nodes.pageTitleBlock.hidden = false;
  const activeNavigation = Array.from(nodes.navItems).find((item) => item.dataset.view === nextView);
  nodes.pageTitle.textContent = activeNavigation?.querySelector("strong")?.textContent || "管理后台";
  nodes.pageSubtitle.textContent = activeNavigation?.querySelector("small")?.textContent || "";
  if (compactNavigation.matches) {
    const focusWasInNavigation = monitorSidebar.contains(document.activeElement);
    monitorShell.classList.remove("nav-open");
    syncNavigation();
    if (focusWasInNavigation) sidebarToggle.focus();
  }
  if (nextView === "tasks") {
    nodes.pageTitle.textContent = "任务中心";
    renderActiveProjectContext();
  }
  document.querySelector(".content-pane")?.classList.toggle("task-mode", nextView === "tasks");
  nodes.viewPanels.forEach((panel) => {
    const active = panel.dataset.viewPanel === nextView;
    panel.hidden = !active;
    panel.classList.toggle("active", active);
  });
  nodes.navItems.forEach((item) => {
    const active = item.dataset.view === nextView;
    item.classList.toggle("active", active);
    item.setAttribute("aria-current", active ? "page" : "false");
  });
  if (options.updateHash !== false) {
    history.replaceState(null, "", `#${nextView}`);
  }
  document.dispatchEvent(new CustomEvent("admin:view",{detail:{view:nextView}}));
  if(changedView&&monitorStarted){connectTaskClaimStream();refresh({view:nextView,force:true}).catch(error=>showAdminNotice("页面读取失败："+error.message));}
  if (changedView) { document.querySelector(".content-pane")?.scrollTo({top:0,behavior:"instant"}); window.scrollTo({ top: 0, behavior: "instant" }); if(options.updateHash!==false)nodes.pageTitle.focus({preventScroll:true}); }
}

function showDetails(value, options = {}) {
  const target = options.target || nodes.detailPanel;
  target.textContent = JSON.stringify(value, null, 2);
  if (options.hintTarget) {
    options.hintTarget.textContent = options.hintText || "已选择检查项";
  }
}

function showDetailState(target, message, state) {
  delete target.dataset.detailIdentity;
  const note = document.createElement("p");
  note.className = "admin-detail-state";
  note.dataset.state = state;
  note.setAttribute("role", "status");
  note.textContent = message;
  target.replaceChildren(note);
}

function renderDetailSummary(target, fields, raw, identity = "") {
  const previousFocus = target.contains(document.activeElement);
  const sameDetail = target.dataset.detailIdentity === identity;
  const rawWasOpen = sameDetail && (target.querySelector(".admin-detail-raw")?.open || false);
  target.dataset.detailIdentity = identity;
  const summary = document.createElement("dl");
  summary.className = "admin-detail-summary";
  for (const [name, value] of fields) {
    if (value == null || value === "") continue;
    const term = document.createElement("dt");
    term.textContent = name;
    const description = document.createElement("dd");
    description.textContent = String(value);
    summary.append(term, description);
  }
  target.replaceChildren(summary);
  if (raw !== undefined) {
    const details = document.createElement("details");
    details.className = "admin-detail-raw";
    details.open = rawWasOpen;
    const label = document.createElement("summary");
    label.textContent = "查看原始 JSON";
    const pre = document.createElement("pre");
    pre.textContent = JSON.stringify(raw, null, 2);
    details.append(label, pre);
    target.append(details);
    if (previousFocus && sameDetail) label.focus({ preventScroll: true });
  }
  return summary;
}

function checkMetricFields(details) {
  if (!details || typeof details !== "object") return [];
  const metrics = [
    ["responseMs", "响应时间", " ms"], ["thresholdMs", "阈值", " ms"], ["durationMs", "耗时", " ms"],
    ["region", "区域", ""], ["httpStatus", "HTTP 状态", ""], ["cpuPercent", "CPU 使用率", "%"], ["memoryPercent", "内存使用率", "%"]
  ];
  return metrics.flatMap(([key, label, unit]) => {
    const value = details[key];
    return typeof value === "number" || typeof value === "string" ? [[label, `${value}${unit}`]] : [];
  });
}

function selectDetailCard(element) {
  state.selectedDetailKey = element.dataset.detailKey || null;
  document.querySelectorAll(".selected-card").forEach((item) => item.classList.remove("selected-card"));
  element.classList.add("selected-card");
}

function restoreSelectedCard() {
  if (!state.selectedDetailKey) return;
  const selected = document.querySelector(`[data-detail-key="${cssEscape(state.selectedDetailKey)}"]`);
  if (selected) selected.classList.add("selected-card");
}

function showPanelMessage(target, message) {
  if (target) target.textContent = message;
}

function displayMessageForCheck(check) {
  return displayMonitorMessage(check, cloudPermissionHints);
}

function enrichCheckForDisplay(check) {
  return enrichMonitorCheck(
    check,
    cloudPermissionHints,
    "这是腾讯云 CAM 权限待补齐，不影响主站、COS、CDN 图片访问主链路。"
  );
}

async function requestJson(url, options = {}) {
  const { timeoutMs, ...requestOptions } = options;
  const method = requestOptions.method || "GET";
  const owner=[...document.querySelectorAll("dialog[open]")].at(-1);
  const editing=method!=="GET" && method!=="HEAD" ? adminDialogSessions.get(owner) : null;
  if(editing?.pending)throw new Error("当前操作正在处理，请等待结果，不要重复提交。");
  const locked=editing ? [...owner.querySelectorAll('input,select,textarea,button:not([data-dialog-close])')].map(control=>[control,control.disabled]) : [];
  if(editing){editing.pending=true;owner.setAttribute("aria-busy","true");for(const [control] of locked)control.disabled=true;}
  try { return await withRequestDeadline(async signal => {
  const response = await fetch(url, {
    ...requestOptions,
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  if (response.status === 401) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("Authentication required");
  }
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(data?.error || response.statusText);
    error.status = response.status;
    error.code = data?.code || "";
    error.conflicts = data?.conflicts || data?.details?.conflicts || [];
    error.response = data;
    throw error;
  }
  return data;
  }, { signal: options.signal, method, timeoutMs: timeoutMs || (method === "GET" ? 20_000 : 180_000) });
  } finally { if(editing){editing.pending=false;owner.removeAttribute("aria-busy");for(const [control,disabled] of locked)control.disabled=disabled;} }
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.setAttribute("aria-busy",String(busy));
  button.style.opacity = busy ? "0.65" : "";
}

function normalizeStatus(value) {
  const status = String(value || "unknown").toLowerCase();
  return ["ok", "info", "warning", "critical", "unknown"].includes(status) ? status : "unknown";
}

function labelForCheck(name = "") {
  const labels = {
    "site.health": "主站健康",
    "site.history_tail": "历史接口",
    "site.chat": "聊天接口",
    "site.history_read": "历史读取",
    "site.chat_read": "聊天读取",
    "data.pending_stale": "超时任务",
    "data.external_image_errors": "外部图片错误",
    "data.missing_derivatives": "衍生图完整性",
    "data.chat_thumbnails": "聊天缩略图",
    "image.thumbnail_url": "缩略图入口",
    "image.preview_url": "预览图入口",
    "image.original_signed_url": "原图签名",
    "image_relay.configuration": "图片中转站配置",
    "cos.configuration": "COS 配置",
    "cos.latest_object_head": "COS 原图对象",
    "cdn.configuration": "CDN 配置",
    "cdn.thumbnail_head": "CDN 缩略图",
    "cdn.preview_head": "CDN 预览图",
    "server.memory": "服务器内存",
    "server.cpu": "服务器 CPU",
    "server.disk": "服务器磁盘",
    "server.bandwidth": "服务器带宽",
    "tencent.credentials": "腾讯云密钥",
    "tencent.monitor_api": "云监控权限",
    "tencent.cdn_config": "CDN 配置权限",
    "tencent.cdn_data": "CDN 流量权限",
    "tencent.cam_api": "CAM API",
    "tencent.lighthouse_api": "轻量服务器权限",
    "monitor.manual_run": "手动巡检"
  };
  return labels[name] || name;
}

function formatTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false, timeZone: TASK_BUSINESS_TIME_ZONE });
}

function formatTaskBusinessDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(
    taskBusinessDateFormatter
      .formatToParts(date)
      .filter(({ type }) => ["year", "month", "day"].includes(type))
      .map(({ type, value: part }) => [type, part])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function cssEscape(value) {
  if (window.CSS?.escape) return CSS.escape(value);
  return String(value).replace(/["\\]/g, "\\$&");
}

function initialViewFromHash() {
  const hash = location.hash.replace(/^#/, "");
  return hash || "overview";
}
function adminDialogInputs(dialog) {
  return [...dialog.querySelectorAll('input:not([type="hidden"]),textarea,select')].filter(input=>input.name || input.id?.startsWith("taskClaim"));
}
function adminInputValue(input) { return ["checkbox","radio"].includes(input.type) ? input.checked : input.value; }
function beginAdminDialog(dialog) {
  adminDialogSessions.set(dialog,{baseline:new Map(adminDialogInputs(dialog).map(input=>[input,adminInputValue(input)])),drafts:new Map(),pending:false,returnFocus:document.activeElement});
  dialog.querySelector(".admin-discard-prompt")?.remove();dialog.querySelector(".admin-notice")?.remove();
}
function refreshAdminDialogBaseline(dialog) {
  const session=adminDialogSessions.get(dialog);if(!session)return;
  for(const input of adminDialogInputs(dialog)){
    if(session.drafts.has(input)){
      if(["checkbox","radio"].includes(input.type))input.checked=session.drafts.get(input);else input.value=session.drafts.get(input);
    }else session.baseline.set(input,adminInputValue(input));
  }
}
function markAdminFieldsSaved(dialog,selector) {
  const session=adminDialogSessions.get(dialog);if(!session)return;
  for(const input of adminDialogInputs(dialog))if(input.closest(selector)){session.drafts.delete(input);session.baseline.set(input,adminInputValue(input));}
}
function requestAdminDialogClose(dialog) {
  if(!dialog)return;
  const session=adminDialogSessions.get(dialog);
  if(session?.pending){showAdminNotice("正在处理，请等待结果后再退出。",dialog);return;}
  if(!session?.drafts.size){dialog.close();return;}
  let prompt=dialog.querySelector(".admin-discard-prompt");
  if(!prompt){
    prompt=document.createElement("section");prompt.className="admin-discard-prompt";prompt.setAttribute("aria-label","退出确认");
    prompt.innerHTML='<p>有未保存的修改。退出后这些输入将丢失。</p><div><button type="button" data-admin-keep>继续编辑</button><button type="button" data-admin-discard>放弃修改并退出</button></div>';
    dialog.querySelector("header")?.after(prompt);
    prompt.querySelector("[data-admin-keep]").addEventListener("click",()=>{prompt.remove();session.editFocus?.focus();});
    prompt.querySelector("[data-admin-discard]").addEventListener("click",()=>{if(!session.pending)dialog.close();});
  }
  prompt.scrollIntoView({block:"nearest"});prompt.querySelector("[data-admin-keep]").focus();
}
function showAdminNotice(message, target) {
  const scope=target || [...document.querySelectorAll("dialog[open]")].at(-1) || document.querySelector(".monitor-view.active");
  if(!scope)return;
  let notice=scope.querySelector(".admin-notice");
  if(!notice){notice=document.createElement("section");notice.className="admin-notice";notice.innerHTML='<p></p><button type="button" aria-label="关闭提示">关闭</button>';notice.querySelector("button").addEventListener("click",()=>notice.remove());const header=scope.matches("dialog")?scope.querySelector("header"):null;if(header)header.after(notice);else scope.prepend(notice);}
  const failed=/失败|无法|错误|不能为空|不能/.test(String(message));
  notice.dataset.kind=failed?"error":"info";notice.querySelector("p").setAttribute("role",failed?"alert":"status");notice.querySelector("p").textContent=String(message);
  notice.scrollIntoView({block:"nearest"});
}
function initializeAdminWorkbench() {
  const search=document.querySelector("#adminNavSearch"),empty=document.querySelector("#adminNavEmpty");
  const navItems=[...document.querySelectorAll(".sidebar-nav .nav-item")];
  const filter=()=>{
    const query=search.value.trim().toLocaleLowerCase();let count=0;
    for(const item of navItems){item.hidden=!item.textContent.toLocaleLowerCase().includes(query);if(!item.hidden)count++;}
    for(const heading of document.querySelectorAll(".sidebar-nav > p")){
      let visible=false;for(let item=heading.nextElementSibling;item && item.tagName!=="P";item=item.nextElementSibling)if(!item.hidden)visible=true;heading.hidden=!visible;
    }
    empty.hidden=count>0;
  };
  search.addEventListener("input",filter);
  search.addEventListener("keydown",event=>{
    if(event.key==="Escape" && search.value){event.stopPropagation();search.value="";filter();}
    if(event.key==="ArrowDown" || event.key==="Enter"){const first=navItems.find(item=>!item.hidden);if(first){event.preventDefault();first.focus();if(event.key==="Enter")first.click();}}
  });
  document.querySelector(".admin-nav-backdrop").addEventListener("click",()=>{monitorShell.classList.remove("nav-open");syncNavigation();sidebarToggle.focus();});
  for(const dialog of [nodes.newTaskDialog,nodes.projectDialog,nodes.taskDetailDialog]){
    const heading=dialog.querySelector("h2");if(heading){heading.id ||= `${dialog.id}Title`;dialog.setAttribute("aria-labelledby",heading.id);}
    const remember=event=>{const session=adminDialogSessions.get(dialog),input=event.target;if(!session || !adminDialogInputs(dialog).includes(input))return;session.editFocus=input;const value=adminInputValue(input);if(value===session.baseline.get(input))session.drafts.delete(input);else session.drafts.set(input,value);};
    dialog.addEventListener("input",remember);dialog.addEventListener("change",remember);
    wireRelayDialogDismiss(dialog,()=>requestAdminDialogClose(dialog));
    dialog.addEventListener("close",()=>{const session=adminDialogSessions.get(dialog);adminDialogSessions.delete(dialog);dialog.querySelector(".admin-discard-prompt")?.remove();dialog.querySelector(".admin-notice")?.remove();if(session?.returnFocus?.isConnected)session.returnFocus.focus();});
  }
  wireRelayDialogDismiss(document.querySelector("#relayWorkbenchRoute"),()=>{const dialog=document.querySelector("#relayWorkbenchRoute");dialog.returnValue="cancel";dialog.close();});
}
initializeAdminWorkbench();


// Native adaptation of Magic UI's local card spotlight. No animation loop or framework runtime.
function initializeAdminAppearance() {
  const root = document.documentElement;
  const toggle = document.querySelector("#adminThemeToggle");
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = matchMedia("(hover: hover) and (pointer: fine)");
  let preference;
  try { preference = localStorage.getItem("hm-admin-theme"); } catch {}
  function apply(theme) {
    root.dataset.adminTheme = theme;
    const dark = theme === "dark";
    const label = dark ? "切换为浅色主题" : "切换为深色主题";
    toggle.setAttribute("aria-pressed", String(dark));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  }
  apply(["light", "dark"].includes(preference) ? preference : (scheme.matches ? "dark" : "light"));
  toggle.addEventListener("click", () => {
    preference = root.dataset.adminTheme === "dark" ? "light" : "dark";
    try { localStorage.setItem("hm-admin-theme", preference); } catch {}
    apply(preference);
  });
  scheme.addEventListener("change", () => { if (!["light", "dark"].includes(preference)) apply(scheme.matches ? "dark" : "light"); });
  window.addEventListener("storage", event => {
    if (event.key !== "hm-admin-theme") return;
    preference = event.newValue;
    apply(["light", "dark"].includes(preference) ? preference : (scheme.matches ? "dark" : "light"));
  });
  let frame = 0, pending = null, active = null;
  function clearSpotlight() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; pending = null;
    active?.removeAttribute("data-spotlight"); active = null;
  }
  document.addEventListener("pointermove", event => {
    if (motion.matches || !pointer.matches || event.pointerType === "touch") return;
    const card = event.target.closest?.(".metric-card");
    if (!card) { clearSpotlight(); return; }
    pending = {card, x: event.clientX, y: event.clientY};
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const sample = pending; pending = null;
      if (!sample?.card.isConnected || motion.matches || !pointer.matches) return;
      if (active !== sample.card) active?.removeAttribute("data-spotlight");
      active = sample.card;
      const rect = active.getBoundingClientRect();
      active.style.setProperty("--spot-x", `${sample.x - rect.left}px`);
      active.style.setProperty("--spot-y", `${sample.y - rect.top}px`);
      active.dataset.spotlight = "true";
    });
  }, {passive: true});
  document.addEventListener("pointerleave", clearSpotlight);
  window.addEventListener("blur", clearSpotlight);
  motion.addEventListener("change", clearSpotlight);
  pointer.addEventListener("change", clearSpotlight);
}
initializeAdminAppearance();


function renderSoybeanOverview() {
  const run=state.latestRun, checks=run?.checks||[];
  document.querySelector('#overviewCheckTotal').textContent=run?String(checks.length):'—';
  document.querySelector('#overviewAlertTotal').textContent=run?String(state.openAlerts.length):'—';
  document.querySelector('#overviewHistoryTotal').textContent=String(state.history.length);
  if(state.admin?.username)document.querySelector('#adminAccountName').textContent=state.admin.username;
  const palette=['#26d4c8','#ffdf73','#f38e8e','#8e9dff'];
  const summary=run?.summary;
  const values=summary?[summary.ok||0,summary.warning||0,summary.critical||0,summary.unknown||0]:['ok','warning','critical','unknown'].map(status=>checks.filter(check=>{const normalized=normalizeStatus(check.status);return normalized===status||(status==='ok'&&normalized==='info');}).length);
  const total=values.reduce((a,b)=>a+b,0),labels=['正常','警告','严重','未知'];let offset=0;
  const arcs=values.map((count,i)=>{const length=total?count/total*703.716:0;const arc=`<circle cx="170" cy="170" r="112" fill="none" stroke="${palette[i]}" stroke-width="50" stroke-dasharray="${length} ${703.716-length}" stroke-dashoffset="${-offset}"/>`;offset+=length;return arc;}).join('');
  document.querySelector('#overviewDistribution').innerHTML=total?`<svg viewBox="0 0 340 340" role="img" aria-label="当前检查项分布：${labels.map((label,i)=>label+values[i]).join('，')}"><g transform="rotate(-90 170 170)">${arcs}</g></svg><div class="overview-chart-legend">${labels.map((label,i)=>`<span><i style="--legend-color:${palette[i]}"></i>${label} ${values[i]}</span>`).join('')}</div>`:'<p class="empty-state">暂无检查结果</p>';
  const history=state.history.filter(item=>item.summary&&Number.isFinite(new Date(item.finishedAt||item.startedAt).getTime())).slice(0,12).reverse();
  const trend=document.querySelector('#overviewTrend');
  if(!history.length)trend.innerHTML='<p class="empty-state">暂无包含检查统计的历史记录</p>';
  else {
    const series=[history.map(item=>Number(item.summary.ok)||0),history.map(item=>(Number(item.summary.warning)||0)+(Number(item.summary.critical)||0))];
    const max=Math.max(5,Math.ceil(Math.max(...series.flat())/5)*5),w=640,left=52,right=18,top=30,bottom=330,step=(w-left-right)/Math.max(1,history.length-1);
    const points=values=>values.map((value,i)=>`${left+i*step},${bottom-value/max*(bottom-top)}`).join(' ');
    const grid=Array.from({length:6},(_,i)=>{const y=top+i*(bottom-top)/5;return `<path d="M${left} ${y}H${w-right}" class="chart-grid-line"/><text x="${left-10}" y="${y+4}" text-anchor="end">${Math.round(max*(1-i/5))}</text>`;}).join('');
    const area=series.map((values,i)=>{
      const coordinates=values.map((value,index)=>[left+index*step,bottom-value/max*(bottom-top)]);
      const line=coordinates.reduce((d,[x,y],index)=>{if(!index)return `M${x},${y}`;const previous=coordinates[index-1],middle=(previous[0]+x)/2;return `${d} C${middle},${previous[1]} ${middle},${y} ${x},${y}`;},'');
      const color=i?'#8e9dff':'#26d4c8';
      return `<defs><linearGradient id="overviewArea${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".7"/><stop offset="100%" stop-color="${color}" stop-opacity=".06"/></linearGradient></defs><path d="${line} L${coordinates.at(-1)[0]},${bottom} L${left},${bottom}Z" fill="url(#overviewArea${i})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2"/>${coordinates.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="3" fill="${color}"/>`).join('')}`;
    }).join('');
    const ticks=history.map((item,i)=>{if(history.length>6&&i%2&&i!==history.length-1)return '';return `<text x="${left+i*step}" y="${bottom+25}" text-anchor="middle">${escapeHtml(new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:TASK_BUSINESS_TIME_ZONE}).format(new Date(item.finishedAt||item.startedAt)))}</text>`;}).join('');
    trend.innerHTML=`<div class="overview-chart-legend"><span><i style="--legend-color:#26d4c8"></i>正常检查项</span><span><i style="--legend-color:#8e9dff"></i>异常检查项</span></div><svg viewBox="0 0 640 370" role="img" aria-label="最近${history.length}次巡检，正常及异常检查项趋势"><desc>${history.map((item,i)=>`${formatTime(item.finishedAt)}：正常${series[0][i]}，异常${series[1][i]}`).join('；')}</desc>${grid}${area}${ticks}</svg>`;
  }
  const activity=document.querySelector('#overviewActivity');
  activity.replaceChildren(...state.history.slice(0,5).map(item=>{
    const row=document.createElement('button');row.type='button';row.className='overview-activity-row';
    const status=normalizeStatus(item.status||item.summary?.status);
    row.innerHTML=`<span class="overview-activity-icon ${status}"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></span><span><strong>巡检完成 · ${escapeHtml(statusText[status]||'未知')}</strong><small>${escapeHtml(formatTime(item.finishedAt||item.startedAt))}</small></span><span>${item.summary?`${item.summary.ok||0} 正常 / ${(item.summary.warning||0)+(item.summary.critical||0)} 异常`:'查看记录'}</span>`;
    row.addEventListener('click',()=>{setActiveView('logs');showDetails(item,{target:nodes.logDetailPanel});});return row;
  }));
  if(!state.history.length)activity.innerHTML='<p class="empty-state">暂无巡检记录</p>';
}

function initializeSoybeanShell() {
  const nav=[...document.querySelectorAll('.sidebar-nav [data-view]')];
  nav.forEach(item=>{item.title=item.querySelector('strong').textContent;});
  const host=document.querySelector('#adminPageTabs');let opened=['overview'];
  try{const saved=JSON.parse(sessionStorage.getItem('hm-admin-pages')||'[]');opened=[...new Set(['overview',...saved.filter(view=>nav.some(item=>item.dataset.view===view))])];}catch{}
  const renderTabs=()=>{
    if(!opened.includes(state.activeView))opened.push(state.activeView);
    try{sessionStorage.setItem('hm-admin-pages',JSON.stringify(opened));}catch{}
    host.replaceChildren(...opened.map(view=>{
      const item=nav.find(item=>item.dataset.view===view),tab=document.createElement('div');tab.className='admin-page-tab';tab.classList.toggle('active',view===state.activeView);
      const button=document.createElement('button');button.type='button';button.setAttribute('role','tab');button.setAttribute('aria-selected',String(view===state.activeView));button.dataset.tabView=view;button.innerHTML=item.querySelector('.nav-icon').innerHTML+`<span>${escapeHtml(item.querySelector('strong').textContent)}</span>`;
      button.setAttribute('aria-controls',view);button.tabIndex=view===state.activeView?0:-1;
      button.addEventListener('click',()=>setActiveView(view));tab.append(button);
      if(view!=='overview'){const close=document.createElement('button');close.type='button';close.className='admin-tab-close';close.setAttribute('aria-label',`关闭${item.querySelector('strong').textContent}页签`);close.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';close.addEventListener('click',()=>{const index=opened.indexOf(view);opened=opened.filter(item=>item!==view);if(state.activeView===view)setActiveView(opened[Math.max(0,index-1)]||'overview');else renderTabs();host.querySelector(`[data-tab-view="${state.activeView}"]`)?.focus();});tab.append(close);}
      return tab;
    }));
    host.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
  };
  document.addEventListener('admin:view',renderTabs);renderTabs();
  host.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||event.target.getAttribute('role')!=='tab')return;event.preventDefault();const index=opened.indexOf(state.activeView),next=event.key==='Home'?0:event.key==='End'?opened.length-1:(index+(event.key==='ArrowRight'?1:-1)+opened.length)%opened.length;setActiveView(opened[next]);host.querySelector(`[data-tab-view="${opened[next]}"]`)?.focus();});
  const searchButton=document.querySelector('#adminNavSearchButton'),searchPanel=document.querySelector('#adminNavSearchPanel'),search=document.querySelector('#adminNavSearch');
  const closeSearch=()=>{searchPanel.hidden=true;searchButton.setAttribute('aria-expanded','false');search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));};
  const openSearch=()=>{if(compactNavigation.matches){monitorShell.classList.add('nav-open');syncNavigation();}else if(monitorShell.classList.contains('nav-collapsed')){monitorShell.classList.remove('nav-collapsed');syncNavigation();}searchPanel.hidden=false;searchButton.setAttribute('aria-expanded','true');search.focus();};
  searchButton.addEventListener('click',()=>searchPanel.hidden?openSearch():closeSearch());
  document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearch();}if(event.key==='Escape'&&!searchPanel.hidden){closeSearch();searchButton.focus();}});
  nav.forEach(item=>item.addEventListener('click',closeSearch));
  document.querySelector('.admin-nav-backdrop').addEventListener('click',closeSearch);
  document.querySelectorAll('[data-admin-view]').forEach(button=>button.addEventListener('click',()=>setActiveView(button.dataset.adminView)));
  const fullscreen=document.querySelector('#adminFullscreenButton');
  fullscreen.addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{showAdminNotice('当前浏览器不支持全屏，请使用浏览器窗口控制。');}});
  document.addEventListener('fullscreenchange',()=>{const label=document.fullscreenElement?'退出全屏':'进入全屏';fullscreen.setAttribute('aria-label',label);fullscreen.title=label;});
  const accountMenu=document.querySelector('.admin-account-menu');
  document.addEventListener('pointerdown',event=>{
    if(accountMenu.open && !accountMenu.contains(event.target))accountMenu.open=false;
  });
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && accountMenu.open){
      event.preventDefault();accountMenu.open=false;accountMenu.querySelector('summary').focus();
    }
  });
  document.querySelector('#runButton').addEventListener('click',()=>{accountMenu.open=false;});
}
initializeSoybeanShell();
renderSoybeanOverview();

renderMainSiteFeatureDirectory();
mountMainSiteFeatureAdmin({host:document.querySelector("#mainSiteFeatureAdmin"),request:requestJson});
