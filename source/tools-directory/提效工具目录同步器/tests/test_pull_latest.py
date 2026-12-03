from __future__ import annotations

import importlib.util
import io
import sys
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import call, patch


CORE_PATH = Path(__file__).resolve().parents[1] / "工具目录同步器.py"
SPEC = importlib.util.spec_from_file_location("tools_directory_sync_core_test", CORE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"无法加载同步器核心：{CORE_PATH}")
core = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = core
SPEC.loader.exec_module(core)


class MemoryLogger:
    path = Path("memory.log")

    def __init__(self) -> None:
        self.lines: list[str] = []

    def write(self, value: str = "") -> None:
        self.lines.append(value)


class PullLatestTests(unittest.TestCase):
    def test_pull_latest_stops_at_root_pinned_submodule_commits(self) -> None:
        root = Path("X:/tools-root")
        logger = MemoryLogger()
        expected_status = object()

        with (
            patch.object(core, "assert_clean_for_pull") as assert_clean,
            patch.object(core, "run_git") as run_git,
            patch.object(core, "get_submodules") as get_submodules,
            patch.object(core, "scan_workspace", return_value=expected_status),
        ):
            actual_status = core.pull_latest(root, logger)

        self.assertIs(actual_status, expected_status)
        assert_clean.assert_called_once_with(root, logger)
        self.assertEqual(
            run_git.call_args_list,
            [
                call(root, ["fetch", "--all", "--prune"], logger),
                call(root, ["pull", "--ff-only"], logger),
                call(root, ["submodule", "sync", "--recursive"], logger),
                call(root, ["submodule", "update", "--init", "--recursive"], logger),
            ],
        )
        get_submodules.assert_not_called()
        self.assertTrue(any("固定指针" in line for line in logger.lines))


class SyncCliTests(unittest.TestCase):
    def test_sync_cli_no_longer_exposes_project_publish(self) -> None:
        self.assertEqual(core.parse_args(["push"]).command, "push")
        self.assertFalse(hasattr(core, "publish_project"))
        with redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                core.parse_args(["publish"])


if __name__ == "__main__":
    unittest.main()
