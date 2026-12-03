from __future__ import annotations

import datetime as dt
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import contextmanager, redirect_stderr
from dataclasses import replace
from pathlib import Path
from typing import Iterator


SYNC_TOOL_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = SYNC_TOOL_ROOT.parent
CORE_PATH = SYNC_TOOL_ROOT / "项目治理.py"
REGISTRY_PATH = REPO_ROOT / "项目注册表.json"

SPEC = importlib.util.spec_from_file_location("tools_directory_governance_test", CORE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"无法加载项目治理模块：{CORE_PATH}")
core = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = core
SPEC.loader.exec_module(core)


def write_utf8_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        json.dump(payload, stream, ensure_ascii=False, indent=2)
        stream.write("\n")


@contextmanager
def temporary_tools_root() -> Iterator[Path]:
    with tempfile.TemporaryDirectory(
        prefix="提效工具目录治理测试_",
        dir=REPO_ROOT.parent,
    ) as temp_dir:
        yield Path(temp_dir)


def load_actual_registry():
    return core.load_registry(REPO_ROOT)


def with_projects(registry, projects: list):
    original = registry.projects
    replacement = tuple(projects) if isinstance(original, tuple) else list(projects)
    return replace(registry, projects=replacement)


def report_details(report) -> str:
    messages = [*(str(item) for item in report.errors), *(str(item) for item in report.warnings)]
    return "\n".join(messages)


class RegistryLoadingTests(unittest.TestCase):
    def test_load_registry_reads_utf8_chinese_and_arrow_path(self) -> None:
        payload = {
            "schema_version": 1,
            "updated_at": "2026-08-03",
            "projects": [
                {
                    "id": "unity-max-bridge",
                    "path": "Unity → 3ds Max 的桥接工具",
                    "management": "root",
                    "dependencies": [],
                }
            ],
        }

        with temporary_tools_root() as root:
            write_utf8_json(root / "项目注册表.json", payload)
            registry = core.load_registry(root)

        self.assertEqual(len(registry.projects), 1)
        self.assertEqual(registry.projects[0].id, "unity-max-bridge")
        self.assertEqual(registry.projects[0].path, "Unity → 3ds Max 的桥接工具")
        self.assertEqual(registry.projects[0].management, "root")

    def test_actual_registry_has_expected_36_project_boundary(self) -> None:
        if not REGISTRY_PATH.is_file():
            self.skipTest(f"实际注册表尚未落地：{REGISTRY_PATH}")

        raw = REGISTRY_PATH.read_bytes()
        self.assertFalse(raw.startswith(b"\xef\xbb\xbf"), "注册表应为 UTF-8 无 BOM")
        raw.decode("utf-8")

        registry = load_actual_registry()
        projects = list(registry.projects)
        ids = [project.id for project in projects]
        paths = [project.path for project in projects]
        management = [project.management for project in projects]

        self.assertEqual(len(projects), 36)
        self.assertEqual(management.count("submodule"), 31)
        self.assertEqual(management.count("root"), 5)
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(paths), len(set(paths)))
        self.assertIn("Unity → 3ds Max 的桥接工具", paths)

        report = core.validate_governance(REPO_ROOT, registry)
        self.assertTrue(report.ok, report_details(report))
        self.assertFalse(report.errors)

    def test_evidence_backed_versions_belong_to_the_correct_projects(self) -> None:
        registry = load_actual_registry()
        versions = {project.id: project.version for project in registry.projects}

        expected = {
            "image_object_size_estimator": "v1.2.0",
            "max_3ds_mcp_tool": "1.0.5",
            "scene_composition_auditor": "v3.0",
            "unity_to_3dsmax_bridge": "1.2.3",
            "max_optimize_triangles_tool": "1.0.0",
            "dingtalk_weekly_report_writer": "0.1.0",
            "substance_painter_community_mcp": None,
            "unity_scene_performance_auditor": None,
        }

        self.assertEqual(
            {project_id: versions[project_id] for project_id in expected},
            expected,
        )


class HandoffPolicyTests(unittest.TestCase):
    TASK_DATE = dt.date(2026, 8, 20)
    PROJECT_NAME = "治理测试项目"
    PROJECT_ID = "governance_test_project"

    def _validate_handoff(self, section_heading: str, item_count: int, *, with_archive: bool = False):
        date_suffix = self.TASK_DATE.strftime("%Y%m%d")
        project_path = self.PROJECT_NAME
        handoff_name = f"{self.PROJECT_NAME}_详细交接说明_{date_suffix}.md"
        payload = {
            "schema_version": 1,
            "updated_at": self.TASK_DATE.isoformat(),
            "projects": [
                {
                    "id": self.PROJECT_ID,
                    "name": self.PROJECT_NAME,
                    "path": project_path,
                    "management": "root",
                    "handoff": f"{project_path}/{handoff_name}",
                    "handoff_kind": "formal",
                    "updated_at": self.TASK_DATE.isoformat(),
                    "dependencies": [],
                }
            ],
        }
        items = "\n".join(f"{index}. 2026-08-{21 - index:02d}：治理记录 {index}。" for index in range(1, item_count + 1))
        handoff = f"# {handoff_name.removesuffix('.md')}\n\n## 项目总则\n\n- 治理测试。\n\n## {section_heading}\n\n{items}\n"

        with temporary_tools_root() as root:
            write_utf8_json(root / "项目注册表.json", payload)
            project_root = root / project_path
            project_root.mkdir(parents=True)
            (project_root / handoff_name).write_text(handoff, encoding="utf-8", newline="\n")
            if with_archive:
                archive = project_root / "docs" / "audit" / f"{self.PROJECT_NAME}_详细交接说明_20260819.md"
                archive.parent.mkdir(parents=True)
                archive.write_text(handoff, encoding="utf-8", newline="\n")
            registry = core.load_registry(root)
            return core.validate_governance(
                root,
                registry,
                handoff_policy="changed",
                changed_project_ids=(self.PROJECT_ID,),
                today=self.TASK_DATE,
            )

    def test_changed_handoff_rejects_obsolete_five_item_section(self) -> None:
        report = self._validate_handoff("最近五条更新日志", 5)

        self.assertIn("changed-handoff-content", {issue.code for issue in report.errors})
        self.assertIn("最近十条倒序更新摘要", report_details(report))

    def test_changed_handoff_accepts_ten_item_summary(self) -> None:
        report = self._validate_handoff("最近十条倒序更新摘要", 10)

        self.assertTrue(report.ok, report_details(report))

    def test_archived_dated_handoff_does_not_count_as_duplicate_current_handoff(self) -> None:
        report = self._validate_handoff("最近十条倒序更新摘要", 10, with_archive=True)

        self.assertNotIn("handoff-duplicate", {issue.code for issue in report.errors})


class GovernanceValidationTests(unittest.TestCase):
    def setUp(self) -> None:
        if not REGISTRY_PATH.is_file():
            self.skipTest(f"实际注册表尚未落地：{REGISTRY_PATH}")
        self.registry = load_actual_registry()
        self.projects = list(self.registry.projects)
        baseline = core.validate_governance(REPO_ROOT, self.registry)
        self.assertTrue(baseline.ok, report_details(baseline))

    def test_duplicate_project_id_is_an_error(self) -> None:
        mutated = list(self.projects)
        mutated[1] = replace(mutated[1], id=mutated[0].id)

        report = core.validate_governance(REPO_ROOT, with_projects(self.registry, mutated))

        self.assertFalse(report.ok)
        self.assertGreater(len(report.errors), 0)

    def test_duplicate_project_path_is_an_error(self) -> None:
        mutated = list(self.projects)
        mutated[1] = replace(mutated[1], path=mutated[0].path)

        report = core.validate_governance(REPO_ROOT, with_projects(self.registry, mutated))

        self.assertFalse(report.ok)
        self.assertGreater(len(report.errors), 0)

    def test_unknown_dependency_is_an_error(self) -> None:
        mutated = list(self.projects)
        project = mutated[0]
        missing_id = "missing-project-for-governance-test"
        dependencies = tuple(project.dependencies)
        mutated[0] = replace(project, dependencies=(*dependencies, missing_id))

        report = core.validate_governance(REPO_ROOT, with_projects(self.registry, mutated))

        self.assertFalse(report.ok)
        self.assertGreater(len(report.errors), 0)

    def test_submodule_path_with_spaces_and_arrow_is_not_truncated(self) -> None:
        arrow_path = "Unity → 3ds Max 的桥接工具"
        payload = {
            "schema_version": 1,
            "updated_at": "2026-08-03",
            "projects": [
                {
                    "id": "unity-max-bridge",
                    "path": arrow_path,
                    "management": "submodule",
                    "dependencies": [],
                }
            ],
        }
        gitmodules = (
            f'[submodule "{arrow_path}"]\n'
            f"\tpath = {arrow_path}\n"
            "\turl = https://github.com/example/unity-max-bridge.git\n"
        )

        with temporary_tools_root() as root:
            write_utf8_json(root / "项目注册表.json", payload)
            (root / arrow_path).mkdir(parents=True)
            (root / ".gitmodules").write_text(gitmodules, encoding="utf-8", newline="\n")
            registry = core.load_registry(root)
            report = core.validate_governance(root, registry)

        self.assertEqual(registry.projects[0].path, arrow_path)
        self.assertTrue(report.ok, report_details(report))
        self.assertFalse(report.errors)

    def test_changed_paths_map_to_exact_registered_project(self) -> None:
        changed = (
            "提效工具目录同步器/项目治理.py",
            "README.md",
        )

        project_ids = core.project_ids_for_changed_paths(self.registry, changed)

        self.assertEqual(project_ids, ("efficiency_tools_syncer",))

    def test_plugin_contract_change_maps_to_governance_owner(self) -> None:
        project_ids = core.project_ids_for_changed_paths(
            self.registry,
            ("插件组合配置.json",),
        )

        self.assertEqual(project_ids, ("efficiency_tools_syncer",))

    def test_changed_legacy_project_is_required_to_migrate_without_global_warning_noise(self) -> None:
        legacy = next(project for project in self.projects if project.handoff_kind == "legacy")

        audit = core.check_governance(
            REPO_ROOT,
            scope="changed",
            changed_paths=(f"{legacy.path}/README.md",),
            today=dt.date(2026, 8, 4),
            check_generated=False,
        )

        error_codes = {issue.code for issue in audit.report.errors}
        self.assertIn("changed-handoff-kind", error_codes)
        self.assertFalse(any(issue.code == "handoff-migration" for issue in audit.report.warnings))

    def test_all_scope_collapses_historical_handoff_debt_to_one_summary(self) -> None:
        audit = core.check_governance(
            REPO_ROOT,
            scope="all",
            changed_paths=(),
            check_generated=False,
        )

        debt_warnings = [issue for issue in audit.report.warnings if issue.code == "handoff-debt-summary"]
        self.assertTrue(audit.report.ok, report_details(audit.report))
        self.assertEqual(len(debt_warnings), 1)
        self.assertFalse(any(issue.code in {"handoff-migration", "handoff-content"} for issue in audit.report.warnings))

    def test_changed_formal_project_passes_when_registry_and_handoff_use_task_date(self) -> None:
        task_date = dt.date.fromisoformat(load_actual_registry().updated_at)
        audit = core.check_governance(
            REPO_ROOT,
            scope="changed",
            changed_paths=("提效工具目录同步器/项目治理.py",),
            today=task_date,
            check_generated=False,
        )

        self.assertTrue(audit.report.ok, report_details(audit.report))
        self.assertEqual(audit.project_ids, ("efficiency_tools_syncer",))


class PluginIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        if not REGISTRY_PATH.is_file():
            self.skipTest(f"实际注册表尚未落地：{REGISTRY_PATH}")
        self.registry = load_actual_registry()
        self.config = core.load_plugin_integration(REPO_ROOT)

    def test_actual_profiles_runtimes_and_source_authorities_are_valid(self) -> None:
        report = core.validate_plugin_integration(REPO_ROOT, self.registry, self.config)

        self.assertTrue(report.ok, report_details(report))
        self.assertEqual(len(self.config.profiles), 4)
        self.assertEqual(len(self.config.external_runtimes), 1)
        self.assertEqual(len(self.config.source_authorities), 4)
        self.assertEqual(
            {profile.channel for profile in self.config.profiles},
            {"recommended", "preview", "experimental"},
        )

    def test_source_authorities_separate_source_copies_from_runtime_dependencies(self) -> None:
        self.assertEqual(self.config.schema_version, 2)
        authorities = {authority.capability_id: authority for authority in self.config.source_authorities}
        asset_profile = next(profile for profile in self.config.profiles if profile.id == "asset_generation_pipeline")

        self.assertNotIn("unity_auto_material_texture", asset_profile.required_projects)
        self.assertNotIn("unity_auto_material_texture", asset_profile.optional_projects)
        self.assertEqual(authorities["unity_auto_material_editor"].relation_type, "source_copy")
        self.assertEqual(
            authorities["unity_auto_material_editor"].copy_holder_project_ids,
            ("unity_to_3dsmax_bridge",),
        )
        self.assertEqual(
            authorities["unity_texture_remap_editor"].copy_holder_project_ids,
            ("intelligent_mesh_asset_pipeline",),
        )

    def test_profile_dependency_closure_is_enforced(self) -> None:
        profiles = list(self.config.profiles)
        index = next(i for i, profile in enumerate(profiles) if profile.id == "asset_generation_pipeline")
        profile = profiles[index]
        profiles[index] = replace(
            profile,
            required_projects=tuple(value for value in profile.required_projects if value != "blender_backend_base"),
        )
        mutated = replace(self.config, profiles=tuple(profiles))

        report = core.validate_plugin_integration(REPO_ROOT, self.registry, mutated)

        self.assertIn("plugin-profile-dependency", {issue.code for issue in report.errors})

    def test_recommended_profile_rejects_blocked_project(self) -> None:
        profiles = list(self.config.profiles)
        index = next(i for i, profile in enumerate(profiles) if profile.channel == "recommended")
        profile = profiles[index]
        profiles[index] = replace(
            profile,
            optional_projects=(*profile.optional_projects, "max_texture_remap_tool"),
        )
        mutated = replace(self.config, profiles=tuple(profiles))

        report = core.validate_plugin_integration(REPO_ROOT, self.registry, mutated)

        self.assertIn("plugin-profile-readiness", {issue.code for issue in report.errors})

    def test_external_runtime_requires_registered_manager(self) -> None:
        runtimes = list(self.config.external_runtimes)
        runtimes[0] = replace(runtimes[0], managed_by_project_id="missing_project")
        mutated = replace(self.config, external_runtimes=tuple(runtimes))

        report = core.validate_plugin_integration(REPO_ROOT, self.registry, mutated)

        self.assertIn("plugin-runtime-manager", {issue.code for issue in report.errors})


class GeneratedDocumentTests(unittest.TestCase):
    def test_remote_status_does_not_embed_self_referential_root_head(self) -> None:
        registry = load_actual_registry()
        head = core._repo_state(REPO_ROOT).head

        remote_status = core._render_remote_status(REPO_ROOT, registry)

        self.assertTrue(head)
        self.assertNotIn(f"- 当前提交：`{head}`", remote_status)
        self.assertIn("以 Git 当前 HEAD 为准", remote_status)

    def test_replace_generated_block_replaces_only_target_and_is_idempotent(self) -> None:
        source = "# 治理文档\n\n保留前文\n\n保留后文\n"
        with_first = core.replace_generated_block(source, "项目表", "第一版内容")
        with_two_blocks = core.replace_generated_block(with_first, "状态表", "状态内容")

        replaced = core.replace_generated_block(with_two_blocks, "项目表", "第二版内容")
        repeated = core.replace_generated_block(replaced, "项目表", "第二版内容")

        self.assertIn("保留前文", replaced)
        self.assertIn("保留后文", replaced)
        self.assertIn("第二版内容", replaced)
        self.assertIn("状态内容", replaced)
        self.assertNotIn("第一版内容", replaced)
        self.assertEqual(repeated, replaced)

    def test_generate_documents_write_false_does_not_change_files(self) -> None:
        if not REGISTRY_PATH.is_file():
            self.skipTest(f"实际注册表尚未落地：{REGISTRY_PATH}")
        registry = load_actual_registry()
        seed_names = (
            ".gitmodules",
            "AGENTS.md",
            "README.md",
            "index.html",
            "工具项目清单.md",
            "远端状态清单.md",
            "项目注册表.json",
            "插件组合配置.json",
        )

        with temporary_tools_root() as root:
            for name in seed_names:
                source = REPO_ROOT / name
                if source.is_file():
                    destination = root / name
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    destination.write_bytes(source.read_bytes())
            for project in registry.projects:
                (root / project.path).mkdir(parents=True, exist_ok=True)

            before = {
                path.relative_to(root).as_posix(): path.read_bytes()
                for path in root.rglob("*")
                if path.is_file()
            }
            generated = core.generate_documents(root, registry, write=False)
            after = {
                path.relative_to(root).as_posix(): path.read_bytes()
                for path in root.rglob("*")
                if path.is_file()
            }

        self.assertEqual(after, before)
        self.assertIsInstance(generated, dict)
        self.assertTrue(generated)
        self.assertIn("插件组合清单.md", generated)
        self.assertIn("场景美术基础包", generated["插件组合清单.md"])
        self.assertIn("运行项目治理模块 generate", generated["index.html"])
        self.assertNotIn("运行同步器 generate", generated["index.html"])
        for relative_path, text in generated.items():
            self.assertIsInstance(relative_path, str)
            self.assertFalse(Path(relative_path).is_absolute())
            self.assertIsInstance(text, str)
            text.encode("utf-8")

    def test_plugin_catalog_uses_portable_columns_without_html_breaks(self) -> None:
        if not REGISTRY_PATH.is_file():
            self.skipTest(f"实际注册表尚未落地：{REGISTRY_PATH}")
        registry = load_actual_registry()

        catalog = core.generate_documents(REPO_ROOT, registry, write=False)["插件组合清单.md"]

        self.assertNotIn("<br>", catalog)
        self.assertIn("| Profile | Profile ID |", catalog)
        self.assertIn("| 运行时 | 运行时 ID |", catalog)
        self.assertIn("| 能力 | 能力 ID |", catalog)
        self.assertIn("副本持有项目", catalog)
        self.assertIn("源码副本", catalog)


class GovernanceCliTests(unittest.TestCase):
    def test_public_cli_exposes_check_and_generate_but_not_publish(self) -> None:
        self.assertEqual(core.parse_args(["check", "--changed"]).scope, "changed")
        self.assertEqual(core.parse_args(["check", "--all"]).scope, "all")
        self.assertEqual(core.parse_args(["generate"]).command, "generate")
        with redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                core.parse_args(["publish"])


if __name__ == "__main__":
    unittest.main()
