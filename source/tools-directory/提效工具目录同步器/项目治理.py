#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""提效工具目录项目注册、治理检查和入口文档生成。"""

from __future__ import annotations

import argparse
import configparser
import datetime as dt
import html
import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable


REGISTRY_FILENAME = "项目注册表.json"
PLUGIN_INTEGRATION_FILENAME = "插件组合配置.json"
PLUGIN_CATALOG_FILENAME = "插件组合清单.md"
GENERATED_FILES = ("README.md", "index.html", "工具项目清单.md", "远端状态清单.md", PLUGIN_CATALOG_FILENAME)
ROOT_GOVERNANCE_OWNER_ID = "efficiency_tools_syncer"
ROOT_GOVERNANCE_SOURCE_FILES = {"AGENTS.md", PLUGIN_INTEGRATION_FILENAME}
LOCAL_MANAGEMENT_DIRS = {
    ".agents",
    ".codex",
    ".git",
    ".learnings",
    ".tools_runtime",
    ".worktrees",
    "worktrees",
}
VALID_MANAGEMENT = {"submodule", "root"}
VALID_LIFECYCLE = {"孵化", "活跃", "维护", "归档"}
VALID_DELIVERY = {"资料", "可构建", "可安装", "已实机验证"}
VALID_ACCEPTANCE = {"未验收", "局部通过", "通过", "阻塞"}
VALID_HANDOFF_KIND = {"formal", "equivalent", "legacy", "missing"}
VALID_PROFILE_HOSTS = {"unity", "max", "windows", "mixed"}
VALID_PROFILE_CHANNELS = {"recommended", "preview", "experimental"}
VALID_AUTHORITY_STATUS = {"authority_selected", "migration_in_progress", "migration_complete"}
VALID_AUTHORITY_RELATION_TYPES = {"source_copy"}
VALID_RUNTIME_KINDS = {"local_http_service", "desktop_application", "command_line"}
VALID_RUNTIME_STATUS = {"declared", "verified", "blocked"}
MOJIBAKE_MARKERS = ("\ufffd", "锟斤拷", "浣犲ソ")
HANDOFF_RECENT_HEADING = "最近十条倒序更新摘要"
HANDOFF_RECENT_ITEM_COUNT = 10
HANDOFF_AUDIT_DIR_NAMES = {"audit", "审计归档"}


class GovernanceError(RuntimeError):
    """治理数据无法读取或生成时抛出。"""


@dataclass(frozen=True)
class ProjectRecord:
    id: str
    name: str
    path: str
    category: str
    type: str
    management: str
    lifecycle: str
    delivery_stage: str
    acceptance: str
    version: str | None
    status_summary: str
    description: str
    entry: str
    deliverables: tuple[str, ...]
    handoff: str
    handoff_kind: str
    dependencies: tuple[str, ...]
    updated_at: str
    verified_at: str | None
    verification_environment: str
    verification_evidence: str
    featured: bool
    featured_rank: int | None
    local_only: bool
    next_action: str
    source_remote: str = ""
    source_policy: str = ""

    @classmethod
    def from_mapping(cls, value: dict[str, Any]) -> "ProjectRecord":
        def text(key: str) -> str:
            item = value.get(key, "")
            return "" if item is None else str(item).strip()

        version_value = value.get("version")
        verified_value = value.get("verified_at")
        rank_value = value.get("featured_rank")
        try:
            rank = int(rank_value) if rank_value is not None else None
        except (TypeError, ValueError):
            rank = None
        return cls(
            id=text("id"),
            name=text("name") or text("path"),
            path=text("path"),
            category=text("category"),
            type=text("type"),
            management=text("management"),
            lifecycle=text("lifecycle"),
            delivery_stage=text("delivery_stage"),
            acceptance=text("acceptance"),
            version=None if version_value in (None, "") else str(version_value).strip(),
            status_summary=text("status_summary"),
            description=text("description"),
            entry=_normalise_relative(text("entry")),
            deliverables=tuple(_normalise_relative(str(item)) for item in value.get("deliverables", []) if str(item).strip()),
            handoff=_normalise_relative(text("handoff")),
            handoff_kind=text("handoff_kind"),
            dependencies=tuple(str(item).strip() for item in value.get("dependencies", []) if str(item).strip()),
            updated_at=text("updated_at"),
            verified_at=None if verified_value in (None, "") else str(verified_value).strip(),
            verification_environment=text("verification_environment"),
            verification_evidence=text("verification_evidence"),
            featured=bool(value.get("featured", False)),
            featured_rank=rank,
            local_only=bool(value.get("local_only", False)),
            next_action=text("next_action"),
            source_remote=text("source_remote"),
            source_policy=text("source_policy"),
        )


@dataclass(frozen=True)
class Registry:
    schema_version: int
    updated_at: str
    projects: tuple[ProjectRecord, ...]

    @property
    def by_id(self) -> dict[str, ProjectRecord]:
        return {project.id: project for project in self.projects}

    @property
    def by_path(self) -> dict[str, ProjectRecord]:
        return {project.path: project for project in self.projects}


@dataclass(frozen=True)
class PluginProfile:
    id: str
    name: str
    host: str
    channel: str
    description: str
    required_projects: tuple[str, ...]
    optional_projects: tuple[str, ...]
    notes: str


@dataclass(frozen=True)
class SourceAuthority:
    capability_id: str
    name: str
    owner_project_id: str
    relation_type: str
    copy_holder_project_ids: tuple[str, ...]
    status: str
    migration_stage: int
    target_interface: str
    evidence_paths: tuple[str, ...]
    resolution: str


@dataclass(frozen=True)
class ExternalRuntime:
    id: str
    name: str
    kind: str
    endpoint: str
    required: bool
    managed_by_project_id: str
    consumer_project_ids: tuple[str, ...]
    status: str
    evidence_paths: tuple[str, ...]
    notes: str


@dataclass(frozen=True)
class PluginIntegrationConfig:
    schema_version: int
    updated_at: str
    profiles: tuple[PluginProfile, ...]
    external_runtimes: tuple[ExternalRuntime, ...]
    source_authorities: tuple[SourceAuthority, ...]


@dataclass(frozen=True)
class GovernanceIssue:
    severity: str
    code: str
    message: str
    project: str = ""

    def __str__(self) -> str:
        prefix = f"[{self.project}] " if self.project else ""
        return f"{self.code}: {prefix}{self.message}"


@dataclass
class GovernanceReport:
    issues: list[GovernanceIssue] = field(default_factory=list)

    @property
    def errors(self) -> list[GovernanceIssue]:
        return [issue for issue in self.issues if issue.severity == "error"]

    @property
    def warnings(self) -> list[GovernanceIssue]:
        return [issue for issue in self.issues if issue.severity == "warning"]

    @property
    def ok(self) -> bool:
        return not self.errors

    def error(self, code: str, message: str, project: str = "") -> None:
        self.issues.append(GovernanceIssue("error", code, message, project))

    def warning(self, code: str, message: str, project: str = "") -> None:
        self.issues.append(GovernanceIssue("warning", code, message, project))


@dataclass(frozen=True)
class GovernanceAudit:
    scope: str
    changed_paths: tuple[str, ...]
    project_ids: tuple[str, ...]
    report: GovernanceReport
    generated_drift: tuple[str, ...]


@dataclass(frozen=True)
class SubmoduleRecord:
    name: str
    path: str
    url: str


@dataclass(frozen=True)
class RepoState:
    branch: str
    upstream: str
    head: str
    dirty: int


def _normalise_relative(value: str) -> str:
    return value.replace("\\", "/").strip().strip("/") if value else ""


def _read_utf8(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise GovernanceError(f"文件不是有效 UTF-8：{path}") from exc


def _write_utf8(path: Path, text: str) -> None:
    normalised = text.replace("\r\n", "\n").replace("\r", "\n")
    if not normalised.endswith("\n"):
        normalised += "\n"
    path.write_text(normalised, encoding="utf-8", newline="\n")


def load_registry(root: Path) -> Registry:
    path = root / REGISTRY_FILENAME
    if not path.is_file():
        raise GovernanceError(f"缺少项目注册表：{path}")
    try:
        payload = json.loads(_read_utf8(path))
    except json.JSONDecodeError as exc:
        raise GovernanceError(f"项目注册表 JSON 无效：{exc}") from exc
    if not isinstance(payload, dict):
        raise GovernanceError("项目注册表顶层必须是 JSON 对象。")
    raw_projects = payload.get("projects")
    if not isinstance(raw_projects, list):
        raise GovernanceError("项目注册表 projects 必须是数组。")
    try:
        schema_version = int(payload.get("schema_version", 0))
    except (TypeError, ValueError) as exc:
        raise GovernanceError("项目注册表 schema_version 必须是整数。") from exc
    projects = tuple(ProjectRecord.from_mapping(item) for item in raw_projects if isinstance(item, dict))
    if len(projects) != len(raw_projects):
        raise GovernanceError("项目注册表 projects 中只能包含 JSON 对象。")
    return Registry(schema_version, str(payload.get("updated_at", "")).strip(), projects)


def load_plugin_integration(root: Path) -> PluginIntegrationConfig:
    path = root / PLUGIN_INTEGRATION_FILENAME
    if not path.is_file():
        raise GovernanceError(f"缺少插件组合配置：{path}")
    try:
        payload = json.loads(_read_utf8(path))
    except json.JSONDecodeError as exc:
        raise GovernanceError(f"插件组合配置 JSON 无效：{exc}") from exc
    if not isinstance(payload, dict):
        raise GovernanceError("插件组合配置顶层必须是 JSON 对象。")
    raw_profiles = payload.get("profiles")
    raw_runtimes = payload.get("external_runtimes")
    raw_authorities = payload.get("source_authorities")
    if not isinstance(raw_profiles, list) or not isinstance(raw_runtimes, list) or not isinstance(raw_authorities, list):
        raise GovernanceError("插件组合配置 profiles、external_runtimes 和 source_authorities 必须是数组。")
    try:
        schema_version = int(payload.get("schema_version", 0))
    except (TypeError, ValueError) as exc:
        raise GovernanceError("插件组合配置 schema_version 必须是整数。") from exc

    profiles: list[PluginProfile] = []
    for item in raw_profiles:
        if not isinstance(item, dict):
            raise GovernanceError("插件组合配置 profiles 中只能包含 JSON 对象。")
        profiles.append(
            PluginProfile(
                id=str(item.get("id", "")).strip(),
                name=str(item.get("name", "")).strip(),
                host=str(item.get("host", "")).strip(),
                channel=str(item.get("channel", "")).strip(),
                description=str(item.get("description", "")).strip(),
                required_projects=tuple(str(value).strip() for value in item.get("required_projects", []) if str(value).strip()),
                optional_projects=tuple(str(value).strip() for value in item.get("optional_projects", []) if str(value).strip()),
                notes=str(item.get("notes", "")).strip(),
            )
        )

    runtimes: list[ExternalRuntime] = []
    for item in raw_runtimes:
        if not isinstance(item, dict):
            raise GovernanceError("插件组合配置 external_runtimes 中只能包含 JSON 对象。")
        required = item.get("required")
        if not isinstance(required, bool):
            raise GovernanceError("external_runtimes required 必须是布尔值。")
        runtimes.append(
            ExternalRuntime(
                id=str(item.get("id", "")).strip(),
                name=str(item.get("name", "")).strip(),
                kind=str(item.get("kind", "")).strip(),
                endpoint=str(item.get("endpoint", "")).strip(),
                required=required,
                managed_by_project_id=str(item.get("managed_by_project_id", "")).strip(),
                consumer_project_ids=tuple(
                    str(value).strip() for value in item.get("consumer_project_ids", []) if str(value).strip()
                ),
                status=str(item.get("status", "")).strip(),
                evidence_paths=tuple(
                    _normalise_relative(str(value)) for value in item.get("evidence_paths", []) if str(value).strip()
                ),
                notes=str(item.get("notes", "")).strip(),
            )
        )

    authorities: list[SourceAuthority] = []
    for item in raw_authorities:
        if not isinstance(item, dict):
            raise GovernanceError("插件组合配置 source_authorities 中只能包含 JSON 对象。")
        try:
            stage = int(item.get("migration_stage", 0))
        except (TypeError, ValueError) as exc:
            raise GovernanceError("source_authorities migration_stage 必须是整数。") from exc
        authorities.append(
            SourceAuthority(
                capability_id=str(item.get("capability_id", "")).strip(),
                name=str(item.get("name", "")).strip(),
                owner_project_id=str(item.get("owner_project_id", "")).strip(),
                relation_type=str(item.get("relation_type", "")).strip(),
                copy_holder_project_ids=tuple(
                    str(value).strip() for value in item.get("copy_holder_project_ids", []) if str(value).strip()
                ),
                status=str(item.get("status", "")).strip(),
                migration_stage=stage,
                target_interface=str(item.get("target_interface", "")).strip(),
                evidence_paths=tuple(_normalise_relative(str(value)) for value in item.get("evidence_paths", []) if str(value).strip()),
                resolution=str(item.get("resolution", "")).strip(),
            )
        )
    return PluginIntegrationConfig(
        schema_version=schema_version,
        updated_at=str(payload.get("updated_at", "")).strip(),
        profiles=tuple(profiles),
        external_runtimes=tuple(runtimes),
        source_authorities=tuple(authorities),
    )


def parse_gitmodules(root: Path) -> tuple[SubmoduleRecord, ...]:
    path = root / ".gitmodules"
    if not path.is_file():
        return ()
    parser = configparser.ConfigParser(interpolation=None)
    try:
        parser.read_string(_read_utf8(path))
    except configparser.Error as exc:
        raise GovernanceError(f".gitmodules 无法解析：{exc}") from exc
    records: list[SubmoduleRecord] = []
    for section in parser.sections():
        if not section.startswith("submodule "):
            continue
        name = section[len("submodule ") :].strip().strip('"')
        rel = _normalise_relative(parser.get(section, "path", fallback=""))
        url = parser.get(section, "url", fallback="").strip()
        if rel:
            records.append(SubmoduleRecord(name, rel, url))
    return tuple(sorted(records, key=lambda item: item.path.casefold()))


def _top_level_project_paths(root: Path) -> set[str]:
    if not root.is_dir():
        return set()
    return {
        item.name
        for item in root.iterdir()
        if item.is_dir() and item.name not in LOCAL_MANAGEMENT_DIRS and not item.name.startswith(".")
    }


def _valid_date(value: str) -> bool:
    if not value:
        return False
    try:
        dt.date.fromisoformat(value)
        return True
    except ValueError:
        return False


def _is_external(value: str) -> bool:
    return value.startswith(("http://", "https://", "git@", "ssh://"))


def _path_exists(root: Path, value: str) -> bool:
    return bool(value) and (_is_external(value) or (root / Path(value)).exists())


def _handoff_section_items(text: str, heading: str) -> list[str]:
    match = re.search(rf"(?m)^## {re.escape(heading)}\s*$", text)
    if not match:
        return []
    following = text[match.end() :]
    next_heading = re.search(r"(?m)^##\s+", following)
    section = following[: next_heading.start()] if next_heading else following
    return [
        line.strip()
        for line in section.splitlines()
        if re.match(r"^((\d+\.)|[-*])\s+\S", line.strip())
    ]


def validate_plugin_integration(
    root: Path,
    registry: Registry,
    config: PluginIntegrationConfig,
) -> GovernanceReport:
    report = GovernanceReport()
    if config.schema_version != 2:
        report.error("plugin-schema-version", f"仅支持插件组合 schema_version=2，当前为 {config.schema_version}。")
    if not _valid_date(config.updated_at):
        report.error("plugin-config-date", "插件组合 updated_at 必须使用 YYYY-MM-DD。")
    elif config.updated_at != registry.updated_at:
        report.error("plugin-config-drift", f"插件组合日期 {config.updated_at} 与注册表日期 {registry.updated_at} 不一致。")

    known = registry.by_id
    profile_ids: set[str] = set()
    profile_names: set[str] = set()
    for profile in config.profiles:
        label = profile.name or profile.id
        if not profile.id:
            report.error("plugin-profile-id", "存在空 profile id。")
        elif not re.fullmatch(r"[a-z][a-z0-9_]*", profile.id):
            report.error("plugin-profile-id", f"profile id 必须是 ASCII snake_case：{profile.id}")
        elif profile.id in profile_ids:
            report.error("plugin-profile-duplicate", f"profile id 重复：{profile.id}")
        profile_ids.add(profile.id)
        if not profile.name:
            report.error("plugin-profile-name", "profile 必须填写中文名称。", label)
        elif profile.name in profile_names:
            report.error("plugin-profile-name-duplicate", f"profile 名称重复：{profile.name}")
        profile_names.add(profile.name)
        if profile.host not in VALID_PROFILE_HOSTS:
            report.error("plugin-profile-host", f"host 无效：{profile.host}", label)
        if profile.channel not in VALID_PROFILE_CHANNELS:
            report.error("plugin-profile-channel", f"channel 无效：{profile.channel}", label)

        project_ids = (*profile.required_projects, *profile.optional_projects)
        if len(project_ids) != len(set(project_ids)):
            report.error("plugin-profile-project-duplicate", "required/optional 项目存在重复。", label)
        included = set(project_ids)
        for project_id in project_ids:
            project = known.get(project_id)
            if project is None:
                report.error("plugin-profile-project-missing", f"项目 id 不存在：{project_id}", label)
                continue
            missing_dependencies = sorted(set(project.dependencies) - included)
            if missing_dependencies:
                report.error(
                    "plugin-profile-dependency",
                    f"{project.name} 缺少依赖：{'、'.join(missing_dependencies)}",
                    label,
                )
            if profile.channel == "recommended" and (
                project.acceptance in {"未验收", "阻塞"} or project.delivery_stage == "资料"
            ):
                report.error(
                    "plugin-profile-readiness",
                    f"recommended 不能包含 {project.delivery_stage}/{project.acceptance} 项目：{project.name}",
                    label,
                )
            if profile.channel == "preview" and project.acceptance == "阻塞":
                report.error("plugin-profile-readiness", f"preview 不能包含阻塞项目：{project.name}", label)

    runtime_ids: set[str] = set()
    for runtime in config.external_runtimes:
        label = runtime.name or runtime.id
        if not runtime.id:
            report.error("plugin-runtime-id", "存在空 runtime id。")
        elif not re.fullmatch(r"[a-z][a-z0-9_]*", runtime.id):
            report.error("plugin-runtime-id", f"runtime id 必须是 ASCII snake_case：{runtime.id}")
        elif runtime.id in runtime_ids:
            report.error("plugin-runtime-duplicate", f"runtime id 重复：{runtime.id}")
        runtime_ids.add(runtime.id)
        if not runtime.name:
            report.error("plugin-runtime-name", "external runtime 必须填写中文名称。", label)
        if runtime.kind not in VALID_RUNTIME_KINDS:
            report.error("plugin-runtime-kind", f"kind 无效：{runtime.kind}", label)
        if runtime.kind == "local_http_service" and not runtime.endpoint:
            report.error("plugin-runtime-endpoint", "本地 HTTP 服务必须填写 endpoint。", label)
        if runtime.status not in VALID_RUNTIME_STATUS:
            report.error("plugin-runtime-status", f"status 无效：{runtime.status}", label)
        if runtime.managed_by_project_id not in known:
            report.error("plugin-runtime-manager", f"管理项目不存在：{runtime.managed_by_project_id}", label)
        if not runtime.consumer_project_ids:
            report.error("plugin-runtime-consumer", "至少需要一个消费项目。", label)
        elif runtime.managed_by_project_id not in runtime.consumer_project_ids:
            report.error("plugin-runtime-manager", "管理项目必须同时列为消费项目。", label)
        if len(runtime.consumer_project_ids) != len(set(runtime.consumer_project_ids)):
            report.error("plugin-runtime-consumer-duplicate", "消费项目存在重复。", label)
        for consumer in runtime.consumer_project_ids:
            if consumer not in known:
                report.error("plugin-runtime-consumer", f"消费项目不存在：{consumer}", label)
        if len(runtime.evidence_paths) < 2:
            report.error("plugin-runtime-evidence", "至少需要两个运行时契约证据路径。", label)
        for evidence in runtime.evidence_paths:
            if not _path_exists(root, evidence):
                report.error("plugin-runtime-evidence-missing", f"证据路径不存在：{evidence}", label)

    authority_ids: set[str] = set()
    for authority in config.source_authorities:
        label = authority.name or authority.capability_id
        if not authority.capability_id:
            report.error("plugin-authority-id", "存在空 capability_id。")
        elif not re.fullmatch(r"[a-z][a-z0-9_]*", authority.capability_id):
            report.error("plugin-authority-id", f"capability_id 必须是 ASCII snake_case：{authority.capability_id}")
        elif authority.capability_id in authority_ids:
            report.error("plugin-authority-duplicate", f"capability_id 重复：{authority.capability_id}")
        authority_ids.add(authority.capability_id)
        if authority.owner_project_id not in known:
            report.error("plugin-authority-owner", f"权威项目不存在：{authority.owner_project_id}", label)
        if authority.relation_type not in VALID_AUTHORITY_RELATION_TYPES:
            report.error("plugin-authority-relation", f"relation_type 无效：{authority.relation_type}", label)
        if not authority.copy_holder_project_ids:
            report.error("plugin-authority-copy-holder", "至少需要一个副本持有项目。", label)
        if authority.owner_project_id in authority.copy_holder_project_ids:
            report.error("plugin-authority-cycle", "权威项目不能同时列为副本持有项目。", label)
        if len(authority.copy_holder_project_ids) != len(set(authority.copy_holder_project_ids)):
            report.error("plugin-authority-copy-holder-duplicate", "副本持有项目存在重复。", label)
        for copy_holder in authority.copy_holder_project_ids:
            if copy_holder not in known:
                report.error("plugin-authority-copy-holder", f"副本持有项目不存在：{copy_holder}", label)
        if authority.status not in VALID_AUTHORITY_STATUS:
            report.error("plugin-authority-status", f"status 无效：{authority.status}", label)
        if authority.migration_stage not in {1, 2, 3, 4}:
            report.error("plugin-authority-stage", f"migration_stage 无效：{authority.migration_stage}", label)
        if not authority.target_interface:
            report.error("plugin-authority-interface", "必须填写目标 interface。", label)
        if not authority.resolution:
            report.error("plugin-authority-resolution", "必须填写迁移处理方式。", label)
        if len(authority.evidence_paths) < 2:
            report.error("plugin-authority-evidence", "至少需要两个重复/漂移证据路径。", label)
        for evidence in authority.evidence_paths:
            if not _path_exists(root, evidence):
                report.error("plugin-authority-evidence-missing", f"证据路径不存在：{evidence}", label)
    return report


def validate_governance(
    root: Path,
    registry: Registry,
    *,
    handoff_policy: str = "detailed",
    changed_project_ids: Iterable[str] = (),
    today: dt.date | None = None,
) -> GovernanceReport:
    if handoff_policy not in {"detailed", "summary", "changed"}:
        raise ValueError(f"未知交接检查策略：{handoff_policy}")
    report = GovernanceReport()
    changed_ids = set(changed_project_ids)
    today_value = today or dt.date.today()
    today_text = today_value.isoformat()
    today_suffix = today_value.strftime("%Y%m%d")
    handoff_debt_projects: set[str] = set()
    if registry.schema_version != 1:
        report.error("schema-version", f"仅支持 schema_version=1，当前为 {registry.schema_version}。")
    if not _valid_date(registry.updated_at):
        report.error("registry-date", "updated_at 必须使用 YYYY-MM-DD。")
    if changed_ids and registry.updated_at != today_text:
        report.error("changed-registry-date", f"存在本次改动项目时，注册表 updated_at 必须为 {today_text}。")

    ids: dict[str, int] = {}
    paths: dict[str, int] = {}
    names: dict[str, int] = {}
    for project in registry.projects:
        ids[project.id] = ids.get(project.id, 0) + 1
        paths[project.path] = paths.get(project.path, 0) + 1
        names[project.name] = names.get(project.name, 0) + 1
    for label, values in (("id", ids), ("path", paths), ("name", names)):
        for value, count in values.items():
            if not value:
                report.error(f"missing-{label}", f"存在空 {label}。")
            elif count > 1:
                report.error(f"duplicate-{label}", f"{label} 重复：{value}")

    known_ids = set(ids)
    gitmodules = {item.path: item for item in parse_gitmodules(root)}
    registry_submodules = {project.path for project in registry.projects if project.management == "submodule"}
    if set(gitmodules) != registry_submodules:
        missing = sorted(set(gitmodules) - registry_submodules)
        extra = sorted(registry_submodules - set(gitmodules))
        if missing:
            report.error("submodule-unregistered", f".gitmodules 中未登记：{'、'.join(missing)}")
        if extra:
            report.error("submodule-mismatch", f"注册为 submodule 但 .gitmodules 不存在：{'、'.join(extra)}")

    actual_paths = _top_level_project_paths(root)
    registered_paths = {project.path for project in registry.projects if project.path}
    for value in sorted(actual_paths - registered_paths):
        report.error("directory-unregistered", f"顶层目录未登记：{value}")
    for value in sorted(registered_paths - actual_paths):
        report.error("directory-missing", f"登记目录不存在：{value}")

    for project in registry.projects:
        project_label = project.name or project.id or project.path
        is_changed = project.id in changed_ids
        if project.management not in VALID_MANAGEMENT:
            report.error("management", f"management 无效：{project.management}", project_label)
        if project.lifecycle and project.lifecycle not in VALID_LIFECYCLE:
            report.error("lifecycle", f"lifecycle 无效：{project.lifecycle}", project_label)
        if project.delivery_stage and project.delivery_stage not in VALID_DELIVERY:
            report.error("delivery-stage", f"delivery_stage 无效：{project.delivery_stage}", project_label)
        if project.acceptance and project.acceptance not in VALID_ACCEPTANCE:
            report.error("acceptance", f"acceptance 无效：{project.acceptance}", project_label)
        if project.handoff_kind and project.handoff_kind not in VALID_HANDOFF_KIND:
            report.error("handoff-kind", f"handoff_kind 无效：{project.handoff_kind}", project_label)
        for dependency in project.dependencies:
            if dependency not in known_ids:
                report.error("dependency-missing", f"依赖项目 id 不存在：{dependency}", project_label)
        if project.updated_at and not _valid_date(project.updated_at):
            report.error("project-date", f"updated_at 不是 YYYY-MM-DD：{project.updated_at}", project_label)
        if is_changed and project.updated_at != today_text:
            report.error("changed-project-date", f"本次改动项目的 updated_at 必须为 {today_text}。", project_label)
        if project.verified_at and not _valid_date(project.verified_at):
            report.error("verified-date", f"verified_at 不是 YYYY-MM-DD：{project.verified_at}", project_label)
        if project.entry and not _path_exists(root, project.entry):
            report.error("entry-missing", f"主入口不存在：{project.entry}", project_label)
        for deliverable in project.deliverables:
            if not _path_exists(root, deliverable):
                report.warning("deliverable-missing", f"交付物不存在：{deliverable}", project_label)
        if project.handoff:
            if not _path_exists(root, project.handoff):
                report.error("handoff-missing", f"交接入口不存在：{project.handoff}", project_label)
        elif project.handoff_kind not in {"missing", ""}:
            report.error("handoff-empty", "handoff_kind 有值但未填写 handoff。", project_label)
        if is_changed:
            if project.handoff_kind != "formal":
                report.error("changed-handoff-kind", "本次改动项目必须迁移为正式交接。", project_label)
            elif not project.handoff:
                report.error("changed-handoff-empty", "本次改动项目必须填写正式交接路径。", project_label)
            elif not Path(project.handoff).name.endswith(f"_{today_suffix}.md"):
                report.error("changed-handoff-date", f"本次正式交接文件日期必须为 {today_suffix}。", project_label)
        if project.handoff_kind == "formal" and project.handoff:
            expected = re.compile(rf"^{re.escape(project.name)}_详细交接说明_\d{{8}}\.md$")
            if not expected.match(Path(project.handoff).name):
                report.error("handoff-name", f"正式交接命名不合规：{project.handoff}", project_label)
            else:
                handoff_path = root / project.handoff
                if handoff_path.is_file():
                    try:
                        handoff_text = _read_utf8(handoff_path)
                    except GovernanceError as exc:
                        report.error("handoff-encoding", str(exc), project_label)
                    else:
                        if not re.search(r"(?m)^## 项目总则\s*$", handoff_text):
                            if handoff_policy == "changed" and is_changed:
                                report.error("changed-handoff-content", "正式交接缺少“项目总则”章节。", project_label)
                            elif handoff_policy == "detailed":
                                report.warning("handoff-content", "正式交接缺少“项目总则”章节。", project_label)
                            elif handoff_policy == "summary":
                                handoff_debt_projects.add(project.id)
                        recent_items = _handoff_section_items(handoff_text, HANDOFF_RECENT_HEADING)
                        if len(recent_items) < HANDOFF_RECENT_ITEM_COUNT:
                            message = (
                                f"正式交接的“{HANDOFF_RECENT_HEADING}”只有 {len(recent_items)} 条可识别记录，"
                                f"至少需要 {HANDOFF_RECENT_ITEM_COUNT} 条。"
                            )
                            if handoff_policy == "changed" and is_changed:
                                report.error("changed-handoff-content", message, project_label)
                            elif handoff_policy == "detailed":
                                report.warning("handoff-content", message, project_label)
                            elif handoff_policy == "summary":
                                handoff_debt_projects.add(project.id)
                project_root = root / project.path
                formal_candidates = [
                    item
                    for item in project_root.rglob(f"{project.name}_详细交接说明_*.md")
                    if ".worktrees" not in item.parts and "worktrees" not in item.parts
                    and not HANDOFF_AUDIT_DIR_NAMES.intersection(item.relative_to(project_root).parts[:-1])
                ] if project_root.is_dir() else []
                if len(formal_candidates) > 1:
                    names = "、".join(item.relative_to(root).as_posix() for item in formal_candidates)
                    report.error("handoff-duplicate", f"存在多份正式交接：{names}", project_label)
        elif project.handoff_kind in {"legacy", "equivalent", "missing"}:
            if handoff_policy == "detailed":
                report.warning("handoff-migration", f"交接类型为 {project.handoff_kind}，后续任务完成时迁移为正式交接。", project_label)
            elif handoff_policy == "summary":
                handoff_debt_projects.add(project.id)
        if project.featured and project.featured_rank is None:
            report.error("featured-rank", "featured=true 时必须填写 featured_rank。", project_label)
        if project.local_only and project.management == "submodule":
            report.error("local-only-submodule", "local_only 项目不能作为 submodule 发布。", project_label)

    if handoff_policy == "summary" and handoff_debt_projects:
        report.warning(
            "handoff-debt-summary",
            f"仍有 {len(handoff_debt_projects)} 个存量项目使用旧式交接或缺少新章节；仅在对应项目发生实际改动时强制迁移。",
        )

    for relative in (REGISTRY_FILENAME, PLUGIN_INTEGRATION_FILENAME, *GENERATED_FILES):
        path = root / relative
        if not path.is_file():
            continue
        try:
            text = _read_utf8(path)
        except GovernanceError as exc:
            report.error("encoding", str(exc))
            continue
        for marker in MOJIBAKE_MARKERS:
            if marker in text:
                report.error("mojibake", f"{relative} 包含乱码特征：{marker}")
    return report


def replace_generated_block(text: str, block_name: str, body: str) -> str:
    start = f"<!-- BEGIN GENERATED:{block_name} -->"
    end = f"<!-- END GENERATED:{block_name} -->"
    start_index = text.find(start)
    end_index = text.find(end)
    replacement = f"{start}\n{body.rstrip()}\n{end}"
    if start_index < 0 and end_index < 0:
        separator = "" if not text or text.endswith("\n\n") else ("\n" if text.endswith("\n") else "\n\n")
        return f"{text}{separator}{replacement}\n"
    if start_index < 0 or end_index < 0 or end_index < start_index:
        raise GovernanceError(f"生成区块标记不完整：{block_name}")
    return text[:start_index] + replacement + text[end_index + len(end) :]


def _generated_block(name: str, body: str) -> str:
    return f"<!-- BEGIN GENERATED:{name} -->\n{body.rstrip()}\n<!-- END GENERATED:{name} -->"


def _replace_markdown_section(text: str, heading_names: tuple[str, ...], next_heading: str, block_name: str, body: str) -> str:
    marker = f"<!-- BEGIN GENERATED:{block_name} -->"
    if marker in text:
        return replace_generated_block(text, block_name, body)
    starts = [text.find(f"## {heading}") for heading in heading_names]
    start = next((value for value in starts if value >= 0), -1)
    end = text.find(f"## {next_heading}", start + 1)
    if start < 0 or end < 0:
        raise GovernanceError(f"README 缺少可迁移章节：{heading_names[0]}")
    heading = heading_names[-1]
    replacement = f"## {heading}\n\n{_generated_block(block_name, body)}\n\n"
    return text[:start] + replacement + text[end:]


def _replace_html_section(text: str, old_titles: tuple[str, ...], next_title: str, block_name: str, body: str) -> str:
    marker = f"<!-- BEGIN GENERATED:{block_name} -->"
    if marker in text:
        return replace_generated_block(text, block_name, body)
    starts = [text.find(f'<h2 class="section-title">{title}</h2>') for title in old_titles]
    start = next((value for value in starts if value >= 0), -1)
    end = text.find(f'<h2 class="section-title">{next_title}</h2>', start + 1)
    if start < 0 or end < 0:
        raise GovernanceError(f"index.html 缺少可迁移章节：{old_titles[0]}")
    title = old_titles[-1]
    replacement = f'<h2 class="section-title">{title}</h2>\n    {_generated_block(block_name, body)}\n\n'
    return text[:start] + replacement + text[end:]


def _md_cell(value: str) -> str:
    return (value or "—").replace("|", "\\|").replace("\n", " ")


def _md_code(value: str) -> str:
    return f"`{value}`" if value else "—"


def _md_link(label: str, value: str) -> str:
    if not value:
        return "—"
    return f"[{label}](<{value}>)"


def _project_sort_key(project: ProjectRecord) -> tuple[str, str]:
    return project.category.casefold(), project.name.casefold()


def _featured_projects(registry: Registry) -> list[ProjectRecord]:
    return sorted(
        (project for project in registry.projects if project.featured),
        key=lambda project: (project.featured_rank if project.featured_rank is not None else 9999, project.name.casefold()),
    )


def _render_readme_recent(registry: Registry) -> str:
    lines = [
        f"生成日期：{registry.updated_at}。本表由 `{REGISTRY_FILENAME}` 生成，版本、交付成熟度和验收状态分列维护。",
        "",
        "| 项目 | 生命周期 | 交付成熟度 | 验收 | 版本 | 当前状态 | 下一步 | 入口 | 交接 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for project in _featured_projects(registry):
        lines.append(
            "| "
            + " | ".join(
                [
                    _md_cell(project.name),
                    _md_cell(project.lifecycle),
                    _md_cell(project.delivery_stage),
                    _md_cell(project.acceptance),
                    _md_cell(project.version or "—"),
                    _md_cell(project.status_summary),
                    _md_cell(project.next_action),
                    _md_link("入口", project.entry),
                    _md_link("交接", project.handoff),
                ]
            )
            + " |"
        )
    return "\n".join(lines)


def _render_readme_index(registry: Registry) -> str:
    lines = [
        "| 项目 | 分类 | 管理方式 | 生命周期 | 交付成熟度 | 验收 | 主要内容 | 快速入口 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for project in sorted(registry.projects, key=_project_sort_key):
        management = "Submodule" if project.management == "submodule" else "RootTracked"
        lines.append(
            "| "
            + " | ".join(
                [
                    _md_code(f"{project.path}/"),
                    _md_cell(project.category),
                    management,
                    _md_cell(project.lifecycle),
                    _md_cell(project.delivery_stage),
                    _md_cell(project.acceptance),
                    _md_cell(project.description),
                    _md_link("入口", project.entry),
                ]
            )
            + " |"
        )
    return "\n".join(lines)


def _html_link(label: str, value: str, css_class: str = "") -> str:
    if not value:
        return ""
    class_text = f' class="{css_class}"' if css_class else ""
    return f'<a{class_text} href="{html.escape(value, quote=True)}">{html.escape(label)}</a>'


def _render_html_recent(registry: Registry) -> str:
    articles: list[str] = ['<section class="grid" aria-label="近期活跃与待验收">']
    for project in _featured_projects(registry):
        status_class = "ready" if project.acceptance == "通过" else "info"
        badge = f"{project.featured_rank:02d}" if project.featured_rank is not None else "--"
        status = " / ".join(filter(None, (project.delivery_stage, project.acceptance, project.version or "")))
        links = [_html_link("主要入口", project.entry, "primary")]
        if project.handoff:
            links.append(_html_link("交接说明", project.handoff))
        for index, deliverable in enumerate(project.deliverables[:2], start=1):
            links.append(_html_link(f"交付物{index}", deliverable))
        articles.extend(
            [
                '  <article class="tool deploy">',
                f'    <div class="meta"><span class="num">{badge}</span><span class="status {status_class}">{html.escape(status)}</span></div>',
                f"    <h2>{html.escape(project.name)}</h2>",
                f"    <p>{html.escape(project.description)}</p>",
                f'    <div class="links">{"".join(link for link in links if link)}</div>',
                "  </article>",
            ]
        )
    articles.append("</section>")
    return "\n".join(articles)


def _render_html_table(registry: Registry) -> str:
    lines = [
        '<table aria-label="工具总表">',
        "  <thead>",
        "    <tr><th>项目</th><th>分类</th><th>生命周期</th><th>交付</th><th>验收</th><th>主要入口</th><th>交接</th></tr>",
        "  </thead>",
        "  <tbody>",
    ]
    for project in sorted(registry.projects, key=_project_sort_key):
        lines.extend(
            [
                "    <tr>",
                f"      <td>{html.escape(project.name)}</td>",
                f"      <td>{html.escape(project.category)}</td>",
                f"      <td>{html.escape(project.lifecycle)}</td>",
                f"      <td>{html.escape(project.delivery_stage)}</td>",
                f"      <td>{html.escape(project.acceptance)}</td>",
                f'      <td>{_html_link("打开", project.entry, "text-link") or "—"}</td>',
                f'      <td>{_html_link("交接", project.handoff, "text-link") or "—"}</td>',
                "    </tr>",
            ]
        )
    lines.extend(["  </tbody>", "</table>"])
    return "\n".join(lines)


def _git_capture(root: Path, *args: str) -> tuple[int, str]:
    completed = subprocess.run(
        ["git", "-C", str(root), "-c", "core.quotepath=false", *args],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    return completed.returncode, completed.stdout


def _git(root: Path, *args: str) -> str:
    _returncode, stdout = _git_capture(root, *args)
    return stdout.strip()


def _repo_state(path: Path) -> RepoState:
    if not path.exists():
        return RepoState("", "", "", 0)
    branch = _git(path, "branch", "--show-current")
    upstream = _git(path, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}") if branch else ""
    head = _git(path, "rev-parse", "--short", "HEAD")
    dirty = len([line for line in _git(path, "status", "--porcelain=v1").splitlines() if line.strip()])
    return RepoState(branch, upstream, head, dirty)


def _render_project_catalog(root: Path, registry: Registry) -> str:
    submodules = {item.path: item for item in parse_gitmodules(root)}
    lines = [
        "# 工具项目清单",
        "",
        f"生成日期：{registry.updated_at}",
        "",
        f"本清单由根目录 `{REGISTRY_FILENAME}` 与 `.gitmodules` 自动生成。注册表维护目录与状态摘要，远端映射只在 `.gitmodules` 维护。",
        "",
        "## 项目总表",
        "",
        "| 项目 | 分类/类型 | 生命周期 | 交付 | 验收 | 主入口 | 交付物 | 正式交接 | 依赖 | 管理方式 | 远端 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    id_to_name = {project.id: project.name for project in registry.projects}
    for project in sorted(registry.projects, key=_project_sort_key):
        deliverables = "、".join(_md_code(item) for item in project.deliverables) or "—"
        dependencies = "、".join(id_to_name.get(item, item) for item in project.dependencies) or "无"
        remote = submodules.get(project.path).url if project.path in submodules else "—"
        lines.append(
            "| "
            + " | ".join(
                [
                    _md_code(f"{project.path}/"),
                    _md_cell(f"{project.category} / {project.type}"),
                    project.lifecycle,
                    project.delivery_stage,
                    project.acceptance,
                    _md_code(project.entry),
                    deliverables,
                    _md_code(project.handoff),
                    _md_cell(dependencies),
                    "Submodule" if project.management == "submodule" else "RootTracked",
                    _md_code(remote),
                ]
            )
            + " |"
        )
    lines.extend(
        [
            "",
            "## 状态字段",
            "",
            "- 生命周期：孵化、活跃、维护、归档。",
            "- 交付成熟度：资料、可构建、可安装、已实机验证。",
            "- 验收：未验收、局部通过、通过、阻塞。",
            "- `status_summary` 只作展示摘要，不替代以上结构化状态。",
        ]
    )
    return "\n".join(lines)


def _render_remote_status(root: Path, registry: Registry) -> str:
    submodules = {item.path: item for item in parse_gitmodules(root)}
    root_remote = _git(root, "config", "--get", "remote.origin.url")
    root_state = _repo_state(root)
    lines = [
        "# 远端状态清单",
        "",
        f"生成日期：{registry.updated_at}",
        "",
        f"本清单由 `{REGISTRY_FILENAME}`、`.gitmodules` 和本地 Git 状态自动生成；根伞仓库固定 submodule 提交，不自动追踪子仓库最新分支。",
        "",
        "## 根伞仓库",
        "",
        f"- 本地路径：`{root}`",
        f"- 远端：`{root_remote or '未设置'}`",
        f"- 分支/Upstream：`{root_state.branch or 'DETACHED'}` / `{root_state.upstream or '未设置'}`",
        "- 提交标识：以 Git 当前 HEAD 为准（不在清单中写入动态 SHA，避免自引用漂移）。",
        "",
        "## Submodule 仓库",
        "",
        "| 项目 | 分支 | Upstream | 远端 | 当前指针 | Dirty | 交付 | 验收 |",
        "| --- | --- | --- | --- | --- | ---: | --- | --- |",
    ]
    specials: list[str] = []
    for project in sorted((item for item in registry.projects if item.management == "submodule"), key=_project_sort_key):
        module = submodules.get(project.path)
        state = _repo_state(root / project.path)
        lines.append(
            f"| `{project.path}/` | `{state.branch or 'DETACHED'}` | `{state.upstream or '未设置'}` | "
            f"`{module.url if module else '未设置'}` | `{state.head or '未知'}` | {state.dirty} | {project.delivery_stage} | {project.acceptance} |"
        )
        expected_upstream = f"origin/{state.branch}" if state.branch else ""
        if state.branch and (state.branch != "main" or state.upstream != expected_upstream):
            specials.append(f"- `{project.path}/` 使用 `{state.branch}` / `{state.upstream or '未设置'}`，属于历史分支或远端例外；迁移时单独处理。")
        if project.source_remote:
            policy = f"；{project.source_policy}" if project.source_policy else ""
            specials.append(f"- `{project.path}/` 来源远端：`{project.source_remote}`{policy}。")
    lines.extend(
        [
            "",
            "## 根仓库直接跟踪",
            "",
            "| 项目 | 生命周期 | 交付 | 验收 | 备注 |",
            "| --- | --- | --- | --- | --- |",
        ]
    )
    for project in sorted((item for item in registry.projects if item.management == "root"), key=_project_sort_key):
        lines.append(f"| `{project.path}/` | {project.lifecycle} | {project.delivery_stage} | {project.acceptance} | {_md_cell(project.status_summary)} |")
    lines.extend(["", "## 特殊状态", ""])
    lines.extend(specials or ["- 当前没有分支或远端命名例外。"])
    lines.extend(
        [
            "",
            f"汇总：{len(registry.projects)} 个项目，其中 {len(submodules)} 个 Submodule、{len(registry.projects) - len(submodules)} 个 RootTracked。",
        ]
    )
    return "\n".join(lines)


def _render_plugin_catalog(registry: Registry, config: PluginIntegrationConfig) -> str:
    host_names = {"unity": "Unity", "max": "3ds Max", "windows": "Windows", "mixed": "跨宿主"}
    channel_names = {"recommended": "推荐", "preview": "预览", "experimental": "实验"}
    authority_status = {
        "authority_selected": "已确定权威源",
        "migration_in_progress": "迁移中",
        "migration_complete": "迁移完成",
    }
    authority_relation_names = {"source_copy": "源码副本"}
    runtime_kind_names = {
        "local_http_service": "本地 HTTP 服务",
        "desktop_application": "桌面应用",
        "command_line": "命令行运行时",
    }
    runtime_status_names = {"declared": "已登记", "verified": "已验证", "blocked": "阻塞"}

    def project_link(project_id: str) -> str:
        project = registry.by_id.get(project_id)
        if project is None:
            return f"`{project_id}`"
        return _md_link(project.name, project.entry) if project.entry else project.name

    lines = [
        "# 插件组合清单",
        "",
        f"生成日期：{config.updated_at}",
        "",
        f"本清单由 `{PLUGIN_INTEGRATION_FILENAME}` 与 `{REGISTRY_FILENAME}` 自动生成。组合配置只引用项目 ID，不复制插件源码。",
        "",
        "## 组合 Profile",
        "",
        "| Profile | Profile ID | 宿主 | 渠道 | 必装项目 | 可选项目 | 说明 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for profile in config.profiles:
        required = "、".join(project_link(value) for value in profile.required_projects) or "—"
        optional = "、".join(project_link(value) for value in profile.optional_projects) or "—"
        description = profile.description
        if profile.notes:
            description = f"{description.rstrip('。；;')}；{profile.notes}" if description else profile.notes
        lines.append(
            "| "
            + " | ".join(
                [
                    _md_cell(profile.name),
                    _md_code(profile.id),
                    host_names.get(profile.host, profile.host),
                    channel_names.get(profile.channel, profile.channel),
                    required,
                    optional,
                    _md_cell(description),
                ]
            )
            + " |"
        )

    lines.extend(
        [
            "",
            "## 外部运行时合同",
            "",
            "| 运行时 | 运行时 ID | 类型 | 接入负责人 | 消费项目 | 必需 | 状态 | 地址/入口 | 证据与备注 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
    )
    for runtime in config.external_runtimes:
        consumers = "、".join(project_link(value) for value in runtime.consumer_project_ids) or "—"
        evidence = "；".join(_md_code(value) for value in runtime.evidence_paths)
        if runtime.notes:
            evidence = f"{evidence}；{_md_cell(runtime.notes)}" if evidence else _md_cell(runtime.notes)
        lines.append(
            "| "
            + " | ".join(
                [
                    _md_cell(runtime.name),
                    _md_code(runtime.id),
                    runtime_kind_names.get(runtime.kind, runtime.kind),
                    project_link(runtime.managed_by_project_id),
                    consumers,
                    "是" if runtime.required else "否",
                    runtime_status_names.get(runtime.status, runtime.status),
                    _md_code(runtime.endpoint) if runtime.endpoint else "—",
                    evidence,
                ]
            )
            + " |"
        )

    lines.extend(
        [
            "",
            "## 权威源码与去重合同",
            "",
            "| 能力 | 能力 ID | 关系 | 权威项目 | 副本持有项目 | 状态 | 阶段 | 目标 interface | 证据路径 | 迁移处理 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
    )
    for authority in config.source_authorities:
        copy_holders = "、".join(project_link(value) for value in authority.copy_holder_project_ids) or "—"
        evidence = "；".join(_md_code(value) for value in authority.evidence_paths)
        lines.append(
            "| "
            + " | ".join(
                [
                    _md_cell(authority.name),
                    _md_code(authority.capability_id),
                    authority_relation_names.get(authority.relation_type, authority.relation_type),
                    project_link(authority.owner_project_id),
                    copy_holders,
                    authority_status.get(authority.status, authority.status),
                    str(authority.migration_stage),
                    _md_code(authority.target_interface),
                    evidence,
                    _md_cell(authority.resolution),
                ]
            )
            + " |"
        )

    lines.extend(
        [
            "",
            "## 使用规则",
            "",
            "1. Profile 只定义项目组合和依赖，不成为新的源码仓库。",
            "2. recommended 不允许包含未验收、阻塞或纯资料项目；preview 不允许包含阻塞项目。",
            "3. external_runtimes 登记非项目型依赖；选择消费项目时必须同时满足必需运行时。",
            "4. source_authorities 只记录权威源码与副本持有关系，不自动创建项目运行依赖；运行依赖以项目注册表 dependencies 为准。",
            "5. 副本持有项目在迁移完成后不得继续手工维护源码副本。",
            "6. 当前安全整合阶段只建立合同和修正事实；删除副本、改 asmdef、移动 `.meta` 必须在后续 Unity/Max 实机迁移任务中执行。",
        ]
    )
    return "\n".join(lines)


def _render_readme(root: Path, registry: Registry) -> str:
    path = root / "README.md"
    text = _read_utf8(path)
    text = _replace_markdown_section(
        text,
        ("今日更新与可部署工具", "近期活跃与待验收"),
        "工具总索引",
        "readme-recent",
        _render_readme_recent(registry),
    )
    text = _replace_markdown_section(
        text,
        ("工具总索引",),
        "维护规则",
        "readme-index",
        _render_readme_index(registry),
    )
    return text


def _render_index(root: Path, registry: Registry) -> str:
    path = root / "index.html"
    text = _read_utf8(path)
    text = re.sub(
        r"当前包含 \d+ 个项目或资料单元：\d+ 个 submodule、\d+ 个根仓库直接跟踪单元。",
        f"当前包含 {len(registry.projects)} 个项目或资料单元："
        f"{sum(project.management == 'submodule' for project in registry.projects)} 个 submodule、"
        f"{sum(project.management == 'root' for project in registry.projects)} 个根仓库直接跟踪单元。",
        text,
        count=1,
    )
    text = _replace_html_section(
        text,
        ("今日更新与可部署工具", "近期活跃与待验收"),
        "工具总表",
        "html-recent",
        _render_html_recent(registry),
    )
    marker = "<!-- BEGIN GENERATED:html-table -->"
    if marker in text:
        text = replace_generated_block(text, "html-table", _render_html_table(registry))
    else:
        start = text.find('<h2 class="section-title">工具总表</h2>')
        end = text.find("    <footer>", start + 1)
        if start < 0 or end < 0:
            raise GovernanceError("index.html 缺少工具总表或 footer。")
        replacement = (
            '    <h2 class="section-title">工具总表</h2>\n'
            f"    {_generated_block('html-table', _render_html_table(registry))}\n\n"
        )
        text = text[:start] + replacement + text[end:]
    text = re.sub(
        r"维护提示：[^\r\n<]*",
        f"维护提示：目录与状态摘要维护在 {REGISTRY_FILENAME}，插件组合与源码归属维护在 {PLUGIN_INTEGRATION_FILENAME}；运行项目治理模块 generate 统一生成入口，运行 check 校验治理状态。",
        text,
        count=1,
    )
    return text


def generate_documents(root: Path, registry: Registry, write: bool = False) -> dict[str, str]:
    plugin_config = load_plugin_integration(root)
    rendered = {
        "README.md": _render_readme(root, registry),
        "index.html": _render_index(root, registry),
        "工具项目清单.md": _render_project_catalog(root, registry),
        "远端状态清单.md": _render_remote_status(root, registry),
        PLUGIN_CATALOG_FILENAME: _render_plugin_catalog(registry, plugin_config),
    }
    if write:
        for relative, content in rendered.items():
            _write_utf8(root / relative, content)
    return rendered


def generated_drift(root: Path, rendered: dict[str, str]) -> list[str]:
    changed: list[str] = []
    for relative, expected in rendered.items():
        path = root / relative
        current = _read_utf8(path) if path.is_file() else ""
        expected_normalised = expected.replace("\r\n", "\n").replace("\r", "\n")
        if not expected_normalised.endswith("\n"):
            expected_normalised += "\n"
        current_normalised = current.replace("\r\n", "\n").replace("\r", "\n")
        if current_normalised != expected_normalised:
            changed.append(relative)
    return changed


def collect_changed_paths(root: Path) -> tuple[str, ...]:
    """读取当前工作树变更；只执行 Git 查询，不修改索引或工作树。"""
    returncode, stdout = _git_capture(root, "status", "--porcelain=v1", "-z", "--untracked-files=all")
    if returncode != 0:
        raise GovernanceError(f"无法读取 Git 工作树状态：{root}")

    changed: list[str] = []
    records = stdout.split("\0")
    index = 0
    while index < len(records):
        record = records[index]
        if not record:
            index += 1
            continue
        status = record[:2]
        value = record[3:] if len(record) >= 4 and record[2] == " " else record[2:].lstrip()
        normalised = _normalise_relative(value)
        if normalised:
            changed.append(normalised)
        if "R" in status or "C" in status:
            index += 1
            if index < len(records):
                previous = _normalise_relative(records[index])
                if previous:
                    changed.append(previous)
        index += 1
    return tuple(dict.fromkeys(changed))


def project_ids_for_changed_paths(registry: Registry, changed_paths: Iterable[str]) -> tuple[str, ...]:
    changed_ids: set[str] = set()
    projects = sorted(registry.projects, key=lambda item: len(item.path), reverse=True)
    for raw_path in changed_paths:
        relative = _normalise_relative(str(raw_path))
        if relative in ROOT_GOVERNANCE_SOURCE_FILES and ROOT_GOVERNANCE_OWNER_ID in registry.by_id:
            changed_ids.add(ROOT_GOVERNANCE_OWNER_ID)
        for project in projects:
            if relative == project.path or relative.startswith(f"{project.path}/"):
                changed_ids.add(project.id)
                break
    return tuple(project.id for project in registry.projects if project.id in changed_ids)


def _registry_changed_project_ids(root: Path, registry: Registry) -> tuple[str, ...]:
    returncode, previous_text = _git_capture(root, "show", f"HEAD:{REGISTRY_FILENAME}")
    if returncode != 0 or not previous_text.strip():
        return ()
    try:
        previous_payload = json.loads(previous_text)
        current_payload = json.loads(_read_utf8(root / REGISTRY_FILENAME))
    except (GovernanceError, json.JSONDecodeError, TypeError):
        return ()

    previous = {
        str(item.get("id", "")).strip(): item
        for item in previous_payload.get("projects", [])
        if isinstance(item, dict) and str(item.get("id", "")).strip()
    }
    current = {
        str(item.get("id", "")).strip(): item
        for item in current_payload.get("projects", [])
        if isinstance(item, dict) and str(item.get("id", "")).strip()
    }
    changed_ids = {
        project_id
        for project_id in set(previous) | set(current)
        if previous.get(project_id) != current.get(project_id) and project_id in registry.by_id
    }
    return tuple(project.id for project in registry.projects if project.id in changed_ids)


def check_governance(
    root: Path,
    *,
    scope: str = "all",
    changed_paths: Iterable[str] | None = None,
    today: dt.date | None = None,
    check_generated: bool = True,
) -> GovernanceAudit:
    """治理检查的公共接口；只读，不执行生成、提交或推送。"""
    if scope not in {"all", "changed"}:
        raise ValueError(f"未知治理范围：{scope}")

    root = root.resolve()
    registry = load_registry(root)
    paths = tuple(changed_paths) if changed_paths is not None else collect_changed_paths(root)
    project_ids: tuple[str, ...] = ()
    if scope == "changed":
        path_ids = set(project_ids_for_changed_paths(registry, paths))
        if REGISTRY_FILENAME in paths:
            path_ids.update(_registry_changed_project_ids(root, registry))
        project_ids = tuple(project.id for project in registry.projects if project.id in path_ids)

    report = validate_governance(
        root,
        registry,
        handoff_policy="changed" if scope == "changed" else "summary",
        changed_project_ids=project_ids,
        today=today,
    )
    try:
        plugin_config = load_plugin_integration(root)
    except GovernanceError as exc:
        report.error("plugin-config", str(exc))
    else:
        plugin_report = validate_plugin_integration(root, registry, plugin_config)
        report.issues.extend(plugin_report.issues)
    drift: tuple[str, ...] = ()
    if check_generated:
        rendered = generate_documents(root, registry, write=False)
        drift = tuple(generated_drift(root, rendered))
        if drift:
            report.error("generated-drift", f"入口文档未同步生成：{'、'.join(drift)}")
    return GovernanceAudit(scope, paths, project_ids, report, drift)


def generate_governance(root: Path) -> dict[str, str]:
    """生成入口文档；不会调用 Git 提交或推送。"""
    root = root.resolve()
    registry = load_registry(root)
    report = validate_governance(root, registry, handoff_policy="summary")
    try:
        plugin_config = load_plugin_integration(root)
    except GovernanceError as exc:
        report.error("plugin-config", str(exc))
    else:
        plugin_report = validate_plugin_integration(root, registry, plugin_config)
        report.issues.extend(plugin_report.issues)
    if report.errors:
        details = "\n".join(str(issue) for issue in report.errors)
        raise GovernanceError(f"治理检查存在 {len(report.errors)} 个错误，停止生成：\n{details}")
    return generate_documents(root, registry, write=True)


def discover_governance_root(explicit: str | None = None) -> Path:
    starts = [Path(explicit)] if explicit else [Path.cwd(), Path(__file__).resolve().parent]
    for start in starts:
        candidate = start.resolve()
        if candidate.is_file():
            candidate = candidate.parent
        for current in (candidate, *candidate.parents):
            if (current / REGISTRY_FILENAME).is_file() and (current / ".gitmodules").is_file():
                return current
    raise GovernanceError("未找到提效工具目录根仓库；可在命令前使用 --root 指定路径。")


def _print_audit(audit: GovernanceAudit) -> None:
    print("提效工具目录治理检查")
    print(
        f"Scope={audit.scope} ChangedPathCount={len(audit.changed_paths)} "
        f"ChangedProjectCount={len(audit.project_ids)}"
    )
    if audit.project_ids:
        print(f"ChangedProjects={'、'.join(audit.project_ids)}")
    for issue in audit.report.issues:
        print(f"{issue.severity.upper():5} | {issue}")
    result = "PASS" if audit.report.ok else "FAIL"
    print(f"CheckResult={result} Errors={len(audit.report.errors)} Warnings={len(audit.report.warnings)}")


def ensure_utf8_console() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except AttributeError:
        pass


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="提效工具目录项目治理")
    parser.add_argument("--root", default=None, help="指定提效工具目录根仓库")
    commands = parser.add_subparsers(dest="command", required=True)

    check_parser = commands.add_parser("check", help="只读检查治理状态")
    scope_group = check_parser.add_mutually_exclusive_group()
    scope_group.add_argument("--changed", dest="scope", action="store_const", const="changed", help="仅强制检查本次改动项目")
    scope_group.add_argument("--all", dest="scope", action="store_const", const="all", help="检查全局结构并汇总历史债务")
    check_parser.set_defaults(scope="changed")
    commands.add_parser("generate", help="从注册表和插件组合配置生成五份根入口文档")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    ensure_utf8_console()
    try:
        args = parse_args(argv)
        root = discover_governance_root(args.root)
        if args.command == "check":
            audit = check_governance(root, scope=args.scope)
            _print_audit(audit)
            return 0 if audit.report.ok else 1

        generated = generate_governance(root)
        print("已从项目注册表和插件组合配置生成入口文档：")
        for relative in generated:
            print(f"  {relative}")
        audit = check_governance(root, scope="all")
        _print_audit(audit)
        return 0 if audit.report.ok else 1
    except (GovernanceError, OSError, ValueError) as exc:
        print(f"治理失败：{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
