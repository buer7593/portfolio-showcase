const STORED_IMAGE_PATHS = new Set([
  "/api/stored-image",
  "/api/stored-thumbnail",
  "/api/stored-preview",
  "/api/stored-reference",
  "/api/stored-reference-preview",
  "/api/stored-chat-image",
  "/api/stored-chat-thumbnail"
]);

export function retryStoredImageUrl(url, now = Date.now()) {
  if (!url || typeof url !== "string" || url.startsWith("data:")) return "";
  try {
    const origin = globalThis.window?.location?.origin || "http://localhost";
    const parsed = new URL(url, origin);
    if (!STORED_IMAGE_PATHS.has(parsed.pathname)) return "";
    parsed.searchParams.set("fallback", "1");
    parsed.searchParams.set("refresh", String(Math.max(0, Number(now) || Date.now())));
    return parsed.origin === origin
      ? `${parsed.pathname}${parsed.search}`
      : parsed.toString();
  } catch {
    return "";
  }
}
