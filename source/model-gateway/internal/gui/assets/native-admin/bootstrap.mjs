import { mountAdmin } from "./admin.mjs";

const root = document.getElementById("app");
let disposed = false;
let cleanup = null;
window.addEventListener("pagehide", () => {
  disposed = true;
  cleanup?.();
  cleanup = null;
}, { once: true });

try {
  const application = await mountAdmin(root);
  cleanup = typeof application === "function" ? application : () => application?.dispose?.();
  if (disposed) {
    cleanup();
    cleanup = null;
  }
} catch {
  if (!disposed && root) {
    const heading = document.createElement("h1");
    heading.textContent = "管理页面未能启动";
    const message = document.createElement("p");
    message.textContent = "请检查管理服务和登录状态后重新打开页面。未自动重试任何变更。";
    root.replaceChildren(heading, message);
  }
}
