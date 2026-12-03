export const HM_TERMS = Object.freeze({
  home: "首页",
  assetLibrary: "资产库",
  generation: "AI 生成",
  projectLibrary: "项目库",
  mandrama: "漫剧制作",
  agent: "智能体",
  approval: "人工确认",
  cost: "费用",
  failureReceipt: "失败回执",
  delivery: "交付",
  acceptance: "验收"
});

export const HM_UI_STATES = Object.freeze([
  "idle",
  "loading",
  "ready",
  "empty",
  "error",
  "blocked"
]);

const UI_STATE_SET = new Set(HM_UI_STATES);

const STATUS_LABELS = Object.freeze({
  idle: "等待操作",
  loading: "正在加载",
  ready: "已就绪",
  empty: "暂无内容",
  error: "发生错误",
  blocked: "暂时无法继续"
});

export function normalizeHmUiState(value) {
  const state = String(value || "").trim().toLowerCase();
  return UI_STATE_SET.has(state) ? state : "blocked";
}

export function hmStatusLabel(value) {
  return STATUS_LABELS[normalizeHmUiState(value)];
}

export function hmComponentState(value) {
  const state = normalizeHmUiState(value);
  return {
    state,
    ariaBusy: state === "loading" ? "true" : "false",
    disabled: ["loading", "blocked"].includes(state)
  };
}
