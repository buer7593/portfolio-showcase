"""Cross-host catalog. Assets exports never write into a user's Unity project."""
from pathlib import Path, PurePosixPath
import hashlib
import json
import shutil
import sys
import tempfile
import zipfile

from runtime_paths import resource
from host_contracts import contract, admission_reason, NotInstallable, TOOL_GUIDES
from portable_catalog import desktop_record

CATEGORY_ORDER = ("Unity", "Blender", "UE", "Unreal", "SubstancePainter", "图片工具", "办公协作", "本地维护", "美术资料")
UNITY_GROUPS = {
    "模型与地形": {"unity_mesh_terrain_sculptor", "unity_mesh_lattice_sculptor", "unity_world_bend_bake_exporter", "unity_auto_smooth_group_tool"},
    "材质与贴图": {"unity_global_color_grading_tool", "unity_texture_style_tool", "unity_texture_remap_tool", "unity_auto_material_texture"},
    "Shader 与绘制": {"xx_shader"},
    "场景检查": {"unity_scene_performance_auditor", "scene_composition_auditor"},
    "流程桥接": {"unity_to_substance_painter_tool", "intelligent_mesh_asset_pipeline"},
    "配套环境": {"blender_backend_base", "substance_painter_community_mcp", "unity_mcp_watchdog"},
}


def group_for(entry, category):
    if category == "Unity":
        return next((group for group, ids in UNITY_GROUPS.items() if entry["id"] in ids), "其他 Unity 工具")
    return entry.get("type") or ("资料" if entry.get("delivery_stage") == "资料" else "工具与插件")


def categories(records):
    return sorted({r["host"] for r in records}, key=lambda name: (CATEGORY_ORDER.index(name) if name in CATEGORY_ORDER else len(CATEGORY_ORDER), name))

def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def source_registry(max_root):
    root = Path(max_root).resolve().parent.parent
    return root / "项目注册表.json"


def source_files(project, entry):
    """Only declared Assets deliveries; never sweep releases, scenes or runtimes."""
    files = {}
    for declared in entry.get("deliverables", []):
        prefix = entry["path"].rstrip("/") + "/"
        if not declared.startswith(prefix + "Assets"):
            continue
        rel = PurePosixPath(declared[len(prefix):])
        if rel.parts[0] != "Assets" or ".." in rel.parts:
            continue
        target = project.joinpath(*rel.parts)
        candidates = list(target.rglob("*")) if target.is_dir() else [target]
        # Keep Unity folder GUIDs as well as the declared payload's own meta.
        for parent in [target, *target.parents]:
            if parent == project:
                break
            candidates.append(Path(str(parent) + ".meta"))
        for path in candidates:
            if not path.is_file():
                continue
            if not path.resolve().is_relative_to(project.resolve()) or path.is_symlink():
                raise ValueError("交付文件逃逸项目目录：" + str(path))
            name = path.relative_to(project).as_posix()
            if "Scenes" in path.relative_to(project).parts or name.endswith((".unity", ".unity.meta")):
                continue
            if path.suffix.lower() in {".lic", ".pem", ".key", ".env", ".ini"}:
                raise ValueError("交付目录包含用户配置或授权文件：" + name)
            files[name] = path
    return files


def live_catalog(registry):
    root = Path(registry).parent
    records = []
    entries = list(read_json(registry)["projects"])
    known = {e['path'] for e in entries}
    # New tools opt in through one local manifest; history/audit are never scanned.
    for manifest in sorted((root / '小风工具箱').glob('*/*/工具箱安装清单.json')):
        relative = manifest.parent.relative_to(root).as_posix()
        if relative in known or relative.split('/')[1] in {'Max', '管理器'}:
            continue
        try:
            value = read_json(manifest)
            if not isinstance(value, dict) or not value.get('id') or not value.get('version'):
                raise ValueError('安装清单缺少 id 或 version')
            entries.append(dict(value, path=relative, name=value.get('name', manifest.parent.name),
                                delivery_stage='可安装', description=value.get('description', ''), deliverables=[]))
        except (ValueError, OSError):
            entries.append(dict(id='invalid:' + relative, name=manifest.parent.name, path=relative, deliverables=[]))
    for entry in entries:
        parts = PurePosixPath(entry["path"]).parts
        if len(parts) != 3 or parts[0] != "小风工具箱" or parts[1] in {"Max", "管理器"}:
            continue
        project = root / entry["path"]
        if admission_reason(project, entry):
            continue
        record = {key: entry.get(key) for key in ("id", "name", "version", "description", "dependencies", "delivery_stage", "acceptance", "updated_at")}
        host = entry.get('host') or parts[1]
        record.update(host=host, group=group_for(entry, host), path=entry["path"], project=str(project),
                      notes="", files={}, status="查看资料" if entry.get("delivery_stage") == "资料" else "专用安装说明")
        try:
            metadata = {}
            manifest = project / '工具箱安装清单.json'
            if manifest.is_file():
                metadata = read_json(manifest)
                if not isinstance(metadata, dict) or metadata.get('id') != entry['id'] or not metadata.get('version'):
                    raise ValueError('安装清单 ID 或版本无效')
                record['version'] = metadata['version']
                from catalog_updates import validate_publication
                validate_publication(project, metadata, manifest.name)
                record['release_revision'] = metadata.get('release_revision', 1)
                record['host'] = metadata.get('host') or record['host']
            if metadata.get('publication_protocol') == 1 or not desktop_record(record, root / '小风工具箱/管理器'):
                files = source_files(project, entry) if parts[1] == "Unity" else {}
                install, files, release_version = contract(project, entry, files)
                record.update(install=install, release_version=release_version)
                record["files"] = {name: hashlib.sha256(path.read_bytes()).hexdigest() for name, path in files.items()}
                if files:
                    record["status"] = "可安装"
            if not project.is_dir():
                record["status"] = "目录缺失"
        except NotInstallable:
            continue
        except (ValueError, OSError, KeyError) as error:
            record.update(status="交付异常", notes=str(error))
        readme = project / "README.md"
        if not record.get('local_package_path'):
            record["guide"] = readme.read_text(encoding="utf-8-sig") if readme.is_file() else "暂无使用说明。"
        if entry['id'] in TOOL_GUIDES and not record.get('local_package_path'):
            group, description, usage = TOOL_GUIDES[entry['id']]
            record.update(group=group, description=description, guide=description + '\n\n' + usage)
            if entry['id'] == 'dingtalk_weekly_report_writer':
                record['dependencies'] = [pid for pid in (record.get('dependencies') or []) if pid != 'weekly_report_rules_skill']
        if entry['id'] == 'dingtalk_weekly_report_writer':
            record['dependencies'] = [pid for pid in (record.get('dependencies') or []) if pid != 'weekly_report_rules_skill']
        records.append(record)
    by_id = {}
    for row in records:
        if row['id'] in by_id:
            row.update(status='交付异常', notes='插件 ID 重复：' + row['id'])
            row['install'] = {'blocked_reason': row['notes']}
            by_id[row['id']].update(status='交付异常', notes=row['notes'], install=row['install'])
        else:
            by_id[row['id']] = row
    for row in records:
        install = row.get('install')
        if not install or not install.get('kind'):
            continue
        for ident in row.get('dependencies') or []:
            dependency = by_id.get(ident)
            if dependency and dependency.get('install', {}).get('kind') == install['kind']:
                if ident not in install['dependencies']:
                    install['dependencies'].append(ident)
            elif dependency:
                install['requirements'].append('配套运行环境需另选对应目标安装：' + dependency['name'])
    return records


def load(max_root):
    registry = source_registry(max_root)
    if registry.is_file():
        return live_catalog(registry)
    adjacent = Path(max_root).parent / 'Hosts/catalog.json'
    index = adjacent if adjacent.is_file() else resource("bundled_hosts/catalog.json")
    if not index.is_file():
        return []
    records = read_json(index)["projects"]
    for record in records:
        record.pop("project", None)
        if record.get("package"):
            from portable_catalog import safe_child
            package = safe_child(index.parent, record['package'])
            record["_package"] = str(package)
            if index == adjacent:
                if not package.is_file() or hashlib.sha256(package.read_bytes()).hexdigest() != record.get('package_sha256'):
                    record.update(status='交付异常', notes='插件库发布包校验不符', files={}, install={'blocked_reason': '发布包校验失败'})
        # Bind only adjacent, actual tool folders; never probe the developer's
        # absolute paths or count PyInstaller's extracted packages as installed.
        if record.get('install', {}).get('kind') == 'portable':
            parts = PurePosixPath(record.get('path', '')).parts
            if len(parts) == 3 and parts[0] == '小风工具箱' and not any(p in {'.', '..'} for p in parts):
                anchors = [Path(max_root).resolve().parent]
                if getattr(sys, 'frozen', False):
                    anchors.insert(0, Path(sys.executable).resolve().parent)
                extracted = Path(sys._MEIPASS).resolve() if hasattr(sys, '_MEIPASS') else None
                for anchor in anchors:
                    if extracted and anchor.is_relative_to(extracted):
                        continue
                    relative = PurePosixPath(record.get('local_package_path') or '/'.join(parts[1:]))
                    if relative.is_absolute() or '..' in relative.parts or ':' in str(relative) or '\\' in str(relative):
                        continue
                    candidate = anchor.joinpath(*relative.parts)
                    if not candidate.resolve().is_relative_to(anchor.resolve()):
                        continue
                    if candidate.is_dir():
                        record['_local_project'] = str(candidate)
                        break
    return records


def _package_bytes(record, target):
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, expected in sorted(record["files"].items()):
            path = Path(record["project"]) / name
            if not path.resolve().is_relative_to(Path(record["project"]).resolve()):
                raise ValueError("非法交付文件路径")
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError("文件已更新，请刷新插件列表再导出：" + name)
            archive.writestr(name, data)
        archive.writestr("小风工具箱_文件清单.json", json.dumps({k: record.get(k) for k in ("id", "name", "version", "dependencies", "files")}, ensure_ascii=False, indent=2).encode("utf-8"))
        archive.writestr("小风工具箱_安装说明.md", ("# " + record["name"] + "\n\n请通过小风工具箱选择目标、预览并安装。安装证明文件部署完成；宿主启用、运行环境和账户配置详见要求。\n\n" + '\n'.join(record.get('install', {}).get('requirements', [])) + '\n\n' + record["guide"]).encode("utf-8"))


def export(record, target):
    if not record.get("files"):
        raise ValueError("此项目没有有效交付文件。")
    target = Path(target).resolve()
    # User chooses an output folder, never overwrite a file silently.
    if target.exists():
        raise ValueError("文件已存在，请选择其他文件名。")
    with tempfile.TemporaryDirectory(prefix=".toolbox-export-", dir=target.parent) as scratch:
        staged = Path(scratch) / "payload.zip"
        if record.get("_package"):
            source = Path(record["_package"])
            if hashlib.sha256(source.read_bytes()).hexdigest() != record["package_sha256"]:
                raise ValueError("内置包校验失败，请重新获取应用。")
            shutil.copyfile(source, staged)
        else:
            _package_bytes(record, staged)
        with zipfile.ZipFile(staged) as archive:
            if archive.testzip():
                raise ValueError("压缩包校验失败")
        # Exclusive create keeps an existing destination intact even during a race.
        with target.open("xb") as output, staged.open("rb") as source:
            shutil.copyfileobj(source, output)
    return target


def prepare(registry, destination):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=False)
    records = live_catalog(registry)
    for record in records:
        if record["status"] in {"交付异常", "目录缺失"}:
            raise ValueError(record["name"] + "：" + record["status"])
        if record.get('install', {}).get('kind') == 'portable':
            entrypoints = record['install'].get('entrypoints', [])
            if len(entrypoints) != 1 or PurePosixPath(entrypoints[0]).suffix.lower() != '.exe':
                raise ValueError(record['name'] + '：独立软件必须有一个 EXE 主入口，禁止仅分发脚本。')
        if record["files"]:
            package = destination / (record["id"] + ".zip")
            export(record, package)
            record.update(package=package.name, package_sha256=hashlib.sha256(package.read_bytes()).hexdigest())
        record.pop("project", None)
    (destination / "catalog.json").write_text(json.dumps({"schema_version": 1, "projects": records}, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"projects": len(records), "packages": sum(bool(r.get("package")) for r in records), "hosts": categories(records),
            "categories": {name: sorted(r["id"] for r in records if r["host"] == name) for name in categories(records)}}
