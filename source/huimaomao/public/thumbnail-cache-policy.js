const SECRET_QUERY = /^(?:access_?token|authorization|cookie|key|secret|signature|sign|token|x-amz-.+|q-sign-.+)$/i;
const REFERENCE_THUMBNAIL_VERSION = "20260815-reference-thumbnail-v2";

export function thumbnailCacheDecision(input, { origin = globalThis.location?.origin || "https://localhost" } = {}) {
  try {
    const raw = String(input || "");
    if (/^(?:data|blob):/i.test(raw)) return deny("ephemeral");
    const url = new URL(raw, origin);
    if ([...url.searchParams.keys()].some((key) => SECRET_QUERY.test(key))) return deny("secret-query");
    if (url.origin === origin && url.pathname === "/api/stored-thumbnail") return { cacheable: true, kind: "thumbnail" };
    if (url.origin === origin && url.pathname === "/api/stored-reference-preview") {
      return { cacheable: true, kind: "reference-thumbnail" };
    }
    if (url.hostname === "img.xiaoyue.art" && /\/(?:thumb|thumbnails|thumbnail|previews?)\//.test(url.pathname)) {
      return { cacheable: true, kind: "cdn-thumbnail" };
    }
    return deny("not-safe-thumbnail");
  } catch { return deny("invalid-url"); }
}

export async function cacheSafeThumbnail(input, { cacheStorage = globalThis.caches, cacheName = "grsai-safe-thumbnails-v1", origin } = {}) {
  const decision = thumbnailCacheDecision(input, { origin });
  if (!decision.cacheable || !cacheStorage) return false;
  // An <img> can display a CDN response without CORS, but Cache.add fetches it
  // with CORS. Do not duplicate display requests with a failing cross-origin prefetch.
  const currentOrigin = origin || globalThis.location?.origin || "https://localhost";
  if (new URL(input, currentOrigin).origin !== currentOrigin) return false;
  try {
    const cache = await cacheStorage.open(cacheName);
    if (await cache.match(input)) return true;
    await cache.add(new Request(input, { credentials: "same-origin" }));
    return true;
  } catch { return false; }
}

export function referenceCardThumbnailUrl(input, candidate = "", { origin = globalThis.location?.origin || "https://localhost" } = {}) {
  const candidateValue = String(candidate || "").trim();
  if (/^(?:data|blob):/i.test(candidateValue)) return candidateValue;
  try {
    const candidateUrl = new URL(candidateValue, origin);
    if (candidateUrl.origin === origin && candidateUrl.pathname === "/api/stored-reference-preview") {
      const file = candidateUrl.searchParams.get("file");
      if (file) return versionedReferencePreview(file);
    }
  } catch {}
  if (thumbnailCacheDecision(candidateValue, { origin }).cacheable) return candidateValue;
  try {
    const source = new URL(String(input || ""), origin);
    const file = source.searchParams.get("file");
    if (source.origin === origin && source.pathname === "/api/stored-reference" && file) {
      return versionedReferencePreview(file);
    }
  } catch {}
  return candidateValue || String(input || "");
}

function versionedReferencePreview(file) {
  const params = new URLSearchParams({ file, v: REFERENCE_THUMBNAIL_VERSION });
  return `/api/stored-reference-preview?${params}`;
}

function deny(reason) { return { cacheable: false, reason }; }
