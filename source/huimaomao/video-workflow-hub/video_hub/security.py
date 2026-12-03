from __future__ import annotations

import hashlib
import os
import re
import stat
import uuid
from pathlib import Path
from typing import BinaryIO

from .errors import ValidationError


SAFE_NAME = re.compile(r"[^0-9A-Za-z\u4e00-\u9fff._-]+")


def safe_filename(name: str, default: str = "artifact.bin") -> str:
    base = Path(name).name
    cleaned = SAFE_NAME.sub("_", base).strip(" ._")
    return cleaned[:180] or default


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _copy_stream(
    source: BinaryIO,
    destination: BinaryIO,
    *,
    max_bytes: int,
) -> tuple[str, int]:
    digest = hashlib.sha256()
    copied = 0
    while chunk := source.read(1024 * 1024):
        copied += len(chunk)
        if copied > max_bytes:
            raise ValidationError(
                "文件超过大小限制",
                details={"size": copied, "limit": max_bytes},
            )
        destination.write(chunk)
        digest.update(chunk)
    destination.flush()
    os.fsync(destination.fileno())
    return digest.hexdigest(), copied


def copy_file_verified(
    source: Path,
    destination: Path,
    *,
    expected_sha256: str | None,
    max_bytes: int,
) -> tuple[str, int]:
    """Copy one already-scoped file without following a final symlink.

    The source is opened once and hashed while copying, so replacing the path
    after validation cannot switch the bytes that become the project copy.
    """

    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = destination.parent / f".{destination.name}.{uuid.uuid4().hex}.tmp"
    source_flags = os.O_RDONLY | getattr(os, "O_BINARY", 0)
    source_flags |= getattr(os, "O_NOFOLLOW", 0)
    try:
        source_fd = os.open(source, source_flags)
        try:
            source_stat = os.fstat(source_fd)
            if not stat.S_ISREG(source_stat.st_mode):
                raise ValidationError("路径不是常规文件")
            if source_stat.st_size > max_bytes:
                raise ValidationError(
                    "文件超过大小限制",
                    details={"size": source_stat.st_size, "limit": max_bytes},
                )
            with os.fdopen(source_fd, "rb", closefd=False) as source_handle:
                with temporary.open("xb") as destination_handle:
                    digest, copied = _copy_stream(
                        source_handle,
                        destination_handle,
                        max_bytes=max_bytes,
                    )
        finally:
            os.close(source_fd)
        if expected_sha256 and digest.lower() != expected_sha256.lower():
            raise ValidationError(
                "文件哈希不一致",
                details={"expected": expected_sha256.lower(), "actual": digest},
            )
        os.replace(temporary, destination)
        if os.name != "nt":
            destination.chmod(0o600)
        return digest, copied
    finally:
        temporary.unlink(missing_ok=True)


def write_bytes_atomic(destination: Path, value: bytes, *, max_bytes: int) -> tuple[str, int]:
    if len(value) > max_bytes:
        raise ValidationError(
            "产物超过大小限制",
            details={"size": len(value), "limit": max_bytes},
        )
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = destination.parent / f".{destination.name}.{uuid.uuid4().hex}.tmp"
    try:
        with temporary.open("xb") as handle:
            handle.write(value)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, destination)
        if os.name != "nt":
            destination.chmod(0o600)
        return hashlib.sha256(value).hexdigest(), len(value)
    finally:
        temporary.unlink(missing_ok=True)


class PathGuard:
    def __init__(self, roots: list[Path], max_file_bytes: int):
        self.roots = [root.resolve() for root in roots]
        self.max_file_bytes = max_file_bytes

    @staticmethod
    def _is_relative_to(path: Path, root: Path) -> bool:
        try:
            path.relative_to(root)
            return True
        except ValueError:
            return False

    def validate_input(self, raw_path: str | Path, expected_sha256: str | None = None) -> Path:
        candidate = Path(raw_path)
        if not candidate.is_absolute():
            raise ValidationError("文件路径必须是绝对路径")

        # 解析前逐段拒绝符号链接，避免 resolve() 隐藏链接事实。
        current = Path(candidate.anchor)
        for part in candidate.parts[1:]:
            current = current / part
            if current.exists() and current.is_symlink():
                raise ValidationError("不允许使用符号链接", details={"path": str(candidate)})

        resolved = candidate.resolve(strict=True)
        if not any(self._is_relative_to(resolved, root) for root in self.roots):
            raise ValidationError("文件不在允许目录中", details={"path": str(resolved)})
        if not resolved.is_file():
            raise ValidationError("路径不是常规文件", details={"path": str(resolved)})
        stat = resolved.stat()
        if stat.st_size > self.max_file_bytes:
            raise ValidationError(
                "文件超过大小限制",
                details={"size": stat.st_size, "limit": self.max_file_bytes},
            )
        if hasattr(stat, "st_file_attributes") and stat.st_file_attributes & 0x400:
            raise ValidationError("不允许使用重解析点", details={"path": str(resolved)})
        actual = sha256_file(resolved)
        if expected_sha256 and actual.lower() != expected_sha256.lower():
            raise ValidationError(
                "文件哈希不一致",
                details={"expected": expected_sha256.lower(), "actual": actual},
            )
        return resolved

    def validate_output(self, raw_path: str | Path, allowed_root: Path) -> Path:
        root = allowed_root.resolve()
        candidate = Path(raw_path)
        if not candidate.is_absolute():
            candidate = root / candidate
        resolved_parent = candidate.parent.resolve()
        if not self._is_relative_to(resolved_parent, root):
            raise ValidationError("输出路径越过项目目录")
        resolved_parent.mkdir(parents=True, exist_ok=True)
        if candidate.exists() and candidate.is_symlink():
            raise ValidationError("输出路径不能是符号链接")
        return candidate
