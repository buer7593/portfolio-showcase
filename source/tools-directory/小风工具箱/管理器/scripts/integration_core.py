"""File installation adapters for Unity, Blender add-ons and portable tools.

The module never launches a host or executes a package. Preview and detection are
read-only. A receipt proves file installation, not successful host execution.
"""
from __future__ import annotations

from contextlib import contextmanager
import copy
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import uuid
import zipfile


STATE_DIR = ".xiaofeng-toolbox"
KINDS = {"unity", "blender", "painter", "portable"}


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _relative(value):
    if not isinstance(value, str) or not value or "\\" in value or ":" in value:
        raise ValueError(f"非法相对路径: {value!r}")
    path = PurePosixPath(value)
    if path.is_absolute() or any(p in ("", ".", "..") for p in value.split("/")):
        raise ValueError(f"路径越界: {value!r}")
    for part in path.parts:
        if part.endswith((".", " ")) or any(ord(c) < 32 or c in '<>"|?*' for c in part):
            raise ValueError(f"非法路径字符: {value!r}")
        if part.split(".")[0].upper() in {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}:
            raise ValueError(f"保留路径名称: {value!r}")
    if path.parts[0].casefold() == STATE_DIR.casefold():
        raise ValueError("插件文件不能覆盖安装管理记录")
    return path.as_posix()


def _no_links(path):
    """Also reject Windows junctions, including a linked target ancestor."""
    path = Path(os.path.abspath(path))
    for part in (path, *path.parents):
        try:
            info = part.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
            raise ValueError(f"安装路径不能包含链接或目录联接: {part}")
    return path


def _under(root, relative, *, internal=False):
    if not internal:
        relative = _relative(relative)
    path = _no_links(Path(root) / relative)
    if not path.is_relative_to(Path(root)):
        raise ValueError("安装文件超出目标目录")
    return path


def _file_hash(path):
    path = _no_links(path)
    if not path.exists():
        return None
    if not path.is_file():
        raise ValueError(f"目标应为文件: {path}")
    return _digest(path.read_bytes())


def _target(target, kind, *, check_running=True):
    if kind not in KINDS:
        raise ValueError(f"不支持的安装类型: {kind}")
    if target is None or not str(target).strip():
        raise ValueError("请先选择安装目标")
    root = _no_links(target)
    if root.exists() and not root.is_dir():
        raise ValueError("安装目标必须是目录")
    if kind == "unity":
        if not _under(root, "Assets").is_dir() or not _under(root, "ProjectSettings/ProjectVersion.txt").is_file():
            raise ValueError("请选择包含 Assets 和 ProjectSettings/ProjectVersion.txt 的 Unity 工程")
        if check_running and _under(root, "Temp/UnityLockfile").exists():
            raise ValueError("Unity 工程正在运行或有运行锁；关闭该工程后再安装")
    return root


def _state_path(root):
    return _under(root, STATE_DIR + "/installed.json", internal=True)


def _read_state(root):
    path = _state_path(root)
    if not path.exists():
        return {"schema": 1, "plugins": {}}
    value = json.loads(path.read_text(encoding="utf-8"))
    if value.get("schema") != 1 or not isinstance(value.get("plugins"), dict):
        raise ValueError("安装记录格式无效，未改动目标文件")
    for record in value["plugins"].values():
        for name in record.get("files", {}):
            _relative(name)
    return value


def _version(record):
    value = record.get("version") or record.get("release_version")
    return str(value).strip() if value else ""


def _check_unity_packages(root, record):
    required = record["install"].get("required_unity_packages", [])
    if not required:
        return
    if not isinstance(required, list) or not all(isinstance(name, str) and name for name in required):
        raise ValueError("Unity 包依赖声明无效")
    path = _under(root, "Packages/manifest.json")
    dependencies = {}
    if path.exists():
        manifest = json.loads(path.read_text(encoding="utf-8-sig"))
        dependencies = manifest.get("dependencies", {})
        if not isinstance(dependencies, dict):
            raise ValueError("目标工程 Packages/manifest.json 的依赖格式无效")
    missing = [name for name in required if not dependencies.get(name)]
    if missing:
        raise ValueError(f"{record.get('name', record['id'])} 缺少 Unity 包依赖: {', '.join(missing)}；请先在该工程安装依赖")


def _contract(record, kind):
    install = record.get("install") or {}
    if install.get("kind") != kind:
        raise ValueError("目标类型不同" if install.get("kind") else "未接入安装")
    if install.get("blocked_reason"):
        raise ValueError(str(install["blocked_reason"]))
    if not record.get("id") or not _version(record):
        raise ValueError("插件缺少明确版本或发行版本")
    files = install.get("files")
    if not isinstance(files, list) or not files:
        raise ValueError("插件没有可安装文件")
    seen = set()
    for entry in files:
        _relative(entry["source"])
        name = _relative(entry["target"])
        if kind == "unity" and not name.startswith("Assets/"):
            raise ValueError("Unity 插件只能安装到工程 Assets 内")
        if name.casefold() in seen:
            raise ValueError(f"插件内重复目标文件: {name}")
        seen.add(name.casefold())
        if not re.fullmatch(r"[0-9a-fA-F]{64}", str(entry.get("sha256", ""))):
            raise ValueError(f"插件缺少文件校验值: {name}")
    return install


class _Sources:
    def __init__(self):
        self.archives = {}

    def close(self):
        for archive in self.archives.values():
            archive.close()

    def read(self, record, entry):
        name = _relative(entry["source"])
        if record.get("_package"):
            package = _no_links(record["_package"])
            key = (str(package), record.get("package_sha256"))
            if key not in self.archives:
                expected = record.get("package_sha256")
                if not expected or _file_hash(package) != expected:
                    raise ValueError(f"安装包缺失或校验失败: {record['id']}")
                archive = zipfile.ZipFile(package)
                try:
                    seen = set()
                    for info in archive.infolist():
                        member = info.filename.rstrip("/") if info.is_dir() else info.filename
                        _relative(member)
                        if member.casefold() in seen:
                            raise ValueError("安装包包含重复文件")
                        seen.add(member.casefold())
                        mode = info.external_attr >> 16
                        if stat.S_ISLNK(mode) or (stat.S_IFMT(mode) and not (stat.S_ISREG(mode) or stat.S_ISDIR(mode))):
                            raise ValueError("安装包包含链接或特殊文件")
                    self.archives[key] = archive
                except Exception:
                    archive.close()
                    raise
            archive = self.archives[key]
            info = archive.getinfo(name)
            if info.is_dir():
                raise ValueError("安装来源必须是文件")
            data = archive.read(name)
        else:
            if not record.get("project"):
                raise ValueError(f"插件缺少安装来源: {record['id']}")
            project = _no_links(record["project"])
            data = _under(project, name).read_bytes()
        if _digest(data) != entry["sha256"].lower():
            raise ValueError(f"发布文件校验失败: {record['id']} / {name}")
        return data


def _folder_meta(name, file_names, root):
    return name.endswith(".meta") and (
        _under(root, name[:-5]).is_dir()
        or any(n.startswith(name[:-5] + "/") for n in file_names)
    )


def statuses(records, target, kind):
    """Return installed version/status based on bytes; never create directories."""
    target_error = ""
    try:
        root = _target(target, kind, check_running=False)
        state = _read_state(root)
    except (ValueError, OSError, json.JSONDecodeError) as error:
        root, state, target_error = None, {"plugins": {}}, str(error)
    result = []
    for record in records:
        ident = record.get("id", "")
        row = {"id": ident, "installed": "", "status": "未安装", "detected": False, "managed": False, "note": ""}
        install = record.get("install") or {}
        try:
            _contract(record, kind)
        except (ValueError, KeyError) as error:
            row.update(status="目标类型不同" if install.get("kind") and install["kind"] != kind else "未接入安装", note=str(error))
            result.append(row)
            continue
        if root is None:
            row.update(status="待选择目标", note=target_error)
            result.append(row)
            continue
        try:
            receipt = state["plugins"].get(ident)
            names = [f["target"] for f in install["files"]]
            present, mismatches = [], []
            for entry in install["files"]:
                current = _file_hash(_under(root, entry["target"]))
                present.append(current is not None)
                if current and current != entry["sha256"].lower() and not _folder_meta(entry["target"], names, root):
                    mismatches.append(entry["target"])
            row["detected"] = any(present)
            row["managed"] = bool(receipt and receipt.get("kind") == kind)
            if receipt and receipt.get("kind") != kind:
                row.update(status="目标类型不同", note="同名插件的安装记录属于其他目标类型")
            elif receipt:
                row["installed"] = receipt.get("version", "")
                old_files = receipt.get("files", {})
                missing = [n for n in old_files if _file_hash(_under(root, n)) is None]
                altered = [n for n, sha in old_files.items() if _file_hash(_under(root, n)) not in (None, sha)]
                if missing:
                    row.update(status="需修复", note="已安装文件缺失: " + ", ".join(missing[:3]))
                elif altered:
                    row.update(status="文件已变更", note="已安装文件与安装记录不同: " + ", ".join(altered[:3]))
                elif receipt.get("version") != _version(record):
                    row.update(status="可更新", note="目录提供了不同版本，可预览更新内容")
                elif not all(present):
                    row.update(status="需修复", note="当前版本所需文件缺失")
                elif mismatches:
                    row.update(status="可更新", note="目录发行文件已更新")
                else:
                    row.update(status="已安装", note="安装文件核对通过")
            elif all(present) and not mismatches:
                row.update(status="已安装", installed=_version(record), note="现有文件与当前版本核对通过")
            elif any(present):
                row.update(status="文件已变更" if all(present) else "需修复", note="目标存在不同或不完整的插件文件，请先预览")
        except (ValueError, OSError) as error:
            row.update(status="需修复", note=str(error))
        result.append(row)
    return result


def library_statuses(records, target, kind):
    """Library view also recognizes portable programs in known local folders.

    This never changes the target of an installation. Host plug-ins still need
    to be detected in their host, and embedded ZIPs are not local installations.
    """
    rows = statuses(records, target, kind)
    if kind != 'portable':
        return rows
    for record, row in zip(records, rows):
        install = record.get('install') or {}
        if row['status'] == '已安装' and install.get('entrypoints'):
            try:
                root = _target(target, kind, check_running=False)
                entries = [_under(root, name) for name in install['entrypoints']]
                row.update(location=str(entries[0].parent), entrypoints=[str(path) for path in entries])
            except (ValueError, OSError):
                pass
        if row['status'] not in {'未安装', '待选择目标'}:
            continue
        if row['status'] == '待选择目标' and target is not None and str(target).strip():
            continue  # Do not conceal an invalid user-selected target.
        project = record.get('_local_project') or (record.get('project') if not record.get('_package') else None)
        if not project or not install.get('entrypoints'):
            continue
        try:
            _contract(record, kind)
            local_root = _no_links(project)
            sources = {entry['target']: entry['source'] for entry in install['files']}
            entries = [_under(local_root, sources[name]) for name in install['entrypoints']]
            if not entries or not all(path.is_file() for path in entries):
                continue
            mapped = copy.deepcopy(record)
            for entry in mapped['install']['files']:
                entry['target'] = entry['source']
            found = statuses([mapped], local_root, kind)[0]
            if not found['detected']:
                continue
            original_status = row['status']
            row.update(found, existing_local=True, location=str(local_root),
                       entrypoints=[str(path) for path in entries], target_status=original_status)
            if row['status'] == '已安装':
                row['note'] = '已在本机目录找到此版本。安装操作仍使用右侧所选目标；无需重复安装即可使用现有工具。'
        except (ValueError, OSError, KeyError, TypeError) as error:
            row['note'] = '本机工具目录无法核对：' + str(error)
    return rows


def create_plan(records, ids, target, kind):
    """Freeze source contracts, target hashes and installation receipt bytes."""
    root = _target(target, kind)
    by_id = {}
    for record in records:
        if record["id"] in by_id:
            raise ValueError(f"重复插件 ID: {record['id']}")
        by_id[record["id"]] = record
    requested = list(dict.fromkeys(ids))
    if not requested:
        raise ValueError("请先选择插件")
    selected, visiting = [], set()

    def visit(ident):
        if ident in visiting:
            raise ValueError(f"插件依赖存在循环: {ident}")
        if ident in selected:
            return
        if ident not in by_id:
            raise ValueError(f"缺少依赖或插件: {ident}")
        install = _contract(by_id[ident], kind)
        if kind == "unity":
            _check_unity_packages(root, by_id[ident])
        visiting.add(ident)
        for dependency in install.get("dependencies", []):
            if dependency in by_id:
                other_kind = (by_id[dependency].get("install") or {}).get("kind")
                if other_kind and other_kind != kind:
                    raise ValueError(f"依赖 {dependency} 需要 {other_kind} 安装目标；请为其单独选择目标部署")
            visit(dependency)
        visiting.remove(ident)
        selected.append(ident)

    for ident in requested:
        visit(ident)
    state = _read_state(root)
    files, owners, warnings, plugins = {}, {}, [], {}
    sources = _Sources()
    try:
        for ident in selected:
            record = by_id[ident]
            install = record["install"]
            names = [f["target"] for f in install["files"]]
            plugin_files = {}
            for entry in install["files"]:
                source_data = sources.read(record, entry)
                name = _relative(entry["target"])
                key = name.casefold()
                dest = _under(root, name)
                before = _file_hash(dest)
                after = _digest(source_data)
                preserve_meta = before is not None and _folder_meta(name, names, root)
                if preserve_meta and before != after:
                    after = before
                    warnings.append(f"保留工程现有文件夹 GUID: {name}")
                if key in files and files[key]["after"] != after:
                    raise ValueError(f"多个插件对同一文件提供不同内容: {name}")
                if key in files and files[key]["target"] != name:
                    raise ValueError(f"目标路径大小写不一致: {name}")
                for other_id, other in state["plugins"].items():
                    for other_name, sha in other.get("files", {}).items():
                        if other_id not in selected and other_name.casefold() == key and sha != after:
                            raise ValueError(f"文件由其他插件使用，不能覆盖: {name} ({other_id})")
                files[key] = {"target": name, "before": before, "after": after, "plugin": ident,
                              "source": entry["source"], "source_sha256": entry["sha256"].lower(),
                              "preserve_meta": preserve_meta,
                              "action": "unchanged" if before == after else "add" if before is None else "update"}
                owners.setdefault(key, []).append(ident)
                plugin_files[name] = after
                if before is not None and before != after:
                    warnings.append(f"将备份并替换现有文件: {name}")
            previous = state["plugins"].get(ident)
            if previous and previous.get("kind") != kind:
                raise ValueError(f"同名插件已经安装到其他目标类型: {ident}")
            # Obsolete files remain managed until the publisher provides an
            # explicit migration. Never silently delete a user's old file.
            retired = {n: sha for n, sha in (previous or {}).get("files", {}).items() if n not in plugin_files}
            if retired:
                warnings.append(f"{record.get('name', ident)} 的旧版额外文件保留，本次不删除")
            plugins[ident] = {"name": record.get("name", ident), "version": _version(record),
                              "kind": kind, "files": {**retired, **plugin_files}}
            warnings.extend(str(n) for n in install.get("requirements", []))
    finally:
        sources.close()
    # A file path cannot also be an ancestor of another installed file.
    keys = set(files)
    for key in keys:
        if any(parent.as_posix() in keys for parent in PurePosixPath(key).parents if parent.as_posix() != "."):
            raise ValueError("安装目标包含文件与目录冲突")
    source_records = []
    for ident in selected:
        record = by_id[ident]
        frozen = {key: copy.deepcopy(record[key]) for key in
                  ("id", "name", "host", "version", "release_version", "install", "package_sha256") if key in record}
        for key in ("project", "_package"):
            if record.get(key):
                frozen[key] = str(_no_links(record[key]))
        source_records.append(frozen)
    return {"schema": 1, "kind": kind, "target": str(root), "requested": requested,
            "selected": selected, "ids": selected, "records": source_records,
            "plugins": plugins, "changes": [{**value, "owners": owners[key]} for key, value in files.items()],
            "warnings": list(dict.fromkeys(warnings)), "state_sha256": _file_hash(_state_path(root)),
            "state_changed": any(state["plugins"].get(i) != plugins[i] for i in selected)}


def describe_plan(plan):
    labels = {"add": "新增", "update": "更新", "unchanged": "已一致"}
    lines = [f"安装目标: {plan['target']}", f"插件数量: {len(plan['selected'])}"]
    for ident in plan["selected"]:
        record = plan["plugins"][ident]
        lines.append(f"{record['name']}  {record['version']}")
    lines.append("")
    lines.extend(f"{labels.get(f['action'], f['action'])}: {f['target']}" for f in plan["changes"])
    if plan["warnings"]:
        lines.extend(["", "说明:", *plan["warnings"]])
    lines.append("\n安装成功表示文件部署完成，插件是否可运行仍由对应软件检查。")
    return "\n".join(lines)


def _ensure_dirs(path, root, created):
    path = _no_links(path)
    missing = []
    while not path.exists():
        if not path.is_relative_to(root) and not root.is_relative_to(path):
            raise ValueError("创建目录超出安装目标及其父级")
        missing.append(path)
        path = path.parent
    for directory in reversed(missing):
        directory.mkdir()
        created.append(str(directory))


def _atomic_write(path, data, root, created):
    path = _no_links(path)
    _ensure_dirs(path.parent, root, created)
    temp = path.with_name(path.name + ".xf-" + uuid.uuid4().hex + ".tmp")
    try:
        with temp.open("xb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        _no_links(path)
        os.replace(temp, path)
    finally:
        if temp.exists():
            temp.unlink()


@contextmanager
def _locked(root, created):
    directory = _under(root, STATE_DIR, internal=True)
    _ensure_dirs(directory, root, created)
    lock = directory / "install.lock"
    try:
        handle = lock.open("xb")
    except FileExistsError as error:
        raise ValueError("已有安装或恢复任务正在执行；请等待，异常中断时保留记录供检查") from error
    try:
        with handle:
            handle.write(str(os.getpid()).encode("ascii"))
        yield
    finally:
        lock.unlink(missing_ok=True)


def _clean_created(created, root):
    for name in reversed(created):
        path = _no_links(name)
        if not path.is_relative_to(root) or path == root:
            continue
        try:
            path.rmdir()  # Only empty directories created by this transaction.
        except OSError:
            pass


def apply_plan(plan):
    root = _target(plan["target"], plan["kind"])
    if plan.get("schema") != 1:
        raise ValueError("安装预览版本无效")
    # All validation occurs before the first target write.
    current = create_plan(plan["records"], plan["requested"], root, plan["kind"])
    if current != plan:
        raise ValueError("安装来源、目标或安装记录在预览后发生变化，请重新预览")
    changes = [f for f in plan["changes"] if f["action"] != "unchanged"]
    if not changes and not plan["state_changed"]:
        return {"status": "无需更改", "transaction": None, "changed": 0}
    created = []
    with _locked(root, created):
        if create_plan(plan["records"], plan["requested"], root, plan["kind"]) != plan:
            raise ValueError("目标在开始安装前发生变化，请重新预览")
        ident = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + uuid.uuid4().hex[:12]
        folder = _under(root, STATE_DIR + "/transactions/" + ident, internal=True)
        _ensure_dirs(folder, root, created)
        journal_path = folder / "transaction.json"
        state_path = _state_path(root)
        old_state = state_path.read_bytes() if state_path.exists() else None
        state = _read_state(root)
        state["plugins"].update(plan["plugins"])
        new_state = _json_bytes(state)
        journal = {"schema": 1, "id": ident, "status": "prepared", "kind": plan["kind"],
                   "time": datetime.now(timezone.utc).isoformat(), "plugins": plan["selected"],
                   "target": str(root), "files": [], "state_before": old_state.hex() if old_state is not None else None,
                   "state_after_sha256": _digest(new_state), "created_dirs": created}
        sources = _Sources()
        applied = []
        state_written = False
        try:
            by_id = {r["id"]: r for r in plan["records"]}
            payloads = []
            for index, change in enumerate(changes):
                data = sources.read(by_id[change["plugin"]], {"source": change["source"], "sha256": change["source_sha256"]})
                dest = _under(root, change["target"])
                if _file_hash(dest) != change["before"]:
                    raise ValueError("安装目标已变化，请重新预览")
                backup = f"backup/{index:06d}.bin" if change["before"] is not None else None
                if backup:
                    old_bytes = dest.read_bytes()
                    if _digest(old_bytes) != change["before"]:
                        raise ValueError("备份前目标文件发生变化，请重新预览")
                    _atomic_write(folder / backup, old_bytes, root, created)
                journal["files"].append({"target": change["target"], "before": change["before"], "after": change["after"], "backup": backup})
                payloads.append((change, data))
            _atomic_write(journal_path, _json_bytes(journal), root, created)
            for change, data in payloads:
                dest = _under(root, change["target"])
                if _file_hash(dest) != change["before"]:
                    raise ValueError("安装过程中目标文件发生变化")
                _atomic_write(dest, data, root, created)
                applied.append(change["target"])
            if _file_hash(state_path) != plan["state_sha256"]:
                raise ValueError("安装过程中安装记录发生变化")
            _atomic_write(state_path, new_state, root, created)
            state_written = True
            journal.update(status="completed", created_dirs=list(created))
            _atomic_write(journal_path, _json_bytes(journal), root, created)
        except Exception as error:
            recovery_errors = []
            for entry in reversed(journal["files"]):
                if entry["target"] not in applied:
                    continue
                try:
                    dest = _under(root, entry["target"])
                    if _file_hash(dest) != entry["after"]:
                        raise ValueError("文件已被其他程序更改")
                    if entry["backup"]:
                        _atomic_write(dest, (folder / entry["backup"]).read_bytes(), root, created)
                    else:
                        dest.unlink()
                except Exception as recovery_error:
                    recovery_errors.append(f"{entry['target']}: {recovery_error}")
            if state_written:
                try:
                    if _file_hash(state_path) != _digest(new_state):
                        raise ValueError("安装记录已被其他任务更改")
                    if old_state is None:
                        state_path.unlink()
                    else:
                        _atomic_write(state_path, old_state, root, created)
                except Exception as recovery_error:
                    recovery_errors.append(str(recovery_error))
            journal.update(status="recovery_required" if recovery_errors else "failed_restored", error=str(error), recovery_errors=recovery_errors, created_dirs=list(created))
            _atomic_write(journal_path, _json_bytes(journal), root, created)
            _clean_created(created, root)
            raise ValueError(f"安装失败，{'需检查恢复记录' if recovery_errors else '已恢复本次文件改动'}: {error}") from error
        finally:
            sources.close()
    return {"status": "已安装", "transaction": ident, "changed": len(changes), "target": str(root)}


def list_transactions(target):
    if target is None or not str(target).strip():
        return []
    root = _no_links(target)
    folder = _under(root, STATE_DIR + "/transactions", internal=True)
    if not folder.is_dir():
        return []
    result = []
    for path in sorted(folder.glob("*/transaction.json"), reverse=True):
        _no_links(path)
        value = json.loads(path.read_text(encoding="utf-8"))
        result.append({k: value.get(k) for k in ("id", "status", "kind", "time", "plugins", "target")})
    return result


def rollback(target, transaction_id):
    if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}", str(transaction_id)):
        raise ValueError("恢复记录 ID 无效")
    root = _no_links(target)
    folder = _under(root, STATE_DIR + "/transactions/" + transaction_id, internal=True)
    journal_path = folder / "transaction.json"
    journal = json.loads(_no_links(journal_path).read_text(encoding="utf-8"))
    root = _target(root, journal["kind"])
    if journal.get("target") != str(root) or journal.get("id") != transaction_id:
        raise ValueError("恢复记录与当前安装目标不一致")
    if journal["status"] == "rolled_back":
        return {"status": "已恢复", "transaction": transaction_id, "changed": 0}
    if journal["status"] != "completed":
        raise ValueError("该记录不是可恢复的完整安装")
    created = []
    with _locked(root, created):
        state_path = _state_path(root)
        if _file_hash(state_path) != journal["state_after_sha256"]:
            raise ValueError("安装记录在本次安装后发生变化，请先恢复后续安装")
        backups = {}
        installed_bytes = {}
        for entry in journal["files"]:
            dest = _under(root, entry["target"])
            if _file_hash(dest) != entry["after"]:
                raise ValueError(f"安装后文件已变化，未执行恢复: {entry['target']}")
            installed_bytes[entry["target"]] = dest.read_bytes()
            if entry["backup"]:
                backup = _under(folder, entry["backup"])
                data = backup.read_bytes()
                if _digest(data) != entry["before"]:
                    raise ValueError("恢复备份校验失败")
                backups[entry["target"]] = data
        old_state = state_path.read_bytes()
        restored = []
        state_written = False
        try:
            for entry in reversed(journal["files"]):
                dest = _under(root, entry["target"])
                if _file_hash(dest) != entry["after"]:
                    raise ValueError("恢复过程中目标发生变化")
                if entry["target"] in backups:
                    _atomic_write(dest, backups[entry["target"]], root, created)
                else:
                    dest.unlink()
                restored.append(entry)
            if _file_hash(state_path) != journal["state_after_sha256"]:
                raise ValueError("恢复过程中安装记录发生变化")
            if journal["state_before"] is None:
                state_path.unlink()
            else:
                _atomic_write(state_path, bytes.fromhex(journal["state_before"]), root, created)
            state_written = True
            journal["status"] = "rolled_back"
            _atomic_write(journal_path, _json_bytes(journal), root, created)
        except Exception:
            for entry in reversed(restored):
                dest = _under(root, entry["target"])
                if _file_hash(dest) != entry["before"]:
                    raise ValueError("恢复过程遇到外部修改，已保留事务与备份供检查")
                _atomic_write(dest, installed_bytes[entry["target"]], root, created)
            if state_written:
                _atomic_write(state_path, old_state, root, created)
            raise
        _clean_created(journal.get("created_dirs", []), root)
    return {"status": "已恢复", "transaction": transaction_id, "changed": len(journal["files"])}
