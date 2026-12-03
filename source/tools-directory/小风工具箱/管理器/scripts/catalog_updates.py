"""Bounded publication discovery. No source execution, installation, or automatic sealing."""
from pathlib import Path
import hashlib
import json

CONTROL_FILES = ("插件安装清单.json", "工具箱安装清单.json", "发布通知.json", "项目登记.json")
IGNORED = {"管理器", "audit", "审计归档", "历史版本", "release", "docs", "tests"}


def validate_publication(project, manifest, filename):
    if manifest.get('publication_protocol') != 1:
        return
    path = Path(project) / filename
    event = Path(project) / '发布通知.json'
    if not event.is_file():
        raise ValueError('发布尚未完成：请完成发布登记后再刷新')
    value = json.loads(event.read_text(encoding='utf-8-sig'))
    if (not isinstance(value, dict) or value.get('id') != manifest.get('id') or value.get('manifest') != filename
            or value.get('manifest_sha256') != hashlib.sha256(path.read_bytes()).hexdigest()):
        raise ValueError('发布清单与完成通知不一致：请完成发布后重试')


def normalize_library(selected):
    selected = Path(selected).expanduser().resolve()
    for candidate in (selected / "小风工具箱/Max", selected / "Max", selected):
        if candidate.is_dir() and candidate.name == "Max":
            return candidate
    raise ValueError("请选择小风工具箱总目录、提效工具根目录，或 Max 分类目录。")


def _directories(root):
    if not root.exists():
        return []
    return sorted(p for p in root.iterdir() if p.is_dir() and not p.is_symlink()
                  and not p.is_junction() and not p.name.startswith(".") and p.name not in IGNORED)


def signature(max_root):
    """Only top-level manifests/registry are read. History and source churn are ignored."""
    root = Path(max_root)
    if not root.is_dir():
        raise OSError("插件库暂时不可访问")
    controls = [root.parent.parent / "项目注册表.json", root.parent / "Hosts/catalog.json",
                root.parent / "管理器/release/独立软件/manifest.json"]
    projects = []
    for category in _directories(root.parent):
        if category.name in {"Hosts"}:
            continue
        for project in _directories(category):
            projects.append(project)
            if category.name == "Max" and project.name == "Max外部插件":
                projects.extend(_directories(project))
    values = []
    for project in projects:
        values.append((str(project), "directory"))
        controls.extend(project / name for name in CONTROL_FILES)
    for path in sorted(set(controls)):
        if path.is_file():
            if path.is_symlink() or path.is_junction() or path.stat().st_size > 16 * 1024**2:
                raise ValueError("插件库清单不是受支持的普通小文件：" + path.name)
            values.append((str(path), hashlib.sha256(path.read_bytes()).hexdigest()))
    return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode("utf-8")).hexdigest()


def release_summary(plugins, hosts):
    """Summarize validated releases only; broken manifests must not advertise an update."""
    result = {}
    for ident, p in plugins.items():
        result["Max/" + ident] = {"name": p["name"], "version": p["version"],
                                   "revision": p.get("release_revision", 1), "fingerprint": p.get("_fingerprint", "")}
    for row in hosts:
        if row.get("status") in {"交付异常", "目录缺失"} or not row.get("files"):
            continue
        fingerprint = hashlib.sha256(json.dumps(row["files"], sort_keys=True).encode()).hexdigest()
        result[str(row["host"]) + "/" + row["id"]] = {
            "name": row["name"], "version": row.get("version") or row.get("release_version"),
            "revision": row.get("release_revision", 1), "fingerprint": fingerprint}
    return result


def changes(before, after):
    return [{"id": ident, "name": row["name"], "kind": "新增" if ident not in before else "更新",
             "previous_version": before.get(ident, {}).get("version"), "version": row["version"]}
            for ident, row in after.items() if ident not in before or row != before[ident]]


def settings_key(max_root):
    return "catalog/releases/" + hashlib.sha256(str(Path(max_root).resolve()).casefold().encode()).hexdigest()


class StableChange:
    """Require two unchanged observations before refreshing a changing release directory."""
    def __init__(self):
        self.accepted = None
        self.pending = None

    def observe(self, value):
        if self.accepted is None:
            self.accepted = value
            return False
        if value == self.accepted:
            self.pending = None
            return False
        if value != self.pending:
            self.pending = value
            return False
        return True

    def commit(self, value):
        self.accepted = value
        self.pending = None
