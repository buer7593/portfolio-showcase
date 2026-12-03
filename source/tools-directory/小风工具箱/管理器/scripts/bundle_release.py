"""Build a closed, validated plugin payload for single-file distribution."""
from pathlib import Path
import json
import hashlib
from catalog import scan_catalog
import installer_core as c

INDEX = ".内置插件发行.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def prepare(source_root, destination, *, exclude_unpublished=()):
    source_root, destination = Path(source_root).resolve(), Path(destination).resolve()
    if destination.exists():
        raise ValueError("内置发行必须使用新的空目录")
    plugins, missing, issues = scan_catalog(source_root)
    if set(exclude_unpublished) - set(missing):
        raise c.InstallError("排除列表只能包含尚无安装清单的项目")
    if set(missing) - set(exclude_unpublished) or any(x.get("kind") != "inventory" for x in issues) or not plugins:
        raise c.InstallError("插件库存在未登记或发布异常项目，不能打包发行")
    destination.mkdir(parents=True)
    files = {}

    def save(relative, data):
        target = c.safe_path(destination, relative)
        if relative in files:
            if files[relative] != sha(data):
                raise c.InstallError("重复发行路径内容不一致：" + relative)
            return
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        files[relative] = sha(data)

    for plugin in plugins.values():
        project = Path(plugin["_project"])
        prefix = project.relative_to(source_root).as_posix()
        manifest = {k: v for k, v in plugin.items() if not k.startswith("_")}
        save(prefix + "/" + c.MANIFEST, c.encoded(manifest))
        if manifest.get('publication_protocol') == 1:
            save(prefix + '/发布通知.json', c.encoded({
                'schema_version': 1, 'id': manifest['id'], 'manifest': c.MANIFEST,
                'manifest_sha256': sha(c.encoded(manifest))}))
        for item in manifest["files"]:
            if "source" not in item:
                continue
            path = c.safe_path(project, item["source"])
            if path.suffix.lower() in {".lic", ".ini", ".pem", ".key", ".env"}:
                raise c.InstallError("禁止内置授权或用户配置：" + item["source"])
            data = path.read_bytes()
            if sha(data) != item["sha256"]:
                raise c.InstallError("打包时源文件发生变化：" + str(path))
            save(prefix + "/" + item["source"], data)
        scope = plugin.get("scope") or "安装Max端插件文件；功能、外部软件与授权按各工具要求单独核对。"
        readme = f"# {plugin['name']}\n\n版本：{plugin['version']}；发布修订：{plugin['release_revision']}。\n\n{scope}\n\n本目录是应用内置安装载荷，使用应用选择插件并预览安装。请勿编辑此临时载荷；更新请获取新版应用。\n"
        save(prefix + "/README.md", readme.encode("utf-8"))
    for issue in issues:
        project = Path(issue["project"])
        source = c.read_json(project / "插件登记.json")
        record = {k: source[k] for k in ("schema_version", "id", "name", "install_mode", "component_type", "upstream_version", "reason", "reference") if k in source}
        prefix = project.relative_to(source_root).as_posix()
        save(prefix + "/插件登记.json", c.encoded(record))
        save(prefix + "/README.md", ("# " + issue["name"] + "\n\n" + issue["message"] + "\n\n这是发行时登记的组件记录，不代表此电脑已安装。\n").encode("utf-8"))
    docs = source_root / c.MANAGER
    if not docs.is_dir():
        docs = source_root.parent / "管理器"
    for name in ("README.md", "docs/新插件接入说明.md"):
        source_doc = docs / name
        if name == "README.md" and (docs / "用户安装说明.md").is_file():
            source_doc = docs / "用户安装说明.md"
        save(c.MANAGER + "/" + name, source_doc.read_bytes())
    bundled, missing, errors = scan_catalog(destination)
    if missing or any(x.get("kind") != "inventory" for x in errors):
        raise c.InstallError("内置插件库校验失败")
    if {k: p["_fingerprint"] for k, p in bundled.items()} != {k: p["_fingerprint"] for k, p in plugins.items()}:
        raise c.InstallError("打包改变了插件身份或发行内容")
    index = {"schema_version": 1, "plugins": {k: {"version": p["version"], "release_revision": p["release_revision"], "fingerprint": p["_fingerprint"]} for k, p in bundled.items()},
             "components": len(issues), "files": files, "excluded_unpublished": sorted(exclude_unpublished)}
    (destination / INDEX).write_bytes(c.encoded(index))
    return index


def validate(root):
    root = Path(root)
    index = c.read_json(root / INDEX)
    if index.get("schema_version") != 1 or not isinstance(index.get("files"), dict):
        raise c.InstallError("内置发行索引无效")
    for name, expected in index["files"].items():
        path = c.safe_path(root, name)
        if not path.is_file() or sha(path.read_bytes()) != expected:
            raise c.InstallError("内置安装文件损坏，请重新获取应用：" + name)
    return index
