from __future__ import annotations

import hashlib
import json
import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from video_hub.config import HubConfig
from video_hub.engine import WorkflowEngine
from video_hub.errors import ConflictError, NotFoundError, ToolError, ValidationError


ROOT = Path(__file__).resolve().parents[1]


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class WorkflowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.config = HubConfig(
            project_root=ROOT,
            data_dir=base / "data",
            exchange_dir=base / "exchange",
            database_path=base / "data" / "test.sqlite3",
            ffmpeg_path="missing-ffmpeg-for-unit-tests",
            ffprobe_path="missing-ffprobe-for-unit-tests",
            max_file_bytes=1024 * 1024,
        )
        self.engine = WorkflowEngine(self.config)
        self.owner = "owner-a"
        self.state = self.engine.create_project(
            self.owner,
            {
                "name": "测试项目",
                "target": {
                    "width": 1080,
                    "height": 1920,
                    "fps": 25,
                    "duration_seconds": 10,
                },
            },
        )

    def tearDown(self) -> None:
        self.temp.cleanup()

    def submit(self, stage: str, content: object, filename: str | None = None) -> dict:
        self.state = self.engine.submit_stage(
            self.owner,
            {
                "projectId": self.state["id"],
                "stageId": stage,
                "expectedRevision": self.state["revision"],
                "filename": filename or f"{stage}.json",
                "content": content,
            },
        )
        return self.state

    def approve_current(self, stage: str, decision: str = "approve") -> dict:
        stage_state = next(item for item in self.state["stages"] if item["id"] == stage)
        artifact = next(
            item for item in self.state["artifacts"] if item["id"] == stage_state["artifactId"]
        )
        self.state = self.engine.approve(
            self.owner,
            {
                "projectId": self.state["id"],
                "stageId": stage,
                "artifactSha256": artifact["sha256"],
                "decision": decision,
                "comment": "测试审批",
                "expectedRevision": self.state["revision"],
            },
        )
        return self.state

    def reach_shots(self) -> None:
        self.submit("requirements", {"brief": "竖屏短片"})
        self.approve_current("requirements")
        self.submit("script", {"scenes": ["开场"]})
        self.approve_current("script")
        self.submit("shots", {"shots": [{"shotNumber": 1}]})
        self.approve_current("shots")

    def test_revision_owner_and_restart_recovery(self) -> None:
        initial_revision = self.state["revision"]
        self.submit("requirements", {"brief": "A"})
        with self.assertRaises(ConflictError):
            self.engine.submit_stage(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "stageId": "requirements",
                    "expectedRevision": initial_revision,
                    "content": {"brief": "冲突"},
                },
            )
        with self.assertRaises(NotFoundError):
            self.engine.get_project("owner-b", self.state["id"])
        restarted = WorkflowEngine(self.config)
        recovered = restarted.get_project(self.owner, self.state["id"])
        self.assertEqual(recovered["revision"], self.state["revision"])
        self.assertEqual(
            next(item for item in recovered["stages"] if item["id"] == "requirements")["status"],
            "awaiting_approval",
        )

    def test_approval_rehashes_the_current_artifact_bytes(self) -> None:
        self.submit("requirements", {"brief": "审批前必须复核文件哈希"})
        stage = next(
            item for item in self.state["stages"] if item["id"] == "requirements"
        )
        artifact = next(
            item
            for item in self.state["artifacts"]
            if item["id"] == stage["artifactId"]
        )
        artifact_path = self.config.data_dir / artifact["relativePath"]
        artifact_path.write_text('{"brief":"已被篡改"}', encoding="utf-8")
        with self.assertRaises(ValidationError):
            self.engine.approve(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "stageId": "requirements",
                    "artifactSha256": artifact["sha256"],
                    "decision": "approve",
                    "comment": "不应通过",
                    "expectedRevision": self.state["revision"],
                },
            )

    def test_reject_and_downstream_invalidation(self) -> None:
        self.reach_shots()
        original_shots = next(
            item for item in self.state["stages"] if item["id"] == "shots"
        )["artifactId"]
        old_revision = self.state["revision"]
        self.state = self.engine.submit_stage(
            self.owner,
            {
                "projectId": self.state["id"],
                "stageId": "script",
                "expectedRevision": old_revision,
                "content": {"scenes": ["新版本"]},
                "filename": "script-v2.json",
            },
        )
        shots_stage = next(item for item in self.state["stages"] if item["id"] == "shots")
        self.assertEqual(shots_stage["status"], "invalidated")
        old_shots_artifact = next(
            item for item in self.state["artifacts"] if item["id"] == original_shots
        )
        self.assertFalse(old_shots_artifact["valid"])
        self.approve_current("script", decision="reject")
        script = next(item for item in self.state["stages"] if item["id"] == "script")
        self.assertEqual(script["status"], "rejected")
        with self.assertRaises(ValidationError):
            self.submit("shots", {"shots": []})

    def test_asset_manifest_security_and_hash(self) -> None:
        self.reach_shots()
        exchange_project = self.engine._exchange_project_dir(
            self.owner,
            self.state["id"],
        )
        exchange_project.mkdir(parents=True, exist_ok=True)
        asset = exchange_project / "frame.png"
        asset.write_bytes(b"not-a-real-image")
        item = {
            "id": "asset-1",
            "name": "第一帧",
            "kind": "image",
            "path": str(asset),
            "sha256": digest(asset),
            "bytes": asset.stat().st_size,
            "mime": "image/png",
        }
        self.submit("assets", {"assets": [item]})
        assets_stage = next(item for item in self.state["stages"] if item["id"] == "assets")
        self.assertEqual(assets_stage["status"], "completed")
        stored = self.engine._stage_artifact_content(self.state["id"], "assets")
        pinned = Path(stored["assets"][0]["path"])
        self.assertTrue(pinned.is_relative_to(self.config.data_dir / "项目" / self.state["id"]))
        self.assertEqual(digest(pinned), digest(asset))

        other = Path(self.temp.name) / "outside.bin"
        other.write_bytes(b"outside")
        bad = dict(item, path=str(other), sha256=digest(other), bytes=other.stat().st_size)
        with self.assertRaises(ValidationError):
            self.engine.submit_stage(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "stageId": "assets",
                    "expectedRevision": self.state["revision"],
                    "content": {"assets": [bad]},
                },
            )
        wrong_hash = dict(item, sha256="0" * 64)
        with self.assertRaises(ValidationError):
            self.engine.submit_stage(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "stageId": "assets",
                    "expectedRevision": self.state["revision"],
                    "content": {"assets": [wrong_hash]},
                },
            )

        other_exchange = self.engine._exchange_project_dir(
            "owner-b",
            self.state["id"],
        )
        other_exchange.mkdir(parents=True, exist_ok=True)
        cross_owner = other_exchange / "cross-owner.png"
        cross_owner.write_bytes(b"other-owner")
        cross_owner_item = dict(
            item,
            path=str(cross_owner),
            sha256=digest(cross_owner),
            bytes=cross_owner.stat().st_size,
        )
        with self.assertRaises(ValidationError):
            self.engine.submit_stage(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "stageId": "assets",
                    "expectedRevision": self.state["revision"],
                    "content": {"assets": [cross_owner_item]},
                },
            )

    def test_unknown_tool_is_rejected_and_audited_at_zero_cost(self) -> None:
        with self.assertRaises(ToolError):
            self.engine.run_tool(
                self.owner,
                    {
                        "projectId": self.state["id"],
                        "toolId": "paid_cloud_video",
                        "expectedRevision": self.state["revision"],
                        "arguments": {},
                    },
            )
        current = self.engine.get_project(self.owner, self.state["id"])
        self.assertEqual(current["cost"]["actual"], 0)
        self.assertEqual(current["toolCalls"][-1]["status"], "failed")
        self.assertEqual(current["errors"][-1]["code"], "tool_error")

    def test_protected_stages_cannot_be_bypassed(self) -> None:
        with self.assertRaises(ValidationError):
            self.engine.submit_stage(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "stageId": "quality_check",
                    "expectedRevision": self.state["revision"],
                    "content": {"passed": True},
                },
            )

    def test_failed_quality_report_blocks_final_acceptance(self) -> None:
        self.reach_shots()
        exchange_project = self.engine._exchange_project_dir(
            self.owner,
            self.state["id"],
        )
        exchange_project.mkdir(parents=True, exist_ok=True)
        asset = exchange_project / "frame.png"
        asset.write_bytes(b"fake")
        asset_hash = digest(asset)
        self.submit(
            "assets",
            {
                "assets": [
                    {
                        "id": "asset-1",
                        "name": "帧",
                        "kind": "image",
                        "path": str(asset),
                        "sha256": asset_hash,
                    }
                ]
            },
        )
        self.submit(
            "edit_plan",
            {
                "format": {"ratio": "9:16", "width": 1080, "height": 1920, "fps": 25},
                "shots": [
                    {
                        "shotNumber": 1,
                        "duration": 10,
                        "assetPath": str(asset),
                        "sha256": asset_hash,
                    }
                ],
            },
        )
        self.approve_current("edit_plan")
        output_dir = (
            self.config.data_dir / "项目" / self.state["id"] / "outputs"
        )
        output_dir.mkdir(parents=True, exist_ok=True)
        fake_video = output_dir / "fake.mp4"
        fake_video.write_bytes(b"fake-video")
        with patch.object(
            self.engine.tools,
            "execute",
            return_value={
                "toolId": "ffmpeg_render",
                "cost": 0,
                "networkUsed": False,
                "outputPath": str(fake_video),
                "filename": "fake.mp4",
                "sha256": digest(fake_video),
                "mediaType": "video/mp4",
                "metadata": {},
            },
        ):
            self.state = self.engine.run_tool(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "toolId": "ffmpeg_render",
                    "expectedRevision": self.state["revision"],
                    "arguments": {},
                },
            )["project"]
        failed_report = output_dir / "quality-report.json"
        failed_report.write_text('{"passed":false}', encoding="utf-8")
        with patch.object(
            self.engine.tools,
            "execute",
            return_value={
                "toolId": "video_quality_check",
                "cost": 0,
                "networkUsed": False,
                "passed": False,
                "failures": ["测试失败"],
                "warnings": [],
                "outputPath": str(failed_report),
                "filename": failed_report.name,
                "sha256": digest(failed_report),
                "mediaType": "application/json",
                "metadata": {"passed": False},
            },
        ):
            self.state = self.engine.run_tool(
                self.owner,
                {
                    "projectId": self.state["id"],
                    "toolId": "video_quality_check",
                    "expectedRevision": self.state["revision"],
                    "arguments": {},
                },
            )["project"]
        quality = next(
            stage for stage in self.state["stages"] if stage["id"] == "quality_check"
        )
        self.assertEqual(quality["status"], "failed")
        with self.assertRaises(ValidationError):
            self.submit("final_acceptance", {"accepted": True})

    def test_import_story_wire_contract_does_not_touch_source(self) -> None:
        source = {
            "sourceRecordId": "story-123",
            "title": "导入故事",
            "sourceStory": "原始故事",
            "platform": "douyin",
            "artifacts": {
                "story": {"script": "剧本"},
                "storyboard": {"shots": [{"shotNumber": 1}]},
                "visuals": {"style": "水墨"},
                "roughcut": {
                    "format": {"width": 1080, "height": 1920, "fps": 25},
                    "durationSeconds": 12,
                    "shots": [{"duration": 99}],
                },
            },
            "approvedStages": ["story", "storyboard", "roughcut"],
            "sourceUpdatedAt": "2026-07-25T00:00:00Z",
        }
        before = json.dumps(source, ensure_ascii=False, sort_keys=True)
        imported = self.engine.import_story(self.owner, source)
        after = json.dumps(source, ensure_ascii=False, sort_keys=True)
        self.assertEqual(before, after)
        self.assertEqual(imported["sourceRef"], "story-123")
        self.assertEqual(imported["target"]["duration_seconds"], 12)
        self.assertEqual(
            next(item for item in imported["stages"] if item["id"] == "shots")["status"],
            "approved",
        )
        self.assertEqual(
            next(item for item in imported["stages"] if item["id"] == "assets")["status"],
            "pending",
        )
        imported_roughcut_approvals = [
            item
            for item in imported["approvals"]
            if item["stageId"] == "edit_plan" and item["decision"] == "imported"
        ]
        self.assertEqual(len(imported_roughcut_approvals), 1)

    def test_import_story_failure_is_compensated_and_audited(self) -> None:
        payload = {
            "sourceRecordId": "story-failing",
            "title": "导入失败项目",
            "sourceStory": "原始故事",
        }
        with patch.object(
            self.engine,
            "submit_stage",
            side_effect=ValidationError("模拟导入步骤失败"),
        ):
            with self.assertRaises(ValidationError):
                self.engine.import_story(self.owner, payload)

        with self.engine.storage.session() as connection:
            project = connection.execute(
                """
                SELECT * FROM projects
                WHERE owner_ref=? AND name=?
                ORDER BY created_at DESC LIMIT 1
                """,
                (self.owner, payload["title"]),
            ).fetchone()
            self.assertIsNotNone(project)
            self.assertEqual(project["status"], "deleted")
            error = connection.execute(
                """
                SELECT * FROM errors
                WHERE project_id=? AND code='import_story_failed'
                ORDER BY id DESC LIMIT 1
                """,
                (project["id"],),
            ).fetchone()
            self.assertIsNotNone(error)
            self.assertNotIn("模拟导入步骤失败", error["message"])
        self.assertNotIn(
            project["id"],
            {item["id"] for item in self.engine.list_projects(self.owner)},
        )

    def test_tool_revision_conflict_finalizes_call_and_removes_unattached_output(self) -> None:
        output_dir = self.config.data_dir / "项目" / self.state["id"] / "outputs"
        output_dir.mkdir(parents=True, exist_ok=True)
        unattached = output_dir / "unattached.json"
        unattached.write_text('{"probe":{}}', encoding="utf-8")

        def race_result(*_args, **_kwargs):
            with self.engine.storage.transaction() as connection:
                self.engine._next_revision(connection, self.state["id"])
            return {
                "outputPath": str(unattached),
                "filename": unattached.name,
                "sha256": digest(unattached),
                "mediaType": "application/json",
            }

        with patch.object(self.engine.tools, "execute", side_effect=race_result):
            with self.assertRaises(ConflictError):
                self.engine.run_tool(
                    self.owner,
                    {
                        "projectId": self.state["id"],
                        "toolId": "ffprobe_probe",
                        "expectedRevision": self.state["revision"],
                        "arguments": {},
                    },
                )

        current = self.engine.get_project(self.owner, self.state["id"])
        self.assertEqual(current["toolCalls"][-1]["status"], "failed")
        self.assertEqual(current["errors"][-1]["code"], "revision_conflict")
        self.assertFalse(unattached.exists())
        with self.engine.storage.session() as connection:
            running = connection.execute(
                "SELECT COUNT(*) AS count FROM tool_calls WHERE status='running'"
            ).fetchone()["count"]
        self.assertEqual(running, 0)

    def test_restart_recovers_dead_tool_and_removes_stale_temporary_output(self) -> None:
        output_dir = self.config.data_dir / "项目" / self.state["id"] / "outputs"
        output_dir.mkdir(parents=True, exist_ok=True)
        temporary = output_dir / f".render_{uuid.uuid4().hex}.partial.mp4"
        temporary.write_bytes(b"incomplete")
        call_id = uuid.uuid4().hex
        with self.engine.storage.transaction() as connection:
            connection.execute(
                """
                INSERT INTO tool_calls(
                  id,project_id,tool_id,status,arguments_json,cost,worker_pid,started_at
                ) VALUES(?,?,?,'running','{}',0,?,?)
                """,
                (
                    call_id,
                    self.state["id"],
                    "ffmpeg_render",
                    2_147_483_647,
                    "2026-07-25T00:00:00+00:00",
                ),
            )
            connection.execute(
                """
                UPDATE stages SET status='in_progress'
                WHERE project_id=? AND stage_id='render'
                """,
                (self.state["id"],),
            )

        restarted = WorkflowEngine(self.config)
        recovered = restarted.get_project(self.owner, self.state["id"])
        call = next(item for item in recovered["toolCalls"] if item["id"] == call_id)
        self.assertEqual(call["status"], "failed")
        render = next(item for item in recovered["stages"] if item["id"] == "render")
        self.assertEqual(render["status"], "failed")
        self.assertFalse(temporary.exists())


if __name__ == "__main__":
    unittest.main()
