export function resultRequestPath(id, localId = "") {
  const query = new URLSearchParams({ id: String(id || "") });
  if (localId) query.set("localId", String(localId));
  return `/api/result?${query.toString()}`;
}

export function resolveResultHistoryLocalId(records, taskId, requestedLocalId = "") {
  if (requestedLocalId) return String(requestedLocalId);
  const match = (Array.isArray(records) ? records : []).find((record) => record?.id === taskId);
  return String(match?.localId || "");
}

export function historyVisualSignature(record = {}) {
  return JSON.stringify(flattenHistoryRecords(record).map((item) => ({
    localId: item.localId || "",
    id: item.id || "",
    status: item.status || "",
    progress: Number.isFinite(item.progress) ? item.progress : null,
    url: item.url || "",
    previewUrl: item.previewUrl || "",
    thumbnailUrl: item.thumbnailUrl || "",
    referenceThumb: item.referenceThumb || item.payload?.images?.[0] || "",
    references: item.payload?.images || [],
    referenceThumbnails: item.payload?.referenceThumbnails || [],
    referenceCount: item.referenceCount ?? null,
    prompt: item.payload?.prompt || "",
    model: item.payload?.model || "",
    ratio: item.payload?.ratio || item.payload?.aspectRatio || "",
    resolution: item.payload?.resolution || item.payload?.imageSize || "",
    outputSize: item.outputSize || item.raw?.outputSize || "",
    archiveStatus: item.archiveStatus || "",
    archiveError: item.archiveError || "",
    error: item.error || ""
  })));
}

export function archiveStatusText(record = {}) {
  if (!record?.url) return "";
  if (record.archiveStatus === "archiving") return "预览已就绪，原图归档中";
  if (record.archiveStatus === "archive-failed") return "预览已就绪，原图归档重试中";
  if (record.archiveStatus === "archived") return "原图已归档";
  if (record.archiveStatus === "local-only") return "原图已保存到本机";
  return "";
}

export function viewerImageCandidates(previewUrl, originalUrl, displayUrl = (value) => value) {
  return fastImageCandidates([originalUrl, previewUrl], displayUrl);
}

export function referenceViewerImageCandidates(originalUrl, previewUrl, displayUrl = (value) => value) {
  return uniqueStrings([
    ...fastImageCandidates([originalUrl], displayUrl),
    ...fastImageCandidates([previewUrl], displayUrl)
  ]);
}

export function fastImageCandidates(logicalUrls, displayUrl = (value) => value) {
  const candidates = [];
  for (const url of uniqueStrings(logicalUrls)) {
    if (/^https?:\/\//i.test(url)) candidates.push(url);
    candidates.push(displayUrl(url));
    const fallback = storedImageFallbackUrl(url);
    if (fallback) candidates.push(fallback);
  }
  return uniqueStrings(candidates);
}

export function isDirectDisplayImageUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:"
      && url.hostname === "img.xiaoyue.art"
      && url.pathname.startsWith("/grsai-image-studio/");
  } catch {
    return false;
  }
}

export function historyImageFallbackUrls(record = {}) {
  const urls = [];
  if (record.storedThumbnail) urls.push(storedImagePath("/api/stored-thumbnail", record.storedThumbnail, true));
  if (record.storedPreview) urls.push(storedImagePath("/api/stored-preview", record.storedPreview, true));

  for (const value of [record.thumbnailUrl, record.previewUrl]) {
    const fallback = storedImageFallbackUrl(value);
    if (fallback) urls.push(fallback);
  }
  return uniqueStrings(urls);
}

export function storedImageFallbackUrl(value, { download = false } = {}) {
  if (!value || typeof value !== "string" || value.startsWith("data:")) return "";
  const stored = storedEndpointAndFile(value);
  if (!stored) return "";
  return storedImagePath(stored.endpoint, stored.file, true, download);
}

function storedImagePath(pathname, file, fallback = false, download = false) {
  const query = new URLSearchParams({ file: String(file) });
  if (fallback) query.set("fallback", "1");
  if (download) query.set("download", "1");
  return `${pathname}?${query.toString()}`;
}

function storedEndpointAndFile(value) {
  try {
    const url = new URL(value, "http://local");
    const storedEndpoints = new Set([
      "/api/stored-image",
      "/api/stored-thumbnail",
      "/api/stored-preview",
      "/api/stored-reference",
      "/api/stored-reference-preview",
      "/api/stored-chat-image",
      "/api/stored-chat-thumbnail"
    ]);
    if (storedEndpoints.has(url.pathname)) {
      const file = url.searchParams.get("file");
      return file ? { endpoint: url.pathname, file } : null;
    }
    if (!isDirectDisplayImageUrl(value)) return null;
    const match = url.pathname.match(/^\/grsai-image-studio\/(images|previews|thumbnails|references|chat-images|chat-thumbnails)\/([^/]+)$/);
    if (!match) return null;
    const endpoint = {
      images: "/api/stored-image",
      previews: "/api/stored-preview",
      thumbnails: "/api/stored-thumbnail",
      references: "/api/stored-reference",
      "chat-images": "/api/stored-chat-image",
      "chat-thumbnails": "/api/stored-chat-thumbnail"
    }[match[1]];
    return { endpoint, file: decodeURIComponent(match[2]) };
  } catch {
    return null;
  }
}

function flattenHistoryRecords(record = {}) {
  const children = Array.isArray(record?.batchItems) ? record.batchItems : [];
  if (!children.length) return [record];
  return children.flatMap(flattenHistoryRecords);
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim()))];
}
