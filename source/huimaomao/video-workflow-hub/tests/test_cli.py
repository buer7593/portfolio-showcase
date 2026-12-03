from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from video_hub.cli import build_parser


class CliTests(unittest.TestCase):
    def test_internal_token_is_preferred_without_command_line_secret(self) -> None:
        with patch.dict(
            os.environ,
            {
                "VIDEO_WORKFLOW_INTERNAL_TOKEN": "internal-token",
                "VIDEO_WORKFLOW_TOKEN": "legacy-token",
            },
            clear=True,
        ):
            args = build_parser().parse_args(["serve"])
        self.assertEqual(args.token, "internal-token")

    def test_legacy_token_remains_a_compatibility_fallback(self) -> None:
        with patch.dict(
            os.environ,
            {"VIDEO_WORKFLOW_TOKEN": "legacy-token"},
            clear=True,
        ):
            args = build_parser().parse_args(["serve"])
        self.assertEqual(args.token, "legacy-token")


if __name__ == "__main__":
    unittest.main()
