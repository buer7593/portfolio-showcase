import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { mediaProtectionManifest, normalizeMediaProtection } from "./media-protection-state.js";
import { DatabaseSync } from "./sqlite.js";

const ASSET_KINDS = new Set(["character", "scene", "prop", "storyboard", "other"]);
const ASSET_MEDIA_TYPES = new Set(["image", "video", "audio"]);
const ASSET_LIBRARY_BATCH_LIMIT = 12;
const ASSET_LIBRARY_TRASH_RETENTION_DAYS = 30;
const ASSET_IMAGE_DERIVATIVE_VERSION = "three-tier-960-1800-v1";
const VERSION_CONTENT_FIELDS = ["projectId", "mediaType", "sha256", "bytes", "referenceUrl", "referenceFile", "cosObject", "sourceType", "sourceHistoryId", "sourceRecordId", "sourceArtifactId"];
const UPLOAD_SESSION_STATUSES = new Set([
  "pending",
  "uploading",
  "uploaded",
  "validating",
  "completed",
  "aborted",
  "failed",
  "expired"
]);
const PROCESSING_JOB_STATUSES = new Set([
  "queued",
  "processing",
  "completed",
  "failed",
  "cancelled"
]);

function createAssetLibraryStore({ dbPath, logger = console } = {}) {
  if (!dbPath) throw new Error("Asset library store requires dbPath");
  let db = null;
  let transactionQueue = Promise.resolve();
  const transactionContext = new AsyncLocalStorage();

  function requireDb() {
    if (!db) throw new Error("Asset library store is not initialized");
    return db;
  }

  async function withTransaction(callback) {
    if (typeof callback !== "function") throw new Error("Asset library transaction requires a callback");
    const database = requireDb();
    if (transactionContext.getStore()?.database === database) return callback(database);
    let release;
    const previous = transactionQueue;
    transactionQueue = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      database.exec("BEGIN IMMEDIATE");
      return await transactionContext.run({ database }, async () => {
        try {
          const result = await callback(database);
          database.exec("COMMIT");
          return result;
        } catch (error) {
          try { database.exec("ROLLBACK"); } catch {}
          throw error;
        }
      });
    } finally {
      release();
    }
  }

  async function runWrite(callback, transactionDatabase) {
    const database = transactionDatabase || requireDb();
    if (transactionDatabase || transactionContext.getStore()?.database === database) return callback(database);
    return withTransaction(callback);
  }

  return {
    async init() {
      if (dbPath !== ":memory:") await mkdir(path.dirname(dbPath), { recursive: true });
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      createLegacyTables(db);
      createProjectTables(db);
      createUploadAndProcessingTables(db);
      ensureLegacyColumns(db);
      ensureProjectColumns(db);
      ensureMediaColumns(db);
      createAssetVersionTables(db);
      backfillReferenceFiles(db);
      backfillGenerationIdempotencyKeys(db);
      migrateLegacyHierarchy(db);
      createIndexes(db);
    },
    withTransaction,

    async listProjects(owner, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const scope = normalizeAssetScope(options.scope);
      const clauses = ["project.owner = ?"];
      if (scope === "active") clauses.push("project.deletedAt IS NULL");
      if (scope === "trash") clauses.push("project.deletedAt IS NOT NULL");
      const query = String(options.query || "").trim().slice(0, 120);
      const params = [normalizedOwner];
      if (query) {
        clauses.push("(project.name LIKE ? ESCAPE '\\' OR project.description LIKE ? ESCAPE '\\')");
        const pattern = `%${escapeLike(query)}%`;
        params.push(pattern, pattern);
      }
      return (options.transactionDatabase || requireDb()).prepare(`
        SELECT project.*,
          (
            SELECT COUNT(*)
            FROM asset_library_groups AS assetGroup
            WHERE assetGroup.owner = project.owner
              AND assetGroup.projectId = project.id
              AND assetGroup.deletedAt IS NULL
          ) AS groupCount,
          (
            SELECT COUNT(*)
            FROM asset_library_items AS item
            WHERE item.owner = project.owner
              AND item.projectId = project.id
              AND item.deletedAt IS NULL
              AND ${currentAssetVersionSql()}
          ) AS assetCount
        FROM asset_library_projects AS project
        WHERE ${clauses.join(" AND ")}
        ORDER BY project.isDefault DESC,
          project.sortOrder ASC,
          project.updatedAt DESC,
          project.name ASC,
          project.id ASC
      `).all(...params).map(rowToProject);
    },
    async createProject(project, options = {}) {
      const normalized = normalizeProject(project);
      if (!normalized.id) throw new Error("Asset library project id is required");
      return runWrite(async (database) => {
        database.prepare(`
          INSERT INTO asset_library_projects (
            id, owner, name, description, isDefault, sortOrder, deletedAt, purgeAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...projectParams({
          ...normalized,
          sortOrder: normalized.isDefault ? 0 : nextProjectSortOrder(database, normalized.owner)
        }));
        return findProjectRow(database, normalized.owner, normalized.id);
      }, options.transactionDatabase);
    },
    async reorderProjects(owner, projectIds, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const ids = Array.isArray(projectIds)
        ? projectIds.map((id) => String(id || "").trim())
        : [];
      return runWrite(async (database) => {
        const activeIds = database.prepare(`
          SELECT id
          FROM asset_library_projects
          WHERE owner = ? AND deletedAt IS NULL AND isDefault = 0
          ORDER BY sortOrder ASC, updatedAt DESC, name ASC, id ASC
        `).all(normalizedOwner).map((row) => row.id);
        const uniqueIds = new Set(ids);
        const isCompleteSet = ids.length === activeIds.length
          && uniqueIds.size === ids.length
          && ids.every((id) => activeIds.includes(id));
        if (!isCompleteSet) {
          throw new Error("Project reorder requires the complete active project set");
        }
        const update = database.prepare(`
          UPDATE asset_library_projects
          SET sortOrder = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL AND isDefault = 0
        `);
        ids.forEach((id, index) => update.run(index, normalizedOwner, id));
        return ids.map((id) => findProjectRow(database, normalizedOwner, id, "active"));
      }, options.transactionDatabase);
    },
    async findProjectById(owner, id, options = {}) {
      return findProjectRow(
        options.transactionDatabase || requireDb(),
        normalizeOwner(owner),
        id,
        normalizeAssetScope(options.scope, "all")
      );
    },
    async updateProject(owner, id, patch = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProjectRow(database, normalizedOwner, id, "active");
        if (!existing) return null;
        const next = normalizeProject({
          ...existing,
          ...patch,
          id: existing.id,
          owner: existing.owner,
          isDefault: existing.isDefault,
          deletedAt: null,
          purgeAt: null,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString()
        });
        database.prepare(`
          UPDATE asset_library_projects
          SET name = ?, description = ?, updatedAt = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL
        `).run(next.name, next.description, next.updatedAt, next.owner, next.id);
        return findProjectRow(database, next.owner, next.id);
      }, options.transactionDatabase);
    },
    async softDeleteProject(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProjectRow(database, normalizedOwner, id, "all");
        if (!existing || existing.isDefault) return null;
        if (existing.deletedAt) return existing;
        const deletedAt = normalizeTimestamp(options.now);
        const purgeAt = trashPurgeAt(deletedAt, options.retentionDays);
        database.prepare(`
          UPDATE asset_library_projects
          SET deletedAt = ?, purgeAt = ?, updatedAt = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL
        `).run(deletedAt, purgeAt, deletedAt, normalizedOwner, existing.id);
        database.prepare(`
          UPDATE asset_library_groups
          SET deletedAt = COALESCE(deletedAt, ?),
              purgeAt = COALESCE(purgeAt, ?),
              updatedAt = ?
          WHERE owner = ? AND projectId = ?
        `).run(deletedAt, purgeAt, deletedAt, normalizedOwner, existing.id);
        database.prepare(`
          UPDATE asset_library_items
          SET deletedAt = COALESCE(deletedAt, ?),
              purgeAt = COALESCE(purgeAt, ?),
              updatedAt = ?
          WHERE owner = ? AND projectId = ?
        `).run(deletedAt, purgeAt, deletedAt, normalizedOwner, existing.id);
        return findProjectRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async deleteProject(owner, id, options = {}) {
      return this.softDeleteProject(owner, id, options);
    },
    async restoreProject(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProjectRow(database, normalizedOwner, id, "all");
        if (!existing) return null;
        if (!existing.deletedAt) return existing;
        const restoredAt = normalizeTimestamp(options.now);
        const sortOrder = nextProjectSortOrder(database, normalizedOwner);
        database.prepare(`
          UPDATE asset_library_projects
          SET deletedAt = NULL, purgeAt = NULL, sortOrder = ?, updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(sortOrder, restoredAt, normalizedOwner, existing.id);
        database.prepare(`
          UPDATE asset_library_groups
          SET deletedAt = NULL, purgeAt = NULL, updatedAt = ?
          WHERE owner = ? AND projectId = ? AND deletedAt = ?
        `).run(restoredAt, normalizedOwner, existing.id, existing.deletedAt);
        database.prepare(`
          UPDATE asset_library_items
          SET deletedAt = NULL, purgeAt = NULL, updatedAt = ?
          WHERE owner = ? AND projectId = ? AND deletedAt = ?
        `).run(restoredAt, normalizedOwner, existing.id, existing.deletedAt);
        return findProjectRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async purgeProject(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProjectRow(database, normalizedOwner, id, "all");
        if (!existing || existing.isDefault) return null;
        if (options.requireTrashed !== false && !existing.deletedAt) return null;
        if (database.prepare("SELECT 1 FROM asset_library_version_families WHERE owner = ? AND projectId = ?").get(normalizedOwner, existing.id)) {
          throw assetVersionError(409, "项目中有保留的素材版本，不能永久删除。", "ASSET_VERSION_RETAINED");
        }
        database.prepare("DELETE FROM asset_library_project_links WHERE owner = ? AND projectId = ?")
          .run(normalizedOwner, existing.id);
        database.prepare("DELETE FROM asset_library_processing_jobs WHERE owner = ? AND assetId IN (SELECT id FROM asset_library_items WHERE owner = ? AND projectId = ?)")
          .run(normalizedOwner, normalizedOwner, existing.id);
        database.prepare("DELETE FROM asset_library_items WHERE owner = ? AND projectId = ?")
          .run(normalizedOwner, existing.id);
        database.prepare("DELETE FROM asset_library_groups WHERE owner = ? AND projectId = ?")
          .run(normalizedOwner, existing.id);
        database.prepare("DELETE FROM asset_library_projects WHERE owner = ? AND id = ?")
          .run(normalizedOwner, existing.id);
        return existing;
      }, options.transactionDatabase);
    },

    async listProjectLinks(owner, projectId = "") {
      const normalizedOwner = normalizeOwner(owner);
      const clauses = ["owner = ?"];
      const params = [normalizedOwner];
      if (String(projectId || "").trim()) {
        clauses.push("projectId = ?");
        params.push(String(projectId).trim());
      }
      return requireDb().prepare(`
        SELECT *
        FROM asset_library_project_links
        WHERE ${clauses.join(" AND ")}
        ORDER BY createdAt ASC
      `).all(...params).map(rowToProjectLink);
    },
    async upsertProjectLink(link, options = {}) {
      const normalized = normalizeProjectLink(link);
      if (!normalized.projectId || !normalized.linkId) {
        throw new Error("Asset library project link requires projectId and linkId");
      }
      return runWrite(async (database) => {
        validateProject(database, normalized.owner, normalized.projectId);
        database.prepare(`
          INSERT INTO asset_library_project_links (
            id, owner, projectId, linkType, linkId, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner, projectId, linkType, linkId)
          DO UPDATE SET updatedAt = excluded.updatedAt
        `).run(...projectLinkParams(normalized));
        return rowToProjectLink(database.prepare(`
          SELECT *
          FROM asset_library_project_links
          WHERE owner = ? AND projectId = ? AND linkType = ? AND linkId = ?
        `).get(normalized.owner, normalized.projectId, normalized.linkType, normalized.linkId));
      }, options.transactionDatabase);
    },
    async deleteProjectLink(owner, projectId, linkType, linkId, options = {}) {
      return runWrite(async (database) => {
        const result = database.prepare(`
          DELETE FROM asset_library_project_links
          WHERE owner = ? AND projectId = ? AND linkType = ? AND linkId = ?
        `).run(
          normalizeOwner(owner),
          String(projectId || "").trim(),
          normalizeLinkType(linkType),
          String(linkId || "").trim()
        );
        return Number(result.changes || 0);
      }, options.transactionDatabase);
    },

    async listGroups(owner, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const clauses = ["assetGroup.owner = ?"];
      const params = [normalizedOwner];
      const scope = normalizeAssetScope(options.scope);
      if (scope === "active") clauses.push("assetGroup.deletedAt IS NULL");
      if (scope === "trash") clauses.push("assetGroup.deletedAt IS NOT NULL");
      const projectId = String(options.projectId || "").trim();
      if (projectId) {
        clauses.push("assetGroup.projectId = ?");
        params.push(projectId);
      }
      const kind = normalizeKind(options.kind, "");
      if (kind) {
        clauses.push("assetGroup.kind = ?");
        params.push(kind);
      }
      return requireDb().prepare(`
        SELECT assetGroup.*, project.name AS projectName,
          (
            SELECT COUNT(*)
            FROM asset_library_items AS item
            WHERE item.owner = assetGroup.owner
              AND item.groupId = assetGroup.id
              AND ((assetGroup.deletedAt IS NULL AND item.deletedAt IS NULL)
                OR (assetGroup.deletedAt IS NOT NULL AND item.deletedAt IS NOT NULL))
              AND (assetGroup.deletedAt IS NOT NULL OR ${currentAssetVersionSql()})
          ) AS assetCount
        FROM asset_library_groups AS assetGroup
        LEFT JOIN asset_library_projects AS project
          ON project.owner = assetGroup.owner AND project.id = assetGroup.projectId
        WHERE ${clauses.join(" AND ")}
        ORDER BY assetGroup.sortOrder ASC, assetGroup.updatedAt DESC, assetGroup.name ASC
      `).all(...params).map(rowToGroup);
    },
    async createGroup(group, options = {}) {
      const base = normalizeGroup(group);
      if (!base.id) throw new Error("Asset library group id is required");
      return runWrite(async (database) => {
        const normalized = {
          ...base,
          projectId: base.projectId || ensureDefaultProject(database, base.owner)
        };
        validateProject(database, normalized.owner, normalized.projectId);
        validateGroupParent(database, normalized.owner, normalized.projectId, normalized.parentGroupId, normalized.id);
        database.prepare(`
          INSERT INTO asset_library_groups (
            id, owner, projectId, name, kind, sortOrder, parentGroupId, legacyCategoryId,
            deletedAt, purgeAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...groupParams(normalized));
        return findGroupRow(database, normalized.owner, normalized.id);
      }, options.transactionDatabase);
    },
    async findGroupById(owner, id, options = {}) {
      return findGroupRow(
        options.transactionDatabase || requireDb(),
        normalizeOwner(owner),
        id,
        normalizeAssetScope(options.scope, "all")
      );
    },
    async updateGroup(owner, id, patch = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findGroupRow(database, normalizedOwner, id, "active");
        if (!existing) return null;
        assertGroupVersion(existing, options.expectedUpdatedAt);
        const next = normalizeGroup({
          ...existing,
          ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          id: existing.id,
          owner: existing.owner,
          createdAt: existing.createdAt,
          deletedAt: null,
          purgeAt: null,
          updatedAt: nextGroupTimestamp(existing.updatedAt)
        });
        validateProject(database, next.owner, next.projectId);
        if (next.projectId !== existing.projectId) {
          if (database.prepare(`SELECT 1 FROM asset_library_items AS item JOIN asset_library_versions AS version
            ON version.owner = item.owner AND version.assetId = item.id WHERE item.owner = ? AND item.groupId = ?`).get(normalizedOwner, existing.id)) {
            throw assetVersionError(409, "此文件夹含保留版本，不能跨项目移动。", "ASSET_VERSION_IMMUTABLE");
          }
          const child = database.prepare(`
            SELECT id
            FROM asset_library_groups
            WHERE owner = ? AND parentGroupId = ? AND deletedAt IS NULL
            LIMIT 1
          `).get(next.owner, next.id);
          if (child) throw new Error("Asset library group with children cannot move across projects");
        }
        validateGroupParent(database, next.owner, next.projectId, next.parentGroupId, next.id);
        database.prepare(`
          UPDATE asset_library_groups
          SET projectId = ?, name = ?, kind = ?, sortOrder = ?, parentGroupId = ?, updatedAt = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL
        `).run(next.projectId, next.name, next.kind, next.sortOrder, next.parentGroupId, next.updatedAt, next.owner, next.id);
        database.prepare(`
          UPDATE asset_library_items
          SET projectId = ?, kind = ?, updatedAt = ?
          WHERE owner = ? AND groupId = ? AND deletedAt IS NULL
        `).run(next.projectId, next.kind, next.updatedAt, next.owner, next.id);
        if (existing.legacyCategoryId) {
          database.prepare(`
            UPDATE asset_library_categories
            SET name = ?, kind = ?, updatedAt = ?
            WHERE owner = ? AND id = ?
          `).run(next.name, next.kind, next.updatedAt, next.owner, existing.legacyCategoryId);
        }
        return findGroupRow(database, next.owner, next.id);
      }, options.transactionDatabase);
    },
    async softDeleteGroup(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findGroupRow(database, normalizedOwner, id, "all");
        if (!existing) return null;
        if (existing.deletedAt) return existing;
        assertGroupVersion(existing, options.expectedUpdatedAt);
        const deletedAt = normalizeTimestamp(options.now);
        const purgeAt = trashPurgeAt(deletedAt, options.retentionDays);
        database.prepare(`
          UPDATE asset_library_groups
          SET deletedAt = ?, purgeAt = ?, updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(deletedAt, purgeAt, nextGroupTimestamp(existing.updatedAt, deletedAt), normalizedOwner, existing.id);
        const children = database.prepare("SELECT id, updatedAt FROM asset_library_groups WHERE owner = ? AND parentGroupId = ? AND deletedAt IS NULL").all(normalizedOwner, existing.id);
        const promote = database.prepare("UPDATE asset_library_groups SET parentGroupId = NULL, updatedAt = ? WHERE owner = ? AND id = ?");
        for (const child of children) promote.run(nextGroupTimestamp(child.updatedAt, deletedAt), normalizedOwner, child.id);
        database.prepare(`
          UPDATE asset_library_items
          SET deletedAt = COALESCE(deletedAt, ?),
              purgeAt = COALESCE(purgeAt, ?),
              updatedAt = ?
          WHERE owner = ? AND groupId = ?
        `).run(deletedAt, purgeAt, deletedAt, normalizedOwner, existing.id);
        return findGroupRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async deleteGroup(owner, id, options = {}) {
      return this.softDeleteGroup(owner, id, options);
    },
    async restoreGroup(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findGroupRow(database, normalizedOwner, id, "all");
        if (!existing) return null;
        if (!existing.deletedAt) return existing;
        assertGroupVersion(existing, options.expectedUpdatedAt);
        const project = findProjectRow(database, normalizedOwner, existing.projectId, "active");
        if (!project) throw Object.assign(new Error("请先恢复所属项目，再恢复文件夹。"), { statusCode: 409 });
        const restoredAt = normalizeTimestamp(options.now);
        const parent = existing.parentGroupId ? findGroupRow(database, normalizedOwner, existing.parentGroupId, "active") : null;
        const parentId = parent?.projectId === existing.projectId ? parent.id : null;
        database.prepare(`
          UPDATE asset_library_groups
          SET deletedAt = NULL, purgeAt = NULL, parentGroupId = ?, updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(parentId, nextGroupTimestamp(existing.updatedAt, restoredAt), normalizedOwner, existing.id);
        database.prepare(`
          UPDATE asset_library_items
          SET deletedAt = NULL, purgeAt = NULL, updatedAt = ?
          WHERE owner = ? AND groupId = ? AND deletedAt = ?
        `).run(restoredAt, normalizedOwner, existing.id, existing.deletedAt);
        return findGroupRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async purgeGroup(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findGroupRow(database, normalizedOwner, id, "all");
        if (!existing) return null;
        if (options.requireTrashed !== false && !existing.deletedAt) return null;
        database.prepare(`
          UPDATE asset_library_items
          SET groupId = NULL, categoryId = NULL, updatedAt = ?
          WHERE owner = ? AND groupId = ?
        `).run(normalizeTimestamp(options.now), normalizedOwner, existing.id);
        database.prepare(`
          UPDATE asset_library_groups
          SET parentGroupId = NULL, updatedAt = ?
          WHERE owner = ? AND parentGroupId = ?
        `).run(normalizeTimestamp(options.now), normalizedOwner, existing.id);
        database.prepare("DELETE FROM asset_library_groups WHERE owner = ? AND id = ?")
          .run(normalizedOwner, existing.id);
        if (existing.legacyCategoryId) {
          database.prepare("DELETE FROM asset_library_categories WHERE owner = ? AND id = ?")
            .run(normalizedOwner, existing.legacyCategoryId);
        }
        return existing;
      }, options.transactionDatabase);
    },

    async listCategories(owner) {
      return this.listGroups(owner, { scope: "active" });
    },
    async createCategory(category) {
      const normalized = normalizeCategory(category);
      return runWrite(async (database) => {
        const projectId = ensureDefaultProject(database, normalized.owner);
        database.prepare(`
          INSERT INTO asset_library_categories (id, owner, name, kind, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          normalized.id,
          normalized.owner,
          normalized.name,
          normalized.kind,
          normalized.createdAt,
          normalized.updatedAt
        );
        const group = normalizeGroup({
          ...normalized,
          projectId,
          parentGroupId: null,
          legacyCategoryId: normalized.id
        });
        database.prepare(`
          INSERT INTO asset_library_groups (
            id, owner, projectId, name, kind, sortOrder, parentGroupId, legacyCategoryId,
            deletedAt, purgeAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...groupParams(group));
        return findGroupRow(database, normalized.owner, normalized.id);
      });
    },
    async findCategoryById(owner, id) {
      return this.findGroupById(owner, id, { scope: "active" });
    },
    async updateCategory(owner, id, patch = {}) {
      return this.updateGroup(owner, id, patch);
    },
    async deleteCategory(owner, id) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const group = findGroupRow(database, normalizedOwner, id, "all");
        const now = new Date().toISOString();
        database.prepare(`
          UPDATE asset_library_items
          SET groupId = NULL, categoryId = NULL, updatedAt = ?
          WHERE owner = ? AND (groupId = ? OR categoryId = ?)
        `).run(now, normalizedOwner, String(id || ""), String(id || ""));
        if (group) {
          database.prepare("DELETE FROM asset_library_groups WHERE owner = ? AND id = ?")
            .run(normalizedOwner, group.id);
        }
        const result = database.prepare("DELETE FROM asset_library_categories WHERE owner = ? AND id = ?")
          .run(normalizedOwner, String(id || ""));
        return Math.max(Number(result.changes || 0), group ? 1 : 0);
      });
    },

    async isGeneratedObjectReferenced({ file, historyIds = [] } = {}) {
      if (!file) return false;
      // Trashed assets still retain their media until the retention workflow purges them.
      const ids = historyIds.filter(Boolean);
      if (ids.length && requireDb().prepare(`SELECT 1 FROM asset_library_items
        WHERE sourceHistoryId IN (${ids.map(() => "?").join(",")}) LIMIT 1`).get(...ids)) return true;
      const escaped = escapeLike(file);
      const encoded = escapeLike(encodeURIComponent(file));
      return Boolean(requireDb().prepare(`SELECT 1 FROM asset_library_items
        WHERE cosObject = ? OR cosObject LIKE ? ESCAPE '\\'
          OR referenceUrl LIKE ? ESCAPE '\\' OR thumbnailUrl LIKE ? ESCAPE '\\'
        LIMIT 1`).get(file, `%/${escaped}`, `%${encoded}%`, `%${encoded}%`));
    },
    async listAssets(owner, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 60)));
      const offset = Math.max(0, Math.floor(Number(options.offset) || 0));
      const clauses = ["item.owner = ?"];
      const params = [normalizedOwner];
      const scope = normalizeAssetScope(options.scope);
      if (scope === "active") clauses.push("item.deletedAt IS NULL");
      if (scope === "trash") clauses.push("item.deletedAt IS NOT NULL");
      if (scope === "active" && !options.includeVersionHistory) clauses.push(currentAssetVersionSql());
      const kind = normalizeKind(options.kind, "");
      if (kind) {
        clauses.push("item.kind = ?");
        params.push(kind);
      }
      const projectId = String(options.projectId || "").trim();
      if (projectId) {
        clauses.push("item.projectId = ?");
        params.push(projectId);
      }
      const projectAssignmentFilter = options.projectAssigned === true
        ? "assigned"
        : options.projectAssigned === false
          ? "unassigned"
          : String(options.projectAssigned ?? "").trim() === "1"
            ? "assigned"
            : String(options.projectAssigned ?? "").trim() === "0"
              ? "unassigned"
              : "";
      if (projectAssignmentFilter === "assigned") {
        clauses.push(`EXISTS (
          SELECT 1
          FROM asset_library_projects AS assignedProject
          WHERE assignedProject.owner = item.owner
            AND assignedProject.id = item.projectId
            AND assignedProject.isDefault = 0
            AND assignedProject.deletedAt IS NULL
        )`);
      }
      if (projectAssignmentFilter === "unassigned") {
        clauses.push(`NOT EXISTS (
          SELECT 1
          FROM asset_library_projects AS assignedProject
          WHERE assignedProject.owner = item.owner
            AND assignedProject.id = item.projectId
            AND assignedProject.isDefault = 0
            AND assignedProject.deletedAt IS NULL
        )`);
      }
      const groupId = String(options.groupId || options.categoryId || "").trim();
      if (groupId) {
        clauses.push("item.groupId = ?");
        params.push(groupId);
      }
      const mediaTypes = normalizeMediaTypeList(options.mediaTypes ?? options.mediaType);
      if (mediaTypes.length) {
        clauses.push(`item.mediaType IN (${mediaTypes.map(() => "?").join(", ")})`);
        params.push(...mediaTypes);
      }
      const sourceTypes = normalizeSourceTypeList(options.sourceTypes ?? options.sourceType);
      if (sourceTypes.length) {
        clauses.push(`item.sourceType IN (${sourceTypes.map(() => "?").join(", ")})`);
        params.push(...sourceTypes);
      }
      const processingStatus = normalizeProcessingStatus(options.processingStatus, "");
      if (processingStatus) {
        clauses.push("item.processingStatus = ?");
        params.push(processingStatus);
      }
      const createdFrom = normalizeAssetDateBoundary(options.createdFrom);
      const createdTo = normalizeAssetDateBoundary(options.createdTo);
      if (createdFrom) {
        clauses.push("item.createdAt >= ?");
        params.push(createdFrom);
      }
      if (createdTo) {
        clauses.push("item.createdAt < ?");
        params.push(createdTo);
      }
      const query = String(options.query || options.keyword || "").trim().slice(0, 120);
      if (query) {
        clauses.push("(item.name LIKE ? ESCAPE '\\' OR item.tagsJson LIKE ? ESCAPE '\\' OR item.notes LIKE ? ESCAPE '\\')");
        const pattern = `%${escapeLike(query)}%`;
        params.push(pattern, pattern, pattern);
      }
      const where = clauses.join(" AND ");
      const order = assetOrderClause(options.sort, scope, options.order);
      const rows = requireDb().prepare(`
        ${assetSelectSql()}
        WHERE ${where}
        ORDER BY ${order}
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset);
      const total = Number(requireDb().prepare(`
        SELECT COUNT(*) AS count
        FROM asset_library_items AS item
        WHERE ${where}
      `).get(...params)?.count || 0);
      return { assets: rows.map(rowToAsset), total, limit, offset };
    },
    // Internal access routing metadata. All media/content access still uses a checked owner.
    ownerOfAsset(id) {
      return requireDb().prepare("SELECT owner FROM asset_library_items WHERE id=? AND owner LIKE 'team:%' LIMIT 1").get(String(id||''))?.owner || null;
    },
    ownerOfUpload(id) {
      return requireDb().prepare("SELECT owner FROM asset_library_upload_sessions WHERE id=? AND owner LIKE 'team:%' LIMIT 1").get(String(id||''))?.owner || null;
    },
    async findAssetById(owner, id, options = {}) {
      return findAssetRow(
        options.transactionDatabase || requireDb(),
        normalizeOwner(owner),
        id,
        normalizeAssetScope(options.scope, "all")
      );
    },
    async listProtectionManifest(options = {}) {
      const database = options.transactionDatabase || requireDb();
      const clauses = [];
      const params = [];
      if (options.owner) {
        clauses.push("owner = ?");
        params.push(normalizeOwner(options.owner));
      }
      if (options.protectionStatus) {
        clauses.push("protectionStatus = ?");
        params.push(String(options.protectionStatus));
      }
      const limit = Math.max(1, Math.min(10_000, Number(options.limit) || 1_000));
      const rows = database.prepare(`
        SELECT *
        FROM asset_library_items
        ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
        ORDER BY updatedAt ASC, id ASC
        LIMIT ?
      `).all(...params, limit);
      return rows.map((row) => mediaProtectionManifest(rowToAsset(row)));
    },
    async findAssetBySource(owner, source = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const sourceType = normalizeSourceType(source.sourceType);
      const sourceRecordId = String(source.sourceRecordId || source.sourceHistoryId || "").trim();
      const sourceArtifactId = String(source.sourceArtifactId || "").trim();
      if (!sourceRecordId) return null;
      const clauses = ["item.owner = ?", "item.sourceType = ?", "item.sourceRecordId = ?"];
      const params = [normalizedOwner, sourceType, sourceRecordId];
      if (sourceArtifactId) {
        clauses.push("item.sourceArtifactId = ?");
        params.push(sourceArtifactId);
      }
      const scope = normalizeAssetScope(options.scope, "all");
      if (scope === "active") clauses.push("item.deletedAt IS NULL");
      if (scope === "trash") clauses.push("item.deletedAt IS NOT NULL");
      return rowToAsset((options.transactionDatabase || requireDb()).prepare(`
        ${assetSelectSql()}
        WHERE ${clauses.join(" AND ")}
        ORDER BY item.createdAt ASC
        LIMIT 1
      `).get(...params));
    },
    async createAssets(assets, options = {}) {
      const input = Array.isArray(assets) ? assets : [];
      if (input.length > ASSET_LIBRARY_BATCH_LIMIT) {
        throw new Error(`Asset library batch is limited to ${ASSET_LIBRARY_BATCH_LIMIT} items`);
      }
      const normalizedAssets = input.map((asset) => normalizeAsset({
        ...asset,
        deletedAt: null,
        purgeAt: null
      }));
      validateAssets(normalizedAssets);
      const resultItems = await runWrite(async (database) => {
        materializeAssetHierarchy(database, normalizedAssets);
        if (options.requireRealProject) validateRealAssetProjects(database, normalizedAssets);
        validateAssetHierarchy(database, normalizedAssets);
        const results = [];
        for (const normalized of normalizedAssets) {
          const existing = findReusableAsset(database, normalized);
          if (existing) {
            if (existing.deletedAt) {
              const restoredAt = normalized.updatedAt || new Date().toISOString();
              database.prepare(`
                UPDATE asset_library_items
                SET deletedAt = NULL, purgeAt = NULL, updatedAt = ?
                WHERE owner = ? AND id = ?
              `).run(restoredAt, existing.owner, existing.id);
              results.push({
                status: "restored",
                asset: findAssetRow(database, existing.owner, existing.id)
              });
            } else {
              results.push({ status: "reused", asset: existing });
            }
            continue;
          }
          database.prepare(`
            INSERT INTO asset_library_items (
              id, owner, name, kind, categoryId, sourceType, sourceHistoryId,
              referenceUrl, thumbnailUrl, width, height, bytes, mime, tagsJson,
              notes, referenceFile, deletedAt, purgeAt, idempotencyKey, createdAt, updatedAt,
              projectId, groupId, mediaType, cosObject, previewObject, durationMs, fps, sha256,
              processingStatus, processingError, sourceRecordId, sourceArtifactId,
              objectVersion, objectEtag, objectLastModified, onlineStatus, chengduStatus,
              nasStatus, protectionStatus, protectionUpdatedAt, thumbnailObject,
              derivativeVersion, derivativeStatus, derivativeError
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
          `).run(...assetParams(normalized));
          results.push({
            status: "created",
            asset: findAssetRow(database, normalized.owner, normalized.id)
          });
        }
        return results;
      }, options.transactionDatabase);
      return summarizeBatch(resultItems);
    },
    async createAsset(asset, options = {}) {
      const result = await this.createAssets([asset], options);
      return result.items[0]?.asset || null;
    },
    async updateAsset(owner, id, patch = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findAssetRow(database, normalizedOwner, id, "active");
        if (!existing) return null;
        const next = normalizeAsset({
          ...existing,
          ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)),
          id: existing.id,
          owner: normalizedOwner,
          deletedAt: null,
          purgeAt: null,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString()
        });
        if (database.prepare("SELECT 1 FROM asset_library_versions WHERE owner = ? AND assetId = ?").get(normalizedOwner, existing.id)) {
          if (VERSION_CONTENT_FIELDS.some(key => String(next[key] ?? "") !== String(existing[key] ?? ""))) {
            throw assetVersionError(409, "版本原文件和来源已固定，请将新素材添加为新版本。", "ASSET_VERSION_IMMUTABLE");
          }
        }
        materializeAssetHierarchy(database, [next]);
        validateAssetHierarchy(database, [next]);
        database.prepare(`
          UPDATE asset_library_items
          SET name = ?, kind = ?, categoryId = ?, sourceType = ?, sourceHistoryId = ?,
              referenceUrl = ?, thumbnailUrl = ?, width = ?, height = ?, bytes = ?, mime = ?,
              tagsJson = ?, notes = ?, referenceFile = ?, idempotencyKey = ?, updatedAt = ?,
              projectId = ?, groupId = ?, mediaType = ?, cosObject = ?, previewObject = ?,
              durationMs = ?, fps = ?, sha256 = ?, processingStatus = ?, processingError = ?,
              sourceRecordId = ?, sourceArtifactId = ?, objectVersion = ?, objectEtag = ?,
              objectLastModified = ?, onlineStatus = ?, chengduStatus = ?, nasStatus = ?,
              protectionStatus = ?, protectionUpdatedAt = ?, thumbnailObject = ?,
              derivativeVersion = ?, derivativeStatus = ?, derivativeError = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL
        `).run(
          next.name,
          next.kind,
          next.groupId && next.legacyCategoryId ? next.groupId : null,
          next.sourceType,
          next.sourceHistoryId,
          next.referenceUrl,
          next.thumbnailUrl,
          next.width,
          next.height,
          next.bytes,
          next.mime,
          JSON.stringify(next.tags),
          next.notes,
          next.referenceFile,
          next.idempotencyKey,
          next.updatedAt,
          next.projectId,
          next.groupId,
          next.mediaType,
          next.cosObject,
          next.previewObject,
          next.durationMs,
          next.fps,
          next.sha256,
          next.processingStatus,
          next.processingError,
          next.sourceRecordId,
          next.sourceArtifactId,
          next.objectVersion,
          next.objectEtag,
          next.objectLastModified,
          next.onlineStatus,
          next.chengduStatus,
          next.nasStatus,
          next.protectionStatus,
          next.protectionUpdatedAt,
          next.thumbnailObject,
          next.derivativeVersion,
          next.derivativeStatus,
          next.derivativeError,
          next.owner,
          next.id
        );
        return findAssetRow(database, next.owner, next.id);
      }, options.transactionDatabase);
    },
    async softDeleteAsset(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const assetId = String(id || "");
      return runWrite(async (database) => {
        const existing = findAssetRow(database, normalizedOwner, assetId);
        if (!existing) return null;
        if (existing.deletedAt) return existing;
        const deletedAt = normalizeTimestamp(options.now);
        const purgeAt = trashPurgeAt(deletedAt, options.retentionDays);
        database.prepare(`
          UPDATE asset_library_items
          SET deletedAt = ?, purgeAt = ?, updatedAt = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL
        `).run(deletedAt, purgeAt, deletedAt, normalizedOwner, assetId);
        return findAssetRow(database, normalizedOwner, assetId);
      }, options.transactionDatabase);
    },
    async deleteAsset(owner, id, options = {}) {
      return this.softDeleteAsset(owner, id, options);
    },
    async restoreAsset(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const assetId = String(id || "");
      return runWrite(async (database) => {
        const existing = findAssetRow(database, normalizedOwner, assetId);
        if (!existing) return null;
        if (!existing.deletedAt) return existing;
        if (!findProjectRow(database, normalizedOwner, existing.projectId, "active")) {
          throw new Error("Asset library project must be restored first");
        }
        if (existing.groupId && !findGroupRow(database, normalizedOwner, existing.groupId, "active")) {
          throw new Error("Asset library group must be restored first");
        }
        const restoredAt = normalizeTimestamp(options.now);
        database.prepare(`
          UPDATE asset_library_items
          SET deletedAt = NULL, purgeAt = NULL, updatedAt = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NOT NULL
        `).run(restoredAt, normalizedOwner, assetId);
        return findAssetRow(database, normalizedOwner, assetId);
      }, options.transactionDatabase);
    },
    async purgeAsset(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const assetId = String(id || "");
      return runWrite(async (database) => {
        const existing = findAssetRow(database, normalizedOwner, assetId);
        if (!existing) return null;
        if (options.requireTrashed !== false && !existing.deletedAt) return null;
        if (database.prepare("SELECT 1 FROM asset_library_versions WHERE owner = ? AND assetId = ?").get(normalizedOwner, assetId)) {
          throw assetVersionError(409, "素材仍由版本历史保留，不能永久删除。", "ASSET_VERSION_RETAINED");
        }
        database.prepare("DELETE FROM asset_library_processing_jobs WHERE owner = ? AND assetId = ?")
          .run(normalizedOwner, assetId);
        database.prepare("DELETE FROM asset_library_items WHERE owner = ? AND id = ?")
          .run(normalizedOwner, assetId);
        return existing;
      }, options.transactionDatabase);
    },
    async listExpiredAssets(options = {}) {
      return listExpiredRows(requireDb(), "asset_library_items", rowToAsset, options, assetSelectSql());
    },
    async listExpiredGroups(options = {}) {
      return listExpiredRows(requireDb(), "asset_library_groups", rowToGroup, options);
    },
    async listExpiredProjects(options = {}) {
      return listExpiredRows(requireDb(), "asset_library_projects", rowToProject, options);
    },

    async assetVersions(owner, assetId, options = {}) {
      return readAssetVersions(options.transactionDatabase || requireDb(), normalizeOwner(owner), String(assetId || ""));
    },
    async assetVersionMedia(owner, assetId, versionId) {
      const database = requireDb(), normalizedOwner = normalizeOwner(owner);
      const version = database.prepare("SELECT * FROM asset_library_versions WHERE owner = ? AND id = ? AND assetId = ?").get(normalizedOwner, String(versionId || ""), String(assetId || ""));
      if (!version) return null;
      return versionAsset(database, version);
    },
    async pinAssetVersion(owner, assetId, { actor, proof, transactionDatabase } = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(database => {
        const asset = findAssetRow(database, normalizedOwner, String(assetId || ""), "active");
        if (!asset) throw assetVersionError(404, "主体原文件不存在或无权访问。", "ASSET_VERSION_NOT_FOUND");
        if (!String(actor || "").trim() || !proof || !/^[a-f0-9]{64}$/.test(proof.verifiedSha256 || "") || VERSION_CONTENT_FIELDS.some(key => key === "sha256"
          ? Boolean(asset.sha256 && asset.sha256 !== proof.verifiedSha256)
          : String(asset[key] ?? "") !== String(proof[key] ?? ""))) throw assetVersionError(409, "主体原文件在校验期间变化，请刷新。", "ASSET_VERSION_CONTENT_DRIFT");
        validateProject(database, normalizedOwner, asset.projectId);
        const now = new Date().toISOString();
        if (!asset.sha256) {
          database.prepare("UPDATE asset_library_items SET sha256 = ?, updatedAt = ? WHERE owner = ? AND id = ?").run(proof.verifiedSha256, now, normalizedOwner, asset.id);
          asset.sha256 = proof.verifiedSha256;
        }
        validateVersionSource(asset);
        let version = database.prepare("SELECT * FROM asset_library_versions WHERE owner = ? AND assetId = ?").get(normalizedOwner, asset.id);
        if (!version) {
          const id = "av-" + randomUUID();
          database.prepare("INSERT INTO asset_library_version_families(id,owner,projectId,mediaType,currentVersionId,revision,createdAt,updatedAt,updatedBy) VALUES(?,?,?,?,?,0,?,?,?)")
            .run(asset.id, normalizedOwner, asset.projectId, asset.mediaType, id, now, now, actor);
          insertAssetVersion(database, asset.id, asset, id, 1, "主体锁定原版", "", actor, now);
          version = database.prepare("SELECT * FROM asset_library_versions WHERE owner = ? AND id = ?").get(normalizedOwner, id);
        }
        const verified = versionAsset(database, version);
        return { assetId: verified.id, assetVersionId: version.id, familyId: version.familyId, sha256: verified.sha256, bytes: verified.bytes };
      }, transactionDatabase);
    },
    async assetVersionOperation(owner, assetId, input, options = {}) {
      const normalizedOwner = normalizeOwner(owner), database = requireDb();
      if (!findAssetRow(database, normalizedOwner, String(assetId || ""))) return null;
      const { operationId, requestSha256 } = normalizeAssetVersionCommand(assetId, input, options.actor);
      const receipt = database.prepare("SELECT requestSha256,resultJson FROM asset_library_version_receipts WHERE owner = ? AND operationId = ?").get(normalizedOwner, operationId);
      if (!receipt) return null;
      if (receipt.requestSha256 !== requestSha256) throw assetVersionError(409, "该操作编号已用于不同的版本操作。", "ASSET_VERSION_OPERATION_CONFLICT");
      return { ...readAssetVersions(database, normalizedOwner, String(assetId)), replayed: true, operationReceipt: JSON.parse(receipt.resultJson) };
    },
    async mutateAssetVersion(owner, assetId, input = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner), actor = String(options.actor || "").trim();
      const { command, operationId, requestSha256 } = normalizeAssetVersionCommand(assetId, input, actor);
      return runWrite(async database => {
        const asset = findAssetRow(database, normalizedOwner, command.assetId);
        if (!asset) return null;
        const receipt = database.prepare("SELECT * FROM asset_library_version_receipts WHERE owner = ? AND operationId = ?").get(normalizedOwner, operationId);
        if (receipt) {
          if (receipt.requestSha256 !== requestSha256) throw assetVersionError(409, "该操作编号已用于不同的版本操作。", "ASSET_VERSION_OPERATION_CONFLICT");
          return { ...readAssetVersions(database, normalizedOwner, command.assetId), replayed: true, operationReceipt: JSON.parse(receipt.resultJson) };
        }
        let family = assetVersionFamily(database, normalizedOwner, asset.id);
        if ((family?.revision || 0) !== command.expectedRevision) throw assetVersionError(409, "素材版本已变化，请刷新后再操作。", "ASSET_VERSION_CONFLICT");
        validateProject(database, normalizedOwner, asset.projectId);
        const now = new Date().toISOString();
        let fromVersionId = family?.currentVersionId || "", toVersionId;
        const currentEntry = family ? database.prepare("SELECT assetId FROM asset_library_versions WHERE owner = ? AND id = ? AND familyId = ?").get(normalizedOwner, family.currentVersionId, family.id) : null;
        const placement = currentEntry ? findAssetRow(database, normalizedOwner, currentEntry.assetId) : asset;
        if (!placement) throw assetVersionError(409, "当前版本记录不完整，请刷新后核对。", "ASSET_VERSION_CONTENT_DRIFT");
        const keepPlacement = target => {
          const group = placement.groupId ? findGroupRow(database, normalizedOwner, placement.groupId, "active") : null;
          const groupId = group?.projectId === placement.projectId && group.kind === placement.kind ? group.id : null;
          database.prepare("UPDATE asset_library_items SET kind = ?, groupId = ?, categoryId = ?, updatedAt = ? WHERE owner = ? AND id = ?")
            .run(placement.kind, groupId, groupId ? group.legacyCategoryId || null : null, now, normalizedOwner, target.id);
          target.kind = placement.kind; target.groupId = groupId || ""; target.categoryId = groupId || ""; target.updatedAt = now;
        };
        if (command.action === "append") {
          if (asset.deletedAt) throw assetVersionError(409, "请先恢复素材，再添加版本。", "ASSET_VERSION_TRASHED");
          const candidate = findAssetRow(database, normalizedOwner, command.targetAssetId, "active");
          if (!candidate) throw assetVersionError(404, "新版本素材不存在或无权访问。", "ASSET_VERSION_NOT_FOUND");
          if (candidate.projectId !== asset.projectId || candidate.mediaType !== asset.mediaType) throw assetVersionError(422, "新版本必须属于同一项目和同一媒体类型。", "ASSET_VERSION_SCOPE_MISMATCH");
          if (candidate.id === asset.id || assetVersionFamily(database, normalizedOwner, candidate.id)) throw assetVersionError(409, "该素材已在版本历史中，请直接选择对应版本。", "ASSET_VERSION_ALREADY_LINKED");
          if (options.verifiedSources) {
            for (const source of [asset, candidate]) {
              const proof = options.verifiedSources.find(item => item.id === source.id);
              if (!proof || !/^[a-f0-9]{64}$/.test(proof.verifiedSha256 || "") || VERSION_CONTENT_FIELDS.some(key => key === "sha256"
                ? Boolean(source.sha256 && source.sha256 !== proof.verifiedSha256)
                : String(source[key] ?? "") !== String(proof[key] ?? ""))) {
                throw assetVersionError(409, "素材原文件在校验期间发生变化，请刷新后重试。", "ASSET_VERSION_CONTENT_DRIFT");
              }
              if (!source.sha256) {
                database.prepare("UPDATE asset_library_items SET sha256 = ?, updatedAt = ? WHERE owner = ? AND id = ?").run(proof.verifiedSha256, now, normalizedOwner, source.id);
                source.sha256 = proof.verifiedSha256; source.updatedAt = now;
              }
            }
          }
          validateVersionSource(asset); validateVersionSource(candidate);
          if (!family) {
            const initialId = "av-" + randomUUID();
            database.prepare("INSERT INTO asset_library_version_families(id,owner,projectId,mediaType,currentVersionId,revision,createdAt,updatedAt,updatedBy) VALUES(?,?,?,?,?,0,?,?,?)")
              .run(asset.id, normalizedOwner, asset.projectId, asset.mediaType, initialId, now, now, actor);
            insertAssetVersion(database, asset.id, asset, initialId, 1, "初始版本", "", actor, now);
            family = assetVersionFamily(database, normalizedOwner, asset.id);
            fromVersionId = initialId;
          }
          const count = Number(database.prepare("SELECT COUNT(*) AS count FROM asset_library_versions WHERE owner = ? AND familyId = ?").get(normalizedOwner, family.id).count);
          if (count >= 200) throw assetVersionError(409, "该素材已达到200个保留版本。", "ASSET_VERSION_LIMIT");
          toVersionId = "av-" + randomUUID();
          keepPlacement(candidate);
          insertAssetVersion(database, family.id, candidate, toVersionId, count + 1, command.label || `版本 ${count + 1}`, command.note, actor, now);
        } else {
          if (!family) throw assetVersionError(409, "素材尚无其他版本。", "ASSET_VERSION_NOT_INITIALIZED");
          const version = database.prepare("SELECT * FROM asset_library_versions WHERE owner = ? AND familyId = ? AND id = ?").get(normalizedOwner, family.id, command.versionId);
          if (!version) throw assetVersionError(404, "此版本不存在或不属于当前素材。", "ASSET_VERSION_NOT_FOUND");
          const selected = versionAsset(database, version);
          if (selected.deletedAt) throw assetVersionError(409, "请先从回收站恢复该版本素材。", "ASSET_VERSION_TRASHED");
          validateProject(database, normalizedOwner, selected.projectId);
          toVersionId = version.id;
          if (toVersionId !== fromVersionId) keepPlacement(selected);
        }
        if (toVersionId !== fromVersionId) {
          database.prepare("UPDATE asset_library_version_families SET currentVersionId = ?, revision = revision + 1, updatedAt = ?, updatedBy = ? WHERE owner = ? AND id = ?")
            .run(toVersionId, now, actor, normalizedOwner, family.id);
        }
        const result = readAssetVersions(database, normalizedOwner, asset.id);
        const operationReceipt = { operationId, familyId: family.id, action: command.action, fromVersionId,
          toVersionId, revision: result.revision, actor, createdAt: now };
        database.prepare("INSERT INTO asset_library_version_receipts(owner,operationId,familyId,action,fromVersionId,toVersionId,revision,requestSha256,resultJson,actor,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
          .run(normalizedOwner, operationId, family.id, command.action, fromVersionId, toVersionId, result.revision, requestSha256, JSON.stringify(operationReceipt), actor, now);
        return { ...readAssetVersions(database, normalizedOwner, asset.id), replayed: false, operationReceipt };
      }, options.transactionDatabase);
    },

    async createUploadSession(session, options = {}) {
      const base = normalizeUploadSession(session);
      if (!base.id || !base.objectKey || !base.expiresAt) {
        throw new Error("Asset upload session requires id, objectKey, and expiresAt");
      }
      return runWrite(async (database) => {
        const projectId = base.projectId || ensureDefaultProject(database, base.owner);
        if (options.requireRealProject) validateRealProject(database, base.owner, projectId);
        else validateProject(database, base.owner, projectId);
        if (base.groupId) validateGroup(database, base.owner, base.groupId, projectId);
        const normalized = { ...base, projectId };
        database.prepare(`
          INSERT INTO asset_library_upload_sessions (
            id, owner, projectId, groupId, name, mediaType, declaredMime, declaredBytes,
            observedMime, observedBytes, objectKey, multipartUploadId, partSize, partsJson,
            status, error, expiresAt, completedAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...uploadSessionParams(normalized));
        return findUploadSessionRow(database, normalized.owner, normalized.id);
      }, options.transactionDatabase);
    },
    async findUploadSession(owner, id, options = {}) {
      return findUploadSessionRow(
        options.transactionDatabase || requireDb(),
        normalizeOwner(owner),
        id
      );
    },
    async updateUploadSession(owner, id, patch = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findUploadSessionRow(database, normalizedOwner, id);
        if (!existing) return null;
        const next = normalizeUploadSession({
          ...existing,
          ...patch,
          id: existing.id,
          owner: existing.owner,
          projectId: existing.projectId,
          groupId: existing.groupId,
          name: existing.name,
          mediaType: existing.mediaType,
          declaredMime: existing.declaredMime,
          declaredBytes: existing.declaredBytes,
          objectKey: existing.objectKey,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString()
        });
        database.prepare(`
          UPDATE asset_library_upload_sessions
          SET observedMime = ?, observedBytes = ?, multipartUploadId = ?, partSize = ?,
              partsJson = ?, status = ?, error = ?, expiresAt = ?, completedAt = ?, updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(
          next.observedMime,
          next.observedBytes,
          next.multipartUploadId,
          next.partSize,
          JSON.stringify(next.parts),
          next.status,
          next.error,
          next.expiresAt,
          next.completedAt,
          next.updatedAt,
          normalizedOwner,
          existing.id
        );
        return findUploadSessionRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async listUploadSessions(owner, options = {}) {
      const clauses = ["owner = ?"];
      const params = [normalizeOwner(owner)];
      const status = normalizeUploadStatus(options.status, "");
      if (status) {
        clauses.push("status = ?");
        params.push(status);
      }
      if (options.expiredBefore) {
        clauses.push("expiresAt <= ?");
        params.push(normalizeTimestamp(options.expiredBefore));
      }
      const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 100)));
      return requireDb().prepare(`
        SELECT *
        FROM asset_library_upload_sessions
        WHERE ${clauses.join(" AND ")}
        ORDER BY updatedAt ASC
        LIMIT ?
      `).all(...params, limit).map(rowToUploadSession);
    },
    async deleteUploadSession(owner, id, options = {}) {
      return runWrite(async (database) => {
        const existing = findUploadSessionRow(database, normalizeOwner(owner), id);
        if (!existing) return null;
        database.prepare("DELETE FROM asset_library_upload_sessions WHERE owner = ? AND id = ?")
          .run(existing.owner, existing.id);
        return existing;
      }, options.transactionDatabase);
    },

    async createProcessingJob(job, options = {}) {
      const normalized = normalizeProcessingJob(job);
      if (!normalized.id || !normalized.assetId || !normalized.type) {
        throw new Error("Asset processing job requires id, assetId, and type");
      }
      return runWrite(async (database) => {
        const asset = findAssetRow(database, normalized.owner, normalized.assetId, "active");
        if (!asset) throw new Error("Asset processing job asset was not found");
        database.prepare(`
          INSERT INTO asset_library_processing_jobs (
            id, owner, assetId, type, status, attempts, maxAttempts, payloadJson, resultJson,
            error, nextAttemptAt, leaseUntil, startedAt, completedAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...processingJobParams(normalized));
        return findProcessingJobRow(database, normalized.owner, normalized.id);
      }, options.transactionDatabase);
    },
    async findProcessingJob(owner, id, options = {}) {
      return findProcessingJobRow(
        options.transactionDatabase || requireDb(),
        normalizeOwner(owner),
        id
      );
    },
    async listProcessingJobs(owner, options = {}) {
      const clauses = ["owner = ?"];
      const params = [normalizeOwner(owner)];
      const status = normalizeJobStatus(options.status, "");
      if (status) {
        clauses.push("status = ?");
        params.push(status);
      }
      if (String(options.assetId || "").trim()) {
        clauses.push("assetId = ?");
        params.push(String(options.assetId).trim());
      }
      const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 100)));
      return requireDb().prepare(`
        SELECT *
        FROM asset_library_processing_jobs
        WHERE ${clauses.join(" AND ")}
        ORDER BY updatedAt DESC
        LIMIT ?
      `).all(...params, limit).map(rowToProcessingJob);
    },
    async ensureMediaJob(job, options = {}) {
      const normalized = normalizeProcessingJob({ ...job, status: "queued" });
      if (!normalized.id || !normalized.assetId || !normalized.type) {
        throw new Error("Asset processing job requires id, assetId, and type");
      }
      return runWrite(async (database) => {
        const asset = findAssetRow(database, normalized.owner, normalized.assetId, "active");
        if (!asset) throw new Error("Asset processing job asset was not found");
        const existing = rowToProcessingJob(database.prepare(`
          SELECT * FROM asset_library_processing_jobs WHERE id = ?
        `).get(normalized.id));
        if (existing) {
          if (existing.owner !== normalized.owner || existing.assetId !== normalized.assetId || existing.type !== normalized.type) {
            throw new Error("Asset processing job id conflicts with another job");
          }
          if (options.requeueTerminal && ["completed", "failed", "cancelled"].includes(existing.status)) {
            const now = new Date().toISOString();
            database.prepare(`
              UPDATE asset_library_processing_jobs
              SET status = 'queued', attempts = 0, payloadJson = ?, resultJson = '{}',
                  error = NULL, nextAttemptAt = NULL, leaseUntil = NULL, startedAt = NULL,
                  completedAt = NULL, updatedAt = ?
              WHERE owner = ? AND id = ?
            `).run(JSON.stringify(normalized.payload), now, normalized.owner, normalized.id);
            return { status: "requeued", job: findProcessingJobRow(database, normalized.owner, normalized.id) };
          }
          return { status: "reused", job: existing };
        }
        database.prepare(`
          INSERT INTO asset_library_processing_jobs (
            id, owner, assetId, type, status, attempts, maxAttempts, payloadJson, resultJson,
            error, nextAttemptAt, leaseUntil, startedAt, completedAt, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...processingJobParams(normalized));
        return { status: "created", job: findProcessingJobRow(database, normalized.owner, normalized.id) };
      }, options.transactionDatabase);
    },
    async findLosslessCache(sha256, options = {}) {
      const value = String(sha256 || "").trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(value)) return null;
      const row = (options.transactionDatabase || requireDb()).prepare(`
        SELECT * FROM asset_library_lossless_cache
        WHERE sha256 = ? AND status = 'verified'
      `).get(value);
      if (!row) return null;
      let verification = null;
      try { verification = JSON.parse(row.verificationJson || "null"); } catch {}
      return {
        sha256: row.sha256,
        originalBytes: Number(row.originalBytes),
        originalMime: row.originalMime,
        resultObjectKey: row.resultObjectKey || "",
        resultBytes: Number(row.resultBytes),
        resultMime: row.resultMime,
        compressed: Boolean(row.compressed),
        verification,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      };
    },
    async putLosslessCache(entry, options = {}) {
      const sha256 = String(entry?.sha256 || "").trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Lossless cache requires SHA-256");
      const now = new Date().toISOString();
      return runWrite(async (database) => {
        database.prepare(`
          INSERT INTO asset_library_lossless_cache (
            sha256, originalBytes, originalMime, resultObjectKey, resultBytes, resultMime,
            compressed, verificationJson, status, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'verified', ?, ?)
          ON CONFLICT(sha256) DO UPDATE SET
            originalBytes = excluded.originalBytes,
            originalMime = excluded.originalMime,
            resultObjectKey = excluded.resultObjectKey,
            resultBytes = excluded.resultBytes,
            resultMime = excluded.resultMime,
            compressed = excluded.compressed,
            verificationJson = excluded.verificationJson,
            status = 'verified',
            updatedAt = excluded.updatedAt
        `).run(
          sha256,
          Number(entry.originalBytes) || 0,
          String(entry.originalMime || "application/octet-stream"),
          String(entry.resultObjectKey || "") || null,
          Number(entry.resultBytes) || 0,
          String(entry.resultMime || entry.originalMime || "application/octet-stream"),
          entry.compressed ? 1 : 0,
          JSON.stringify(entry.verification || null),
          now,
          now
        );
        return this.findLosslessCache(sha256, { transactionDatabase: database });
      }, options.transactionDatabase);
    },
    async markAssetDerivativePending(owner, id, derivativeVersion, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      const normalizedVersion = String(derivativeVersion || "").trim().slice(0, 80);
      if (!normalizedVersion) throw new Error("Asset derivative version is required");
      return runWrite(async (database) => {
        const now = new Date().toISOString();
        database.prepare(`
          UPDATE asset_library_items
          SET processingStatus = 'pending', processingError = NULL,
              derivativeVersion = ?, derivativeStatus = 'pending', derivativeError = NULL,
              updatedAt = ?
          WHERE owner = ? AND id = ? AND deletedAt IS NULL
        `).run(normalizedVersion, now, normalizedOwner, String(id || ""));
        return findAssetRow(database, normalizedOwner, id, "active");
      }, options.transactionDatabase);
    },
    async listMissingGenerationImageDerivatives(options = {}) {
      const database = options.transactionDatabase || requireDb();
      const clauses = [
        "item.deletedAt IS NULL",
        "item.sourceType = 'generation'",
        "(item.mediaType IS NULL OR item.mediaType = '' OR item.mediaType = 'image')",
        "(item.thumbnailObject IS NULL OR TRIM(item.thumbnailObject) = '' OR item.previewObject IS NULL OR TRIM(item.previewObject) = '')"
      ];
      const params = [];
      if (String(options.owner || "").trim()) {
        clauses.push("item.owner = ?");
        params.push(normalizeOwner(options.owner));
      }
      const limit = Math.max(1, Math.min(10_000, Math.floor(Number(options.limit) || 1_000)));
      return database.prepare(`
        ${assetSelectSql()}
        WHERE ${clauses.join(" AND ")}
        ORDER BY item.owner ASC, item.createdAt ASC, item.id ASC
        LIMIT ?
      `).all(...params, limit).map(rowToAsset);
    },
    async enqueueMediaJob(job, options = {}) {
      return this.createProcessingJob({ ...job, status: "queued" }, options);
    },
    async findMediaJob(owner, id, options = {}) {
      return this.findProcessingJob(owner, id, options);
    },
    async listMediaJobs(owner, options = {}) {
      return this.listProcessingJobs(owner, options);
    },
    async updateMediaJob(owner, id, patch = {}, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProcessingJobRow(database, normalizedOwner, id);
        if (!existing) return null;
        const next = normalizeProcessingJob({
          ...existing,
          ...patch,
          id: existing.id,
          owner: existing.owner,
          assetId: existing.assetId,
          type: existing.type,
          createdAt: existing.createdAt,
          updatedAt: new Date().toISOString()
        });
        database.prepare(`
          UPDATE asset_library_processing_jobs
          SET status = ?, attempts = ?, maxAttempts = ?, payloadJson = ?, resultJson = ?,
              error = ?, nextAttemptAt = ?, leaseUntil = ?, startedAt = ?, completedAt = ?,
              updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(
          next.status,
          next.attempts,
          next.maxAttempts,
          JSON.stringify(next.payload),
          JSON.stringify(next.result),
          next.error,
          next.nextAttemptAt,
          next.leaseUntil,
          next.startedAt,
          next.completedAt,
          next.updatedAt,
          normalizedOwner,
          existing.id
        );
        return findProcessingJobRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async claimProcessingJob(options = {}) {
      return runWrite(async (database) => {
        const now = normalizeTimestamp(options.now);
        const clauses = [
          "status IN ('queued', 'processing')",
          "attempts < maxAttempts",
          "(nextAttemptAt IS NULL OR nextAttemptAt <= ?)",
          "(status = 'queued' OR leaseUntil IS NULL OR leaseUntil <= ?)"
        ];
        const params = [now, now];
        if (String(options.owner || "").trim()) {
          clauses.push("owner = ?");
          params.push(normalizeOwner(options.owner));
        }
        const row = database.prepare(`
          SELECT *
          FROM asset_library_processing_jobs
          WHERE ${clauses.join(" AND ")}
          ORDER BY createdAt ASC
          LIMIT 1
        `).get(...params);
        if (!row) return null;
        const leaseUntil = new Date(new Date(now).getTime() + normalizeLeaseMs(options.leaseMs)).toISOString();
        database.prepare(`
          UPDATE asset_library_processing_jobs
          SET status = 'processing',
              attempts = attempts + 1,
              leaseUntil = ?,
              startedAt = COALESCE(startedAt, ?),
              updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(leaseUntil, now, now, row.owner, row.id);
        return findProcessingJobRow(database, row.owner, row.id);
      }, options.transactionDatabase);
    },
    async completeProcessingJob(owner, id, result = {}, options = {}) {
      return updateProcessingJobTerminal(
        runWrite,
        owner,
        id,
        {
          status: "completed",
          result,
          error: "",
          nextAttemptAt: null,
          leaseUntil: null,
          completedAt: options.now
        },
        options
      );
    },
    async failProcessingJob(owner, id, error, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProcessingJobRow(database, normalizedOwner, id);
        if (!existing) return null;
        const exhausted = existing.attempts >= existing.maxAttempts || options.retry === false;
        const now = normalizeTimestamp(options.now);
        const nextAttemptAt = exhausted
          ? null
          : normalizeTimestamp(options.nextAttemptAt || new Date(new Date(now).getTime() + 30_000));
        database.prepare(`
          UPDATE asset_library_processing_jobs
          SET status = ?, error = ?, nextAttemptAt = ?, leaseUntil = NULL,
              completedAt = ?, updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(
          exhausted ? "failed" : "queued",
          normalizeError(error),
          nextAttemptAt,
          exhausted ? now : null,
          now,
          normalizedOwner,
          existing.id
        );
        return findProcessingJobRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },
    async retryProcessingJob(owner, id, options = {}) {
      const normalizedOwner = normalizeOwner(owner);
      return runWrite(async (database) => {
        const existing = findProcessingJobRow(database, normalizedOwner, id);
        if (!existing) return null;
        const now = normalizeTimestamp(options.now);
        database.prepare(`
          UPDATE asset_library_processing_jobs
          SET status = 'queued', attempts = 0, error = NULL, resultJson = '{}',
              nextAttemptAt = ?, leaseUntil = NULL, startedAt = NULL, completedAt = NULL,
              updatedAt = ?
          WHERE owner = ? AND id = ?
        `).run(now, now, normalizedOwner, existing.id);
        return findProcessingJobRow(database, normalizedOwner, existing.id);
      }, options.transactionDatabase);
    },

    close() {
      try {
        db?.close();
      } catch (error) {
        logger.warn?.(`Failed to close asset library store: ${error.message}`);
      } finally {
        db = null;
        transactionQueue = Promise.resolve();
      }
    }
  };
}

function createLegacyTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_categories (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(owner, kind, name)
    )
  `);
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_items (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      categoryId TEXT,
      sourceType TEXT NOT NULL,
      sourceHistoryId TEXT,
      referenceUrl TEXT NOT NULL,
      thumbnailUrl TEXT,
      width INTEGER,
      height INTEGER,
      fps REAL,
      bytes INTEGER,
      mime TEXT,
      tagsJson TEXT NOT NULL,
      notes TEXT,
      referenceFile TEXT,
      deletedAt TEXT,
      purgeAt TEXT,
      idempotencyKey TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (categoryId) REFERENCES asset_library_categories(id) ON DELETE SET NULL
    )
  `);
}

function createProjectTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_projects (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      isDefault INTEGER NOT NULL DEFAULT 0,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      deletedAt TEXT,
      purgeAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(owner, name)
    )
  `);
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_groups (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      projectId TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'other',
      sortOrder INTEGER NOT NULL DEFAULT 0,
      parentGroupId TEXT,
      legacyCategoryId TEXT,
      deletedAt TEXT,
      purgeAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(owner, projectId, name),
      FOREIGN KEY (projectId) REFERENCES asset_library_projects(id) ON DELETE CASCADE
    )
  `);
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_project_links (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      projectId TEXT NOT NULL,
      linkType TEXT NOT NULL,
      linkId TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(owner, projectId, linkType, linkId),
      FOREIGN KEY (projectId) REFERENCES asset_library_projects(id) ON DELETE CASCADE
    )
  `);
}

function createAssetVersionTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_version_families (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, projectId TEXT NOT NULL, mediaType TEXT NOT NULL,
      currentVersionId TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision >= 0),
      createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_library_versions (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, familyId TEXT NOT NULL, assetId TEXT NOT NULL,
      number INTEGER NOT NULL CHECK(number > 0), label TEXT NOT NULL, note TEXT NOT NULL,
      snapshotJson TEXT NOT NULL, snapshotSha256 TEXT NOT NULL, createdBy TEXT NOT NULL, createdAt TEXT NOT NULL,
      UNIQUE(owner, assetId), UNIQUE(owner, familyId, number),
      FOREIGN KEY(familyId) REFERENCES asset_library_version_families(id) ON DELETE RESTRICT,
      FOREIGN KEY(assetId) REFERENCES asset_library_items(id) ON DELETE RESTRICT
    );
    CREATE TABLE IF NOT EXISTS asset_library_version_receipts (
      owner TEXT NOT NULL, operationId TEXT NOT NULL, familyId TEXT NOT NULL, action TEXT NOT NULL,
      fromVersionId TEXT NOT NULL, toVersionId TEXT NOT NULL, revision INTEGER NOT NULL,
      requestSha256 TEXT NOT NULL, resultJson TEXT NOT NULL, actor TEXT NOT NULL, createdAt TEXT NOT NULL,
      PRIMARY KEY(owner, operationId)
    );
    CREATE INDEX IF NOT EXISTS idx_asset_library_versions_family ON asset_library_versions(owner, familyId, number);
    CREATE INDEX IF NOT EXISTS idx_asset_library_version_receipts_family ON asset_library_version_receipts(owner, familyId, createdAt);
  `);
}

function assetVersionError(statusCode, message, code) { return Object.assign(new Error(message), { statusCode, code, expose: true }); }
function versionDigest(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function normalizeAssetVersionCommand(assetId, input = {}, actor) {
  const command = { assetId: String(assetId || ""), action: String(input.action || ""),
    targetAssetId: String(input.targetAssetId || ""), versionId: String(input.versionId || ""),
    label: String(input.label || "").trim().slice(0, 120), note: String(input.note || "").trim().slice(0, 1000),
    expectedRevision: input.expectedRevision, actor: String(actor || "").trim() };
  const operationId = String(input.operationId || "");
  if (!command.actor || !/^[A-Za-z0-9._:-]{8,160}$/.test(operationId) || !["append", "select"].includes(command.action)
    || !Number.isSafeInteger(command.expectedRevision) || command.expectedRevision < 0) {
    throw assetVersionError(422, "需要有效的版本操作、操作编号和当前版本修订。", "ASSET_VERSION_REQUEST_INVALID");
  }
  return { command, operationId, requestSha256: versionDigest(command) };
}
function currentAssetVersionSql() {
  return `NOT EXISTS (SELECT 1 FROM asset_library_versions AS versionEntry
    JOIN asset_library_version_families AS versionFamily ON versionFamily.id = versionEntry.familyId AND versionFamily.owner = versionEntry.owner
    WHERE versionEntry.owner = item.owner AND versionEntry.assetId = item.id AND versionFamily.currentVersionId <> versionEntry.id)`;
}
function assetVersionFamily(database, owner, assetId) {
  return database.prepare(`SELECT family.* FROM asset_library_version_families AS family
    JOIN asset_library_versions AS entry ON entry.owner = family.owner AND entry.familyId = family.id
    WHERE entry.owner = ? AND entry.assetId = ?`).get(owner, assetId) || null;
}
function validateVersionSource(asset) {
  if (!/^[a-f0-9]{64}$/.test(asset.sha256 || "") || !(asset.cosObject || asset.referenceFile) || asset.deletedAt) {
    throw assetVersionError(422, "素材需要有已校验的原文件和完整SHA，才能保留为版本。", "ASSET_VERSION_SOURCE_UNVERIFIED");
  }
}
function insertAssetVersion(database, familyId, asset, id, number, label, note, actor, now) {
  const snapshot = { id: asset.id, name: asset.name, kind: asset.kind, width: asset.width, height: asset.height,
    durationMs: asset.durationMs, mime: asset.mime, ...Object.fromEntries(VERSION_CONTENT_FIELDS.map(key => [key, asset[key] ?? ""])) };
  database.prepare("INSERT INTO asset_library_versions(id,owner,familyId,assetId,number,label,note,snapshotJson,snapshotSha256,createdBy,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, asset.owner, familyId, asset.id, number, label, note, JSON.stringify(snapshot), versionDigest(snapshot), actor, now);
}
function versionAsset(database, version) {
  const snapshot = JSON.parse(version.snapshotJson);
  const asset = findAssetRow(database, version.owner, version.assetId);
  if (versionDigest(snapshot) !== version.snapshotSha256 || !asset || VERSION_CONTENT_FIELDS.some(key => String(asset[key] ?? "") !== String(snapshot[key] ?? ""))) {
    throw assetVersionError(409, "版本原文件与保留记录不一致，已停止读取。", "ASSET_VERSION_CONTENT_DRIFT");
  }
  return asset;
}
function readAssetVersions(database, owner, assetId) {
  const asset = findAssetRow(database, owner, assetId);
  if (!asset) return null;
  const family = assetVersionFamily(database, owner, assetId);
  if (!family) return { familyId: null, projectId: asset.projectId, revision: 0, currentVersionId: null,
    versions: [{ id: null, number: 1, label: "初始版本", note: "", asset, snapshot: null, isCurrent: true, createdBy: null, createdAt: asset.createdAt }], events: [] };
  const versions = database.prepare("SELECT * FROM asset_library_versions WHERE owner = ? AND familyId = ? ORDER BY number DESC").all(owner, family.id).map(version => {
    const current = versionAsset(database, version);
    const mediaUrl = `/api/asset-library/media?id=${encodeURIComponent(version.assetId)}&assetVersionId=${encodeURIComponent(version.id)}`;
    return { id: version.id, number: version.number, label: version.label, note: version.note, snapshot: JSON.parse(version.snapshotJson),
      snapshotSha256: version.snapshotSha256, asset: { ...current, originalUrl: mediaUrl + "&variant=original", previewUrl: mediaUrl + "&variant=preview", thumbnailUrl: mediaUrl + "&variant=thumbnail" },
      isCurrent: version.id === family.currentVersionId, createdBy: version.createdBy, createdAt: version.createdAt };
  });
  const events = database.prepare("SELECT operationId,action,fromVersionId,toVersionId,revision,actor,createdAt FROM asset_library_version_receipts WHERE owner = ? AND familyId = ? ORDER BY rowid DESC LIMIT 50").all(owner, family.id);
  return { familyId: family.id, projectId: family.projectId, mediaType: family.mediaType, revision: family.revision,
    currentVersionId: family.currentVersionId, updatedBy: family.updatedBy, updatedAt: family.updatedAt, versions, events };
}

function createUploadAndProcessingTables(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_upload_sessions (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      projectId TEXT NOT NULL,
      groupId TEXT,
      name TEXT NOT NULL,
      mediaType TEXT NOT NULL,
      declaredMime TEXT,
      declaredBytes INTEGER,
      observedMime TEXT,
      observedBytes INTEGER,
      objectKey TEXT NOT NULL,
      multipartUploadId TEXT,
      partSize INTEGER,
      partsJson TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      error TEXT,
      expiresAt TEXT NOT NULL,
      completedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )
  `);
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_processing_jobs (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      assetId TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      maxAttempts INTEGER NOT NULL DEFAULT 3,
      payloadJson TEXT NOT NULL DEFAULT '{}',
      resultJson TEXT NOT NULL DEFAULT '{}',
      error TEXT,
      nextAttemptAt TEXT,
      leaseUntil TEXT,
      startedAt TEXT,
      completedAt TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )
  `);
  database.exec(`
    CREATE TABLE IF NOT EXISTS asset_library_lossless_cache (
      sha256 TEXT PRIMARY KEY,
      originalBytes INTEGER NOT NULL,
      originalMime TEXT NOT NULL,
      resultObjectKey TEXT,
      resultBytes INTEGER NOT NULL,
      resultMime TEXT NOT NULL,
      compressed INTEGER NOT NULL DEFAULT 0,
      verificationJson TEXT NOT NULL,
      status TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )
  `);
}

function ensureLegacyColumns(database) {
  ensureColumn(database, "asset_library_items", "referenceFile", "TEXT");
  ensureColumn(database, "asset_library_items", "deletedAt", "TEXT");
  ensureColumn(database, "asset_library_items", "purgeAt", "TEXT");
  ensureColumn(database, "asset_library_items", "idempotencyKey", "TEXT");
}

function ensureProjectColumns(database) {
  ensureColumn(database, "asset_library_projects", "sortOrder", "INTEGER");
  ensureColumn(database, "asset_library_groups", "parentGroupId", "TEXT");
  const rows = database.prepare(`
    SELECT id, owner, isDefault, sortOrder
    FROM asset_library_projects
    ORDER BY owner ASC, isDefault DESC, updatedAt DESC, name ASC, id ASC
  `).all();
  const nextByOwner = new Map();
  const update = database.prepare("UPDATE asset_library_projects SET sortOrder = ? WHERE id = ?");
  for (const row of rows) {
    const owner = String(row.owner || "");
    const next = nextByOwner.get(owner) || 0;
    if (row.sortOrder === null || row.sortOrder === undefined) {
      update.run(row.isDefault ? 0 : next, row.id);
    }
    if (!row.isDefault) nextByOwner.set(owner, next + 1);
  }
}

function ensureMediaColumns(database) {
  ensureColumn(database, "asset_library_items", "projectId", "TEXT");
  ensureColumn(database, "asset_library_items", "groupId", "TEXT");
  ensureColumn(database, "asset_library_items", "mediaType", "TEXT");
  ensureColumn(database, "asset_library_items", "cosObject", "TEXT");
  ensureColumn(database, "asset_library_items", "previewObject", "TEXT");
  ensureColumn(database, "asset_library_items", "thumbnailObject", "TEXT");
  ensureColumn(database, "asset_library_items", "derivativeVersion", "TEXT");
  ensureColumn(database, "asset_library_items", "derivativeStatus", "TEXT");
  ensureColumn(database, "asset_library_items", "derivativeError", "TEXT");
  ensureColumn(database, "asset_library_items", "durationMs", "INTEGER");
  ensureColumn(database, "asset_library_items", "fps", "REAL");
  ensureColumn(database, "asset_library_items", "sha256", "TEXT");
  ensureColumn(database, "asset_library_items", "processingStatus", "TEXT");
  ensureColumn(database, "asset_library_items", "processingError", "TEXT");
  ensureColumn(database, "asset_library_items", "sourceRecordId", "TEXT");
  ensureColumn(database, "asset_library_items", "sourceArtifactId", "TEXT");
  ensureColumn(database, "asset_library_items", "objectVersion", "TEXT");
  ensureColumn(database, "asset_library_items", "objectEtag", "TEXT");
  ensureColumn(database, "asset_library_items", "objectLastModified", "TEXT");
  ensureColumn(database, "asset_library_items", "onlineStatus", "TEXT NOT NULL DEFAULT 'uploaded_unverified'");
  ensureColumn(database, "asset_library_items", "chengduStatus", "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn(database, "asset_library_items", "nasStatus", "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn(database, "asset_library_items", "protectionStatus", "TEXT NOT NULL DEFAULT 'uploaded_unverified'");
  ensureColumn(database, "asset_library_items", "protectionUpdatedAt", "TEXT");
}

function createIndexes(database) {
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_categories_owner_kind ON asset_library_categories(owner, kind, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_projects_owner_updated ON asset_library_projects(owner, deletedAt, updatedAt DESC)");
  database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_library_projects_owner_default ON asset_library_projects(owner) WHERE isDefault = 1");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_groups_owner_project ON asset_library_groups(owner, projectId, deletedAt, sortOrder, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_groups_parent ON asset_library_groups(owner, projectId, parentGroupId, deletedAt, sortOrder)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_links_owner_project ON asset_library_project_links(owner, projectId, linkType)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_updated ON asset_library_items(owner, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_kind ON asset_library_items(owner, kind, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_category ON asset_library_items(owner, categoryId, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_group ON asset_library_items(owner, projectId, groupId, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_media ON asset_library_items(owner, projectId, mediaType, processingStatus, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_protection ON asset_library_items(protectionStatus, updatedAt ASC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_deleted_updated ON asset_library_items(owner, deletedAt, updatedAt DESC)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_library_items_owner_purge ON asset_library_items(owner, purgeAt)");
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_library_items_owner_idempotency
    ON asset_library_items(owner, idempotencyKey)
    WHERE idempotencyKey IS NOT NULL AND idempotencyKey <> ''
  `);
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_library_items_owner_source
    ON asset_library_items(owner, sourceType, sourceRecordId, sourceArtifactId)
    WHERE sourceRecordId IS NOT NULL AND sourceRecordId <> ''
      AND sourceArtifactId IS NOT NULL AND sourceArtifactId <> ''
  `);
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_upload_sessions_owner_status ON asset_library_upload_sessions(owner, status, expiresAt)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_processing_jobs_claim ON asset_library_processing_jobs(status, nextAttemptAt, leaseUntil, createdAt)");
  database.exec("CREATE INDEX IF NOT EXISTS idx_asset_processing_jobs_owner_asset ON asset_library_processing_jobs(owner, assetId, updatedAt DESC)");
}

function migrateLegacyHierarchy(database) {
  const owners = database.prepare(`
    SELECT owner FROM asset_library_categories
    UNION
    SELECT owner FROM asset_library_items
  `).all().map((row) => normalizeOwner(row.owner)).filter(Boolean);
  for (const owner of owners) {
    const projectId = ensureDefaultProject(database, owner);
    const categories = database.prepare(`
      SELECT *
      FROM asset_library_categories
      WHERE owner = ?
      ORDER BY createdAt ASC
    `).all(owner);
    for (const category of categories) {
      database.prepare(`
        INSERT OR IGNORE INTO asset_library_groups (
          id, owner, projectId, name, kind, sortOrder, parentGroupId, legacyCategoryId,
          deletedAt, purgeAt, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)
      `).run(
        category.id,
        owner,
        projectId,
        category.name,
        normalizeKind(category.kind),
        0,
        category.id,
        category.createdAt,
        category.updatedAt
      );
    }
    database.prepare(`
      UPDATE asset_library_items
      SET projectId = COALESCE(NULLIF(projectId, ''), ?),
          groupId = COALESCE(NULLIF(groupId, ''), NULLIF(categoryId, '')),
          mediaType = COALESCE(NULLIF(mediaType, ''), 'image'),
          cosObject = COALESCE(NULLIF(cosObject, ''), NULLIF(referenceFile, '')),
          processingStatus = COALESCE(NULLIF(processingStatus, ''), 'ready'),
          sourceRecordId = COALESCE(NULLIF(sourceRecordId, ''), NULLIF(sourceHistoryId, ''))
      WHERE owner = ?
    `).run(projectId, owner);
  }
}

function ensureDefaultProject(database, owner) {
  const normalizedOwner = normalizeOwner(owner);
  const existing = database.prepare(`
    SELECT id
    FROM asset_library_projects
    WHERE owner = ? AND isDefault = 1
    LIMIT 1
  `).get(normalizedOwner);
  if (existing?.id) return existing.id;
  const now = new Date().toISOString();
  const id = defaultProjectId(normalizedOwner);
  database.prepare(`
    INSERT OR IGNORE INTO asset_library_projects (
      id, owner, name, description, isDefault, sortOrder, deletedAt, purgeAt, createdAt, updatedAt
    ) VALUES (?, ?, ?, '', 1, 0, NULL, NULL, ?, ?)
  `).run(id, normalizedOwner, "未归档素材", now, now);
  return id;
}

function defaultProjectId(owner) {
  return `unfiled-${createHash("sha256").update(String(owner || "")).digest("hex").slice(0, 24)}`;
}

function normalizeProject(value = {}) {
  const now = new Date().toISOString();
  return {
    id: String(value.id || "").trim(),
    owner: normalizeOwner(value.owner),
    name: normalizeName(value.name, "未命名项目", 80),
    description: String(value.description || "").trim().slice(0, 500),
    isDefault: Boolean(value.isDefault),
    sortOrder: Math.max(0, Number.parseInt(value.sortOrder, 10) || 0),
    deletedAt: normalizeNullableTimestamp(value.deletedAt),
    purgeAt: normalizeNullableTimestamp(value.purgeAt),
    createdAt: String(value.createdAt || now),
    updatedAt: String(value.updatedAt || now)
  };
}

function projectParams(project) {
  return [
    project.id,
    project.owner,
    project.name,
    project.description,
    project.isDefault ? 1 : 0,
    project.sortOrder,
    project.deletedAt,
    project.purgeAt,
    project.createdAt,
    project.updatedAt
  ];
}

function rowToProject(row) {
  if (!row) return null;
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    description: row.description || "",
    isDefault: Boolean(row.isDefault),
    sortOrder: Math.max(0, Number(row.sortOrder) || 0),
    groupCount: Math.max(0, Number(row.groupCount) || 0),
    assetCount: Math.max(0, Number(row.assetCount) || 0),
    status: row.deletedAt ? "trashed" : "active",
    deletedAt: row.deletedAt || "",
    purgeAt: row.purgeAt || "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function nextProjectSortOrder(database, owner) {
  const row = database.prepare(`
    SELECT MAX(sortOrder) AS maxSortOrder
    FROM asset_library_projects
    WHERE owner = ? AND deletedAt IS NULL AND isDefault = 0
  `).get(owner);
  return row?.maxSortOrder === null || row?.maxSortOrder === undefined
    ? 0
    : Math.max(0, Number(row.maxSortOrder) || 0) + 1;
}

function findProjectRow(database, owner, id, scope = "all") {
  const clauses = ["owner = ?", "id = ?"];
  if (scope === "active") clauses.push("deletedAt IS NULL");
  if (scope === "trash") clauses.push("deletedAt IS NOT NULL");
  return rowToProject(database.prepare(`
    SELECT *,
      (
        SELECT COUNT(*)
        FROM asset_library_groups AS assetGroup
        WHERE assetGroup.owner = project.owner
          AND assetGroup.projectId = project.id
          AND assetGroup.deletedAt IS NULL
      ) AS groupCount,
      (
        SELECT COUNT(*)
        FROM asset_library_items AS item
        WHERE item.owner = project.owner
          AND item.projectId = project.id
          AND item.deletedAt IS NULL
          AND ${currentAssetVersionSql()}
      ) AS assetCount
    FROM asset_library_projects AS project
    WHERE ${clauses.join(" AND ")}
  `).get(normalizeOwner(owner), String(id || "")));
}

function normalizeProjectLink(value = {}) {
  const now = new Date().toISOString();
  const projectId = String(value.projectId || "").trim();
  const linkType = normalizeLinkType(value.linkType);
  const linkId = String(value.linkId || "").trim().slice(0, 180);
  return {
    id: String(value.id || `link-${createHash("sha256").update(`${value.owner}\u0000${projectId}\u0000${linkType}\u0000${linkId}`).digest("hex").slice(0, 24)}`).trim(),
    owner: normalizeOwner(value.owner),
    projectId,
    linkType,
    linkId,
    createdAt: String(value.createdAt || now),
    updatedAt: String(value.updatedAt || now)
  };
}

function projectLinkParams(link) {
  return [link.id, link.owner, link.projectId, link.linkType, link.linkId, link.createdAt, link.updatedAt];
}

function rowToProjectLink(row) {
  if (!row) return null;
  return {
    id: row.id,
    owner: row.owner,
    projectId: row.projectId,
    linkType: normalizeLinkType(row.linkType),
    linkId: row.linkId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function normalizeLinkType(value) {
  const type = String(value || "").trim().toLowerCase();
  return ["requirement", "story", "video"].includes(type) ? type : "independent";
}

function normalizeGroup(value = {}) {
  const now = new Date().toISOString();
  return {
    id: String(value.id || "").trim(),
    owner: normalizeOwner(value.owner),
    projectId: String(value.projectId || "").trim(),
    name: normalizeName(value.name, "未命名资产组", 80),
    kind: normalizeKind(value.kind),
    sortOrder: finiteInteger(value.sortOrder) || 0,
    parentGroupId: String(value.parentGroupId || "").trim() || null,
    legacyCategoryId: String(value.legacyCategoryId || "").trim() || null,
    deletedAt: normalizeNullableTimestamp(value.deletedAt),
    purgeAt: normalizeNullableTimestamp(value.purgeAt),
    createdAt: String(value.createdAt || now),
    updatedAt: String(value.updatedAt || now)
  };
}

function groupParams(group) {
  return [
    group.id,
    group.owner,
    group.projectId,
    group.name,
    group.kind,
    group.sortOrder,
    group.parentGroupId,
    group.legacyCategoryId,
    group.deletedAt,
    group.purgeAt,
    group.createdAt,
    group.updatedAt
  ];
}

function rowToGroup(row) {
  if (!row) return null;
  return {
    id: row.id,
    owner: row.owner,
    projectId: row.projectId || "",
    projectName: row.projectName || "",
    name: row.name,
    kind: normalizeKind(row.kind),
    sortOrder: finiteInteger(row.sortOrder) || 0,
    parentGroupId: row.parentGroupId || "",
    legacyCategoryId: row.legacyCategoryId || "",
    assetCount: Math.max(0, Number(row.assetCount) || 0),
    status: row.deletedAt ? "trashed" : "active",
    deletedAt: row.deletedAt || "",
    purgeAt: row.purgeAt || "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function findGroupRow(database, owner, id, scope = "all") {
  const clauses = ["assetGroup.owner = ?", "assetGroup.id = ?"];
  if (scope === "active") clauses.push("assetGroup.deletedAt IS NULL");
  if (scope === "trash") clauses.push("assetGroup.deletedAt IS NOT NULL");
  return rowToGroup(database.prepare(`
    SELECT assetGroup.*, project.name AS projectName,
      (
        SELECT COUNT(*)
        FROM asset_library_items AS item
        WHERE item.owner = assetGroup.owner
          AND item.groupId = assetGroup.id
          AND ((assetGroup.deletedAt IS NULL AND item.deletedAt IS NULL)
            OR (assetGroup.deletedAt IS NOT NULL AND item.deletedAt IS NOT NULL))
          AND (assetGroup.deletedAt IS NOT NULL OR ${currentAssetVersionSql()})
      ) AS assetCount
    FROM asset_library_groups AS assetGroup
    LEFT JOIN asset_library_projects AS project
      ON project.owner = assetGroup.owner AND project.id = assetGroup.projectId
    WHERE ${clauses.join(" AND ")}
  `).get(normalizeOwner(owner), String(id || "")));
}

function normalizeCategory(value = {}) {
  const group = normalizeGroup(value);
  return {
    id: group.id,
    owner: group.owner,
    name: group.name,
    kind: group.kind,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt
  };
}

function normalizeAsset(value = {}) {
  const now = new Date().toISOString();
  const referenceUrl = String(value.referenceUrl || "").trim();
  const groupId = String(value.groupId || value.categoryId || "").trim() || null;
  const mediaType = normalizeMediaType(value.mediaType || mediaTypeFromMime(value.mime) || "image");
  const cosObject = normalizeObjectKey(value.cosObject) || null;
  const protection = normalizeMediaProtection({
    objectKey: cosObject,
    objectVersion: value.objectVersion,
    etag: value.objectEtag || value.etag,
    sha256: value.sha256 || value.hash,
    bytes: value.bytes,
    lastModified: value.objectLastModified,
    onlineStatus: value.onlineStatus || (cosObject ? "online_ready" : "missing"),
    chengduStatus: value.chengduStatus,
    nasStatus: value.nasStatus
  });
  return {
    id: String(value.id || "").trim(),
    owner: normalizeOwner(value.owner),
    name: normalizeName(value.name, "未命名素材", 120),
    kind: normalizeKind(value.kind),
    projectId: String(value.projectId || "").trim() || null,
    groupId,
    legacyCategoryId: String(value.legacyCategoryId || "").trim() || null,
    categoryId: groupId,
    mediaType,
    sourceType: normalizeSourceType(value.sourceType),
    sourceHistoryId: String(value.sourceHistoryId || "").trim() || null,
    sourceRecordId: String(value.sourceRecordId || value.sourceHistoryId || "").trim() || null,
    sourceArtifactId: String(value.sourceArtifactId || "").trim() || null,
    referenceUrl,
    referenceFile: normalizeReferenceFile(value.referenceFile) || referenceFileFromStoredUrl(referenceUrl) || null,
    thumbnailUrl: String(value.thumbnailUrl || "").trim() || null,
    cosObject,
    thumbnailObject: normalizeDerivativeObjectKey(value.thumbnailObject) || null,
    previewObject: normalizeDerivativeObjectKey(value.previewObject) || null,
    derivativeVersion: String(value.derivativeVersion || "").trim().slice(0, 80) || null,
    derivativeStatus: normalizeProcessingStatus(
      value.derivativeStatus || value.processingStatus || (value.thumbnailUrl ? "ready" : "pending")
    ),
    derivativeError: normalizeError(value.derivativeError || value.processingError),
    width: finiteInteger(value.width),
    height: finiteInteger(value.height),
    durationMs: finiteInteger(value.durationMs ?? (Number.isFinite(Number(value.duration)) ? Number(value.duration) * 1000 : null)),
    fps: finitePositiveNumber(value.fps),
    bytes: finiteInteger(value.bytes),
    mime: String(value.mime || "").trim().slice(0, 120) || null,
    sha256: normalizeSha256(value.sha256 || value.hash),
    processingStatus: normalizeProcessingStatus(value.processingStatus || (value.thumbnailUrl ? "ready" : "pending")),
    processingError: normalizeError(value.processingError),
    objectVersion: protection.objectVersion || null,
    objectEtag: protection.etag || null,
    objectLastModified: protection.lastModified || null,
    onlineStatus: protection.onlineStatus,
    chengduStatus: protection.chengduStatus,
    nasStatus: protection.nasStatus,
    protectionStatus: protection.protectionStatus,
    protectionUpdatedAt: normalizeNullableTimestamp(value.protectionUpdatedAt) || now,
    tags: normalizeTags(value.tags),
    notes: String(value.notes || "").trim().slice(0, 2000),
    deletedAt: normalizeNullableTimestamp(value.deletedAt),
    purgeAt: normalizeNullableTimestamp(value.purgeAt),
    idempotencyKey: normalizeIdempotencyKey(value.idempotencyKey),
    createdAt: String(value.createdAt || now),
    updatedAt: String(value.updatedAt || now)
  };
}

function assetParams(asset) {
  return [
    asset.id,
    asset.owner,
    asset.name,
    asset.kind,
    asset.legacyCategoryId ? asset.groupId : null,
    asset.sourceType,
    asset.sourceHistoryId,
    asset.referenceUrl,
    asset.thumbnailUrl,
    asset.width,
    asset.height,
    asset.bytes,
    asset.mime,
    JSON.stringify(asset.tags),
    asset.notes,
    asset.referenceFile,
    asset.deletedAt,
    asset.purgeAt,
    asset.idempotencyKey,
    asset.createdAt,
    asset.updatedAt,
    asset.projectId,
    asset.groupId,
    asset.mediaType,
    asset.cosObject,
    asset.previewObject,
    asset.durationMs,
    asset.fps,
    asset.sha256,
    asset.processingStatus,
    asset.processingError,
    asset.sourceRecordId,
    asset.sourceArtifactId,
    asset.objectVersion,
    asset.objectEtag,
    asset.objectLastModified,
    asset.onlineStatus,
    asset.chengduStatus,
    asset.nasStatus,
    asset.protectionStatus,
    asset.protectionUpdatedAt,
    asset.thumbnailObject,
    asset.derivativeVersion,
    asset.derivativeStatus,
    asset.derivativeError
  ];
}

function assetSelectSql() {
  return `
    SELECT item.*, assetGroup.name AS groupName, assetGroup.legacyCategoryId,
      project.name AS projectName, project.isDefault AS projectIsDefault,
      versionEntry.id AS assetVersionId, versionEntry.number AS assetVersionNumber,
      versionFamily.id AS assetVersionFamilyId, versionFamily.currentVersionId AS assetCurrentVersionId,
      versionFamily.revision AS assetVersionRevision
    FROM asset_library_items AS item
    LEFT JOIN asset_library_groups AS assetGroup
      ON assetGroup.id = item.groupId AND assetGroup.owner = item.owner
    LEFT JOIN asset_library_projects AS project
      ON project.id = item.projectId AND project.owner = item.owner
    LEFT JOIN asset_library_versions AS versionEntry ON versionEntry.owner = item.owner AND versionEntry.assetId = item.id
    LEFT JOIN asset_library_version_families AS versionFamily ON versionFamily.owner = versionEntry.owner AND versionFamily.id = versionEntry.familyId
  `;
}

function rowToAsset(row) {
  if (!row) return null;
  const groupId = row.groupId || row.categoryId || "";
  const mediaEndpoint = `/api/asset-library/media?id=${encodeURIComponent(row.id)}`;
  const originalUrl = `${mediaEndpoint}&variant=original`;
  const thumbnailObject = normalizeDerivativeObjectKey(row.thumbnailObject);
  const previewObject = normalizeDerivativeObjectKey(row.previewObject);
  const previewUrl = previewObject
    ? `${mediaEndpoint}&variant=preview`
    : originalUrl;
  const thumbnailUrl = thumbnailObject
    ? `${mediaEndpoint}&variant=thumbnail`
    : (row.thumbnailUrl || (previewObject ? previewUrl : originalUrl));
  return {
    id: row.id,
    owner: row.owner,
    name: row.name,
    kind: normalizeKind(row.kind),
    projectId: row.projectId || "",
    projectName: row.projectName || "",
    projectIsDefault: Boolean(row.projectIsDefault),
    groupId,
    groupName: row.groupName || "",
    categoryId: groupId,
    categoryName: row.groupName || "",
    legacyCategoryId: row.legacyCategoryId || "",
    mediaType: normalizeMediaType(row.mediaType || mediaTypeFromMime(row.mime) || "image"),
    sourceType: normalizeSourceType(row.sourceType),
    sourceHistoryId: row.sourceHistoryId || "",
    sourceRecordId: row.sourceRecordId || row.sourceHistoryId || "",
    sourceArtifactId: row.sourceArtifactId || "",
    objectVersion: row.objectVersion || "",
    objectEtag: row.objectEtag || "",
    objectLastModified: row.objectLastModified || "",
    onlineStatus: row.onlineStatus || (row.cosObject ? "online_ready" : "missing"),
    chengduStatus: row.chengduStatus || "pending",
    nasStatus: row.nasStatus || "pending",
    protectionStatus: row.protectionStatus || "uploaded_unverified",
    protectionUpdatedAt: row.protectionUpdatedAt || "",
    referenceUrl: row.referenceUrl || "",
    originalUrl,
    referenceFile: row.referenceFile || referenceFileFromStoredUrl(row.referenceUrl),
    thumbnailUrl,
    previewUrl,
    cosObject: row.cosObject || "",
    thumbnailObject,
    previewObject,
    derivativeVersion: row.derivativeVersion || "",
    derivativeStatus: normalizeProcessingStatus(row.derivativeStatus || row.processingStatus || "pending"),
    derivativeError: row.derivativeError || row.processingError || "",
    width: finiteInteger(row.width),
    height: finiteInteger(row.height),
    durationMs: finiteInteger(row.durationMs),
    fps: finitePositiveNumber(row.fps),
    bytes: finiteInteger(row.bytes),
    mime: row.mime || "",
    sha256: row.sha256 || "",
    assetVersionId: row.assetVersionId || "",
    assetVersionNumber: Number(row.assetVersionNumber) || 1,
    assetVersionFamilyId: row.assetVersionFamilyId || "",
    assetVersionRevision: Number(row.assetVersionRevision) || 0,
    assetVersionCurrent: !row.assetVersionId || row.assetVersionId === row.assetCurrentVersionId,
    processingStatus: normalizeProcessingStatus(row.processingStatus || "pending"),
    processingError: row.processingError || "",
    tags: parseTags(row.tagsJson),
    notes: row.notes || "",
    status: row.deletedAt ? "trashed" : "active",
    deletedAt: row.deletedAt || "",
    purgeAt: row.purgeAt || "",
    idempotencyKey: row.idempotencyKey || "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function findAssetRow(database, owner, id, scope = "all") {
  const clauses = ["item.owner = ?", "item.id = ?"];
  if (scope === "active") clauses.push("item.deletedAt IS NULL");
  if (scope === "trash") clauses.push("item.deletedAt IS NOT NULL");
  return rowToAsset(database.prepare(`
    ${assetSelectSql()}
    WHERE ${clauses.join(" AND ")}
  `).get(normalizeOwner(owner), String(id || "")));
}

function findReusableAsset(database, asset) {
  if (asset.idempotencyKey) {
    const existing = rowToAsset(database.prepare(`
      ${assetSelectSql()}
      WHERE item.owner = ? AND item.idempotencyKey = ?
      LIMIT 1
    `).get(asset.owner, asset.idempotencyKey));
    if (existing) return existing;
  }
  if (asset.sourceRecordId && asset.sourceArtifactId) {
    const existing = rowToAsset(database.prepare(`
      ${assetSelectSql()}
      WHERE item.owner = ? AND item.sourceType = ?
        AND item.sourceRecordId = ? AND item.sourceArtifactId = ?
      LIMIT 1
    `).get(asset.owner, asset.sourceType, asset.sourceRecordId, asset.sourceArtifactId));
    if (existing) return existing;
  }
  if (asset.referenceFile) {
    const existing = rowToAsset(database.prepare(`
      ${assetSelectSql()}
      WHERE item.owner = ? AND item.referenceFile = ?
      ORDER BY CASE WHEN item.deletedAt IS NULL THEN 0 ELSE 1 END, item.createdAt ASC
      LIMIT 1
    `).get(asset.owner, asset.referenceFile));
    if (existing) return existing;
  }
  if (asset.cosObject) {
    return rowToAsset(database.prepare(`
      ${assetSelectSql()}
      WHERE item.owner = ? AND item.cosObject = ?
      ORDER BY CASE WHEN item.deletedAt IS NULL THEN 0 ELSE 1 END, item.createdAt ASC
      LIMIT 1
    `).get(asset.owner, asset.cosObject));
  }
  return null;
}

function materializeAssetHierarchy(database, assets) {
  for (const asset of assets) {
    if (asset.groupId) {
      const group = findGroupRow(database, asset.owner, asset.groupId, "active");
      if (!group) throw new Error("Asset library group does not exist");
      asset.projectId = asset.projectId || group.projectId;
      asset.legacyCategoryId = group?.legacyCategoryId || null;
    }
  }
}

function validateAssets(assets) {
  for (const asset of assets) {
    if (!asset.id) throw new Error("Asset id is required");
    if (!asset.owner) throw new Error("Asset owner is required");
    if (!asset.referenceUrl && !asset.cosObject) {
      throw new Error("Asset reference URL or COS object is required");
    }
    if (!asset.referenceFile && !asset.cosObject) {
      throw new Error("Asset stored reference or COS object is required");
    }
  }
}

function validateAssetHierarchy(database, assets) {
  for (const asset of assets) {
    if (asset.projectId) validateProject(database, asset.owner, asset.projectId);
    if (asset.groupId) validateGroup(database, asset.owner, asset.groupId, asset.projectId, asset.kind);
  }
}

function validateRealAssetProjects(database, assets) {
  for (const asset of assets) validateRealProject(database, asset.owner, asset.projectId);
}

function validateRealProject(database, owner, projectId) {
  if (!projectId) throw new Error("Asset library ingestion requires a project");
  const project = validateProject(database, owner, projectId);
  if (project.isDefault || project.legacy) {
    throw new Error("Asset library ingestion requires a real project");
  }
  return project;
}

function validateProject(database, owner, projectId) {
  const project = findProjectRow(database, owner, projectId, "active");
  if (!project) throw new Error("Asset library project was not found");
  return project;
}

function validateGroup(database, owner, groupId, projectId, kind = "") {
  const group = findGroupRow(database, owner, groupId, "active");
  if (!group || group.projectId !== projectId) {
    throw new Error("Asset library group does not belong to the selected project");
  }
  if (kind && normalizeKind(group.kind) !== normalizeKind(kind)) {
    throw new Error("Asset category does not match asset kind");
  }
  return group;
}

function assertGroupVersion(group, expectedUpdatedAt) {
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== group.updatedAt) {
    throw Object.assign(new Error("文件夹已发生变化，请刷新后再操作。"), { statusCode: 409, code: "ASSET_GROUP_CONFLICT" });
  }
}

function nextGroupTimestamp(previous, requested = new Date().toISOString()) {
  return new Date(Math.max(Date.parse(requested), (Date.parse(previous) || 0) + 1)).toISOString();
}

function validateGroupParent(database, owner, projectId, parentGroupId, currentGroupId = "") {
  const parentId = String(parentGroupId || "").trim();
  if (!parentId) return null;
  if (parentId === String(currentGroupId || "").trim()) {
    throw new Error("Asset library group cannot be its own parent");
  }
  const parent = findGroupRow(database, owner, parentId, "active");
  if (!parent || parent.projectId !== projectId) {
    throw new Error("Asset library parent group does not belong to the selected project");
  }
  const seen = new Set([String(currentGroupId || "").trim()].filter(Boolean));
  let cursor = parent;
  while (cursor) {
    if (seen.has(cursor.id)) throw new Error("Asset library group hierarchy cannot contain a cycle");
    seen.add(cursor.id);
    const nextId = String(cursor.parentGroupId || "").trim();
    cursor = nextId ? findGroupRow(database, owner, nextId, "active") : null;
  }
  return parent;
}

function summarizeBatch(items) {
  const statuses = items.reduce((counts, item) => {
    counts[item.status] = (counts[item.status] || 0) + 1;
    return counts;
  }, {});
  return {
    items,
    assets: items.map((item) => item.asset),
    createdCount: statuses.created || 0,
    reusedCount: statuses.reused || 0,
    restoredCount: statuses.restored || 0
  };
}

function assetOrderClause(value, scope, orderValue) {
  const requestedSort = String(value || "").trim().toLowerCase();
  if (!requestedSort && scope === "trash") return "item.purgeAt ASC, item.deletedAt DESC";
  const sort = requestedSort || "updated";
  const order = String(orderValue || "").trim().toLowerCase();
  const ascending = order === "asc";
  if (sort === "name" || sort === "name-asc" || sort === "name-desc") {
    const direction = sort === "name-desc" || (!ascending && sort !== "name-asc") ? "DESC" : "ASC";
    return `item.name COLLATE NOCASE ${direction}, item.updatedAt DESC`;
  }
  if (sort === "oldest") return "item.updatedAt ASC, item.createdAt ASC";
  if (sort === "bytes" || sort === "largest") {
    return `COALESCE(item.bytes, 0) ${ascending ? "ASC" : "DESC"}, item.updatedAt DESC`;
  }
  if (sort === "created") {
    return `item.createdAt ${ascending ? "ASC" : "DESC"}, item.id ${ascending ? "ASC" : "DESC"}`;
  }
  if (sort === "updated") {
    return `item.updatedAt ${ascending ? "ASC" : "DESC"}, item.createdAt ${ascending ? "ASC" : "DESC"}`;
  }
  return "item.updatedAt DESC, item.createdAt DESC";
}

function normalizeAssetDateBoundary(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) throw new TypeError("生成日期格式无效");
  return new Date(timestamp).toISOString();
}

function normalizeUploadSession(value = {}) {
  const now = new Date().toISOString();
  return {
    id: String(value.id || "").trim(),
    owner: normalizeOwner(value.owner),
    projectId: String(value.projectId || "").trim(),
    groupId: String(value.groupId || "").trim() || null,
    name: normalizeName(value.name, "未命名素材", 180),
    mediaType: normalizeMediaType(value.mediaType || mediaTypeFromMime(value.declaredMime)),
    declaredMime: String(value.declaredMime || "").trim().slice(0, 120) || null,
    declaredBytes: finiteInteger(value.declaredBytes),
    observedMime: String(value.observedMime || "").trim().slice(0, 120) || null,
    observedBytes: finiteInteger(value.observedBytes),
    objectKey: normalizeObjectKey(value.objectKey),
    multipartUploadId: String(value.multipartUploadId || "").trim().slice(0, 500) || null,
    partSize: finiteInteger(value.partSize),
    parts: normalizeParts(value.parts),
    status: normalizeUploadStatus(value.status),
    error: normalizeError(value.error),
    expiresAt: normalizeNullableTimestamp(value.expiresAt),
    completedAt: normalizeNullableTimestamp(value.completedAt),
    createdAt: String(value.createdAt || now),
    updatedAt: String(value.updatedAt || now)
  };
}

function uploadSessionParams(session) {
  return [
    session.id,
    session.owner,
    session.projectId,
    session.groupId,
    session.name,
    session.mediaType,
    session.declaredMime,
    session.declaredBytes,
    session.observedMime,
    session.observedBytes,
    session.objectKey,
    session.multipartUploadId,
    session.partSize,
    JSON.stringify(session.parts),
    session.status,
    session.error,
    session.expiresAt,
    session.completedAt,
    session.createdAt,
    session.updatedAt
  ];
}

function rowToUploadSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    owner: row.owner,
    projectId: row.projectId,
    groupId: row.groupId || "",
    name: row.name,
    mediaType: normalizeMediaType(row.mediaType),
    declaredMime: row.declaredMime || "",
    declaredBytes: finiteInteger(row.declaredBytes),
    observedMime: row.observedMime || "",
    observedBytes: finiteInteger(row.observedBytes),
    objectKey: row.objectKey,
    multipartUploadId: row.multipartUploadId || "",
    partSize: finiteInteger(row.partSize),
    parts: parseJsonArray(row.partsJson),
    status: normalizeUploadStatus(row.status),
    error: row.error || "",
    expiresAt: row.expiresAt,
    completedAt: row.completedAt || "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function findUploadSessionRow(database, owner, id) {
  return rowToUploadSession(database.prepare(`
    SELECT *
    FROM asset_library_upload_sessions
    WHERE owner = ? AND id = ?
  `).get(normalizeOwner(owner), String(id || "")));
}

function normalizeProcessingJob(value = {}) {
  const now = new Date().toISOString();
  return {
    id: String(value.id || "").trim(),
    owner: normalizeOwner(value.owner),
    assetId: String(value.assetId || "").trim(),
    type: String(value.type || "").trim().toLowerCase().slice(0, 80),
    status: normalizeJobStatus(value.status),
    attempts: finiteInteger(value.attempts) || 0,
    maxAttempts: Math.max(1, Math.min(10, finiteInteger(value.maxAttempts) || 3)),
    payload: normalizeJsonObject(value.payload),
    result: normalizeJsonObject(value.result),
    error: normalizeError(value.error),
    nextAttemptAt: normalizeNullableTimestamp(value.nextAttemptAt),
    leaseUntil: normalizeNullableTimestamp(value.leaseUntil),
    startedAt: normalizeNullableTimestamp(value.startedAt),
    completedAt: normalizeNullableTimestamp(value.completedAt),
    createdAt: String(value.createdAt || now),
    updatedAt: String(value.updatedAt || now)
  };
}

function processingJobParams(job) {
  return [
    job.id,
    job.owner,
    job.assetId,
    job.type,
    job.status,
    job.attempts,
    job.maxAttempts,
    JSON.stringify(job.payload),
    JSON.stringify(job.result),
    job.error,
    job.nextAttemptAt,
    job.leaseUntil,
    job.startedAt,
    job.completedAt,
    job.createdAt,
    job.updatedAt
  ];
}

function rowToProcessingJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    owner: row.owner,
    assetId: row.assetId,
    type: row.type,
    status: normalizeJobStatus(row.status),
    attempts: finiteInteger(row.attempts) || 0,
    maxAttempts: finiteInteger(row.maxAttempts) || 3,
    payload: parseJsonObject(row.payloadJson),
    result: parseJsonObject(row.resultJson),
    error: row.error || "",
    nextAttemptAt: row.nextAttemptAt || "",
    leaseUntil: row.leaseUntil || "",
    startedAt: row.startedAt || "",
    completedAt: row.completedAt || "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function findProcessingJobRow(database, owner, id) {
  return rowToProcessingJob(database.prepare(`
    SELECT *
    FROM asset_library_processing_jobs
    WHERE owner = ? AND id = ?
  `).get(normalizeOwner(owner), String(id || "")));
}

async function updateProcessingJobTerminal(runWrite, owner, id, patch, options) {
  const normalizedOwner = normalizeOwner(owner);
  return runWrite(async (transactionDatabase) => {
    const existing = findProcessingJobRow(transactionDatabase, normalizedOwner, id);
    if (!existing) return null;
    const now = normalizeTimestamp(patch.completedAt);
    transactionDatabase.prepare(`
      UPDATE asset_library_processing_jobs
      SET status = ?, resultJson = ?, error = ?, nextAttemptAt = ?, leaseUntil = ?,
          completedAt = ?, updatedAt = ?
      WHERE owner = ? AND id = ?
    `).run(
      normalizeJobStatus(patch.status),
      JSON.stringify(normalizeJsonObject(patch.result)),
      normalizeError(patch.error),
      patch.nextAttemptAt,
      patch.leaseUntil,
      now,
      now,
      normalizedOwner,
      existing.id
    );
    return findProcessingJobRow(transactionDatabase, normalizedOwner, existing.id);
  }, options.transactionDatabase);
}

function listExpiredRows(database, table, mapper, options = {}, selectSql = "") {
  const now = normalizeTimestamp(options.now);
  const limit = Math.max(1, Math.min(500, Math.floor(Number(options.limit) || 100)));
  const clauses = ["deletedAt IS NOT NULL", "purgeAt IS NOT NULL", "purgeAt <= ?"];
  const params = [now];
  const owner = String(options.owner || "").trim();
  if (owner) {
    clauses.push("owner = ?");
    params.push(normalizeOwner(owner));
  }
  if (table === "asset_library_items") {
    const itemClauses = clauses.map((clause) => clause.replace(/\b(deletedAt|purgeAt|owner)\b/g, "item.$1"));
    itemClauses.push("NOT EXISTS (SELECT 1 FROM asset_library_versions AS retainedVersion WHERE retainedVersion.owner = item.owner AND retainedVersion.assetId = item.id)");
    return database.prepare(`
      ${selectSql}
      WHERE ${itemClauses.join(" AND ")}
      ORDER BY item.purgeAt ASC, item.deletedAt ASC
      LIMIT ?
    `).all(...params, limit).map(mapper);
  }
  return database.prepare(`
    SELECT *
    FROM ${table}
    WHERE ${clauses.join(" AND ")}
    ORDER BY purgeAt ASC, deletedAt ASC
    LIMIT ?
  `).all(...params, limit).map(mapper);
}

function ensureColumn(database, table, column, type) {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  if (!columns.includes(column)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

function backfillReferenceFiles(database) {
  const rows = database.prepare(`
    SELECT id, referenceUrl
    FROM asset_library_items
    WHERE referenceFile IS NULL OR referenceFile = ''
  `).all();
  const update = database.prepare("UPDATE asset_library_items SET referenceFile = ? WHERE id = ?");
  for (const row of rows) {
    const referenceFile = referenceFileFromStoredUrl(row.referenceUrl);
    if (referenceFile) update.run(referenceFile, row.id);
  }
}

function backfillGenerationIdempotencyKeys(database) {
  const keyedPairs = new Set(database.prepare(`
    SELECT owner, sourceHistoryId
    FROM asset_library_items
    WHERE sourceType = 'generation'
      AND sourceHistoryId IS NOT NULL
      AND sourceHistoryId <> ''
      AND idempotencyKey IS NOT NULL
      AND idempotencyKey <> ''
  `).all().map((row) => `${row.owner}\u0000${row.sourceHistoryId}`));
  const rows = database.prepare(`
    SELECT id, owner, sourceHistoryId
    FROM asset_library_items
    WHERE sourceType = 'generation'
      AND sourceHistoryId IS NOT NULL
      AND sourceHistoryId <> ''
      AND (idempotencyKey IS NULL OR idempotencyKey = '')
    ORDER BY updatedAt DESC, createdAt DESC, id DESC
  `).all();
  const update = database.prepare("UPDATE asset_library_items SET idempotencyKey = ? WHERE id = ?");
  for (const row of rows) {
    const pair = `${row.owner}\u0000${row.sourceHistoryId}`;
    if (keyedPairs.has(pair)) continue;
    update.run(normalizeIdempotencyKey(`generation:${row.sourceHistoryId}`), row.id);
    keyedPairs.add(pair);
  }
}

function referenceFileFromStoredUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value, "http://local");
    if (url.pathname !== "/api/stored-reference") return "";
    return normalizeReferenceFile(url.searchParams.get("file"));
  } catch {
    return "";
  }
}

function normalizeReferenceFile(value) {
  const file = String(value || "").trim();
  if (!file || file.includes("/") || file.includes("\\") || file === "." || file === "..") return "";
  return file;
}

function normalizeObjectKey(value) {
  const key = String(value || "").trim().replace(/^\/+/, "");
  if (!key || key.includes("..") || key.includes("\\") || key.length > 1024) return "";
  return key;
}

function normalizeDerivativeObjectKey(value) {
  const key = String(value || "").trim();
  if (!key || key.startsWith("/") || /^[a-z][a-z0-9+.-]*:\/\//i.test(key) || key.startsWith("api/")) return "";
  return normalizeObjectKey(key);
}

function normalizeAssetScope(value, fallback = "active") {
  const scope = String(value || "").trim().toLowerCase();
  return ["active", "trash", "all"].includes(scope) ? scope : fallback;
}

function normalizeIdempotencyKey(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 180) || null;
}

function normalizeTimestamp(value) {
  const date = value == null || value === "" ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid asset library timestamp");
  return date.toISOString();
}

function normalizeNullableTimestamp(value) {
  if (value == null || value === "") return null;
  return normalizeTimestamp(value);
}

function trashPurgeAt(now = new Date(), retentionDays = ASSET_LIBRARY_TRASH_RETENTION_DAYS) {
  const deletedAt = new Date(normalizeTimestamp(now));
  const days = Number.isFinite(Number(retentionDays))
    ? Math.max(1, Math.floor(Number(retentionDays)))
    : ASSET_LIBRARY_TRASH_RETENTION_DAYS;
  deletedAt.setUTCDate(deletedAt.getUTCDate() + days);
  return deletedAt.toISOString();
}

function normalizeKind(value, fallback = "other") {
  const kind = String(value || "").trim().toLowerCase();
  return ASSET_KINDS.has(kind) ? kind : fallback;
}

function normalizeMediaType(value, fallback = "image") {
  const mediaType = String(value || "").trim().toLowerCase();
  return ASSET_MEDIA_TYPES.has(mediaType) ? mediaType : fallback;
}

function normalizeMediaTypeList(value) {
  const source = Array.isArray(value) ? value : String(value || "").split(",");
  return [...new Set(source.map((item) => normalizeMediaType(item, "")).filter(Boolean))];
}

function mediaTypeFromMime(value) {
  const mime = String(value || "").trim().toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  return "";
}

function normalizeProcessingStatus(value, fallback = "pending") {
  const status = String(value || "").trim().toLowerCase();
  return ["pending", "processing", "ready", "failed"].includes(status) ? status : fallback;
}

function normalizeSourceType(value) {
  const sourceType = String(value || "").trim().toLowerCase();
  return ["upload", "generation", "derived", "sync", "requirement", "story", "video", "legacy"].includes(sourceType)
    ? sourceType
    : "upload";
}

function normalizeSourceTypeList(value) {
  const source = Array.isArray(value) ? value : String(value || "").split(",");
  const allowed = new Set(["upload", "generation", "sync", "requirement", "story", "video", "legacy"]);
  return [...new Set(source.map((item) => String(item || "").trim().toLowerCase()).filter((item) => allowed.has(item)))];
}

function normalizeUploadStatus(value, fallback = "pending") {
  const status = String(value || "").trim().toLowerCase();
  return UPLOAD_SESSION_STATUSES.has(status) ? status : fallback;
}

function normalizeJobStatus(value, fallback = "queued") {
  const status = String(value || "").trim().toLowerCase();
  return PROCESSING_JOB_STATUSES.has(status) ? status : fallback;
}

function normalizeOwner(value) {
  return String(value || "").trim().slice(0, 80);
}

function normalizeName(value, fallback, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit) || fallback;
}

function normalizeTags(value) {
  return [...new Set((Array.isArray(value) ? value : String(value || "").split(/[,，\s]+/))
    .map((item) => String(item || "").replace(/\s+/g, " ").trim().slice(0, 30))
    .filter(Boolean))].slice(0, 20);
}

function parseTags(value) {
  try {
    return normalizeTags(JSON.parse(String(value || "[]")));
  } catch {
    return [];
  }
}

function normalizeParts(value) {
  const source = Array.isArray(value) ? value : parseJsonArray(value);
  return source.slice(0, 10_000).map((part) => ({
    partNumber: Math.max(1, finiteInteger(part?.partNumber ?? part?.PartNumber) || 1),
    etag: String(part?.etag || part?.ETag || "").trim().slice(0, 500),
    bytes: finiteInteger(part?.bytes ?? part?.Bytes)
  })).filter((part) => part.etag);
}

function normalizeJsonObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value;
}

function parseJsonObject(value) {
  try {
    return normalizeJsonObject(JSON.parse(String(value || "{}")));
  } catch {
    return {};
  }
}

function parseJsonArray(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeSha256(value) {
  const hash = String(value || "").trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : null;
}

function normalizeError(value) {
  if (!value) return null;
  const message = value instanceof Error ? value.message : String(value);
  return message.replace(/\s+/g, " ").trim().slice(0, 1000) || null;
}

function finiteInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

function finitePositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeLeaseMs(value) {
  const milliseconds = Number(value);
  return Number.isFinite(milliseconds)
    ? Math.max(10_000, Math.min(60 * 60 * 1000, Math.floor(milliseconds)))
    : 5 * 60 * 1000;
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (character) => `\\${character}`);
}

function assetDerivativeJobId({
  owner,
  assetId,
  type = "derive-preview",
  derivativeVersion = ASSET_IMAGE_DERIVATIVE_VERSION
} = {}) {
  const normalizedOwner = normalizeOwner(owner);
  const normalizedAssetId = String(assetId || "").trim();
  const normalizedType = String(type || "").trim();
  const normalizedVersion = String(derivativeVersion || "").trim();
  if (!normalizedOwner || !normalizedAssetId || !normalizedType || !normalizedVersion) {
    throw new Error("Asset derivative job identity is incomplete");
  }
  return `media-${createHash("sha256")
    .update(`${normalizedOwner}\u0000${normalizedAssetId}\u0000${normalizedType}\u0000${normalizedVersion}`)
    .digest("hex")
    .slice(0, 32)}`;
}

export {
  ASSET_LIBRARY_BATCH_LIMIT,
  ASSET_LIBRARY_TRASH_RETENTION_DAYS,
  ASSET_IMAGE_DERIVATIVE_VERSION,
  ASSET_KINDS,
  ASSET_MEDIA_TYPES,
  assetDerivativeJobId,
  createAssetLibraryStore,
  normalizeAsset,
  normalizeAssetScope,
  normalizeCategory,
  normalizeKind,
  normalizeMediaType,
  normalizeProject,
  normalizeGroup,
  referenceFileFromStoredUrl,
  trashPurgeAt
};
