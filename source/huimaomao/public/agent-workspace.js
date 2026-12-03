import {
  AGENT_EVENT_TYPES,
  agentEventFromMessage,
  agentRunActions,
  agentMessageParts,
  createAgentWorkspaceState,
  normalizeAgentConversation,
  normalizeAgentRun,
  reduceAgentWorkspaceState
} from "./agent-workspace-state.js?v=20261107-verified-downloads-v1";
import {
  initAssetLibraryPicker,
  openAssetLibraryPicker
} from "./asset-library-picker.js?v=20261130-team-pixel-canvas";
import { appendSafeMarkdown, decodeMarkdown } from "./agent-markdown-reader.js?v=20260811-agent-revision8-v1";

const STYLE_ID = "agentWorkspaceStyles";
const ROOT_ID = "agentWorkspaceRoot";
const MAX_REFERENCES = 8;

function element(tag, className = "", text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function button(className, label, onClick) {
  const node = element("button", className, label);
  node.type = "button";
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function interfaceIcon(name, className = "agent-interface-icon") {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const definitions = {
    plus: [["path", { d: "M12 5v14M5 12h14" }]],
    at: [["path", { d: "M16.8 8.2v6.1c0 1.3.8 2 1.8 2 1.6 0 2.8-1.8 2.4-4.8A9 9 0 1 0 17.7 20" }], ["circle", { cx: "12", cy: "12", r: "3.2" }]],
    sparkle: [["path", { d: "m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4L12 3Z" }], ["path", { d: "m18.5 14 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" }]],
    send: [["path", { d: "m4 12 15-7-4.6 14-3.1-5.4L4 12Z" }], ["path", { d: "m11.3 13.6 7.7-8.6" }]],
    back: [["path", { d: "m14.5 5-7 7 7 7" }], ["path", { d: "M8 12h10" }]]
  };
  for (const [tag, attributes] of definitions[name] || []) {
    const shape = document.createElementNS(namespace, tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}

function setIconButtonContent(node, iconName, label = "") {
  node.replaceChildren(interfaceIcon(iconName));
  if (label) node.append(uiElement("span", "", label));
}

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const link = document.createElement("link");
  link.id = STYLE_ID;
  link.rel = "stylesheet";
  link.href = "/agent-workspace.css?v=20261029-team-connector-v3";
  document.head.append(link);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      data?.error?.message
      || (typeof data?.error === "string" ? data.error : "")
      || data?.message
      || `请求失败（${response.status}）`
    );
    error.status = response.status;
    error.code = data?.error?.code;
    error.compliance = data?.error?.details?.compliance;
    throw error;
  }
  return data;
}

function unwrapRecord(payload, key) {
  if (payload?.[key] && typeof payload[key] === "object") return payload[key];
  if (payload?.record && typeof payload.record === "object") return payload.record;
  return payload;
}

function newIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.()
    || `agent-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeProjectScope(value = {}) {
  const projectId = String(value?.projectId || "").trim().slice(0, 200);
  if (!projectId) return { projectId: "", projectVersion: "", projectName: "" };
  return {
    projectId,
    projectVersion: String(value?.projectVersion || "current").trim().slice(0, 200) || "current",
    projectName: String(value?.projectName || "当前项目").trim().slice(0, 200) || "当前项目"
  };
}

function projectScopeQuery(scope) {
  return scope?.projectId ? `?projectId=${encodeURIComponent(scope.projectId)}` : "";
}

function conversationTitleFromGoal(value) {
  const normalized = String(value || "").replace(/\s+/g, " ").trim();
  if (!normalized) return "新的创作任务";
  const characters = Array.from(normalized);
  return characters.length > 28 ? `${characters.slice(0, 28).join("")}…` : normalized;
}

function formatTime(value) {
  if (!value) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(value));
  } catch {
    return "";
  }
}

function appendEmpty(container, title, hint) {
  const empty = element("div", "agent-empty");
  empty.append(element("strong", "", title), element("p", "", hint));
  container.append(empty);
}

function renderParameters(container, parameters) {
  const entries = Object.entries(parameters || {}).slice(0, 8);
  if (!entries.length) return;
  const list = element("dl", "agent-approval-parameters");
  for (const [key, value] of entries) {
    list.append(
      element("dt", "", key),
      element("dd", "", formatApprovalParameter(value))
    );
  }
  container.append(list);
}

function formatApprovalParameter(value) {
  if (Array.isArray(value)) return value.map((item) => formatApprovalParameter(item)).join("、");
  if (value && typeof value === "object") {
    return Object.entries(value)
      .slice(0, 6)
      .map(([key, item]) => `${key}：${formatApprovalParameter(item)}`)
      .join("；");
  }
  return String(value ?? "");
}

function isSafeAssetUrl(value) {
  if (!value) return false;
  try {
    return ["http:", "https:"].includes(new URL(value, window.location.origin).protocol);
  } catch {
    return false;
  }
}

function shortId(value) {
  const text = String(value || "");
  return text.length > 18 ? `${text.slice(0, 10)}…${text.slice(-6)}` : text;
}

function createWorkspaceDialog(title, description) {
  const dialog = element("dialog", "agent-platform-dialog");
  dialog.setAttribute('aria-label',title);
  const frame = element("section", "agent-platform-frame");
  const header = element("header", "agent-platform-header");
  const copy = element("div");
  copy.append(element("h3", "", title), element("p", "", description));
  const close = button("agent-compact-button", "关闭", () => dialog.close());
  header.append(copy, close);
  const content = element("div", "agent-platform-content");
  frame.append(header, content);
  dialog.append(frame);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  return { dialog, content };
}

export function chooseAgentSkill({ request, selected = null }) {
  const {dialog, content} = createWorkspaceDialog('选择创作技能', '选择明确版本用于首次 Agent 对话；每项操作仍按原规则确认。');
  document.body.append(dialog);
  return new Promise(resolve => {
    let selection = null, library = null;
    const choose = value => { selection = value; dialog.close(); };
    dialog.addEventListener('close', () => { library?.destroy(); dialog.remove(); resolve(selection); }, {once:true});
    dialog.showModal();
    content.append(element('p', '', '正在读取可用技能…'));
    void (async () => {
      try {
        const [capabilities, skills] = await Promise.all([request('/api/agent/capabilities'), request('/api/agent/skills')]);
        if (!dialog.open) return;
        content.replaceChildren(button('agent-compact-button', '不使用技能', () => choose({clear:true})));
        const host = element('div'); content.append(host);
        library = mountAgentSkillLibrary({container:host, request, tools:capabilities.tools || [],
          selectedId:selected?.skillVersionId || '', selectedManual:selected?.manualSkill === true,
          onChoose:(record, inputs) => choose({skillVersionId:record.id, skillName:record.definition?.name || record.skillKey,
            skillVersion:record.version, manualSkill:record.manual === true, ...(record.manual ? {skillInputs:inputs || {}} : {})}),
          onClear:() => choose({clear:true})});
        await library.load(skills);
      } catch(error) {
        if (dialog.open) { const notice=element('p','',error.message || '暂时无法读取技能。');notice.setAttribute('role','alert');content.append(notice); }
      }
    })();
  });
}

function platformSection(title, description) {
  const section = element("section", "agent-platform-section");
  const header = element("div", "agent-platform-section-head");
  const copy = element("div");
  copy.append(element("h4", "", title), element("p", "", description));
  const actions = element("div", "agent-platform-actions");
  header.append(copy, actions);
  const records = element("div", "agent-platform-list");
  section.append(header, records);
  return { section, actions, records };
}

export function initAgentWorkspace(options = {}) {
  const existing = document.getElementById(ROOT_ID);
  if (existing?.agentWorkspaceController) return existing.agentWorkspaceController;
  const container = options.container || document.querySelector("#projectConversationHost");
  if (!container) return null;
  const embedded = options.embedded === true;

  ensureStyles();
  let state = createAgentWorkspaceState();
  let source = null;
  let reconnectTimer = 0;
  let activityTimer = 0;
  let isActive = false;
  let destroyed = false;
  let searchValue = "";
  let referencedAssets = [];
  let projectRecords = [];
  let queuedSubmissionOptions = null;
  let skillLibrary = null;
  let conversationRailOpen = false;
  let embeddedConversationView = "list";
  let showAllEmbeddedConversations = false;
  let submitting = false;
  let conversationNavigationRevision = 0;
  let conversationReadRevision = 0;
  const notifiedCanvasSteps = new Set();
  const notifiedProjectSteps = new Set();
  const pendingCanvasImages = new Set();
  const autoInsertedCanvasImages = new Set();
  const canvasSessionStartedAt = Date.now();
  let imRecords = [];
  let activeImConversationId = "";
  let currentIdentity = null;
  let draftOwner = String(options.draftOwner || "").trim();
  let draftOwnerReady = null;
  let currentProjectScope = normalizeProjectScope(options.projectScope);
  let requestedRunId = new URLSearchParams(window.location.search).get("agentRun") || "";
  const onUnauthorized = typeof options.onUnauthorized === "function"
    ? options.onUnauthorized
    : null;
  const activityBadge = options.activityBadge || document.querySelector("#agentActivityBadge");

  const root = element("div", "agent-workspace-root");
  root.id = ROOT_ID;
  root.classList.toggle("is-project-embedded", embedded);
  const shell = element("section", "agent-workspace-shell");
  if (embedded) {
    shell.setAttribute("aria-label", "项目对话");
  } else {
    shell.setAttribute("aria-labelledby", "agentWorkspaceTitle");
  }

  const header = element("header", "agent-workspace-header");
  const heading = element("div", "agent-workspace-heading");
  heading.append(
    element("span", "agent-eyebrow", "灵感工作台"),
    uiElement("h2", "", "灵感"),
    element("p", "", "从一句话、一张图或一个念头开始，连接绘猫猫的全部创作能力。")
  );
  heading.querySelector("h2").id = "agentWorkspaceTitle";
  const connection = element("span", "agent-connection", "等待连接");
  connection.setAttribute("role", "status");
  const headerActions = element("div", "agent-header-actions");
  const notificationsButton = button("agent-compact-button", "通知", openNotifications);
  const imButton = button("agent-compact-button", "消息", openIm);
  const capabilityButton = button("agent-compact-button", "能力中心", openCapabilities);
  const pushButton = button("agent-compact-button", "开启推送", togglePushNotifications);
  pushButton.hidden = true;
  headerActions.append(notificationsButton, imButton, capabilityButton, pushButton, connection);
  header.append(heading, headerActions);

  const consentBar = element("div", "agent-consent-bar");
  const consentCopy = element(
    "span",
    "",
    "成功任务的脱敏结果摘要默认保留 90 天用于离线评测；可随时退出优化。"
  );
  const consentToggle = button("agent-compact-button", "退出优化", toggleConsent);
  consentBar.append(consentCopy, consentToggle);

  const body = element("div", "agent-workspace-body");
  const rail = element("aside", "agent-conversation-rail");
  rail.setAttribute("aria-label", "Agent 会话记录");
  const railHeader = element("div", "agent-rail-header");
  railHeader.append(
    element("strong", "", "对话"),
    button("agent-new-conversation", "＋ 新对话", startNewConversation)
  );
  const search = element("input", "agent-conversation-search");
  search.type = "search";
  search.placeholder = "搜索会话";
  search.setAttribute("aria-label", "搜索 Agent 会话");
  search.addEventListener("input", () => {
    searchValue = search.value.trim().toLocaleLowerCase("zh-CN");
    renderConversations();
  });
  const conversationList = element("div", "agent-conversation-groups");
  conversationList.classList.toggle("agent-project-recent-list", embedded);
  rail.append(railHeader, search);
  if (!embedded) rail.append(conversationList);

  const projectConversationHome = element("section", "agent-project-conversation-home");
  projectConversationHome.setAttribute("aria-label", "本项目最近对话");
  const projectConversationHomeCenter = element("div", "agent-project-conversation-home-center");
  const projectRecentSection = element("section", "agent-project-recent-section");
  const projectRecentHeader = element("header", "agent-project-recent-header");
  const projectRecentTitle = uiElement("h3", "", "最近对话");
  const projectRecentToggle = button("agent-project-recent-toggle", "查看全部", () => {
    showAllEmbeddedConversations = !showAllEmbeddedConversations;
    renderConversations();
  });
  projectRecentHeader.append(projectRecentTitle, projectRecentToggle);
  projectRecentSection.append(projectRecentHeader, conversationList);
  projectConversationHomeCenter.append(projectRecentSection);
  const homeComposer = element("div", "agent-project-conversation-home-composer");
  projectConversationHome.append(projectConversationHomeCenter, homeComposer);

  const work = element("div", "agent-workspace-main");
  const chat = element("main", "agent-chat-panel");
  const chatHeader = element("div", "agent-panel-heading");
  const chatHeading = element("div");
  const chatIndex = element("span", "agent-panel-index", "消息流");
  const chatTitle = element("h3", "", "今天想完成什么？");
  const chatDescription = element("p", "", "像聊天一样交代任务；信息不足或涉及费用时，绘猫猫会先向你确认。");
  chatHeading.append(chatIndex, chatTitle, chatDescription);
  const railToggle = button("agent-conversation-drawer-toggle", "对话记录", () => {
    conversationRailOpen = !conversationRailOpen;
    root.classList.toggle("is-conversation-rail-open", conversationRailOpen);
    railToggle.setAttribute("aria-expanded", String(conversationRailOpen));
  });
  railToggle.setAttribute("aria-expanded", "false");
  const backToConversationList = button("agent-conversation-back", "", showConversationList);
  setIconButtonContent(backToConversationList, "back", "对话记录");
  backToConversationList.hidden = !embedded;
  chatHeader.append(backToConversationList, railToggle, chatHeading);
  const notice = element("div", "agent-notice");
  notice.hidden = true;
  notice.setAttribute("role", "alert");
  const messageList = element("div", "agent-message-list");
  messageList.setAttribute("aria-live", "polite");
  const composer = element("form", "agent-composer");
  const composerLabel = uiElement("label", "agent-composer-label", "告诉绘猫猫你想完成什么");
  const prompt = element("textarea", "agent-prompt");
  prompt.id = "agentGoalInput";
  prompt.name = "goal";
  prompt.rows = 3;
  prompt.maxLength = 8000;
  prompt.placeholder = "例如：把这篇故事拆成角色、分镜和可执行的制作任务……";window.HmmI18n?.bindAttribute(prompt,"placeholder",prompt.placeholder);
  composerLabel.htmlFor = prompt.id;
  const contextRow = element("div", "agent-context-row");
  const project = element("select", "agent-project-select");
  project.setAttribute("aria-label", "关联项目");
  project.append(new Option("不关联项目", ""));
  project.hidden = embedded;
  project.disabled = embedded;
  const addReferenceButton = button("agent-composer-tool is-icon", "", chooseReferences);
  setIconButtonContent(addReferenceButton, "plus");
  addReferenceButton.setAttribute("aria-label", "添加或引用素材");
  const referenceButton = button("agent-composer-tool", "", chooseReferences);
  setIconButtonContent(referenceButton, "at", "引用");
  const skillsButton = button("agent-composer-tool", "", openCapabilities);
  setIconButtonContent(skillsButton, "sparkle", "技能");
  const agentModeButton = button("agent-composer-tool", "Agent", () => prompt.focus());
  const referenceList = element("div", "agent-reference-list");
  referenceList.setAttribute("aria-live", "polite");
  contextRow.append(project, addReferenceButton, referenceButton, skillsButton, agentModeButton);
  const composerFooter = element("div", "agent-composer-footer");
  const send = button("agent-primary-button", "开始");window.HmmI18n?.bindText(send,"开始");
  send.type = "submit";
  if (embedded) {
    setIconButtonContent(send, "send");
    send.setAttribute("aria-label", "发送");
  }
  composerFooter.append(element("span", "", "Ctrl / ⌘ + Enter 发送 · 付费生图会先确认"), send);
  composer.append(composerLabel, prompt, contextRow, referenceList, composerFooter);

  const inspirationHero = element("section", "inspiration-hero");
  inspirationHero.setAttribute("aria-labelledby", "inspirationHeroTitle");
  const inspirationCopy = element("div", "inspiration-copy");
  const inspirationTitle = uiElement("h3", "", "今天，想创造什么？");
  inspirationTitle.id = "inspirationHeroTitle";
  inspirationCopy.append(
    uiElement("span", "inspiration-kicker", "灵感入口"),
    inspirationTitle,
    uiElement("p", "", "描述你的画面、故事或任务。绘猫猫会组合合适的 Agent、技能、风格和资产。")
  );
  const inspirationModes = element("div", "inspiration-modes");
  const addSuggestion = (label, suggestion, action) => {
    const mode = button("inspiration-mode", label, () => {
      if (action) {
        action();
        return;
      }
      prompt.value = suggestion;
      prompt.focus();
    });
    inspirationModes.append(mode);
  };
  addSuggestion("技能", "帮我选择最适合当前目标的技能，并说明接下来怎么做。", openCapabilities);
  addSuggestion("Agent", "请作为我的创作 Agent，把这个想法拆成可以逐步执行的任务：");
  addSuggestion("风格", "请为这个创意推荐三种统一且可落地的视觉风格：");
  addSuggestion("资产", "", chooseReferences);
  addSuggestion("模板", "请基于成熟模板，为我搭建一套从灵感到成片的创作流程：");

  const inspirationCards = element("div", "inspiration-cards");
  [
    ["角色灵感", "把一个模糊人物念头整理成角色设定、服装和表情方向。"],
    ["画面灵感", "根据一句场景描述，给出构图、光线、镜头和生图提示词。"],
    ["漫剧灵感", "把一个故事梗概拆成场次、分镜与可执行的制作任务。"]
  ].forEach(([title, suggestion], index) => {
    const card = button("inspiration-card", title, () => {
      prompt.value = suggestion;
      prompt.focus();
    });
    card.append(element("span", "", String(index + 1).padStart(2, "0")), element("small", "", suggestion));
    inspirationCards.append(card);
  });
  inspirationHero.append(inspirationCopy, composer, inspirationModes, inspirationCards);
  chat.append(chatHeader, notice, messageList);

  const notificationsDialog = createWorkspaceDialog("通知中心", "汇总任务、审批、生成和安全提醒。");
  const notificationsList = element("div", "agent-platform-list");
  notificationsDialog.content.append(notificationsList);

  const imDialog = createWorkspaceDialog("站内消息", "私聊、群聊和 @绘猫猫 任务都按成员身份隔离。");
  const imIdentity = element("div", "agent-platform-callout", "正在读取你的消息身份…");
  const imCreate = element("form", "agent-platform-form agent-im-create");
  const imKind = element("select", "agent-platform-input");
  imKind.append(new Option("私聊", "direct"), new Option("群聊", "group"));
  const imTitle = element("input", "agent-platform-input");
  imTitle.placeholder = "会话标题（群聊建议填写）";
  const imMembers = element("input", "agent-platform-input");
  imMembers.placeholder = "成员绘猫猫 ID，多个用逗号分隔";
  imCreate.append(imKind, imTitle, imMembers, button("agent-primary-button", "创建会话"));
  const imLayout = element("div", "agent-im-layout");
  const imConversations = element("div", "agent-platform-list agent-im-conversations");
  const imThread = element("div", "agent-im-thread");
  const imSearch = element("input", "agent-platform-input");
  imSearch.type = "search";
  imSearch.placeholder = "搜索当前会话";
  const imMessages = element("div", "agent-im-messages");
  const imComposer = element("form", "agent-platform-form agent-im-composer");
  const imPrompt = element("textarea", "agent-platform-input");
  imPrompt.rows = 2;
  imPrompt.maxLength = 20_000;
  imPrompt.placeholder = "输入消息；@绘猫猫 后写目标可直接创建任务";
  imComposer.append(imPrompt, button("agent-primary-button", "发送"));
  imThread.append(imSearch, imMessages, imComposer);
  imLayout.append(imConversations, imThread);
  imDialog.content.append(imIdentity, imCreate, imLayout);

  const capabilitiesDialog = createWorkspaceDialog("能力中心", "查看绘猫猫可用能力、凭据、Skill 与外部连接。");
  const capabilitySummary = element("div", "agent-capability-summary");
  const runtimePolicySection = platformSection("全站执行设置", "作用于全站 Agent。管理员保存后跨重启保留，主站写操作前重新核对。开启工具执行不会开启付费、技能学习或主动任务。");
  runtimePolicySection.section.hidden = true;
  const toolList = platformSection("全站工具", "当前账号可调用的能力、风险和确认条件");
  const skillList = platformSection("技能库", "选用明确版本的工作方法，查看执行边界与操作历史");
  const subscriptionList = platformSection("主动任务", "按计划在后台创建绘猫猫任务；默认由管理员关闭");
  const vaultList = platformSection("Vault", "凭据值加密保存，模型无法读取明文");
  const patList = platformSection("个人访问令牌", "令牌只在创建时显示一次");
  const mcpList = platformSection("外部 MCP", "核验连接和计费声明后，可在当前项目检查参数并批准试运行，也可交给 Agent。未知结果只读取原收据。");
  const connectorScopeLabel=element('label','agent-connector-scope','连接与凭据范围'),connectorScopeSelect=element('select');
  connectorScopeSelect.setAttribute('aria-label','连接与凭据范围');
  connectorScopeSelect.append(new Option('仅我自己','private'),new Option('当前项目团队','team'));
  connectorScopeLabel.append(connectorScopeSelect);
  let connectorCanManage=true,connectorCanInvoke=false,connectorLoadRevision=0;
  let connectorLoading=false,connectorMutationInFlight=false;
  const connectorDisabledControls=new Map();
  function updateConnectorBusy(){
    const busy=connectorLoading||connectorMutationInFlight;
    if(busy){
      for(const section of [vaultList.section,mcpList.section])for(const control of section.querySelectorAll('button,input,textarea,select')){
        if(!connectorDisabledControls.has(control))connectorDisabledControls.set(control,control.disabled);
        control.disabled=true;
      }
      capabilitiesDialog.dialog.setAttribute('aria-busy','true');
    }else{
      for(const [control,disabled]of connectorDisabledControls)if(control.isConnected)control.disabled=disabled;
      connectorDisabledControls.clear();capabilitiesDialog.dialog.removeAttribute('aria-busy');
    }
    connectorScopeSelect.disabled=busy;
  }
  connectorScopeSelect.addEventListener('change',()=>void openCapabilities());
  capabilitiesDialog.content.append(
    capabilitySummary,
    runtimePolicySection.section,
    toolList.section,
    skillList.section,
    subscriptionList.section,
    connectorScopeLabel,vaultList.section,
    patList.section,
    mcpList.section
  );

  work.append(chat);
  if (embedded) {
    body.append(projectConversationHome, work);
  } else {
    body.append(rail, work);
  }
  if (embedded) {
    shell.append(body);
  } else {
    shell.append(header, consentBar, inspirationHero, body);
  }
  root.append(shell, notificationsDialog.dialog, imDialog.dialog, capabilitiesDialog.dialog);
  container.replaceChildren(root);

  initAssetLibraryPicker();

  composer.addEventListener("submit", submitGoal);
  imCreate.addEventListener("submit", createImConversation);
  imComposer.addEventListener("submit", sendImMessage);
  imSearch.addEventListener("input", () => loadImMessages());
  prompt.addEventListener("input", () => rememberProjectDraft());
  prompt.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      composer.requestSubmit();
    }
  });

  function setNotice(message, tone = "error") {
    state = { ...state, notice: message || "" };
    notice.textContent = message || "";
    notice.dataset.tone = tone;
    notice.hidden = !message;
  }

  function setConnection(value, label) {
    state = { ...state, connection: value };
    connection.dataset.state = value;
    connection.textContent = label;
  }

  function captureConversationContext() {
    return { scope: embedded ? currentProjectScope : null, revision: conversationNavigationRevision, conversationId: state.activeConversationId };
  }

  function isCurrentConversationContext(context, matchConversation = true) {
    return !destroyed && context.revision === conversationNavigationRevision
      && (!embedded || context.scope === currentProjectScope)
      && (!matchConversation || context.conversationId === state.activeConversationId);
  }

  function resetSubmissionControl() {
    send.disabled = false;
    if (embedded) setIconButtonContent(send, "send");
    else send.textContent = "开始";
  }

  function advanceConversationNavigation() {
    conversationNavigationRevision++;
    conversationReadRevision++;
    submitting = false;
    resetSubmissionControl();
  }

  async function loadProjects() {
    if (embedded) {
      projectRecords = currentProjectScope.projectId ? [{
        id: currentProjectScope.projectId,
        name: currentProjectScope.projectName,
        updatedAt: currentProjectScope.projectVersion
      }] : [];
      project.replaceChildren(new Option(currentProjectScope.projectName || "当前项目", currentProjectScope.projectId));
      project.value = currentProjectScope.projectId;
      return;
    }
    try {
      const payload = await request("/api/asset-library/projects?scope=active");
      projectRecords = (Array.isArray(payload.projects) ? payload.projects : [])
        .filter((record) => record?.id && !record.isDefault && !record.legacy);
      const selected = project.value;
      project.replaceChildren(new Option("不关联项目", ""));
      for (const record of projectRecords) {
        if (!record?.id) continue;
        project.append(new Option(record.name || "未命名项目", record.id));
      }
      if ([...project.options].some((option) => option.value === selected)) project.value = selected;
      renderConversations();
    } catch {
      project.disabled = true;
      project.replaceChildren(new Option("项目暂不可用", ""));
    }
  }

  async function loadIdentity() {
    if (currentIdentity?.userId) return currentIdentity;
    const payload = await request("/api/agent/identity");
    currentIdentity = payload.identity || payload.record || payload;
    return currentIdentity;
  }

  async function openNotifications() {
    if (!notificationsDialog.dialog.open) notificationsDialog.dialog.showModal();
    notificationsList.replaceChildren();
    appendEmpty(notificationsList, "正在读取通知", "请稍候…");
    try {
      const payload = await request("/api/agent/notifications?limit=50");
      const records = Array.isArray(payload.records) ? payload.records : [];
      notificationsList.replaceChildren();
      if (!records.length) {
        appendEmpty(notificationsList, "暂无通知", "任务、审批和系统提醒会出现在这里。");
        return;
      }
      for (const record of records) {
        const card = element("article", "agent-platform-record");
        card.classList.toggle("is-unread", !record.readAt);
        const copy = element("div");
        copy.append(
          element("strong", "", record.title || "绘猫猫通知"),
          element("p", "", record.sensitive ? "敏感内容已隐藏，请进入任务查看。" : record.body || ""),
          element("span", "", formatTime(record.createdAt))
        );
        card.append(copy);
        if (!record.readAt) {
          card.append(button("agent-compact-button", "标为已读", async () => {
            await request("/api/agent/notifications/read", {
              method: "POST",
              body: JSON.stringify({ notificationId: record.id })
            });
            await openNotifications();
          }));
        }
        notificationsList.append(card);
      }
    } catch (error) {
      notificationsList.replaceChildren();
      appendEmpty(notificationsList, "通知暂不可用", error.message || "稍后再试。");
    }
  }

  async function openCapabilities() {
    await ensureDraftOwner();
    const connectorRevision=++connectorLoadRevision;
    connectorLoading=true;updateConnectorBusy();
    vaultList.actions.replaceChildren();mcpList.actions.replaceChildren();
    if(!currentProjectScope.projectId)connectorScopeSelect.value='private';
    connectorScopeSelect.options[1].disabled=!currentProjectScope.projectId;
    const connectorQuery=new URLSearchParams(connectorContext()).toString();
    if (!capabilitiesDialog.dialog.open) capabilitiesDialog.dialog.showModal();
    capabilitySummary.replaceChildren();
    [toolList, skillList, subscriptionList, vaultList, patList, mcpList].forEach((part) => part.records.replaceChildren());
    appendEmpty(capabilitySummary, "正在读取能力", "正在核对内核、权限和连接状态…");
    const [health, identity, capabilities, skills, subscriptions, secrets, pats, connections] = await Promise.allSettled([
      request("/api/agent/health"),
      loadIdentity(),
      request("/api/agent/capabilities"),
      request("/api/agent/skills"),
      request("/api/agent/subscriptions"),
      request("/api/agent/vault?"+connectorQuery),
      request("/api/agent/pat"),
      request("/api/agent/connections?"+connectorQuery)
    ]);
    if(connectorRevision!==connectorLoadRevision||destroyed)return;
    capabilitySummary.replaceChildren();
    const healthy = health.status === "fulfilled" && health.value?.ok === true;
    capabilitySummary.append(
      capabilityMetric("服务状态", healthy ? "可用" : "受限", healthy ? "ok" : "warning"),
      capabilityMetric(
        "消息身份",
        identity.status === "fulfilled" ? shortId(identity.value.userId) : "不可用",
        identity.status === "fulfilled" ? "ok" : "warning"
      ),
      capabilityMetric("工具执行", capabilities.value?.switches?.toolExecutionEnabled ? "已开启" : "关闭", "neutral"),
      capabilityMetric("付费动作", capabilities.value?.switches?.paidEnabled ? "逐批确认" : "关闭", "neutral"),
      capabilityMetric(
        "主动任务",
        capabilities.status === "fulfilled" && capabilities.value?.switches?.proactiveEnabled
          ? "已开放"
          : "默认关闭",
        capabilities.status === "fulfilled" && capabilities.value?.switches?.proactiveEnabled
          ? "ok"
          : "neutral"
      )
    );
    renderToolRecords(
      toolList.records,
      capabilities.status === "fulfilled" ? capabilities.value.tools : null
    );
    renderSkillRecords(skillList.records, skills.status === "fulfilled" ? skills.value : null,
      capabilities.status === "fulfilled" ? capabilities.value.tools : []);
    renderSubscriptionRecords(
      subscriptionList.records,
      subscriptions.status === "fulfilled" ? subscriptions.value : null
    );
    connectorCanManage=connections.status==='fulfilled'&&connections.value.canManage===true;
    connectorCanInvoke=connections.status==='fulfilled'&&connections.value.canInvoke===true;
    renderVaultRecords(vaultList.records, secrets.status === "fulfilled" ? secrets.value.records : null);
    renderPatRecords(patList.records, pats.status === "fulfilled" ? pats.value.records : null);
    renderMcpRecords(mcpList.records, connections.status === "fulfilled" ? connections.value.records : null);
    updateConnectorBusy();
    runtimePolicySection.section.hidden = capabilities.value?.canManageRuntimePolicy !== true;
    if (!runtimePolicySection.section.hidden) await renderRuntimePolicy();
    if(connectorRevision!==connectorLoadRevision||destroyed)return;
    vaultList.actions.replaceChildren();mcpList.actions.replaceChildren();
    if(connectorCanManage){vaultList.actions.append(button('agent-compact-button','保存凭据',()=>createVaultSecret()));mcpList.actions.append(button('agent-compact-button','添加 MCP',createMcp));}
    if(!patList.actions.childElementCount)patList.actions.append(button('agent-compact-button','创建令牌',createPat));
    if(!subscriptionList.actions.childElementCount)subscriptionList.actions.append(button('agent-compact-button','新建主动任务',createSubscription));
    renderPendingConnectorOperation(mcpList.records);
    connectorLoading=false;updateConnectorBusy();
  }

  function connectorContext(){return {scope:connectorScopeSelect.value,...(currentProjectScope.projectId?{projectId:currentProjectScope.projectId}:{})};}
  function connectorQuery(extra={}){return new URLSearchParams({...connectorContext(),...extra}).toString();}
  function connectorPendingKey(){return draftOwner?'hmm-connector-operation:v1:'+encodeURIComponent(draftOwner)+':'+encodeURIComponent(currentProjectScope.projectId||'private')+':'+connectorScopeSelect.value:null;}
  function saveConnectorPending(value,key=connectorPendingKey()){if(key)try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key);}catch{}}
  async function connectorMutation(path,body){
    if(connectorMutationInFlight||connectorLoading)throw new Error('当前连接配置正在处理，请等待结果。');
    const key=connectorPendingKey();if(key&&sessionStorage.getItem(key))throw new Error('请先读取或核对上一项操作的收据。');
    const operationId='connector-'+crypto.randomUUID();saveConnectorPending({operationId,kind:'configuration'},key);
    connectorMutationInFlight=true;updateConnectorBusy();
    try{const result=await request(path,{method:'POST',body:JSON.stringify({...connectorContext(),...body,operationId})});saveConnectorPending(null,key);return result;}
    catch(error){if(error.status&&error.status<500)saveConnectorPending(null,key);throw new Error(error.message+'；如响应中断，请先读取原操作收据。');}
    finally{connectorMutationInFlight=false;updateConnectorBusy();}
  }
  function renderPendingConnectorOperation(container){
    const pendingKey=connectorPendingKey(),pendingContext=connectorContext();
    let pending;try{pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null');}catch{return;}
    if(!pending?.operationId)return;
    const card=element('article','agent-skill-card agent-connector-pending');card.append(element('strong','','有一项操作需要核对结果'));
    const status=element('p','agent-skill-notice');status.setAttribute('role','status');
    const lookup=button('agent-compact-button','读取原操作收据',async()=>{
      lookup.disabled=true;try{const data=await request('/api/agent/connections/'+(pending.kind==='call'?'trial/operation?':'operation?')+new URLSearchParams({...pendingContext,[pending.kind==='call'?'operationId':'targetOperationId']:pending.operationId}));
        const result=data.receipt||data.operation;status.textContent=JSON.stringify(result,null,2);if(!['unknown','reserved','dispatching'].includes(result.status))saveConnectorPending(null,pendingKey);
      }catch(error){status.textContent=error.message+'。未自动重新提交。';}finally{lookup.disabled=false;}
    });
    card.append(lookup,status,button('agent-compact-button','已核对，隐藏提示',()=>{saveConnectorPending(null,pendingKey);card.remove();}));container.prepend(card);
  }

  async function renderRuntimePolicy() {
    const container = runtimePolicySection.records;
    container.replaceChildren();
    const notice = element("p", "agent-skill-notice"); notice.setAttribute("role", "status");
    try {
      const record = await request("/api/agent/admin/switches");
      if (destroyed || !capabilitiesDialog.dialog.open) return;
      const card = element("article", "agent-platform-record agent-runtime-policy"); card.dataset.policyRevision = String(record.revision);
      card.append(element("strong", "", `工具执行${record.switches.toolExecutionEnabled ? "已开启" : "已关闭"} · r${record.revision}`),
        element("p", "", `付费：${record.switches.paidEnabled ? "开启" : "关闭"} · 技能学习：${record.switches.skillLearningEnabled ? "开启" : "关闭"} · 主动任务：${record.switches.proactiveEnabled ? "开启" : "关闭"}`));
      const controls = element("div", "agent-skill-controls");
      const toggle = button("agent-compact-button", record.switches.toolExecutionEnabled ? "关闭工具执行" : "开启工具执行", async () => {
        toggle.disabled = true; notice.textContent = "正在保存执行设置…";
        try {
          await request("/api/agent/admin/switches", { method: "PUT", body: JSON.stringify({ expectedRevision: record.revision, toolExecutionEnabled: !record.switches.toolExecutionEnabled }) });
          if (!destroyed && capabilitiesDialog.dialog.open) await openCapabilities();
        } catch (error) { notice.textContent = error.message; toggle.disabled = false; }
      });
      const history = element("div", "agent-skill-history");
      controls.append(toggle, button("agent-compact-button", "执行设置历史", async () => {
        try {
          const result = await request("/api/agent/admin/switches/history"); history.replaceChildren();
          for (const row of result.records || []) history.append(element("p", "", `r${row.revision} · 工具执行${row.switches.toolExecutionEnabled ? "开启" : "关闭"} · ${row.actor} · ${new Date(row.updatedAt).toLocaleString()}`));
        } catch (error) { notice.textContent = error.message; }
      }));
      card.append(controls, notice, history); container.append(card);
    } catch (error) { notice.textContent = error.message; container.append(notice); }
  }

  function capabilityMetric(label, value, tone) {
    const card = element("article", "agent-capability-metric");
    card.dataset.tone = tone;
    card.append(element("span", "", label), element("strong", "", value));
    return card;
  }

  function renderSelectedSkill() {
    const choice = queuedSubmissionOptions;
    setIconButtonContent(skillsButton, "sparkle", choice?.skillVersionId ? `${choice.skillName || "已选技能"}${choice.skillVersion ? ` v${choice.skillVersion}` : ""}` : "技能");
    skillsButton.setAttribute("aria-label", choice?.skillVersionId ? `技能：${choice.skillName || "已选版本"}` : "技能");
  }

  function clearSelectedSkill() {
    if (queuedSubmissionOptions) {
      const { skillVersionId, skillName, skillVersion, skillInputs, manualSkill, ...rest } = queuedSubmissionOptions;
      queuedSubmissionOptions = Object.keys(rest).length ? rest : null;
    }
    renderSelectedSkill(); rememberProjectDraft();
  }

  function renderSkillRecords(container, payload, tools) {
    skillLibrary?.destroy();
    if (!Array.isArray(payload?.records)) return appendEmpty(container, "技能暂不可用", "服务没有返回技能列表。");
    skillLibrary = mountAgentSkillLibrary({ container, request, tools, selectedId: queuedSubmissionOptions?.skillVersionId || "", selectedManual:queuedSubmissionOptions?.manualSkill===true,sourceRun: state.activeRun,projectId:currentProjectScope.projectId||'',draftStorageKey:draftOwner?'hmm-skill-studio-draft:v1:'+encodeURIComponent(draftOwner)+':'+encodeURIComponent(currentProjectScope.projectId||'personal'):'',
      onChoose(record,inputs) {
        queuedSubmissionOptions = { ...(queuedSubmissionOptions || {}), skillVersionId: record.id, skillName: record.definition?.name || record.skillKey, skillVersion: record.version,manualSkill:record.manual===true,...(record.manual?{skillInputs:inputs||{}}:{skillInputs:undefined}) };
        renderSelectedSkill(); rememberProjectDraft(); capabilitiesDialog.dialog.close(); prompt.focus();
      },
      onClear: clearSelectedSkill
    });
    void skillLibrary.load(payload).catch(error=>{ if(container.isConnected) appendEmpty(container, "技能工作室暂不可用", error.message || "请刷新后核对权限与连接。"); });
  }

  function renderSubscriptionRecords(container, payload) {
    if (!payload || !Array.isArray(payload.records)) {
      return appendEmpty(container, "主动任务暂不可用", "请检查 Agent 服务状态。");
    }
    if (!payload.records.length) {
      return appendEmpty(
        container,
        "还没有主动任务",
        payload.enabled ? "创建后可按计划在后台运行。" : "管理员开启主动任务后才能启用运行。"
      );
    }
    for (const record of payload.records) {
      const status = record.enabled ? "已启用" : "已停用";
      const card = platformRecord(
        record.title,
        `${status} · 每 ${record.intervalMinutes} 分钟 · 下次 ${formatTime(record.nextRunAt)}`
      );
      const toggle = button("agent-compact-button", record.enabled ? "停用" : "启用", async () => {
        await request("/api/agent/subscriptions/enable", {
          method: "POST",
          body: JSON.stringify({ subscriptionId: record.id, enabled: !record.enabled })
        });
        await openCapabilities();
      });
      toggle.disabled = !payload.enabled && !record.enabled;
      toggle.title = toggle.disabled ? "管理员尚未开启主动任务" : "";
      card.append(toggle);
      container.append(card);
    }
  }

  function renderToolRecords(container, records) {
    if (!Array.isArray(records)) return appendEmpty(container, "工具目录暂不可用", "请检查 Agent 服务状态。");
    if (!records.length) return appendEmpty(container, "当前没有可用工具", "绘猫猫仍可提供只读对话帮助。");
    for (const record of records) {
      const flags = [record.risk || "read"];
      if (record.paid) flags.push("付费");
      if (record.requiresConfirmation) flags.push("需确认");
      container.append(platformRecord(record.id, `${flags.join(" · ")} · v${record.version}`));
    }
  }

  function renderVaultRecords(container, records) {
    if (!Array.isArray(records)) return appendEmpty(container, "凭据不可读取", connectorScopeSelect.value==='team'?'仅当前团队所有者或管理员可以管理共享凭据。':'请检查内核主密钥配置。');
    if (!records.length) return appendEmpty(container, "没有凭据", "只有你明确保存的凭据会进入加密 Vault。");
    for (const record of records) {
      const card = platformRecord(record.secretKey, `${record.secretType} · 修订 ${record.revision||1} · 密钥版本 ${record.keyVersion}`);
      card.append(button('agent-compact-button','替换凭据',()=>createVaultSecret(record)));
      card.append(button("agent-compact-button", "删除", async () => {
        if (!window.confirm(`删除凭据 ${record.secretKey}？相关连接将停用并需要重新核验。`)) return;
        await connectorMutation('/api/agent/vault/delete',{secretKey:record.secretKey,expectedRevision:record.revision||1});
        await openCapabilities();
      }));
      container.append(card);
    }
  }

  function renderPatRecords(container, records) {
    if (!Array.isArray(records)) return appendEmpty(container, "令牌暂不可用", "请稍后再试。");
    if (!records.length) return appendEmpty(container, "没有个人令牌", "创建后令牌明文只显示一次。");
    for (const record of records) {
      const card = platformRecord(
        record.name,
        `${record.tokenPrefix}… · ${record.revokedAt ? "已撤销" : `有效至 ${formatTime(record.expiresAt)}`}`
      );
      if (!record.revokedAt) {
        card.append(button("agent-compact-button", "撤销", async () => {
          if (!window.confirm(`撤销令牌 ${record.name}？`)) return;
          await request("/api/agent/pat/revoke", {
            method: "POST",
            body: JSON.stringify({ tokenId: record.id })
          });
          await openCapabilities();
        }));
      }
      container.append(card);
    }
  }

  function renderMcpRecords(container, records) {
    if (!Array.isArray(records)) return appendEmpty(container, "MCP 暂不可用", "请稍后再试。");
    if (!records.length) return appendEmpty(container, "没有外部 MCP", "添加 HTTPS 连接后，先核验工具目录，再启用这个版本。");
    for (const record of records) {
      const card = element("article", "agent-skill-card agent-connection-card"); card.dataset.connectionId = record.id;
      const status = { draft: "待核验", validated: "目录已核验", active: "目录已启用", revoked: "已撤销" }[record.status] || "待核验";
      card.append(element("strong", "", `${record.name} · v${record.revision || 1}`),
        element("small", "", `${status} · ${record.protocolVersion || "2025-11-25"}`), element("p", "", record.baseUrl));
      card.append(element("p", "", record.executionReady ? "可提交 Agent 审批 · 持有人已声明此版本不计费" : "执行未就绪：需启用核验目录，并填写不计费声明依据。"));
      const notice = element("p", "agent-skill-notice"); notice.setAttribute("role", "status");
      const actions = element("div", "agent-skill-controls");
      async function act(action, extra = {}) {
        const controls = [...card.querySelectorAll("button, input, textarea, select")];
        const previous = controls.map(control => control.disabled); controls.forEach(control => { control.disabled = true; });
        notice.textContent = action === "validate" ? "正在核验允许的工具目录…" : "正在保存…";
        try {
          await connectorMutation(`/api/agent/connections/${action}`,{serverId:record.id,expectedRevision:record.revision||1,...extra});
          if (!destroyed && capabilitiesDialog.dialog.open) await openCapabilities();
        } catch (error) { notice.textContent = error.message; }
        finally { if (card.isConnected) controls.forEach((control, i) => { control.disabled = previous[i]; }); }
      }
      if (record.status !== "revoked" && connectorCanManage) {
        actions.append(button("agent-compact-button", "核验工具目录", () => act("validate")));
        const toggle = button("agent-compact-button", record.enabled ? "停用" : "启用目录", () => act("enable", { enabled: !record.enabled }));
        toggle.disabled = !record.enabled && !record.catalogValid; actions.append(toggle);
        actions.append(button("agent-compact-button", "撤销连接", () => {
          if (window.confirm("撤销这个连接？配置版本和操作历史会保留，后续核验和启用将被拒绝。")) void act("revoke");
        }));
      }
      const history = element("div", "agent-skill-history");
      actions.append(button("agent-compact-button", "连接历史", async () => {
        try {
          const data = await request('/api/agent/connections/history?'+connectorQuery({serverId:record.id}));
          history.replaceChildren();
          const names = { created: "创建连接", updated: "更新配置", validated: "核验通过", validation_failed: "核验失败", credential_changed:'凭据已变化，停用并需要重新核验',catalog_changed: "工具目录变化，已停用", enabled: "启用目录", disabled: "停用", revoked: "撤销", legacy_imported: "登记历史配置", call_reserved: "登记调用", call_dispatching: "提交外部工具", call_succeeded: "执行成功", call_failed: "执行失败", call_unknown: "结果未知，禁止自动重试", call_input_required: "需要额外输入" };
          for (const event of data.events || []) history.append(element("p", "", `v${event.revision} · ${names[event.operation] || event.operation}${event.code ? ` · ${event.code}` : ""} · ${new Date(event.createdAt).toLocaleString()}`));
          const callStatus = { succeeded: "执行成功", failed: "执行失败", unknown: "结果未知，禁止自动重试", input_required: "等待额外输入，未自动继续" };
          for (const call of data.calls || []) {
            const receipt = element("details"); receipt.append(element("summary", "", `${call.toolName} · ${callStatus[call.status] || call.status} · ${call.projectId}`), element("pre", "", JSON.stringify(call, null, 2))); history.append(receipt);
          }
          if (!history.childElementCount) history.append(element("p", "", "此连接暂无操作记录。"));
        } catch (error) { notice.textContent = error.message; }
      }));
      const catalog = element("details"); catalog.append(element("summary", "", `工具目录（${record.tools?.length || 0}）`));
      for (const tool of record.tools || []) {
        const entry = element("section"); entry.append(element("strong", "", tool.name), element("p", "", tool.description || ""), element("pre", "", JSON.stringify(tool.inputSchema, null, 2)));
        if (record.executionReady && connectorCanInvoke) {
          entry.append(createConnectorTrial(record,tool));
          const prepare = button("agent-compact-button", "在当前项目准备调用", () => {
            if (!currentProjectScope.projectId) { notice.textContent = "请先进入一个项目，再准备外部工具调用。"; return; }
            if (prompt.value.trim()) { notice.textContent = "请先发送或保存当前输入，再准备调用。"; return; }
            prompt.value = `请使用 mcp.call 调用下面的外部工具。先让我补全 toolArguments，再展示固定参数审批；不要自动执行或扩大范围。\n${JSON.stringify({ projectId: currentProjectScope.projectId, serverId: record.id, expectedRevision: record.revision, catalogSha256: record.catalogSha256, toolName: tool.name, toolArguments: {} }, null, 2)}`;
            capabilitiesDialog.dialog.close(); prompt.focus();
          }); entry.append(prepare);
        }
        catalog.append(entry);
      }
      if (!record.tools?.length) catalog.append(element("p", "", "核验后显示允许的工具及其参数定义。"));
      card.append(notice, actions, catalog, history);
      if (record.status !== "revoked"&&connectorCanManage) card.append(createMcpEditor(record));
      container.append(card);
    }
  }

  function platformRecord(title, detail) {
    const card = element("article", "agent-platform-record");
    const copy = element("div");
    copy.append(element("strong", "", title), element("p", "", detail));
    card.append(copy);
    return card;
  }

  function createVaultSecret(record=null) {
    vaultList.records.querySelector('[data-vault-editor]')?.remove();
    const form=element('form','agent-connection-editor');form.dataset.vaultEditor='true';
    const key=element('input'),type=element('input'),value=element('input');
    key.value=record?.secretKey||'';key.pattern='[A-Za-z0-9._:-]{1,120}';key.maxLength=120;key.readOnly=Boolean(record);type.value=record?.secretType||'api_key';type.maxLength=50;
    value.type='password';value.maxLength=16384;value.autocomplete='new-password';
    for(const [input,title]of [[key,'凭据标识'],[type,'凭据类型'],[value,'凭据值（保存后不可回显）']]){input.required=true;input.setAttribute('aria-label',title);const label=element('label','',title);label.append(input);form.append(label);}
    const notice=element('p','agent-skill-notice');notice.setAttribute('role','status');
    const save=button('agent-compact-button',record?'确认替换凭据':'加密保存凭据');save.type='submit';
    form.append(element('p','',record?'替换后，引用此凭据的连接将停用，需要重新核验与批准。':'凭据只提交给加密存储，不保存在草稿中。'),save,button('agent-compact-button','取消',()=>{value.value='';form.remove();}),notice);
    const context=JSON.stringify(connectorContext());
    form.addEventListener('submit',async event=>{event.preventDefault();if(save.disabled)return;
      if(context!==JSON.stringify(connectorContext())){value.value='';form.remove();return;}
      const payload={secretKey:key.value.trim(),secretType:type.value.trim(),value:value.value,expectedRevision:record?.revision||0};value.value='';save.disabled=true;form.setAttribute('aria-busy','true');notice.textContent='正在加密保存凭据…';
      try{await connectorMutation('/api/agent/vault',payload);if(form.isConnected&&context===JSON.stringify(connectorContext()))await openCapabilities();}
      catch(error){notice.textContent=error.message;renderPendingConnectorOperation(mcpList.records);}
      finally{payload.value='';save.disabled=false;form.removeAttribute('aria-busy');}
    });
    vaultList.records.prepend(form);key.focus();
  }

  function createConnectorTrial(record,tool){
    const details=element('details','agent-connector-trial');details.append(element('summary','','检查参数并试运行'));
    const form=element('form'),label=element('label','','工具参数（JSON）'),input=element('textarea');input.rows=5;input.maxLength=60000;input.value='{}';input.setAttribute('aria-label',tool.name+' 工具参数');label.append(input);
    const preview=element('pre','agent-connector-preview'),notice=element('p','agent-skill-notice');notice.setAttribute('role','status');
    const consentLabel=element('label','agent-connector-consent'),consent=element('input');consent.type='checkbox';consentLabel.append(consent,document.createTextNode('我已检查目标、参数和不计费依据，批准本次工具执行'));
    const prepare=button('agent-compact-button','预览目标与参数');prepare.type='submit';
    const execute=button('agent-compact-button','批准并执行一次');execute.disabled=true;consentLabel.hidden=true;
    const recover=button('agent-compact-button','读取本次调用收据');recover.hidden=true;
    let prepared=null,operationId=null,busy=false,submitted=false;
    const context=connectorContext(),contextKey=connectorPendingKey(),sameContext=()=>JSON.stringify(context)===JSON.stringify(connectorContext());
    function showResult(data){const receipt=data.receipt;preview.textContent=JSON.stringify(receipt,null,2);notice.textContent={succeeded:'工具执行成功，收据已保留。',failed:'工具执行失败，请查看收据。',unknown:'结果未知；不会自动重投，请读取原收据。',input_required:'工具需要额外输入；此次调用没有自动继续。'}[receipt.status]||'已读取收据';if(receipt.status!=='unknown')saveConnectorPending(null,contextKey);}
    consent.addEventListener('change',()=>execute.disabled=!consent.checked||!prepared||busy||submitted);
    input.addEventListener('input',()=>{prepared=null;execute.disabled=true;consent.checked=false;consentLabel.hidden=true;preview.textContent='';});
    form.addEventListener('submit',async event=>{event.preventDefault();if(busy||submitted||!sameContext())return;
      busy=true;prepare.disabled=true;form.setAttribute('aria-busy','true');consent.checked=false;execute.disabled=true;
      try{const args=JSON.parse(input.value);operationId='trial-'+crypto.randomUUID();const data=await request('/api/agent/connections/trial/prepare',{method:'POST',body:JSON.stringify({...context,operationId,arguments:{projectId:context.projectId,serverId:record.id,expectedRevision:record.revision,catalogSha256:record.catalogSha256,toolName:tool.name,toolArguments:args}})});
        if(!sameContext()||!form.isConnected)return;prepared=data.preparation;preview.textContent=JSON.stringify(data.preview,null,2);consentLabel.hidden=false;notice.textContent='预览完成，尚未派发工具；请检查后明确批准。';
      }catch(error){notice.textContent=error.message;}finally{busy=false;prepare.disabled=false;form.removeAttribute('aria-busy');}
    });
    execute.addEventListener('click',async()=>{if(busy||submitted||!prepared||!consent.checked||!sameContext())return;
      if(contextKey&&sessionStorage.getItem(contextKey)){notice.textContent='请先核对上一项操作的收据。';return;}
      busy=true;submitted=true;execute.disabled=true;prepare.disabled=true;input.disabled=true;recover.hidden=false;form.setAttribute('aria-busy','true');saveConnectorPending({operationId,kind:'call'},contextKey);
      try{const data=await request('/api/agent/connections/trial/call',{method:'POST',body:JSON.stringify({preparation:prepared,approved:true})});if(sameContext()&&form.isConnected)showResult(data);}
      catch(error){if(sameContext()&&form.isConnected)notice.textContent=error.message+'；只读取原调用收据，不自动重新提交。';}
      finally{prepared=null;busy=false;form.removeAttribute('aria-busy');}
    });
    recover.addEventListener('click',async()=>{if(busy||!operationId||!sameContext())return;recover.disabled=true;try{const data=await request('/api/agent/connections/trial/operation?'+new URLSearchParams({...context,operationId}));if(sameContext()&&form.isConnected)showResult(data);}catch(error){notice.textContent=error.message;}finally{recover.disabled=false;}});
    form.append(label,prepare,preview,consentLabel,execute,recover,notice);details.append(form);return details;
  }

  async function createPat() {
    const name = window.prompt("令牌名称", "绘猫猫个人令牌");
    if (!name) return;
    const scopeText = window.prompt("Scope，多个用逗号分隔", "agent.read");
    if (!scopeText) return;
    const expiresInDays = Number(window.prompt("有效天数（1-365）", "30"));
    const payload = await request("/api/agent/pat", {
      method: "POST",
      body: JSON.stringify({
        name,
        scopes: scopeText.split(",").map((item) => item.trim()).filter(Boolean),
        expiresInDays
      })
    });
    const token = payload.token?.token || "";
    if (token) window.prompt("请立即复制，关闭后无法再次查看", token);
    await openCapabilities();
  }

  function createMcp() {
    const existing = mcpList.records.querySelector("[data-new-connection]");
    if (existing) { existing.open = true; return; }
    const editor = createMcpEditor(); editor.dataset.newConnection = "true"; editor.open = true; mcpList.records.prepend(editor);
  }

  function createMcpEditor(record = null) {
    const editor = element("details", "agent-connection-editor"), form = element("form");
    editor.append(element("summary", "", record ? "编辑连接配置" : "添加 MCP 连接"));
    const fields = {};
    for (const [key, label, type, max] of [["name", "连接名称", "text", 120], ["baseUrl", "HTTPS MCP 地址", "url", 2000], ["allowedTools", "允许的工具名", "textarea", 12000], ["vaultSecretKey", "Vault 凭据标识（可选）", "text", 120]]) {
      const wrapper = element("label", "", label), input = element(type === "textarea" ? "textarea" : "input");
      if (type !== "textarea") input.type = type; else input.rows = 3;
      input.maxLength = max; input.required = key !== "vaultSecretKey"; input.setAttribute("aria-label", label);
      input.value = key === "allowedTools" ? (record?.allowedTools || []).join("\n") : record?.[key] || "";
      fields[key] = input; wrapper.append(input); form.append(wrapper);
    }
    const protocolLabel = element("label", "", "协议版本"), protocol = element("select"); protocol.setAttribute("aria-label", "协议版本");
    for (const version of ["2026-07-28", "2025-11-25"]) { const option = element("option", "", version); option.value = version; protocol.append(option); }
    protocol.value = record?.protocolVersion || "2025-11-25"; protocolLabel.append(protocol); form.append(protocolLabel);
    const authLabel=element('label','','认证方式'),auth=element('select');auth.setAttribute('aria-label','认证方式');auth.append(new Option('Bearer 令牌','bearer'),new Option('API Key 请求头','api_key'));auth.value=record?.authMode||'bearer';authLabel.append(auth);
    const headerLabel=element('label','','API Key 请求头'),headerName=element('select');headerName.setAttribute('aria-label','API Key 请求头');headerName.append(new Option('X-Api-Key','X-Api-Key'),new Option('api-key','api-key'));headerName.value=record?.authHeaderName||'X-Api-Key';headerLabel.append(headerName);headerLabel.hidden=auth.value!=='api_key';auth.addEventListener('change',()=>headerLabel.hidden=auth.value!=='api_key');form.append(authLabel,headerLabel);
    const billingLabel = element("label", "", "此连接所有允许工具的计费方式"), billing = element("select"); billing.setAttribute("aria-label", "计费方式");
    for (const [value, label] of [["unverified", "尚未确认（禁止执行）"], ["non_metered", "我已确认此版本所有允许工具不计费"]]) { const option = element("option", "", label); option.value = value; billing.append(option); }
    billing.value = record?.billingMode || "unverified"; billingLabel.append(billing); form.append(billingLabel);
    const evidenceLabel = element("label", "", "不计费依据（如自建服务说明或账户条款）"), evidence = element("textarea"); evidence.rows = 2; evidence.maxLength = 2000; evidence.setAttribute("aria-label", "不计费依据"); evidence.value = record?.billingEvidence || ""; evidenceLabel.append(evidence); form.append(evidenceLabel);
    for (const control of [fields.baseUrl, fields.allowedTools, fields.vaultSecretKey, protocol,auth,headerName]) control.addEventListener("input", () => {
      billing.value = "unverified"; evidence.value = "";
    });
    form.append(element("p", "", "该声明会绑定连接版本并出现在调用审批中。计费未确认或需要付费的工具暂不执行。"));
    form.append(element("p", "", "每行一个允许的工具名。只保存 Vault 标识；修改后产生新版本并重新核验目录。"));
    const notice = element("p", "agent-skill-notice"); notice.setAttribute("role", "status");
    const submit = button("agent-compact-button", record ? "保存新版本" : "保存连接"); submit.type = "submit"; form.append(submit, notice); editor.append(form);
    form.addEventListener("submit", async event => {
      event.preventDefault(); if (submit.disabled) return;
      const controls = [...form.querySelectorAll("button, input, textarea, select")]; controls.forEach(control => { control.disabled = true; });
      try {
        const body = { name: fields.name.value.trim(), baseUrl: fields.baseUrl.value.trim(), allowedTools: [...new Set(fields.allowedTools.value.split(/[,\n]/).map(value => value.trim()).filter(Boolean))], protocolVersion: protocol.value,
          billingMode: billing.value, billingEvidence: evidence.value.trim(),authMode:auth.value,authHeaderName:headerName.value,
          ...(fields.vaultSecretKey.value.trim() ? { vaultSecretKey: fields.vaultSecretKey.value.trim() } : {}), ...(record ? { serverId: record.id, expectedRevision: record.revision || 1 } : {}) };
        await connectorMutation(record?'/api/agent/connections/update':'/api/agent/connections',body);
        if (!destroyed && capabilitiesDialog.dialog.open) await openCapabilities();
      } catch (error) { notice.textContent = error.message; }
      finally { if (form.isConnected) controls.forEach(control => { control.disabled = false; }); }
    });
    return editor;
  }

  async function createSubscription() {
    const title = window.prompt("主动任务名称", "定期检查项目状态");
    if (!title) return;
    const goal = window.prompt("每次执行的目标");
    if (!goal) return;
    const intervalMinutes = Number(window.prompt("执行间隔（15-10080 分钟）", "60"));
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 15 || intervalMinutes > 10_080) {
      setNotice("执行间隔必须是 15-10080 之间的整数分钟。", "error");
      return;
    }
    await request("/api/agent/subscriptions", {
      method: "POST",
      body: JSON.stringify({ title, goal, intervalMinutes, enabled: false })
    });
    setNotice("主动任务已保存为停用状态，可在管理员开放后启用。", "info");
    await openCapabilities();
  }

  async function openIm() {
    if (!imDialog.dialog.open) imDialog.dialog.showModal();
    try {
      const identity = await loadIdentity();
      imIdentity.replaceChildren(
        element("span", "", "你的绘猫猫 ID"),
        element("code", "", identity.userId),
        button("agent-compact-button", "复制", () => navigator.clipboard?.writeText(identity.userId))
      );
      await loadImConversations();
    } catch (error) {
      imIdentity.textContent = error.message || "消息身份暂不可用。";
    }
  }

  async function loadImConversations() {
    const payload = await request("/api/agent/im/conversations");
    imRecords = Array.isArray(payload.records) ? payload.records : [];
    if (!activeImConversationId && imRecords.length) activeImConversationId = imRecords[0].id;
    renderImConversations();
    await loadImMessages();
  }

  function renderImConversations() {
    imConversations.replaceChildren();
    if (!imRecords.length) {
      appendEmpty(imConversations, "还没有消息会话", "使用对方分享的绘猫猫 ID 创建私聊或群聊。");
      return;
    }
    for (const record of imRecords) {
      const item = button("agent-im-conversation", "", async () => {
        activeImConversationId = record.id;
        renderImConversations();
        await loadImMessages();
      });
      item.classList.toggle("is-active", record.id === activeImConversationId);
      item.append(
        element("strong", "", record.title || (record.kind === "group" ? "群聊" : "私聊")),
        element("span", "", `${record.members?.length || 0} 位成员`)
      );
      imConversations.append(item);
    }
  }

  async function createImConversation(event) {
    event.preventDefault();
    const memberUserIds = imMembers.value.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean);
    try {
      const payload = await request("/api/agent/im/conversations", {
        method: "POST",
        body: JSON.stringify({
          kind: imKind.value,
          title: imTitle.value.trim(),
          memberUserIds
        })
      });
      const record = payload.conversation || payload.record;
      activeImConversationId = record?.id || "";
      imTitle.value = "";
      imMembers.value = "";
      await loadImConversations();
    } catch (error) {
      imIdentity.textContent = error.message || "消息会话创建失败。";
    }
  }

  async function loadImMessages() {
    imMessages.replaceChildren();
    if (!activeImConversationId) {
      appendEmpty(imMessages, "请选择会话", "创建或选择一个会话后即可发送消息。");
      return;
    }
    const query = imSearch.value.trim();
    const payload = await request(
      `/api/agent/im/messages?conversationId=${encodeURIComponent(activeImConversationId)}&query=${encodeURIComponent(query)}&limit=100`
    );
    const records = Array.isArray(payload.records) ? payload.records : [];
    if (!records.length) {
      appendEmpty(imMessages, query ? "没有匹配消息" : "还没有消息", query ? "换个关键词试试。" : "从第一条消息开始。");
      return;
    }
    for (const record of records) {
      const card = element("article", "agent-im-message");
      card.classList.toggle("is-self", record.userId === currentIdentity?.userId);
      card.classList.toggle("is-agent", record.userId === "bot_huimaomao");
      card.append(
        element("span", "", record.userId === "bot_huimaomao" ? "绘猫猫" : record.userId === currentIdentity?.userId ? "你" : shortId(record.userId)),
        element("p", "", record.content),
        element("time", "", formatTime(record.createdAt))
      );
      imMessages.append(card);
    }
    imMessages.scrollTop = imMessages.scrollHeight;
    await request("/api/agent/im/read", {
      method: "POST",
      body: JSON.stringify({ conversationId: activeImConversationId })
    });
  }

  async function sendImMessage(event) {
    event.preventDefault();
    const content = imPrompt.value.trim();
    if (!content || !activeImConversationId) return;
    try {
      const payload = await request("/api/agent/im/messages", {
        method: "POST",
        body: JSON.stringify({
          conversationId: activeImConversationId,
          content,
          idempotencyKey: newIdempotencyKey()
        })
      });
      imPrompt.value = "";
      await loadImMessages();
      if (payload.agentRun?.id) {
        setNotice("已从消息创建绘猫猫任务，结果会回发当前会话。", "info");
      }
    } catch (error) {
      imIdentity.textContent = error.message || "消息发送失败。";
    }
  }

  async function loadPushState() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      pushButton.hidden = true;
      return;
    }
    try {
      const config = await request("/api/agent/push/config");
      pushButton.hidden = !config.enabled;
      if (!config.enabled) return;
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      pushButton.dataset.publicKey = config.publicKey || "";
      pushButton.textContent = subscription ? "关闭推送" : "开启推送";
      pushButton.disabled = false;
    } catch {
      pushButton.hidden = true;
    }
  }

  async function togglePushNotifications() {
    const publicKey = pushButton.dataset.publicKey || "";
    if (!publicKey) return;
    pushButton.disabled = true;
    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        await request("/api/agent/push/subscriptions/delete", {
          method: "POST",
          body: JSON.stringify({ endpoint: existing.endpoint })
        });
        await existing.unsubscribe();
        pushButton.textContent = "开启推送";
        setNotice("已关闭此设备的绘猫猫通知。", "info");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setNotice("浏览器没有授予通知权限；任务仍会在后台继续。", "info");
        return;
      }
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeUrlBase64(publicKey)
      });
      await request("/api/agent/push/subscriptions", {
        method: "POST",
        body: JSON.stringify(subscription.toJSON())
      });
      pushButton.textContent = "关闭推送";
      setNotice("任务完成、等待确认或需要续跑时，绘猫猫会发送系统通知。", "info");
    } catch (error) {
      setNotice(error.message || "通知开启失败。", "error");
    } finally {
      pushButton.disabled = false;
    }
  }

  async function chooseReferences() {
    const context = captureConversationContext();
    const result = await openAssetLibraryPicker({
      projectId: currentProjectScope.projectId || '',
      context: "video-workflow",
      title: "引用任务素材",
      existing: referencedAssets,
      allowedMediaTypes: ["image", "video", "audio"],
      max: MAX_REFERENCES
    });
    if (!result || !isCurrentConversationContext(context)) return;
    referencedAssets = Array.isArray(result.merged) ? result.merged : [];
    renderReferences();
    rememberProjectDraft();
  }

  function addCanvasReference(asset) {
    const id = typeof asset?.id === "string" ? asset.id.trim() : "";
    if (!id || destroyed || !currentProjectScope.projectId) return false;
    if (referencedAssets.some(item => item.id === id)) {
      prompt.focus();
      return true;
    }
    if (referencedAssets.length >= MAX_REFERENCES) {
      setNotice("最多可引用 8 个素材，请先移除一个。", "info");
      return false;
    }
    referencedAssets = [...referencedAssets, { id, name: asset.name || asset.title, mediaType: "image" }];
    renderReferences();
    rememberProjectDraft();
    prompt.focus();
    return true;
  }

  function renderReferences() {
    referenceList.replaceChildren();
    referenceList.hidden = referencedAssets.length === 0;
    for (const asset of referencedAssets) {
      const chip = element("span", "agent-reference-chip");
      chip.append(
        element("span", "", asset.name || asset.title || "未命名素材"),
        button("agent-reference-remove", "移除", () => {
          referencedAssets = referencedAssets.filter((item) => item.id !== asset.id);
          renderReferences();
          rememberProjectDraft();
        })
      );
      referenceList.append(chip);
    }
  }

  async function loadConsent() {
    try {
      const payload = await request("/api/agent/consent");
      let record = unwrapRecord(payload, "consent");
      if (!record?.informed) {
        record = unwrapRecord(await request("/api/agent/consent", {
          method: "PUT",
          body: JSON.stringify({ optimizationEnabled: true })
        }), "consent");
      }
      consentToggle.dataset.enabled = String(record?.optimizationEnabled !== false);
      consentToggle.textContent = record?.optimizationEnabled === false ? "恢复优化" : "退出优化";
    } catch {
      consentToggle.disabled = true;
      consentToggle.textContent = "设置暂不可用";
    }
  }

  async function toggleConsent() {
    const enabled = consentToggle.dataset.enabled !== "false";
    consentToggle.disabled = true;
    try {
      const record = unwrapRecord(await request("/api/agent/consent", {
        method: "PUT",
        body: JSON.stringify({ optimizationEnabled: !enabled })
      }), "consent");
      consentToggle.dataset.enabled = String(record?.optimizationEnabled !== false);
      consentToggle.textContent = record?.optimizationEnabled === false ? "恢复优化" : "退出优化";
      setNotice(
        record?.optimizationEnabled === false
          ? "已停止新增优化数据，活动优化副本将在 24 小时内清理。"
          : "已恢复允许脱敏成功结果摘要用于离线优化。",
        "info"
      );
    } catch (error) {
      setNotice(error.message || "优化设置更新失败。");
    } finally {
      consentToggle.disabled = false;
    }
  }

  function renderActivity(activity = state.activity || {}) {
    const active = Number(activity.activeRuns || 0);
    const approvals = Number(activity.waitingApprovals || 0);
    const unread = Number(activity.unreadConversations || 0);
    const total = active + approvals + unread;
    if (activityBadge) {
      activityBadge.textContent = String(total);
      activityBadge.hidden = total === 0;
    }
  }

  function groupConversationsByProject(conversations) {
    const projectNames = new Map(projectRecords.map((record) => [String(record.id), record.name || "未命名项目"]));
    const groups = new Map();
    for (const conversation of conversations) {
      const projectId = String(conversation.projectId || "");
      const groupKey = projectId || "unfiled";
      const label = conversation.projectName || projectNames.get(projectId) || "未归类";
      if (!groups.has(groupKey)) groups.set(groupKey, { key: groupKey, label, conversations: [] });
      groups.get(groupKey).conversations.push(conversation);
    }
    return [...groups.values()].sort((left, right) => {
      if (left.key === "unfiled") return 1;
      if (right.key === "unfiled") return -1;
      return left.label.localeCompare(right.label, "zh-CN");
    });
  }

  function renderConversations() {
    conversationList.replaceChildren();
    const conversations = state.conversations.filter((conversation) =>
      !searchValue || conversation.title.toLocaleLowerCase("zh-CN").includes(searchValue)
    );
    conversationList.classList.toggle("is-empty", !conversations.length);
    projectRecentSection.classList.toggle("is-empty", !conversations.length);
    projectRecentToggle.hidden = !embedded || conversations.length <= 3;
    projectRecentToggle.textContent = showAllEmbeddedConversations ? "收起" : "查看全部";
    if (!conversations.length) {
      appendEmpty(
        conversationList,
        searchValue ? "没有匹配会话" : "还没有会话",
        searchValue ? "换一个关键词试试。" : "新建会话后，从一句目标开始。"
      );
      return;
    }
    const createConversationItem = (conversation, className = "") => {
      const item = button(`agent-conversation-item ${className}`.trim(), "", () => {
        conversationRailOpen = false;
        root.classList.remove("is-conversation-rail-open");
        railToggle.setAttribute("aria-expanded", "false");
        selectConversation(conversation.id);
      });
      item.classList.toggle("is-active", conversation.id === state.activeConversationId);
      item.setAttribute("aria-pressed", String(conversation.id === state.activeConversationId));
      const status = element("i", "agent-conversation-status");
      status.dataset.status = conversation.latestRunStatus || "idle";
      const copy = element("span", "agent-conversation-copy");
      copy.append(
        element("strong", "", conversation.title),
        element("small", "", formatTime(conversation.updatedAt || conversation.createdAt))
      );
      item.append(status, copy);
      if (conversation.unreadCount) item.append(element("b", "agent-conversation-unread", conversation.unreadCount));
      return item;
    };
    if (embedded) {
      const visibleConversations = showAllEmbeddedConversations ? conversations : conversations.slice(0, 3);
      visibleConversations.forEach((conversation) => {
        conversationList.append(createConversationItem(conversation, "agent-project-recent-card"));
      });
      return;
    }
    const groups = embedded ? [{
      key: currentProjectScope.projectId,
      label: currentProjectScope.projectName || "当前项目",
      conversations
    }] : groupConversationsByProject(conversations);
    for (const group of groups) {
      const section = element("details", "agent-project-group");
      section.open = true;
      const summary = element("summary", "agent-project-group-title");
      summary.append(element("span", "", group.label), element("small", "", group.conversations.length));
      const items = element("div", "agent-project-conversations");
      for (const conversation of group.conversations) {
        items.append(createConversationItem(conversation));
      }
      section.append(summary, items);
      conversationList.append(section);
    }
  }

  function renderMessages() {
    messageList.replaceChildren();
    const messages = state.activeRun?.messages || [];
    if (!messages.length) {
      const empty = element("div", "agent-empty agent-chat-empty agent-chat-welcome");
      empty.append(
        uiElement("strong", "agent-welcome-title", "绘猫猫能帮你做什么"),
        uiElement("p", "agent-welcome-intro", "从一句目标、一段剧本或一张参考图开始。绘猫猫会判断该回答、追问还是执行，并把结果持续写进当前项目。")
      );
      const capabilities = element("div", "agent-welcome-capabilities");
      [
        ["故事动画短片", "从内容接入、角色场景与道具，到分镜、静态画面、动态镜头和交付。"],
        ["音乐 MV", "引用音乐或说明节奏与画面方向，组织视听镜头和制作任务。"],
        ["角色、场景与道具", "建立母版，生成主图与扩展图，并在镜头中持续复用。"],
        ["快速生成", "直接描述画面、视频或声音；涉及费用时先向你确认。"]
      ].forEach(([title, copy]) => {
        const card = element("article", "agent-welcome-capability");
        card.append(element("strong", "", title), element("p", "", copy));
        capabilities.append(card);
      });
      empty.append(capabilities);
      const examples = element("div", "agent-prompt-examples");
      [
        "把这段故事做成漫剧",
        "设计一个赛博朋克角色",
        "检查本集还缺哪些素材"
      ].forEach((copy) => examples.append(uiButton("agent-prompt-example", copy, () => {
        prompt.value = window.HmmI18n?.t(copy)||copy;
        prompt.focus();
      })));
      empty.append(examples);
      messageList.append(empty);
    }
    for (const message of messages) {
      const bubble = element("article", `agent-message is-${message.role}`);
      const content = element("p");
      for (const part of agentMessageParts(state.activeRun, message)) {
        if (part.href) {
          const link = element("a", "agent-asset-link", part.text);
          link.href = part.href;
          content.append(link);
        } else content.append(document.createTextNode(part.text));
      }
      bubble.append(element("span", "agent-message-role", message.role === "user" ? "你" : "绘猫猫"), content);
      if (message.attachments?.length) {
        const attachments = element("div", "agent-message-attachments");
        for (const attachment of message.attachments) {
          const download = element("a", "agent-compact-button", "下载原文件");
          download.href = `/api/asset-library/media?id=${encodeURIComponent(attachment.assetId)}&variant=original&download=1`;
          attachments.append(
            button("agent-compact-button", `站内阅读 ${attachment.assetId}`, () => openMarkdownAttachment(attachment.assetId)),
            download
          );
        }
        bubble.append(attachments);
      }
      messageList.append(bubble);
    }
    renderConversationContext(state.activeRun);
    messageList.scrollTop = messageList.scrollHeight;
  }

  function renderConversationContext(run) {
    if (!run?.id) return;
    const projectId = scopeForConversation(run.conversationId)?.projectId;
    const assetsById = new Map((run.assets || []).map(asset => [asset.id, asset]));
    if (run.skill) {
      messageList.append(element("p", "agent-skill-run-version", `本次技能：${run.skill.name} · v${run.skill.version}${run.skill.status === "revoked" ? " · 已撤销，后续执行被拒绝" : ""}`));
      const detail=element('details','agent-skill-run-version'),values=element('p');detail.append(element('summary','','本次技能输入'),values);
      detail.addEventListener('toggle',async()=>{
        if(!detail.open)return;values.textContent='正在读取本次运行绑定的输入…';
        try{const payload=await request('/api/agent/runs?id='+encodeURIComponent(run.id)),snapshot=unwrapRecord(payload,'run');if(!detail.isConnected)return;
          values.textContent=snapshot.skillInputs===undefined?'此版本没有手工输入字段。':Object.entries(snapshot.skillInputs).map(([key,value])=>key+'：'+String(value)).join('\n')||'此版本没有手工输入字段。';
        }catch(error){if(detail.isConnected)values.textContent=error.message||'无法读取本次技能输入。';}
      });messageList.append(detail);
    }
    const toolSteps = (run.steps || []).filter(step => step.toolName);
    if (toolSteps.length) {
      const progress = element("section", "agent-conversation-assets");
      progress.append(uiElement("h4", "", "执行结果"));
      for (const step of toolSteps) {
        const verified = step.status === "completed" && step.actualState?.verification?.verified === true;
        const result = verified ? step.actualState.result : null;
        const row = element("article", "agent-asset-card");
        const labels = {completed: verified ? "已核验" : "已完成", running: "进行中", pending: "等待执行", awaiting_confirmation: "等待确认", failed_recoverable: "未完成", failed_terminal: "失败", cancelled: "已取消"};
        row.append(element("p", "", `${step.title} · ${labels[step.status] || "等待更新"}`));
        if (result?.document) row.append(element("small", "", `剧本 v${result.document.revision} · ${result.document.draft?.shotDrafts?.length || 0} 个文字分镜`));
        if (result?.models) row.append(element("small", "", result.fixture ? "本地验收模型，未调用付费服务" : `${result.models.length} 个可用模型`));
        if (projectId && result?.projectId === projectId && result.receipt?.kind === "project-image-attempts") {
          for (const attempt of result.attempts || []) {
            if (attempt.status !== "succeeded" || !attempt.assetId || assetsById.has(attempt.assetId)) continue;
            assetsById.set(attempt.assetId, {
              id: attempt.assetId,
              name: `生成图片 ${attempt.index + 1}`,
              kind: "image",
              status: "succeeded",
              url: `/api/asset-library/media?id=${encodeURIComponent(attempt.assetId)}&variant=original`
            });
          }
        }
        if (result?.delivery?.downloadUrl && isSafeAssetUrl(result.delivery.downloadUrl)) {
          const link = element("a", "agent-asset-link", `下载成片 · ${Number(result.delivery.durationSeconds || 0).toFixed(1)} 秒`);
          link.href = result.delivery.downloadUrl; row.append(link);
        }
        progress.append(row);
      }
      messageList.append(progress);
    }
    const approvals = (run.approvals || []).filter((approval) => approval.status === "pending");
    approvals.forEach((approval) => messageList.append(approvalCard(approval)));
    const actions = agentRunActions(run);
    if (actions.canCancel || actions.canResume) {
      const controls = element("div", "agent-conversation-controls");
      if (actions.canCancel) controls.append(button("agent-secondary-button", "停止任务", () => mutateRun("cancel")));
      if (actions.canResume) controls.append(button("agent-secondary-button", "安全续跑", () => mutateRun("resume")));
      messageList.append(controls);
    }
    if (run.error) {
      const failure = element("article", "agent-conversation-failure");
      const verifiedCount = toolSteps.filter(step => step.status === "completed" && step.actualState?.verification?.verified === true).length;
      failure.append(element("strong", "", "这次没有完成"), element("p", "", run.error));
      if (verifiedCount) failure.append(element("p", "", `已核验 ${verifiedCount} 项操作；本次任务尚未完整完成，已完成写入保留。`));
      if (run.errorCode === "model_call_limit_reached" || (run.modelLimits?.callsStarted >= run.modelLimits?.maxCalls)) failure.append(element("p", "", "查看已核验结果和项目当前内容，不要重复已完成写入；只针对未完成部分发送后续请求。"));
      else if (run.errorNextStep) failure.append(element("p", "", run.errorNextStep));
      messageList.append(failure);
    }
    if (assetsById.size) {
      const assets = element("section", "agent-conversation-assets");
      assets.append(element("h4", "", "本次资产"));
      const list = element("div", "agent-asset-list");
      for (const asset of assetsById.values()) {
        const card = element("article", "agent-asset-card");
        const copy = element("div");
        copy.append(element("strong", "", asset.name), element("span", "", asset.kind));
        card.append(copy);
        if (isSafeAssetUrl(asset.url)) {
          const link = element("a", "agent-asset-link", "查看");
          link.href = asset.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          card.append(link);
        }
        if (projectId && /^image(?:\/|$)/i.test(asset.kind)
            && ["ready", "succeeded", "completed"].includes(asset.status)
            && typeof options.onCanvasImage === "function" && options.canInsertCanvasImage?.(projectId)) {
          const key = JSON.stringify([projectId, asset.id]);
          const createdMs = Date.parse(message.createdAt || "") || 0;
          if (!autoInsertedCanvasImages.has(key) && !pendingCanvasImages.has(key) && createdMs >= canvasSessionStartedAt - 5000) {
            autoInsertedCanvasImages.add(key);
            pendingCanvasImages.add(key);
            Promise.resolve(options.onCanvasImage(asset, projectId)).catch(() => {}).finally(() => {
              pendingCanvasImages.delete(key);
            });
          }
          const insert = uiButton("agent-compact-button agent-canvas-insert", "置入画布", async () => {
            if (pendingCanvasImages.has(key) || !options.canInsertCanvasImage?.(projectId)) return;
            const context = captureConversationContext();
            pendingCanvasImages.add(key);
            insert.disabled = true;
            try {
              const inserted = await options.onCanvasImage(asset, projectId);
              if (isCurrentConversationContext(context)) {
                setNotice(inserted === false ? "未能置入画布，请重试。" : "图片已置入画布。", inserted === false ? "error" : "info");
              }
            } catch (error) {
              if (isCurrentConversationContext(context)) setNotice(error.message || "未能置入画布，请重试。", "error");
            } finally {
              pendingCanvasImages.delete(key);
              for (const control of messageList.querySelectorAll(".agent-canvas-insert")) {
                if (control.dataset.canvasImageKey === key) control.disabled = false;
              }
            }
          });
          insert.dataset.canvasImageKey = key;
          insert.disabled = pendingCanvasImages.has(key);
          card.append(insert);
        }
        list.append(card);
      }
      assets.append(list);
      messageList.append(assets);
    }
  }

  async function openMarkdownAttachment(assetId) {
    try {
      const response = await fetch(
        `/api/asset-library/media?id=${encodeURIComponent(assetId)}&variant=original`,
        { credentials: "same-origin", headers: { accept: "text/markdown,text/plain" } }
      );
      if (!response.ok) throw new Error(`文件读取失败（${response.status}）`);
      const markdown = decodeMarkdown(await response.arrayBuffer());
      const reader = createWorkspaceDialog("Markdown 阅读", "站内确定性渲染，不调用模型；原文件仍可下载。");
      appendSafeMarkdown(reader.content, markdown);
      root.append(reader.dialog);
      reader.dialog.showModal();
    } catch (error) {
      setNotice(error.message || "Markdown 文件无法安全读取。", "error");
    }
  }

  function approvalCard(approval) {
    const card = element("article", "agent-approval-card");
    card.dataset.status = approval.status;
    const head = element("div", "agent-approval-head");
    const canvasAction = ({ "mandrama.canvas.update": "修改画布", "mandrama.canvas.restore": "恢复画布版本" })[approval.toolName];
    head.append(uiElement("span", "agent-approval-mark", "确认"), element("strong", "", canvasAction || approval.toolName));
    card.append(head, element("p", "", canvasAction ? "旧版本会保留，可从画布版本历史恢复。" : approval.summary));
    if (!canvasAction && approval.impact) card.append(element("p", "agent-approval-meta", `影响：${approval.impact}`));
    if (approval.connector?.destination) {
      const info = approval.connector;
      card.append(element("p", "agent-approval-meta", `外部连接：${info.name} · v${info.revision} · ${info.destination}`),
        element("p", "agent-approval-meta", `不计费声明依据（持有人提供）：${info.billingEvidence || "未确认"}`),
        element("p", "agent-approval-meta", "将向此外部服务发送下列工具参数；返回内容不自动授予额外权限。"));
    }
    if (approval.costLimit) card.append(element("p", "agent-approval-cost", `费用上限：${approval.costLimit}`));
    if (canvasAction) {
      const args = approval.parameters || {};
      renderParameters(card, { "项目": args.projectId === currentProjectScope.projectId ? currentProjectScope.projectName || "当前项目" : args.projectId,
        "基于版本": `r${args.expectedRevision}`, ...(approval.toolName.endsWith("restore") ? { "恢复版本": `r${args.targetRevision}` } : {}) });
      const names = { id: "节点", kind: "类型", label: "标题", summary: "内容", prompt: "提示词", position: "位置" };
      const kinds = { text: "便签", image: "图片", video: "视频", audio: "音频", character: "角色", scene: "场景", prop: "道具" };
      for (const [index, operation] of (args.operations || []).entries()) {
        card.append(element("strong", "", `${index + 1}. ${({ "node.add": "新建节点", "node.update": "修改节点", "node.remove": "移除节点", "edge.add": "添加连线", "edge.remove": "移除连线" })[operation.type]}`));
        const fields = operation.type === "node.add" ? operation.node : operation.type === "node.update" ? { id: operation.id, ...operation.fields }
          : operation.type === "edge.add" ? { "连线": operation.id, "起点": operation.source, "终点": operation.target } : { id: operation.id };
        renderParameters(card, Object.fromEntries(Object.entries(fields || {}).map(([name, value]) => [name === "id" && operation.type === "edge.remove" ? "连线" : names[name] || name,
          name === "kind" ? kinds[value] || value : name === "position" ? { "横向": value.x, "纵向": value.y } : value])));
      }
    } else renderParameters(card, approval.parameters);
    if (approval.status === "pending") {
      const actions = element("div", "agent-approval-actions");
      actions.append(
        button("agent-secondary-button", "驳回", () => decideApproval(approval.id, "rejected")),
        button("agent-primary-button", "确认执行", () => decideApproval(approval.id, "approved"))
      );
      card.append(actions);
    }
    return card;
  }

  function render() {
    syncWorkspaceMode();
    renderConversations();
    renderMessages();
    renderActivity();
  }

  function syncWorkspaceMode() {
    if (embedded) {
      const showContent = embeddedConversationView === "content";
      shell.classList.toggle("is-conversation-active", showContent);
      projectConversationHome.hidden = showContent;
      work.hidden = !showContent;
      const activeConversation = state.conversations.find((item) => item.id === state.activeConversationId);
      if(currentProjectScope.projectName)chatIndex.textContent=currentProjectScope.projectName;else setAgentUiText(chatIndex,"当前项目");
      if(activeConversation?.title)chatTitle.textContent=activeConversation.title;else setAgentUiText(chatTitle,"新的创作任务");
      setAgentUiText(chatDescription,activeConversation ? "继续当前对话，所有内容只归属于这个项目。" : "从一句目标开始，绘猫猫会持续把进展写入当前对话。");
      const dockTitle = document.querySelector("#projectConversationTitle");
      if(dockTitle){if(showContent&&activeConversation?.title)dockTitle.textContent=activeConversation.title;else setAgentUiText(dockTitle,showContent?"新的创作任务":"最近对话");}
      const dockHistoryButton = document.querySelector("#projectConversationHistoryButton");
      const dockMenuButton = document.querySelector("#projectConversationMenuButton");
      if (dockHistoryButton) {
        dockHistoryButton.classList.toggle("is-back", showContent);
        dockHistoryButton.setAttribute("aria-label", showContent ? "返回最近对话" : "查看对话记录");
        dockHistoryButton.setAttribute("title", showContent ? "返回最近对话" : "对话记录");
      }
      if (dockMenuButton) dockMenuButton.hidden = showContent;
      if (showContent) chat.append(composer);
      else homeComposer.append(composer);
      return;
    }
    const hasConversation = Boolean(state.activeConversationId);
    shell.classList.toggle("is-conversation-active", hasConversation);
    if (hasConversation) {
      chat.append(composer);
    } else {
      inspirationHero.insertBefore(composer, inspirationModes);
    }
  }

  async function loadActivity() {
    try {
      const payload = await request("/api/agent/activity");
      state = { ...state, activity: payload.activity || {} };
      renderActivity(state.activity);
    } catch (error) {
      if (error.status === 401 && onUnauthorized) onUnauthorized();
    }
  }

  async function loadConversations() {
    if (embedded && !currentProjectScope.projectId) {
      state = { ...state, conversations: [], activeConversationId: "", activeRun: null };
      setConnection("idle", "等待进入项目");
      render();
      return;
    }
    const context = captureConversationContext();
    try {
      const scope = embedded ? currentProjectScope : null;
      const payload = await request(`/api/agent/conversations${projectScopeQuery(scope)}`);
      if (!isCurrentConversationContext(context)) return;
      const conversations = (Array.isArray(payload.records) ? payload.records : [])
        .map(normalizeAgentConversation)
        .filter((item) => item.id);
      state = { ...state, conversations };
      if (requestedRunId && !embedded) {
        const runPayload = await request(`/api/agent/runs?id=${encodeURIComponent(requestedRunId)}`);
        const requestedRun = normalizeAgentRun(unwrapRecord(runPayload, "run"));
        requestedRunId = "";
        if (requestedRun.id && requestedRun.conversationId) {
          state.activeConversationId = requestedRun.conversationId;
          applySnapshot(requestedRun);
          window.history.replaceState({}, "", `${window.location.pathname}#agent`);
          if (isActive) startStream(requestedRun.conversationId);
          return;
        }
      }
      setConnection("live", "服务已连接");
      render();
      if (state.activeConversationId) await loadConversation(state.activeConversationId);
    } catch (error) {
      if (!isCurrentConversationContext(context)) return;
      if (embedded && error?.status === 503) {
        setNotice("");
        setConnection("idle", "Agent 待接入");
        render();
        return;
      }
      handleError(error, "暂时无法读取 Agent 会话。");
    }
  }

  function scopeForConversation(conversationId = state.activeConversationId) {
    const conversation = state.conversations.find((item) => item.id === conversationId);
    if (embedded) return currentProjectScope.projectId ? currentProjectScope : null;
    if (!conversation?.projectId) return null;
    return normalizeProjectScope({
      projectId: conversation.projectId,
      projectVersion: conversation.projectVersion,
      projectName: conversation.projectName
    });
  }

  function selectedProjectScope(submissionOptions = {}) {
    if (embedded) return currentProjectScope.projectId ? currentProjectScope : null;
    if (submissionOptions.projectId) return normalizeProjectScope({
      projectId: submissionOptions.projectId,
      projectVersion: submissionOptions.projectVersion,
      projectName: submissionOptions.projectName
    });
    const selected = projectRecords.find((item) => item.id === project.value);
    return selected ? normalizeProjectScope({
      projectId: selected.id,
      projectVersion: selected.updatedAt || selected.createdAt,
      projectName: selected.name
    }) : null;
  }

  async function createConversation(scope = null, initialGoal = "") {
    const context = captureConversationContext();
    setNotice("");
    try {
      const payload = await request("/api/agent/conversations", {
        method: "POST",
        body: JSON.stringify({
          title: conversationTitleFromGoal(initialGoal),
          ...(scope?.projectId ? {
            projectId: scope.projectId,
            projectVersion: scope.projectVersion
          } : {}),
          idempotencyKey: queuedSubmissionOptions?.conversationIdempotencyKey || newIdempotencyKey()
        })
      });
      if (!isCurrentConversationContext(context)) return null;
      const conversation = normalizeAgentConversation(unwrapRecord(payload, "record"));
      state = {
        ...state,
        conversations: [conversation, ...state.conversations.filter((item) => item.id !== conversation.id)],
        activeConversationId: conversation.id,
        activeRun: null
      };
      if (embedded) embeddedConversationView = "content";
      rememberProjectDraft();
      stopStream();
      render();
      prompt.focus();
      return conversation;
    } catch (error) {
      if (isCurrentConversationContext(context)) handleError(error, "新建会话失败。");
      return null;
    }
  }

  function showConversationList() {
    if (!embedded) return;
    advanceConversationNavigation();
    embeddedConversationView = "list";
    conversationRailOpen = false;
    root.classList.remove("is-conversation-rail-open");
    railToggle.setAttribute("aria-expanded", "false");
    stopStream();
    setNotice("");
    render();
  }

  function startNewConversation() {
    advanceConversationNavigation();
    if (embedded) embeddedConversationView = "content";
    state = { ...state, activeConversationId: "", activeRun: null };
    rememberProjectDraft();
    conversationRailOpen = false;
    root.classList.remove("is-conversation-rail-open");
    railToggle.setAttribute("aria-expanded", "false");
    stopStream();
    setNotice("");
    render();
    prompt.focus();
  }

  async function selectConversation(conversationId) {
    if (!conversationId) return;
    advanceConversationNavigation();
    if (embedded) embeddedConversationView = "content";
    state = { ...state, activeConversationId: conversationId, activeRun: null };
    rememberProjectDraft();
    stopStream();
    render();
    await loadConversation(conversationId);
  }

  async function loadConversation(conversationId) {
    if (conversationId !== state.activeConversationId || destroyed) return;
    const context = captureConversationContext(), readRevision = ++conversationReadRevision;
    const current = () => isCurrentConversationContext(context) && readRevision === conversationReadRevision;
    try {
      const scope = scopeForConversation(conversationId);
      const query = projectScopeQuery(scope);
      const payload = await request(`/api/agent/conversations/${encodeURIComponent(conversationId)}/messages${query}`);
      if (!current()) return;
      const rawRun = payload.latestRun || (Array.isArray(payload.runs) ? payload.runs[0] : null);
      if (rawRun) {
        applySnapshot({ ...rawRun, messages: payload.messages || rawRun.messages });
      } else {
        state = { ...state, activeRun: null };
        render();
      }
      if (isActive) {
        await request(`/api/agent/conversations/${encodeURIComponent(conversationId)}/read${query}`, {
          method: "POST",
          body: JSON.stringify({})
        });
        if (current()) startStream(conversationId);
      }
    } catch (error) {
      if (current()) handleError(error, "暂时无法读取这次会话。");
    }
  }

  function applySnapshot(rawRun) {
    const run = normalizeAgentRun(rawRun);
    state = reduceAgentWorkspaceState(state, { type: "snapshot", data: run });
    if (run.conversationId) state.activeConversationId = run.conversationId;
    for (const step of run.steps) if (step.status === "completed" && step.actualState?.verification?.verified === true) {
      publishCanvasStep({ ...step, projectId: step.actualState?.result?.canvasView?.projectId, canvasRevision: step.actualState?.result?.receipt?.revision });
      publishProjectStep(step, rawRun);
    }
    render();
  }

  function publishCanvasStep(step) {
    const id = step.stepId || step.id;
    if (!id || !step.projectId || !Number.isSafeInteger(step.canvasRevision) || step.canvasRevision < 1
        || !["mandrama.canvas.update", "mandrama.canvas.restore"].includes(step.toolName) || notifiedCanvasSteps.has(id)) return;
    notifiedCanvasSteps.add(id);
    if (notifiedCanvasSteps.size > 256) notifiedCanvasSteps.delete(notifiedCanvasSteps.values().next().value);
    window.dispatchEvent(new CustomEvent("mandrama:canvas-updated", { detail: { projectId: step.projectId, revision: step.canvasRevision } }));
  }

  function publishProjectStep(step, run) {
    if (!embedded || !run.projectId || run.projectId !== currentProjectScope.projectId) return;
    const updatesProject = ["mandrama.content.import", "mandrama.series.update", "mandrama.episode.update", "mandrama.episode.approve",
      "mandrama.storyboard.update", "mandrama.assets.link", "mandrama.roughcut.render",
      "mandrama.timeline.update", "mandrama.timeline.restore", "mandrama.graph.node.append", "mandrama.graph.edge.append",
      "mandrama.script.apply", "mandrama.script.handoff", "mandrama.video.submit", "mandrama.video.select", "mandrama.video.status",
      "mandrama.delivery.render", "mandrama.delivery.status", "mandrama.image.submit", "mandrama.image.resume", "mandrama.image.reconcile", "mandrama.image.transform"].includes(step.toolName);
    const key = `${run.id}:${step.id}`;
    if (!updatesProject || !step.id || notifiedProjectSteps.has(key)) return;
    notifiedProjectSteps.add(key);
    if (notifiedProjectSteps.size > 256) notifiedProjectSteps.delete(notifiedProjectSteps.values().next().value);
    window.dispatchEvent(new CustomEvent("mandrama:project-updated", { detail: { projectId: run.projectId, runId: run.id, stepId: step.id } }));
  }

  async function submitGoal(event) {
    event.preventDefault();
    const content = prompt.value.trim();
    if (!content) {
      setNotice("请先告诉绘猫猫你想完成什么。", "info");
      prompt.focus();
      return false;
    }
    if (submitting) return false;
    const submission = {};
    submitting = submission;
    send.disabled = true;
    send.textContent = "正在开始…";
    setNotice("");
    let context;
    try {
      if (embedded && embeddedConversationView === "list") {
        state = { ...state, activeConversationId: "", activeRun: null };
      }
      context = captureConversationContext();
      const options = queuedSubmissionOptions || {};
      const originalDraft = { content: prompt.value, options: queuedSubmissionOptions, references: referencedAssets };
      const selectedAssets = referencedAssets.slice(0, MAX_REFERENCES);
      const selectedProject = scopeForConversation() || selectedProjectScope(options);
      if (embedded && !selectedProject?.projectId) {
        setNotice("请先进入一个漫剧项目。", "info");
        return false;
      }
      if (!state.activeConversationId) await createConversation(selectedProject, content);
      if (!isCurrentConversationContext(context, false)) return false;
      if (!state.activeConversationId) return false;
      context = captureConversationContext();
      const activeScope = scopeForConversation() || selectedProject;
      const attachmentAssetIds = selectedAssets.map(asset => asset.id);
      const referenceText = selectedAssets.length
        ? `\n\n[已引用素材]\n${selectedAssets.map((asset) => (
            `- ${asset.name || asset.title || "未命名素材"}（assetId: ${asset.id}）`
          )).join("\n")}`
        : "";
      const generationPreference = options.generationPreference || null;
      const preferenceText = generationPreference?.modelId
        ? `\n\n[生成偏好]\n${[
            `- 类型：${generationPreference.kind || "auto"}`,
            `- 模型：${generationPreference.modelId}`,
            generationPreference.ratio ? `- 比例：${generationPreference.ratio}` : "",
            generationPreference.resolution ? `- 分辨率：${generationPreference.resolution}` : "",
            generationPreference.duration === -1 ? "- 时长：智能时长" : (
              generationPreference.duration ? `- 时长：${generationPreference.duration} 秒` : ""
            ),
            generationPreference.outputCount ? `- 数量：${generationPreference.outputCount}` : "",
            generationPreference.webSearch === true ? "- 联网参考：开启" : ""
          ].filter(Boolean).join("\n")}`
        : "";
      const payload = await request(
        `/api/agent/conversations/${encodeURIComponent(context.conversationId)}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            content: `${content}${referenceText}${preferenceText}`,
            ...(options.skillVersionId ? { skillVersionId: options.skillVersionId } : {}),
            ...(options.skillVersionId&&options.manualSkill ? {skillInputs:options.skillInputs||{}}:{}),
            ...(options.agentModelId ? { agentModelId: options.agentModelId } : {}),
            ...(activeScope?.projectId ? {
              projectId: activeScope.projectId,
              projectVersion: activeScope.projectVersion
            } : {}),
            attachmentAssetIds,
            idempotencyKey: options.idempotencyKey || newIdempotencyKey()
          })
        }
      );
      if (!isCurrentConversationContext(context)) return false;
      if (prompt.value === originalDraft.content && queuedSubmissionOptions === originalDraft.options && referencedAssets === originalDraft.references) {
        prompt.value = "";
        referencedAssets = [];
        queuedSubmissionOptions = null;
      }
      renderSelectedSkill();
      rememberProjectDraft();
      renderReferences();
      applySnapshot(unwrapRecord(payload, "run"));
      startStream(state.activeConversationId);
      void loadActivity();
      return true;
    } catch (error) {
      if (context && !isCurrentConversationContext(context, false)) return false;
      if (["skill_not_active", "skill_not_found"].includes(error.code)) clearSelectedSkill();
      handleError(error, "任务没有开始，请检查目标后重试。");
      return false;
    } finally {
      if (submitting === submission) {
        submitting = false;
        resetSubmissionControl();
      }
    }
  }

  async function decideApproval(approvalId, decision) {
    const runId = state.activeRun?.id;
    if (!runId || !approvalId) return;
    const context = captureConversationContext();
    try {
      const payload = await request("/api/agent/runs/confirm", {
        method: "POST",
        body: JSON.stringify({ runId, approvalId, decision })
      });
      if (!isCurrentConversationContext(context)) return;
      applySnapshot(unwrapRecord(payload, "run"));
    } catch (error) {
      if (isCurrentConversationContext(context)) handleError(error, "确认操作没有生效。");
    }
  }

  async function mutateRun(action) {
    const runId = state.activeRun?.id;
    if (!runId) return;
    const context = captureConversationContext();
    try {
      const path = action === "cancel"
        ? `/api/agent/runs/${encodeURIComponent(runId)}/cancel`
        : "/api/agent/runs/resume";
      const payload = await request(path, {
        method: "POST",
        body: JSON.stringify(action === "cancel" ? {} : { runId })
      });
      if (!isCurrentConversationContext(context)) return;
      applySnapshot(unwrapRecord(payload, "run"));
      void loadActivity();
    } catch (error) {
      if (isCurrentConversationContext(context)) handleError(error, action === "cancel" ? "取消失败。" : "暂时无法续跑。");
    }
  }

  function startStream(conversationId) {
    if (!isActive || destroyed || conversationId !== state.activeConversationId || typeof EventSource !== "function") return;
    if (source?.conversationId === conversationId) return;
    stopStream();
    const context = captureConversationContext();
    const stream = new EventSource(
      `/api/agent/conversations/${encodeURIComponent(conversationId)}/stream${projectScopeQuery(scopeForConversation(conversationId))}`,
      { withCredentials: true }
    );
    source = stream;
    stream.conversationId = conversationId;
    const current = () => source === stream && isCurrentConversationContext(context);
    stream.onopen = () => { if (current()) setConnection("live", "实时连接"); };
    stream.onerror = () => {
      if (!current()) return;
      setConnection("reconnecting", "正在重新连接");
      scheduleSnapshot(conversationId);
    };
    stream.onmessage = (message) => { if (current()) applyEvent(agentEventFromMessage("", message)); };
    AGENT_EVENT_TYPES.forEach((type) => {
      stream.addEventListener(type, (message) => { if (current()) applyEvent(agentEventFromMessage(type, message)); });
    });
  }

  function applyEvent(event) {
    const next = reduceAgentWorkspaceState(state, event);
    if (next === state) return;
    state = next;
    if (event.type === "step.completed") {
      publishCanvasStep(event.data || {});
      // Read the persisted verification and result, including while later steps
      // are paused for approval. A completion event alone is not that receipt.
      if (event.data?.toolName?.startsWith("mandrama.") && state.activeConversationId) scheduleSnapshot(state.activeConversationId, 300);
    }
    renderMessages();
    void loadActivity();
    if (state.activeConversationId && ["run.completed", "run.failed"].includes(event.type)) {
      scheduleSnapshot(state.activeConversationId, 300);
    }
  }

  function scheduleSnapshot(conversationId, delay = 1600) {
    const context = captureConversationContext();
    window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => { if (isCurrentConversationContext(context)) void loadConversation(conversationId); }, delay);
  }

  function stopStream() {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = 0;
    source?.close();
    source = null;
  }

  function handleError(error, fallback) {
    if (error?.status === 401 && onUnauthorized) onUnauthorized();
    setNotice(error?.message || fallback);
    setConnection("error", "连接异常");
  }

  let activationReady = Promise.resolve();
  function setActive(active) {
    const nextActive = Boolean(active);
    if (nextActive === isActive) return activationReady;
    isActive = nextActive;
    if (isActive) {
      if (!embedded) void loadConsent();
      if (!embedded) void loadProjects();
      if (!embedded) void loadPushState();
      if (!embedded || currentProjectScope.projectId) activationReady = loadConversations();
      if (state.activeConversationId) startStream(state.activeConversationId);
    } else {
      stopStream();
      activationReady = Promise.resolve();
    }
    return activationReady;
  }

  function rememberProjectDraft() {
    if (!embedded || !currentProjectScope.projectId || !draftOwner) return;
    try {
      window.sessionStorage.setItem(projectDraftKey(currentProjectScope.projectId), JSON.stringify({
        content: prompt.value, options: queuedSubmissionOptions, references: referencedAssets, conversationId: state.activeConversationId
      }));
    } catch { /* Draft persistence is optional. */ }
  }

  function projectDraftKey(projectId) {
    return `hmm-project-draft:v2:${encodeURIComponent(draftOwner)}:${encodeURIComponent(projectId)}`;
  }

  async function ensureDraftOwner() {
    if (draftOwner) return draftOwner;
    if (!draftOwnerReady) draftOwnerReady = (async () => {
      try {
        const value = typeof options.resolveDraftOwner === "function"
          ? await options.resolveDraftOwner() : (await loadIdentity()).userId;
        if (!destroyed && typeof value === "string") draftOwner = value.trim().slice(0, 200);
      } catch { /* An unknown account must not inherit another account's draft. */ }
      return draftOwner;
    })().finally(() => { draftOwnerReady = null; });
    return draftOwnerReady;
  }

  function prefill(value, options = null, savedReferences) {
    const { attachmentAssets, attachmentAssetIds, ...submissionOptions } = options || {};
    queuedSubmissionOptions = options ? submissionOptions : null;
    const assets = savedReferences ?? attachmentAssets;
    if (Array.isArray(assets) || Array.isArray(attachmentAssetIds)) {
      const byId = new Map((Array.isArray(assets) ? assets : []).filter(asset => asset?.id).map(asset => [asset.id, asset]));
      const ids = Array.isArray(attachmentAssetIds) && !Array.isArray(savedReferences) ? attachmentAssetIds : [...byId.keys()];
      referencedAssets = [...new Set(ids.filter(id => typeof id === "string" && id))]
        .slice(0, MAX_REFERENCES).map(id => byId.get(id) || { id });
    }
    prompt.value = String(value || "").slice(0, prompt.maxLength);
    renderSelectedSkill();
    renderReferences();
    rememberProjectDraft();
    if (embedded) {
      embeddedConversationView = "content";
      render();
    }
    prompt.focus();
  }

  async function start(value, options = {}) {
    prefill(value, options);
    if (!isActive || !prompt.value.trim()) return false;
    return await submitGoal({ preventDefault() {} });
  }

  async function setProjectScope(scope = {}) {
    const nextScope = normalizeProjectScope(scope);
    const changed = nextScope.projectId !== currentProjectScope.projectId
      || nextScope.projectVersion !== currentProjectScope.projectVersion
      || nextScope.projectName !== currentProjectScope.projectName;
    if (!changed) return false;
    if (nextScope.projectId && nextScope.projectId === currentProjectScope.projectId) {
      // Metadata updates keep the same identity token used by in-flight work.
      const activeScope = currentProjectScope;
      Object.assign(activeScope, nextScope);
      await ensureDraftOwner();
      if (currentProjectScope !== activeScope || destroyed) return true;
      rememberProjectDraft();
      await loadProjects();
      renderConversations();
      return true;
    }
    rememberProjectDraft();
    advanceConversationNavigation();
    prompt.value = "";
    queuedSubmissionOptions = null;
    renderSelectedSkill();
    skillLibrary?.destroy();
    if (capabilitiesDialog.dialog.open) capabilitiesDialog.dialog.close();
    referencedAssets = [];
    renderReferences();
    currentProjectScope = nextScope;
    requestedRunId = embedded ? "" : requestedRunId;
    stopStream();
    state = { ...state, conversations: [], activeConversationId: "", activeRun: null };
    if (embedded) {
      embeddedConversationView = "list";
      showAllEmbeddedConversations = false;
      await loadProjects();
      if (currentProjectScope !== nextScope || destroyed) return true;
      setNotice("");
      render();
      // Decide whether to offer a new-project prompt only after scoped history
      // has loaded, including when the dock is still being opened by its host.
      if (nextScope.projectId) await loadConversations();
      if (!currentProjectScope.projectId) setConnection("idle", "等待进入项目");
      if (nextScope.projectId) {
        try {
          await ensureDraftOwner();
          if (currentProjectScope !== nextScope || destroyed) return true;
          const saved = draftOwner ? window.sessionStorage.getItem(projectDraftKey(nextScope.projectId)) : null;
          const draft = saved == null ? null : JSON.parse(saved);
          if (prompt.value) { rememberProjectDraft(); return true; }
          if (draft) {
            prefill(draft.content, draft.options, draft.references);
            // The saved locator is untrusted. Restore only an entry returned by
            // the current account's authorized, project-scoped history read.
            if (typeof draft.conversationId === "string"
                && state.conversations.some(item => item.id === draft.conversationId)) {
              await selectConversation(draft.conversationId);
            }
          } else if (!state.conversations.length) {
            const payload = await request("/api/mandrama/projects/" + encodeURIComponent(nextScope.projectId));
            if (currentProjectScope !== nextScope || prompt.value) return true;
            const project = payload.project;
            if (project?.canvasMode === "free") {
              const context = project.creationContext || {};
              const prompts = { image: "请帮我创作一张图片：", video: "请帮我创作一段视频：", character: "请帮我设计角色：", story: "请帮我创作故事与分镜：", assets: "请参考这些素材：" };
              prefill(context.content || prompts[project.entryIntent] || "", { projectId: nextScope.projectId, projectVersion: "current", generationPreference: { ...context.generationOptions, kind: context.mode || "auto", modelId: context.generationOptions?.modelId || "auto" } });
            }
          }
        } catch { /* Opening a project must work even if its draft cannot be restored. */ }
      }
    }
    return true;
  }

  function destroy() {
    destroyed = true;
    skillLibrary?.destroy();
    stopStream();
    window.clearInterval(activityTimer);
    root.remove();
  }

  const controller = Object.freeze({
    setActive,
    open: () => setActive(true),
    close: () => setActive(false),
    refresh: loadConversations,
    setProjectScope,
    startNewConversation,
    showConversationList,
    addCanvasReference,
    prefill,
    start,
    destroy,
    getState: () => state
  });
  root.agentWorkspaceController = controller;
  render();
  void loadActivity();
  activityTimer = window.setInterval(loadActivity, 15_000);
  return controller;
}

function decodeUrlBase64(value) {
  const padded = String(value).replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - String(value).length % 4) % 4);
  const raw = window.atob(padded);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

export default initAgentWorkspace;

const SKILL_STATUS = { draft: "草稿", validated: "已验证", active: "可使用", disabled: "已停用", revoked: "已撤销" };
const SKILL_SCOPE = { builtin: "内置", private: "我的技能", global: "共享技能" };
const SKILL_EVENT = { draft_created: "创建私有版本", validated: "回放验证通过", active: "启用版本", disabled: "停用版本", published: "发布共享版本", revoked: "撤销版本" };

function skillLibraryNode(tag, text, className = "") {
  const result = document.createElement(tag);
  if (text != null) result.textContent = text;
  if (className) result.className = className;
  return result;
}

/** Skills are versioned methods. Every action still goes through the signed service policy. */
function mountLearnedSkillLibrary({ container, request, onChoose, onClear, selectedId = "", sourceRun = null, tools = [] }) {
  let current = null, records = [], busy = false, disposed = false;
  const notices = skillLibraryNode("p", "", "agent-skill-notice");
  notices.setAttribute("role", "status");
  const controls = skillLibraryNode("div", null, "agent-skill-controls");
  const filter = skillLibraryNode("select");
  filter.setAttribute("aria-label", "技能范围");
  for (const [value, text] of [["all", "全部技能"], ["private", "我的技能"], ["global", "共享技能"], ["builtin", "内置技能"]]) {
    const option = skillLibraryNode("option", text); option.value = value; filter.append(option);
  }
  const search = skillLibraryNode("input"); search.type = "search"; search.placeholder = "搜索名称或触发条件"; search.setAttribute("aria-label", "搜索技能");
  const list = skillLibraryNode("div", null, "agent-skill-cards");
  const author = skillLibraryNode("details", null, "agent-skill-author");
  const authorHint = skillLibraryNode("p");
  author.append(skillLibraryNode("summary", "从当前已完成任务创建技能"), authorHint);
  const form = skillLibraryNode("form"), fields = {};
  for (const [key, label, multiline, max] of [["name", "技能名称", false, 200], ["trigger", "适用场景", false, 2000], ["instructions", "可复用步骤", true, 20000], ["acceptance", "验收标准", true, 1000]]) {
    const wrapper = skillLibraryNode("label", label), input = skillLibraryNode(multiline ? "textarea" : "input");
    input.name = key; input.required = true; input.maxLength = max; input.setAttribute("aria-label", label);
    if (multiline) input.rows = key === "instructions" ? 5 : 2;
    fields[key] = input; wrapper.append(input); form.append(wrapper);
  }
  const create = actionButton("保存私有草稿", null); create.type = "submit";
  form.append(create); author.append(form);
  const clear = actionButton("清除已选技能", () => { selectedId = ""; onClear?.(); draw(); });
  controls.append(filter, search, clear);
  container.replaceChildren(notices, controls, list, author);
  filter.addEventListener("change", draw); search.addEventListener("input", draw);

  function actionButton(label, callback) {
    const button = skillLibraryNode("button", label, "agent-compact-button"); button.type = "button";
    if (callback) button.addEventListener("click", callback);
    return button;
  }

  async function perform(operation) {
    if (busy || disposed) return;
    busy = true;
    container.querySelectorAll("button").forEach(button => { button.disabled = true; });
    notices.textContent = "正在保存…";
    try { await operation(); if (!disposed) await load(); }
    catch (error) { if (!disposed) notices.textContent = error.message || "技能操作未完成，请刷新后重试。"; }
    finally { busy = false; if (!disposed) { draw(); updateAuthor(); } }
  }

  async function mutate(record, action, payload = {}) {
    return perform(async () => {
      await request(`/api/agent/${action}`, { method: "POST", body: JSON.stringify({ skillId: record.id, ...payload }) });
      if (!disposed && (action.endsWith("revoke") || payload.active === false) && selectedId === record.id) { selectedId = ""; onClear?.(); }
      notices.textContent = "技能状态已更新；任务始终绑定明确的版本。";
    });
  }

  function draw() {
    if (disposed) return;
    clear.disabled = busy || !selectedId;
    filter.disabled = busy;
    search.disabled = busy;
    list.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    const visible = records.filter(record => (filter.value === "all" || record.scope === filter.value)
      && `${record.definition?.name || record.skillKey} ${record.definition?.trigger || ""}`.toLocaleLowerCase().includes(query));
    if (!visible.length) list.append(skillLibraryNode("p", "没有匹配的技能。"));
    for (const record of visible) {
      const definition = record.definition || {}, card = skillLibraryNode("article", null, "agent-skill-card");
      card.dataset.skillId = record.id;
      card.append(skillLibraryNode("strong", `${definition.name || record.skillKey} · v${record.version}`),
        skillLibraryNode("small", `${SKILL_SCOPE[record.scope] || record.scope} · ${SKILL_STATUS[record.status] || record.status}`), skillLibraryNode("p", definition.trigger || ""));
      const details = skillLibraryNode("details"); details.append(skillLibraryNode("summary", "方法与执行边界"));
      details.append(skillLibraryNode("p", definition.instructions || ""), skillLibraryNode("p", `工具：${(definition.allowedTools || []).join("、") || "无工具调用"}`),
        skillLibraryNode("p", `风险上限：${{ read: "只读", local_write: "修改项目", paid: "付费动作仍须确认" }[definition.riskCeiling] || "未知"}`),
        skillLibraryNode("p", `停止条件：${(definition.stopConditions || []).join("；")}`), skillLibraryNode("p", `验收：${(definition.acceptanceCriteria || []).join("；")}`));
      card.append(details);
      const actions = skillLibraryNode("div", null, "agent-skill-controls");
      const choose = actionButton(selectedId === record.id ? "已选用" : "用于当前对话", () => {
        selectedId = record.id; onChoose?.(record); draw();
      });
      choose.disabled = busy || record.status !== "active"; choose.setAttribute("aria-pressed", String(selectedId === record.id)); actions.append(choose);
      const history = skillLibraryNode("div", null, "agent-skill-history");
      actions.append(actionButton("操作历史", async () => {
        try {
          const data = await request(`/api/agent/skills/events?skillId=${encodeURIComponent(record.id)}`);
          if (disposed || !card.isConnected) return;
          history.replaceChildren();
          for (const event of data.records || []) history.append(skillLibraryNode("p", `${SKILL_EVENT[event.operation] || event.operation} · ${new Date(event.createdAt).toLocaleString()}`));
          if (!history.childElementCount) history.append(skillLibraryNode("p", "此版本暂无操作记录。"));
        } catch (error) { if (!disposed) notices.textContent = error.message; }
      }));
      if (record.scope === "private" && record.status !== "revoked") {
        if (record.status === "draft") {
          const validate = actionButton("回放验证", () => mutate(record, "skills/validate")); validate.disabled = busy || !current?.policy?.learningEnabled; actions.append(validate);
        }
        if (["active", "disabled", "validated"].includes(record.status)) {
          const active = record.status !== "active", toggle = actionButton(active ? "启用" : "停用", () => mutate(record, "skills/activate", { active }));
          toggle.disabled = busy || active && !current?.policy?.learningEnabled; actions.append(toggle);
        }
        if (current?.policy?.canPublish && ["validated", "active"].includes(record.status)) actions.append(actionButton("发布共享版本", () => {
          if (window.confirm("将此技能方法发布为共享版本？其他用户将能查看其步骤与允许工具。")) void mutate(record, "admin/skills/publish");
        }));
        actions.append(actionButton("撤销技能", () => {
          if (window.confirm("撤销此版本？历史记录保留，后续执行将被拒绝。")) void mutate(record, "skills/revoke");
        }));
      }
      if (record.scope === "global" && current?.policy?.canPublish && record.status === "active") actions.append(actionButton("撤销共享版本", () => {
        if (window.confirm("撤销此共享版本？已绑定版本的任务也不能继续调用工具。")) void mutate(record, "admin/skills/revoke");
      }));
      if (busy) actions.querySelectorAll("button").forEach(button => { button.disabled = true; });
      card.append(actions, history); list.append(card);
    }
  }

  function updateAuthor() {
    const allowed = current?.policy?.learningEnabled && current?.policy?.eligibility?.eligible && sourceRun?.status === "completed";
    authorHint.textContent = !current?.policy?.learningEnabled ? "当前未开放技能学习；已发布技能仍可选用，私有版本可停用或撤销。"
      : !current?.policy?.eligibility?.eligible ? "需要累计 100 次已完成任务且无安全违规，才能提取私有技能。"
        : sourceRun?.status !== "completed" ? "先打开一个已完成的任务，再将验证过的方法整理成技能。" : "保存为私有草稿；回放验证和启用后才能使用。共享发布只开放给管理员。";
    for (const input of Object.values(fields)) input.disabled = busy || !allowed;
    create.disabled = busy || !allowed;
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (create.disabled) return;
    const allowedTools = [...new Set((sourceRun.steps || []).map(step => step.toolName).filter(Boolean))];
    const methods = allowedTools.map(id => tools.find(tool => tool.id === id));
    if (methods.some(tool => !tool)) { notices.textContent = "来源任务包含当前无权使用的工具，不能创建技能。"; return; }
    const riskCeiling = methods.some(tool => tool.risk === "paid") ? "paid" : methods.some(tool => tool.risk === "local_write") ? "local_write" : "read";
    void perform(async () => {
      await request("/api/agent/skills/drafts", { method: "POST", body: JSON.stringify({ sourceRunId: sourceRun.id, definition: {
        skillKey: `method-${crypto.randomUUID()}`, name: fields.name.value.trim(), trigger: fields.trigger.value.trim(), instructions: fields.instructions.value.trim(),
        allowedTools, inputSchema: { type: "object", properties: {}, additionalProperties: false }, riskCeiling,
        approvalNodes: methods.filter(tool => tool.requiresConfirmation).map(tool => tool.id),
        stopConditions: ["权限不足、版本变化或任务状态不明时停止"], acceptanceCriteria: [fields.acceptance.value.trim()], failureRecovery: "查询原任务状态，核对后继续；不重复提交付费任务。"
      } }) });
      form.reset(); author.open = false; notices.textContent = "私有草稿已保存，尚未启用。";
    });
  });

  async function load(payload) {
    const data = payload || await request("/api/agent/skills");
    if (disposed) return;
    current = data; records = Array.isArray(data.records) ? data.records : [];
    if (selectedId && !records.some(record => record.id === selectedId && record.status === "active")) { selectedId = ""; onClear?.(); }
    draw(); updateAuthor();
  }
  return { load, clearSelection(){selectedId='';draw();}, destroy() { disposed = true; } };
}

function mountAgentSkillLibrary(options){
  const {container,request,onChoose,onClear,tools=[],projectId='',draftStorageKey=''}=options;
  let disposed=false,busy=false,initializing=true,dirty=false,conflict=false,editorBase=null,pending=null,pendingEndpoint='/api/agent/skills/studio',workspace={teamId:null,canWrite:true,canPublish:true},records=[],nextCursor=null,tab='studio',selectedId=options.selectedId||'',selectedManual=options.selectedManual===true,canReview=false;
  const node=skillLibraryNode,root=node('div',null,'agent-skill-studio'),notice=node('p','','agent-skill-notice'),tabs=node('div',null,'agent-skill-controls'),list=node('div',null,'agent-skill-cards'),legacyBox=node('div'),reviewBox=node('section',null,'agent-skill-review'),submissionsBox=node('details',null,'agent-skill-submissions');
  notice.setAttribute('role','status');root.setAttribute('aria-label','手工技能工作室');tabs.setAttribute('role','tablist');
  const makeButton=(text,fn)=>{const b=node('button',text,'agent-compact-button');b.type='button';b.addEventListener('click',fn);return b;};
  const scoped=path=>path+(path.includes('?')?'&':'?')+(projectId?'projectId='+encodeURIComponent(projectId):'');
  const endpoint='/api/agent/skills/studio';
  const legacy=mountLearnedSkillLibrary({...options,container:legacyBox,selectedId:selectedManual?'':selectedId,onChoose:r=>{selectedManual=false;selectedId=r.id;onChoose?.(r);draw();},onClear:()=>{selectedId='';selectedManual=false;onClear?.();draw();}});
  const toolbar=node('div',null,'agent-skill-controls'),search=node('input'),scope=node('select');search.type='search';search.placeholder='搜索技能、场景或标签';search.setAttribute('aria-label','搜索手工技能');scope.setAttribute('aria-label','工作室可见范围');
  for(const [value,text] of [['all','全部范围'],['private','仅自己'],['team','当前团队']]){const o=node('option',text);o.value=value;scope.append(o);}
  const editor=node('details',null,'agent-skill-author agent-studio-editor');editor.append(node('summary','手工创建或编辑技能'));
  const form=node('form'),fields={},fieldGrid=node('div',null,'agent-studio-fields');
  const field=(label,key,{textarea=false,max=200,required=false}={})=>{const wrap=node('label',label),input=node(textarea?'textarea':'input');input.setAttribute('aria-label',label);input.name=key;input.maxLength=max;input.required=required;if(textarea)input.rows=key==='instructions'?6:3;wrap.append(input);fields[key]=input;return wrap;};
  fieldGrid.append(field('技能名称','name',{required:true}),field('技能标识','skillKey',{max:100,required:true}));fields.skillKey.pattern='[a-z0-9][a-z0-9._-]{2,99}';
  const visibilityWrap=node('label','可见范围'),visibility=node('select');visibility.setAttribute('aria-label','新技能可见范围');for(const [v,t] of [['private','仅自己'],['team','当前团队']]){const o=node('option',t);o.value=v;visibility.append(o);}visibilityWrap.append(visibility);fieldGrid.append(visibilityWrap,field('技能标签（逗号分隔）','tags',{max:1000}));
  form.append(fieldGrid,field('适用场景','trigger',{max:2000,required:true}),field('方法步骤','instructions',{textarea:true,max:20000,required:true}));
  const toolWrap=node('label','可用工具'),toolSelect=node('select');toolSelect.multiple=true;toolSelect.size=6;toolSelect.setAttribute('aria-label','手工技能可用工具');for(const t of tools){const o=node('option',t.id+' · '+({read:'只读',local_write:'修改',paid:'付费需确认'}[t.risk]||t.risk||''));o.value=t.id;toolSelect.append(o);}toolWrap.append(toolSelect);form.append(toolWrap);
  const inputsSection=node('details',null,'agent-studio-inputs'),inputRows=node('div',null,'agent-studio-input-rows');inputsSection.append(node('summary','输入字段与默认值'),node('p','在步骤中用 {{字段名}} 引用输入。凭据请使用连接器中的凭据引用。'),inputRows);
  const markDirty=()=>{dirty=true;persist();syncControls();};
  function inputRow(spec={}){
    const row=node('div',null,'agent-studio-input-row'),name=node('input'),label=node('input'),type=node('select'),required=node('input'),hasDefault=node('input'),valueWrap=node('label','默认值');
    name.placeholder='字段名，例如 subject';name.value=spec.name||'';name.maxLength=40;name.required=true;name.pattern='[A-Za-z][A-Za-z0-9_]{0,39}';name.setAttribute('aria-label','输入字段名');label.placeholder='显示名称';label.value=spec.label||'';label.maxLength=100;label.required=true;label.setAttribute('aria-label','输入显示名称');
    for(const [v,t] of [['string','文本'],['number','数字'],['boolean','是/否']]){const o=node('option',t);o.value=v;type.append(o);}type.value=spec.type||'string';type.setAttribute('aria-label','输入类型');required.type=hasDefault.type='checkbox';required.checked=spec.required===true;hasDefault.checked=Object.hasOwn(spec,'default');
    const checkLabel=(text,input)=>{const l=node('label',null,'agent-studio-checkbox');l.append(input,document.createTextNode(text));return l;};
    let defaultInput;
    const resetDefault=(value)=>{valueWrap.replaceChildren(document.createTextNode('默认值'));defaultInput=node('input');defaultInput.type=type.value==='boolean'?'checkbox':type.value==='number'?'number':'text';defaultInput.setAttribute('aria-label','输入默认值');if(defaultInput.type==='checkbox')defaultInput.checked=value===true;else defaultInput.value=value??'';defaultInput.disabled=!hasDefault.checked;defaultInput.required=hasDefault.checked&&type.value==='number';defaultInput.maxLength=2000;valueWrap.append(defaultInput);};resetDefault(Object.hasOwn(spec,'rawDefault')?spec.rawDefault:spec.default);
    type.addEventListener('change',()=>resetDefault(undefined));hasDefault.addEventListener('change',()=>{defaultInput.disabled=!hasDefault.checked;defaultInput.required=hasDefault.checked&&type.value==='number';});
    row.append(name,label,type,checkLabel('必填',required),checkLabel('使用默认值',hasDefault),valueWrap,makeButton('删除输入',()=>{row.remove();markDirty();}));
    row.read=(loose=false)=>{if(!loose&&hasDefault.checked&&type.value==='number'&&defaultInput.value==='')throw Error('请填写数字默认值，或取消使用默认值。');return {name:name.value.trim(),label:label.value.trim(),type:type.value,required:required.checked,...(hasDefault.checked?{default:type.value==='boolean'?defaultInput.checked:type.value==='number'?Number(defaultInput.value):defaultInput.value}:{}),...(loose?{rawDefault:type.value==='boolean'?defaultInput.checked:defaultInput.value}:{})};};return row;
  }
  inputsSection.append(makeButton('添加输入',()=>{if(inputRows.childElementCount>=20){notice.textContent='最多20个输入字段。';return;}inputRows.append(inputRow());markDirty();}));form.append(inputsSection);
  const examples=node('details');examples.append(node('summary','输入输出示例（可选）'),field('输入输出示例（JSON）','examples',{textarea:true,max:100000}),node('p','格式示例：[{"input":{"subject":"当前项目"},"output":"预期结果说明"}]。示例不是已执行结果。'));form.append(examples);
  form.append(field('停止条件（每行一条）','stopConditions',{textarea:true,max:20000,required:true}),field('验收标准（每行一条）','acceptanceCriteria',{textarea:true,max:30000,required:true}),field('失败恢复说明','failureRecovery',{textarea:true,max:4000,required:true}));
  const previewValues=node('div',null,'agent-studio-preview-values'),preview=node('div',null,'agent-studio-preview'),formActions=node('div',null,'agent-skill-controls'),save=node('button','保存手工草稿','agent-compact-button');save.type='submit';
  const refreshDraft=makeButton('载入最新版本',()=>void perform(async()=>{if(!editorBase)return;if(!discardAllowed())return;const p=await request(scoped(endpoint+'/version?skillId='+encodeURIComponent(editorBase.skillId))),latest=await request(scoped(endpoint+'/version?skillId='+encodeURIComponent(p.family.headId)));fillEditor(latest.record);notice.textContent='已载入最新版本。';}));
  formActions.append(save,makeButton('预览方法',()=>void perform(async()=>{const d=readDefinition();renderValues(previewValues,d.inputs||[]);const values=readValues(previewValues);const r=await request(endpoint+'/preview',{method:'POST',body:JSON.stringify({definition:d,values,...(projectId?{projectId}:{})})});showPreview(preview,r.definition,r.preview.instructions);notice.textContent='结构检查通过；此预览没有运行模型或工具。';})),refreshDraft);
  form.append(previewValues,formActions,preview);editor.append(form);
  const pendingBox=node('div',null,'agent-studio-pending');pendingBox.setAttribute('role','status');
  const loadMore=makeButton('加载更多技能',()=>void perform(()=>loadPage(true)));
  toolbar.append(search,scope,makeButton('刷新技能',()=>void perform(()=>loadPage())),makeButton('新建技能',()=>{if(!discardAllowed())return;fillEditor(null);editor.open=true;fields.name.focus();}),makeButton('导入技能包',()=>importFile.click()),makeButton('清除所选方法',()=>{selectedId='';selectedManual=false;legacy.clearSelection();onClear?.();draw();}));
  const importFile=node('input');importFile.type='file';importFile.accept='.json,application/json';importFile.hidden=true;
  const importBox=node('details',null,'agent-studio-import');importBox.append(node('summary','技能包导入预览'));let imported=null;const importPreview=node('div'),importKey=node('input'),importScope=node('select');importKey.setAttribute('aria-label','导入技能标识');importKey.maxLength=100;importScope.setAttribute('aria-label','导入可见范围');for(const [v,t] of [['private','仅自己'],['team','当前团队']]){const o=node('option',t);o.value=v;importScope.append(o);}
  importBox.append(importPreview,importKey,importScope,makeButton('确认导入为新草稿',()=>void perform(async()=>{if(!imported)return;if(!discardAllowed())return;await mutate({action:'import',package:imported,...(importKey.value.trim()!==imported.definition.skillKey?{newSkillKey:importKey.value.trim()}:{}),visibility:importScope.value,expectedRevision:0});imported=null;importBox.open=false;})));
  importFile.addEventListener('change',async()=>{const file=importFile.files?.[0];importFile.value='';if(!file)return;await perform(async()=>{if(file.size>256*1024)throw Error('技能包不能超过256KiB');const pkg=JSON.parse(await file.text());const r=await request(endpoint+'/preview',{method:'POST',body:JSON.stringify({package:pkg,structureOnly:true,...(projectId?{projectId}:{})})});imported=pkg;importKey.value=r.definition.skillKey;showPreview(importPreview,r.definition,r.preview.instructions);importBox.open=true;notice.textContent='请核对方法、工具、输入、标识和可见范围，再确认导入。';});});
  const submissionsList=node('div');submissionsBox.append(node('summary','我的送审记录'),submissionsList);
  const regions={studio:node('div'),market:node('div'),legacy:legacyBox};regions.studio.append(toolbar,editor,importFile,importBox,list,loadMore,pendingBox,submissionsBox,reviewBox);regions.market.hidden=true;regions.legacy.hidden=true;
  for(const [value,label] of [['studio','技能工作室'],['market','技能市场'],['legacy','内置与已学习']]){const b=makeButton(label,()=>{tab=value;for(const [k,v] of Object.entries(regions))v.hidden=k!==tab;if(tab!=='legacy')regions[tab].append(toolbar,tab==='studio'?editor:document.createTextNode(''),importFile,importBox,list,loadMore,pendingBox,submissionsBox,reviewBox);syncTabs();if(tab!=='legacy')void perform(()=>loadPage());});b.dataset.tab=value;b.setAttribute('role','tab');tabs.append(b);}
  root.append(notice,tabs,...Object.values(regions));container.replaceChildren(root);
  search.addEventListener('search',()=>void perform(()=>loadPage()));search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void perform(()=>loadPage());}});scope.addEventListener('change',()=>void perform(()=>loadPage()));
  form.addEventListener('input',e=>{if(!e.target.closest('.agent-studio-preview-values'))markDirty();});form.addEventListener('change',e=>{if(!e.target.closest('.agent-studio-preview-values'))markDirty();});
  form.addEventListener('submit',e=>{e.preventDefault();if(busy||pending)return;void perform(async()=>{if(!form.reportValidity())return;await mutate({action:editorBase?'edit':'create',...(editorBase?{skillId:editorBase.skillId,familyId:editorBase.familyId}:{visibility:visibility.value}),expectedRevision:editorBase?.familyRevision||0,definition:readDefinition()});});});
  function syncTabs(){tabs.querySelectorAll('[role=tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===tab)));scope.hidden=tab==='market';}
  function discardAllowed(){return !dirty||window.confirm('当前技能草稿尚未保存。放弃本地修改并载入所选版本？');}
  function readDefinition(loose=false){let examples;try{examples=JSON.parse(fields.examples.value||'[]');}catch{if(!loose)throw Error('示例JSON格式无效，本地草稿已保留。');examples=[];}return {skillKey:fields.skillKey.value.trim(),name:fields.name.value.trim(),trigger:fields.trigger.value.trim(),instructions:fields.instructions.value.trim(),allowedTools:Array.from(toolSelect.selectedOptions).map(o=>o.value),tags:fields.tags.value.split(/[,，]/).map(s=>s.trim()).filter(Boolean),inputs:Array.from(inputRows.children).map(r=>r.read(loose)),examples,stopConditions:fields.stopConditions.value.split('\n').map(s=>s.trim()).filter(Boolean),acceptanceCriteria:fields.acceptanceCriteria.value.split('\n').map(s=>s.trim()).filter(Boolean),failureRecovery:fields.failureRecovery.value.trim()};}
  function fillEditor(r){
    const d=r?.definition||{skillKey:'method-'+crypto.randomUUID(),stopConditions:['权限不足、版本变化或结果不明时停止'],acceptanceCriteria:['结果与实际工具读回一致'],failureRecovery:'读取原操作状态，核对后继续；不重复提交未知的生成请求。'};
    for(const k of ['name','skillKey','trigger','instructions','failureRecovery'])fields[k].value=d[k]||'';fields.tags.value=(d.tags||[]).join(', ');fields.stopConditions.value=(d.stopConditions||[]).join('\n');fields.acceptanceCriteria.value=(d.acceptanceCriteria||[]).join('\n');fields.examples.value=JSON.stringify(d.examples||[],null,2);
    Array.from(toolSelect.options).forEach(o=>o.selected=(d.allowedTools||[]).includes(o.value));inputRows.replaceChildren(...(d.inputs||[]).map(inputRow));visibility.value=r?.scope==='team'?'team':'private';visibility.disabled=Boolean(r);fields.skillKey.disabled=Boolean(r);preview.replaceChildren();previewValues.replaceChildren();
    editorBase=r?{skillId:r.id,familyId:r.familyId,familyRevision:r.familyRevision,scope:r.scope}:null;dirty=false;conflict=false;persist();syncControls();
  }
  function renderValues(target,inputs){
    const prior=target.valueControls?readValues(target,false):{};target.replaceChildren();target.valueControls=[];
    for(const spec of inputs){const label=node('label',spec.label+(spec.required?' *':'')),input=node('input');input.type=spec.type==='boolean'?'checkbox':spec.type==='number'?'number':'text';input.setAttribute('aria-label','技能输入：'+spec.label);const value=Object.hasOwn(prior,spec.name)?prior[spec.name]:spec.default;if(input.type==='checkbox'){label.className='agent-studio-checkbox';input.checked=value===true;}else input.value=value??'';input.maxLength=2000;label.append(input);target.append(label);target.valueControls.push({spec,input});}
  }
  function readValues(target,strict=true){const values={};for(const {spec,input} of target.valueControls||[]){if(spec.type==='boolean'){values[spec.name]=input.checked;continue;}if(input.value===''){if(strict&&spec.required&&spec.type!=='string')throw Error('请填写技能输入：'+spec.label);if(!spec.required||spec.type==='number')continue;}values[spec.name]=spec.type==='number'?Number(input.value):input.value;}return values;}
  function showPreview(target,d,instructions=d.instructions){target.replaceChildren(node('h4',d.name),node('p',instructions),node('p','工具：'+(d.allowedTools.join('、')||'不调用工具')),node('p','停止条件：'+d.stopConditions.join('；')),node('p','验收：'+d.acceptanceCriteria.join('；')));}
  function persist(){if(!draftStorageKey||disposed||initializing)return;try{window.sessionStorage.setItem(draftStorageKey,JSON.stringify({definition:readDefinition(true),rawExamples:fields.examples.value,editorBase,dirty,pending,pendingEndpoint,tab}));}catch{/* Unavailable session storage does not change server state. */}}
  function syncControls(){
    visibility.querySelector('option[value=team]').disabled=!workspace.teamId||!workspace.canWrite;importScope.querySelector('option[value=team]').disabled=!workspace.teamId||!workspace.canWrite;visibility.disabled=Boolean(editorBase);fields.skillKey.disabled=Boolean(editorBase);refreshDraft.disabled=busy||Boolean(pending)||!editorBase;save.disabled=busy||Boolean(pending)||!dirty||conflict||(editorBase?.scope==='team'&&!workspace.canWrite);loadMore.disabled=busy||Boolean(pending);loadMore.hidden=nextCursor==null;
    pendingBox.replaceChildren();if(pending){pendingBox.append(node('p','原操作结果尚未核对，草稿已保留。'),makeButton('核对原保存结果',()=>void perform(checkPending)));}
  }
  async function perform(fn){
    if(busy||disposed)return;busy=true;root.inert=true;root.setAttribute('aria-busy','true');notice.textContent='正在处理…';
    try{await fn();}catch(e){if(!disposed){notice.textContent=e.message||'操作未完成，本地草稿保留。';if(Array.isArray(e.compliance?.findings))notice.textContent+=' '+e.compliance.findings.map(f=>f.code+' · '+f.location+' · '+f.message).join('；');}}
    finally{busy=false;root.inert=false;root.removeAttribute('aria-busy');if(!disposed){syncControls();persist();}}
  }
  async function accept(result){
    pending=null;if(result.record&&['create','edit','import','copy','restore'].includes(result.receipt?.action))fillEditor(result.record);
    else if(result.family&&editorBase?.familyId===result.family.id&&!dirty)editorBase.familyRevision=result.family.revision;
    notice.textContent=result.reused?'已读回原操作收据，没有重复保存。':'已保存；运行仍绑定明确版本。';persist();await loadPage();
  }
  async function checkPending(){if(!pending)return;const r=await request(scoped(endpoint+'/operation?operationId='+encodeURIComponent(pending.operationId)));await accept({...r,reused:true});}
  async function mutate(body,target=endpoint){
    if(pending)throw Error('请先核对原操作结果。');const frozen={...body,operationId:'studio-'+crypto.randomUUID(),...(target===endpoint&&projectId?{projectId}:{})};pending=frozen;pendingEndpoint=target;persist();
    try{await accept(await request(target,{method:'POST',body:JSON.stringify(frozen)}));}
    catch(error){if(error.status>=400&&error.status<500){pending=null;if(error.code==='skill_revision_conflict')conflict=true;persist();throw error;}try{await checkPending();}catch{throw Error('保存响应未确认，本地草稿已保留，请核对原操作。');}}
  }
  async function selectMethod(r,values){if(r.status!=='active')return;selectedManual=true;selectedId=r.id;legacy.clearSelection();onChoose?.(r,values);draw();}
  function drawCard(r){
    const card=node('article',null,'agent-skill-card');card.dataset.skillId=r.id;card.append(node('strong',r.definition.name+' · v'+r.version),node('small',({private:'仅自己',team:'团队技能',global:'公开技能'}[r.scope]||r.scope)+' · '+(SKILL_STATUS[r.status]||r.status)),node('p',r.definition.trigger));
    if(r.definition.tags?.length)card.append(node('p',r.definition.tags.join(' · '),'agent-studio-tags'));if(r.scope==='global')card.append(node('small','署名：'+(r.authorName||'创作者')));
    const values=node('div',null,'agent-studio-preview-values');renderValues(values,r.definition.inputs||[]);card.append(values);const actions=node('div',null,'agent-skill-controls'),detail=node('div',null,'agent-studio-preview');
    const available=new Set(tools.map(t=>t.id)),compatible=r.definition.allowedTools.every(id=>available.has(id));
    const choose=makeButton(selectedManual&&selectedId===r.id?'已选用此版本':'用于当前对话',()=>void perform(()=>selectMethod(r,readValues(values))));choose.disabled=r.status!=='active'||!compatible||Boolean(pending);choose.setAttribute('aria-pressed',String(selectedManual&&selectedId===r.id));actions.append(choose,makeButton('预览方法',()=>void perform(async()=>{const p=await request(endpoint+'/preview',{method:'POST',body:JSON.stringify({definition:r.definition,values:readValues(values),...(projectId?{projectId}:{})})});showPreview(detail,p.definition,p.preview.instructions);notice.textContent='结构预览，没有执行模型或工具。';})),makeButton('导出技能包',()=>void perform(async()=>{const p=await request(scoped(endpoint+'/export?skillId='+encodeURIComponent(r.id))),blob=new Blob([JSON.stringify(p.package,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download=r.definition.skillKey+'-v'+r.version+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);})),makeButton('复制到我的技能',()=>void perform(async()=>{if(!discardAllowed())return;await mutate({action:'copy',skillId:r.id,visibility:'private',expectedRevision:0,definition:{...r.definition,skillKey:r.definition.skillKey.slice(0,86)+'-copy-'+crypto.randomUUID().slice(0,8)}});})));
    if(r.canManage&&r.scope!=='global'){
      actions.append(makeButton('编辑为新版本',()=>void perform(async()=>{if(!discardAllowed())return;const p=await request(scoped(endpoint+'/version?skillId='+encodeURIComponent(r.id)));fillEditor(p.record);editor.open=true;fields.instructions.focus();})));
      if(r.status==='draft')actions.append(makeButton('结构检查',()=>void perform(()=>mutate({action:'validate',skillId:r.id,expectedRevision:r.familyRevision}))));
      if(['validated','disabled','active'].includes(r.status))actions.append(makeButton(r.status==='active'?'停用版本':'启用版本',()=>void perform(()=>mutate({action:'activate',skillId:r.id,expectedRevision:r.familyRevision,active:r.status!=='active'}))));
      if(r.status!=='revoked')actions.append(makeButton('撤销版本',()=>{if(window.confirm('撤销此版本？已绑定运行也将停止，历史保留。'))void perform(()=>mutate({action:'revoke',skillId:r.id,expectedRevision:r.familyRevision}));}));
    }
    const history=node('div',null,'agent-skill-history');actions.append(makeButton('版本历史',()=>void perform(async()=>{const p=await request(scoped(endpoint+'/history?skillId='+encodeURIComponent(r.id)));history.replaceChildren();for(const v of p.records){const row=node('div',null,'agent-skill-controls');row.append(node('span','v'+v.version+' · '+(SKILL_STATUS[v.status]||v.status)),makeButton('查看版本 '+v.version,()=>void perform(async()=>{const p=await request(scoped(endpoint+'/version?skillId='+encodeURIComponent(v.id)));showPreview(detail,p.record.definition);})));if(r.canManage&&r.scope!=='global')row.append(makeButton('从v'+v.version+'新建草稿',()=>void perform(async()=>{if(!discardAllowed())return;await mutate({action:'restore',skillId:v.id,expectedRevision:p.family.revision});})));history.append(row);}})));
    if(r.scope==='global'&&r.canManage)actions.append(makeButton('撤回公开技能',()=>{if(window.confirm('撤回此技能的所有公开版本？后续调用将停止，已明确复制的私有副本保留。'))void perform(()=>mutate({action:'withdraw',skillId:r.id,expectedRevision:r.familyRevision}));}));
    card.append(actions,detail,history);
    if(r.canManage&&r.scope!=='global'&&['validated','active'].includes(r.status)&&(r.scope==='private'||workspace.canPublish)){
      const publish=node('details',null,'agent-studio-publication'),author=node('input'),rights=node('input');author.value='创作者';author.maxLength=80;author.setAttribute('aria-label','公开署名');rights.type='checkbox';const rightsLabel=node('label',null,'agent-studio-checkbox');rightsLabel.append(rights,document.createTextNode('我有权公开此方法、示例与署名，并允许其他用户复制复用'));publish.append(node('summary','申请公开到技能市场'),author,rightsLabel,makeButton('提交公开审核',()=>void perform(async()=>{if(!rights.checked)throw Error('请先确认公开权利与复制复用。');await mutate({action:'submit',skillId:r.id,expectedRevision:r.familyRevision,rightsConfirmed:true,allowReuse:true,authorName:author.value.trim()||'创作者'});})));card.append(publish);
    }
    return card;
  }
  function draw(){if(disposed)return;syncTabs();list.replaceChildren();if(!records.length)list.append(node('p',tab==='market'?'暂时没有匹配的已公开技能。':'还没有手工技能。可以新建方法，或导入已核对的数据包。'));for(const r of records)list.append(drawCard(r));syncControls();}
  async function loadPage(more=false){
    if(disposed)return;const query=new URLSearchParams({scope:tab==='market'?'global':scope.value,query:search.value,limit:'10',...(projectId?{projectId}:{}),...(more&&nextCursor!=null?{cursor:String(nextCursor)}:{})});
    const p=await request(endpoint+'?'+query);if(disposed)return;workspace=p.workspace;records=more?[...records,...p.records]:p.records;nextCursor=p.nextCursor;
    const remote=records.find(r=>r.familyId===editorBase?.familyId);if(dirty&&remote&&remote.familyRevision!==editorBase.familyRevision){conflict=true;notice.textContent='远端技能已有更新，本地草稿保留。请载入最新版本后再编辑。';}draw();
    if(selectedManual&&selectedId){try{const selected=await request(scoped(endpoint+'/version?skillId='+encodeURIComponent(selectedId)));if(selected.record.status!=='active'){selectedId='';selectedManual=false;onClear?.();}}catch(e){if([403,404].includes(e.status)){selectedId='';selectedManual=false;onClear?.();}}}
    await loadSubmissions();reviewBox.hidden=!canReview;if(canReview)await loadReviews();
  }
  async function loadSubmissions(cursor=0){
    const page=await request(scoped(endpoint+'/submissions?cursor='+cursor));if(disposed)return;if(!cursor)submissionsList.replaceChildren();
    for(const s of page.records){const row=node('div',null,'agent-skill-controls');row.append(node('span',({pending:'待审核',approved:'已公开',rejected:'已拒绝',withdrawn:'已撤回'}[s.status]||s.status)+' · '+s.sourceSha256.slice(0,10)),node('span',s.note||''));appendPublicationCheck(row,s);if(s.status==='pending')row.append(makeButton('撤回送审',()=>void perform(async()=>{const r=await request(scoped(endpoint+'/version?skillId='+encodeURIComponent(s.sourceSkillId)));await mutate({action:'withdraw',submissionId:s.id,expectedRevision:r.family.revision});})));submissionsList.append(row);}
    if(page.nextCursor!=null){const more=makeButton('加载更多送审记录',()=>void perform(async()=>{await loadSubmissions(page.nextCursor);more.remove();}));submissionsList.append(more);}
  }
  function appendPublicationCheck(container,submission){
    const saved=submission.compliance,box=node('section',null,'agent-studio-compliance');box.setAttribute('aria-label','技能公开检查');
    if(!saved){if(submission.status==='pending')box.append(node('p','这份旧申请缺少当前检查记录，请退回后重新送审。'));else return;}
    else{
      const check=saved.currentCheck||saved.check,approved=!saved.stale&&saved.review?.decision==='approve'&&saved.review.checkId===check.checkId;
      box.append(node('strong',approved?'本快照已通过人工审核':({allow:'规则检查通过',review:'需要人工审核',deny:'当前检查不允许公开'}[check.decision]||'检查结果待核对')),node('p','来源：规则检查；人工审核另行记录。'));
      if(saved.stale)box.append(node('p','内容、规则或权限已变化，旧检查已失效；请退回后重新送审。'));
      for(const finding of check.findings){const message=approved&&finding.code==='HUMAN_REVIEW_REQUIRED'?'送审时要求人工审核；本快照已完成该项核对。':finding.message;box.append(node('p',finding.code+' · '+finding.location+' · '+message));}
      if(saved.review)box.append(node('p','人工审核：'+(saved.review.decision==='approve'?'通过':'退回')+' · '+saved.review.note));
    }
    container.append(box);
  }
  const generationReviewKey=draftStorageKey?draftStorageKey+':generation-review':null;let generationReviewPending=null;
  if(generationReviewKey)try{generationReviewPending=JSON.parse(sessionStorage.getItem(generationReviewKey)||'null');}catch{/* Server receipts remain authoritative. */}
  const clearGenerationReview=()=>{sessionStorage.removeItem(generationReviewKey);generationReviewPending=null;};
  function drawGenerationRecovery(){
    if(!generationReviewPending)return;const b=makeButton('查询原图片来源审核操作',()=>void perform(async()=>{const value=await request('/api/mandrama/generation-checks/operations/'+encodeURIComponent(generationReviewPending.operationId));if(value.receipt?.operationId!==generationReviewPending.operationId)throw Error('原图片审核回执尚未确认');clearGenerationReview();await loadPage();notice.textContent='已读回原图片审核收据，未重复提交。';}));reviewBox.prepend(b);
  }
  async function generationReview(item,decision,note){
    if(generationReviewPending)throw Error('请先查询原图片来源审核操作，不会重新提交。');
    if(!generationReviewKey)throw Error('当前工作区无法保存恢复编号，未提交审核。');
    const marker={operationId:crypto.randomUUID(),checkId:item.id};sessionStorage.setItem(generationReviewKey,JSON.stringify(marker));generationReviewPending=marker;
    try{const value=await request('/api/mandrama/generation-checks/'+item.id+'/commands',{method:'POST',body:JSON.stringify({action:'review',inputSha256:item.check.inputSha256,operationId:marker.operationId,decision,note})});if(value.receipt?.operationId!==marker.operationId)throw Error('原图片审核回执尚未确认');clearGenerationReview();}
    catch(error){if(error.status>=400&&error.status<500)clearGenerationReview();else drawGenerationRecovery();throw error;}
    await loadPage();notice.textContent='来源审核已保存；生成和费用确认仍由原账号进行。';
  }
  async function loadReviews(cursor=0){
    const page=await request('/api/agent/admin/skills/studio?cursor='+cursor);if(disposed)return;if(!cursor)reviewBox.replaceChildren(node('h4','公开技能审核'));
    for(const s of page.records){const card=node('article',null,'agent-skill-card');card.dataset.submissionId=s.id;card.append(node('strong',s.source.definition.name+' · '+s.status),node('p',s.source.definition.instructions),node('p','工具：'+s.source.definition.allowedTools.join('、')),node('p','公开署名：'+s.authorName));appendPublicationCheck(card,s);const note=node('textarea');note.setAttribute('aria-label','审核意见');note.maxLength=1000;note.placeholder='核对来源、公开授权与方法内容后填写意见';card.append(note);
      for(const [approved,text] of [[true,'批准公开'],[false,'拒绝公开']]){const b=makeButton(text,()=>void perform(async()=>{if(!note.value.trim())throw Error('请填写审核意见。');await mutate({submissionId:s.id,sourceSha256:s.sourceSha256,approve:approved,note:note.value.trim()},'/api/agent/admin/skills/studio/review');}));b.disabled=s.status!=='pending'||approved&&(!s.compliance||s.compliance.stale||s.compliance.currentCheck?.decision==='deny');card.append(b);}reviewBox.append(card);
    }
    if(page.nextCursor!=null){const more=makeButton('加载更多审核',()=>void perform(async()=>{await loadReviews(page.nextCursor);more.remove();}));reviewBox.append(more);}
    const generation=await request('/api/mandrama/generation-checks');reviewBox.append(node('h4','图片来源审核'));drawGenerationRecovery();
    for(const item of generation.items){
      const card=node('article',null,'agent-skill-card');card.dataset.generationCheckId=item.id;
      card.append(node('strong',item.content.request.prompt),node('p','来源声明：'+JSON.stringify(item.content.request.rightsDeclaration)),node('p','声明和参考仅供核对，不代表自动取得使用许可。'));
      const allowed=item.state==='approved'&&!item.stale,box=node('section',null,'agent-studio-compliance');box.setAttribute('aria-label','图片来源审核检查');box.append(node('strong',allowed?'本次来源已通过人工审核':item.currentCheck.decision==='deny'?'当前来源不可生成':'本次来源需要人工审核'));
      for(const finding of item.currentCheck.findings)box.append(node('p',finding.code+' · '+finding.location+' · '+finding.message));if(item.stale)box.append(node('p','内容、规则或权限已变化，旧检查已失效；只能拒绝或由原账号重新估价。'));card.append(box);
      const refs=[...item.content.references,...(item.content.request.maskEdit?[item.content.request.maskEdit.source]:[])];
      if(!item.stale&&item.currentCheck.decision!=='deny')for(const [index,ref]of refs.entries()){const image=node('img');image.src='/api/mandrama/generation-checks/'+encodeURIComponent(item.id)+'/references/'+index;image.alt='已送审参考图 '+(index+1);image.style.maxWidth='240px';image.style.maxHeight='180px';card.append(node('p','参考版本 '+ref.assetVersionId+' · SHA '+ref.sha256),image);}
      const note=node('textarea');note.setAttribute('aria-label','图片来源审核意见');note.maxLength=1000;card.append(note);
      for(const [decision,label]of [['approve','通过本次来源审核'],['reject','拒绝本次来源审核']]){const b=makeButton(label,()=>void perform(()=>generationReview(item,decision,note.value)));b.disabled=Boolean(generationReviewPending)||item.state!=='submitted'||decision==='approve'&&(item.stale||item.currentCheck.decision==='deny');card.append(b);}reviewBox.append(card);
    }
  }
  fillEditor(null);
  if(draftStorageKey)try{const saved=JSON.parse(window.sessionStorage.getItem(draftStorageKey)||'null');if(saved?.definition){const r={definition:saved.definition,scope:saved.editorBase?.scope||'private',...(saved.editorBase?{id:saved.editorBase.skillId,familyId:saved.editorBase.familyId,familyRevision:saved.editorBase.familyRevision}:{})};fillEditor(r);editorBase=saved.editorBase;fields.skillKey.disabled=Boolean(editorBase);visibility.disabled=Boolean(editorBase);if(typeof saved.rawExamples==='string')fields.examples.value=saved.rawExamples;dirty=saved.dirty===true;pending=saved.pending||null;pendingEndpoint=saved.pendingEndpoint||endpoint;editor.open=dirty||Boolean(pending);}}catch{/* Invalid or unavailable browser draft data is not authoritative. */}
  initializing=false;
  return {async load(payload){canReview=payload?.policy?.canPublish===true;await legacy.load(payload);await loadPage();if(pending)try{await checkPending();}catch{notice.textContent='原操作尚未确认，可继续读取收据。';}},destroy(){persist();disposed=true;legacy.destroy();}};
}

function setAgentUiText(node,key){node.textContent=key;window.HmmI18n?.bindText(node,key);}
function uiElement(tag,className,key){const node=element(tag,className,key);window.HmmI18n?.bindText(node,key);return node;}

function uiButton(className,key,onClick){const node=button(className,key,onClick);window.HmmI18n?.bindText(node,key);return node;}
