function createOriginalDownloadPriority(options = {}) {
  const idleMs = Math.max(0, Number(options.idleMs ?? 3000));
  const states = new Map();

  function beginDownload(file) {
    const key = String(file || "");
    if (!key) return () => {};
    const state = stateFor(key);
    clearCleanupTimer(state);
    state.activeDownloads += 1;
    state.lastDownloadAt = Date.now();
    state.archiveController?.abort(downloadPriorityAbortError());

    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      state.activeDownloads = Math.max(0, state.activeDownloads - 1);
      state.lastDownloadAt = Date.now();
      scheduleCleanup(key, state);
    };
  }

  async function runArchive(file, operation) {
    const key = String(file || "");
    if (!key) throw new Error("Archive priority requires a file name");
    await waitForIdle(key);
    const state = stateFor(key);
    clearCleanupTimer(state);
    const controller = new AbortController();
    state.archiveController = controller;
    if (downloadIsPreferred(state)) controller.abort(downloadPriorityAbortError());
    try {
      return await operation({ signal: controller.signal });
    } finally {
      if (state.archiveController === controller) state.archiveController = null;
      scheduleCleanup(key, state);
    }
  }

  async function waitForIdle(file) {
    while (true) {
      const state = states.get(file);
      if (!state) return;
      const idleFor = Date.now() - state.lastDownloadAt;
      if (state.activeDownloads === 0 && idleFor >= idleMs) return;
      const remaining = state.activeDownloads > 0 ? 100 : Math.max(1, idleMs - idleFor);
      await delay(Math.min(remaining, 100));
    }
  }

  function stateFor(file) {
    let state = states.get(file);
    if (!state) {
      state = {
        activeDownloads: 0,
        lastDownloadAt: 0,
        archiveController: null,
        cleanupTimer: null
      };
      states.set(file, state);
    }
    return state;
  }

  function downloadIsPreferred(state) {
    return state.activeDownloads > 0 || Date.now() - state.lastDownloadAt < idleMs;
  }

  function scheduleCleanup(file, state) {
    clearCleanupTimer(state);
    if (state.activeDownloads > 0 || state.archiveController) return;
    const remaining = Math.max(0, idleMs - (Date.now() - state.lastDownloadAt));
    state.cleanupTimer = setTimeout(() => {
      if (state.activeDownloads === 0 && !state.archiveController) states.delete(file);
    }, remaining + 1);
    state.cleanupTimer.unref?.();
  }

  function clearCleanupTimer(state) {
    if (!state.cleanupTimer) return;
    clearTimeout(state.cleanupTimer);
    state.cleanupTimer = null;
  }

  return Object.freeze({ beginDownload, runArchive });
}

function downloadPriorityAbortError() {
  const error = new Error("Original download has priority over COS archive upload");
  error.name = "DownloadPriorityAbortError";
  error.code = "DOWNLOAD_PRIORITY";
  return error;
}

function isDownloadPriorityAbortError(error) {
  return error?.name === "DownloadPriorityAbortError" || error?.code === "DOWNLOAD_PRIORITY";
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export {
  createOriginalDownloadPriority,
  downloadPriorityAbortError,
  isDownloadPriorityAbortError
};
