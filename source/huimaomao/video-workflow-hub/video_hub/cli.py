from __future__ import annotations

import argparse
import json
import os
from pathlib import Path

from .engine import WorkflowEngine
from .errors import HubError
from .service import serve


def _json_file(path: str) -> dict:
    value = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError("JSON根节点必须是对象")
    return value


def _print(value: object) -> None:
    print(json.dumps(value, ensure_ascii=False, indent=2))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="视频生产工作流中枢")
    parser.add_argument("--owner", default="local-cli", help="本地CLI的owner标识")
    commands = parser.add_subparsers(dest="command", required=True)

    create = commands.add_parser("create", aliases=["创建项目"])
    create.add_argument("--json", required=True)

    commands.add_parser("list", aliases=["项目列表"])

    status = commands.add_parser("status", aliases=["查看状态"])
    status.add_argument("--project", required=True)

    submit = commands.add_parser("submit", aliases=["提交阶段"])
    submit.add_argument("--json", required=True)

    approval = commands.add_parser("approve", aliases=["审批"])
    approval.add_argument("--json", required=True)

    reject = commands.add_parser("reject", aliases=["驳回"])
    reject.add_argument("--json", required=True)

    tool = commands.add_parser("run-tool", aliases=["执行工具"])
    tool.add_argument("--json", required=True)

    import_story = commands.add_parser("import-story", aliases=["导入漫剧"])
    import_story.add_argument("--json", required=True)

    delete = commands.add_parser("delete", aliases=["删除项目"])
    delete.add_argument("--project", required=True)
    delete.add_argument("--expected-revision", type=int, required=True)

    server = commands.add_parser("serve", aliases=["启动服务"])
    server.add_argument("--host", default="127.0.0.1")
    server.add_argument("--port", type=int, default=3012)
    server.add_argument(
        "--token",
        default=(
            os.environ.get("VIDEO_WORKFLOW_INTERNAL_TOKEN")
            or os.environ.get("VIDEO_WORKFLOW_TOKEN")
        ),
        help=(
            "必填；也可通过VIDEO_WORKFLOW_INTERNAL_TOKEN设置"
            "（兼容旧变量VIDEO_WORKFLOW_TOKEN）"
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    engine = WorkflowEngine()
    try:
        command = args.command
        if command in {"create", "创建项目"}:
            _print(engine.create_project(args.owner, _json_file(args.json)))
        elif command in {"list", "项目列表"}:
            _print({"projects": engine.list_projects(args.owner)})
        elif command in {"status", "查看状态"}:
            _print(engine.get_project(args.owner, args.project))
        elif command in {"submit", "提交阶段"}:
            _print(engine.submit_stage(args.owner, _json_file(args.json)))
        elif command in {"approve", "审批"}:
            _print(engine.approve(args.owner, _json_file(args.json)))
        elif command in {"reject", "驳回"}:
            payload = _json_file(args.json)
            payload["decision"] = "reject"
            _print(engine.approve(args.owner, payload))
        elif command in {"run-tool", "执行工具"}:
            _print(engine.run_tool(args.owner, _json_file(args.json)))
        elif command in {"import-story", "导入漫剧"}:
            _print(engine.import_story(args.owner, _json_file(args.json)))
        elif command in {"delete", "删除项目"}:
            _print(
                engine.delete_project(args.owner, args.project, args.expected_revision)
            )
        elif command in {"serve", "启动服务"}:
            if not args.token:
                parser.error(
                    "serve必须通过--token或VIDEO_WORKFLOW_INTERNAL_TOKEN显式提供令牌"
                )
            serve(engine, args.token, args.host, args.port)
        return 0
    except HubError as error:
        _print(error.as_dict())
        return 2
