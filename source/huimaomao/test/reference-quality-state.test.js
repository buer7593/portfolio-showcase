import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const projectRoot = path.resolve(import.meta.dirname, "..");

test("generation references use authenticated COS upload sessions and render stored thumbnails", () => {
  const app = readFileSync(path.join(projectRoot, "public", "app-image-v3.js"), "utf8");
  const server = readFileSync(path.join(projectRoot, "server.js"), "utf8");
  const addReferences = app.slice(
    app.indexOf("async function addReferenceFiles"),
    app.indexOf("function renderReferencePreview")
  );
  const prepareReference = app.slice(
    app.indexOf("async function prepareGenerationReferenceFile"),
    app.indexOf("function normalizeReferenceSize")
  );

  assert.doesNotMatch(app, /REFERENCE_FILE_LIMIT_BYTES\s*=/);
  assert.match(addReferences, /prepareGenerationReferenceFile/);
  assert.doesNotMatch(addReferences, /compressReferenceFile/);
  assert.match(prepareReference, /crypto\.subtle\.digest\("SHA-256", await file\.arrayBuffer\(\)\)/);
  assert.match(prepareReference, /postJson\("\/api\/asset-library\/uploads", \{/);
  assert.match(prepareReference, /uploadReferenceMultipart\(file, uploadSessionId, upload\)/);
  assert.match(prepareReference, /uploadReferenceDirect\(file, upload\)/);
  assert.match(prepareReference, /postJson\("\/api\/asset-library\/uploads\/complete", \{/);
  assert.match(prepareReference, /previewUrl: stored\.thumbnailUrl \|\| stored\.previewUrl/);
  assert.doesNotMatch(prepareReference, /new FormData|\/api\/reference-upload/);
  assert.match(app, /const listUrl = referenceViewerPreviewUrl\(item, referencePreviews\[index\]\)/);
  assert.match(app, /visual\.src = listUrl/);
  assert.match(app, /referenceThumbnails: \[\.\.\.referencePreviews\]/);
  assert.match(server, /url\.pathname === "\/api\/asset-library\/uploads"/);
  assert.match(server, /url\.pathname === "\/api\/asset-library\/uploads\/complete"/);
  assert.doesNotMatch(server, /REFERENCE_IMAGE_LIMIT_(?:MB|BYTES)/);
  assert.match(server, /REMOTE_REFERENCE_FETCH_LIMIT_BYTES = REMOTE_FETCH_LIMIT_BYTES/);
});

test("character recovery keeps the production safe-thumbnail compatibility closure", () => {
  const app = readFileSync(path.join(projectRoot, "public", "app-image-v3.js"), "utf8");
  const policy = readFileSync(path.join(projectRoot, "public", "thumbnail-cache-policy.js"), "utf8");

  assert.match(app, /referenceCardThumbnailUrl/);
  assert.match(app, /thumbnail-cache-policy\.js\?v=20260815-reference-thumbnail-v2/);
  assert.match(app, /const listUrl = referenceViewerPreviewUrl\(item, referencePreviews\[index\]\)/);
  assert.match(app, /visual\.addEventListener\("load", \(\) => cacheSafeThumbnail\(listUrl\)/);
  assert.match(app, /const thumbnailUrl = previewUrl \|\| storedThumbnailUrl/);
  assert.match(policy, /export function referenceCardThumbnailUrl/);
});

test("generated originals keep their returned bytes and format while previews remain derivatives", () => {
  const server = readFileSync(path.join(projectRoot, "server.js"), "utf8");
  const storage = server.slice(
    server.indexOf("async function storeGeneratedImageBuffer"),
    server.indexOf("async function ensurePreviewForStoredImage")
  );
  const cliProxyGeneration = server.slice(
    server.indexOf("async function generateWithCliProxy"),
    server.indexOf("function buildCliProxyImageRequest")
  );
  const remoteStorage = server.slice(
    server.indexOf("async function storeRemoteImage"),
    server.indexOf("async function storeGeneratedImageBuffer")
  );

  assert.match(storage, /generatedImageOriginalForStorage\(buffer\)/);
  assert.match(storage, /const type = original\.mime/);
  assert.match(storage, /const ext = original\.extension/);
  assert.match(storage, /writeStoredFileAtomically\(imagesDir, file, storedBuffer/);
  assert.match(storage, /storeGeneratedImageDerivatives\(storedBuffer, file\)/);
  assert.match(storage, /maxEdge: 1800/);
  assert.match(storage, /maxEdge: 960/);
  assert.match(storage, /localFirst: true/);
  assert.doesNotMatch(storage, /persistStoredBuffer\("images"/);
  assert.doesNotMatch(storage, /normalizeGeneratedImagePng|resizeImageBufferExact/);
  assert.doesNotMatch(cliProxyGeneration, /superResolveImageWithCi\(image\.buffer|resizeImageBufferExact\(image\.buffer/);
  assert.doesNotMatch(remoteStorage, /targetSize|resizeImageBufferExact/);
});

test("generated originals archive in the background and only clean local bytes after COS verification", () => {
  const server = readFileSync(path.join(projectRoot, "server.js"), "utf8");
  const queue = server.slice(
    server.indexOf("function scheduleOriginalArchive"),
    server.indexOf("async function ensurePreviewForStoredImage")
  );

  assert.match(server, /scheduleOriginalArchive\(savedRecord\)/);
  assert.match(server, /resumeImageArchiveJobs/);
  assert.match(queue, /cosStorage\.uploadBuffer/);
  assert.match(queue, /cosStorage\.objectMetadata/);
  assert.match(queue, /metadata\.contentLength !== fileStats\.size/);
  assert.match(queue, /archiveStatus: "archive-failed"/);
  assert.match(queue, /archiveRetryAt:/);
  assert.match(queue, /await unlink\(filePath\)/);
});
