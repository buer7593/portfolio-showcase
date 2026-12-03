"""Frozen executable entry point; normal launch never installs automatically."""
import argparse
import ctypes
import json
from pathlib import Path
import sys

from runtime_paths import locate, resource


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path)
    parser.add_argument("--smoke-output", type=Path)
    parser.add_argument("--self-test-output", type=Path)
    args = parser.parse_args()
    if args.root is None and not (args.smoke_output or args.self_test_output):
        from PySide6.QtCore import QSettings
        from catalog_updates import normalize_library
        saved = QSettings('XiaoFeng', 'Toolbox').value('catalog/root', '', type=str)
        if saved:
            try:
                args.root = normalize_library(saved)
            except (OSError, ValueError):
                pass  # Adjacent/embedded catalog remains available offline.
    try:
        max_root, project = locate(args.root)
    except ValueError:
        if args.smoke_output or args.self_test_output:
            raise
        from PySide6.QtWidgets import QApplication, QFileDialog
        app = QApplication.instance() or QApplication(sys.argv[:1])
        selected = QFileDialog.getExistingDirectory(None, "选择包含插件项目的 Max 目录")
        if not selected:
            return 0
        max_root, project = locate(selected)
    if args.self_test_output:
        from package_check import run
        run(max_root, args.self_test_output)
        return 0
    if sys.platform == "win32":
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("XiaoFeng.Toolbox.2")
    from PySide6.QtGui import QIcon
    from PySide6.QtWidgets import QApplication
    app = QApplication.instance() or QApplication(sys.argv[:1])
    app.setWindowIcon(QIcon(str(resource("assets/app.ico"))))
    from qt_ui import main as launch
    return launch(max_root, project, smoke_output=args.smoke_output)


if __name__ == "__main__":
    try:
        sys.exit(main() or 0)
    except Exception as error:
        # Automation failures must return, never leave a modal dialog blocking the build.
        outputs = [sys.argv[i + 1] for i, v in enumerate(sys.argv[:-1]) if v in ("--smoke-output", "--self-test-output")]
        for output in outputs:
            path = Path(output)
            path.parent.mkdir(parents=True, exist_ok=True)
            import traceback
            path.write_text(json.dumps({"error": str(error) or type(error).__name__, "traceback": traceback.format_exc(), "frozen": getattr(sys, "frozen", False)}, ensure_ascii=False, indent=2), encoding="utf-8")
        if not outputs and sys.platform == "win32":
            ctypes.windll.user32.MessageBoxW(None, "小风工具箱未能启动：\n" + str(error), "小风工具箱", 0x10)
        sys.exit(1)
