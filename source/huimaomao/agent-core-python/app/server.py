from __future__ import annotations

import json
import logging
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import urlsplit

from . import __version__
from .compact import compact_text
from .config import Config
from .evaluation import grade_plan
from .runtime import ContractError, finalize_plan, prepare_plan
from .security import NonceStore, SecurityError, verify
from .task_canvas import render as render_task_canvas

LOGGER = logging.getLogger("huimaomao.agent_core")


class CoreServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, config: Config):
        super().__init__((config.host, config.port), CoreHandler)
        self.config = config
        self.nonces = NonceStore()


class CoreHandler(BaseHTTPRequestHandler):
    server: CoreServer

    def do_GET(self) -> None:
        self._dispatch()

    def do_POST(self) -> None:
        self._dispatch()

    def log_message(self, format: str, *args: Any) -> None:
        LOGGER.info(format, *args)

    def _dispatch(self) -> None:
        try:
            if self.client_address[0] not in {"127.0.0.1", "::1"}:
                raise SecurityError(403, "loopback_required", "Loopback required")
            pathname = urlsplit(self.path).path
            length = int(self.headers.get("content-length", "0") or 0)
            if length > self.server.config.max_body_bytes:
                self._send_error(413, "request_too_large", "Request body is too large")
                return
            raw_body = self.rfile.read(length) if length else b""
            identity = verify(
                method=self.command,
                pathname=pathname,
                headers={key.lower(): value for key, value in self.headers.items()},
                raw_body=raw_body,
                service_token=self.server.config.service_token,
                hmac_secret=self.server.config.hmac_secret,
                ttl_seconds=self.server.config.signature_ttl_seconds,
                nonce_store=self.server.nonces,
            )
            body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            if not isinstance(body, dict):
                raise ContractError("invalid_request", "JSON body must be an object")
            routes: dict[tuple[str, str], Callable[[dict[str, Any]], dict[str, Any]]] = {
                ("POST", "/v1/plan/prepare"): prepare_plan,
                ("POST", "/v1/plan/finalize"): finalize_plan,
                (
                    "POST",
                    "/v1/context/compact",
                ): lambda value: {
                    "text": compact_text(value.get("value", ""), int(value.get("cap") or 20_000))
                },
                ("POST", "/v1/evaluate"): grade_plan,
                ("POST", "/v1/task-canvas"): render_task_canvas,
            }
            if self.command == "GET" and pathname == "/internal/health":
                self._send(
                    200,
                    {
                        "ok": True,
                        "status": "ready",
                        "version": __version__,
                        "service": "huimaomao-agent-core",
                        "owner": identity.owner,
                    },
                )
                return
            handler = routes.get((self.command, pathname))
            if handler is None:
                self._send_error(404, "route_not_found", "Route not found")
                return
            self._send(200, {"ok": True, **handler(body)})
        except SecurityError as error:
            self._send_error(error.status, error.code, str(error))
        except ContractError as error:
            self._send_error(400, error.code, str(error), error.details)
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
            self._send_error(400, "invalid_json", "Request body must be valid JSON")
        except Exception:
            LOGGER.exception("request failed")
            self._send_error(500, "internal_error", "Internal server error")

    def _send_error(
        self, status: int, code: str, message: str, details: Any = None
    ) -> None:
        self._send(
            status,
            {
                "ok": False,
                "error": {"code": code, "message": message, "details": details},
            },
        )

    def _send(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(raw)))
        self.send_header("cache-control", "no-store")
        self.end_headers()
        self.wfile.write(raw)


def run() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    config = Config.load()
    server = CoreServer(config)
    LOGGER.info("agent core listening on %s:%s", config.host, config.port)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()
