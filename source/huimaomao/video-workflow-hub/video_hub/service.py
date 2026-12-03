from __future__ import annotations

import hmac
import json
import mimetypes
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from .engine import WorkflowEngine
from .errors import AuthenticationError, HubError, ValidationError


MAX_JSON_BYTES = 4 * 1024 * 1024


class HubHttpServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, engine: WorkflowEngine, token: str):
        if not token:
            raise ValueError("内部服务令牌不能为空")
        super().__init__(address, HubRequestHandler)
        self.engine = engine
        self.token = token


class HubRequestHandler(BaseHTTPRequestHandler):
    server: HubHttpServer
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        print(f"[视频中枢] {self.address_string()} {fmt % args}")

    def _json(self, status: int, payload: object) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _authenticate(self, *, owner_required: bool = True) -> str:
        token = self.headers.get("X-Video-Workflow-Token", "")
        if not hmac.compare_digest(token, self.server.token):
            raise AuthenticationError("内部服务令牌无效")
        owner = self.headers.get("X-Video-Workflow-Owner", "").strip()
        if owner_required and not owner:
            raise AuthenticationError("缺少X-Video-Workflow-Owner")
        return owner

    def _read_json(self) -> dict:
        content_type = self.headers.get("Content-Type", "")
        if "application/json" not in content_type:
            raise ValidationError("请求必须使用application/json")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValidationError("Content-Length无效") from error
        if length <= 0 or length > MAX_JSON_BYTES:
            raise ValidationError(
                "JSON请求体为空或超过限制", details={"limitBytes": MAX_JSON_BYTES}
            )
        raw = self.rfile.read(length)
        try:
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValidationError("请求体不是有效UTF-8 JSON") from error
        if not isinstance(value, dict):
            raise ValidationError("请求JSON根节点必须是对象")
        return value

    def _handle(self, callback) -> None:
        try:
            callback()
        except HubError as error:
            self._json(error.status_code, error.as_dict())
        except Exception as error:
            self._json(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                {"error": "internal_error", "message": "内部服务错误", "details": {}},
            )
            print(f"[视频中枢] internal_error: {error!r}")

    def do_GET(self) -> None:
        self._handle(self._do_get)

    def _do_get(self) -> None:
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        if parsed.path == "/health":
            self._authenticate(owner_required=False)
            self._json(
                HTTPStatus.OK,
                {
                    "status": "ok",
                    "service": "video-production-workflow-hub",
                    "version": "0.1.0",
                    "bindPolicy": "loopback-only",
                    "costPolicy": "zero-only",
                },
            )
            return
        owner = self._authenticate()
        if parsed.path == "/v1/projects":
            project_id = (query.get("id") or [None])[0]
            result = (
                self.server.engine.get_project(owner, project_id)
                if project_id
                else {"projects": self.server.engine.list_projects(owner)}
            )
            self._json(HTTPStatus.OK, result)
            return
        if parsed.path == "/v1/artifacts":
            project_id = (query.get("projectId") or [None])[0]
            artifact_id = (query.get("artifactId") or [None])[0]
            if not project_id or not artifact_id:
                raise ValidationError("缺少projectId或artifactId")
            metadata, path = self.server.engine.get_artifact(owner, project_id, artifact_id)
            if (query.get("download") or ["0"])[0] != "1":
                if metadata["mediaType"] in {"application/json", "text/json"} and path.stat().st_size <= 1024 * 1024:
                    try:
                        metadata["content"] = json.loads(path.read_text(encoding="utf-8"))
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        metadata["contentError"] = "JSON产物内容无法解析"
                self._json(HTTPStatus.OK, metadata)
                return
            body_length = path.stat().st_size
            self.send_response(HTTPStatus.OK)
            self.send_header(
                "Content-Type",
                metadata["mediaType"]
                or mimetypes.guess_type(path.name)[0]
                or "application/octet-stream",
            )
            self.send_header("Content-Length", str(body_length))
            self.send_header(
                "Content-Disposition",
                f'attachment; filename="{Path(metadata["filename"]).name.encode("ascii", "ignore").decode() or "artifact"}"',
            )
            self.send_header("X-Artifact-SHA256", metadata["sha256"])
            self.end_headers()
            with path.open("rb") as handle:
                while chunk := handle.read(1024 * 1024):
                    self.wfile.write(chunk)
            return
        raise ValidationError("未知接口")

    def do_POST(self) -> None:
        self._handle(self._do_post)

    def _do_post(self) -> None:
        owner = self._authenticate()
        payload = self._read_json()
        path = urlparse(self.path).path
        routes = {
            "/v1/projects": lambda: self.server.engine.create_project(owner, payload),
            "/v1/import-story": lambda: self.server.engine.import_story(owner, payload),
            "/v1/stages": lambda: self.server.engine.submit_stage(owner, payload),
            "/v1/approvals": lambda: self.server.engine.approve(owner, payload),
            "/v1/tools/run": lambda: self.server.engine.run_tool(owner, payload),
        }
        handler = routes.get(path)
        if handler is None:
            raise ValidationError("未知接口")
        result = handler()
        self._json(HTTPStatus.CREATED if path == "/v1/projects" else HTTPStatus.OK, result)

    def do_DELETE(self) -> None:
        self._handle(self._do_delete)

    def _do_delete(self) -> None:
        owner = self._authenticate()
        parsed = urlparse(self.path)
        if parsed.path != "/v1/projects":
            raise ValidationError("未知接口")
        query = parse_qs(parsed.query)
        project_id = (query.get("id") or [None])[0]
        raw_revision = (query.get("expectedRevision") or [None])[0]
        if not project_id or raw_revision is None:
            raise ValidationError("缺少id或expectedRevision")
        try:
            expected_revision = int(raw_revision)
        except ValueError as error:
            raise ValidationError("expectedRevision必须是整数") from error
        self._json(
            HTTPStatus.OK,
            self.server.engine.delete_project(owner, project_id, expected_revision),
        )


def serve(engine: WorkflowEngine, token: str, host: str = "127.0.0.1", port: int = 3012) -> None:
    if host not in {"127.0.0.1", "::1", "localhost"}:
        raise ValueError("安全策略只允许监听回环地址")
    server = HubHttpServer((host, port), engine, token)
    print(f"视频生产工作流中枢已启动：http://{host}:{port}")
    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        server.server_close()
