"""Open a verified desktop executable; never invoke script associations or shells."""
from pathlib import Path
import subprocess

import integration_core


def launch(record, target=None):
    if record.get('install', {}).get('kind') != 'portable':
        raise ValueError('宿主插件请在对应软件中打开。')
    state = integration_core.library_statuses([record], target, 'portable')[0]
    if state['status'] != '已安装':
        raise ValueError('请先放置或更新软件，再打开工具。当前状态：' + state['status'])
    entries = record['install'].get('entrypoints') or []
    if len(entries) != 1:
        raise ValueError('软件必须声明一个独立 EXE 入口。')
    mapping = {row['target']: row['source'] for row in record['install']['files']}
    if state.get('existing_local'):
        root = integration_core._no_links(state['location'])
        relative = mapping[entries[0]]
    else:
        root = integration_core._target(target, 'portable', check_running=False)
        relative = entries[0]
    executable = integration_core._under(root, relative)
    if executable.suffix.lower() != '.exe' or not executable.is_file():
        raise ValueError('软件没有可用的 EXE 入口，请更新软件包。')
    # Explicit exe + working directory supports Unicode/spaces without shell parsing.
    child = subprocess.Popen([str(executable)], cwd=str(executable.parent),
                             creationflags=0x08000000)
    return {'pid': child.pid, 'entrypoint': str(executable)}
