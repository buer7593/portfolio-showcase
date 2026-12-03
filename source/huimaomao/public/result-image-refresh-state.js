export function createResultImageRefreshTracker(options = {}) {
  const maxAttempts = Math.max(0, Number(options.maxAttempts ?? 1));
  const attempts = new Map();
  const failed = new Set();
  const refreshing = new Set();

  const keyFor = (localId) => String(localId || "");

  return {
    canAutoRefresh(localId) {
      const key = keyFor(localId);
      if (!key || refreshing.has(key) || failed.has(key)) return false;
      return (attempts.get(key) || 0) < maxAttempts;
    },
    isFailed(localId) {
      return failed.has(keyFor(localId));
    },
    isRefreshing(localId) {
      return refreshing.has(keyFor(localId));
    },
    markAutoRefreshStarted(localId) {
      const key = keyFor(localId);
      if (!key) return;
      attempts.set(key, (attempts.get(key) || 0) + 1);
      failed.delete(key);
      refreshing.add(key);
    },
    markAutoRefreshFailed(localId) {
      const key = keyFor(localId);
      if (!key) return;
      refreshing.delete(key);
      failed.add(key);
    },
    reset(localId) {
      const key = keyFor(localId);
      if (!key) return;
      attempts.delete(key);
      failed.delete(key);
      refreshing.delete(key);
    }
  };
}

// Each rendering tries a finite list of media URLs. No task polling or generation.
// Manual retry starts a new finite attempt and works even when the URL is unchanged.
export function attachHistoryMediaRetry(image, {
  candidates = [], retryUrl = (url) => url, onLoad = () => {}, onError = () => {},
  timeoutMs = 15000, schedule = setTimeout, cancel = clearTimeout
} = {}) {
  const sources = [...new Set(candidates.filter(Boolean))];
  let current = sources;
  let index = 0;
  let timer = null;
  let observer = null;
  let finished = false;
  const clear = () => { if (timer !== null) cancel(timer); timer = null; };
  const load = () => {
    clear();
    if (observer) { observer.disconnect(); observer = null; }
    if (index >= current.length) {
      finished = true;
      image.removeAttribute("src");
      onError();
      return;
    }
    image.src = current[index];
    // Arm the bounded fallback when lazy media actually approaches the viewport.
    // Offscreen lazy images must not consume their retries before a request starts.
    if (image.loading === "lazy" && typeof globalThis.IntersectionObserver === "function") {
      const watched = new IntersectionObserver((entries) => {
        if (finished || observer !== watched || !entries.some((entry) => entry.isIntersecting)) return;
        watched.disconnect(); observer = null;
        if (!finished) timer = schedule(() => advance(), timeoutMs);
      }, { rootMargin: "200px" });
      observer = watched;
      watched.observe(image);
    } else if (image.loading !== "lazy") timer = schedule(() => advance(), timeoutMs);
  };
  const advance = () => {
    if (finished) return;
    index += 1;
    load();
  };
  const loaded = () => {
    if (finished) return;
    clear();
    if (observer) { observer.disconnect(); observer = null; }
    finished = true;
    onLoad();
  };
  image.addEventListener("load", loaded);
  image.addEventListener("error", advance);
  const retry = () => {
    clear();
    finished = false;
    index = 0;
    current = [...new Set(sources.map((source) => retryUrl(source) || source))];
    load();
  };
  load();
  return { retry, destroy() { finished = true; clear(); observer?.disconnect(); image.removeEventListener("load", loaded); image.removeEventListener("error", advance); } };
}
