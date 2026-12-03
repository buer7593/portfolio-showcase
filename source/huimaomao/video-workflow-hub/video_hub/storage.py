from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def json_dump(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def json_load(value: str | None, default: object) -> object:
    if value is None:
        return default
    return json.loads(value)


class Storage:
    def __init__(self, database_path: Path):
        self.database_path = database_path
        self.database_path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path, timeout=30)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA busy_timeout=30000")
        return connection

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        connection = self.connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    @contextmanager
    def session(self) -> Iterator[sqlite3.Connection]:
        connection = self.connect()
        try:
            yield connection
        finally:
            connection.close()

    def initialize(self) -> None:
        ddl = """
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          owner_ref TEXT NOT NULL,
          name TEXT NOT NULL,
          pipeline_id TEXT NOT NULL,
          status TEXT NOT NULL,
          target_json TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 0,
          source_ref TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_ref, updated_at);

        CREATE TABLE IF NOT EXISTS stages (
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          stage_id TEXT NOT NULL,
          ordinal INTEGER NOT NULL,
          name TEXT NOT NULL,
          approval_required INTEGER NOT NULL,
          status TEXT NOT NULL,
          artifact_id TEXT,
          rejection_comment TEXT,
          invalid_reason TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY(project_id, stage_id)
        );

        CREATE TABLE IF NOT EXISTS artifacts (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          stage_id TEXT NOT NULL,
          filename TEXT NOT NULL,
          relative_path TEXT NOT NULL,
          sha256 TEXT NOT NULL,
          media_type TEXT NOT NULL,
          metadata_json TEXT NOT NULL,
          valid INTEGER NOT NULL DEFAULT 1,
          created_revision INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_artifacts_project_stage
          ON artifacts(project_id, stage_id, created_at);

        CREATE TABLE IF NOT EXISTS approvals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          stage_id TEXT NOT NULL,
          artifact_id TEXT NOT NULL,
          artifact_sha256 TEXT NOT NULL,
          decision TEXT NOT NULL,
          comment TEXT NOT NULL,
          owner_ref TEXT NOT NULL,
          project_revision INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tool_calls (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          tool_id TEXT NOT NULL,
          status TEXT NOT NULL,
          arguments_json TEXT NOT NULL,
          result_json TEXT,
          error_text TEXT,
          cost REAL NOT NULL DEFAULT 0,
          worker_pid INTEGER,
          started_at TEXT NOT NULL,
          finished_at TEXT
        );

        CREATE TABLE IF NOT EXISTS costs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          tool_call_id TEXT NOT NULL,
          amount REAL NOT NULL CHECK(amount = 0),
          currency TEXT NOT NULL DEFAULT 'CNY',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS decisions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          summary TEXT NOT NULL,
          alternatives_json TEXT NOT NULL,
          risk TEXT NOT NULL,
          cost REAL NOT NULL CHECK(cost = 0),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS errors (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          stage_id TEXT,
          code TEXT NOT NULL,
          message TEXT NOT NULL,
          details_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS checkpoints (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          revision INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE(project_id, revision)
        );
        """
        with self.session() as connection:
            connection.executescript(ddl)
            columns = {
                row["name"]
                for row in connection.execute("PRAGMA table_info(tool_calls)").fetchall()
            }
            if "worker_pid" not in columns:
                connection.execute("ALTER TABLE tool_calls ADD COLUMN worker_pid INTEGER")
            connection.commit()
        if os.name != "nt":
            self.database_path.chmod(0o600)

    def project_row(
        self, connection: sqlite3.Connection, project_id: str, owner_ref: str | None = None
    ) -> sqlite3.Row | None:
        if owner_ref is None:
            return connection.execute(
                "SELECT * FROM projects WHERE id=?", (project_id,)
            ).fetchone()
        return connection.execute(
            "SELECT * FROM projects WHERE id=? AND owner_ref=?", (project_id, owner_ref)
        ).fetchone()

    def snapshot(self, connection: sqlite3.Connection, project_id: str) -> dict:
        project = self.project_row(connection, project_id)
        if project is None:
            raise KeyError(project_id)
        stages = connection.execute(
            "SELECT * FROM stages WHERE project_id=? ORDER BY ordinal", (project_id,)
        ).fetchall()
        artifacts = connection.execute(
            "SELECT * FROM artifacts WHERE project_id=? ORDER BY created_at, id", (project_id,)
        ).fetchall()
        approvals = connection.execute(
            "SELECT * FROM approvals WHERE project_id=? ORDER BY id", (project_id,)
        ).fetchall()
        tool_calls = connection.execute(
            "SELECT * FROM tool_calls WHERE project_id=? ORDER BY started_at", (project_id,)
        ).fetchall()
        errors = connection.execute(
            "SELECT * FROM errors WHERE project_id=? ORDER BY id", (project_id,)
        ).fetchall()
        decisions = connection.execute(
            "SELECT * FROM decisions WHERE project_id=? ORDER BY id", (project_id,)
        ).fetchall()
        cost_total = connection.execute(
            "SELECT COALESCE(SUM(amount),0) AS total FROM costs WHERE project_id=?", (project_id,)
        ).fetchone()["total"]
        return {
            "id": project["id"],
            "ownerRef": project["owner_ref"],
            "name": project["name"],
            "pipelineId": project["pipeline_id"],
            "status": project["status"],
            "target": json_load(project["target_json"], {}),
            "revision": project["revision"],
            "sourceRef": project["source_ref"],
            "createdAt": project["created_at"],
            "updatedAt": project["updated_at"],
            "stages": [
                {
                    "id": row["stage_id"],
                    "name": row["name"],
                    "ordinal": row["ordinal"],
                    "approvalRequired": bool(row["approval_required"]),
                    "status": row["status"],
                    "artifactId": row["artifact_id"],
                    "rejectionComment": row["rejection_comment"],
                    "invalidReason": row["invalid_reason"],
                    "updatedAt": row["updated_at"],
                }
                for row in stages
            ],
            "artifacts": [
                {
                    "id": row["id"],
                    "stageId": row["stage_id"],
                    "filename": row["filename"],
                    "relativePath": row["relative_path"],
                    "sha256": row["sha256"],
                    "mediaType": row["media_type"],
                    "metadata": json_load(row["metadata_json"], {}),
                    "valid": bool(row["valid"]),
                    "createdRevision": row["created_revision"],
                    "createdAt": row["created_at"],
                }
                for row in artifacts
            ],
            "approvals": [
                {
                    "id": row["id"],
                    "stageId": row["stage_id"],
                    "artifactId": row["artifact_id"],
                    "artifactSha256": row["artifact_sha256"],
                    "decision": row["decision"],
                    "comment": row["comment"],
                    "ownerRef": row["owner_ref"],
                    "projectRevision": row["project_revision"],
                    "createdAt": row["created_at"],
                }
                for row in approvals
            ],
            "toolCalls": [
                {
                    "id": row["id"],
                    "toolId": row["tool_id"],
                    "status": row["status"],
                    "arguments": json_load(row["arguments_json"], {}),
                    "result": json_load(row["result_json"], None),
                    "error": row["error_text"],
                    "cost": row["cost"],
                    "startedAt": row["started_at"],
                    "finishedAt": row["finished_at"],
                }
                for row in tool_calls
            ],
            "errors": [
                {
                    "id": row["id"],
                    "stageId": row["stage_id"],
                    "code": row["code"],
                    "message": row["message"],
                    "details": json_load(row["details_json"], {}),
                    "createdAt": row["created_at"],
                }
                for row in errors
            ],
            "decisions": [
                {
                    "id": row["id"],
                    "kind": row["kind"],
                    "summary": row["summary"],
                    "alternatives": json_load(row["alternatives_json"], []),
                    "risk": row["risk"],
                    "cost": row["cost"],
                    "createdAt": row["created_at"],
                }
                for row in decisions
            ],
            "cost": {"actual": float(cost_total), "currency": "CNY"},
        }

    def checkpoint(self, connection: sqlite3.Connection, project_id: str) -> None:
        state = self.snapshot(connection, project_id)
        connection.execute(
            """
            INSERT INTO checkpoints(project_id, revision, state_json, created_at)
            VALUES(?,?,?,?)
            """,
            (project_id, state["revision"], json_dump(state), utc_now()),
        )
