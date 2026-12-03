const defaultSchedule = (callback) => {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(callback, { timeout: 250 });
    return;
  }
  setTimeout(callback, 0);
};

async function settleNamed(loaders, onError, phase) {
  const entries = Object.entries(loaders || {});
  const settled = await Promise.all(entries.map(async ([name, load]) => {
    try {
      return [name, await load()];
    } catch (error) {
      onError?.(name, error, phase);
      return [name, undefined];
    }
  }));
  return Object.fromEntries(settled.filter(([, value]) => value !== undefined));
}
export async function runProgressiveLoad(options = {}) {
  const schedule = options.schedule || defaultSchedule;
  options.onBusyChange?.(true);

  const critical = await settleNamed(options.critical, options.onError, "critical");
  options.onCritical?.(critical);
  options.onBusyChange?.(false);

  const deferred = await new Promise((resolve) => {
    schedule(async () => {
      const results = await settleNamed(options.deferred, options.onError, "deferred");
      for (const [name, value] of Object.entries(results)) {
        options.onDeferred?.(name, value);
      }
      resolve(results);
    });
  });

  return { critical, deferred };
}
