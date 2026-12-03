# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
import os
root = Path(SPECPATH)
bundle = Path(os.environ['XX_MAX_BUNDLE_ROOT'])
a = Analysis([str(root / 'scripts/desktop_app.py')], pathex=[str(root / 'scripts')],
             binaries=[], datas=[(str(root / 'assets/app.ico'), 'assets'), (str(bundle), 'bundled_max'), (os.environ['XX_HOST_BUNDLE_ROOT'], 'bundled_hosts')], hiddenimports=[],
             hookspath=[], hooksconfig={}, runtime_hooks=[],
             excludes=['tkinter', 'PyQt5', 'PyQt6', 'PySide2', 'matplotlib', 'numpy', 'pandas', 'PIL'], noarchive=False)
# Qt uses the Windows ICU API (unversioned ucnv_* exports). A Poppler/Conda
# icuuc.dll on PATH exposes suffixed ICU 78 exports and must not shadow System32.
a.binaries = [item for item in a.binaries
              if Path(item[0]).name.lower() not in ('icuuc.dll', 'icuin.dll', 'icudt78.dll')]
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name='小风工具箱',
          debug=False, bootloader_ignore_signals=False, strip=False, upx=False,
          console=False, disable_windowed_traceback=False,
          icon=str(root / 'assets/app.ico'), version=str(root / 'assets/version_info.txt'))
