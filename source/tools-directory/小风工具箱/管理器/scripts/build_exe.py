"""Build current Windows EXE; old EXE is archived only after a successful build."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
import argparse
from datetime import datetime
from importlib.metadata import version
from bundle_release import prepare, validate
from host_catalog import prepare as prepare_hosts

PROJECT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--exclude-unpublished", action="append", default=[], help="明确排除尚无清单的开发中项目，并记入发行记录")
    parser.add_argument('--max-source', type=Path, help='使用已冻结且通过完整性校验的Max发行目录，避免并行开发改变构建输入')
    args = parser.parse_args()
    build = PROJECT / ".build"
    build.mkdir(exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    bundle = build / "内置发行" / stamp / "Max"
    source_root = args.max_source.resolve() if args.max_source else PROJECT.parent / 'Max'
    if args.max_source:
        validate(source_root)
    bundle_index = prepare(source_root, bundle, exclude_unpublished=args.exclude_unpublished)
    if args.exclude_unpublished:
        print("未发布、不打包：" + "、".join(args.exclude_unpublished), flush=True)
    hosts = bundle.parent / "Hosts"
    host_index = prepare_hosts(PROJECT.parents[1] / "项目注册表.json", hosts)
    build_env = dict(os.environ, XX_MAX_BUNDLE_ROOT=str(bundle), XX_HOST_BUNDLE_ROOT=str(hosts))
    spec = PROJECT / "桌面安装器.spec"
    subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--distpath", str(build / "候选"),
                    "--workpath", str(build / "工作"), str(spec)], cwd=PROJECT, env=build_env, check=True)
    candidate = build / "候选/小风工具箱.exe"
    if not candidate.is_file():
        raise RuntimeError("未生成 EXE")
    # A different directory receives ONLY the EXE; no --root or neighboring projects.
    portable = build / "单文件验证" / stamp
    portable.mkdir(parents=True)
    isolated_exe = portable / candidate.name
    shutil.copy2(candidate, isolated_exe)
    runtime = portable / "临时运行"
    runtime.mkdir()
    isolated_env = dict(os.environ, TEMP=str(runtime), TMP=str(runtime))
    isolated_env["PATH"] = str(Path(isolated_env["WINDIR"]) / "System32")
    isolated_env.pop("PYTHONHOME", None)
    isolated_env.pop("PYTHONPATH", None)
    isolated_env["PYTHONNOUSERSITE"] = "1"
    isolated_env['QT_QPA_PLATFORM'] = 'offscreen'
    reports = build / '发行验收' / stamp
    reports.mkdir(parents=True)
    report = reports / "打包自检.json"
    subprocess.run([str(isolated_exe), "--self-test-output", str(report)], cwd=portable, env=isolated_env,
                   check=True, timeout=600, creationflags=0x08000000)
    verification = json.loads(report.read_text(encoding="utf-8"))
    if not verification.get("frozen") or verification.get("install_noop_rollback") != "passed":
        raise RuntimeError("EXE 自检未通过")
    if (not verification.get("embedded_catalog") or verification.get("all_plugins_install_noop_rollback") != "passed"
            or set(verification.get("plugin_ids", [])) != set(bundle_index["plugins"])):
        raise RuntimeError("单EXE内置全部插件安装/恢复验证未通过")
    ui_report = reports / "候选界面验收.json"
    if (verification.get("host_projects") != host_index["projects"]
            or len(verification.get("host_exports", [])) != host_index["packages"]
            or verification.get('host_install_noop_rollback') != 'passed'
            or len(verification.get('host_installs', [])) != host_index['packages']):
        raise RuntimeError("单文件内置跨宿主交付验证未通过")
    subprocess.run([str(isolated_exe), "--smoke-output", str(ui_report)],
                   cwd=portable, env=isolated_env, check=True, timeout=180, creationflags=0x08000000)
    ui_verification = json.loads(ui_report.read_text(encoding="utf-8"))
    if ui_verification.get('plugins') != len(bundle_index['plugins']):
        raise RuntimeError('界面报告与本次内置插件数量不一致')
    workflow = ui_verification.get('publication_workflow', {})
    if (not all(workflow.get(k) for k in ('settings_button', 'settings_available', 'publish_available'))
            or workflow.get('poll_interval_ms') != 15000):
        raise RuntimeError('发布与自动更新入口未完整打包')
    if not ui_verification.get('component_navigation_hidden') or len(ui_verification.get('active_external_plugin_ids', [])) != 3:
        raise RuntimeError('在用Max插件分类未正确合并')
    painter_ids = ui_verification.get('category_pages', {}).get('SubstancePainter', {}).get('ids', [])
    if 'substance_painter_community_mcp' not in painter_ids or 'substance_painter_community_mcp' in ui_verification.get('category_pages', {}).get('Unity', {}).get('ids', []):
        raise RuntimeError('Substance Painter实际宿主分类错误')
    if ui_verification.get("error") or not ui_verification.get("screenshot_saved") or not ui_verification.get("frozen"):
        raise RuntimeError("EXE 独立图形启动未通过")
    if (ui_verification.get("library_has_inventory") is not False
            or not ui_verification.get("component_screenshot_saved")
            or not ui_verification.get("component_install_hidden")):
        raise RuntimeError("EXE 插件与外部组件分类验收未通过")
    if any(word in cell for row in ui_verification.get("display_rows", []) for cell in row
           for word in ("旧安装布局", "快照", "原版版本未核实")):
        raise RuntimeError("EXE 列表仍显示维护用标签")
    layout = ui_verification["detail_layout"]
    if layout["horizontal_overflow"] or layout["inner_vertical_overflow"] or layout["content_width"] > layout["viewport_width"]:
        raise RuntimeError("EXE 右侧内容仍然溢出")
    if (ui_verification.get("host_projects") != host_index["projects"] or not ui_verification.get("host_screenshot_saved")
            or not ui_verification.get("host_max_install_hidden")):
        raise RuntimeError("跨宿主目录验收未通过")
    if {name: sorted(row["ids"]) for name, row in ui_verification.get("category_pages", {}).items()} != host_index["categories"]:
        raise RuntimeError("独立分类页面存在遗漏、重复或串类")
    for name, row in ui_verification['category_pages'].items():
        if row.get('typography') != ui_verification.get('typography'):
            raise RuntimeError('分类页面标题字号或字重不一致：' + name)
        unified = row.get('unified', {})
        if (not all(unified.get('controls', {}).get(k) for k in ('preview', 'install', 'history', 'target'))
                or unified.get('right_scroll_overflow', 0) or unified.get('inner_vertical_overflow', 0)):
            raise RuntimeError('分类安装页面验收失败：' + name)
    target = PROJECT.parent / "小风工具箱.exe"
    changed = not target.exists() or target.read_bytes() != candidate.read_bytes()
    staged = build / "待切换.exe"
    if changed:
        shutil.copy2(candidate, staged)
    previous = None
    if target.exists() and changed:
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        archive = PROJECT / "audit/历史版本" / ("EXE_" + stamp)
        archive.mkdir(parents=True, exist_ok=True)
        previous = archive / target.name
        # Rename preserves an already running old window without terminating it.
        target.rename(previous)
    if changed:
        try:
            staged.replace(target)
        except OSError:
            if previous is not None and not target.exists():
                previous.rename(target)
            raise
    record = {"version": "3.2.0", "exe": target.name, "sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
              "bytes": target.stat().st_size, "python": sys.version, "PyInstaller": version("pyinstaller"),
              "PySide6": version("PySide6"), "verification": verification, "ui_verification": ui_verification,
              "bundle": bundle_index, "host_bundle": host_index, "portable_test_exe": str(isolated_exe),
              "max_catalog_source": str(source_root),
              "source_sha256": {p.relative_to(PROJECT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                                for p in sorted((PROJECT / "scripts").glob("*.py")) if p.name not in ("ui.py", "初始化现有插件清单.py", "登记安装器交付.py")}}
    (PROJECT / "docs/EXE构建记录_20261014_3.2.0.json").write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"exe": str(target), "size_mib": round(target.stat().st_size / 1024**2, 1), "sha256": record["sha256"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
