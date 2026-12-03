"""Frozen desktop distributions owned by the manager, without private app data."""
import hashlib
import json
from pathlib import Path, PurePosixPath

DESKTOP_IDS = {
    'image_batch_renamer', 'image_tile_refine_canvas',
    'art_requirement_workflow_tool', 'dingtalk_weekly_report_writer',
    'codex_chinese_encoding_governance',
}


def safe_child(root, relative):
    value = PurePosixPath(relative)
    if not relative or value.is_absolute() or '..' in value.parts or '\\' in relative or ':' in relative:
        raise ValueError('非法独立软件路径：' + str(relative))
    path = root.joinpath(*value.parts)
    if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink():
        raise ValueError('独立软件路径越界：' + relative)
    return path


def desktop_record(record, manager):
    """Missing/stale desktop packages must not silently fall back to scripts."""
    if record['id'] not in DESKTOP_IDS:
        return False
    releases = Path(manager) / 'release/独立软件'
    index = releases / 'manifest.json'
    if not index.is_file():
        raise ValueError('独立软件包尚未生成，请维护者构建软件包。')
    item = json.loads(index.read_text(encoding='utf-8'))[record['id']]
    root = safe_child(releases, item['root'])
    expected = item['files']
    if not isinstance(expected, dict) or not expected:
        raise ValueError('独立软件发布清单必须包含逐文件 SHA-256')
    entry = item['entry']
    if entry not in expected or PurePosixPath(entry).suffix.lower() != '.exe':
        raise ValueError('独立软件缺少 EXE 入口')
    rows = []
    for name, digest in sorted(expected.items()):
        path = safe_child(root, name)
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError('独立软件文件缺失或已更改：' + name)
        rows.append(dict(source=name, target=record['name'] + '/' + name, sha256=digest))
    record.update(
        project=str(root), version=item['version'], release_version=item['version'],
        files=dict(expected), status='可安装', group='独立桌面软件',
        local_package_path='管理器/release/独立软件/' + item['root'],
        install=dict(kind='portable', files=rows, dependencies=[],
                     entrypoints=[record['name'] + '/' + entry],
                     requirements=item.get('requirements', ['双击程序即可运行，无需手动安装 Python、Node.js 或执行脚本。'])),
        guide='选择存放目录后放置软件，点击“打开工具”，或在该目录双击“' + entry + '”。\n'
              '可以整体移动软件文件夹；请保留程序旁的运行文件。账户和服务配置由软件界面处理。',
    )
    return True
