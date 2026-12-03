from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from video_hub.config import HubConfig
from video_hub.engine import WorkflowEngine


ROOT = Path(__file__).resolve().parents[1]
BUNDLED_BIN = (
    ROOT.parent
    / "插件技能安装"
    / "工具"
    / "ffmpeg"
    / "ffmpeg-8.1.1-essentials_build"
    / "bin"
)
FFMPEG = Path(shutil.which("ffmpeg") or BUNDLED_BIN / "ffmpeg.exe")
FFPROBE = Path(shutil.which("ffprobe") or BUNDLED_BIN / "ffprobe.exe")


@unittest.skipUnless(FFMPEG.exists() and FFPROBE.exists(), "本机未找到FFmpeg/FFprobe")
class MediaFlowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.config = HubConfig(
            project_root=ROOT,
            data_dir=base / "data",
            exchange_dir=base / "exchange",
            database_path=base / "data" / "media.sqlite3",
            ffmpeg_path=str(FFMPEG),
            ffprobe_path=str(FFPROBE),
            max_file_bytes=16 * 1024 * 1024,
        )
        self.engine = WorkflowEngine(self.config)
        self.owner = "media-owner"
        self.state = self.engine.create_project(
            self.owner,
            {
                "name": "本地媒体闭环",
                "target": {
                    "width": 64,
                    "height": 64,
                    "fps": 25,
                    "duration_seconds": 1,
                    "audio_required": True,
                    "subtitles_required": True,
                },
            },
        )
        exchange_project = self.engine._exchange_project_dir(
            self.owner,
            self.state["id"],
        )
        exchange_project.mkdir(parents=True, exist_ok=True)
        self.image = exchange_project / "frame.png"
        self.audio = exchange_project / "audio.wav"
        subprocess.run(
            [
                str(FFMPEG),
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=64x64:d=1",
                "-frames:v",
                "1",
                str(self.image),
            ],
            check=True,
        )
        subprocess.run(
            [
                str(FFMPEG),
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1",
                str(self.audio),
            ],
            check=True,
        )

    def tearDown(self) -> None:
        self.temp.cleanup()

    def _submit(self, stage: str, content: object) -> None:
        self.state = self.engine.submit_stage(
            self.owner,
            {
                "projectId": self.state["id"],
                "stageId": stage,
                "expectedRevision": self.state["revision"],
                "filename": f"{stage}.json",
                "content": content,
            },
        )

    def _approve(self, stage: str) -> None:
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
                "decision": "approve",
                "comment": "集成测试批准",
                "expectedRevision": self.state["revision"],
            },
        )

    def test_end_to_end_local_media_flow(self) -> None:
        for stage, content in (
            ("requirements", {"brief": "1秒方形测试视频"}),
            ("script", {"text": "测试字幕"}),
            ("shots", {"shots": [{"shotNumber": 1}]}),
        ):
            self._submit(stage, content)
            self._approve(stage)
        image_hash = __import__("hashlib").sha256(self.image.read_bytes()).hexdigest()
        audio_hash = __import__("hashlib").sha256(self.audio.read_bytes()).hexdigest()
        self._submit(
            "assets",
            {
                "assets": [
                    {
                        "id": "image-1",
                        "name": "蓝色测试帧",
                        "kind": "image",
                        "path": str(self.image),
                        "sha256": image_hash,
                    },
                    {
                        "id": "audio-1",
                        "name": "测试音",
                        "kind": "audio",
                        "path": str(self.audio),
                        "sha256": audio_hash,
                    },
                ]
            },
        )
        self._submit(
            "edit_plan",
            {
                "format": {"ratio": "16:9", "width": 64, "height": 64, "fps": 25},
                "audioPath": str(self.audio),
                "audioSha256": audio_hash,
                "shots": [
                    {
                        "shotNumber": 1,
                        "duration": 1,
                        "assetPath": str(self.image),
                        "sha256": image_hash,
                        "subtitle": "本地测试",
                        "motion": "static",
                    }
                ],
            },
        )
        self._approve("edit_plan")
        render = self.engine.run_tool(
            self.owner,
            {
                "projectId": self.state["id"],
                "toolId": "ffmpeg_render",
                "expectedRevision": self.state["revision"],
                "arguments": {"outputName": "test.mp4"},
            },
        )
        self.state = render["project"]
        self.assertTrue(Path(render["toolResult"]["outputPath"]).exists())
        quality = self.engine.run_tool(
            self.owner,
            {
                "projectId": self.state["id"],
                "toolId": "video_quality_check",
                "expectedRevision": self.state["revision"],
                "arguments": {},
            },
        )
        self.state = quality["project"]
        self.assertTrue(quality["toolResult"]["passed"], quality["toolResult"])
        self._submit("final_acceptance", {"acceptedOutput": render["toolResult"]["sha256"]})
        self._approve("final_acceptance")
        report = self.engine.run_tool(
            self.owner,
            {
                "projectId": self.state["id"],
                "toolId": "report_generate",
                "expectedRevision": self.state["revision"],
                "arguments": {},
            },
        )
        self.assertTrue(Path(report["toolResult"]["outputPath"]).exists())
        self.assertEqual(report["project"]["cost"]["actual"], 0)
        self.assertEqual(
            next(stage for stage in report["project"]["stages"] if stage["id"] == "report")[
                "status"
            ],
            "completed",
        )


if __name__ == "__main__":
    unittest.main()
