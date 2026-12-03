"""Publish immutable file snapshots; editing working source cannot invalidate a release."""
import copy
from pathlib import Path
import re
import installer_core as c
from catalog import scan_catalog, catalog_root


def seal_project(project, expected_manifest_sha=None):
    project = Path(project).absolute()
    path = c.safe_path(project, c.MANIFEST)
    before = path.read_bytes()
    if expected_manifest_sha is not None and c.digest(before) != expected_manifest_sha:
        raise c.InstallError("清单已被其他任务修改，请重新核对后发布")
    old = c.read_json(path)
    if not isinstance(old, dict) or type(old.get("release_revision")) is not int:
        raise c.InstallError("清单缺少有效发布修订")
    manifest = copy.deepcopy(old)
    payloads = {}
    for item in manifest.get("files", []):
        if "source" in item:
            origin = item.get("source_origin", item["source"])
            source = c.safe_path(project, origin)
            if not source.is_file():
                raise c.InstallError("待发布源文件缺失：" + str(source))
            payloads[origin] = source.read_bytes()
    release_hash = c.digest(c.encoded({k: c.digest(v) for k, v in sorted(payloads.items())}))
    prefix = "release/安装载荷/" + release_hash
    for item in manifest.get("files", []):
        if "source" not in item:
            continue
        origin = item.get("source_origin", item["source"])
        item.update(source=prefix + "/" + origin, source_origin=origin, sha256=c.digest(payloads[origin]))
    if manifest == old:
        # Revalidate the frozen payload too: corruption must not look like a no-op.
        from catalog import load_project
        load_project(project)
        return {"sealed": str(path), "status": "unchanged", "release_revision": old["release_revision"]}
    manifest["release_revision"] += 1
    for origin, data in payloads.items():
        target = c.safe_path(project, prefix + "/" + origin)
        if target.exists():
            if target.read_bytes() != data:
                raise c.InstallError("不可变发行载荷已被修改：" + str(target))
        else:
            c._atomic(target, data)
    plugins, _, issues = scan_catalog(catalog_root(project), {str(project): manifest})
    if manifest.get("id") not in plugins or plugins[manifest["id"]]["_project"] != str(project):
        raise c.InstallError("发行预检未通过：" + "；".join(x["message"] for x in issues if x["project"] == str(project)))
    for origin, data in payloads.items():
        if c._hash(c.safe_path(project, origin)) != c.digest(data):
            raise c.InstallError("源文件在发布期间变化，本次未切换清单")
    if path.read_bytes() != before:
        raise c.InstallError("清单在发布期间变化，本次未切换清单")
    history = c.safe_path(project, "audit/安装清单历史/" + c.digest(before))
    history.mkdir(parents=True, exist_ok=True)
    backup = history / c.MANIFEST
    if backup.exists() and backup.read_bytes() != before:
        raise c.InstallError("历史清单冲突")
    if not backup.exists():
        backup.write_bytes(before)
    data = c.encoded(manifest)
    if b"\r\n" in before:
        data = data.replace(b"\n", b"\r\n")
    if before.startswith(b"\xef\xbb\xbf"):
        data = b"\xef\xbb\xbf" + data
    c._atomic(path, data)
    pending = []
    # Only superseded immutable snapshots move; editable source is never touched.
    for item in old.get("files", []):
        source = item.get("source", "")
        match = re.match(r"^release/安装载荷/([0-9a-f]{64})/", source)
        if match and match[1] != release_hash:
            relative = "release/安装载荷/" + match[1]
            old_dir = c.safe_path(project, relative)
            assert old_dir.resolve().is_relative_to((project / "release/安装载荷").resolve())
            if old_dir.exists():
                destination = c.safe_path(history, relative)
                destination.parent.mkdir(parents=True, exist_ok=True)
                try:
                    old_dir.rename(destination)
                except OSError as exc:
                    pending.append(str(exc))
    return {"sealed": str(path), "status": "published", "version": manifest["version"],
            "release_revision": manifest["release_revision"], "snapshot": prefix,
            "history": str(history), "archive_pending": pending}
