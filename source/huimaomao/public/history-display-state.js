export function preserveCdnDisplayUrls({ existing = {}, incoming = {} } = {}) {
  const next = { ...incoming };
  if (shouldKeepExistingDisplayUrl(existing.previewUrl, incoming.previewUrl, "preview")) {
    next.previewUrl = existing.previewUrl;
  }
  if (shouldKeepExistingDisplayUrl(existing.thumbnailUrl, incoming.thumbnailUrl, "thumbnail")) {
    next.thumbnailUrl = existing.thumbnailUrl;
  }
  const existingReferences = referenceImages(existing.payload);
  const incomingHasReferences = Array.isArray(incoming.payload?.images);
  const incomingReferences = incomingHasReferences ? referenceImages(incoming.payload) : [];
  if (existingReferences.length && incomingHasReferences && !incomingReferences.length) {
    next.payload = {
      ...(next.payload || {}),
      images: existingReferences
    };
  }
  return next;
}

export function historyRecordForBackgroundSave(record = {}) {
  const {
    raw,
    batchItems,
    ...rest
  } = record || {};
  const {
    images,
    maskImage,
    ...payload
  } = rest.payload || {};
  return {
    ...rest,
    payload: {
      ...payload,
      ...(typeof maskImage === "string" && !maskImage.startsWith("data:image/")
        ? { maskImage }
        : {})
    }
  };
}

export function historyRailDisplaySignature(record = {}) {
  return JSON.stringify(flattenRailRecords(record).map((item) => ({
    localId: item.localId || "",
    status: item.status || "",
    url: item.url || "",
    previewUrl: item.previewUrl || "",
    thumbnailUrl: item.thumbnailUrl || "",
    error: item.error || ""
  })));
}

function shouldKeepExistingDisplayUrl(existingUrl = "", incomingUrl = "", kind = "") {
  if (!isLikelyCdnDisplayUrl(existingUrl, kind)) return false;
  if (kind === "preview") return isStoredEndpoint(incomingUrl, "/api/stored-preview");
  if (kind === "thumbnail") return isStoredEndpoint(incomingUrl, "/api/stored-thumbnail");
  return false;
}

function isLikelyCdnDisplayUrl(value = "", kind = "") {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return false;
  if (kind === "preview") return value.includes("/previews/");
  if (kind === "thumbnail") return value.includes("/thumbnails/");
  return false;
}

function isStoredEndpoint(value = "", endpoint = "") {
  return typeof value === "string" && value.startsWith(endpoint);
}

function referenceImages(payload = {}) {
  return Array.isArray(payload?.images) ? payload.images.filter(Boolean) : [];
}

function flattenRailRecords(record = {}) {
  const children = Array.isArray(record?.batchItems) ? record.batchItems : [];
  if (!children.length) return [record];
  return children.flatMap(flattenRailRecords);
}
