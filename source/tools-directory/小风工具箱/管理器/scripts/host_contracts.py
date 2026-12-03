"""Explicit payload ownership for cross-host deliveries and future local manifests."""
from pathlib import Path, PurePosixPath
import hashlib
import json


RULES = {
    'blender_backend_base': ('unity', ['backend', 'tasks', 'scripts', 'unity'], ['Unity 客户端与后台脚本一起安装。插件内底座路径设为目标工程的 Assets/XxTools/BlenderBackend~，并选择本机 Blender。']),
    'substance_painter_community_mcp': ('painter', ['Substance-Paint-MCP-safe/substance-painter-mcp/painter_plugin.py'], ['选择 Substance Painter 的 python/plugins 目录，安装后在 Painter 中启用 painter_plugin；需要配置安全桥接连接。']),
    'unity_mcp_watchdog': ('unity', ['部署模板/UnityMcpSessionAutoRestarter.cs'], ['需要目标工程已配置 CoplayDev Unity MCP 1.0.0；仅安装编辑器守护模板。']),
    'blender_mcp_tool': ('blender', ['安装包/blender_mcp.py'], ['选择 Blender 用户 scripts/addons 目录；复制后在 Blender 首选项启用 MCP for Blender。']),
    'image_batch_renamer': ('portable', ['ImageBatchRenamer.ps1', 'run.bat', 'InstallContextMenu.ps1', 'UninstallContextMenu.ps1', '安装右键菜单.bat', '卸载右键菜单.bat'], ['使用 run.bat；右键菜单需要用户另行运行注册脚本。']),
    'image_object_size_estimator': ('portable', ['release/图片物体尺寸估算工具.exe'], ['使用 Windows 桌面程序；模型服务及账户按工具说明配置。']),
    'image_tile_refine_canvas': ('portable', ['dist', 'package.json', 'package-lock.json', 'run.ps1'], ['需要 Node.js 及 package.json 声明的依赖；在安装目录完成 npm ci 后运行 run.ps1。']),
    'ai_scene_super_resolution': ('portable', ['发布包/LumaForge_AI场景图增强_正式'], ['运行安装目录内 LumaForge.exe。']),
    'art_requirement_workflow_tool': ('portable', ['app', 'web', 'run.py'], ['需要 Python；运行 run.py，不携带原电脑数据库、账户和导出资料。']),
    'dingtalk_weekly_report_writer': ('portable', ['scripts', 'package.json', 'package-lock.json'], ['需要 PowerShell 和钉钉官方 CLI；账户登录由使用者自行完成。']),
    'codex_chinese_encoding_governance': ('portable', ['检测文本编码.ps1', '验证编码环境.ps1', '中文编码验证样本.txt'], ['仅部署检测工具；不自动改动系统编码和账户设置。']),
}
SKIP = {'.git', '__pycache__', 'node_modules', 'audit', '.env', 'auth', 'data', 'logs', 'outputs', '.DS_Store'}

# Project indexing is broader than software distribution. A Skill needs its own
# host installer; copying it into a generic tools folder does not install it.
EXCLUDED = {'weekly_report_rules_skill': 'Codex Skill 尚无专用安装支持'}
ENTRYPOINTS = {
    'image_batch_renamer': ['run.bat'],
    'image_object_size_estimator': ['release/图片物体尺寸估算工具.exe'],
    'image_tile_refine_canvas': ['run.ps1'],
    'ai_scene_super_resolution': ['发布包/LumaForge_AI场景图增强_正式/LumaForge.exe'],
    'art_requirement_workflow_tool': ['run.py'],
    'dingtalk_weekly_report_writer': ['scripts/Invoke-DingTalkWeeklyReport.ps1'],
    'codex_chinese_encoding_governance': ['检测文本编码.ps1', '验证编码环境.ps1'],
}
PROGRAM_SUFFIXES = {'.exe', '.bat', '.cmd', '.ps1', '.py', '.pyw', '.js', '.mjs'}
HOST_SUFFIXES = PROGRAM_SUFFIXES | {'.cs', '.dll', '.shader', '.shadergraph', '.compute', '.hlsl', '.cginc'}


class NotInstallable(ValueError):
    """Not a software offering; omit from both UI and distributable EXE."""


def admission_reason(project, entry):
    if entry['id'] in EXCLUDED:
        return EXCLUDED[entry['id']]
    if entry.get('delivery_stage') == '资料':
        return '资料项目不进入插件安装库'
    if (project / '工具箱安装清单.json').is_file() or entry['id'] in RULES:
        return None
    if PurePosixPath(entry['path']).parts[1] == 'Unity':
        return None
    return '未声明软件安装清单与运行入口'


TOOL_GUIDES = {
    'art_requirement_workflow_tool': (
        '本地 Web 应用', '项目需求、工作项、质量和知识库管理；通过本机浏览器使用。',
        '使用入口：在安装目录内的“美术需求工作流工具”文件夹运行 python run.py，打开 http://127.0.0.1:8791。\n'
        '需要 Python；默认仅监听本机。首次运行生成新的 data 目录，不复制维护者的数据库、账户或导出记录。'),
    'dingtalk_weekly_report_writer': (
        '命令行工具', '读取自己的钉钉日志模板，将 Markdown 周报转换为预览并按明确确认提交。',
        '使用入口：在安装目录内的“钉钉周报直写工具”文件夹操作。\n'
        '需要 Node.js/npm、Windows PowerShell；先运行 npm ci 安装锁定的官方 CLI。\n'
        '运行 scripts/Start-DingTalkLogin.ps1 自行登录，scripts/Get-DingTalkReportTemplates.ps1 查看自己的模板。\n'
        '运行 scripts/Initialize-DingTalkWeeklyReport.ps1 -TemplateName "你的模板名" -MainFieldName "你的正文字段" 完成配置。\n'
        '运行 scripts/Invoke-DingTalkWeeklyReport.ps1 -ReportPath "你的周报.md" 生成预览；正式提交按脚本提示另行明确确认。\n'
        '支持直接提供 Markdown，不要求安装周报 Skill。账户、模板配置和历史周报不随包分发。'),
    'codex_chinese_encoding_governance': (
        'PowerShell 检测工具', '检查文本文件编码与 PowerShell 编码环境，只提供检测功能。',
        '使用入口：在安装目录内的“Codex中文编码治理”文件夹使用 Windows PowerShell 运行。\n'
        '检测文件：.\\检测文本编码.ps1 -Path "待检测文件路径"\n'
        '验证环境：.\\验证编码环境.ps1\n'
        '不修改系统编码、用户 Profile 或 Codex 规则；检测结果供使用者判断。'),
}


def collect(project, selections):
    result = {}
    for selected in selections:
        rel = PurePosixPath(selected)
        if rel.is_absolute() or '..' in rel.parts or '\\' in selected or ':' in selected:
            raise ValueError('非法发布路径：' + selected)
        path = project.joinpath(*rel.parts)
        if not path.exists():
            raise ValueError('发布文件缺失：' + selected)
        candidates = path.rglob('*') if path.is_dir() else [path]
        for item in candidates:
            name = item.relative_to(project).as_posix()
            if any(part in SKIP for part in item.relative_to(project).parts):
                continue
            if not item.is_file():
                continue
            if item.is_symlink() or not item.resolve().is_relative_to(project.resolve()):
                raise ValueError('发布文件越界：' + name)
            if item.suffix.lower() in {'.key', '.pem', '.lic', '.db', '.sqlite', '.pyc'} or item.name.startswith('.env'):
                raise ValueError('发布文件包含私有配置：' + name)
            result[name] = item
    return result


def contract(project, entry, assets):
    reason = admission_reason(project, entry)
    if reason:
        raise NotInstallable(reason)
    manifest = project / '工具箱安装清单.json'
    custom = json.loads(manifest.read_text(encoding='utf-8-sig')) if manifest.is_file() else None
    ident = entry['id']
    notes = []
    if custom:
        kind = custom['kind']
        mappings = custom['files']
        files = collect(project, [row['source'] for row in mappings])
        # A manifest maps exact files so its target ownership is reviewable.
        if set(files) != {row['source'] for row in mappings}:
            raise ValueError('安装清单必须逐文件指定 source 和 target')
        for row in mappings:
            expected = row.get('sha256')
            if expected is not None and hashlib.sha256(files[row['source']].read_bytes()).hexdigest() != expected:
                raise ValueError('已发布文件缺失或校验不符，请重新发布：' + row['source'])
        targets = {row['source']: row['target'] for row in mappings}
        notes = custom.get('requirements', [])
    elif ident in RULES:
        kind, selections, notes = RULES[ident]
        files = collect(project, selections)
        targets = {name: entry['name'] + '/' + name for name in files}
        if ident == 'blender_mcp_tool':
            targets = {name: 'blender_mcp.py' for name in files}
        elif ident == 'substance_painter_community_mcp':
            targets = {name: 'painter_plugin.py' for name in files}
        elif ident == 'unity_mcp_watchdog':
            targets = {name: 'Assets/__CodexLocal/Editor/UnityMcpSessionAutoRestarter.cs' for name in files}
        elif ident == 'blender_backend_base':
            targets = {name: ('Assets/Editor/XxTools/BlenderBackend/' + name.removeprefix('unity/')
                             if name.startswith('unity/') else 'Assets/XxTools/BlenderBackend~/' + name) for name in files}
        elif ident == 'ai_scene_super_resolution':
            prefix = '发布包/LumaForge_AI场景图增强_正式/'
            targets = {name: entry['name'] + '/' + name.removeprefix(prefix) for name in files}
    elif entry['path'].split('/')[1] == 'Unity':
        kind = 'unity'
        # These projects declare partial/old packages; their Assets is authoritative.
        if ident in {'xx_shader', 'unity_auto_material_texture', 'intelligent_mesh_asset_pipeline'}:
            files = collect(project, ['Assets'])
            files = {n:p for n,p in files.items() if 'Scenes' not in PurePosixPath(n).parts and not n.endswith(('.unity', '.unity.meta'))}
        else:
            files = assets
        targets = {name: name for name in files}
        notes = ['需关闭目标 Unity 工程后安装；首次打开由 Unity 导入和编译。']
    else:
        raise NotInstallable('未声明软件安装清单与运行入口')
    if kind not in {'unity', 'blender', 'painter', 'portable'}:
        raise ValueError('不支持的安装目标类型：' + str(kind))
    if not any(PurePosixPath(name).suffix.lower() in HOST_SUFFIXES for name in files):
        raise NotInstallable('没有实际插件或程序文件')
    entrypoints = []
    if kind == 'portable':
        entrypoints = custom.get('entrypoints', []) if custom else [targets[name] for name in ENTRYPOINTS.get(ident, []) if name in targets]
        if not isinstance(entrypoints, list) or not entrypoints or any(
                not isinstance(name, str) or name not in targets.values()
                or PurePosixPath(name).suffix.lower() not in PROGRAM_SUFFIXES for name in entrypoints):
            raise ValueError('独立工具必须声明有效的 entrypoints（安装后的程序相对路径）')
        if custom and (len(entrypoints) != 1 or PurePosixPath(entrypoints[0]).suffix.lower() != '.exe'):
            raise ValueError('独立软件必须提供一个 EXE 主入口，不能要求用户运行脚本。')
    if ident in TOOL_GUIDES:
        notes = TOOL_GUIDES[ident][2].splitlines()
    rows = [{'source': name, 'target': targets[name], 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()} for name,path in sorted(files.items())]
    result = {'kind': kind, 'files': rows, 'dependencies': custom.get('dependencies', []) if custom else [], 'requirements': notes}
    if entrypoints:
        result['entrypoints'] = entrypoints
    if ident == 'unity_mcp_watchdog':
        result['required_unity_packages'] = ['com.coplaydev.unity-mcp']
    if not rows:
        result['blocked_reason'] = '项目没有当前可交付文件，请维护工具箱安装清单.json。'
    digest = hashlib.sha256(json.dumps(rows, sort_keys=True).encode('utf-8')).hexdigest()[:8]
    return result, files, '2026.10.13+' + digest
