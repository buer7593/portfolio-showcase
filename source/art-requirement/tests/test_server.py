import csv
import json
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from urllib.error import HTTPError

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from app.server import create_server


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.server = create_server("127.0.0.1", 0, self.root)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.tmp.cleanup()

    def post(self, path, payload):
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            self.base + path,
            data=data,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def get(self, path):
        with urllib.request.urlopen(self.base + path, timeout=5) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def get_response(self, path):
        try:
            response = urllib.request.urlopen(self.base + path, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read().decode("utf-8")
            try:
                body = json.loads(raw)
            except json.JSONDecodeError:
                body = raw
            return response.status, response.headers.get("Content-Type", ""), body

    def write_csv(self):
        path = self.root / "needs.csv"
        with path.open("w", encoding="utf-8-sig", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=["项目", "需求标题", "需求描述"])
            writer.writeheader()
            writer.writerow({"项目": "像素捕鱼", "需求标题": "冰晶追踪弹", "需求描述": "命中后爆开"})
        return path

    def test_health_reports_workspace(self):
        data = self.get("/api/health")
        self.assertTrue(data["ok"])
        self.assertEqual(data["workspaceRoot"], str(self.root))

    def test_json_responses_disable_browser_caching(self):
        with urllib.request.urlopen(self.base + "/api/batches", timeout=5) as response:
            self.assertEqual(response.headers.get("Cache-Control"), "no-store")

    def test_import_list_analyze_and_export_via_http(self):
        imported = self.post("/api/import/table", {"path": str(self.write_csv())})
        batch_id = imported["batch"]["id"]
        self.assertEqual(imported["itemCount"], 1)

        items = self.get(f"/api/requirements?batchId={batch_id}")["items"]
        self.assertEqual(items[0]["title"], "冰晶追踪弹")

        analyzed = self.post("/api/requirements/analyze", {"batchId": batch_id})
        self.assertEqual(analyzed["items"][0]["status"], "待确认")

        exported = self.post("/api/export/confirmation", {"batchId": batch_id})
        self.assertTrue(Path(exported["markdownPath"]).exists())

    def test_dashboard_defaults_to_seven_days_and_supports_thirty(self):
        for path, expected_days in (
            ("/api/dashboard", 7),
            ("/api/dashboard?days=7", 7),
            ("/api/dashboard?days=30", 30),
        ):
            with self.subTest(path=path):
                status, content_type, data = self.get_response(path)
                self.assertEqual(status, 200)
                self.assertEqual(content_type, "application/json; charset=utf-8")
                self.assertTrue(data["ok"])
                self.assertEqual(data["rangeDays"], expected_days)
                self.assertEqual(len(data["trend"]), expected_days)
                self.assertIsInstance(data["summary"]["batchCount"], int)

    def test_dashboard_rejects_noncanonical_days_as_json(self):
        for raw in ("", "07", "7.0", "14", "abc"):
            with self.subTest(raw=raw):
                status, content_type, data = self.get_response(f"/api/dashboard?days={raw}")
                self.assertEqual(status, 400)
                self.assertEqual(content_type, "application/json; charset=utf-8")
                self.assertEqual(data, {"ok": False, "error": "days 只支持 7 或 30"})

    def test_platform_closed_loop_via_http(self):
        bootstrap = self.get("/api/platform/bootstrap")
        actor_id = bootstrap["currentUser"]["id"]
        project_id = bootstrap["currentProject"]["id"]
        iteration_id = bootstrap["currentIteration"]["id"]

        decomposed = self.post("/api/platform/decompose", {
            "actorUserId": actor_id,
            "projectId": project_id,
            "iterationId": iteration_id,
            "title": "主城昼夜氛围升级",
            "text": "主城增加昼夜切换，并补齐美术、程序和 TA 的验收要求。",
        })
        self.assertEqual(len(decomposed["children"]), 6)

        task_id = decomposed["children"][0]["id"]
        updated = self.post("/api/platform/work-items/update", {
            "actorUserId": actor_id,
            "id": task_id,
            "patch": {"status": "待测试"},
        })
        self.assertEqual(updated["status"], "待测试")

        comment = self.post("/api/platform/comments/create", {
            "actorUserId": actor_id,
            "workItemId": task_id,
            "content": "开始制作。",
        })
        self.assertEqual(comment["content"], "开始制作。")

        test_case = self.post("/api/platform/tests/create", {
            "actorUserId": actor_id,
            "projectId": project_id,
            "workItemId": task_id,
            "title": "验收用例",
            "steps": "执行功能",
            "expected": "达到验收标准",
        })
        self.assertEqual(test_case["status"], "待执行")

        executed = self.post("/api/platform/tests/update", {
            "actorUserId": actor_id,
            "id": test_case["id"],
            "patch": {"status": "通过", "actualResult": "功能和性能均达到标准"},
        })
        self.assertEqual(executed["status"], "通过")
        items_after_test = self.get(f"/api/platform/work-items?projectId={project_id}")["items"]
        self.assertEqual(next(item for item in items_after_test if item["id"] == task_id)["status"], "待验收")

        approval = self.post("/api/platform/approvals/review", {
            "reviewerUserId": actor_id,
            "workItemId": task_id,
            "decision": "通过",
            "evidence": "功能截图与测试记录",
            "confidence": 0.9,
            "comment": "验收通过",
        })
        self.assertEqual(approval["workItem"]["status"], "已完成")

        items = self.get(f"/api/platform/work-items?projectId={project_id}")["items"]
        overview = self.get(f"/api/platform/overview?projectId={project_id}")
        audit = self.get(f"/api/platform/audit?projectId={project_id}")["entries"]
        self.assertEqual(len(items), 7)
        self.assertEqual(overview["summary"]["completedCount"], 1)
        self.assertGreaterEqual(len(audit), 5)

    def test_workspace_and_report_endpoints(self):
        bootstrap = self.get("/api/platform/bootstrap")
        user_id = bootstrap["currentUser"]["id"]
        project_id = bootstrap["currentProject"]["id"]

        workspace = self.get(f"/api/platform/workspace?userId={user_id}")
        self.assertTrue(workspace["ok"])
        self.assertGreaterEqual(workspace["summary"]["projectCount"], 1)
        self.assertTrue(any(project["id"] == project_id for project in workspace["projects"]))

        report = self.get(f"/api/platform/reports?projectId={project_id}&days=30")
        self.assertTrue(report["ok"])
        self.assertEqual(report["rangeDays"], 30)
        self.assertEqual(len(report["trend"]), 30)

        status, content_type, data = self.get_response(
            f"/api/platform/reports?projectId={project_id}&days=14"
        )
        self.assertEqual(status, 400)
        self.assertIn("application/json", content_type)
        self.assertFalse(data["ok"])


if __name__ == "__main__":
    unittest.main()
