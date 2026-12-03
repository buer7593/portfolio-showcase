from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]


def _positive_int_env(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return default
    value = int(raw)
    if value < minimum:
        raise ValueError(f"{name}必须大于等于{minimum}")
    return value


def _find_executable(name: str, explicit: str | None, fallback: Path) -> str:
    if explicit:
        return str(Path(explicit).resolve())
    found = shutil.which(name)
    if found:
        return found
    return str(fallback)


@dataclass(frozen=True)
class HubConfig:
    project_root: Path
    data_dir: Path
    exchange_dir: Path
    database_path: Path
    ffmpeg_path: str
    ffprobe_path: str
    max_file_bytes: int = 512 * 1024 * 1024
    max_output_bytes: int = 512 * 1024 * 1024
    max_project_bytes: int = 8 * 1024 * 1024 * 1024
    min_free_bytes: int = 512 * 1024 * 1024
    max_assets: int = 500
    max_shots: int = 300
    max_tool_timeout_seconds: int = 1800
    max_concurrent_tools: int = 2

    @classmethod
    def from_env(cls, *, project_root: Path | None = None) -> "HubConfig":
        root = (project_root or PROJECT_ROOT).resolve()
        data_dir = Path(os.environ.get("VIDEO_WORKFLOW_DATA_DIR", root / "运行数据")).resolve()
        exchange_dir = Path(
            os.environ.get("VIDEO_WORKFLOW_EXCHANGE_DIR", root / "交换区")
        ).resolve()
        bundled = (
            root.parent
            / "插件技能安装"
            / "工具"
            / "ffmpeg"
            / "ffmpeg-8.1.1-essentials_build"
            / "bin"
        )
        ffmpeg = _find_executable(
            "ffmpeg", os.environ.get("VIDEO_WORKFLOW_FFMPEG"), bundled / "ffmpeg.exe"
        )
        ffprobe = _find_executable(
            "ffprobe", os.environ.get("VIDEO_WORKFLOW_FFPROBE"), bundled / "ffprobe.exe"
        )
        max_bytes = _positive_int_env(
            "VIDEO_WORKFLOW_MAX_FILE_BYTES", 512 * 1024 * 1024
        )
        max_output_bytes = min(
            max_bytes,
            _positive_int_env("VIDEO_WORKFLOW_MAX_OUTPUT_BYTES", max_bytes),
        )
        return cls(
            project_root=root,
            data_dir=data_dir,
            exchange_dir=exchange_dir,
            database_path=data_dir / "workflow.sqlite3",
            ffmpeg_path=ffmpeg,
            ffprobe_path=ffprobe,
            max_file_bytes=max_bytes,
            max_output_bytes=max_output_bytes,
            max_project_bytes=_positive_int_env(
                "VIDEO_WORKFLOW_MAX_PROJECT_BYTES", 8 * 1024 * 1024 * 1024
            ),
            min_free_bytes=_positive_int_env(
                "VIDEO_WORKFLOW_MIN_FREE_BYTES", 512 * 1024 * 1024, minimum=0
            ),
            max_assets=_positive_int_env("VIDEO_WORKFLOW_MAX_ASSETS", 500),
            max_shots=_positive_int_env("VIDEO_WORKFLOW_MAX_SHOTS", 300),
            max_tool_timeout_seconds=_positive_int_env(
                "VIDEO_WORKFLOW_MAX_TOOL_TIMEOUT_SECONDS", 1800, minimum=30
            ),
            max_concurrent_tools=_positive_int_env(
                "VIDEO_WORKFLOW_MAX_CONCURRENT_TOOLS", 2
            ),
        )

    def ensure_directories(self) -> None:
        directories = (self.data_dir, self.exchange_dir, self.data_dir / "项目")
        for directory in directories:
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            if os.name != "nt":
                directory.chmod(0o700)
