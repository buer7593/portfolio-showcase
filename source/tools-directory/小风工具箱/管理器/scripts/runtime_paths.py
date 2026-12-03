"""Use an explicit/adjacent development catalog, or the verified embedded release."""
from pathlib import Path
import sys


def locate(max_root=None, executable=None, frozen=None):
    frozen = getattr(sys, "frozen", False) if frozen is None else frozen
    anchor = Path(executable or sys.executable).resolve().parent if frozen else Path(__file__).resolve().parents[1]
    project = anchor / "管理器" if (anchor / "管理器").is_dir() else anchor
    if max_root is not None:
        root = Path(max_root).resolve()
        if not root.is_dir():
            raise ValueError("插件目录不存在：" + str(root))
        return root, project
    for candidate in (anchor / "Max", anchor.parent / "Max", anchor, anchor.parent, anchor.parent.parent):
        if not candidate.is_dir():
            continue
        if any(p.is_dir() and (p / "插件安装清单.json").is_file() for p in candidate.iterdir()):
            return candidate, project
    if frozen and hasattr(sys, "_MEIPASS"):
        bundled = resource("bundled_max")
        if bundled.is_dir():
            from bundle_release import validate
            validate(bundled)
            return bundled, bundled / "Max插件统一安装器"
    raise ValueError("未找到插件目录。请将 EXE 放在小风工具箱总目录，或选择包含各插件项目的 Max 目录。")


def resource(relative):
    root = Path(sys._MEIPASS) if getattr(sys, "frozen", False) else Path(__file__).resolve().parents[1]
    return root / relative
