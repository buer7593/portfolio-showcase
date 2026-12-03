"""Explicit project placement and local publication; never installs or runs payloads."""
from __future__ import annotations

import argparse
import copy
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys

import installer_core as core
from catalog import load_project
from host_contracts import contract
from release_manifest import seal_project

DRAFT = "安装清单模板.json"
REGISTRATION = "项目登记.json"
HOST_MANIFEST = "工具箱安装清单.json"
EVENT = "发布通知.json"
HOSTS = {"Max": "max", "Unity": "unity", "Blender": "blender",
         "SubstancePainter": "painter", "图片工具": "portable",
         "办公协作": "portable", "本地维护": "portable"}
ALIASES = {"SP": "SubstancePainter", "Painter": "SubstancePainter"}


def toolbox_path(path):
    path = Path(path).absolute()
    core._no_links(path)
    if not path.is_dir() or path.name != "小风工具箱":
        raise core.InstallError("--toolbox 必须指向已存在的“小风工具箱”目录")
    return path


def project_path(toolbox, path):
    toolbox = toolbox_path(toolbox)
    project = Path(path).absolute()
    core._no_links(project)
    try:
        parts = project.relative_to(toolbox).parts
    except ValueError as exc:
        raise core.InstallError("项目不在指定小风工具箱内") from exc
    if not (len(parts) == 2 and parts[0] in HOSTS or
            len(parts) == 3 and parts[:2] == ("Max", "Max外部插件")):
        raise core.InstallError("项目必须位于宿主分类下；仅 Max外部插件 允许再分一层")
    if not project.is_dir():
        raise core.InstallError("项目目录不存在")
    host = parts[0]
    registry = toolbox.parent / '项目注册表.json'
    if registry.is_file():
        relative = project.relative_to(toolbox.parent).as_posix()
        registered = [r for r in core.read_json(registry).get('projects', []) if r.get('path') == relative]
        if len(registered) == 1 and registered[0].get('host') in HOSTS:
            host = registered[0]['host']  # Existing cross-host projects retain their authoritative registry host.
    return project, host


def _identity(value):
    ident = value.get("id")
    if not isinstance(ident, str) or not re.fullmatch(r"[a-z][a-z0-9_]*", ident):
        raise core.InstallError("ID 必须使用小写字母开头的字母、数字和下划线")
    version = value.get("version")
    if not isinstance(version, str) or not re.match(r"v?\d+(?:\.\d+)*", version):
        raise core.InstallError("必须填写明确数字版本号，如 1.0.0")
    if not isinstance(value.get("name"), str) or not value["name"].strip():
        raise core.InstallError("清单缺少项目名称")


def _owners(toolbox):
    """Read only bounded registration/manifest metadata, never arbitrary project files."""
    owners = {}
    registry = toolbox.parent / "项目注册表.json"
    if registry.is_file():
        for row in core.read_json(registry).get("projects", []):
            ident, relative = row.get("id"), row.get("path")
            if ident and relative:
                owner = core.safe_path(toolbox.parent, relative)
                owners.setdefault(ident, set()).add(str(owner).casefold())
    for category in HOSTS:
        folder = toolbox / category
        if not folder.is_dir():
            continue
        core._no_links(folder)
        projects = list(folder.iterdir())
        if category == "Max" and (folder / "Max外部插件").is_dir():
            core._no_links(folder / "Max外部插件")
            projects += list((folder / "Max外部插件").iterdir())
        for project in projects:
            if not project.is_dir() or project.name.startswith((".", "audit", "审计")):
                continue
            for name in (REGISTRATION, core.MANIFEST, HOST_MANIFEST, DRAFT):
                path = project / name
                if path.is_file():
                    core._no_links(path)
                    data = core.read_json(path)
                    if not isinstance(data, dict):
                        raise core.InstallError("登记文件不是对象：" + str(path))
                    if data.get("id"):
                        owners.setdefault(data["id"], set()).add(str(project).casefold())
    return owners


def _unique_id(toolbox, ident, project=None):
    registry = toolbox.parent / '项目注册表.json'
    if project is not None and registry.is_file():
        relative = project.relative_to(toolbox.parent).as_posix()
        if any(row.get('path') == relative and row.get('id') != ident
               for row in core.read_json(registry).get('projects', [])):
            raise core.InstallError('项目已有其他登记 ID，不能通过发布重命名身份')
    other = _owners(toolbox).get(ident, set()) - ({str(project).casefold()} if project else set())
    if other:
        raise core.InstallError("ID 已被其他项目占用：" + ident)


def init_project(toolbox, *, kind, host, name, ident, version):
    toolbox = toolbox_path(toolbox)
    host = ALIASES.get(host, host)
    if host not in HOSTS or kind not in {"plugin", "software"}:
        raise core.InstallError("不支持的项目类型或宿主")
    if (kind == "software") != (HOSTS[host] == "portable"):
        raise core.InstallError("插件应选 Max/Unity/Blender/SP；独立软件应选图片工具/办公协作/本地维护")
    if not isinstance(name, str) or not re.search(r"[\u3400-\u9fff]", name) or "/" in name or "\\" in name:
        raise core.InstallError("新项目需要中文语义文件夹名称")
    project = core.safe_path(toolbox, host + "/" + name)
    if project.exists():
        raise core.InstallError("项目目录已存在，禁止覆盖")
    metadata = {"schema_version": 1, "id": ident, "name": name, "version": version,
                "host": host, "kind": kind, "status": "draft"}
    _identity(metadata)
    _unique_id(toolbox, ident)
    manifest = {"schema_version": 1, "id": ident, "name": name, "version": version,
                "host": host, "release_revision": 1, "dependencies": [], "files": []}
    if host == "Max":
        manifest.update(max_versions=["2022"], toolbar=[])
    else:
        manifest.update(kind=HOSTS[host], requirements=[])
        if kind == "software":
            manifest["entrypoints"] = []
    project.mkdir(parents=True, exist_ok=False)
    core._atomic(project / REGISTRATION, core.encoded(metadata))
    core._atomic(project / DRAFT, core.encoded(manifest))
    (project / "README.md").write_text(
        f"# {name}\n\n所属分类：{host}。当前版本：{version}。\n\n"
        "当前为开发草稿，尚未发布、安装或通过宿主验收。\n\n"
        "填写安装清单模板.json 中逐文件 source/target、依赖及入口，然后通过 project_workflow.py check/publish。"
        "独立软件必须提供一个 EXE 主入口。源码不自动视为正式更新。\n", encoding="utf-8")
    date = datetime.now().strftime("%Y%m%d")
    handoff = name + "_详细交接说明_" + date + ".md"
    (project / handoff).write_text(
        f"# {name}详细交接说明\n\n维护日期：{datetime.now().date().isoformat()}\n\n"
        f"## 项目总则\n\n独立{kind}项目，归属 {host}，ID `{ident}`。源码与部署包跟随本项目；"
        "历史清单归入 audit，当前版本通过显式发布进入管理器。禁止包含账户、密钥、用户数据库。\n\n"
        "## 当前交付与安装\n\n仅创建草稿模板。待补实际源码、发布文件、宿主要求、入口、依赖和安装说明。\n\n"
        "## 验证与保护\n\n未进行宿主实机验收。不得覆盖用户场景、资源或已有安装。发布只核对文件，安装由用户选择。\n\n"
        "## 最近十条倒序更新摘要\n\n"
        f"1. {datetime.now().date().isoformat()}：创建分类目录、项目登记与发布模板；尚未发布或安装。\n\n"
        "## 后续维护\n\n完成清单与实际文件，进行定向验证后更新本交接，执行 check 和 publish。\n", encoding="utf-8")
    (project / "项目交接说明.md").write_text(f"# 当前项目交接\n\n[{handoff}]({handoff})\n", encoding="utf-8")
    return {"status": "draft", "project": str(project), "host": host, "id": ident}


def _manifest(project, host):
    formal = project / (core.MANIFEST if host == "Max" else HOST_MANIFEST)
    candidate = formal if formal.is_file() else project / DRAFT
    if not candidate.is_file():
        if host == 'Max':
            raise core.InstallError("缺少正式清单或安装清单模板.json")
        from host_catalog import source_files
        toolbox = next(p for p in project.parents if p.name == '小风工具箱')
        registry = toolbox.parent / '项目注册表.json'
        entries = core.read_json(registry).get('projects', [])
        relative = project.relative_to(toolbox.parent).as_posix()
        entry = next((r for r in entries if r.get('path') == relative), None)
        if entry is None:
            raise core.InstallError('未登记项目需要先填写安装清单模板.json')
        install, files, version = contract(project, entry, source_files(project, entry))
        value = dict(install, schema_version=1, id=entry['id'], name=entry['name'], host=host,
                     version=entry.get('version') or version, release_revision=1,
                     dependencies=entry.get('dependencies', []))
        return registry, formal, value
    core._no_links(candidate)
    value = core.read_json(candidate)
    if not isinstance(value, dict):
        raise core.InstallError("安装清单必须为 JSON 对象")
    return candidate, formal, value


def _prepared(toolbox, project, host, value):
    _identity(value)
    _unique_id(toolbox, value["id"], project)
    if ALIASES.get(value.get("host"), value.get("host")) not in {None, host}:
        raise core.InstallError("清单宿主与目录分类不一致")
    registration = project / REGISTRATION
    if registration.is_file():
        registered = core.read_json(registration)
        if registered.get("id") != value["id"] or registered.get("host") != host:
            raise core.InstallError("项目登记与清单身份不一致")
    candidate = copy.deepcopy(value)
    deps = candidate.get("dependencies", [])
    if not isinstance(deps, list) or any(not isinstance(item, str) or not re.fullmatch(r"[a-z][a-z0-9_]*", item) for item in deps):
        raise core.InstallError("dependencies 必须是合法 ID 数组")
    owners = _owners(toolbox)
    if value["id"] in deps or any(dep not in owners for dep in deps):
        raise core.InstallError("依赖不能引用自身或未登记项目")
    if type(candidate.get("release_revision", 1)) is not int or candidate.get("release_revision", 1) < 1:
        raise core.InstallError("发布修订必须为正整数")
    candidate.setdefault("release_revision", 1)
    rows = candidate.get("files")
    if not isinstance(rows, list) or not rows:
        raise core.InstallError("请先填写实际安装文件，空模板不能上架")
    payloads, targets = {}, set()
    for row in rows:
        if not isinstance(row, dict):
            raise core.InstallError("安装文件必须是对象")
        target = row.get("target")
        core.safe_path(project, target)
        if host != 'Max':
            from integration_core import _relative
            _relative(target)
            if HOSTS[host] == 'unity' and not target.startswith('Assets/'):
                raise core.InstallError('Unity 插件安装目标必须在 Assets 内')
        identity = (row.get("target_root", ""), target.casefold())
        if identity in targets:
            raise core.InstallError("清单目标路径重复")
        targets.add(identity)
        if "source" in row:
            origin = row.get("source_origin", row["source"])
            source = core.safe_path(project, origin)
            if not source.is_file():
                raise core.InstallError("源文件缺失：" + origin)
            payloads[origin] = source.read_bytes()
            row.update(source=origin, source_origin=origin, sha256=core.digest(payloads[origin]))
        elif host != "Max":
            raise core.InstallError("非 Max 清单必须逐文件声明 source")
    if host == "Max":
        load_project(project, candidate)
    else:
        if candidate.get("kind") != HOSTS[host]:
            raise core.InstallError("安装类型与所属分类不一致")
        # Reuse the exact production contract validator without writing a temporary manifest.
        # contract() accepts a custom manifest via its ordinary file input, so only its
        # collect/admission rules are shared here and it is called after the atomic switch.
        from host_contracts import collect, HOST_SUFFIXES
        files = collect(project, list(payloads))
        if set(files) != set(payloads) or not any(p.suffix.lower() in HOST_SUFFIXES for p in files.values()):
            raise core.InstallError("清单没有可交付插件程序，或包含忽略/私有文件")
        if HOSTS[host] == "portable":
            points = candidate.get("entrypoints")
            if not isinstance(points, list) or len(points) != 1 or not isinstance(points[0], str) or not points[0].lower().endswith(".exe") or points[0] not in {r["target"] for r in rows}:
                raise core.InstallError("独立软件必须指定一个属于安装载荷的 EXE 主入口")
    return candidate, payloads


def _project_arguments(project, toolbox):
    project = Path(project).absolute()
    if toolbox is None:
        toolbox = next((p for p in project.parents if p.name == "小风工具箱"), None)
        if toolbox is None:
            raise core.InstallError("无法从项目路径识别小风工具箱")
    return toolbox_path(toolbox), project


def check_project(project, toolbox=None):
    toolbox, project = _project_arguments(project, toolbox)
    toolbox = toolbox_path(toolbox)
    project, host = project_path(toolbox, project)
    if not (project / HOST_MANIFEST).exists() and not (project / DRAFT).exists() and host != 'Max':
        from portable_catalog import DESKTOP_IDS, desktop_record
        relative = project.relative_to(toolbox.parent).as_posix()
        entry = next((r for r in core.read_json(toolbox.parent / '项目注册表.json').get('projects', [])
                      if r.get('path') == relative), None)
        if entry and entry['id'] in DESKTOP_IDS:
            record = copy.deepcopy(entry)
            desktop_record(record, toolbox / '管理器')
            return dict(status='passed', project=str(project), id=entry['id'], host=host,
                        version=record['version'], files=len(record['files']), published=True,
                        verification='已交付EXE文件校验；不代表业务运行验收')
    source, formal, value = _manifest(project, host)
    candidate, payloads = _prepared(toolbox, project, host, value)
    return {"status": "passed", "project": str(project), "id": candidate["id"],
            "version": candidate["version"], "host": host, "files": len(candidate["files"]),
            "published": source == formal, "verification": "归属与发布文件检查；不代表宿主实机验收"}


def _encoded_like(value, before):
    data = core.encoded(value)
    if b"\r\n" in before:
        data = data.replace(b"\n", b"\r\n")
    return (b"\xef\xbb\xbf" if before.startswith(b"\xef\xbb\xbf") else b"") + data


def sync_registry(project, toolbox=None, published=None, host=None):
    toolbox, project = _project_arguments(project, toolbox)
    project, actual_host = project_path(toolbox, project)
    host = host or actual_host
    if published is None:
        _, _, published = _manifest(project, host)
    path = core.safe_path(toolbox.parent, "项目注册表.json")
    if not path.is_file():
        raise core.InstallError("缺少项目注册表.json，发布通知未写入")
    lock = core.safe_path(toolbox.parent, ".项目注册表发布.lock")
    try:
        handle = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError as exc:
        raise core.InstallError("项目注册表正在更新；本项目载荷已保留，请稍后重试发布") from exc
    try:
        os.close(handle)
        before = path.read_bytes()
        registry = core.read_json(path)
        if not isinstance(registry, dict) or not isinstance(registry.get("projects"), list):
            raise core.InstallError("项目注册表格式错误")
        relative = project.relative_to(toolbox.parent).as_posix()
        matches = [row for row in registry["projects"] if row.get("id") == published["id"]]
        if len(matches) > 1 or any(row.get("path") != relative for row in matches):
            raise core.InstallError("项目注册表 ID 重复或目录归属不一致")
        current = matches[0] if matches else None
        updated = copy.deepcopy(current) if current else {
            "id": published["id"], "name": published["name"], "path": relative,
            "category": {"Max": "Max", "Unity": "Unity / Shader", "SubstancePainter": "Substance / 材质资源"}.get(host, "通用工具与资料"),
            "type": host + (" 桌面软件" if HOSTS[host] == "portable" else " 插件"),
            "management": "root", "lifecycle": "活跃", "delivery_stage": "可安装",
            "acceptance": "未验收", "description": published.get("description", published["name"]),
            "entry": relative + "/README.md", "local_only": True, "featured": False,
            "verified_at": None, "verification_environment": "", "verification_evidence": "",
            "next_action": "完成宿主或软件定向验收并更新项目交接"}
        if current and (current.get("version") != published["version"] or
                        current.get("release_revision", 1) != published.get("release_revision", 1)):
            updated["acceptance"] = "未验收"
            updated["next_action"] = "新发布版本待定向验收；已有验证日期与证据属于此前版本"
        updated.update(version=published["version"], host=host, release_revision=published.get("release_revision", 1),
                       dependencies=published.get("dependencies", []))
        formal_name = core.MANIFEST if host == "Max" else HOST_MANIFEST
        declared = list(updated.get("deliverables", []))
        delivery = published.get('deliverable_manifest') or relative + '/' + formal_name
        if delivery not in declared:
            declared.append(delivery)
        updated["deliverables"] = declared
        handoffs = sorted(project.glob("*_详细交接说明_????????.md"))
        if handoffs:
            updated.update(handoff=relative + "/" + handoffs[-1].name, handoff_kind="formal")
        elif not updated.get("handoff"):
            raise core.InstallError("正式发布需要项目当日交接文档")
        if current == updated:
            return {"status": "unchanged", "id": published["id"]}
        today = datetime.now().date().isoformat()
        updated["updated_at"] = today
        if current:
            registry["projects"][registry["projects"].index(current)] = updated
        else:
            registry["projects"].append(updated)
        if "updated_at" in registry:
            registry["updated_at"] = today
        backup = core.safe_path(project, "audit/注册表历史/" + core.digest(before) + "/项目注册表.json")
        if backup.exists() and backup.read_bytes() != before:
            raise core.InstallError("注册表历史冲突")
        if not backup.exists():
            core._atomic(backup, before)
        if path.read_bytes() != before:
            raise core.InstallError("注册表在发布期间被修改，保留双方内容并中止通知")
        core._atomic(path, _encoded_like(registry, before))
        return {"status": "updated", "id": published["id"]}
    finally:
        lock.unlink()


def _publish_project(project, toolbox=None):
    toolbox, project = _project_arguments(project, toolbox)
    toolbox = toolbox_path(toolbox)
    project, host = project_path(toolbox, project)
    source, formal, value = _manifest(project, host)
    before = source.read_bytes()
    candidate, payloads = _prepared(toolbox, project, host, value)
    old_formal = formal.read_bytes() if formal.exists() else None
    candidate['publication_protocol'] = 1
    history = core.safe_path(project, "audit/安装清单历史/" + core.digest(before))
    def backup_formal():
        if old_formal is None:
            return
        backup = history / formal.name
        if backup.exists() and backup.read_bytes() != old_formal:
            raise core.InstallError("历史清单内容冲突")
        if not backup.exists():
            core._atomic(backup, old_formal)
    if host == "Max":
        # Keep sealed original paths so seal_project can archive superseded snapshots.
        if old_formal is None or value.get('publication_protocol') != 1:
            backup_formal()
            core._atomic(formal, _encoded_like(candidate, before))
        try:
            result = seal_project(project, core.digest(formal.read_bytes()))
        except Exception:
            if old_formal is None:
                formal.unlink()
            elif value.get('publication_protocol') != 1:
                core._atomic(formal, old_formal)
            raise
    else:
        release_hash = core.digest(core.encoded({k: core.digest(v) for k, v in sorted(payloads.items())}))
        prefix = "release/安装载荷/" + release_hash
        for row in candidate["files"]:
            row["source"] = prefix + "/" + row["source_origin"]
        semantic_old = copy.deepcopy(value)
        semantic_old.pop("release_revision", None)
        semantic_new = copy.deepcopy(candidate)
        semantic_new.pop("release_revision", None)
        changed = semantic_old != semantic_new
        if old_formal is not None and changed:
            candidate["release_revision"] += 1
        for origin, data in payloads.items():
            destination = core.safe_path(project, prefix + "/" + origin)
            if destination.exists() and destination.read_bytes() != data:
                raise core.InstallError("不可变发布文件内容被修改：" + str(destination))
            if not destination.exists():
                core._atomic(destination, data)
        for origin, data in payloads.items():
            if core.digest(core.safe_path(project, origin).read_bytes()) != core.digest(data):
                raise core.InstallError("发布期间源文件变化，未切换清单")
        if source.read_bytes() != before:
            raise core.InstallError("发布期间清单变化，未切换清单")
        published_bytes = _encoded_like(candidate, before)
        if old_formal != published_bytes:
            backup_formal()
            core._atomic(formal, published_bytes)
        try:
            entry = dict(candidate, path="小风工具箱/" + project.relative_to(toolbox).as_posix(), delivery_stage="可安装")
            contract(project, entry, {})
        except Exception:
            if old_formal is None:
                formal.unlink()
            else:
                core._atomic(formal, old_formal)
            raise
        result = {"status": "published" if old_formal != published_bytes else "unchanged", "snapshot": prefix}
    published = core.read_json(formal)
    sync_registry(project, toolbox, published, host)
    if host != "Max" and old_formal is not None:
        retained = {row["source"].split("/")[2] for row in published["files"]
                    if re.match(r"^release/安装载荷/[0-9a-f]{64}/", row.get("source", ""))}
        archive_pending = []
        for row in value["files"]:
            match = re.match(r"^release/安装载荷/([0-9a-f]{64})/", row.get("source", ""))
            if not match or match[1] in retained:
                continue
            previous_release = core.safe_path(project, "release/安装载荷/" + match[1])
            destination = core.safe_path(history, "release/安装载荷/" + match[1])
            if previous_release.is_dir():
                try:
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    previous_release.rename(destination)
                except OSError as exc:
                    archive_pending.append(str(exc))
        result["archive_pending"] = archive_pending
    fingerprint = core.digest(formal.read_bytes())
    notification = {"schema_version": 1, "event_id": fingerprint, "id": published["id"],
                    "host": host, "version": published["version"],
                    "release_revision": published.get("release_revision", 1),
                    "manifest": formal.name, "manifest_sha256": fingerprint}
    event_path = core.safe_path(project, EVENT)
    previous = core.read_json(event_path, {})
    if any(previous.get(key) != val for key, val in notification.items()):
        notification["published_at"] = datetime.now(timezone.utc).isoformat()
        core._atomic(event_path, core.encoded(notification))
    return dict(result, project=str(project), id=published["id"], version=published["version"], event=str(event_path))


def publish_project(project, toolbox=None):
    toolbox, project = _project_arguments(project, toolbox)
    project, _ = project_path(toolbox, project)
    lock = core.safe_path(project, ".发布工作流.lock")
    try:
        handle = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError as exc:
        raise core.InstallError("该项目正在发布，或上次发布中断；请核对后清除项目发布锁") from exc
    try:
        os.close(handle)
        portable = _publish_existing_desktop(toolbox, project)
        if portable is not None:
            return portable
        return _publish_project(project, toolbox)
    finally:
        lock.unlink()


def _publish_existing_desktop(toolbox, project):
    """Register the manager-owned current EXE package without making another copy."""
    if (project / HOST_MANIFEST).exists() or (project / DRAFT).exists():
        return None
    from portable_catalog import DESKTOP_IDS, desktop_record
    registry = toolbox.parent / '项目注册表.json'
    relative = project.relative_to(toolbox.parent).as_posix()
    entry = next((r for r in core.read_json(registry).get('projects', []) if r.get('path') == relative), None)
    if not entry or entry['id'] not in DESKTOP_IDS:
        return None
    record = copy.deepcopy(entry)
    desktop_record(record, toolbox / '管理器')  # Validates every byte against the existing EXE release.
    manifest = toolbox / '管理器/release/独立软件/manifest.json'
    index = core.read_json(manifest)[entry['id']]
    fingerprint = core.digest(core.encoded(index))
    event = project / EVENT
    previous = core.read_json(event, {})
    revision = previous.get('release_revision', 0) + (previous.get('event_id') != fingerprint)
    published = dict(entry, version=record['version'], release_revision=max(1, revision),
                     deliverable_manifest=manifest.relative_to(toolbox.parent).as_posix())
    _, host = project_path(toolbox, project)
    sync_registry(project, toolbox, published, host)
    if previous.get('event_id') != fingerprint:
        core._atomic(event, core.encoded(dict(schema_version=1, id=entry['id'], host=host,
            version=record['version'], release_revision=max(1, revision), event_id=fingerprint,
            manifest=manifest.relative_to(toolbox).as_posix(), manifest_sha256=core.digest(manifest.read_bytes()),
            published_at=datetime.now(timezone.utc).isoformat())))
    return dict(status='unchanged' if previous.get('event_id') == fingerprint else 'published',
                project=str(project), id=entry['id'], version=record['version'], event=str(event))


def main(argv=None):
    parser = argparse.ArgumentParser(description="小风工具箱新项目归类与本地发布")
    parser.add_argument("command", choices=("init", "check", "publish"))
    parser.add_argument("--toolbox", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--project", type=Path)
    parser.add_argument("--kind", choices=("plugin", "software"))
    parser.add_argument("--host", choices=tuple(HOSTS) + tuple(ALIASES))
    parser.add_argument("--name")
    parser.add_argument("--id", dest="ident")
    parser.add_argument("--version")
    args = parser.parse_args(argv)
    if args.command == "init":
        if not all((args.kind, args.host, args.name, args.ident, args.version)):
            parser.error("init 需要 --kind --host --name --id --version")
        result = init_project(args.toolbox, kind=args.kind, host=args.host, name=args.name, ident=args.ident, version=args.version)
    else:
        if not args.project:
            parser.error("需要 --project")
        result = (check_project if args.command == "check" else publish_project)(args.project, args.toolbox)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return result


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(2)
