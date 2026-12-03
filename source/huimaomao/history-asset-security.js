const ASSET_FIELDS = [
  "storedImage", "sourceStoredImage", "storedPreview", "storedThumbnail",
  "cosImageKey", "cosSourceImageKey", "cosPreviewKey", "cosThumbnailKey"
];
const URL_FIELDS = ["url", "originalUrl", "sourceOriginalUrl", "previewUrl", "thumbnailUrl"];
const EDITABLE_FIELDS = ["localId", "createdAt", "updatedAt", "status", "progress", "error", "estimatedSeconds"];
const PAYLOAD_FIELDS = [
  "prompt", "originalPrompt", "optimizedPrompt", "optimizePrompt", "model", "aspectRatio",
  "resolution", "imageSize", "referenceSize", "images", "referenceThumbnails", "maskImage",
  "batchGroupId", "batchIndex", "batchTotal", "seed", "quality", "style", "imageCount"
];

function denied() {
  return Object.assign(new Error("History asset reference is server-managed"), { status: 403, statusCode: 403 });
}

export function prepareClientHistoryRecord(input, existing, owner) {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || typeof input.localId !== "string" || !input.localId.trim() || input.localId.length > 200) {
    throw Object.assign(new Error("Invalid history record"), { status: 400, statusCode: 400 });
  }
  for (const field of ASSET_FIELDS) {
    if (input[field] && input[field] !== existing?.[field]) throw denied();
  }
  for (const field of URL_FIELDS) {
    const value = input[field];
    if (!value) continue;
    const trusted = URL_FIELDS.map((key) => existing?.[key]).filter(Boolean);
    // Display URLs may be rewritten to the CDN. They are never persisted from the client.
    const aliases = [existing?.storedImage, existing?.sourceStoredImage, existing?.storedPreview, existing?.storedThumbnail].filter(Boolean);
    if (!trusted.includes(value) && !aliases.includes(storedFile(value))) throw denied();
  }
  const record = Object.fromEntries(EDITABLE_FIELDS.filter((key) => Object.hasOwn(input, key)).map((key) => [key, input[key]]));
  const payload = input.payload && typeof input.payload === "object" && !Array.isArray(input.payload) ? input.payload : {};
  record.payload = Object.fromEntries(PAYLOAD_FIELDS.filter((key) => Object.hasOwn(payload, key)).map((key) => [key, payload[key]]));
  record.owner = owner;
  record.payload.owner = owner;
  // raw, batchItems, archive flags and all storage fields come only from the server.
  return record;
}

function storedFile(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value, "https://stored.invalid");
    return url.searchParams.get("file") || decodeURIComponent(url.pathname.split("/").pop() || "");
  } catch { return ""; }
}

export function assertUnambiguousAssetOwner(records, category, file, owner, includesFile, recordOwner) {
  const matches = records.filter((record) => includesFile(record, category, file));
  if (!owner || !matches.length || matches.some((record) => recordOwner(record) !== owner)) {
    throw Object.assign(new Error("Stored file not found"), { status: 404, statusCode: 404 });
  }
}

// One complete request snapshot; duplicates retain every top-level owner.
export function createHistoryAssetOwnerLookup(records, collectReferences, recordOwner) {
  const owners = new Map();
  for (const record of records) {
    const owner = recordOwner(record);
    for (const { category, file } of collectReferences(record)) {
      if (!file) continue;
      const key = JSON.stringify([category, file]);
      if (!owners.has(key)) owners.set(key, new Set());
      owners.get(key).add(owner);
    }
  }
  return (category, file, owner) => {
    const matching = owners.get(JSON.stringify([category, file]));
    if (!owner || !matching || matching.size !== 1 || !matching.has(owner)) {
      throw Object.assign(new Error("Stored file not found"), { status: 404, statusCode: 404 });
    }
  };
}

export function unreferencedHistoryObjects(objects, remainingRecords, collectObjects) {
  const referenced = new Set(remainingRecords.flatMap(collectObjects).map(({ category, file }) => `${category}/${file}`));
  return objects.filter(({ category, file }) => !referenced.has(`${category}/${file}`));
}
