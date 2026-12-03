from __future__ import annotations

import json
import mimetypes
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from .core import DemandTool
from .platform import PlatformService


WEB_DIR = Path(__file__).resolve().parents[1] / "web"


def create_server(host: str, port: int, workspace_root: str | Path) -> ThreadingHTTPServer:
    tool = DemandTool(workspace_root)
    platform = PlatformService(workspace_root)

    class DemandHandler(SimpleHTTPRequestHandler):
        server_version = "ArtDemandTool/1.0"

        def log_message(self, format, *args):  # noqa: A002
            return

        def do_GET(self):
            parsed = urlparse(self.path)
            if parsed.path == "/api/health":
                self._json({
                    "ok": True,
                    "workspaceRoot": str(tool.root),
                    "databasePath": str(tool.db_path),
                    "exportRoot": str(tool.export_dir),
                    "statusOptions": ["草稿", "待确认", "已确认", "已导出"],
                })
                return
            if parsed.path == "/api/dashboard":
                params = parse_qs(parsed.query, keep_blank_values=True)
                raw_days = params.get("days", ["7"])[0]
                if raw_days not in {"7", "30"}:
                    self._json({"ok": False, "error": "days 只支持 7 或 30"}, status=400)
                    return
                self._json(tool.dashboard_summary(int(raw_days)))
                return
            if parsed.path == "/api/batches":
                self._json({"batches": tool.list_batches()})
                return
            if parsed.path == "/api/requirements":
                params = parse_qs(parsed.query)
                batch_id = int(params.get("batchId", ["0"])[0])
                self._json({"items": tool.list_items(batch_id)})
                return
            if parsed.path == "/api/attachments":
                params = parse_qs(parsed.query)
                batch_id = int(params.get("batchId", ["0"])[0])
                self._json({"attachments": tool.list_attachments(batch_id)})
                return
            if parsed.path == "/api/platform/bootstrap":
                params = parse_qs(parsed.query)
                user_id = self._optional_int(params.get("userId", [None])[0])
                project_id = self._optional_int(params.get("projectId", [None])[0])
                self._json(platform.bootstrap(user_id, project_id))
                return
            if parsed.path == "/api/platform/overview":
                params = parse_qs(parsed.query)
                self._json(platform.project_overview(int(params.get("projectId", ["0"])[0])))
                return
            if parsed.path == "/api/platform/workspace":
                params = parse_qs(parsed.query)
                user_id = self._optional_int(params.get("userId", [None])[0])
                if user_id is None:
                    user_id = platform.bootstrap()["currentUser"]["id"]
                self._json(platform.workspace_overview(user_id))
                return
            if parsed.path == "/api/platform/reports":
                params = parse_qs(parsed.query)
                raw_days = params.get("days", ["30"])[0]
                if raw_days not in {"7", "30"}:
                    self._json({"ok": False, "error": "days 只支持 7 或 30"}, status=400)
                    return
                self._json(platform.project_report(
                    int(params.get("projectId", ["0"])[0]), int(raw_days),
                ))
                return
            if parsed.path == "/api/platform/work-items":
                params = parse_qs(parsed.query)
                project_id = int(params.get("projectId", ["0"])[0])
                self._json({"items": platform.list_work_items(
                    project_id,
                    self._optional_int(params.get("iterationId", [None])[0]),
                    params.get("kind", [None])[0],
                    params.get("discipline", [None])[0],
                    params.get("status", [None])[0],
                )})
                return
            if parsed.path == "/api/platform/comments":
                params = parse_qs(parsed.query)
                self._json({"comments": platform.list_comments(int(params.get("workItemId", ["0"])[0]))})
                return
            if parsed.path == "/api/platform/tests":
                params = parse_qs(parsed.query)
                self._json({"tests": platform.list_test_cases(int(params.get("projectId", ["0"])[0]))})
                return
            if parsed.path == "/api/platform/approvals":
                params = parse_qs(parsed.query)
                self._json({"approvals": platform.list_approvals(int(params.get("projectId", ["0"])[0]))})
                return
            if parsed.path == "/api/platform/memories":
                params = parse_qs(parsed.query)
                self._json({"memories": platform.list_memories(int(params.get("projectId", ["0"])[0]))})
                return
            if parsed.path == "/api/platform/audit":
                params = parse_qs(parsed.query)
                self._json({"entries": platform.list_audit(int(params.get("projectId", ["0"])[0]))})
                return
            self._static(parsed.path)

        def do_POST(self):
            try:
                payload = self._payload()
                if self.path == "/api/import/table":
                    self._json(tool.import_table(payload["path"]))
                    return
                if self.path == "/api/import/attachments":
                    self._json(tool.save_attachment(int(payload["batchId"]), payload["path"]))
                    return
                if self.path == "/api/requirements/analyze":
                    self._json(tool.analyze_batch(int(payload["batchId"])))
                    return
                if self.path == "/api/requirements/update":
                    self._json(tool.update_item(int(payload["id"]), payload.get("patch", {})))
                    return
                if self.path == "/api/export/confirmation":
                    self._json(tool.export_confirmation(int(payload["batchId"])))
                    return
                if self.path == "/api/platform/users/create":
                    self._json(platform.create_user(
                        payload["name"], payload.get("department", ""),
                        payload.get("discipline", "协同"), payload.get("globalRole", "成员"),
                    ))
                    return
                if self.path == "/api/platform/projects/create":
                    self._json(platform.create_project(
                        payload["name"], payload.get("description", ""), int(payload["actorUserId"]),
                    ))
                    return
                if self.path == "/api/platform/members/add":
                    self._json(platform.add_project_member(
                        int(payload["projectId"]), int(payload["userId"]), payload["role"], int(payload["actorUserId"]),
                    ))
                    return
                if self.path == "/api/platform/iterations/create":
                    self._json(platform.create_iteration(
                        int(payload["projectId"]), int(payload["actorUserId"]), payload["name"],
                        payload["startDate"], payload["endDate"], payload.get("goal", ""),
                        payload.get("status", "规划中"),
                    ))
                    return
                if self.path == "/api/platform/work-items/create":
                    self._json(platform.create_work_item(
                        project_id=int(payload["projectId"]),
                        iteration_id=self._optional_int(payload.get("iterationId")),
                        actor_user_id=int(payload["actorUserId"]),
                        kind=payload["kind"], discipline=payload.get("discipline", "协同"),
                        title=payload["title"], description=payload.get("description", ""),
                        parent_id=self._optional_int(payload.get("parentId")),
                        status=payload.get("status", "草稿"), priority=payload.get("priority", "中"),
                        assignee_user_id=self._optional_int(payload.get("assigneeUserId")),
                        estimate_hours=float(payload.get("estimateHours", 0) or 0),
                        start_date=payload.get("startDate", ""), due_date=payload.get("dueDate", ""),
                        acceptance_criteria=payload.get("acceptanceCriteria", ""),
                        source=payload.get("source", "手工创建"),
                    ))
                    return
                if self.path == "/api/platform/work-items/update":
                    self._json(platform.update_work_item(
                        int(payload["id"]), int(payload["actorUserId"]), payload.get("patch", {}),
                    ))
                    return
                if self.path == "/api/platform/decompose":
                    self._json(platform.decompose_requirement(
                        int(payload["projectId"]), self._optional_int(payload.get("iterationId")),
                        int(payload["actorUserId"]), payload["text"], payload.get("title", ""),
                    ))
                    return
                if self.path == "/api/platform/comments/create":
                    self._json(platform.add_comment(
                        int(payload["workItemId"]), int(payload["actorUserId"]), payload["content"],
                    ))
                    return
                if self.path == "/api/platform/tests/create":
                    self._json(platform.create_test_case(
                        int(payload["projectId"]), int(payload["workItemId"]), int(payload["actorUserId"]),
                        payload["title"], payload.get("steps", ""), payload.get("expected", ""),
                        self._optional_int(payload.get("assigneeUserId")),
                    ))
                    return
                if self.path == "/api/platform/tests/update":
                    self._json(platform.update_test_case(
                        int(payload["id"]), int(payload["actorUserId"]), payload.get("patch", {}),
                    ))
                    return
                if self.path == "/api/platform/approvals/review":
                    self._json(platform.review_work_item(
                        int(payload["workItemId"]), int(payload["reviewerUserId"]), payload["decision"],
                        payload.get("evidence", ""), float(payload.get("confidence", 0)), payload.get("comment", ""),
                    ))
                    return
                self._json({"ok": False, "error": f"未知接口：{self.path}"}, status=404)
            except Exception as exc:
                self._json({"ok": False, "error": str(exc)}, status=400)

        def _payload(self) -> dict:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8")
            return json.loads(raw or "{}")

        def _optional_int(self, value):
            if value in (None, "", 0, "0"):
                return None
            return int(value)

        def _json(self, data: dict, status: int = 200):
            body = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _static(self, request_path: str):
            rel = "index.html" if request_path in {"", "/"} else request_path.lstrip("/")
            target = (WEB_DIR / rel).resolve()
            try:
                target.relative_to(WEB_DIR.resolve())
            except ValueError:
                self.send_error(404)
                return
            if not target.exists() or target.is_dir():
                self.send_error(404)
                return
            body = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(target.name)[0] or "application/octet-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return ThreadingHTTPServer((host, port), DemandHandler)
