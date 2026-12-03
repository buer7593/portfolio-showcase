import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  QDRANT_BACKUP_ENVIRONMENT, qdrantBackupConfig, qdrantUploader,
  fixedQdrantBackupConfigTarget, qdrantBackupConfigRegistryEntry,
  assertQdrantBackupConfigContract
} from "../release-executor/qdrant-backup-config-target.js";

function contract() {
  const { id, sha256, size, registry: { absolutePath, ...target } } = qdrantUploader;
  return { task: { key: "HM-20260815-001" },
    plan: { sha256: "fd33739319cb1f59889a22f2b36644748bbd2ed4654625e10382bae78d2237fd" },
    deploymentApproval: { mode: "ordinary_reversible", authorized: true },
    targets: [{ ...target, registryId: id, oldSha256: "absent", candidateSha256: sha256, size }],
    services: [], infrastructureActions: [], retirements: [] };
}

test("only the fixed official binary receives the root executable target", () => {
  assert.deepEqual(fixedQdrantBackupConfigTarget(qdrantUploader.id, qdrantUploader.registry.sourcePath), qdrantUploader.registry);
  assert.equal(fixedQdrantBackupConfigTarget(qdrantUploader.id, "ops/other/rclone"), null);
  assert.equal(fixedQdrantBackupConfigTarget("other-uploader", qdrantUploader.registry.sourcePath), null);
  assert.deepEqual(qdrantBackupConfigRegistryEntry(qdrantUploader.registry.sourcePath), { id: qdrantUploader.id, ...qdrantUploader.registry });
  assert.doesNotThrow(() => assertQdrantBackupConfigContract(contract()));
});

test("reject substituted artifact, overwrite, identity, source, ownership and service activation", () => {
  const mutations = [
    c => c.targets[0].candidateSha256 = "0".repeat(64),
    c => c.targets[0].oldSha256 = "0".repeat(64),
    c => c.targets[0].sourcePath = "ops/other/rclone",
    c => c.targets[0].relativePath = "ops/other/rclone",
    c => c.targets[0].registryId = "other-uploader",
    c => c.targets[0].mode = "0777",
    c => c.targets[0].uid = 999,
    c => c.targets[0].size--,
    c => c.task.key = "HM-20261003-002",
    c => c.plan.sha256 = "0".repeat(64),
    c => c.deploymentApproval.authorized = false,
    c => c.services.push("main-site"),
    c => c.targets.push({ ...c.targets[0] }),
    c => c.retirements.push({}),
    c => c.infrastructureActions.push({})
  ];
  for (const mutate of mutations) {
    const c = contract(); mutate(c);
    assert.throws(() => assertQdrantBackupConfigContract(c), { code: "RELEASE_QDRANT_UPLOADER_CONTRACT_INVALID" });
  }
});

test("cold configuration remains separately bounded and matches the declared source", async () => {
  assert.equal(await readFile(new URL("../ops/huimaomao-backup/qdrant-backup.env", import.meta.url), "utf8"), QDRANT_BACKUP_ENVIRONMENT);
  const { absolutePath, ...target } = qdrantBackupConfig.registry;
  const c = { task: { key: "HM-20260815-001" }, targets: [{ ...target, registryId: qdrantBackupConfig.id, candidateSha256: qdrantBackupConfig.sha256 }], services: [] };
  assert.doesNotThrow(() => assertQdrantBackupConfigContract(c));
  c.services.push("main-site");
  assert.throws(() => assertQdrantBackupConfigContract(c), { code: "RELEASE_QDRANT_CONFIG_CONTRACT_INVALID" });
});
