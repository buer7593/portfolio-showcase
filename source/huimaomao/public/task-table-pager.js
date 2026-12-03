const defaultFrameSchedule = (callback) => {
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(callback);
    return;
  }
  setTimeout(callback, 0);
};

export function createTaskTablePager(tasks = [], options = {}) {
  const pageSize = Math.max(1, Number(options.pageSize || 50));
  const isHistory = options.isHistory || (() => false);
  const unfinished = tasks.filter((task) => !isHistory(task));
  const allHistory = tasks.filter(isHistory);
  let page = 1;

  return {
    nextHistoryPage() {
      const totalPages = Math.max(1, Math.ceil(allHistory.length / pageSize));
      page = Math.min(page + 1, totalPages);
      return this.snapshot();
    },
    snapshot() {
      const visibleCount = page * pageSize;
      return {
        unfinished,
        history: allHistory.slice(0, visibleCount),
        historyTotal: allHistory.length,
        historyPage: page,
        historyPageSize: pageSize,
        hasMoreHistory: visibleCount < allHistory.length
      };
    }
  };
}

export function appendItemsInFrames(items = [], options = {}) {
  const batchSize = Math.max(1, Number(options.batchSize || 20));
  const schedule = options.schedule || defaultFrameSchedule;
  let offset = 0;

  return new Promise((resolve) => {
    const appendNext = () => {
      const batch = items.slice(offset, offset + batchSize);
      offset += batch.length;
      if (batch.length) options.append?.(batch);
      if (offset >= items.length) {
        resolve();
        return;
      }
      schedule(appendNext);
    };
    schedule(appendNext);
  });
}
