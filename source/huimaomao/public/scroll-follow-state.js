export function chatMessageListSignature(messages = []) {
  return JSON.stringify((Array.isArray(messages) ? messages : []).map((message) => ({
    id: message?.id || "",
    createdAt: message?.createdAt || "",
    name: message?.name || "",
    text: message?.text || "",
    image: message?.image || "",
    imageOriginalUrl: message?.imageOriginalUrl || "",
    imageThumbnailUrl: message?.imageThumbnailUrl || "",
    imageArchivedAt: message?.imageArchivedAt || ""
  })));
}

export function scrollDistanceFromLatest({ scrollHeight = 0, scrollTop = 0, clientHeight = 0 } = {}) {
  return Math.max(0, Number(scrollHeight || 0) - Number(scrollTop || 0) - Number(clientHeight || 0));
}

export function isScrollNearLatest(metrics = {}, threshold = 96) {
  return scrollDistanceFromLatest(metrics) <= Math.max(0, Number(threshold || 0));
}

export function mergeHistoryRenderOptions(previous = {}, next = {}) {
  const scrollToBottom = Boolean(previous.scrollToBottom || next.scrollToBottom);
  return {
    ...previous,
    ...next,
    scrollToBottom,
    restoreListScroll: !scrollToBottom && Boolean(previous.restoreListScroll || next.restoreListScroll),
    listScrollTop: Number.isFinite(previous.listScrollTop)
      ? previous.listScrollTop
      : next.listScrollTop
  };
}
