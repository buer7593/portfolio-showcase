import Ajv from "ajv";

import {
  MODEL_RELAY_CAPABILITY_TYPES,
  MODEL_RELAY_PROTOCOL_FAMILIES,
  MODEL_RELAY_SERVICE_AVAILABILITY,
  MODEL_RELAY_SERVICE_MODALITIES
} from "./model-relay-protocols.js";

export const MODEL_RELAY_DISCOVERY_SCHEMA_VERSION = 1;
export const MODEL_RELAY_SERVICE_CATALOG_DRAFT_SCHEMA_VERSION = 1;

const evidenceSchema = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["field", "quote", "sourceLocation"],
  properties: {
    field: { type: "string", minLength: 1, maxLength: 240 },
    quote: { type: "string", minLength: 1, maxLength: 2000 },
    sourceLocation: { type: "string", minLength: 1, maxLength: 240 }
  }
});

const evidenceArray = Object.freeze({ type: "array", minItems: 1, maxItems: 100, items: evidenceSchema });
const nullableInteger = Object.freeze({ anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] });
const nullableBoolean = Object.freeze({ anyOf: [{ type: "boolean" }, { type: "null" }] });

export const MODEL_RELAY_DISCOVERY_SCHEMA = Object.freeze({
  $id: "https://example.invalid/schemas/model-relay-discovery-v1.json",
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "supplier", "credential", "channels", "warnings"],
  properties: {
    schemaVersion: { const: MODEL_RELAY_DISCOVERY_SCHEMA_VERSION },
    supplier: {
      type: "object",
      additionalProperties: false,
      required: ["supplierId", "displayName", "confidence", "evidence"],
      properties: {
        supplierId: { type: "string", pattern: "^[a-z0-9][a-z0-9._-]{1,79}$" },
        displayName: { type: "string", minLength: 1, maxLength: 120 },
        confidence: { type: "number", minimum: 0, maximum: 1 },
        evidence: evidenceArray
      }
    },
    credential: {
      type: "object",
      additionalProperties: false,
      required: ["authType", "headerName", "queryName", "confidence", "evidence"],
      properties: {
        authType: { enum: ["bearer", "api_key_header", "query", "none", "unknown"] },
        headerName: { anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }] },
        queryName: { anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }] },
        confidence: { type: "number", minimum: 0, maximum: 1 },
        evidence: evidenceArray
      }
    },
    channels: {
      type: "array",
      minItems: 1,
      maxItems: 100,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["channelId", "capabilityType", "baseUrl", "protocolFamily", "adapterId", "confidence", "evidence", "endpoints", "models", "fieldMappings", "specifications"],
        properties: {
          channelId: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$" },
          capabilityType: { enum: [...MODEL_RELAY_CAPABILITY_TYPES] },
          baseUrl: { type: "string", pattern: "^https://", maxLength: 1000 },
          protocolFamily: { enum: [...MODEL_RELAY_PROTOCOL_FAMILIES] },
          adapterId: { enum: ["openai", "gemini", "async_task", "laozhang_native", "grsai_native", "cliproxy", "unknown"] },
          confidence: { type: "number", minimum: 0, maximum: 1 },
          evidence: evidenceArray,
          endpoints: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["operation", "method", "path", "evidence"],
              properties: {
                operation: { type: "string", pattern: "^[a-z][a-z0-9_]{1,79}$" },
                method: { enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] },
                path: { type: "string", pattern: "^/", maxLength: 1000 },
                evidence: evidenceArray
              }
            }
          },
          models: {
            type: "array",
            maxItems: 500,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "evidence"],
              properties: { id: { type: "string", minLength: 1, maxLength: 240 }, evidence: evidenceArray }
            }
          },
          fieldMappings: {
            type: "array",
            maxItems: 500,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["logicalField", "upstreamField", "direction", "required", "evidence"],
              properties: {
                logicalField: { type: "string", minLength: 1, maxLength: 160 },
                upstreamField: { type: "string", minLength: 1, maxLength: 160 },
                direction: { enum: ["request", "response"] },
                required: { type: "boolean" },
                evidence: evidenceArray
              }
            }
          },
          specifications: {
            type: "object",
            additionalProperties: false,
            required: ["contextWindow", "maxOutputTokens", "dimensions", "aspectRatios", "qualityValues", "durationsSeconds", "resolutions", "frameRates", "outputFormats", "supportsStreaming", "supportsTools", "supportsStructuredOutput", "supportsMultimodalInput", "supportsAudio", "evidence"],
            properties: {
              contextWindow: nullableInteger,
              maxOutputTokens: nullableInteger,
              dimensions: { type: "array", maxItems: 100, items: { type: "string", maxLength: 80 } },
              aspectRatios: { type: "array", maxItems: 100, items: { type: "string", maxLength: 80 } },
              qualityValues: { type: "array", maxItems: 100, items: { type: "string", maxLength: 80 } },
              durationsSeconds: { type: "array", maxItems: 100, items: { type: "number", exclusiveMinimum: 0 } },
              resolutions: { type: "array", maxItems: 100, items: { type: "string", maxLength: 80 } },
              frameRates: { type: "array", maxItems: 100, items: { type: "number", exclusiveMinimum: 0 } },
              outputFormats: { type: "array", maxItems: 100, items: { type: "string", maxLength: 80 } },
              supportsStreaming: nullableBoolean,
              supportsTools: nullableBoolean,
              supportsStructuredOutput: nullableBoolean,
              supportsMultimodalInput: nullableBoolean,
              supportsAudio: nullableBoolean,
              evidence: evidenceArray
            }
          }
        }
      }
    },
    warnings: { type: "array", maxItems: 200, items: { type: "string", minLength: 1, maxLength: 1000 } }
  }
});

export const MODEL_RELAY_SERVICE_CATALOG_DRAFT_SCHEMA = Object.freeze({
  $id: "https://example.invalid/schemas/model-relay-service-catalog-draft-v1.json",
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "sourceUrl", "verifiedAt", "services"],
  properties: {
    schemaVersion: { const: MODEL_RELAY_SERVICE_CATALOG_DRAFT_SCHEMA_VERSION },
    sourceUrl: { anyOf: [{ type: "string", pattern: "^https://", maxLength: 2048 }, { const: "" }] },
    verifiedAt: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    services: {
      type: "array",
      maxItems: 100,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "modality", "displayName", "modelFamilies", "operations", "availability", "sourceUrl", "verifiedAt", "notes"],
        properties: {
          id: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$" },
          modality: { enum: [...MODEL_RELAY_SERVICE_MODALITIES] },
          displayName: { type: "string", minLength: 1, maxLength: 160 },
          modelFamilies: { type: "array", maxItems: 40, items: { type: "string", minLength: 1, maxLength: 160 } },
          operations: { type: "array", maxItems: 40, items: { type: "string", minLength: 1, maxLength: 80 } },
          availability: { enum: [...MODEL_RELAY_SERVICE_AVAILABILITY] },
          sourceUrl: { anyOf: [{ type: "string", pattern: "^https://", maxLength: 2048 }, { const: "" }] },
          verifiedAt: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          notes: { type: "string", maxLength: 1000 }
        }
      }
    }
  }
});

const ajv = new Ajv({ allErrors: true, strict: true, allowUnionTypes: false });
const validate = ajv.compile(MODEL_RELAY_DISCOVERY_SCHEMA);
const validateServiceCatalogDraft = ajv.compile(MODEL_RELAY_SERVICE_CATALOG_DRAFT_SCHEMA);

export function validateModelRelayDiscovery(value) {
  const valid = Boolean(validate(value));
  return {
    valid,
    errors: valid ? [] : (validate.errors || []).map((error) => `${error.instancePath || "/"} ${error.message || "is invalid"}`)
  };
}

export function validateModelRelayServiceCatalogDraft(value) {
  const valid = Boolean(validateServiceCatalogDraft(value));
  return {
    valid,
    errors: valid ? [] : (validateServiceCatalogDraft.errors || []).map((error) => `${error.instancePath || "/"} ${error.message || "is invalid"}`)
  };
}
