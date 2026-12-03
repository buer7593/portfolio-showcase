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
  const originals = new Set(unique([
    record.originalUrl,
    record.referenceUrl,
    record.sourceUrl,
    record.url
  ]));
  return unique([record.thumbnailUrl, record.previewUrl]).filter((candidate) => (
    !originals.has(candidate) && !isOriginalImageUrl(candidate)
  ));
}

export function originalImageUrls(record = {}, options = {}) {
  const endpoint = text(options.originalEndpoint);
  return unique([
    endpoint,
    record.originalUrl,
    record.referenceUrl,
    record.sourceUrl,
    record.url
  ]);
}

export function viewerImageUrls(record = {}, options = {}) {
  return unique([
    ...originalImageUrls(record, options),
    ...listImageUrls(record),
    options.fallbackPreviewUrl
  ]);
}

export function displayImageCandidates(urls, displayUrl = (value) => value) {
  const candidates = [];
  for (const source of unique(Array.isArray(urls) ? urls : [urls])) {
    if (/^https?:\/\//i.test(source)) candidates.push(source);
    candidates.push(text(displayUrl(source)));
  }
  return unique(candidates);
}
