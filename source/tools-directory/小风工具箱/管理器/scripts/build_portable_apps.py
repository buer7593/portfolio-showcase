"""Build distributable desktop packages; never copy workstation user data."""
from pathlib import Path
import argparse
import ast
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time

APPS = {
 'image_batch_renamer': ('图片工具/图片批量命名工具', '图片批量命名工具', '1.0.0', 'native'),
 'image_tile_refine_canvas': ('图片工具/图片分块AI细化自由画布', '图片分块AI细化自由画布', '0.1.5+desktop.1', 'canvas'),
 'art_requirement_workflow_tool': ('办公协作/美术需求工作流工具', '美术需求工作流工具', '0.8.3+desktop.1', 'art'),
 'dingtalk_weekly_report_writer': ('办公协作/钉钉周报直写工具', '钉钉周报直写工具', '0.1.0+desktop.1', 'dingtalk'),
 'codex_chinese_encoding_governance': ('本地维护/Codex中文编码治理', '中文编码检测工具', '1.0.0', 'encoding'),
}
PRIVATE = {'.git', '.env', 'auth', 'data', 'temp', 'logs', '__pycache__', '.cache'}


def copy_clean(source, target):
    source, target = Path(source), Path(target)
    items = source.rglob('*') if source.is_dir() else [source]
    for path in items:
        if not path.is_file(): continue
        rel = path.relative_to(source) if source.is_dir() else Path(path.name)
        if any(p in PRIVATE for p in rel.parts) or path.suffix in {'.pyc', '.db', '.sqlite', '.key', '.pem'} or path.name.startswith('.env'): continue
        if path.is_symlink() or not path.resolve().is_relative_to(source.resolve() if source.is_dir() else source.parent.resolve()):
            raise ValueError('发布源含越界链接：' + str(path))
        dest = target / rel if source.is_dir() else target
        dest.parent.mkdir(parents=True, exist_ok=True); shutil.copy2(path, dest)


def copy_production_modules(project, target):
    lock = json.loads((project / 'package-lock.json').read_text(encoding='utf-8'))
    copied = []
    for rel, info in lock['packages'].items():
        if not rel or info.get('dev'): continue
        if info.get('os') and 'win32' not in info['os']: continue
        if info.get('cpu') and 'x64' not in info['cpu']: continue
        source = project / rel
        if not source.is_dir():
            if info.get('optional'): continue
            raise FileNotFoundError(source)
        # Copy each package separately; avoid pulling nested development modules.
        for path in source.rglob('*'):
            part = path.relative_to(source)
            if 'node_modules' in part.parts: continue
            if path.is_file(): copy_clean(path, target / rel / part)
        copied.append(rel)
    return copied


NODE_WRAPPER = '''import { createHttpServer } from './dist/server/server/http/server.js';
const app = createHttpServer({host:'127.0.0.1',port:0,dataRoot:process.argv[2]});
app.server.listen(0, '127.0.0.1', () => {
  process.stdout.write('XF_READY ' + process.argv[3] + ' ' + app.server.address().port + '\\n');
});
process.on('SIGTERM', async () => { await app.close(); process.exit(0); });
'''


def build(root=None, output=None, freeze=True):
    manager = Path(__file__).resolve().parents[1]
    root = Path(root) if root else manager.parents[1]
    toolbox = root / '小风工具箱'
    output = Path(output) if output else manager / 'release/独立软件'
    work = manager / '.build/独立软件'
    work.mkdir(parents=True, exist_ok=True); output.mkdir(parents=True, exist_ok=True)
    launcher = work / 'dist/LocalDesktop'
    if freeze:
        hidden = {'sqlite3', 'csv', 'http.server', 'mimetypes', 'encodings.gbk', 'encodings.gb18030'}
        for source in (toolbox/'办公协作/美术需求工作流工具/app').glob('*.py'):
            tree = ast.parse(source.read_text(encoding='utf-8-sig'))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    hidden.update(n.name for n in node.names)
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    hidden.add(node.module)
        spec = work/'LocalDesktop.spec'
        spec.write_text('from pathlib import Path\n'
            + 'a = Analysis(' + repr([str(manager/'scripts/portable_apps.py')])
            + ', hiddenimports=' + repr(sorted(hidden))
            + ', excludes=["PySide6.QtWebEngineWidgets", "PySide6.QtWebEngineCore"])\n'
            + 'a.binaries = [item for item in a.binaries if Path(item[0]).name.lower() not in ("icuuc.dll", "icuin.dll", "icudt78.dll")]\n'
            + 'pyz = PYZ(a.pure)\n'
            + 'exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="LocalDesktop", console=False, upx=False, icon='
            + repr(str(manager/'assets/app.ico')) + ')\n'
            + 'coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="LocalDesktop")\n', encoding='utf-8')
        command = [sys.executable, '-m', 'PyInstaller', '--noconfirm', '--clean',
                   '--distpath', str(work/'dist'), '--workpath', str(work/'work'), str(spec)]
        with (work/'launcher-build.log').open('w', encoding='utf-8') as log:
            subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, check=True)
    if not (launcher/'LocalDesktop.exe').is_file(): raise FileNotFoundError('独立软件启动器未构建')
    manifest = {}
    for ident, (relative, name, version, mode) in APPS.items():
        project = toolbox / relative
        package = output / name
        if package.exists():
            archive = manager/'audit'/('独立软件_' + time.strftime('%Y%m%d_%H%M%S'))/name
            archive.parent.mkdir(parents=True, exist_ok=True)
            if not package.resolve().is_relative_to(output.resolve()): raise ValueError('包路径越界')
            shutil.move(str(package), str(archive))
        package.mkdir()
        if mode == 'native':
            copy_clean(project/'bin/图片批量命名工具.exe', package/(name+'.exe'))
        else:
            copy_clean(launcher, package)
            (package/'LocalDesktop.exe').rename(package/(name+'.exe'))
            (package/'app.json').write_text(json.dumps({'id':ident,'name':name,'version':version,'mode':mode},ensure_ascii=False,indent=2),encoding='utf-8')
        payload = package/'payload'
        if mode == 'art':
            copy_clean(project/'app',payload/'app'); copy_clean(project/'web',payload/'web')
        elif mode == 'canvas':
            copy_clean(project/'dist',payload/'dist'); copy_clean(project/'package.json',payload/'package.json')
            modules = copy_production_modules(project,payload)
            node = shutil.which('node.exe')
            if not node: raise RuntimeError('构建电脑未找到 Node；使用端无需安装')
            copy_clean(Path(node),package/'runtime/node.exe')
            (payload/'desktop-server.mjs').write_text(NODE_WRAPPER,encoding='utf-8')
            (work/'node-production-modules.json').write_text(json.dumps(modules,ensure_ascii=False,indent=2),encoding='utf-8')
        elif mode == 'dingtalk':
            copy_clean(project/'scripts',payload/'scripts')
            for script in (payload/'scripts').glob('*.ps1'):
                # Windows PowerShell 5.1 parses UTF-8 reliably with a BOM.
                script.write_text(script.read_text(encoding='utf-8-sig'), encoding='utf-8-sig')
            # Official npm command is merely a Node shim around this binary.
            copy_clean(project/'node_modules/dingtalk-workspace-cli/vendor/dws.exe',payload/'runtime/dws.exe')
            for name_ in ['LICENSE','LICENSE.md','README.md']:
                if (project/'node_modules/dingtalk-workspace-cli'/name_).is_file():
                    copy_clean(project/'node_modules/dingtalk-workspace-cli'/name_,payload/'runtime'/name_)
            adapter = '''param([Parameter(Mandatory=$true,ValueFromRemainingArguments=$true)][string[]]$DwsArguments)
$ErrorActionPreference="Stop"
& (Join-Path (Split-Path -Parent $PSScriptRoot) "runtime/dws.exe") @DwsArguments
exit $LASTEXITCODE
'''
            (payload/'scripts/Invoke-LocalDws.ps1').write_text(adapter,encoding='utf-8-sig')
        entry = name+'.exe'
        requirements = ['双击 '+entry+' 即可打开；整个软件文件夹可移动，保留同目录运行文件。']
        if mode=='dingtalk': requirements.append('首次使用请在界面自行登录钉钉、配置自己的日志模板；未携带维护者账户或周报。')
        if mode=='canvas': requirements.append('AI 功能需要使用者在设置中配置模型服务；软件不附带 API 凭据。')
        (package/'使用说明.txt').write_text('\n'.join([name, '版本 '+version, *requirements]),encoding='utf-8')
        files = {p.relative_to(package).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(package.rglob('*')) if p.is_file()}
        manifest[ident] = {'root':package.relative_to(output).as_posix(),'entry':entry,'files':files,'version':version,'requirements':requirements}
        print(ident, len(files), 'files', flush=True)
    (output/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
    return manifest


if __name__=='__main__':
    parser=argparse.ArgumentParser(); parser.add_argument('--reuse-launcher',action='store_true'); args=parser.parse_args()
    build(freeze=not args.reuse_launcher)
