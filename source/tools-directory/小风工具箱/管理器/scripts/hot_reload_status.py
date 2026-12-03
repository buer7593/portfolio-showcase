"""Read toolbar acknowledgements; deployment alone is never runtime evidence."""
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path


def _is_max_process(pid):
    if os.name != "nt" or type(pid) is not int or pid <= 0:
        return False
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD,
                                                wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    kernel.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.GetExitCodeProcess.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    handle = kernel.OpenProcess(0x1000, False, pid)
    if not handle:
        return False
    try:
        name = ctypes.create_unicode_buffer(32768)
        length = wintypes.DWORD(len(name))
        code = wintypes.DWORD()
        return bool(kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(length))
                    and Path(name.value).name.casefold() == "3dsmax.exe"
                    and kernel.GetExitCodeProcess(handle, ctypes.byref(code)) and code.value == 259)
    finally:
        kernel.CloseHandle(handle)


def toolbar_runtime_status(profile):
    """One bounded read, no polling or subprocesses. Reports toolbar state only."""
    profile = Path(profile).resolve()
    icons = profile / "scripts/startup/XxTools_QtToolbar"
    result = {"status": "pending", "profile": str(profile), "pids": [],
              "message": "顶部图标待运行回读；普通脚本/图标可热刷新，点击刷新插件重新核对。"}
    try:
        data = (icons / "registry.json").read_bytes()
        registry = json.loads(data.decode("utf-8-sig"))
        identities = [[row["category"], row["macro"]] for row in registry]
        if not isinstance(registry, list) or len({tuple(row) for row in identities}) != len(identities):
            return result
        sha = hashlib.sha256(data).hexdigest()
        result["registry_sha256"] = sha
        receipts = list(icons.glob("toolbar_runtime_*.json"))
        for path in receipts:
            try:
                receipt = json.loads(path.read_text(encoding="utf-8-sig"))
                pid = receipt.get("pid")
                if (receipt.get("schema_version") != 1 or receipt.get("status") != "applied"
                        or type(pid) is not int or path.name != "toolbar_runtime_{}.json".format(pid)
                        or not receipt.get("profile")
                        or Path(receipt["profile"]).resolve() != profile
                        or receipt.get("registry_sha256") != sha
                        or receipt.get("action_count") != len(identities)
                        or receipt.get("action_identities") != identities or not _is_max_process(pid)):
                    continue
                result["pids"].append(pid)
            except (OSError, ValueError, TypeError, KeyError, AttributeError):
                continue
        # Reject a registry changed concurrently with the acknowledgement read.
        if result["pids"] and (icons / "registry.json").read_bytes() == data:
            result.update(status="applied", message="顶部图标已热刷新（Max PID：{}）；插件功能需单独验证。".format(
                "、".join(map(str, sorted(result["pids"])))))
        else:
            result["pids"] = []
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        pass
    return result
