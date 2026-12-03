"""Declarative Max file installer. Never executes a plugin or its installer."""
from __future__ import annotations

import base64
import contextlib
import ctypes
import datetime as dt
import hashlib
import json
import os
from pathlib import Path, PureWindowsPath
import re
import subprocess
import uuid

MANIFEST = "插件安装清单.json"
MANAGER = "Max插件统一安装器"
ROOTS = {"scripts", "startup", "macros", "icons", "usericons", "max_plugins", "max_scripts", "max_startup"}


class InstallError(ValueError):
    pass


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InstallError("JSON 重复字段：" + key)
        result[key] = value
    return result


def read_json(path, default=None):
    path = Path(path)
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=_unique)
    except (ValueError, UnicodeError) as exc:
        raise InstallError(f"JSON 无效：{path}: {exc}") from exc


def _no_links(path):
    for part in [path] + list(path.parents):
        if part.exists() and (part.is_symlink() or
                getattr(part.stat(), "st_file_attributes", 0) & 0x400):
            raise InstallError("不允许链接或目录联接：" + str(part))


def safe_path(root, relative):
    if not isinstance(relative, str) or not relative or "\\" in relative:
        raise InstallError("路径必须使用非空相对路径和 / 分隔符")
    parts = relative.split("/")
    if PureWindowsPath(relative).is_absolute() or any(
            p in ("", ".", "..") or re.search(r'[<>:"|?*\x00-\x1f]', p) or p.endswith((".", " "))
            or re.match(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", p)
            for p in parts):
        raise InstallError("非法相对路径：" + relative)
    root = Path(root).absolute()
    path = root.joinpath(*parts)
    _no_links(path)
    if not path.resolve().is_relative_to(root.resolve()):
        raise InstallError("路径越界：" + relative)
    return path


def _blob(path):
    path = Path(path)
    _no_links(path)
    if path.exists() and not path.is_file():
        raise InstallError("目标不是文件：" + str(path))
    return path.read_bytes() if path.exists() else None


def _hash(path):
    value = _blob(path)
    return digest(value) if value is not None else None


def _identity(row):
    if not isinstance(row, dict) or not all(isinstance(row.get(k), str) and row[k] for k in ("category", "macro")):
        raise InstallError("工具栏条目缺少 category / macro")
    return (row["category"], row["macro"])


def discover(max_root):
    """Strict validation retained for release checks and existing API callers."""
    from catalog import scan_catalog
    plugins, missing, issues = scan_catalog(max_root)
    errors = [row for row in issues if row.get("kind") != "inventory"]
    if errors:
        raise InstallError("\n".join(row["name"] + "：" + row["message"] for row in errors))
    return plugins, missing


def _ordered(plugins, ids):
    result, visiting = [], set()
    def visit(pid):
        if pid not in plugins:
            raise InstallError("未知插件：" + pid)
        if pid in visiting:
            raise InstallError("插件依赖成环：" + pid)
        if pid in result:
            return
        visiting.add(pid)
        for dep in plugins[pid].get("dependencies", []):
            visit(dep)
        visiting.remove(pid)
        result.append(pid)
    for pid in ids:
        visit(pid)
    return result


def _state_path(profile):
    return safe_path(profile, "scripts/XxPluginManager/installed.json")


def _state(profile):
    state = read_json(_state_path(profile), {"schema_version": 1, "plugins": {}})
    if not isinstance(state, dict) or state.get("schema_version") != 1 or not isinstance(state.get("plugins"), dict):
        raise InstallError("已安装记录格式不正确")
    return state


def _version(p):
    match = re.match(r"v?(\d+(?:\.\d+)*)", p["version"])
    if not match:
        raise InstallError("版本必须以数字版本号开头：" + p["version"])
    numbers = tuple(int(n) for n in match.group(1).split("."))
    return numbers + (0,) * max(0, 4 - len(numbers)), p["release_revision"]


def find_max_install(year):
    """Read only: resolve the selected year from Autodesk's key or standard path."""
    if not re.fullmatch(r"20\d{2}", str(year)):
        return None
    candidates = []
    if os.name == "nt":
        import winreg
        try:
            key = r"SOFTWARE\Autodesk\3dsMax" + "\\" + str(int(year) - 1998) + ".0"
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key) as handle:
                candidates.append(Path(winreg.QueryValueEx(handle, "Installdir")[0]))
        except OSError:
            pass
        for env in ("ProgramW6432", "ProgramFiles"):
            if os.environ.get(env):
                candidates.append(Path(os.environ[env]) / "Autodesk" / ("3ds Max " + str(year)))
    return next((p for p in candidates if (p / "3dsmax.exe").is_file()), None)


def _script_text(path):
    data = _blob(path)
    if data is None:
        return ""
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("gb18030", errors="replace")


def _disk_macros(root):
    result = {}
    if not root.is_dir():
        return result
    for path in root.glob("*.mcr"):
        # Inspect declarations only; never fileIn/execute a discovered macro.
        value = _script_text(path)
        for match in re.finditer(r'\bmacroScript\s+(\w+)\s+(.*?)(?=\(|\bmacroScript\b|$)', value, re.I | re.S):
            category = re.search(r'\bcategory\s*:\s*"([^"\r\n]+)"', match.group(2), re.I)
            if category:
                result.setdefault((category.group(1), match.group(1)), []).append(str(path))
    return result


def _legacy_observation(p, roots, macro_index, toolbar_rows):
    files, missing, unresolved, code_files = [], [], [], []
    exact = True
    for item in p["files"]:
        if item["target_root"] not in roots:
            unresolved.append(item["target_root"] + "/" + item["target"])
            exact = False
            continue
        path = safe_path(roots[item["target_root"]], item["target"])
        if not path.is_file():
            missing.append(str(path))
            exact = False
            continue
        files.append(str(path))
        if item["target_root"] not in {"icons", "usericons"} and path.suffix.lower() in (".ms", ".mcr", ".py", ".dll", ".gup", ".dlm", ".dlo", ".dlu"):
            code_files.append(str(path))
        if exact and _blob(path) != _payload(p, item, roots):
            exact = False
    identities = [_identity(row) for row in p.get("toolbar", [])]
    macros = sorted({path for identity in identities for path in macro_index.get(identity, [])})
    registered = [identity for identity in identities if identity in toolbar_rows]
    # Icon files and stale toolbar rows by themselves do not establish installation.
    detected = bool(code_files or macros)
    note = "检测到旧脚本/宏；没有统一安装记录，不代表未安装。版本与完整性待核对。"
    if exact and detected:
        status, version, note = "已安装 · 未纳管", p["version"], "当前清单全部文件内容一致；尚未建立统一安装记录。"
    elif detected:
        status, version = "已安装 · 未纳管", "待核对"
    elif unresolved:
        status, version, note = "待指定 Max 目录", "—", "缺少对应程序目录，无法核对原生插件，不能判定未安装。"
    elif registered:
        status, version, note = "仅有图标登记", "—", "有工具栏记录，但没有找到对应脚本或宏文件。"
    else:
        status, version, note = "未检测到安装", "—", "在当前选择的 Max 目录没有找到此插件的脚本或宏；其他用户/版本目录未核对。"
    return {"installed": version, "status": status, "managed": False, "detected": detected,
            "version_verified": bool(exact and detected), "note": note,
            "evidence": {"files": files, "macro_files": macros, "toolbar_registered": bool(registered),
                         "different_layout_or_missing": missing, "unresolved_targets": unresolved}}


def statuses(plugins, profile, max_install=None, year=None):
    installed = _state(profile)["plugins"]
    registry = read_json(Path(profile) / "scripts/startup/XxTools_QtToolbar/registry.json", [])
    identities = {_identity(row) for row in registry} if isinstance(registry, list) else set()
    if year is None:
        match = re.search(r"(20\d{2})\s*-\s*64bit", str(profile), re.I)
        year = match.group(1) if match else None
    max_install = max_install or (find_max_install(year) if year else None)
    roots = _roots(profile, max_install)
    macro_index = _disk_macros(roots["macros"])
    rows = []
    for pid, p in plugins.items():
        old = installed.get(pid)
        if old:
            adoption = old.get("adoption")
            if adoption:
                baseline = {**old.get("files", {}), **adoption.get("observed_files", {})}
                intact = bool(baseline) and all(_hash(Path(k)) == v for k, v in baseline.items())
                verified = bool(adoption.get("version_verified")) and intact
                if not intact:
                    status = "文件已变化/缺失"
                elif not verified:
                    status = "已纳管 · 版本未确认"
                elif _version(p) > _version(old):
                    status = "可更新"
                elif _version(p) < _version(old) or old["fingerprint"] != p["_fingerprint"]:
                    status = "发布冲突/禁止降级"
                else:
                    status = "最新"
                if intact and any(_identity(row) not in identities for row in p.get("toolbar", [])):
                    status += " · 图标待补"
                rows.append({"id": pid, "name": p["name"], "version": p["version"],
                             "installed": old["version"] if adoption.get("version_verified") else "未确认",
                             "installed_revision": old.get("release_revision"),
                             "status": status, "managed": True,
                             "detected": any(Path(k).is_file() for k in baseline
                                             if Path(k).suffix.lower() in (".ms", ".mcr", ".py", ".gup", ".dll", ".dlm", ".dlo", ".dlu")),
                             "version_verified": verified, "note": adoption["note"],
                             "evidence": {"files": list(baseline)}})
                continue
            if old.get("fingerprint") == p["_fingerprint"]:
                status = "最新" if all(_hash(Path(k)) == v for k, v in old.get("files", {}).items()) else "文件已变化/缺失"
                if status == "最新" and any(_identity(row) not in identities for row in p.get("toolbar", [])):
                    status = "工具栏登记缺失"
            else:
                status = "可更新" if _version(p) > _version(old) else "发布冲突/禁止降级"
            observed = {"installed": old["version"], "status": status, "managed": True,
                        "installed_revision": old.get("release_revision"),
                        "detected": any(Path(k).is_file() for k in old.get("files", {})
                                        if Path(k).suffix.lower() in (".ms", ".mcr", ".py", ".gup", ".dll", ".dlm", ".dlo", ".dlu")),
                        "version_verified": status == "最新", "note": "已有统一安装记录；当前状态按记录及磁盘文件核对。",
                        "evidence": {"files": list(old.get("files", {}))}}
        else:
            observed = _legacy_observation(p, roots, macro_index, identities)
            if observed.get("version_verified"):
                observed["installed_revision"] = p.get("release_revision")
        rows.append({"id": pid, "name": p["name"], "version": p["version"], **observed})
    return rows


def _roots(profile, max_install):
    profile = Path(profile).absolute()
    roots = {"scripts": profile / "scripts", "startup": profile / "scripts/startup",
             "macros": profile / "usermacros", "icons": profile / "scripts/startup/XxTools_QtToolbar", "usericons": profile / "usericons"}
    if max_install:
        app = Path(max_install).absolute()
        roots.update(max_plugins=app / "plugins", max_scripts=app / "scripts", max_startup=app / "scripts/startup")
    return roots


def _expand(text, roots):
    for key, path in roots.items():
        text = text.replace("{{" + key + "}}", path.as_posix())
    if re.search(r"\{\{\w+\}\}", text):
        raise InstallError("文本模板存在未解析的安装路径")
    return text


def _payload(p, item, roots):
    if "text" in item:
        return _expand(item["text"], roots).encode(item.get("encoding", "utf-8-sig"))
    source = safe_path(p["_project"], item["source"])
    data = source.read_bytes()
    if digest(data) != item["sha256"]:
        raise InstallError("源文件在预览期间变化：" + str(source))
    if item.get("replace"):
        encoding = item.get("encoding", "utf-8-sig")
        value = data.decode(encoding)
        for change in item["replace"]:
            if value.count(change["old"]) != change.get("count", 1):
                raise InstallError("精确替换计数不匹配：" + str(source))
            value = value.replace(change["old"], _expand(change["new"], roots))
        data = value.encode(encoding)
    return data


def _max_running():
    if os.name != "nt":
        return False
    output = subprocess.check_output(["tasklist", "/FI", "IMAGENAME eq 3dsmax.exe", "/FO", "CSV", "/NH"],
                                     creationflags=0x08000000).decode("mbcs", errors="replace")
    return '"3dsmax.exe"' in output.lower()


def create_plan(plugins, ids, profile, year="2022", max_install=None):
    selected = _ordered(plugins, ids)
    if not selected:
        raise InstallError("请至少选择一个插件")
    roots = _roots(profile, max_install)
    native = any(plugins[pid].get("requires_max_closed") or any(i["target_root"].startswith("max_") for i in plugins[pid]["files"]) for pid in selected)
    if native:
        if not max_install or not (Path(max_install) / "3dsmax.exe").is_file():
            raise InstallError("原生插件需要选择含 3dsmax.exe 的 Max 程序目录")
        if _max_running():
            raise InstallError("原生插件安装前请关闭 3ds Max")
    profile = Path(profile).absolute()
    _no_links(profile)
    state = _state(profile)
    desired, owners, changes, expected = {}, {}, [], {}
    reserved = str(_state_path(profile).parent).casefold()
    for pid, old in state["plugins"].items():
        for target in old.get("files", {}):
            owners[target.casefold()] = pid
    for pid in selected:
        p = plugins[pid]
        if str(year) not in p["max_versions"]:
            raise InstallError(f"{p['name']} 尚未声明支持 Max {year}")
        old = state["plugins"].get(pid)
        if old and old["fingerprint"] != p["_fingerprint"] and _version(p) <= _version(old):
            raise InstallError(f"{p['name']} 禁止降级或同版本换包；先递增版本或 release_revision")
        owned = {}
        for item in p["files"]:
            target = safe_path(roots[item["target_root"]], item["target"])
            key = str(target)
            folded = key.casefold()
            if folded == reserved or folded.startswith(reserved + os.sep):
                raise InstallError("插件不能写安装器状态目录")
            if target == roots["icons"] / "registry.json":
                raise InstallError("工具栏登记必须通过 toolbar 合并，不能覆盖 registry.json")
            if folded in owners and owners[folded] != pid:
                raise InstallError("文件所有权冲突：" + key)
            if folded in (k.casefold() for k in desired):
                raise InstallError("清单目标重复：" + key)
            data = _payload(p, item, roots)
            desired[key] = data
            owners[folded] = pid
            owned[key] = digest(data)
        if old:
            for target, old_hash in old.get("files", {}).items():
                if target not in owned:
                    candidate = Path(target)
                    if not any(candidate.is_relative_to(r) for r in roots.values()):
                        raise InstallError("旧记录目标不属于本次安装位置")
                    if _hash(candidate) not in (None, old_hash):
                        raise InstallError("待退役文件已被其他程序修改：" + target)
                    desired[target] = None
        state["plugins"][pid] = {"name": p["name"], "version": p["version"], "release_revision": p["release_revision"],
                                  "fingerprint": p["_fingerprint"], "files": owned,
                                  "scope": p.get("scope", "Max 插件")}
    registry_path = safe_path(roots["icons"], "registry.json")
    rows = read_json(registry_path, [])
    if not isinstance(rows, list):
        raise InstallError("现有工具栏 registry.json 必须为数组")
    identities = [_identity(r) for r in rows]
    if len(set(identities)) != len(identities):
        raise InstallError("现有工具栏有重复宏登记，请先修复")
    merged = list(rows)
    for pid in selected:
        for row in plugins[pid].get("toolbar", []):
            icon = safe_path(roots["icons"], row.get("icon", ""))
            if str(icon) not in desired and not icon.is_file():
                raise InstallError("图标未由插件或依赖提供：" + str(icon))
            if not isinstance(row.get("label"), str) or not row["label"]:
                raise InstallError("工具栏条目缺少 label")
            if _identity(row) not in identities:
                merged.append(row)
                identities.append(_identity(row))
    if merged != rows:
        desired[str(registry_path)] = encoded(merged)
    # Always guard the registry even if unchanged, so a preview cannot silently become stale.
    expected[str(registry_path)] = _hash(registry_path)
    desired[str(_state_path(profile))] = encoded(state)
    for target, data in desired.items():
        before = _hash(Path(target))
        expected[target] = before
        after = digest(data) if data is not None else None
        changes.append({"path": target, "data": data, "before": before, "after": after,
                        "action": "unchanged" if before == after else "delete" if data is None else "write"})
    return {"profile": str(profile), "plugins": [plugins[p] for p in selected], "changes": changes,
            "expected": expected, "native": native, "created": dt.datetime.now().isoformat(timespec="seconds")}


def describe_plan(plan):
    changes = plan["changes"]
    return {"plugins": [{"id": p["id"], "name": p["name"], "version": p["version"]} for p in plan["plugins"]],
            "writes": sum(c["action"] == "write" for c in changes),
            "deletes": sum(c["action"] == "delete" for c in changes),
            "unchanged": sum(c["action"] == "unchanged" for c in changes),
            "targets": [{"action": c["action"], "path": c["path"]} for c in changes],
            "requires_restart": bool(plan.get("native") and plan.get("operation") != "adopt"
                                     and any(c["action"] != "unchanged" for c in changes))}


def create_adoption_plan(plugins, ids, profile, year="2022", max_install=None, audit=None):
    """Register existing bytes only. A reviewed audit binds legacy version claims to hashes.

    Without a reviewed audit only a complete payload match establishes a version.
    Adoption never writes plugin files or claims a pre-install backup exists.
    """
    profile = Path(profile).absolute()
    roots = _roots(profile, max_install)
    state = _state(profile)
    state_path = _state_path(profile)
    expected = {str(state_path): _hash(state_path)}
    registry = safe_path(roots["icons"], "registry.json")
    expected[str(registry)] = _hash(registry)
    observations = {r["id"]: r for r in statuses(plugins, profile, max_install, year)}
    if audit is not None:
        if (audit.get("schema_version") != 1 or Path(audit["profile"]).absolute() != profile
                or audit.get("max_install") != (str(Path(max_install).absolute()) if max_install else None)):
            raise InstallError("版本核对报告不属于本次 Max 目录")
    selected = _ordered(plugins, ids)
    if not selected:
        raise InstallError("请至少选择一个插件")
    for pid in selected:
        p = plugins[pid]
        if pid in state["plugins"]:
            continue  # Never overwrite an existing receipt with an observation.
        if str(year) not in p["max_versions"] or not observations[pid]["detected"]:
            raise InstallError("未检测到兼容的已有安装：" + p["name"])
        canonical, exact = {}, True
        for item in p["files"]:
            if item["target_root"] not in roots:
                raise InstallError("缺少 Max 程序目录")
            target = safe_path(roots[item["target_root"]], item["target"])
            value = _blob(target)
            expected[str(target)] = digest(value) if value is not None else None
            if value is not None:
                canonical[str(target)] = digest(value)
            exact = exact and value == _payload(p, item, roots)
        reviewed = (audit or {}).get("plugins", {}).get(pid)
        evidence = dict(canonical)
        version, revision, verified = p["version"] if exact else "0.0.0", p["release_revision"] if exact else 0, exact
        note = "原安装文件保持不变；仅从此次纳管起建立管理基线，不提供此前安装的回滚。"
        if reviewed:
            if reviewed.get("manifest_sha256") != p["_fingerprint"] or not reviewed.get("files") or not reviewed.get("note"):
                raise InstallError("版本报告缺少证据或清单已变化：" + pid)
            for filename, sha in reviewed["files"].items():
                path = Path(filename)
                if not path.is_absolute() or _hash(path) != sha:
                    raise InstallError("核对证据已变化：" + filename)
                evidence[str(path)] = sha
            version, revision = reviewed["version"], reviewed["release_revision"]
            _version({"version": version, "release_revision": revision})
            verified = reviewed.get("version_verified") is True
            note = reviewed["note"] + "；" + note
        for filename in observations[pid]["evidence"].get("macro_files", []):
            evidence[filename] = _hash(Path(filename))
        expected.update(evidence)
        state["plugins"][pid] = {"name": p["name"], "version": version, "release_revision": revision,
            "fingerprint": p["_fingerprint"], "files": canonical, "scope": p.get("scope", "Max 插件"),
            "adoption": {"version_verified": verified, "exact_layout": exact,
                         "observed_files": evidence, "note": note}}
    data = encoded(state)
    before, after = expected[str(state_path)], digest(data)
    return {"profile": str(profile), "plugins": [plugins[pid] for pid in selected],
            "changes": [{"path": str(state_path), "data": data, "before": before, "after": after,
                         "action": "unchanged" if before == after else "write"}],
            "expected": expected, "native": False, "operation": "adopt",
            "created": dt.datetime.now().isoformat(timespec="seconds")}


def _atomic(path, data):
    path = Path(path)
    _no_links(path)
    if data is None:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        with tmp.open("xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


@contextlib.contextmanager
def _lock(profile):
    path = safe_path(profile, "scripts/XxPluginManager/install.lock")
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        handle = path.open("xb")
    except FileExistsError as exc:
        try:
            pid = int(path.read_text(encoding="ascii"))
            if pid <= 0 or _pid_alive(pid):
                raise ValueError("安装进程仍存在")
        except (OSError, ValueError) as reason:
            raise InstallError("安装锁仍被占用；不能并发安装或回滚") from reason
        path.unlink()
        handle = path.open("xb")
    try:
        handle.write(str(os.getpid()).encode("ascii"))
        handle.close()
        yield
    finally:
        path.unlink(missing_ok=True)


def _pid_alive(pid):
    if os.name == "nt":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        handle = kernel.OpenProcess(0x100000, False, pid)
        if not handle:
            return ctypes.get_last_error() != 87  # Invalid PID is gone; access denied is treated as alive.
        try:
            return kernel.WaitForSingleObject(handle, 0) != 0
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def _transactions(profile):
    return safe_path(profile, "scripts/XxPluginManager/transactions")


def list_transactions(profile):
    root = _transactions(profile)
    if not root.exists():
        return []
    result = []
    for path in sorted(root.glob("*.json"), reverse=True):
        record = read_json(path)
        result.append({"id": record["id"], "status": record["status"], "created": record["created"]})
    return result


def apply_plan(plan):
    profile = plan["profile"]
    changes = [c for c in plan["changes"] if c["action"] != "unchanged"]
    with _lock(profile):
        if any(t["status"] in ("applying", "recovery_required") for t in list_transactions(profile)):
            raise InstallError("存在中断事务，请先回滚恢复")
        if plan["native"] and _max_running():
            raise InstallError("Max 已打开，原生桥接安装取消")
        for p in plan["plugins"]:
            current = read_json(Path(p["_project"]) / MANIFEST)
            if digest(encoded(current)) != p["_fingerprint"]:
                raise InstallError("清单在预览后变化，请刷新")
            for item in p["files"]:
                if "source" in item and _hash(safe_path(p["_project"], item["source"])) != item["sha256"]:
                    raise InstallError("源文件在预览后变化，请刷新")
        for path, before in plan["expected"].items():
            if _hash(Path(path)) != before:
                raise InstallError("目标在预览后变化，请重新预览：" + path)
        if not changes:
            return {"transaction": None, "status": "unchanged", "written": 0, "deleted": 0,
                    "requires_restart": False}
        transaction = dt.datetime.now().strftime("%Y%m%d_%H%M%S_%f") + "_" + uuid.uuid4().hex[:8]
        journal = _transactions(profile) / (transaction + ".json")
        record = {"id": transaction, "created": plan["created"], "status": "applying", "native": plan["native"],
                  "profile": profile, "files": []}
        for c in changes:
            before = _blob(Path(c["path"]))
            record["files"].append({"path": c["path"], "before_sha256": c["before"], "after_sha256": c["after"],
                                    "before": base64.b64encode(before).decode("ascii") if before is not None else None})
        _atomic(journal, encoded(record))
        done = []
        try:
            for c in changes:
                _atomic(Path(c["path"]), c["data"])
                done.append(c["path"])
            for c in changes:
                if _hash(Path(c["path"])) != c["after"]:
                    raise InstallError("安装后校验失败：" + c["path"])
            record["status"] = "installed"
            _atomic(journal, encoded(record))
        except Exception:
            try:
                for r in reversed(record["files"]):
                    if r["path"] in done:
                        _atomic(Path(r["path"]), base64.b64decode(r["before"]) if r["before"] is not None else None)
                record["status"] = "failed_restored"
            except Exception:
                record["status"] = "recovery_required"
            _atomic(journal, encoded(record))
            raise
        return {"transaction": transaction, "status": "installed",
                "requires_restart": describe_plan(plan)["requires_restart"],
                "written": sum(c["action"] == "write" for c in changes),
                "deleted": sum(c["action"] == "delete" for c in changes)}


def rollback(profile, transaction_id):
    with _lock(profile):
        transactions = [t for t in list_transactions(profile) if t["status"] in ("installed", "applying", "recovery_required")]
        if not transactions or transactions[0]["id"] != transaction_id:
            raise InstallError("只能从最近一笔尚未回滚的事务开始恢复")
        path = safe_path(_transactions(profile), transaction_id + ".json")
        record = read_json(path)
        if record.get("native") and _max_running():
            raise InstallError("原生桥接回滚前请关闭 Max")
        if Path(record["profile"]).absolute() != Path(profile).absolute():
            raise InstallError("回滚记录不属于此 Max 用户目录")
        for row in record["files"]:
            if _hash(Path(row["path"])) not in (row["before_sha256"], row["after_sha256"]):
                raise InstallError("安装后文件又被修改，拒绝覆盖：" + row["path"])
            before = base64.b64decode(row["before"]) if row["before"] is not None else None
            if (digest(before) if before is not None else None) != row["before_sha256"]:
                raise InstallError("备份校验失败")
        record["status"] = "recovery_required"
        _atomic(path, encoded(record))
        for row in reversed(record["files"]):
            _atomic(Path(row["path"]), base64.b64decode(row["before"]) if row["before"] is not None else None)
        record["status"] = "rolled_back"
        _atomic(path, encoded(record))
        return {"transaction": transaction_id, "status": "rolled_back",
                "requires_restart": bool(record.get("native") and record["files"])}
