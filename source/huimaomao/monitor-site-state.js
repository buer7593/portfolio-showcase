function appVersionFromIndexHtml(html = "") {
  const match = String(html).match(/<script\b[^>]*\bsrc=["']\/app\.js\?v=([^"']+)["'][^>]*>/i);
  return match ? match[1] : "";
}

function localModuleImportVersionReport(source = "", expectedVersion = "") {
  const importSpecifiers = [...String(source).matchAll(/from\s+["'](\.\/[^"']+\.js(?:\?v=[^"']+)?)["']/g)]
    .map((match) => match[1]);
  const expectedSuffix = expectedVersion ? `?v=${expectedVersion}` : "";
  const staleImports = expectedSuffix
    ? importSpecifiers.filter((specifier) => !specifier.endsWith(expectedSuffix))
    : importSpecifiers;
  return {
    importCount: importSpecifiers.length,
    staleImports,
    importSpecifiers
  };
}

function railModuleImportSpecifier(source = "") {
  const match = String(source).match(/from\s+["'](\.\/history-rail-state\.js(?:\?v=[^"']+)?)["']/);
  return match ? match[1] : "";
}

function publicPathFromModuleSpecifier(specifier = "") {
  const normalized = String(specifier || "").replace(/^\.\//, "");
  return normalized ? `/${normalized}` : "";
}

function cacheHeaderIsNoStore(value = "") {
  return /\bno-store\b/i.test(String(value || ""));
}

function cacheHeaderRequiresRevalidation(value = "") {
  const header = String(value || "");
  return /\bno-cache\b/i.test(header) || /\bmust-revalidate\b/i.test(header) || /\bmax-age=0\b/i.test(header);
}

function railFirstPaintGatePresent({ appSource = "", railSource = "" } = {}) {
  return String(appSource).includes("isInitialRailLoading")
    && String(appSource).includes("railRenderRecords")
    && String(railSource).includes("railRenderRecords")
    && /isInitialRailLoading\)\s*return\s+\[\]/.test(String(railSource));
}

function summarizeRailHistory(items = [], options = {}) {
  const records = Array.isArray(items) ? items : [];
  const minItems = Math.max(1, Number(options.minItems || 50));
  const minExpandedImages = Math.max(1, Number(options.minExpandedImages || 50));
  let expandedImageCount = 0;
  const sampleLocalIds = [];

  for (const record of records) {
    if (record?.localId && sampleLocalIds.length < 5) sampleLocalIds.push(record.localId);
    const children = Array.isArray(record?.batchItems) && record.batchItems.length ? record.batchItems : [record];
    for (const child of children) {
      if (hasDisplayImage(child)) expandedImageCount += 1;
    }
  }

  return {
    itemCount: records.length,
    expandedImageCount,
    minItems,
    minExpandedImages,
    sampleLocalIds,
    ok: records.length >= minItems && expandedImageCount >= minExpandedImages
  };
}

function hasDisplayImage(record = {}) {
  return Boolean(
    record?.thumbnailUrl
    || record?.previewUrl
    || record?.url
    || record?.storedThumbnail
    || record?.storedPreview
    || record?.storedImage
    || record?.cosThumbnailKey
    || record?.cosPreviewKey
    || record?.cosImageKey
  );
}

export {
  appVersionFromIndexHtml,
  cacheHeaderIsNoStore,
  cacheHeaderRequiresRevalidation,
  localModuleImportVersionReport,
  publicPathFromModuleSpecifier,
  railFirstPaintGatePresent,
  railModuleImportSpecifier,
  summarizeRailHistory
};
