from __future__ import annotations

import hashlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from video_hub.config import HubConfig
from video_hub.errors import ValidationError
from video_hub.security import PathGuard
from video_hub.tools import LocalToolRegistry, ToolContext


ROOT = Path(__file__).resolve().parents[1]


class ToolSecurityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.project_dir = base / "data" / "项目" / "project-a"
        self.exchange_dir = base / "exchange" / "owner-a" / "project-a"
        self.project_dir.mkdir(parents=True)
        self.exchange_dir.mkdir(parents=True)
        self.config = HubConfig(
            project_root=ROOT,
            data_dir=base / "data",
            exchange_dir=base / "exchange",
            database_path=base / "data" / "test.sqlite3",
            ffmpeg_path="ffmpeg",
            ffprobe_path="ffprobe",
            max_file_bytes=1024 * 1024,
            min_free_bytes=0,
        )
        self.registry = LocalToolRegistry(self.config)
        self.context = ToolContext(
            project_id="project-a",
            project_dir=self.project_dir,
            target={},
            stage_content=lambda *_args, **_kwargs: None,
            project_state=lambda: {},
            path_guard=PathGuard(
                [self.project_dir, self.exchange_dir],
                self.config.max_file_bytes,
            ),
        )

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_ffprobe_allows_only_local_protocols(self) -> None:
        media = self.exchange_dir / "clip.mp4"
        media.write_bytes(b"test")
        digest = hashlib.sha256(media.read_bytes()).hexdigest()
        completed = subprocess.CompletedProcess(
            args=[],
            returncode=0,
            stdout='{"streams":[],"format":{}}',
            stderr="",
        )
        with patch("video_hub.tools._run", return_value=completed) as run:
            self.registry.execute(
                "ffprobe_probe",
                {"path": str(media), "sha256": digest},
                self.context,
            )
        command = run.call_args.args[0]
        self.assertEqual(
            command[command.index("-protocol_whitelist") + 1],
            "file,pipe",
        )
        blacklist = command[command.index("-protocol_blacklist") + 1]
        self.assertIn("http", blacklist.split(","))
        self.assertIn("https", blacklist.split(","))
        self.assertIn("tcp", blacklist.split(","))

    def test_ffprobe_rejects_playlist_inputs_before_execution(self) -> None:
        playlist = self.exchange_dir / "remote.m3u8"
        playlist.write_text(
            "#EXTM3U\n#EXTINF:5,\nhttps://example.invalid/video.ts\n",
            encoding="utf-8",
        )
        with patch("video_hub.tools._run") as run:
            with self.assertRaises(ValidationError):
                self.registry.execute(
                    "ffprobe_probe",
                    {"path": str(playlist)},
                    self.context,
                )
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
