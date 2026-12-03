"""Bounded, read-only discovery of local plugin installation targets.

Discovery does not create directories, select among multiple projects, or install
anything. Missing addon folders are valid only when their host/config root exists.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re


def _documents() -> Path:
    if os.name == 'nt':
        try:
            import ctypes
            buffer = ctypes.create_unicode_buffer(32768)
            if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buffer) == 0:
                return Path(buffer.value)
        except (AttributeError, OSError):
            pass
    return Path.home() / 'Documents'


def _environment() -> dict:
    """A small injectable context; no machine-specific paths are embedded."""
    return {
        'appdata': Path(os.environ.get('APPDATA', Path.home() / 'AppData/Roaming')),
        'localappdata': Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData/Local')),
        'documents': _documents(),
        'programfiles': [Path(os.environ[key]) for key in ('ProgramFiles', 'ProgramFiles(x86)') if os.environ.get(key)],
        'unity_projects': os.environ.get('XF_UNITY_PROJECTS', '').split(os.pathsep),
    }


def _registry_apps() -> list[dict]:
    """Read only product names/locations from bounded uninstall entries."""
    if os.name != 'nt':
        return []
    import winreg
    results = []
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for view in (winreg.KEY_WOW64_64KEY, winreg.KEY_WOW64_32KEY):
            try:
                with winreg.OpenKey(hive, r'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 0, winreg.KEY_READ | view) as root:
                    for index in range(min(winreg.QueryInfoKey(root)[0], 4096)):
                        try:
                            with winreg.OpenKey(root, winreg.EnumKey(root, index)) as entry:
                                name = str(winreg.QueryValueEx(entry, 'DisplayName')[0])
                                if not any(word in name.casefold() for word in ('blender', 'substance', '3ds max')):
                                    continue
                                row = {'name': name}
                                for field in ('InstallLocation', 'DisplayIcon', 'DisplayVersion'):
                                    try:
                                        row[field] = str(winreg.QueryValueEx(entry, field)[0])
                                    except OSError:
                                        pass
                                results.append(row)
                        except OSError:
                            continue
            except OSError:
                pass
    return results


def _registry_unity_paths() -> list[str]:
    if os.name != 'nt':
        return []
    import winreg
    results = []
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Unity Technologies\Unity Editor 5.x') as key:
            for index in range(min(winreg.QueryInfoKey(key)[1], 4096)):
                name, value, _ = winreg.EnumValue(key, index)
                if not re.match(r'(?:RecentlyUsedProjectPaths?|UnityRecentlyUsedProjectPath)', name, re.I):
                    continue
                if isinstance(value, bytes):
                    value = value.rstrip(b'\0').decode('utf-8', errors='replace')
                if isinstance(value, str):
                    results.extend(value.split(';'))
    except OSError:
        pass
    return results


def _children(path: Path) -> list[Path]:
    try:
        return sorted((p for p in path.iterdir() if p.is_dir()), key=lambda p: p.name.casefold())[:256]
    except OSError:
        return []


def _json(path: Path):
    try:
        if path.stat().st_size > 4 * 1024 * 1024:
            return None
        return json.loads(path.read_text(encoding='utf-8-sig'))
    except (OSError, UnicodeError, ValueError):
        return None


def _project_paths(data, depth=0):
    if depth > 8:
        return
    if isinstance(data, dict):
        for key, value in data.items():
            if key in ('path', 'projectPath') and isinstance(value, str):
                yield value
            elif isinstance(key, str) and Path(key).is_absolute():
                yield key
            if isinstance(value, (dict, list)):
                yield from _project_paths(value, depth + 1)
    elif isinstance(data, list):
        for value in data:
            if isinstance(value, str) and Path(value).is_absolute():
                yield value
            else:
                yield from _project_paths(value, depth + 1)


def _row(path: Path, label: str, source: str, **extra) -> dict:
    return {'path': str(path.resolve()), 'label': label, 'source': source, **extra}


def _unity(env: dict) -> list[dict]:
    candidates = [(p, '已配置的 Unity 工程') for p in env.get('unity_projects', []) if p]
    candidates.extend((p, 'Unity 编辑器最近工程') for p in _registry_unity_paths())
    for name in ('projects-v1.json', 'projects-v2.json'):
        candidates.extend((p, f'Unity Hub / {name}') for p in _project_paths(_json(env['appdata'] / 'UnityHub' / name)))
    log = env['localappdata'] / 'Unity/Editor/Editor.log'
    try:
        with log.open('rb') as stream:
            stream.seek(max(0, log.stat().st_size - 256 * 1024))
            tail = stream.read(256 * 1024).decode('utf-8', errors='replace')
        for match in re.finditer(r'(?:-projectPath\s+(?:"([^"]+)"|([^\r\n]+))|Using project path:\s*([^\r\n]+))', tail):
            candidates.append((next(g for g in match.groups() if g).strip(), 'Unity Editor.log 最近工程'))
    except OSError:
        pass
    rows = []
    for raw, source in candidates:
        path = Path(raw.strip().strip('"'))
        if not path.is_absolute() or not (path / 'Assets').is_dir():
            continue
        version_file = path / 'ProjectSettings/ProjectVersion.txt'
        try:
            with version_file.open('r', encoding='utf-8-sig') as stream:
                version_text = stream.read(4096)
        except (OSError, UnicodeError):
            continue
        match = re.search(r'^m_EditorVersion:\s*(\S+)', version_text, re.M)
        rows.append(_row(path, path.name, source, version=match.group(1) if match else ''))
    return rows


def _blender(env: dict, apps: list[dict]) -> list[dict]:
    root = env['appdata'] / 'Blender Foundation/Blender'
    versions = {p.name: 'Blender 用户配置' for p in _children(root) if re.fullmatch(r'\d+\.\d+', p.name)}
    for app in apps:
        if 'blender' not in app['name'].casefold():
            continue
        location = Path(app.get('InstallLocation', ''))
        if not location.is_absolute() or not (location / 'blender.exe').is_file():
            continue
        match = re.search(r'\b(\d+\.\d+)', app.get('DisplayVersion', '') or app['name'])
        if match:
            versions.setdefault(match.group(1), '已安装的 Blender（注册表）')
    return [_row(root / version / 'scripts/addons', f'Blender {version}', source, version=version) for version, source in versions.items()]


def _painter(env: dict, apps: list[dict]) -> list[dict]:
    roots = [env['documents'] / 'Adobe/Adobe Substance 3D Painter',
             env['documents'] / 'Adobe Substance 3D Painter',
             env['documents'] / 'Allegorithmic/Substance Painter',
             env['documents'] / 'Substance Painter']
    existing = [root for root in roots if root.is_dir()]
    rows = [_row(root / 'python/plugins', 'Substance Painter 插件', 'Substance Painter 用户配置') for root in existing]
    if not rows:
        for app in apps:
            if not ('substance' in app['name'].casefold() and 'painter' in app['name'].casefold()):
                continue
            location = Path(app.get('InstallLocation', ''))
            if location.is_absolute() and location.is_dir() and any((location / name).is_file() for name in ('Adobe Substance 3D Painter.exe', 'Substance Painter.exe')):
                # The installed product determines the modern/legacy documents root.
                root = roots[0] if 'adobe' in app['name'].casefold() else roots[2]
                rows.append(_row(root / 'python/plugins', 'Substance Painter 插件', '已安装的 Painter；系统文档目录', version=app.get('DisplayVersion', '')))
    return rows


def _max(env: dict, apps: list[dict]) -> list[dict]:
    programs = {}
    for base in env.get('programfiles', []):
        for path in _children(base / 'Autodesk'):
            match = re.search(r'3ds Max (20\d\d)', path.name, re.I)
            if match and (path / '3dsmax.exe').is_file():
                programs[match.group(1)] = path
    for app in apps:
        match = re.search(r'3ds Max (20\d\d)', app['name'], re.I)
        path = Path(app.get('InstallLocation', ''))
        if match and path.is_absolute() and (path / '3dsmax.exe').is_file():
            programs[match.group(1)] = path
    rows, profiles = [], set()
    for parent in _children(env['localappdata'] / 'Autodesk/3dsMax'):
        match = re.match(r'(20\d\d)\s*-\s*64bit$', parent.name, re.I)
        if not match:
            continue
        version = match.group(1)
        for locale in _children(parent):
            if not re.fullmatch(r'[A-Za-z]{3}', locale.name):
                continue
            profiles.add(version)
            label = f'3ds Max {version} / {locale.name}' + ('（仅配置）' if version not in programs else '')
            source = '3ds Max 用户配置' if version in programs else '留存的 Max 用户配置；未找到程序目录'
            rows.append(_row(locale, label, source, version=version, target_type='profile', program_path=str(programs[version].resolve()) if version in programs else ''))
    for version, path in programs.items():
        if version not in profiles:
            rows.append(_row(path, f'3ds Max {version} 程序目录', '已安装的 3ds Max', version=version, target_type='program', program_path=str(path.resolve())))
    return rows


def discover(kind: str, *, category: str | None = None) -> list[dict]:
    """Return validated candidates, deduplicated by path and stably sorted."""
    env = _environment()
    if kind == 'unity':
        rows = _unity(env)
    elif kind == 'portable':
        category = category or '通用工具'
        if category in ('.', '..') or re.search(r'[\\/:*?"<>|]', category):
            raise ValueError('工具分类必须是单级目录名称')
        rows = [_row(env['localappdata'] / '小风工具箱/已安装工具' / category, f'{category} · 默认目录', '小风工具箱默认安装目录（按需创建）')]
    elif kind in ('blender', 'painter', 'max'):
        rows = {'blender': _blender, 'painter': _painter, 'max': _max}[kind](env, _registry_apps())
    else:
        raise ValueError(f'未知安装目标类型：{kind}')
    unique = {}
    for row in sorted(rows, key=lambda r: (r['path'].casefold(), r['source'])):
        key = row['path'].casefold()
        if key in unique:
            sources = unique[key]['source'].split('；')
            if row['source'] not in sources:
                unique[key]['source'] += '；' + row['source']
        else:
            unique[key] = row
    return sorted(unique.values(), key=lambda r: (r['label'].casefold(), r['path'].casefold()))
