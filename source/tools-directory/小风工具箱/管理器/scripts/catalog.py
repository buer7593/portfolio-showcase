"""Bounded catalog discovery: invalid releases and their dependants are quarantined."""
from pathlib import Path
import re
import installer_core as c

EXTERNAL_CONTAINER = "Max外部插件"


def catalog_root(project):
    project = Path(project).absolute()
    return project.parent.parent if project.parent.name == EXTERNAL_CONTAINER else project.parent


def project_directories(max_root):
    """One explicit external collection, never an unrestricted recursive scan."""
    for project in sorted(Path(max_root).absolute().iterdir()):
        if not project.is_dir() or project.name.startswith((".", "审计", "audit")) or project.name == c.MANAGER:
            continue
        if project.name == EXTERNAL_CONTAINER:
            c._no_links(project)
            for child in sorted(project.iterdir()):
                if child.is_dir() and not child.name.startswith((".", "审计", "audit")) and child.name not in {"docs", "工具脚本", "tests"}:
                    yield child
        else:
            yield project


def load_project(project, manifest=None):
    project = Path(project).absolute()
    c._no_links(project / c.MANIFEST)
    p = c.read_json(project / c.MANIFEST) if manifest is None else manifest
    if not isinstance(p, dict) or p.get("schema_version") != 1:
        raise c.InstallError("不支持的清单格式")
    p = dict(p)
    for key in ("id", "name", "version"):
        if not isinstance(p.get(key), str) or not p[key]:
            raise c.InstallError("清单缺少 " + key)
    if not re.fullmatch(r"[a-z][a-z0-9_]*", p["id"]):
        raise c.InstallError("插件 ID 非法")
    if type(p.get("release_revision")) is not int or p["release_revision"] < 1:
        raise c.InstallError("release_revision 必须为正整数")
    c._version(p)
    if not isinstance(p.get("max_versions"), list) or not p["max_versions"]:
        raise c.InstallError("清单必须声明适用 Max 年份")
    deps = p.get("dependencies", [])
    if not isinstance(deps, list) or any(not isinstance(d, str) or not d for d in deps):
        raise c.InstallError("dependencies 必须为插件 ID 数组")
    if not isinstance(p.get("files"), list) or not p["files"]:
        raise c.InstallError("清单必须有安装文件")
    targets = set()
    for item in p["files"]:
        if not isinstance(item, dict) or item.get("target_root") not in c.ROOTS:
            raise c.InstallError("未知安装位置或文件条目格式错误")
        c.safe_path(project, item.get("target"))
        target = (item["target_root"], item["target"].casefold())
        if target in targets:
            raise c.InstallError("清单内目标路径重复")
        targets.add(target)
        if ("source" in item) == ("text" in item):
            raise c.InstallError("安装文件必须恰有 source 或 text")
        if "source" in item:
            source = c.safe_path(project, item["source"])
            if not source.is_file() or c.digest(source.read_bytes()) != item.get("sha256"):
                raise c.InstallError(f"发布文件缺失或 SHA256 不符：{source}；请完成发布校验")
        elif not isinstance(item["text"], str):
            raise c.InstallError("内嵌脚本必须是文本")
        if "source_origin" in item:
            c.safe_path(project, item["source_origin"])
    rows = p.get("toolbar", [])
    if not isinstance(rows, list):
        raise c.InstallError("toolbar 必须为数组")
    identities = [c._identity(r) for r in rows]
    if len(set(identities)) != len(identities):
        raise c.InstallError("清单内宏身份重复")
    p["_project"] = str(project)
    p["_fingerprint"] = c.digest(c.encoded({k: v for k, v in p.items() if not k.startswith("_")}))
    return p


def scan_catalog(max_root, overrides=None):
    candidates, missing, issues = [], [], []
    referenced_projects = set()
    def reject(project, message):
        issues.append({"name": Path(project).name, "project": str(project), "message": str(message)})
    for project in project_directories(max_root):
        if not (project / c.MANIFEST).exists():
            registration = project / '项目登记.json'
            if registration.is_file() and (project / '安装清单模板.json').is_file() and not (project / '发布通知.json').exists():
                try:
                    c._no_links(registration)
                    draft = c.read_json(registration)
                    if draft.get('schema_version') == 1 and draft.get('status') == 'draft' and draft.get('host') == 'Max':
                        continue
                except (c.InstallError, OSError, ValueError, TypeError, AttributeError):
                    pass  # Malformed registration remains visible as an unregistered project.
            record = project / "插件登记.json"
            if project.parent.name == EXTERNAL_CONTAINER and record.is_file():
                try:
                    c._no_links(record)
                    info = c.read_json(record)
                    if info.get("schema_version") != 1 or info.get("install_mode") != "inventory_only" or not isinstance(info.get("reason"), str):
                        raise c.InstallError("外部插件登记格式错误")
                    component_type = info.get("component_type", "unverified")
                    if not isinstance(component_type, str):
                        component_type = "unverified"
                    issues.append({"name": project.name, "project": str(project), "kind": "inventory",
                                   "status": "已登记 · 不代装", "message": info["reason"],
                                   "component_type": component_type,
                                   "upstream_version": info.get("upstream_version"), "reference": info.get("reference")})
                    if isinstance(info.get("reference"), str):
                        reference = (project.parent / info["reference"]).resolve()
                        if reference.parent == Path(max_root).resolve():
                            referenced_projects.add(reference.name)
                except (c.InstallError, OSError, ValueError, TypeError, AttributeError) as exc:
                    reject(project, exc)
                continue
            missing.append(project.relative_to(Path(max_root).absolute()).as_posix())
            continue
        try:
            plugin = load_project(project, (overrides or {}).get(str(project)))
            if str(project) not in (overrides or {}):
                from catalog_updates import validate_publication
                validate_publication(project, plugin, c.MANIFEST)
            if plugin.get('related_project'):
                related = c.safe_path(Path(max_root).absolute(), plugin['related_project'])
                if related.parent != Path(max_root).absolute():
                    raise c.InstallError('关联源码项目必须是 Max 分类直接子目录')
                referenced_projects.add(related.name)
            candidates.append(plugin)
        except (c.InstallError, OSError, ValueError, TypeError, KeyError) as exc:
            reject(project, exc)
    # Ambiguous identity rejects every participant, never whichever sorted last.
    owners, blocked = {}, {}
    for p in candidates:
        keys = [("id", p["id"])] + [("macro", *c._identity(r)) for r in p.get("toolbar", [])]
        keys += [("target", i["target_root"], i["target"].casefold()) for i in p["files"]]
        for key in keys:
            owners.setdefault(key, []).append(p)
    for key, group in owners.items():
        if len(group) > 1:
            for p in group:
                blocked[p["_project"]] = "发布身份/目标冲突：" + str(key)
    plugins = {p["id"]: p for p in candidates if p["_project"] not in blocked}
    for p in candidates:
        if p["_project"] in blocked:
            reject(p["_project"], blocked[p["_project"]])
    while True:
        bad = {}
        for pid, p in plugins.items():
            try:
                c._ordered(plugins, [pid])
            except c.InstallError as exc:
                bad[pid] = "依赖不可用或成环：" + str(exc)
        if not bad:
            break
        for pid, message in bad.items():
            reject(plugins[pid]["_project"], message)
            del plugins[pid]
    return plugins, [name for name in missing if name not in referenced_projects], issues
