from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from .config import HubConfig
from .contracts import ContractRegistry
from .errors import ConflictError, ForbiddenError, NotFoundError, ToolError, ValidationError
from .security import (
    PathGuard,
    copy_file_verified,
    safe_filename,
    sha256_file,
    write_bytes_atomic,
)
from .storage import Storage, json_dump, utc_now
from .tools import LocalToolRegistry, ToolContext


SAFE_SCOPE_SEGMENT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
SAFE_ASSET_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$")
STALE_ATOMIC_TEMP = re.compile(r"^\..+\.[0-9a-f]{32}\.tmp$")
STALE_RENDER_TEMP = re.compile(
    r"^(?:\..+_[0-9a-f]{32}\.partial\.mp4|\.render_[0-9a-f]{32}\.srt)$"
)


def _pid_is_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    if pid == os.getpid():
        return True
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


class WorkflowEngine:
    def __init__(self, config: HubConfig | None = None):
        self.config = config or HubConfig.from_env()
        self.config.ensure_directories()
        self.storage = Storage(self.config.database_path)
        self.contracts = ContractRegistry(self.config.project_root)
        pipeline_path = self.config.project_root / "pipeline_defs" / "本地视频制作.json"
        self.pipeline = json.loads(pipeline_path.read_text(encoding="utf-8"))
        self.contracts.validate("pipeline", self.pipeline)
        self.stage_order = [item["id"] for item in self.pipeline["stages"]]
        self.stage_defs = {item["id"]: item for item in self.pipeline["stages"]}
        self.path_guard = PathGuard(
            [self.config.data_dir, self.config.exchange_dir], self.config.max_file_bytes
        )
        self.tools = LocalToolRegistry(self.config)
        self._recover_interrupted_tool_calls()

    def _recover_interrupted_tool_calls(self) -> None:
        with self.storage.transaction() as connection:
            rows = connection.execute(
                """
                SELECT id,project_id,tool_id,worker_pid
                FROM tool_calls WHERE status='running'
                """
            ).fetchall()
            rows = [row for row in rows if not _pid_is_alive(row["worker_pid"])]
            if not rows:
                return
            by_project: dict[str, list[sqlite3.Row]] = {}
            for row in rows:
                by_project.setdefault(row["project_id"], []).append(row)
            for project_id, calls in by_project.items():
                for call in calls:
                    connection.execute(
                        """
                        UPDATE tool_calls
                        SET status='failed',error_text='服务中断，工具结果未确认',finished_at=?
                        WHERE id=?
                        """,
                        (utc_now(), call["id"]),
                    )
                    connection.execute(
                        """
                        INSERT INTO costs(project_id,tool_call_id,amount,currency,created_at)
                        SELECT ?,?,0,'CNY',?
                        WHERE NOT EXISTS(SELECT 1 FROM costs WHERE tool_call_id=?)
                        """,
                        (project_id, call["id"], utc_now(), call["id"]),
                    )
                    stage_id = self.tools.describe().get(call["tool_id"], {}).get("stage")
                    self._record_error(
                        connection,
                        project_id,
                        stage_id,
                        "interrupted_tool_call",
                        "服务中断，原工具调用已标记失败，可从当前检查点重新执行",
                        {"toolCallId": call["id"], "toolId": call["tool_id"]},
                    )
                    if stage_id:
                        connection.execute(
                            """
                            UPDATE stages
                            SET status='failed',invalid_reason='服务中断，可重新执行',updated_at=?
                            WHERE project_id=? AND stage_id=?
                            """,
                            (utc_now(), project_id, stage_id),
                        )
                live_call = connection.execute(
                    """
                    SELECT worker_pid FROM tool_calls
                    WHERE project_id=? AND status='running'
                    """,
                    (project_id,),
                ).fetchall()
                if not any(_pid_is_alive(row["worker_pid"]) for row in live_call):
                    self._cleanup_stale_tool_temps(project_id)
                self._next_revision(connection, project_id)
                self.storage.checkpoint(connection, project_id)

    def _cleanup_stale_tool_temps(self, project_id: str) -> None:
        project_dir = self._project_dir(project_id)
        if not project_dir.exists():
            return
        for path in project_dir.rglob("*"):
            if path.is_symlink() or not path.is_file():
                continue
            if STALE_ATOMIC_TEMP.fullmatch(path.name) or STALE_RENDER_TEMP.fullmatch(
                path.name
            ):
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass

    def _project_dir(self, project_id: str) -> Path:
        return self.config.data_dir / "项目" / project_id

    @staticmethod
    def _scope_segment(owner_ref: str) -> str:
        value = owner_ref.strip()
        if SAFE_SCOPE_SEGMENT.fullmatch(value) and ".." not in value:
            return value
        return hashlib.sha256(value.encode("utf-8")).hexdigest()

    def _exchange_project_dir(self, owner_ref: str, project_id: str) -> Path:
        return self.config.exchange_dir / self._scope_segment(owner_ref) / project_id

    def _project_path_guard(self, owner_ref: str, project_id: str) -> PathGuard:
        return PathGuard(
            [
                self._project_dir(project_id).resolve(),
                self._exchange_project_dir(owner_ref, project_id).resolve(),
            ],
            self.config.max_file_bytes,
        )

    def _project_bytes(self, project_id: str) -> int:
        project_dir = self._project_dir(project_id)
        if not project_dir.exists():
            return 0
        total = 0
        for path in project_dir.rglob("*"):
            if path.is_symlink():
                raise ValidationError("项目目录包含不安全链接")
            if path.is_file():
                total += path.stat().st_size
        return total

    def _ensure_project_capacity(self, project_id: str, incoming_bytes: int) -> None:
        incoming = max(0, int(incoming_bytes))
        current = self._project_bytes(project_id)
        if current + incoming > self.config.max_project_bytes:
            raise ValidationError(
                "项目存储空间不足",
                details={
                    "currentBytes": current,
                    "incomingBytes": incoming,
                    "limitBytes": self.config.max_project_bytes,
                },
            )
        free = shutil.disk_usage(self._project_dir(project_id)).free
        if free - incoming < self.config.min_free_bytes:
            raise ValidationError(
                "服务器磁盘剩余空间不足",
                details={
                    "freeBytes": free,
                    "incomingBytes": incoming,
                    "reserveBytes": self.config.min_free_bytes,
                },
            )

    @staticmethod
    def _assert_no_running_tool(
        connection: sqlite3.Connection, project_id: str
    ) -> None:
        running = connection.execute(
            """
            SELECT id,tool_id FROM tool_calls
            WHERE project_id=? AND status='running'
            ORDER BY started_at LIMIT 1
            """,
            (project_id,),
        ).fetchone()
        if running is not None:
            raise ConflictError(
                "项目有本地工具正在执行，请等待完成后再修改",
                details={"toolCallId": running["id"], "toolId": running["tool_id"]},
            )

    @staticmethod
    def _require_owner(owner_ref: str) -> str:
        owner = owner_ref.strip()
        if not owner or len(owner) > 200:
            raise ForbiddenError("缺少或无效的owner标识")
        return owner

    @staticmethod
    def _check_revision(row: sqlite3.Row, expected: int) -> None:
        actual = int(row["revision"])
        if actual != expected:
            raise ConflictError(
                "项目已被其他请求修改，请刷新后重试",
                details={"expectedRevision": expected, "actualRevision": actual},
            )

    def _owned_project(
        self, connection: sqlite3.Connection, project_id: str, owner_ref: str
    ) -> sqlite3.Row:
        row = self.storage.project_row(connection, project_id, self._require_owner(owner_ref))
        if row is None or row["status"] == "deleted":
            raise NotFoundError("项目不存在")
        return row

    def _next_revision(self, connection: sqlite3.Connection, project_id: str) -> int:
        now = utc_now()
        connection.execute(
            "UPDATE projects SET revision=revision+1, updated_at=? WHERE id=?",
            (now, project_id),
        )
        return int(
            connection.execute("SELECT revision FROM projects WHERE id=?", (project_id,)).fetchone()[
                "revision"
            ]
        )

    def _record_decision(
        self,
        connection: sqlite3.Connection,
        project_id: str,
        kind: str,
        summary: str,
        *,
        alternatives: list | None = None,
        risk: str = "",
    ) -> None:
        connection.execute(
            """
            INSERT INTO decisions(project_id,kind,summary,alternatives_json,risk,cost,created_at)
            VALUES(?,?,?,?,?,0,?)
            """,
            (project_id, kind, summary, json_dump(alternatives or []), risk, utc_now()),
        )

    def _record_error(
        self,
        connection: sqlite3.Connection,
        project_id: str | None,
        stage_id: str | None,
        code: str,
        message: str,
        details: dict | None = None,
    ) -> None:
        connection.execute(
            """
            INSERT INTO errors(project_id,stage_id,code,message,details_json,created_at)
            VALUES(?,?,?,?,?,?)
            """,
            (project_id, stage_id, code, message, json_dump(details or {}), utc_now()),
        )

    def create_project(self, owner_ref: str, payload: dict) -> dict:
        owner = self._require_owner(owner_ref)
        self.contracts.validate("project-create", payload)
        project_id = uuid.uuid4().hex
        now = utc_now()
        target = {
            "width": int(payload["target"]["width"]),
            "height": int(payload["target"]["height"]),
            "fps": float(payload["target"]["fps"]),
            "duration_seconds": float(payload["target"]["duration_seconds"]),
            "audio_required": bool(payload["target"].get("audio_required", False)),
            "subtitles_required": bool(payload["target"].get("subtitles_required", False)),
            "dynamic_motion_promised": bool(
                payload["target"].get("dynamic_motion_promised", False)
            ),
        }
        project_dir = self._project_dir(project_id)
        project_dir.mkdir(parents=True, exist_ok=False, mode=0o700)
        if os.name != "nt":
            project_dir.chmod(0o700)
        try:
            with self.storage.transaction() as connection:
                connection.execute(
                    """
                    INSERT INTO projects(
                      id,owner_ref,name,pipeline_id,status,target_json,revision,created_at,updated_at
                    ) VALUES(?,?,?,?,?,?,0,?,?)
                    """,
                    (
                        project_id,
                        owner,
                        payload["name"].strip(),
                        self.pipeline["id"],
                        "active",
                        json_dump(target),
                        now,
                        now,
                    ),
                )
                for ordinal, definition in enumerate(self.pipeline["stages"]):
                    connection.execute(
                        """
                        INSERT INTO stages(
                          project_id,stage_id,ordinal,name,approval_required,status,updated_at
                        ) VALUES(?,?,?,?,?,'pending',?)
                        """,
                        (
                            project_id,
                            definition["id"],
                            ordinal,
                            definition["name"],
                            int(definition["approval_required"]),
                            now,
                        ),
                    )
                self._record_decision(
                    connection,
                    project_id,
                    "pipeline_selected",
                    "选择本地视频制作V1流水线",
                    alternatives=[],
                    risk="仅使用显式注册的零费用本地工具",
                )
                self.storage.checkpoint(connection, project_id)
                return self.storage.snapshot(connection, project_id)
        except Exception:
            shutil.rmtree(project_dir, ignore_errors=True)
            raise

    def list_projects(self, owner_ref: str) -> list[dict]:
        owner = self._require_owner(owner_ref)
        with self.storage.session() as connection:
            rows = connection.execute(
                """
                SELECT id,name,status,revision,created_at,updated_at,target_json
                FROM projects WHERE owner_ref=? AND status!='deleted'
                ORDER BY updated_at DESC
                """,
                (owner,),
            ).fetchall()
            return [
                {
                    "id": row["id"],
                    "name": row["name"],
                    "status": row["status"],
                    "revision": row["revision"],
                    "target": json.loads(row["target_json"]),
                    "createdAt": row["created_at"],
                    "updatedAt": row["updated_at"],
                }
                for row in rows
            ]

    def get_project(self, owner_ref: str, project_id: str) -> dict:
        with self.storage.session() as connection:
            row = self._owned_project(connection, project_id, owner_ref)
            return self.storage.snapshot(connection, row["id"])

    def delete_project(self, owner_ref: str, project_id: str, expected_revision: int) -> dict:
        with self.storage.transaction() as connection:
            row = self._owned_project(connection, project_id, owner_ref)
            self._check_revision(row, expected_revision)
            self._assert_no_running_tool(connection, project_id)
            revision = self._next_revision(connection, project_id)
            connection.execute(
                "UPDATE projects SET status='deleted' WHERE id=?", (project_id,)
            )
            self._record_decision(
                connection,
                project_id,
                "project_deleted",
                "项目标记为已删除，数据库和产物保留以便审计恢复",
            )
            self.storage.checkpoint(connection, project_id)
            return {"id": project_id, "deleted": True, "revision": revision}

    def _assert_dependencies(
        self, connection: sqlite3.Connection, project_id: str, stage_id: str
    ) -> None:
        definition = self.stage_defs[stage_id]
        for dependency in definition["depends_on"]:
            row = connection.execute(
                "SELECT status FROM stages WHERE project_id=? AND stage_id=?",
                (project_id, dependency),
            ).fetchone()
            if row is None or row["status"] not in {"approved", "completed"}:
                raise ValidationError(
                    "前置阶段尚未完成",
                    details={"stageId": stage_id, "blockedBy": dependency},
                )

    def _invalidate_downstream(
        self,
        connection: sqlite3.Connection,
        project_id: str,
        stage_id: str,
        reason: str,
    ) -> None:
        index = self.stage_order.index(stage_id)
        downstream = self.stage_order[index + 1 :]
        if not downstream:
            return
        placeholders = ",".join("?" for _ in downstream)
        now = utc_now()
        connection.execute(
            f"""
            UPDATE stages
            SET status='invalidated', invalid_reason=?, rejection_comment=NULL, updated_at=?
            WHERE project_id=? AND stage_id IN ({placeholders})
              AND (artifact_id IS NOT NULL OR status!='pending')
            """,
            (reason, now, project_id, *downstream),
        )
        connection.execute(
            f"""
            UPDATE artifacts SET valid=0
            WHERE project_id=? AND stage_id IN ({placeholders}) AND valid=1
            """,
            (project_id, *downstream),
        )

    def _write_artifact(
        self,
        project_id: str,
        stage_id: str,
        revision: int,
        *,
        filename: str,
        content: Any | None = None,
        source_path: str | None = None,
        expected_sha256: str | None = None,
        media_type: str | None = None,
        metadata: dict | None = None,
        copy_source: bool = True,
        path_guard: PathGuard | None = None,
        created_paths: list[Path] | None = None,
    ) -> dict:
        artifact_id = uuid.uuid4().hex
        stage_dir = self._project_dir(project_id) / "stages" / stage_id
        stage_dir.mkdir(parents=True, exist_ok=True)
        filename = safe_filename(filename, f"{stage_id}.json")
        destination = stage_dir / f"r{revision}_{artifact_id}_{filename}"
        if source_path is not None:
            guard = path_guard or self.path_guard
            source = guard.validate_input(source_path, expected_sha256)
            if copy_source:
                self._ensure_project_capacity(project_id, source.stat().st_size)
                digest, _ = copy_file_verified(
                    source,
                    destination,
                    expected_sha256=expected_sha256,
                    max_bytes=self.config.max_file_bytes,
                )
                if created_paths is not None:
                    created_paths.append(destination)
            else:
                destination = source
                digest = sha256_file(destination)
            detected_media = mimetypes.guess_type(source.name)[0]
        else:
            detected_media = None
            if isinstance(content, str) and Path(filename).suffix.lower() in {
                ".txt",
                ".md",
                ".srt",
                ".ass",
            }:
                encoded = content.encode("utf-8")
            else:
                encoded = json.dumps(content, ensure_ascii=False, indent=2).encode("utf-8")
            self._ensure_project_capacity(project_id, len(encoded))
            digest, _ = write_bytes_atomic(
                destination,
                encoded,
                max_bytes=self.config.max_file_bytes,
            )
            if created_paths is not None:
                created_paths.append(destination)
        return {
            "id": artifact_id,
            "filename": destination.name if source_path and not copy_source else filename,
            "path": destination,
            "relativePath": str(destination.relative_to(self.config.data_dir))
            if destination.is_relative_to(self.config.data_dir)
            else str(destination),
            "sha256": digest,
            "mediaType": media_type or detected_media or "application/json",
            "metadata": metadata or {},
            "revision": revision,
        }

    def _insert_artifact(
        self,
        connection: sqlite3.Connection,
        project_id: str,
        stage_id: str,
        artifact: dict,
        *,
        valid: bool = True,
    ) -> None:
        connection.execute(
            """
            INSERT INTO artifacts(
              id,project_id,stage_id,filename,relative_path,sha256,media_type,
              metadata_json,valid,created_revision,created_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                artifact["id"],
                project_id,
                stage_id,
                artifact["filename"],
                artifact["relativePath"],
                artifact["sha256"],
                artifact["mediaType"],
                json_dump(artifact.get("metadata") or {}),
                int(valid),
                artifact["revision"],
                utc_now(),
            ),
        )

    def _validate_assets_manifest(
        self,
        content: Any,
        owner_ref: str,
        project_id: str,
        created_paths: list[Path] | None = None,
    ) -> dict:
        if not isinstance(content, dict) or not isinstance(content.get("assets"), list):
            raise ValidationError("assets阶段必须提交包含assets数组的JSON对象")
        if not content["assets"]:
            raise ValidationError("assets阶段至少需要一个素材")
        if len(content["assets"]) > self.config.max_assets:
            raise ValidationError(
                "assets阶段素材数量超过限制",
                details={"limit": self.config.max_assets},
            )
        normalized = dict(content)
        normalized_assets = []
        seen_ids: set[str] = set()
        exchange_dir = self._exchange_project_dir(owner_ref, project_id)
        pinned_dir = self._project_dir(project_id) / "assets"
        scoped_guard = PathGuard(
            [exchange_dir.resolve(), pinned_dir.resolve()],
            self.config.max_file_bytes,
        )
        for index, item in enumerate(content["assets"], start=1):
            if not isinstance(item, dict):
                raise ValidationError(f"第{index}项素材不是对象")
            asset_id = str(item.get("assetId") or item.get("id") or "").strip()
            required = ("name", "kind", "sha256")
            missing = [key for key in required if not item.get(key)]
            if not asset_id:
                missing.insert(0, "assetId")
            if missing:
                raise ValidationError(
                    f"第{index}项素材缺少字段", details={"missing": missing}
                )
            if not SAFE_ASSET_ID.fullmatch(asset_id) or ".." in asset_id:
                raise ValidationError(f"第{index}项素材编号无效")
            if asset_id in seen_ids:
                raise ValidationError(f"第{index}项素材编号重复")
            seen_ids.add(asset_id)
            expected_sha256 = str(item["sha256"]).lower()
            if not re.fullmatch(r"[0-9a-f]{64}", expected_sha256):
                raise ValidationError(f"第{index}项素材哈希无效")
            raw_path = item.get("path")
            if raw_path:
                source = scoped_guard.validate_input(raw_path, expected_sha256)
            else:
                candidates = sorted(exchange_dir.glob(f"{expected_sha256}.*"))
                if len(candidates) != 1:
                    raise ValidationError(
                        f"第{index}项素材无法按assetId解析",
                        details={"assetId": asset_id},
                    )
                source = scoped_guard.validate_input(candidates[0], expected_sha256)
            source_stat = source.stat()
            if item.get("bytes") is not None and int(item["bytes"]) != source_stat.st_size:
                raise ValidationError(
                    f"第{index}项素材大小不一致",
                    details={"expected": item["bytes"], "actual": source_stat.st_size},
                )
            extension = source.suffix.lower()
            if not re.fullmatch(r"\.[a-z0-9]{1,8}", extension):
                extension = ".bin"
            destination = pinned_dir / f"{expected_sha256}{extension}"
            if destination.exists():
                scoped_guard.validate_input(destination, expected_sha256)
            elif source != destination:
                self._ensure_project_capacity(project_id, source_stat.st_size)
                digest, _ = copy_file_verified(
                    source,
                    destination,
                    expected_sha256=expected_sha256,
                    max_bytes=self.config.max_file_bytes,
                )
                if digest != expected_sha256:
                    raise ValidationError(f"第{index}项素材固定副本哈希不一致")
                if created_paths is not None:
                    created_paths.append(destination)
            normalized_assets.append(
                {
                    **item,
                    "id": asset_id,
                    "assetId": asset_id,
                    "path": str(destination),
                    "sourcePath": str(source),
                    "sha256": expected_sha256,
                    "bytes": destination.stat().st_size,
                    "mime": item.get("mime")
                    or mimetypes.guess_type(destination.name)[0]
                    or "application/octet-stream",
                }
            )
        normalized["assets"] = normalized_assets
        return normalized

    def submit_stage(self, owner_ref: str, payload: dict) -> dict:
        self.contracts.validate("stage-submit", payload)
        project_id = payload["projectId"]
        stage_id = payload["stageId"]
        if stage_id not in self.stage_defs:
            raise ValidationError("未知阶段", details={"stageId": stage_id})
        if stage_id in {"render", "quality_check", "report"}:
            raise ValidationError(
                "该阶段只能由已注册的本地工具生成",
                details={"stageId": stage_id},
            )
        content = payload.get("content")
        created_paths: list[Path] = []
        artifact: dict | None = None
        try:
            with self.storage.transaction() as connection:
                project = self._owned_project(connection, project_id, owner_ref)
                self._check_revision(project, payload["expectedRevision"])
                self._assert_no_running_tool(connection, project_id)
                self._assert_dependencies(connection, project_id, stage_id)
                if stage_id == "assets" and "content" in payload:
                    content = self._validate_assets_manifest(
                        content,
                        owner_ref,
                        project_id,
                        created_paths,
                    )
                new_revision = int(project["revision"]) + 1
                current = connection.execute(
                    "SELECT artifact_id FROM stages WHERE project_id=? AND stage_id=?",
                    (project_id, stage_id),
                ).fetchone()
                old_artifact_id = current["artifact_id"] if current else None
                filename = payload.get("filename") or f"{stage_id}.json"
                artifact = self._write_artifact(
                    project_id,
                    stage_id,
                    new_revision,
                    filename=filename,
                    content=content,
                    source_path=payload.get("sourcePath"),
                    expected_sha256=payload.get("sha256"),
                    media_type=payload.get("mediaType"),
                    metadata=payload.get("metadata"),
                    path_guard=self._project_path_guard(owner_ref, project_id),
                    created_paths=created_paths,
                )
                if old_artifact_id:
                    connection.execute(
                        "UPDATE artifacts SET valid=0 WHERE id=?", (old_artifact_id,)
                    )
                self._insert_artifact(connection, project_id, stage_id, artifact)
                approval_required = bool(self.stage_defs[stage_id]["approval_required"])
                status = "awaiting_approval" if approval_required else "completed"
                connection.execute(
                    """
                    UPDATE stages
                    SET status=?,artifact_id=?,rejection_comment=NULL,invalid_reason=NULL,updated_at=?
                    WHERE project_id=? AND stage_id=?
                    """,
                    (status, artifact["id"], utc_now(), project_id, stage_id),
                )
                if old_artifact_id:
                    self._invalidate_downstream(
                        connection,
                        project_id,
                        stage_id,
                        f"{stage_id}产物已在修订{new_revision}中变更",
                    )
                self._next_revision(connection, project_id)
                self._record_decision(
                    connection,
                    project_id,
                    "stage_submitted",
                    f"提交阶段{stage_id}产物并计算SHA-256",
                    risk="变更上游会使已有下游结果失效" if old_artifact_id else "",
                )
                self.storage.checkpoint(connection, project_id)
                return self.storage.snapshot(connection, project_id)
        except Exception:
            for path in reversed(created_paths):
                path.unlink(missing_ok=True)
            raise

    def approve(self, owner_ref: str, payload: dict) -> dict:
        self.contracts.validate("approval", payload)
        project_id = payload["projectId"]
        stage_id = payload["stageId"]
        if stage_id not in self.stage_defs or not self.stage_defs[stage_id]["approval_required"]:
            raise ValidationError("该阶段不是审批门")
        with self.storage.transaction() as connection:
            project = self._owned_project(connection, project_id, owner_ref)
            self._check_revision(project, payload["expectedRevision"])
            self._assert_no_running_tool(connection, project_id)
            stage = connection.execute(
                "SELECT * FROM stages WHERE project_id=? AND stage_id=?",
                (project_id, stage_id),
            ).fetchone()
            if stage["status"] != "awaiting_approval" or not stage["artifact_id"]:
                raise ValidationError("阶段当前不可审批", details={"status": stage["status"]})
            artifact = connection.execute(
                "SELECT * FROM artifacts WHERE id=? AND valid=1", (stage["artifact_id"],)
            ).fetchone()
            if artifact is None:
                raise ValidationError("当前阶段产物已失效")
            self._artifact_file(artifact)
            expected_hash = payload["artifactSha256"].lower()
            if artifact["sha256"].lower() != expected_hash:
                raise ConflictError(
                    "审批哈希与当前产物不一致",
                    details={"currentSha256": artifact["sha256"]},
                )
            decision = payload["decision"]
            new_revision = int(project["revision"]) + 1
            connection.execute(
                """
                INSERT INTO approvals(
                  project_id,stage_id,artifact_id,artifact_sha256,decision,comment,
                  owner_ref,project_revision,created_at
                ) VALUES(?,?,?,?,?,?,?,?,?)
                """,
                (
                    project_id,
                    stage_id,
                    artifact["id"],
                    artifact["sha256"],
                    decision,
                    payload.get("comment", ""),
                    owner_ref,
                    new_revision,
                    utc_now(),
                ),
            )
            if decision == "approve":
                status = "approved"
                rejection = None
            else:
                status = "rejected"
                rejection = payload.get("comment", "")
                self._invalidate_downstream(
                    connection,
                    project_id,
                    stage_id,
                    f"{stage_id}在修订{new_revision}中被驳回",
                )
            connection.execute(
                """
                UPDATE stages SET status=?,rejection_comment=?,updated_at=?
                WHERE project_id=? AND stage_id=?
                """,
                (status, rejection, utc_now(), project_id, stage_id),
            )
            self._next_revision(connection, project_id)
            self._record_decision(
                connection,
                project_id,
                "human_approval",
                f"{stage_id}人工审批结果：{decision}，绑定{artifact['sha256']}",
                risk=payload.get("comment", ""),
            )
            self.storage.checkpoint(connection, project_id)
            return self.storage.snapshot(connection, project_id)

    def _artifact_file(self, artifact_row: sqlite3.Row) -> Path:
        raw = artifact_row["relative_path"]
        path = Path(raw)
        if not path.is_absolute():
            path = self.config.data_dir / path
        return self.path_guard.validate_input(path, artifact_row["sha256"])

    def _stage_artifact_content(self, project_id: str, stage_id: str, raw_artifact=False) -> Any:
        with self.storage.session() as connection:
            row = connection.execute(
                """
                SELECT a.* FROM stages s
                JOIN artifacts a ON a.id=s.artifact_id
                WHERE s.project_id=? AND s.stage_id=? AND a.valid=1
                """,
                (project_id, stage_id),
            ).fetchone()
            if row is None:
                return None
            path = self._artifact_file(row)
            metadata = json.loads(row["metadata_json"])
            if raw_artifact:
                return {
                    "id": row["id"],
                    "path": str(path),
                    "sha256": row["sha256"],
                    "mediaType": row["media_type"],
                    "metadata": metadata,
                }
            if row["media_type"] in {"application/json", "text/json"} or path.suffix.lower() == ".json":
                return json.loads(path.read_text(encoding="utf-8"))
            return path.read_text(encoding="utf-8")

    def _attach_tool_artifact(
        self,
        connection: sqlite3.Connection,
        project: sqlite3.Row,
        tool_id: str,
        result: dict,
    ) -> None:
        stage_id = self.tools.describe()[tool_id]["stage"]
        if not stage_id or not result.get("outputPath"):
            return
        project_dir = self._project_dir(project["id"])
        output_path = PathGuard(
            [project_dir.resolve()],
            self.config.max_file_bytes,
        ).validate_input(result["outputPath"], result.get("sha256"))
        artifact = {
            "id": uuid.uuid4().hex,
            "filename": result.get("filename") or output_path.name,
            "path": output_path,
            "relativePath": str(output_path.relative_to(self.config.data_dir)),
            "sha256": sha256_file(output_path),
            "mediaType": result.get("mediaType") or "application/octet-stream",
            "metadata": result.get("metadata") or {},
            "revision": int(project["revision"]) + 1,
        }
        old = connection.execute(
            "SELECT artifact_id FROM stages WHERE project_id=? AND stage_id=?",
            (project["id"], stage_id),
        ).fetchone()
        if old and old["artifact_id"]:
            connection.execute("UPDATE artifacts SET valid=0 WHERE id=?", (old["artifact_id"],))
            self._invalidate_downstream(
                connection,
                project["id"],
                stage_id,
                f"{stage_id}工具产物已重新生成",
            )
        self._insert_artifact(connection, project["id"], stage_id, artifact)
        status = "completed"
        if tool_id == "video_quality_check" and not result.get("passed"):
            status = "failed"
        connection.execute(
            """
            UPDATE stages SET status=?,artifact_id=?,invalid_reason=NULL,updated_at=?
            WHERE project_id=? AND stage_id=?
            """,
            (status, artifact["id"], utc_now(), project["id"], stage_id),
        )

    def _cleanup_unattached_tool_result(self, project_id: str, result: dict | None) -> None:
        raw_path = result.get("outputPath") if isinstance(result, dict) else None
        if not raw_path:
            return
        try:
            output_path = Path(raw_path).resolve(strict=True)
            project_dir = self._project_dir(project_id).resolve()
            output_path.relative_to(project_dir)
            relative = str(output_path.relative_to(self.config.data_dir))
            with self.storage.session() as connection:
                referenced = connection.execute(
                    """
                    SELECT 1 FROM artifacts
                    WHERE project_id=? AND relative_path IN (?,?)
                    LIMIT 1
                    """,
                    (project_id, relative, str(output_path)),
                ).fetchone()
            if referenced is None and output_path.is_file() and not output_path.is_symlink():
                output_path.unlink(missing_ok=True)
        except (OSError, ValueError):
            return

    def _finalize_tool_failure(
        self,
        owner_ref: str,
        project_id: str,
        call_id: str,
        stage_id: str | None,
        error: Exception,
    ) -> None:
        code = str(getattr(error, "code", "tool_error"))[:120]
        details = getattr(error, "details", {})
        if not isinstance(details, dict):
            details = {}
        message = str(error)[:4000]
        with self.storage.transaction() as connection:
            project = self.storage.project_row(
                connection,
                project_id,
                self._require_owner(owner_ref),
            )
            call = connection.execute(
                "SELECT status FROM tool_calls WHERE id=? AND project_id=?",
                (call_id, project_id),
            ).fetchone()
            if project is None or call is None or call["status"] != "running":
                return
            connection.execute(
                """
                UPDATE tool_calls
                SET status='failed',error_text=?,finished_at=?
                WHERE id=? AND status='running'
                """,
                (message, utc_now(), call_id),
            )
            connection.execute(
                """
                INSERT INTO costs(project_id,tool_call_id,amount,currency,created_at)
                SELECT ?,?,0,'CNY',?
                WHERE NOT EXISTS(SELECT 1 FROM costs WHERE tool_call_id=?)
                """,
                (project_id, call_id, utc_now(), call_id),
            )
            self._record_error(
                connection,
                project_id,
                stage_id,
                code,
                message,
                details,
            )
            if stage_id and project["status"] != "deleted":
                connection.execute(
                    """
                    UPDATE stages
                    SET status='failed',invalid_reason=?,updated_at=?
                    WHERE project_id=? AND stage_id=? AND status='in_progress'
                    """,
                    (message, utc_now(), project_id, stage_id),
                )
            self._next_revision(connection, project_id)
            self.storage.checkpoint(connection, project_id)

    def run_tool(self, owner_ref: str, payload: dict) -> dict:
        self.contracts.validate("tool-run", payload)
        project_id = payload["projectId"]
        tool_id = payload["toolId"]
        stage_id = self.tools.describe().get(tool_id, {}).get("stage")
        with self.storage.transaction() as connection:
            project = self._owned_project(connection, project_id, owner_ref)
            self._check_revision(project, payload["expectedRevision"])
            self._assert_no_running_tool(connection, project_id)
            running_count = connection.execute(
                "SELECT COUNT(*) AS count FROM tool_calls WHERE status='running'"
            ).fetchone()["count"]
            if int(running_count) >= self.config.max_concurrent_tools:
                raise ConflictError(
                    "本地工具执行队列已满，请稍后重试",
                    details={"limit": self.config.max_concurrent_tools},
                )
            if stage_id:
                self._assert_dependencies(connection, project_id, stage_id)
            call_id = uuid.uuid4().hex
            connection.execute(
                """
                INSERT INTO tool_calls(
                  id,project_id,tool_id,status,arguments_json,cost,worker_pid,started_at
                ) VALUES(?,?,?,'running',?,0,?,?)
                """,
                (
                    call_id,
                    project_id,
                    tool_id,
                    json_dump(payload["arguments"]),
                    os.getpid(),
                    utc_now(),
                ),
            )
            if stage_id:
                connection.execute(
                    """
                    UPDATE stages
                    SET status='in_progress',invalid_reason=NULL,updated_at=?
                    WHERE project_id=? AND stage_id=?
                    """,
                    (utc_now(), project_id, stage_id),
                )
            reserved_revision = self._next_revision(connection, project_id)
            self.storage.checkpoint(connection, project_id)

        context = ToolContext(
            project_id=project_id,
            project_dir=self._project_dir(project_id),
            target=json.loads(project["target_json"]),
            stage_content=lambda stage, raw_artifact=False: self._stage_artifact_content(
                project_id, stage, raw_artifact
            ),
            project_state=lambda: self.get_project(owner_ref, project_id),
            path_guard=self._project_path_guard(owner_ref, project_id),
        )
        result: dict | None = None
        try:
            result = self.tools.execute(tool_id, payload["arguments"], context)
            with self.storage.transaction() as connection:
                current = self._owned_project(connection, project_id, owner_ref)
                call = connection.execute(
                    "SELECT status FROM tool_calls WHERE id=? AND project_id=?",
                    (call_id, project_id),
                ).fetchone()
                if call is None or call["status"] != "running":
                    raise ConflictError("工具调用已被其他运行实例终结")
                self._check_revision(current, reserved_revision)
                self._attach_tool_artifact(connection, current, tool_id, result)
                connection.execute(
                    """
                    UPDATE tool_calls
                    SET status='completed',result_json=?,finished_at=?
                    WHERE id=? AND status='running'
                    """,
                    (json_dump(result), utc_now(), call_id),
                )
                connection.execute(
                    """
                    INSERT INTO costs(project_id,tool_call_id,amount,currency,created_at)
                    SELECT ?,?,0,'CNY',?
                    WHERE NOT EXISTS(SELECT 1 FROM costs WHERE tool_call_id=?)
                    """,
                    (project_id, call_id, utc_now(), call_id),
                )
                self._next_revision(connection, project_id)
                self._record_decision(
                    connection,
                    project_id,
                    "tool_selected",
                    f"调用显式注册的本地工具{tool_id}",
                    alternatives=[],
                    risk="仅允许本地文件协议、费用固定为0",
                )
                self.storage.checkpoint(connection, project_id)
                return {
                    "project": self.storage.snapshot(connection, project_id),
                    "toolResult": result,
                }
        except Exception as error:
            self._cleanup_unattached_tool_result(project_id, result)
            try:
                self._finalize_tool_failure(
                    owner_ref,
                    project_id,
                    call_id,
                    stage_id,
                    error,
                )
            except Exception as finalization_error:
                raise ToolError(
                    "工具失败状态无法安全落库",
                    details={"reason": str(finalization_error)[:500]},
                ) from error
            if isinstance(
                error,
                (
                    ValidationError,
                    ToolError,
                    ConflictError,
                    NotFoundError,
                    ForbiddenError,
                ),
            ):
                raise
            raise ToolError("工具执行失败", details={"reason": str(error)}) from error

    def get_artifact(
        self, owner_ref: str, project_id: str, artifact_id: str
    ) -> tuple[dict, Path]:
        with self.storage.session() as connection:
            self._owned_project(connection, project_id, owner_ref)
            row = connection.execute(
                "SELECT * FROM artifacts WHERE id=? AND project_id=?",
                (artifact_id, project_id),
            ).fetchone()
            if row is None:
                raise NotFoundError("产物不存在")
            path = self._artifact_file(row)
            return (
                {
                    "id": row["id"],
                    "stageId": row["stage_id"],
                    "filename": row["filename"],
                    "sha256": row["sha256"],
                    "mediaType": row["media_type"],
                    "valid": bool(row["valid"]),
                    "bytes": path.stat().st_size,
                },
                path,
            )

    def _store_import_reference(
        self,
        owner_ref: str,
        project_id: str,
        stage_id: str,
        content: Any,
        label: str,
        *,
        approved: bool,
    ) -> None:
        created_paths: list[Path] = []
        try:
            with self.storage.transaction() as connection:
                project = self._owned_project(connection, project_id, owner_ref)
                revision = int(project["revision"]) + 1
                artifact = self._write_artifact(
                    project_id,
                    stage_id,
                    revision,
                    filename=f"导入_{label}.json",
                    content=content,
                    metadata={"imported": True, "supplemental": True},
                    created_paths=created_paths,
                )
                self._insert_artifact(
                    connection,
                    project_id,
                    stage_id,
                    artifact,
                    valid=False,
                )
                if approved:
                    connection.execute(
                        """
                        INSERT INTO approvals(
                          project_id,stage_id,artifact_id,artifact_sha256,decision,comment,
                          owner_ref,project_revision,created_at
                        ) VALUES(?,?,?,?,?,?,?,?,?)
                        """,
                        (
                            project_id,
                            stage_id,
                            artifact["id"],
                            artifact["sha256"],
                            "imported",
                            "源记录已批准；当前为历史参考，不绕过本中枢前置阶段",
                            owner_ref,
                            revision,
                            utc_now(),
                        ),
                    )
                self._next_revision(connection, project_id)
                self.storage.checkpoint(connection, project_id)
        except Exception:
            for path in created_paths:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
            raise

    def import_story(self, owner_ref: str, payload: dict) -> dict:
        created_project_id: str | None = None

        def remember_project(project_id: str) -> None:
            nonlocal created_project_id
            created_project_id = project_id

        try:
            return self._import_story_steps(
                owner_ref,
                payload,
                on_project_created=remember_project,
            )
        except Exception as error:
            if created_project_id is not None:
                try:
                    self._compensate_import_failure(
                        owner_ref,
                        created_project_id,
                        payload.get("sourceRecordId"),
                        error,
                    )
                except Exception as compensation_error:
                    raise ToolError(
                        "漫剧导入失败且隔离补偿无法完成",
                        details={
                            "projectId": created_project_id,
                            "reason": str(compensation_error)[:500],
                        },
                    ) from error
            raise

    def _compensate_import_failure(
        self,
        owner_ref: str,
        project_id: str,
        source_record_id: Any,
        error: Exception,
    ) -> None:
        owner = self._require_owner(owner_ref)
        with self.storage.transaction() as connection:
            project = self.storage.project_row(connection, project_id, owner)
            if project is None:
                return
            error_code = str(getattr(error, "code", "import_story_failed"))[:120]
            self._record_error(
                connection,
                project_id,
                None,
                "import_story_failed",
                "漫剧导入未完整完成，已将残留项目隔离为已删除状态",
                {
                    "sourceRecordId": str(source_record_id or "")[:200],
                    "failureCode": error_code,
                    "failureType": type(error).__name__[:120],
                },
            )
            connection.execute(
                "UPDATE projects SET status='deleted',updated_at=? WHERE id=?",
                (utc_now(), project_id),
            )
            self._record_decision(
                connection,
                project_id,
                "story_import_compensated",
                "漫剧导入多步骤事务失败，残留项目已隔离并保留审计记录",
                risk="未提交完整导入结果，不向普通项目列表暴露",
            )
            self._next_revision(connection, project_id)
            self.storage.checkpoint(connection, project_id)

    def _import_story_steps(
        self,
        owner_ref: str,
        payload: dict,
        *,
        on_project_created=None,
    ) -> dict:
        required = ("sourceRecordId", "title", "sourceStory")
        missing = [key for key in required if not payload.get(key)]
        if missing:
            raise ValidationError("导入请求缺少字段", details={"missing": missing})
        artifacts = payload.get("artifacts") or {}
        approved = {str(item) for item in payload.get("approvedStages", [])}
        roughcut = artifacts.get("roughcut") if isinstance(artifacts, dict) else None
        roughcut_format = roughcut.get("format", {}) if isinstance(roughcut, dict) else {}
        roughcut_shots = roughcut.get("shots", []) if isinstance(roughcut, dict) else []
        shot_duration = sum(
            max(0.0, float(item.get("duration", 0)))
            for item in roughcut_shots
            if isinstance(item, dict)
        )
        imported_duration = (
            float(roughcut.get("durationSeconds", 0))
            if isinstance(roughcut, dict)
            else 0
        )
        if imported_duration <= 0:
            imported_duration = shot_duration or 30.0
        target = {
            "width": int(roughcut_format.get("width", 1080)),
            "height": int(roughcut_format.get("height", 1920)),
            "fps": float(roughcut_format.get("fps", 25)),
            "duration_seconds": imported_duration,
            "audio_required": False,
            "subtitles_required": False,
            "dynamic_motion_promised": False,
        }
        state = self.create_project(owner_ref, {"name": payload["title"], "target": target})
        project_id = state["id"]
        if on_project_created is not None:
            on_project_created(project_id)
        with self.storage.transaction() as connection:
            self._owned_project(connection, project_id, owner_ref)
            connection.execute(
                "UPDATE projects SET source_ref=? WHERE id=?",
                (str(payload["sourceRecordId"]), project_id),
            )
            self._record_decision(
                connection,
                project_id,
                "story_imported",
                f"从主站漫剧记录{payload['sourceRecordId']}导入副本",
                risk="源记录保持只读；后续修改不互相传播",
            )
            self._next_revision(connection, project_id)
            self.storage.checkpoint(connection, project_id)
            state = self.storage.snapshot(connection, project_id)

        story_payload = artifacts.get("story") or payload["sourceStory"]
        story_is_approved = bool({"story", "requirements", "script"} & approved)
        state = self.submit_stage(
            owner_ref,
            {
                "projectId": project_id,
                "stageId": "requirements",
                "expectedRevision": state["revision"],
                "filename": "导入需求.json",
                "content": {
                    "sourceStory": payload["sourceStory"],
                    "platform": payload.get("platform"),
                    "sourceUpdatedAt": payload.get("sourceUpdatedAt"),
                },
            },
        )
        if story_is_approved:
            requirement_artifact = next(
                item
                for item in state["artifacts"]
                if item["id"] == next(s for s in state["stages"] if s["id"] == "requirements")[
                    "artifactId"
                ]
            )
            state = self.approve(
                owner_ref,
                {
                    "projectId": project_id,
                    "stageId": "requirements",
                    "artifactSha256": requirement_artifact["sha256"],
                    "decision": "approve",
                    "comment": "导入已批准的源故事",
                    "expectedRevision": state["revision"],
                },
            )
            state = self.submit_stage(
                owner_ref,
                {
                    "projectId": project_id,
                    "stageId": "script",
                    "expectedRevision": state["revision"],
                    "filename": "导入剧本.json",
                    "content": story_payload,
                },
            )
            script_artifact = next(
                item
                for item in state["artifacts"]
                if item["id"] == next(s for s in state["stages"] if s["id"] == "script")[
                    "artifactId"
                ]
            )
            state = self.approve(
                owner_ref,
                {
                    "projectId": project_id,
                    "stageId": "script",
                    "artifactSha256": script_artifact["sha256"],
                    "decision": "approve",
                    "comment": "导入已批准的源剧本",
                    "expectedRevision": state["revision"],
                },
            )
        else:
            self._store_import_reference(
                owner_ref, project_id, "script", story_payload, "剧本", approved=False
            )
            state = self.get_project(owner_ref, project_id)

        storyboard = artifacts.get("storyboard")
        storyboard_approved = bool({"storyboard", "shots"} & approved)
        if storyboard is not None and next(
            stage for stage in state["stages"] if stage["id"] == "script"
        )["status"] == "approved":
            state = self.submit_stage(
                owner_ref,
                {
                    "projectId": project_id,
                    "stageId": "shots",
                    "expectedRevision": state["revision"],
                    "filename": "导入分镜.json",
                    "content": storyboard,
                },
            )
            if storyboard_approved:
                shots_artifact = next(
                    item
                    for item in state["artifacts"]
                    if item["id"] == next(s for s in state["stages"] if s["id"] == "shots")[
                        "artifactId"
                    ]
                )
                state = self.approve(
                    owner_ref,
                    {
                        "projectId": project_id,
                        "stageId": "shots",
                        "artifactSha256": shots_artifact["sha256"],
                        "decision": "approve",
                        "comment": "导入已批准的源分镜",
                        "expectedRevision": state["revision"],
                    },
                )
        elif storyboard is not None:
            self._store_import_reference(
                owner_ref,
                project_id,
                "shots",
                storyboard,
                "分镜",
                approved=storyboard_approved,
            )

        visuals = artifacts.get("visuals")
        if visuals is not None:
            self._store_import_reference(
                owner_ref,
                project_id,
                "assets",
                {"supplementalVisuals": visuals},
                "视觉参考",
                approved=False,
            )
        if roughcut is not None:
            self._store_import_reference(
                owner_ref,
                project_id,
                "edit_plan",
                roughcut,
                "粗剪计划",
                approved=bool({"roughcut", "edit_plan"} & approved),
            )
        return self.get_project(owner_ref, project_id)
