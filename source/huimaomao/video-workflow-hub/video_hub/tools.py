from __future__ import annotations

import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .config import HubConfig
from .errors import ToolError, ValidationError
from .security import (
    PathGuard,
    copy_file_verified,
    safe_filename,
    sha256_file,
    write_bytes_atomic,
)


LOCAL_PROTOCOLS = "file,pipe"
NETWORK_PROTOCOLS = "http,https,tcp,tls,udp,ftp,ftps,sftp,crypto,data"
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
AUDIO_SUFFIXES = {".aac", ".flac", ".m4a", ".mp3", ".ogg", ".opus", ".wav"}
VIDEO_SUFFIXES = {".m4v", ".mov", ".mp4", ".webm"}
PROBE_SUFFIXES = IMAGE_SUFFIXES | AUDIO_SUFFIXES | VIDEO_SUFFIXES


TOOL_DEFINITIONS = {
    "local_file_register": {
        "name": "本地文件登记",
        "stage": "assets",
        "cost": 0,
        "network": False,
    },
    "ffprobe_probe": {
        "name": "媒体探测",
        "stage": None,
        "cost": 0,
        "network": False,
    },
    "ffmpeg_render": {
        "name": "本地视频合成",
        "stage": "render",
        "cost": 0,
        "network": False,
    },
    "video_quality_check": {
        "name": "本地视频质检",
        "stage": "quality_check",
        "cost": 0,
        "network": False,
    },
    "report_generate": {
        "name": "制作报告生成",
        "stage": "report",
        "cost": 0,
        "network": False,
    },
}


def _run(command: list[str], *, timeout: int = 300) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            command,
            check=False,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            stdin=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except FileNotFoundError as error:
        raise ToolError("本地工具不可用", details={"executable": command[0]}) from error
    except subprocess.TimeoutExpired as error:
        raise ToolError("本地工具执行超时", details={"timeoutSeconds": timeout}) from error


def _seconds_to_srt(value: float) -> str:
    millis = max(0, round(value * 1000))
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    seconds, millis = divmod(millis, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02},{millis:03}"


def _ratio(value: str) -> tuple[int, int]:
    if value == "9:16":
        return 1080, 1920
    if value == "16:9":
        return 1920, 1080
    raise ValidationError("仅支持9:16或16:9")


def _local_protocol_arguments() -> list[str]:
    return [
        "-protocol_whitelist",
        LOCAL_PROTOCOLS,
        "-protocol_blacklist",
        NETWORK_PROTOCOLS,
    ]


@dataclass
class ToolContext:
    project_id: str
    project_dir: Path
    target: dict
    stage_content: Callable[[str], Any]
    project_state: Callable[[], dict]
    path_guard: PathGuard


class LocalToolRegistry:
    def __init__(self, config: HubConfig):
        self.config = config

    def _timeout(self, arguments: dict, *, default: int) -> int:
        raw = arguments.get("timeoutSeconds", default)
        if isinstance(raw, bool):
            raise ValidationError("timeoutSeconds必须是整数")
        try:
            timeout = int(raw)
        except (TypeError, ValueError) as error:
            raise ValidationError("timeoutSeconds必须是整数") from error
        if timeout < 30 or timeout > self.config.max_tool_timeout_seconds:
            raise ValidationError(
                "timeoutSeconds超过允许范围",
                details={
                    "minimum": 30,
                    "maximum": self.config.max_tool_timeout_seconds,
                },
            )
        return timeout

    @staticmethod
    def _project_bytes(project_dir: Path) -> int:
        total = 0
        for path in project_dir.rglob("*"):
            if path.is_symlink():
                raise ValidationError("项目目录包含不安全链接")
            if path.is_file():
                total += path.stat().st_size
        return total

    def _ensure_capacity(self, context: ToolContext, incoming_bytes: int) -> None:
        incoming = max(0, int(incoming_bytes))
        current = self._project_bytes(context.project_dir)
        if current + incoming > self.config.max_project_bytes:
            raise ValidationError(
                "项目存储空间不足",
                details={
                    "currentBytes": current,
                    "incomingBytes": incoming,
                    "limitBytes": self.config.max_project_bytes,
                },
            )
        free = shutil.disk_usage(context.project_dir).free
        if free - incoming < self.config.min_free_bytes:
            raise ValidationError(
                "服务器磁盘剩余空间不足",
                details={
                    "freeBytes": free,
                    "incomingBytes": incoming,
                    "reserveBytes": self.config.min_free_bytes,
                },
            )

    @staticmethod
    def _manifest_assets(context: ToolContext) -> list[dict]:
        manifest = context.stage_content("assets")
        assets = manifest.get("assets") if isinstance(manifest, dict) else None
        if not isinstance(assets, list) or not assets:
            raise ValidationError("assets阶段没有可解析的受控素材")
        normalized = []
        seen: set[str] = set()
        for index, item in enumerate(assets, start=1):
            if not isinstance(item, dict):
                raise ValidationError(f"assets阶段第{index}项不是对象")
            asset_id = str(item.get("assetId") or item.get("id") or "").strip()
            path = item.get("path")
            digest = str(item.get("sha256") or "").lower()
            if not asset_id or asset_id in seen or not path or not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise ValidationError(f"assets阶段第{index}项无法解析")
            seen.add(asset_id)
            resolved = context.path_guard.validate_input(path, digest)
            normalized.append({**item, "assetId": asset_id, "path": resolved, "sha256": digest})
        return normalized

    @classmethod
    def _resolve_asset(
        cls,
        context: ToolContext,
        item: dict,
        assets: list[dict],
        *,
        path_key: str,
        id_key: str,
        allowed_suffixes: set[str],
        label: str,
    ) -> dict:
        requested_id = str(item.get(id_key) or "").strip()
        requested_path = item.get(path_key)
        selected = next(
            (asset for asset in assets if requested_id and asset["assetId"] == requested_id),
            None,
        )
        if selected is None and requested_path:
            resolved = context.path_guard.validate_input(
                requested_path,
                item.get("sha256"),
            )
            selected = next(
                (
                    asset
                    for asset in assets
                    if resolved
                    in {
                        Path(asset["path"]),
                        Path(asset.get("sourcePath") or asset["path"]),
                    }
                ),
                None,
            )
        if selected is None:
            raise ValidationError(f"{label}必须引用assets阶段登记的assetId")
        if requested_path:
            supplied = context.path_guard.validate_input(
                requested_path,
                item.get("sha256") or selected["sha256"],
            )
            allowed_paths = {Path(selected["path"])}
            if selected.get("sourcePath"):
                allowed_paths.add(Path(selected["sourcePath"]))
            if supplied not in allowed_paths:
                raise ValidationError(f"{label}的assetId与assetPath不一致")
        supplied_hash = str(item.get("sha256") or selected["sha256"]).lower()
        if supplied_hash != selected["sha256"]:
            raise ValidationError(f"{label}的素材哈希与登记记录不一致")
        path = context.path_guard.validate_input(selected["path"], selected["sha256"])
        if path.suffix.lower() not in allowed_suffixes:
            raise ValidationError(
                f"{label}的文件格式不受支持",
                details={"suffix": path.suffix.lower()},
            )
        return {**selected, "path": path}

    def describe(self) -> dict:
        return {key: dict(value) for key, value in TOOL_DEFINITIONS.items()}

    def execute(self, tool_id: str, arguments: dict, context: ToolContext) -> dict:
        definition = TOOL_DEFINITIONS.get(tool_id)
        if definition is None:
            raise ToolError("未知工具已拒绝", details={"toolId": tool_id})
        if definition["cost"] != 0 or definition["network"]:
            raise ToolError("付费或联网工具已拒绝", details={"toolId": tool_id})
        handler = getattr(self, f"_run_{tool_id}")
        result = handler(arguments, context)
        result["toolId"] = tool_id
        result["cost"] = 0
        result["networkUsed"] = False
        return result

    def _run_local_file_register(self, arguments: dict, context: ToolContext) -> dict:
        source = arguments.get("path")
        if not source:
            raise ValidationError("local_file_register缺少path")
        source_path = context.path_guard.validate_input(source, arguments.get("sha256"))
        destination_dir = context.project_dir / "registered"
        destination_dir.mkdir(parents=True, exist_ok=True)
        destination = destination_dir / f"{uuid.uuid4().hex}_{safe_filename(source_path.name)}"
        self._ensure_capacity(context, source_path.stat().st_size)
        digest, copied = copy_file_verified(
            source_path,
            destination,
            expected_sha256=arguments.get("sha256"),
            max_bytes=self.config.max_file_bytes,
        )
        return {
            "outputPath": str(destination),
            "filename": destination.name,
            "sha256": digest,
            "bytes": copied,
            "mediaType": arguments.get("mime")
            or mimetypes.guess_type(destination.name)[0]
            or "application/octet-stream",
        }

    def _run_ffprobe_probe(self, arguments: dict, context: ToolContext) -> dict:
        source = arguments.get("path")
        if not source:
            raise ValidationError("ffprobe_probe缺少path")
        source_path = context.path_guard.validate_input(source, arguments.get("sha256"))
        if source_path.suffix.lower() not in PROBE_SUFFIXES:
            raise ValidationError(
                "FFprobe只允许探测受支持的本地媒体文件",
                details={"suffix": source_path.suffix.lower()},
            )
        command = [
            self.config.ffprobe_path,
            "-v",
            "error",
            *_local_protocol_arguments(),
            "-show_format",
            "-show_streams",
            "-of",
            "json",
            str(source_path),
        ]
        completed = _run(
            command,
            timeout=self._timeout(
                arguments,
                default=min(60, self.config.max_tool_timeout_seconds),
            ),
        )
        if completed.returncode != 0:
            raise ToolError(
                "FFprobe探测失败",
                details={"returnCode": completed.returncode, "stderr": completed.stderr[-2000:]},
            )
        try:
            probe = json.loads(completed.stdout)
        except json.JSONDecodeError as error:
            raise ToolError("FFprobe返回了无效JSON") from error
        return {"probe": probe, "path": str(source_path), "sha256": sha256_file(source_path)}

    def _run_ffmpeg_render(self, arguments: dict, context: ToolContext) -> dict:
        plan = context.stage_content("edit_plan")
        if not isinstance(plan, dict):
            raise ValidationError("edit_plan必须是JSON对象")
        shots = plan.get("shots")
        if not isinstance(shots, list) or not shots:
            raise ValidationError("edit_plan.shots不能为空")
        if len(shots) > self.config.max_shots:
            raise ValidationError(
                "edit_plan镜头数量超过限制",
                details={"limit": self.config.max_shots},
            )
        output_format = plan.get("format") or {}
        ratio = output_format.get("ratio", "9:16")
        default_width, default_height = _ratio(ratio)
        try:
            width = int(output_format.get("width", context.target.get("width", default_width)))
            height = int(output_format.get("height", context.target.get("height", default_height)))
            fps = float(output_format.get("fps", context.target.get("fps", 25)))
        except (TypeError, ValueError, OverflowError) as error:
            raise ValidationError("edit_plan的分辨率或帧率无效") from error
        target_width = int(context.target.get("width", default_width))
        target_height = int(context.target.get("height", default_height))
        target_fps = float(context.target.get("fps", 25))
        if (
            width < 16
            or height < 16
            or width > 8192
            or height > 8192
            or fps not in (25, 30)
            or width != target_width
            or height != target_height
            or fps != target_fps
        ):
            raise ValidationError("edit_plan的分辨率或帧率无效")

        assets = self._manifest_assets(context)
        input_paths: list[Path] = []
        durations: list[float] = []
        subtitles: list[tuple[float, float, str]] = []
        motions: list[str] = []
        cursor = 0.0
        for index, shot in enumerate(shots, start=1):
            if not isinstance(shot, dict):
                raise ValidationError(f"第{index}个镜头不是对象")
            try:
                duration = float(shot.get("duration", 0))
            except (TypeError, ValueError, OverflowError) as error:
                raise ValidationError(f"第{index}个镜头duration无效") from error
            if not math.isfinite(duration) or duration <= 0:
                raise ValidationError(f"第{index}个镜头缺少有效duration")
            selected = self._resolve_asset(
                context,
                {
                    **shot,
                    "assetId": shot.get("assetId") or shot.get("id"),
                },
                assets,
                path_key="assetPath",
                id_key="assetId",
                allowed_suffixes=IMAGE_SUFFIXES,
                label=f"第{index}个镜头",
            )
            input_paths.append(selected["path"])
            durations.append(duration)
            motion = str(shot.get("motion") or "static").lower()
            if motion not in {"static", "zoom", "push", "zoom_in"}:
                raise ValidationError(f"第{index}个镜头motion无效")
            motions.append(motion)
            subtitle = str(shot.get("subtitle") or "").strip()
            if len(subtitle) > 2000 or "\x00" in subtitle:
                raise ValidationError(f"第{index}个镜头字幕超过限制")
            if subtitle:
                subtitles.append((cursor, cursor + duration, subtitle))
            cursor += duration

        target_duration = float(context.target.get("duration_seconds", 0))
        tolerance = max(0.5, target_duration * 0.02)
        if (
            not math.isfinite(cursor)
            or not math.isfinite(target_duration)
            or target_duration <= 0
            or cursor > 7200
            or abs(cursor - target_duration) > tolerance
        ):
            raise ValidationError(
                "edit_plan镜头总时长必须与项目目标时长一致",
                details={
                    "actualSeconds": cursor,
                    "targetSeconds": target_duration,
                    "toleranceSeconds": tolerance,
                },
            )

        audio_path = None
        if plan.get("audioPath") or plan.get("audioAssetId"):
            audio = self._resolve_asset(
                context,
                {
                    "assetId": plan.get("audioAssetId"),
                    "assetPath": plan.get("audioPath"),
                    "sha256": plan.get("audioSha256"),
                },
                assets,
                path_key="assetPath",
                id_key="assetId",
                allowed_suffixes=AUDIO_SUFFIXES,
                label="背景音频",
            )
            audio_path = audio["path"]

        output_dir = context.project_dir / "outputs"
        output_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        requested_name = safe_filename(
            str(arguments.get("outputName") or "render.mp4"), "render.mp4"
        )
        requested_stem = Path(requested_name).stem or "render"
        output_path = output_dir / f"{requested_stem}_{uuid.uuid4().hex}.mp4"
        temporary_path = output_dir / f".{requested_stem}_{uuid.uuid4().hex}.partial.mp4"
        self._ensure_capacity(context, self.config.max_output_bytes)

        command = [
            self.config.ffmpeg_path,
            "-nostdin",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
        ]
        for path, duration in zip(input_paths, durations):
            command.extend(
                [
                    *_local_protocol_arguments(),
                    "-loop",
                    "1",
                    "-t",
                    f"{duration:.3f}",
                    "-i",
                    str(path),
                ]
            )
        if audio_path:
            command.extend([*_local_protocol_arguments(), "-i", str(audio_path)])

        filters: list[str] = []
        labels: list[str] = []
        for index, (duration, motion) in enumerate(zip(durations, motions)):
            source_label = f"[{index}:v]"
            base = (
                f"{source_label}scale={width}:{height}:force_original_aspect_ratio=decrease,"
                f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,"
                f"setsar=1,fps={fps}"
            )
            if motion in {"zoom", "push", "zoom_in"}:
                base += (
                    f",zoompan=z='min(zoom+0.0007,1.08)':"
                    f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
                    f"d=1:s={width}x{height}:fps={fps}"
                )
            base += f",trim=duration={duration:.3f},setpts=PTS-STARTPTS[v{index}]"
            filters.append(base)
            labels.append(f"[v{index}]")
        filters.append(
            "".join(labels) + f"concat=n={len(labels)}:v=1:a=0[vconcat]"
        )
        final_video_label = "[vconcat]"
        subtitle_path = None
        if subtitles:
            subtitle_path = output_dir / f".render_{uuid.uuid4().hex}.srt"
            lines = []
            for index, (start, end, text) in enumerate(subtitles, start=1):
                lines.extend(
                    [
                        str(index),
                        f"{_seconds_to_srt(start)} --> {_seconds_to_srt(end)}",
                        text,
                        "",
                    ]
                )
            write_bytes_atomic(
                subtitle_path,
                "\n".join(lines).encode("utf-8"),
                max_bytes=min(self.config.max_file_bytes, 4 * 1024 * 1024),
            )
            escaped = str(subtitle_path).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
            filters.append(f"[vconcat]subtitles='{escaped}'[vout]")
            final_video_label = "[vout]"

        command.extend(["-filter_complex", ";".join(filters), "-map", final_video_label])
        if audio_path:
            audio_index = len(input_paths)
            command.extend(
                [
                    "-map",
                    f"{audio_index}:a:0",
                    "-af",
                    f"apad,atrim=duration={cursor:.3f}",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                ]
            )
        command.extend(
            [
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-r",
                str(fps),
                "-t",
                f"{cursor:.3f}",
                "-movflags",
                "+faststart",
                "-fs",
                str(self.config.max_output_bytes),
                str(temporary_path),
            ]
        )
        promoted = False
        try:
            completed = _run(
                command,
                timeout=self._timeout(
                    arguments,
                    default=min(600, self.config.max_tool_timeout_seconds),
                ),
            )
            if completed.returncode != 0 or not temporary_path.exists():
                raise ToolError(
                    "FFmpeg渲染失败",
                    details={
                        "returnCode": completed.returncode,
                        "stderr": completed.stderr[-4000:],
                    },
                )
            output_bytes = temporary_path.stat().st_size
            if output_bytes <= 0 or output_bytes >= self.config.max_output_bytes:
                raise ToolError(
                    "FFmpeg渲染产物达到大小上限",
                    details={"limitBytes": self.config.max_output_bytes},
                )
            os.replace(temporary_path, output_path)
            if os.name != "nt":
                output_path.chmod(0o600)
            promoted = True
            return {
                "outputPath": str(output_path),
                "filename": output_path.name,
                "sha256": sha256_file(output_path),
                "bytes": output_bytes,
                "mediaType": "video/mp4",
                "metadata": {
                    "width": width,
                    "height": height,
                    "fps": fps,
                    "duration": cursor,
                    "audioComposed": bool(audio_path),
                    "subtitlesComposed": bool(subtitles),
                    "motions": motions,
                    "shotCount": len(shots),
                },
            }
        except Exception:
            if promoted:
                output_path.unlink(missing_ok=True)
            raise
        finally:
            temporary_path.unlink(missing_ok=True)
            if subtitle_path is not None:
                subtitle_path.unlink(missing_ok=True)

    def _run_video_quality_check(self, arguments: dict, context: ToolContext) -> dict:
        render = context.stage_content("render", raw_artifact=True)
        if not render:
            raise ValidationError("没有可质检的render产物")
        video_path = context.path_guard.validate_input(render["path"], render.get("sha256"))
        probe_result = self._run_ffprobe_probe(
            {"path": str(video_path), "sha256": render.get("sha256")}, context
        )
        probe = probe_result["probe"]
        streams = probe.get("streams", [])
        video = next((item for item in streams if item.get("codec_type") == "video"), None)
        audio = next((item for item in streams if item.get("codec_type") == "audio"), None)
        target = context.target
        failures: list[str] = []
        warnings: list[str] = []
        metrics: dict[str, Any] = {}
        if not video:
            failures.append("缺少视频流")
        else:
            width = int(video.get("width", 0))
            height = int(video.get("height", 0))
            rate_text = video.get("avg_frame_rate", "0/1")
            try:
                numerator, denominator = (float(value) for value in rate_text.split("/", 1))
                fps = numerator / denominator if denominator else 0
            except (TypeError, ValueError):
                fps = 0
            metrics.update({"width": width, "height": height, "fps": fps})
            if width != int(target["width"]) or height != int(target["height"]):
                failures.append("分辨率与需求不一致")
            if abs(fps - float(target["fps"])) > 0.1:
                failures.append("帧率误差超过0.1")
            if video.get("codec_name") != "h264":
                failures.append("视频编码不是H.264")
            if video.get("pix_fmt") != "yuv420p":
                failures.append("视频像素格式不是yuv420p")
        duration = float(probe.get("format", {}).get("duration", 0) or 0)
        metrics["duration"] = duration
        expected_duration = float(target["duration_seconds"])
        duration_tolerance = max(0.5, expected_duration * 0.02)
        if abs(duration - expected_duration) > duration_tolerance:
            failures.append("时长误差超过允许范围")
        if target.get("audio_required") and not audio:
            failures.append("需求指定音频，但成片没有音频流")
        if audio and audio.get("codec_name") != "aac":
            failures.append("音频编码不是AAC")
        render_meta = render.get("metadata") or {}
        if target.get("subtitles_required") and not render_meta.get("subtitlesComposed"):
            failures.append("需求指定字幕，但渲染记录显示未合成字幕")

        detect_filters = ["blackdetect=d=0.2:pix_th=0.10", "freezedetect=n=-60dB:d=1"]
        if audio:
            detect_filters.append("silencedetect=n=-50dB:d=3")
        detect = _run(
            [
                self.config.ffmpeg_path,
                "-nostdin",
                "-hide_banner",
                "-nostats",
                *_local_protocol_arguments(),
                "-i",
                str(video_path),
                "-vf",
                ",".join(detect_filters[:2]),
                *(["-af", detect_filters[2]] if audio else []),
                "-f",
                "null",
                "-",
            ],
            timeout=min(300, self.config.max_tool_timeout_seconds),
        )
        if detect.returncode != 0:
            failures.append("黑帧、静音或冻结检测执行失败")
        diagnostics = detect.stderr
        black_durations = [float(value) for value in re.findall(r"black_duration:([0-9.]+)", diagnostics)]
        silence_durations = [
            float(value) for value in re.findall(r"silence_duration: ([0-9.]+)", diagnostics)
        ]
        freeze_durations = [
            float(value) for value in re.findall(r"freeze_duration: ([0-9.]+)", diagnostics)
        ]
        interior_black = max(black_durations, default=0.0)
        max_silence = max(silence_durations, default=0.0)
        freeze_total = sum(freeze_durations)
        freeze_ratio = freeze_total / duration if duration > 0 else 0
        metrics.update(
            {
                "maxBlackSeconds": interior_black,
                "maxSilenceSeconds": max_silence,
                "freezeSeconds": freeze_total,
                "freezeRatio": freeze_ratio,
            }
        )
        if interior_black >= 1:
            failures.append("检测到持续1秒以上黑帧")
        elif interior_black >= 0.2:
            warnings.append("检测到持续0.2秒以上黑帧")
        if max_silence >= 5:
            failures.append("检测到持续5秒以上静音")
        elif max_silence >= 3:
            warnings.append("检测到持续3秒以上静音")
        if freeze_ratio > 0.6:
            warnings.append("长时间冻结比例超过60%，存在幻灯片感")
        if target.get("dynamic_motion_promised") and freeze_ratio > 0.8:
            failures.append("承诺动态画面但冻结比例超过80%")

        plan = context.stage_content("edit_plan")
        if isinstance(plan, dict):
            paths = [str(item.get("assetPath")) for item in plan.get("shots", [])]
            duplicates = sorted({path for path in paths if path and paths.count(path) > 1})
            if duplicates:
                warnings.append("镜头表存在重复素材；如为有意复用请在验收中说明")
                metrics["duplicateAssets"] = duplicates

        passed = not failures
        report = {
            "passed": passed,
            "failures": failures,
            "warnings": warnings,
            "metrics": metrics,
            "limitations": ["第一版不执行画面OCR，无法自动确认烧录字幕文字是否完全正确"],
            "sourceSha256": render.get("sha256"),
        }
        output_dir = context.project_dir / "outputs"
        output_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        output_path = output_dir / f"quality-report_{uuid.uuid4().hex}.json"
        encoded = json.dumps(report, ensure_ascii=False, indent=2).encode("utf-8")
        self._ensure_capacity(context, len(encoded))
        digest, output_bytes = write_bytes_atomic(
            output_path,
            encoded,
            max_bytes=self.config.max_file_bytes,
        )
        return {
            **report,
            "outputPath": str(output_path),
            "filename": output_path.name,
            "sha256": digest,
            "bytes": output_bytes,
            "mediaType": "application/json",
            "metadata": {"passed": passed},
        }

    def _run_report_generate(self, arguments: dict, context: ToolContext) -> dict:
        state = context.project_state()
        lines = [
            f"# {state['name']} 制作报告",
            "",
            f"- 项目编号：`{state['id']}`",
            f"- 当前修订：{state['revision']}",
            f"- 状态：{state['status']}",
            f"- 实际费用：{state['cost']['actual']:.2f} {state['cost']['currency']}",
            "",
            "## 阶段",
            "",
            "| 阶段 | 状态 | 当前产物 |",
            "|---|---|---|",
        ]
        for stage in state["stages"]:
            lines.append(
                f"| {stage['name']} (`{stage['id']}`) | {stage['status']} | "
                f"{stage['artifactId'] or '-'} |"
            )
        lines.extend(["", "## 审批记录", ""])
        if state["approvals"]:
            for approval in state["approvals"]:
                lines.append(
                    f"- {approval['createdAt']} `{approval['stageId']}` "
                    f"{approval['decision']}，产物 `{approval['artifactSha256']}`；"
                    f"意见：{approval['comment'] or '无'}"
                )
        else:
            lines.append("- 无")
        lines.extend(["", "## 工具调用", ""])
        for call in state["toolCalls"]:
            lines.append(
                f"- {call['startedAt']} `{call['toolId']}`：{call['status']}，费用0 CNY"
            )
        lines.extend(["", "## 错误", ""])
        if state["errors"]:
            for item in state["errors"]:
                lines.append(
                    f"- {item['createdAt']} `{item['code']}`：{item['message']}"
                )
        else:
            lines.append("- 无")
        lines.extend(["", "## 有效产物", ""])
        for artifact in state["artifacts"]:
            if artifact["valid"]:
                lines.append(
                    f"- `{artifact['stageId']}` {artifact['filename']} "
                    f"SHA-256 `{artifact['sha256']}`"
                )
        output_dir = context.project_dir / "outputs"
        output_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        requested_name = safe_filename(
            str(arguments.get("outputName") or "制作报告.md"), "制作报告.md"
        )
        requested_stem = Path(requested_name).stem or "制作报告"
        output_path = output_dir / f"{requested_stem}_{uuid.uuid4().hex}.md"
        encoded = ("\n".join(lines) + "\n").encode("utf-8")
        self._ensure_capacity(context, len(encoded))
        digest, output_bytes = write_bytes_atomic(
            output_path,
            encoded,
            max_bytes=self.config.max_file_bytes,
        )
        return {
            "outputPath": str(output_path),
            "filename": output_path.name,
            "sha256": digest,
            "bytes": output_bytes,
            "mediaType": "text/markdown",
        }
