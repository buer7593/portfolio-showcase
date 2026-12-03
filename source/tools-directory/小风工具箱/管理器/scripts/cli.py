"""Manifest authoring and unattended explicit install commands."""
import argparse
import json
import os
from pathlib import Path
import sys

from installer_core import MANIFEST, InstallError, apply_plan, create_plan, create_adoption_plan, describe_plan, digest, discover, encoded, read_json, rollback, safe_path, statuses
from hot_reload_status import toolbar_runtime_status
from catalog import scan_catalog, catalog_root
from release_manifest import seal_project


def main():
    parser = argparse.ArgumentParser(description="小风工具箱 · Max 管理命令")
    parser.add_argument("command", choices=["list", "check", "plan", "install", "adopt", "rollback", "init", "seal"])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2] / "Max")
    parser.add_argument("--profile", type=Path, default=Path(os.environ.get("LOCALAPPDATA", ".")) / "Autodesk/3dsMax/2022 - 64bit/CHS")
    parser.add_argument("--year", default="2022")
    parser.add_argument("--max-install", type=Path)
    parser.add_argument("--ids", nargs="+")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--transaction")
    parser.add_argument("--project", type=Path)
    parser.add_argument("--id")
    parser.add_argument("--version", default="1.0.0")
    parser.add_argument("--audit", type=Path, help="人工复核并绑定文件 SHA-256 的旧安装版本报告")
    parser.add_argument("--preview", action="store_true", help="仅预览纳管，不写入记录")
    args = parser.parse_args()
    if args.command in ("init", "seal"):
        if not args.project or catalog_root(args.project.resolve()) != args.root.resolve():
            raise InstallError("--project 必须是 Max 直接子项目或 Max外部插件 内的直接子项目")
        path = safe_path(args.project, MANIFEST)
        if args.command == "init":
            if path.exists() or not args.id or not args.project.is_dir():
                raise InstallError("init 需要已建好的中文项目目录、唯一 --id，且不能覆盖已有清单")
            manifest = {"schema_version": 1, "id": args.id, "name": args.project.name,
                        "version": args.version, "release_revision": 1, "max_versions": ["2022"],
                        "dependencies": ["max_top_toolbar_icon_tool"],
                        "files": [{"source": "scripts/请替换为实际宏.mcr", "sha256": "发布前执行 seal",
                                   "target_root": "macros", "target": "请替换为唯一宏文件.mcr"}],
                        "toolbar": [{"category": "XxTools", "macro": "请替换为实际宏名", "label": args.project.name,
                                     "icon": "请替换为图标.svg"}]}
            path.write_bytes(encoded(manifest))
            result = {"created": str(path), "next": "填写文件映射、宏身份和图标后执行 seal，再执行 check"}
        else:
            result = seal_project(args.project)
    elif args.command == "rollback":
        if not args.transaction:
            raise InstallError("请提供 --transaction")
        result = rollback(args.profile, args.transaction)
    else:
        plugins, missing, issues = scan_catalog(args.root)
        if args.command == "check":
            if args.ids:
                invalid = [pid for pid in args.ids if pid not in plugins]
                if invalid:
                    raise InstallError("指定插件未通过检查：" + "、".join(invalid))
                plugins = {pid: plugins[pid] for pid in args.ids}
            elif any(row.get("kind") != "inventory" for row in issues):
                raise InstallError("\n".join(row["name"] + "：" + row["message"] for row in issues if row.get("kind") != "inventory"))
            if missing and not args.ids:
                raise InstallError("未登记项目：" + "、".join(missing))
            result = {"plugins": len(plugins), "files": sum(len(p["files"]) for p in plugins.values()), "status": "passed"}
        elif args.command == "list":
            result = {"plugins": statuses(plugins, args.profile, args.max_install, args.year), "missing": missing, "issues": issues}
        else:
            if bool(args.all) == bool(args.ids):
                raise InstallError("必须选择 --all 或 --ids，不能同时选择")
            if args.ids and any(pid not in plugins for pid in args.ids):
                raise InstallError("所选插件缺失或发布异常，未执行安装：" + "、".join(pid for pid in args.ids if pid not in plugins))
            if args.all and any(row.get("kind") != "inventory" for row in issues):
                raise InstallError("全量操作包含发布异常；请修复或使用 --ids 选择健康插件")
            if args.all and missing:
                raise InstallError("全部安装前请补齐未登记项目：" + "、".join(missing))
            if args.command == "adopt":
                plan = create_adoption_plan(plugins, list(plugins) if args.all else args.ids, args.profile,
                                           args.year, args.max_install, read_json(args.audit) if args.audit else None)
            else:
                plan = create_plan(plugins, list(plugins) if args.all else args.ids, args.profile, args.year, args.max_install)
            result = describe_plan(plan) if args.command == "plan" or args.preview else apply_plan(plan)
    if args.command in ("list", "install", "rollback", "adopt") and not args.preview:
        result["toolbar_runtime"] = toolbar_runtime_status(args.profile)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (InstallError, OSError, KeyError, UnicodeError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(2)
