import { createHash } from "node:crypto";

const CACHE_EMBEDDING_MODEL = "huimaomao-hash-ngrams-v1";
const CACHE_EMBEDDING_DIMENSION = 384;
const CACHE_COLLECTIONS = Object.freeze({
  knowledge: "huimaomao_knowledge_v1",
  semantic: "huimaomao_semantic_cache_v1",
  promptCases: "huimaomao_prompt_cases_v1"
});

function hashNgramEmbedding(value, dimension = CACHE_EMBEDDING_DIMENSION) {
  const size = Number(dimension);
  if (size !== CACHE_EMBEDDING_DIMENSION) {
    throw new Error(`Embedding dimension must be ${CACHE_EMBEDDING_DIMENSION}`);
  }
  const text = String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const vector = new Array(size).fill(0);
  if (!text) return vector;
  const characters = [...text];
  const grams = [];
  for (let width = 1; width <= 3; width += 1) {
    for (let index = 0; index + width <= characters.length; index += 1) {
      const gram = characters.slice(index, index + width).join("");
      if (gram.trim()) grams.push(`${width}:${gram}`);
    }
  }
  for (const gram of grams) {
    const digest = createHash("sha256").update(gram).digest();
    const index = digest.readUInt32BE(0) % size;
    const weight = gram.startsWith("3:") ? 1.5 : gram.startsWith("2:") ? 1.2 : 0.7;
    vector[index] += (digest[4] & 1 ? -1 : 1) * weight;
  }
  const norm = Math.sqrt(vector.reduce((sum, item) => sum + item * item, 0));
  return norm ? vector.map((item) => Number((item / norm).toFixed(8))) : vector;
}

function deterministicPointId(...parts) {
  const hex = createHash("sha256")
    .update(parts.map((item) => String(item || "")).join("\n"))
    .digest("hex")
    .slice(0, 32)
    .split("");
  hex[12] = "4";
  hex[16] = ((Number.parseInt(hex[16], 16) & 3) | 8).toString(16);
  const value = hex.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function semanticSummary(value, maximum = 1800) {
  if (typeof value === "string") return value.trim().slice(0, maximum);
  if (!value || typeof value !== "object") return String(value ?? "").slice(0, maximum);
  const text = JSON.stringify(value, (key, item) => {
    if (/(?:raw|base64|image|video|audio|content|original|sourceText)/i.test(key)) {
      return undefined;
    }
    return item;
  });
  return String(text || "").slice(0, maximum);
}

async function enqueueSemanticPoint({
  cacheClient,
  owner,
  collection = CACHE_COLLECTIONS.knowledge,
  sourceType,
  sourceId,
  sourceVersion = "",
  summary,
  metadata = {}
}) {
  const normalizedSummary = semanticSummary(summary);
  if (!cacheClient || !owner || !sourceType || !sourceId || !normalizedSummary) {
    return { queued: false, bypassed: true };
  }
  return cacheClient.enqueueQdrant({
    owner,
    collection,
    operation: "upsert",
    payload: {
      points: [{
        id: deterministicPointId(owner, collection, sourceType, sourceId, sourceVersion),
        vector: hashNgramEmbedding(normalizedSummary),
        payload: {
          sourceType,
          sourceId,
          sourceVersion,
          contentHash: createHash("sha256").update(normalizedSummary).digest("hex"),
          summary: normalizedSummary,
          model: CACHE_EMBEDDING_MODEL,
          createdAt: new Date().toISOString(),
          ...metadata
        }
      }]
    }
  });
}

export {
  CACHE_COLLECTIONS,
  CACHE_EMBEDDING_DIMENSION,
  CACHE_EMBEDDING_MODEL,
  deterministicPointId,
  enqueueSemanticPoint,
  hashNgramEmbedding,
  semanticSummary
};
