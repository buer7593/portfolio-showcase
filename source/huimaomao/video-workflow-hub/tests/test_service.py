from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from video_hub.config import HubConfig
from video_hub.engine import WorkflowEngine
from video_hub.service import HubHttpServer


ROOT = Path(__file__).resolve().parents[1]


class ServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        config = HubConfig(
            project_root=ROOT,
            data_dir=base / "data",
            exchange_dir=base / "exchange",
            database_path=base / "data" / "service.sqlite3",
            ffmpeg_path="unused",
            ffprobe_path="unused",
        )
        self.server = HubHttpServer(("127.0.0.1", 0), WorkflowEngine(config), "test-token")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def request(
        self,
        path: str,
        *,
        method: str = "GET",
        body: dict | None = None,
        token: str = "test-token",
        owner: str | None = "owner-http",
    ):
        headers = {"X-Video-Workflow-Token": token}
        if owner is not None:
            headers["X-Video-Workflow-Owner"] = owner
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"
        request = urllib.request.Request(
            self.base_url + path, data=data, headers=headers, method=method
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            return response.status, json.loads(response.read().decode("utf-8"))

    def test_health_auth_utf8_and_owner_isolation(self) -> None:
        status, health = self.request("/health", owner=None)
        self.assertEqual(status, 200)
        self.assertEqual(health["costPolicy"], "zero-only")
        status, created = self.request(
            "/v1/projects",
            method="POST",
            body={
                "name": "中文项目",
                "target": {
                    "width": 1080,
                    "height": 1920,
                    "fps": 25,
                    "duration_seconds": 5,
                },
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(created["name"], "中文项目")
        stage_status, submitted = self.request(
            "/v1/stages",
            method="POST",
            body={
                "projectId": created["id"],
                "stageId": "requirements",
                "expectedRevision": created["revision"],
                "filename": "requirements.json",
                "content": {"brief": "可预览中文需求"},
            },
        )
        self.assertEqual(stage_status, 200)
        requirements = next(
            item for item in submitted["stages"] if item["id"] == "requirements"
        )
        _, preview = self.request(
            f"/v1/artifacts?projectId={created['id']}&artifactId={requirements['artifactId']}"
        )
        self.assertEqual(preview["content"]["brief"], "可预览中文需求")
        status, listed = self.request("/v1/projects")
        self.assertEqual(status, 200)
        self.assertEqual(len(listed["projects"]), 1)
        _, other = self.request("/v1/projects", owner="owner-other")
        self.assertEqual(other["projects"], [])

        with self.assertRaises(urllib.error.HTTPError) as caught:
            self.request("/health", token="wrong-token", owner=None)
        self.assertEqual(caught.exception.code, 401)

    def test_server_requires_explicit_token(self) -> None:
        with self.assertRaises(ValueError):
            HubHttpServer(("127.0.0.1", 0), self.server.engine, "")


if __name__ == "__main__":
    unittest.main()
