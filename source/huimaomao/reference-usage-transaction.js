function normalizeReferenceFiles(files) {
  return [...new Set((Array.isArray(files) ? files : [])
    .map((file) => String(file || "").trim())
    .filter(Boolean))];
}

function assertReferenceOwnershipInTransaction(
  database,
  file,
  owner,
  { allowLegacy = false } = {}
) {
  const normalizedFile = String(file || "").trim();
  const normalizedOwner = String(owner || "").trim();
  if (!normalizedFile || !normalizedOwner) return false;
  const ownerCount = Number(database.prepare(
    "SELECT COUNT(*) AS count FROM reference_asset_owners WHERE file = ?"
  ).get(normalizedFile)?.count || 0);
  if (!ownerCount) return Boolean(allowLegacy);
  return Boolean(database.prepare(
    "SELECT 1 FROM reference_asset_owners WHERE file = ? AND owner = ?"
  ).get(normalizedFile, normalizedOwner));
}

function replaceReferenceUsageInTransaction(database, {
  owner,
  usageId,
  files = [],
  recycleAt = null,
  allowLegacy = false,
  now = new Date().toISOString()
} = {}) {
  const normalizedOwner = String(owner || "").trim();
  const normalizedUsageId = String(usageId || "").trim();
  if (!normalizedOwner || !normalizedUsageId) {
    throw new Error("Reference usage requires owner and usageId");
  }
  const nextFiles = normalizeReferenceFiles(files);
  for (const file of nextFiles) {
    if (!assertReferenceOwnershipInTransaction(database, file, normalizedOwner, { allowLegacy })) {
      const error = new Error("Reference asset not found");
      error.code = "REFERENCE_NOT_FOUND";
      throw error;
    }
  }

  const existingFiles = database.prepare(
    "SELECT file FROM reference_asset_usages WHERE owner = ? AND usageId = ? ORDER BY file"
  ).all(normalizedOwner, normalizedUsageId).map((row) => row.file);
  const affectedFiles = [...new Set([...existingFiles, ...nextFiles])];
  database.prepare(
    "DELETE FROM reference_asset_usages WHERE owner = ? AND usageId = ?"
  ).run(normalizedOwner, normalizedUsageId);

  const addOwner = database.prepare(
    "INSERT OR IGNORE INTO reference_asset_owners (file, owner, createdAt) VALUES (?, ?, ?)"
  );
  const addUsage = database.prepare(
    "INSERT OR IGNORE INTO reference_asset_usages (file, owner, usageId, createdAt) VALUES (?, ?, ?, ?)"
  );
  const clearRecycle = database.prepare(`
    UPDATE reference_assets
    SET recycleAt = NULL, deleteStatus = NULL, deleteRetryAt = NULL,
        deleteError = NULL, updatedAt = ?
    WHERE file = ? AND deletedAt IS NULL
  `);
  for (const file of nextFiles) {
    addOwner.run(file, normalizedOwner, now);
    addUsage.run(file, normalizedOwner, normalizedUsageId, now);
    clearRecycle.run(now, file);
  }

  const removedFiles = existingFiles.filter((file) => !nextFiles.includes(file));
  const markRecycle = database.prepare(`
    UPDATE reference_assets
    SET recycleAt = ?, deleteStatus = 'pending', deleteRetryAt = NULL,
        deleteError = NULL, updatedAt = ?
    WHERE file = ? AND deletedAt IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM reference_asset_usages
        WHERE reference_asset_usages.file = reference_assets.file
      )
  `);
  for (const file of removedFiles) markRecycle.run(recycleAt, now, file);

  return { affectedFiles, existingFiles, nextFiles, removedFiles };
}

function referenceFileFromStoredUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value, "http://local");
    if (url.pathname !== "/api/stored-reference") return "";
    const file = String(url.searchParams.get("file") || "").trim();
    if (!file || file.includes("/") || file.includes("\\") || file === "." || file === "..") return "";
    return file;
  } catch {
    return "";
  }
}

export {
  assertReferenceOwnershipInTransaction,
  normalizeReferenceFiles,
  referenceFileFromStoredUrl,
  replaceReferenceUsageInTransaction
};
