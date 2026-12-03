import { createHomeProjectLauncher, resolveHomeCreationTarget, mountCreativeWorkbench } from "/creative-canvas/workbench.js?v=20261202-unified-canvas";

export { createHomeProjectLauncher };
export { resolveHomeCreationTarget };

export function chooseHomeCreationTarget() {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'hm-delete-dialog';
    dialog.setAttribute('aria-label', '选择创作方向');
    const title = document.createElement('h2'); title.textContent = '这次想从哪里开始？';
    const description = document.createElement('p'); description.textContent = '写故事、剧本或大纲可以从编剧工作台开始。图片和视频创作可进入项目画布，保留当前输入和参考素材。';
    const actions = document.createElement('div');
    for (const [value, label] of [['cancel', '取消'], ['script', '先写剧本'], ['canvas', '进入画布']]) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
      button.onclick = () => dialog.close(value); actions.append(button);
    }
    dialog.append(title, description, actions);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close('cancel');
    });
    dialog.addEventListener('close', () => { const value = dialog.returnValue; dialog.remove(); resolve(['script', 'canvas'].includes(value) ? value : null); }, { once: true });
    document.body.append(dialog); dialog.showModal();
  });
}

export function mountCreativeWorkspace(container, options = {}) {
  if (!container) return null;
  for (const href of ["/creative-workspace.css?v=20261130-home-draft-review-v1"]) {
    // The host owns stylesheet order. A cache version must not append a second
    // copy after its theme and silently override the shared component states.
    const loaded = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .some(link => new URL(link.href, document.baseURI).pathname === new URL(href, document.baseURI).pathname);
    if (!loaded) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      document.head.append(link);
    }
  }
  const embedded = options.embedded ?? options.mainSite ?? Boolean(container.closest(".content-shell"));
  const workbench = mountCreativeWorkbench(container, { ...options, embedded });
  if (!embedded) return workbench;

  // The host owns its sidebar and topbar; size only this view's remaining space.
  container.classList.add("cw-main-site-host");
  let frame = 0;
  const measure = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!container.isConnected || !container.getClientRects().length) return;
      const top = Math.max(0, container.getBoundingClientRect().top);
      const topbarBottom = topbar?.getBoundingClientRect().bottom || 0;
      const inset = Math.max(0, Math.ceil(topbarBottom - top + (topbarBottom > top ? 14 : 0)));
      container.style.setProperty("--cw-host-inset-top", `${inset}px`);
      const height = Math.max(240, Math.floor((window.visualViewport?.height || window.innerHeight) - top - inset));
      const value = `${height}px`;
      if (container.style.getPropertyValue("--cw-host-height") !== value) container.style.setProperty("--cw-host-height", value);
    });
  };
  const resizeObserver = new ResizeObserver(measure);
  resizeObserver.observe(container);
  const topbar = container.closest(".content-shell")?.querySelector(".topbar");
  if (topbar) resizeObserver.observe(topbar);
  const visibilityObserver = new MutationObserver(measure);
  visibilityObserver.observe(container, { attributes: true, attributeFilter: ["class", "hidden"] });
  window.addEventListener("resize", measure);
  window.visualViewport?.addEventListener("resize", measure);
  measure();
  return {
    ...workbench,
    destroy() {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      container.style.removeProperty("--cw-host-height");
      container.style.removeProperty("--cw-host-inset-top");
      container.classList.remove("cw-main-site-host");
      workbench.destroy();
    }
  };
}

// Shared confirmation stays in the page and never blocks the browser UI.
export function confirmProjectDeletion(project) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'hm-delete-dialog';
    dialog.setAttribute('aria-label', '删除项目确认');
    const title = document.createElement('h2'); title.textContent = '删除项目？';
    const description = document.createElement('p'); description.textContent = '“' + (project.title || '未命名项目') + '”将从项目列表移除，已有素材保留。';
    const actions = document.createElement('div');
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = '取消';
    const confirm = document.createElement('button'); confirm.type = 'button'; confirm.textContent = '确认删除'; confirm.className = 'is-danger';
    cancel.onclick = () => dialog.close('cancel'); confirm.onclick = () => dialog.close('delete');
    actions.append(cancel, confirm); dialog.append(title, description, actions);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close('cancel');
    });
    dialog.addEventListener('close', () => { const accepted = dialog.returnValue === 'delete'; dialog.remove(); resolve(accepted); }, {once:true});
    document.body.append(dialog); dialog.showModal(); cancel.focus();
  });
}
