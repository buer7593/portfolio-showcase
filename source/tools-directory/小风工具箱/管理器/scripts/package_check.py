"""Explicit EXE self-test: writes only to a disposable workspace under the report directory."""
from pathlib import Path
import json
import sys
import tempfile
from unittest.mock import patch
import installer_core as core

from catalog import scan_catalog
from installer_core import apply_plan, create_plan, discover, encoded, digest, rollback, statuses


def run(max_root, output):
    output = Path(output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    actual, missing = discover(max_root)
    scratch = output.parent / "临时自检"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as temp:
        root = Path(temp).resolve()
        assert root.is_relative_to(scratch.resolve())
        catalog = root / "插件目录"
        plugin = catalog / "未来插件"
        plugin.mkdir(parents=True)
        (plugin / "test.mcr").write_bytes(b'macroScript Future category:"Test" ()')
        manifest = {"schema_version": 1, "id": "future_test", "name": "未来插件", "version": "1.0.0", "release_revision": 1,
                    "max_versions": ["2022"], "dependencies": [], "toolbar": [],
                    "files": [{"source": "test.mcr", "sha256": digest((plugin / "test.mcr").read_bytes()), "target_root": "macros", "target": "Future.mcr"}]}
        (plugin / "插件安装清单.json").write_bytes(encoded(manifest))
        invalid = catalog / "损坏插件"
        invalid.mkdir()
        (invalid / "插件安装清单.json").write_bytes(b"{")
        plugins, _, issues = scan_catalog(catalog)
        assert set(plugins) == {"future_test"} and len(issues) == 1
        profile = root / "模拟Max"
        result = apply_plan(create_plan(plugins, list(plugins), profile))
        assert statuses(plugins, profile)[0]["status"] == "最新"
        assert apply_plan(create_plan(plugins, list(plugins), profile))["status"] == "unchanged"
        rollback(profile, result["transaction"])
        assert not (profile / "usermacros/Future.mcr").exists()
        # Exercise every real release using fake Max roots, including native targets.
        actual_profile = root / "完整安装/用户目录"
        actual_program = root / "完整安装/程序目录"
        actual_program.mkdir(parents=True)
        (actual_program / "3dsmax.exe").write_bytes(b"isolated test placeholder")
        with patch.object(core, "_max_running", return_value=False):
            plan = create_plan(actual, sorted(actual), actual_profile, max_install=actual_program)
            installed = apply_plan(plan)
            verified = statuses(actual, actual_profile, actual_program, year="2022")
            assert len(verified) == len(actual) and all(x.get("managed") and x.get("detected") for x in verified)
            assert apply_plan(create_plan(actual, sorted(actual), actual_profile, max_install=actual_program))["status"] == "unchanged"
            rollback(actual_profile, installed["transaction"])
            assert all(not Path(x["path"]).exists() for x in plan["changes"] if x["action"] == "write")
        from host_catalog import load, export
        host_rows = load(max_root)
        host_exports = []
        for row in host_rows:
            if row.get("files"):
                export(row, root / (row["id"] + ".zip"))
                host_exports.append(row["id"])
        import integration_core as hosts
        host_installs = []
        # Each plugin gets a fresh target: unrelated tools can own incompatible
        # copies of shared code and must not be silently merged into one project.
        for row in host_rows:
            if not row.get('install', {}).get('files'):
                continue
            kind = row['install']['kind']
            target = root / '跨宿主安装' / row['id']
            if kind == 'unity':
                (target / 'Assets').mkdir(parents=True)
                (target / 'ProjectSettings').mkdir()
                (target / 'ProjectSettings/ProjectVersion.txt').write_text('m_EditorVersion: 2022.3.0f1', encoding='utf-8')
                (target / 'Packages').mkdir()
                (target / 'Packages/manifest.json').write_text(json.dumps({'dependencies': {'com.coplaydev.unity-mcp': '1.0.0'}}), encoding='utf-8')
            plan = hosts.create_plan(host_rows, [row['id']], target, kind)
            receipt = hosts.apply_plan(plan)
            state = {s['id']:s for s in hosts.statuses(host_rows, target, kind)}
            assert state[row['id']]['status'] == '已安装', state[row['id']]
            assert hosts.apply_plan(hosts.create_plan(host_rows, [row['id']], target, kind))['status'] == '无需更改'
            hosts.rollback(target, receipt['transaction'])
            assert not any((target / f['target']).exists() for f in row['install']['files'])
            host_installs.append(row['id'])
    result = {"frozen": getattr(sys, "frozen", False), "executable": sys.executable, "max_root": str(max_root),
              "discovered": len(actual), "missing": missing, "future_plugin": "passed", "invalid_release_isolation": "passed", "install_noop_rollback": "passed", "real_max_writes": 0,
              "all_plugins_install_noop_rollback": "passed", "plugin_ids": sorted(actual),
              "embedded_catalog": (Path(max_root) / ".内置插件发行.json").is_file(),
              "host_projects": len(host_rows), "host_exports": host_exports, "host_export_check": "passed",
              "host_installs": host_installs, "host_install_noop_rollback": "passed", "real_host_writes": 0}
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
