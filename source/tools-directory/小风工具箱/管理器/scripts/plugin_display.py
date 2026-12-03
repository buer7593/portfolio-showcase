"""User-facing labels; install identity and original evidence remain unchanged."""
import re


def plugin_name(plugin):
    name = plugin["name"]
    if plugin.get("version_source") == "local_snapshot":
        name = name.removesuffix("（本机快照）").rstrip()
    return name


def version_label(plugin, version=None, revision=None):
    value = str(plugin["version"] if version is None else version)
    if plugin.get("version_source") == "local_snapshot":
        match = re.fullmatch(r"0\.0\.0-local\.(\d{4})(\d{2})(\d{2})", value)
        if match:
            label = ".".join(match.groups())
            return label + ("." + str(revision) if revision is not None else "")
    return value


def status_label(status):
    if status == "已安装 · 未纳管":
        return "已安装"
    if status == "最新" or status.startswith("最新 · "):
        return status.replace("最新", "已安装", 1)
    if status == "已纳管 · 版本未确认":
        return "已安装 · 版本待核对"
    return status
