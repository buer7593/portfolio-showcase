import { createHash, randomUUID } from "node:crypto";

export const WINDOW_COLLECTIONS = Object.freeze([
  "huimaomao_knowledge_v1", "huimaomao_prompt_cases_v1", "huimaomao_semantic_cache_v1"
]);
export const WINDOW_DESIGN_SHA = "b12b9db2223e6e383b67576aeade7d7970d13d4eb57892d4b51e5d5db8ec8bbf";
const activeModes = new Set(["DRAINING", "QUIESCENT"]);
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (code) => { throw new Error(code); };

export function dispatchQdrantWindowAction(coordinator, body) {
  switch (body?.action) {
    case "begin": return coordinator.begin(body.batchId);
    case "status": return coordinator.status();
    case "seal": return coordinator.seal(body.epoch, body.descriptors);
    case "record-snapshot": return coordinator.recordSnapshot(body.epoch, body.descriptor);
    case "receipt": return coordinator.getReceipt(body.epoch);
    case "abort": return coordinator.abort(body.epoch);
    case "maintenance-begin": return coordinator.beginMaintenance();
    case "maintenance-finish": return coordinator.finishMaintenance(body.id, body.completed);
    case "legacy-drain-receipt": {
      if (!/^[a-f0-9-]{36}$/.test(body.attemptId ?? "")) return fail("QDRANT_ATTEMPT_INVALID");
      return coordinator.getLegacyDrainReceipt(body.attemptId);
    }
    default: return fail("QDRANT_ACTION_INVALID");
  }
}

export async function drainQdrantWrites(coordinator, client, limit = 16) {
  let completed = 0;
  for (let i = 0; i < limit; i++) {
    const item = coordinator.claimWrite();
    if (!item) break;
    try {
      if (item.operation !== "upsert" || !Array.isArray(item.payload?.points)) fail("QDRANT_WRITE_INVALID");
      const response = await client.upsert(item.collection_name, item.payload.points);
      if (response?.result?.status !== "completed") fail("QDRANT_WRITE_UNCONFIRMED");
      coordinator.completeWrite(item.id);
      completed++;
    } catch {
      coordinator.uncertainWrite(item.id);
      return { completed, unknown: true };
    }
  }
  return { completed, unknown: false };
}

// Only the worker owns this coordinator. Backups use its authenticated socket API.
export function createQdrantWriteCoordinator({ db, now = Date.now,
  monotonic = () => performance.now(), sessionId = randomUUID(), pid = process.pid,
  ownerAlive = (otherPid) => { try { process.kill(otherPid, 0); return true; } catch (e) { return e.code !== "ESRCH"; } },
  loadReadiness = () => null
}) {
  // A sent write must survive power loss as sending/unknown, never as pending.
  db.pragma("synchronous = FULL");
  db.exec(`CREATE TABLE IF NOT EXISTS qdrant_write_control (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS qdrant_capture_receipts (epoch INTEGER PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS qdrant_window_history (epoch INTEGER PRIMARY KEY, batch_id TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS qdrant_legacy_drain_attempts (attempt_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, value TEXT NOT NULL);`);
  let deadlineMono = 0;
  let drainDeadlineMono = 0;
  const read = () => {
    const row = db.prepare("SELECT value FROM qdrant_write_control WHERE id=1").get();
    if (!row) fail("QDRANT_COORDINATOR_NOT_STARTED");
    const state = JSON.parse(row.value);
    if (state.sessionId !== sessionId) fail("QDRANT_COORDINATOR_OWNER_CHANGED");
    return state;
  };
  const save = (state) => {
    db.prepare("INSERT INTO qdrant_write_control VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(JSON.stringify(state));
    if (state.window) db.prepare("INSERT INTO qdrant_window_history VALUES(?,?,?) ON CONFLICT(epoch) DO UPDATE SET value=excluded.value")
      .run(state.window.epoch, state.window.batchId, JSON.stringify(state.window));
  };
  const transaction = (fn) => db.transaction(fn).immediate();
  const count = (status) => Number(db.prepare("SELECT COUNT(*) n FROM cache_queue WHERE status=?").get(status).n);
  const abort = (state, reason) => {
    state.window = { ...state.window, outcome: "ABORTED", reason, endedAt: now() };
    state.mode = "RUNNING";
  };
  const tick = (state) => {
    if (activeModes.has(state.mode) && (now() < state.window.startedAt
        || now() >= state.window.deadline || monotonic() >= deadlineMono
        || (state.mode === "DRAINING" && monotonic() >= drainDeadlineMono))) abort(state, "deadline_or_clock");
    if (state.maintenance?.status === "active" && now() >= state.maintenance.deadline) state.maintenance.status = "unknown";
    if (state.mode === "DRAINING" && count("sending") === 0) {
      if (count("unknown")) abort(state, "unknown_write");
      else { state.mode = "QUIESCENT"; state.window.quiescentAt = now(); }
    }
    save(state);
    return state;
  };
  const view = (state) => ({ mode: state.mode, epoch: state.epoch, window: state.window,
    activeWrites: count("sending"), unknownWrites: count("unknown"), maintenance: state.maintenance });
  function requireWindow(state, epoch) {
    if (!Number.isSafeInteger(epoch) || state.epoch !== epoch || !activeModes.has(state.mode)) fail("QDRANT_WINDOW_STALE");
  }
  return {
    start() {
      return transaction(() => {
        const previous = db.prepare("SELECT value FROM qdrant_write_control WHERE id=1").get();
        const old = previous ? JSON.parse(previous.value) : null;
        if (old && old.sessionId !== sessionId && ownerAlive(old.pid)) fail("QDRANT_WRITER_ALREADY_RUNNING");
        // The old worker retried timeouts without retaining Qdrant operation IDs.
        // On first adoption, such rows cannot safely be dispatched again.
        if (!old) db.prepare("UPDATE cache_queue SET status='unknown', last_error='legacy_write_outcome_unknown' WHERE status='pending' AND attempts>0").run();
        db.prepare("UPDATE cache_queue SET status='unknown', last_error='worker_restarted' WHERE status='sending'").run();
        const state = { sessionId, pid, epoch: old?.epoch || 0, mode: "RUNNING", window: old?.window || null,
          maintenance: old?.maintenance ? { ...old.maintenance, status: "unknown" } : null };
        if (old && activeModes.has(old.mode)) abort(state, "worker_restarted");
        save(state);
        return view(state);
      });
    },
    status() { return transaction(() => view(tick(read()))); },
    getLegacyDrainReceipt(attemptId) {
      return transaction(() => {
        const state = read();
        if (attemptId === undefined) return state.legacyDrain?.receipt ?? null;
        const row = db.prepare("SELECT value FROM qdrant_legacy_drain_attempts WHERE attempt_id=? AND session_id=?").get(attemptId, sessionId);
        return row ? JSON.parse(row.value).receipt ?? null : null;
      });
    },
    beginLegacyDrainAttempt(attemptId) {
      return transaction(() => {
        const state = tick(read());
        if (state.mode !== "RUNNING" || state.maintenance?.status !== "active" || count("sending") || count("unknown")) fail("QDRANT_MAINTENANCE_BUSY");
        if (!/^[a-f0-9-]{36}$/.test(attemptId ?? "")) fail("QDRANT_ATTEMPT_INVALID");
        if (db.prepare("SELECT 1 FROM qdrant_legacy_drain_attempts WHERE attempt_id=?").get(attemptId)) fail("QDRANT_ATTEMPT_ALREADY_ATTEMPTED");
        db.prepare("INSERT INTO qdrant_legacy_drain_attempts VALUES(?,?,?)").run(attemptId, sessionId,
          JSON.stringify({ status: "started", startedAtMs: now(), writerExclusionSha256: digest(state.maintenance) }));
      });
    },
    // Internal producer only: intentionally absent from dispatchQdrantWindowAction.
    recordLegacyDrain(receipt) {
      return transaction(() => {
        const state = tick(read());
        if (state.mode !== "RUNNING" || state.maintenance?.status !== "active" || count("sending") || count("unknown")) fail("QDRANT_MAINTENANCE_BUSY");
        const { evidenceSha256, ...core } = receipt ?? {};
        const attemptRow = db.prepare("SELECT value FROM qdrant_legacy_drain_attempts WHERE attempt_id=? AND session_id=?").get(receipt?.attemptId ?? "", sessionId);
        const attempt = attemptRow ? JSON.parse(attemptRow.value) : null;
        if (receipt?.method !== "qdrant-1.18.2-shard-snapshot-plunger" || receipt.qdrantVersion !== "1.18.2"
            || !/^[a-f0-9-]{36}$/.test(receipt.attemptId ?? "")
            || attempt?.status !== "started" || attempt.writerExclusionSha256 !== receipt.writerExclusionSha256
            || receipt.priorSubmissionsProcessed !== true || receipt.writerCoverageVerified !== false
            || receipt.unknownRowsReconciled !== false || digest(core) !== evidenceSha256
            || receipt.writerExclusionSha256 !== digest(state.maintenance)
            || !Number.isSafeInteger(receipt.startedAtMs) || !Number.isSafeInteger(receipt.completedAtMs)
            || receipt.startedAtMs > receipt.completedAtMs || receipt.completedAtMs > now()
            || now() - receipt.startedAtMs > 15_000 || !Number.isFinite(receipt.elapsedMs)
            || receipt.elapsedMs < 0 || receipt.elapsedMs >= 15_000
            || !Array.isArray(receipt.snapshots) || receipt.snapshots.length !== 3
            || receipt.snapshots.some((s, i) => s.collection !== WINDOW_COLLECTIONS[i] || s.shardId !== 0
              || !s.snapshotName?.startsWith(`${s.collection}-shard-0-`) || !Number.isSafeInteger(s.size) || s.size <= 0)) fail("QDRANT_LEGACY_DRAIN_INVALID");
        state.legacyDrain = { sessionId, receipt };
        db.prepare("UPDATE qdrant_legacy_drain_attempts SET value=? WHERE attempt_id=? AND session_id=?").run(
          JSON.stringify({ ...attempt, status: "completed", receipt }), receipt.attemptId, sessionId);
        save(state);
      });
    },
    begin(batchId) {
      if (!/^[0-9]{8}T[0-9]{6}Z$/.test(String(batchId))) fail("QDRANT_BATCH_INVALID");
      const readiness = loadReadiness();
      const sampled = Date.parse(readiness?.verifiedAt || "");
      if (readiness?.schemaVersion !== 1 || readiness.designSha256 !== WINDOW_DESIGN_SHA
          || readiness.singleNode !== true || readiness.writersCovered !== true || readiness.legacyWritesDrained !== true
          || !/^[a-f0-9]{64}$/.test(readiness?.evidenceSha256 || "")
          || !Number.isFinite(sampled) || sampled > now() || now() - sampled > 30 * 60_000) fail("QDRANT_WINDOW_NOT_QUALIFIED");
      return transaction(() => {
        const state = tick(read());
        if (state.mode !== "RUNNING" || state.maintenance || count("unknown")) fail("QDRANT_WINDOW_BUSY_OR_UNKNOWN");
        if (db.prepare("SELECT 1 FROM qdrant_window_history WHERE batch_id=?").get(batchId)) fail("QDRANT_BATCH_ALREADY_ATTEMPTED");
        state.epoch++;
        state.mode = "DRAINING";
        state.window = { batchId, epoch: state.epoch, sessionId, startedAt: now(), deadline: now() + 120_000,
          designSha256: WINDOW_DESIGN_SHA, readinessSha256: digest(readiness),
          capturedSnapshots: [], queueHighWater: db.prepare("SELECT COALESCE(MAX(id),0) n FROM cache_queue").get().n };
        deadlineMono = monotonic() + 120_000;
        drainDeadlineMono = monotonic() + 15_000;
        return view(tick(state));
      });
    },
    recordSnapshot(epoch, descriptor) {
      this.status();
      return transaction(() => {
        const state = read(); requireWindow(state, epoch);
        if (state.mode !== "QUIESCENT" || !WINDOW_COLLECTIONS.includes(descriptor?.collection)
            || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,159}$/.test(descriptor?.snapshotName || "")) fail("QDRANT_CAPTURE_INVALID");
        const entry = { collection: descriptor.collection, snapshotName: descriptor.snapshotName };
        const old = state.window.capturedSnapshots.find((x) => x.collection === entry.collection);
        if (old && old.snapshotName !== entry.snapshotName) fail("QDRANT_CAPTURE_CONFLICT");
        if (!old) state.window.capturedSnapshots.push(entry);
        save(state);
      });
    },
    seal(epoch, descriptors) {
      // Expiration is committed in a separate transaction even when sealing fails.
      this.status();
      return transaction(() => {
        const state = read();
        requireWindow(state, epoch);
        if (now() >= state.window.deadline || monotonic() >= deadlineMono || now() < state.window.startedAt) fail("QDRANT_WINDOW_STALE");
        if (state.mode !== "QUIESCENT" || count("sending") || count("unknown") || state.maintenance) fail("QDRANT_NOT_QUIESCENT");
        if (!Array.isArray(descriptors) || descriptors.length !== 3) fail("QDRANT_CAPTURE_INVALID");
        const sorted = [...descriptors].sort((a, b) => String(a.collection).localeCompare(String(b.collection)));
        for (let i = 0; i < 3; i++) {
          const d = sorted[i];
          if (d.collection !== WINDOW_COLLECTIONS[i] || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,159}$/.test(d.snapshotName || "")
              || !/^[a-f0-9]{64}$/.test(d.configSha256 || "") || !Number.isSafeInteger(d.pointsCount) || d.pointsCount < 0) fail("QDRANT_CAPTURE_INVALID");
        }
        const core = { schemaVersion: 1, taskKey: "HM-20260815-001", ...state.window, outcome: "SEALED", endedAt: now(),
          descriptors: sorted.map(({ collection, snapshotName, configSha256, pointsCount }) => ({ collection, snapshotName, configSha256, pointsCount })) };
        const receipt = { ...core, receiptSha256: digest(core) };
        db.prepare("INSERT INTO qdrant_capture_receipts VALUES(?,?)").run(epoch, JSON.stringify(receipt));
        state.window = receipt;
        state.mode = "RUNNING";
        save(state);
        return receipt;
      });
    },
    getReceipt(epoch) {
      const row = db.prepare("SELECT value FROM qdrant_capture_receipts WHERE epoch=?").get(epoch);
      return row ? JSON.parse(row.value) : null;
    },
    abort(epoch) {
      return transaction(() => {
        const state = tick(read());
        if (state.epoch !== epoch) fail("QDRANT_WINDOW_STALE");
        if (activeModes.has(state.mode)) abort(state, "caller_abort");
        save(state);
        return view(state);
      });
    },
    claimWrite() {
      return transaction(() => {
        const state = tick(read());
        if (state.mode !== "RUNNING" || state.maintenance || count("sending")) return null;
        const row = db.prepare(`SELECT q.* FROM cache_queue q WHERE q.status='pending' AND q.next_attempt_at<=?
          AND NOT EXISTS(SELECT 1 FROM cache_queue older WHERE older.collection_name=q.collection_name AND older.id<q.id)
          ORDER BY q.id LIMIT 1`).get(now());
        if (!row) return null;
        db.prepare("UPDATE cache_queue SET status='sending', updated_at=? WHERE id=? AND status='pending'").run(now(), row.id);
        return { ...row, payload: JSON.parse(row.payload_json) };
      });
    },
    completeWrite(id) {
      return transaction(() => {
        read();
        if (db.prepare("DELETE FROM cache_queue WHERE id=? AND status='sending'").run(id).changes !== 1) fail("QDRANT_WRITE_NOT_ACTIVE");
      });
    },
    uncertainWrite(id) {
      return transaction(() => {
        read();
        db.prepare("UPDATE cache_queue SET status='unknown', updated_at=?, last_error='write_outcome_unknown' WHERE id=? AND status='sending'").run(now(), id);
      });
    },
    beginMaintenance() {
      return transaction(() => {
        const state = tick(read());
        if (state.mode !== "RUNNING" || state.maintenance || count("sending") || count("unknown")) fail("QDRANT_MAINTENANCE_BUSY");
        state.maintenance = { id: randomUUID(), status: "active", deadline: now() + 120_000 };
        save(state);
        return state.maintenance;
      });
    },
    finishMaintenance(id, completed) {
      return transaction(() => {
        const state = tick(read());
        if (state.maintenance?.id !== id || state.maintenance.status !== "active") fail("QDRANT_MAINTENANCE_STALE");
        state.maintenance = completed === true ? null : { ...state.maintenance, status: "unknown" };
        save(state);
      });
    }
  };
}
