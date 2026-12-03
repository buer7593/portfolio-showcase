function text(value) {
  return String(value || "").trim();
}

function unique(values) {
  return [...new Set(values.map(text).filter(Boolean))];
}

export function isOriginalImageUrl(value) {
  const source = text(value);
  if (!source) return false;
  try {
    const url = new URL(source, "https://local.invalid");
    if (url.searchParams.get("variant") === "original") return true;
    return /\/(?:original|originals|source|sources)\//i.test(url.pathname);
  } catch {
    return /(?:[?&]variant=original(?:&|$)|\/(?:original|originals|source|sources)\/)/i.test(source);
  }
}

export function listImageUrls(record = {}) {
  const originalUrls = new Set(originalImageUrls(record));
  return unique([record.thumbnailUrl]).filter((candidate) => (
    !originalUrls.has(candidate) && !isOriginalImageUrl(candidate)
  ));
}

export function originalImageUrls(record = {}, options = {}) {
  return unique([
    options.originalEndpoint,
    record.originalUrl,
    record.referenceUrl,
    record.sourceUrl,
    record.url
  ]);
}

export function viewerImageRequest(record = {}, options = {}) {
  const displayUrl = typeof options.displayUrl === "function" ? options.displayUrl : (value) => value;
  const originals = originalImageUrls(record, options);
  const originalSet = new Set(originals);
  const thumbnails = unique([record.thumbnailUrl, options.fallbackThumbnailUrl]).filter((url) => (
    !originalSet.has(url) && !isOriginalImageUrl(url)
  ));
  const previews = unique([
    record.previewUrl,
    options.previewEndpoint,
    options.fallbackPreviewUrl
  ]).filter((url) => !originalSet.has(url) && !thumbnails.includes(url));
  return {
    thumbnail: displayImageCandidates(thumbnails, displayUrl),
    preview: displayImageCandidates(previews, displayUrl),
    original: displayImageCandidates(originals, displayUrl)
  };
}

export function viewerImageUrls(record = {}, options = {}) {
  const request = viewerImageRequest(record, options);
  return unique([...request.thumbnail, ...request.preview, ...request.original]);
}

export function displayImageCandidates(urls, displayUrl = (value) => value) {
  const candidates = [];
  for (const source of unique(Array.isArray(urls) ? urls : [urls])) {
    if (/^https?:\/\//i.test(source)) candidates.push(source);
    candidates.push(text(displayUrl(source)));
  }
  return unique(candidates);
}
