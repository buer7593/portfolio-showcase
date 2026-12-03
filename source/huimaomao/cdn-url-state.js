const CDN_CATEGORIES = new Set([
  "images",
  "previews",
  "thumbnails",
  "references",
  "chat-images",
  "chat-thumbnails",
  "asset-media",
  "asset-previews",
  "inspiration-archive"
]);

export function normalizeCdnBaseUrl(value = "") {
  return String(value || "").trim().replace(/\/+$/, "");
}

export function cdnUrlForStoredFile({
  baseUrl = "",
  category = "",
  file = "",
  cosKey = "",
  signUrl = null
} = {}) {
  const base = normalizeCdnBaseUrl(baseUrl);
  const safeCategory = String(category || "").trim().replace(/^\/+|\/+$/g, "");
  if (!base || !CDN_CATEGORIES.has(safeCategory)) return "";

  const key = String(cosKey || "").trim();
  const suffix = key
    ? key.split("/").slice(-2).join("/")
    : `${safeCategory}/${encodeURIComponent(String(file || "").split(/[\\/]/).pop() || "")}`;
  if (!suffix || suffix.endsWith("/")) return "";
  const url = `${base}/${suffix}`;
  return typeof signUrl === "function" ? signUrl(url) : url;
}

export function rewriteDisplayImageUrlsForCdn({ baseUrl = "", record = {}, signUrl = null } = {}) {
  const base = normalizeCdnBaseUrl(baseUrl);
  if (!base || !record || typeof record !== "object") return record;

  const next = { ...record };
  const preview = (next.cosPreviewKey || !next.archiveStatus) ? cdnUrlForStoredFile({
    baseUrl: base,
    category: "previews",
    file: next.storedPreview || fileFromStoredUrl(next.previewUrl),
    cosKey: next.cosPreviewKey,
    signUrl
  }) : "";
  const thumbnail = (next.cosThumbnailKey || !next.archiveStatus) ? cdnUrlForStoredFile({
    baseUrl: base,
    category: "thumbnails",
    file: next.storedThumbnail || fileFromStoredUrl(next.thumbnailUrl),
    cosKey: next.cosThumbnailKey,
    signUrl
  }) : "";
  if (preview) next.previewUrl = preview;
  if (thumbnail) next.thumbnailUrl = thumbnail;
  return next;
}

export function rewriteChatMessageImageUrlsForCdn({ baseUrl = "", message = {}, signUrl = null } = {}) {
  const base = normalizeCdnBaseUrl(baseUrl);
  if (!base || !message || typeof message !== "object") return message;
  const next = { ...message };
  const file = next.imageThumbnailFile || next.imageThumbnail || fileFromStoredUrl(next.imageThumbnailUrl);
  const thumbnail = cdnUrlForStoredFile({
    baseUrl: base,
    category: "chat-thumbnails",
    file,
    signUrl
  });
  if (thumbnail) {
    next.imageThumbnailUrl = thumbnail;
    if (next.image?.startsWith?.("/api/stored-chat-thumbnail?")) next.image = thumbnail;
  }
  return next;
}

function fileFromStoredUrl(value = "") {
  if (!value || typeof value !== "string") return "";
  try {
    return new URL(value, "http://local").searchParams.get("file") || "";
  } catch {
    return "";
  }
}
