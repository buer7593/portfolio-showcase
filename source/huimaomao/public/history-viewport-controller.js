export const HISTORY_INITIAL_RENDER_COUNT = 20;

export function historyViewportWindow({ itemCount = 0, firstVisible, visibleCount = 0, neighbourCount = 6 } = {}) {
  const count = Math.max(0, Math.floor(Number(itemCount) || 0));
  if (!Number.isFinite(Number(firstVisible))) return { start: 0, end: Math.min(count, HISTORY_INITIAL_RENDER_COUNT) };
  const first = Math.max(0, Math.floor(Number(firstVisible) || 0));
  const visible = Math.max(1, Math.floor(Number(visibleCount) || 1));
  const neighbours = Math.max(0, Math.floor(Number(neighbourCount) || 0));
  return { start: Math.max(0, first - neighbours), end: Math.min(count, first + visible + neighbours) };
}

export function historyNavigationWindow(records = [], localId = "", limit = HISTORY_INITIAL_RENDER_COUNT) {
  const size = Math.max(1, Number(limit) || HISTORY_INITIAL_RENDER_COUNT);
  const index = records.findIndex((record) => record.localId === localId
    || record.batchItems?.some((item) => item.localId === localId));
  const start = index < 0 ? Math.max(0, records.length - size)
    : Math.max(0, Math.min(index - Math.floor(size / 2), records.length - size));
  return { start, end: Math.min(records.length, start + size), targetId: index < 0 ? "" : records[index].localId };
}
