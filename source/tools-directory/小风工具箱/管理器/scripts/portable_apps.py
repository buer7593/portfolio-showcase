"""Windowed, self-contained entrypoints for independently placed local tools."""
from __future__ import annotations
import argparse
import csv
import hashlib
import http.server
import json
import mimetypes
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import subprocess
import sys
import time
import traceback
import urllib.request
import webbrowser

_PROCESS_JOB = None


def contain_children():
    """A private Windows job owns this app and its complete descendant tree."""
    if os.name != 'nt':
        return
    import ctypes as c
    from ctypes import wintypes as w
    class Limits(c.Structure):
        _fields_ = [('process_time', c.c_int64), ('job_time', c.c_int64), ('flags', w.DWORD),
                    ('min_ws', c.c_size_t), ('max_ws', c.c_size_t), ('active', w.DWORD),
                    ('affinity', c.c_size_t), ('priority', w.DWORD), ('scheduling', w.DWORD)]
    class Io(c.Structure):
        _fields_ = [(name, c.c_uint64) for name in ('read_ops', 'write_ops', 'other_ops', 'read_bytes', 'write_bytes', 'other_bytes')]
    class Extended(c.Structure):
        _fields_ = [('basic', Limits), ('io', Io), ('process_mem', c.c_size_t), ('job_mem', c.c_size_t),
                    ('peak_process', c.c_size_t), ('peak_job', c.c_size_t)]
    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    kernel.GetCurrentProcess.restype = w.HANDLE
    kernel.CloseHandle.argtypes = [w.HANDLE]
    handle = kernel.CreateJobObjectW(None, None)
    info = Extended(); info.basic.flags = 0x2000 | 0x800  # KILL_ON_JOB_CLOSE, explicit BREAKAWAY_OK
    if not handle or not kernel.SetInformationJobObject(handle, 9, c.byref(info), c.sizeof(info)):
        if handle: kernel.CloseHandle(handle)
        raise c.WinError(c.get_last_error())
    if not kernel.AssignProcessToJobObject(handle, kernel.GetCurrentProcess()):
        error = c.get_last_error(); kernel.CloseHandle(handle)
        raise c.WinError(error)
    # Keep the non-inheritable handle until the app exits. Its children inherit
    # job membership, not the handle; all descendants then end with this app.
    global _PROCESS_JOB
    _PROCESS_JOB = handle


def open_browser(url):
    if os.name == 'nt':
        # Browser belongs to the user, never to our kill-on-close process job.
        explorer = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'explorer.exe'
        subprocess.Popen([str(explorer), url], creationflags=0x01000000 | 0x08000000)
    else:
        webbrowser.open(url)


def root_path():
    return Path(sys.executable).parent if getattr(sys, 'frozen', False) else Path(os.environ['XF_APP_ROOT'])


def detect_encoding(path):
    raw = Path(path).read_bytes()
    if raw.startswith(b'\xef\xbb\xbf'):
        encoding = 'UTF-8 BOM'
    elif raw.startswith(b'\xff\xfe'):
        encoding = 'UTF-16 LE BOM'
    elif raw.startswith(b'\xfe\xff'):
        encoding = 'UTF-16 BE BOM'
    else:
        try:
            raw.decode('utf-8', errors='strict')
            encoding = 'UTF-8 / ASCII'
        except UnicodeDecodeError:
            encoding = '非 UTF-8；可能为 GBK、其他编码或二进制'
    return {'path': str(Path(path).resolve()), 'bytes': len(raw), 'encoding': encoding}


def worker(root, data_root, token):
    sys.path.insert(0, str(root / 'payload'))
    from app.server import create_server
    server = create_server('127.0.0.1', 0, data_root)
    print('XF_READY ' + token + ' ' + str(server.server_port), flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


def web_command(root, config, data_root, token):
    if config['mode'] == 'art':
        command = [sys.executable]
        if not getattr(sys, 'frozen', False):
            command.append(str(Path(__file__).resolve()))
        return command + ['--worker', '--data-root', str(data_root), '--token', token]
    return [str(root / 'runtime/node.exe'), str(root / 'payload/desktop-server.mjs'), str(data_root), token]


def ps_command(root, name, args=()):
    # System interpreter is an OS component; Node/Python are not machine dependencies.
    powershell = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    return [str(powershell), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', str(root / 'payload/scripts' / name), *map(str, args)]


def preview_fingerprint(report, config):
    return hashlib.sha256(Path(report).read_bytes() + b'\0' + Path(config).read_bytes()).hexdigest()


def run_gui(root, config, self_test=None):
    from PySide6.QtCore import QProcess, QTimer
    from PySide6.QtWidgets import QApplication, QWidget, QVBoxLayout, QHBoxLayout, QLabel, QPushButton, QPlainTextEdit, QFileDialog, QLineEdit, QMessageBox
    app = QApplication.instance() or QApplication(sys.argv[:1])
    # Frozen apps modify the DLL search directory. External native software
    # must load its own libraries rather than the launcher's bundled DLLs.
    if os.name == 'nt':
        import ctypes
        ctypes.windll.kernel32.SetDllDirectoryW(None)
    app.setStyleSheet('''QWidget {background:#0b121c;color:#e9f2fa;font-family:"Microsoft YaHei UI";font-size:14px;}
      QLineEdit,QPlainTextEdit{background:#121f2d;border:1px solid #30445b;border-radius:7px;padding:8px;}
      QPushButton{background:#203447;border:1px solid #3a5368;border-radius:7px;padding:9px 16px;}
      QPushButton:hover{background:#2c4960;} QPushButton:disabled{color:#6c8292;}
      QLabel#title{font-size:25px;font-weight:600;color:#cef66a;}''')

    class Window(QWidget):
        def __init__(self):
            super().__init__()
            self.setWindowTitle(config['name'])
            self.resize(820, 580)
            self.process = None
            self.pending = ''
            self.ready = None
            self.preview_hash = None
            self.pending_preview_hash = None
            self.operation = None
            self.token = secrets.token_hex(16)
            self.test_path = Path(self_test) if self_test else None
            self.data_root = (self.test_path.parent / (config['id'] + '-runtime')) if self.test_path else root / '用户数据'
            layout = QVBoxLayout(self)
            layout.setContentsMargins(24,24,24,24)
            layout.setSpacing(14)
            title = QLabel(config['name']); title.setObjectName('title'); layout.addWidget(title)
            layout.addWidget(QLabel('独立桌面工具  ·  ' + config['version']))
            self.status = QLabel('准备就绪'); self.status.setWordWrap(True); layout.addWidget(self.status)
            self.actions = QHBoxLayout(); layout.addLayout(self.actions)
            self.log = QPlainTextEdit(); self.log.setReadOnly(True)
            self.log.setPlaceholderText('操作结果会显示在这里。')
            self.buttons = []
            if config['mode'] in {'art', 'canvas'}:
                self.add_button('打开工作台', self.start_web)
                self.add_button('停止服务', self.stop)
                self.status.setText('打开后在浏览器中使用。关闭本窗口将停止本工具服务。')
            elif config['mode'] == 'encoding':
                self.add_button('选择文件并检测', self.encoding)
                self.status.setText('只读取选中的文本文件，显示编码与大小。')
            elif config['mode'] == 'dingtalk':
                self.report = QLineEdit(); self.report.setPlaceholderText('选择 Markdown 周报文件')
                layout.addWidget(self.report)
                self.template = QLineEdit(); self.template.setPlaceholderText('钉钉日志模板名称（填写你自己的模板）'); layout.addWidget(self.template)
                self.field = QLineEdit(); self.field.setPlaceholderText('模板中用于周报正文的字段名称'); layout.addWidget(self.field)
                self.add_button('选择周报', self.pick_report)
                self.add_button('登录钉钉', lambda: self.ps('Start-DingTalkLogin.ps1', ['-Device']))
                self.add_button('读取模板', lambda: self.ps('Get-DingTalkReportTemplates.ps1'))
                second = QHBoxLayout(); layout.addLayout(second)
                self.add_button('保存模板配置', self.initialize, second)
                self.add_button('预览周报', self.preview, second)
                self.submit = self.add_button('确认提交…', self.send, second)
                self.submit.setEnabled(False)
                self.status.setText('先登录并配置模板。预览不会创建日志；提交前会再次确认。')
                self.report.textChanged.connect(self.invalidate)
                self.template.textChanged.connect(self.invalidate)
                self.field.textChanged.connect(self.invalidate)
            layout.addWidget(self.log, 1)
            self.timeout = QTimer(self); self.timeout.setSingleShot(True); self.timeout.timeout.connect(self.timed_out)
            if self_test:
                QTimer.singleShot(100, self.test)
            elif config['mode'] in {'art', 'canvas'}:
                QTimer.singleShot(100, self.start_web)

        def add_button(self, text, callback, row=None):
            button = QPushButton(text); button.clicked.connect(callback)
            (row or self.actions).addWidget(button); self.buttons.append(button)
            return button

        def busy(self):
            return self.process is not None and self.process.state() != QProcess.NotRunning

        def launch(self, command, cwd, operation, timeout=60000):
            if self.busy():
                QMessageBox.information(self, '正在运行', '请先完成当前操作或停止服务。'); return
            self.operation = operation; self.pending = ''; self.ready = None
            self.process = QProcess(self)
            self.process.setWorkingDirectory(str(cwd))
            self.process.setProcessChannelMode(QProcess.MergedChannels)
            self.process.readyReadStandardOutput.connect(self.output)
            self.process.finished.connect(self.finished)
            self.process.errorOccurred.connect(lambda _: self.status.setText('无法启动：' + self.process.errorString()))
            self.log.clear(); self.status.setText('正在启动…')
            self.process.start(command[0], command[1:])
            self.timeout.start(timeout)

        def output(self):
            raw = bytes(self.process.readAllStandardOutput())
            try: text = raw.decode('utf-8')
            except UnicodeDecodeError: text = raw.decode('gb18030', errors='replace')
            self.log.insertPlainText(text)
            self.pending += text
            for line in self.pending.splitlines():
                prefix = 'XF_READY ' + self.token + ' '
                if line.startswith(prefix) and self.ready is None:
                    self.ready = 'http://127.0.0.1:' + str(int(line[len(prefix):]))
                    self.timeout.stop(); self.status.setText('运行中  ·  ' + self.ready)
                    if self.test_path:
                        QTimer.singleShot(150, self.finish_test)
                    else:
                        open_browser(self.ready)

        def finished(self, code, _status):
            self.timeout.stop()
            if self.operation == 'preview' and code == 0:
                try:
                    current = preview_fingerprint(self.report.text(), root / 'payload/auth/active-template.json')
                    self.preview_hash = current if current == self.pending_preview_hash else None
                    self.submit.setEnabled(self.preview_hash is not None)
                except OSError: self.invalidate()
            self.status.setText('操作完成' if code == 0 else '操作未完成，请查看结果（代码 ' + str(code) + '）')
            if self.test_path and not self.ready:
                self.finish_test(error='服务提前退出：' + str(code))

        def timed_out(self):
            self.stop(); self.status.setText('操作超时，请查看结果后重试。')
            if self.test_path: self.finish_test(error='启动超时')

        def stop(self):
            if self.busy():
                self.process.terminate()
                if not self.process.waitForFinished(3000):
                    self.process.kill(); self.process.waitForFinished(3000)
            self.timeout.stop()

        def start_web(self):
            if self.ready and self.busy():
                if not self.test_path: open_browser(self.ready)
                return
            self.data_root.mkdir(parents=True, exist_ok=True)
            self.launch(web_command(root, config, self.data_root, self.token), root / 'payload', 'web')

        def encoding(self):
            paths, _ = QFileDialog.getOpenFileNames(self, '选择文本文件')
            for path in paths:
                try: self.log.appendPlainText(json.dumps(detect_encoding(path), ensure_ascii=False, indent=2))
                except OSError as exc: self.log.appendPlainText(str(exc))

        def pick_report(self):
            path, _ = QFileDialog.getOpenFileName(self, '选择周报', '', 'Markdown (*.md);;文本文件 (*.txt)')
            if path: self.report.setText(path)

        def invalidate(self):
            self.preview_hash = None
            self.pending_preview_hash = None
            if hasattr(self, 'submit'): self.submit.setEnabled(False)

        def ps(self, name, args=(), operation='command'):
            self.launch(ps_command(root, name, args), root / 'payload', operation, 300000)

        def initialize(self):
            self.invalidate()
            if not self.template.text().strip() or not self.field.text().strip():
                QMessageBox.information(self, '填写模板', '请填写模板名称和正文字段名称。'); return
            self.ps('Initialize-DingTalkWeeklyReport.ps1', ['-TemplateName', self.template.text(), '-MainFieldName', self.field.text()])

        def preview(self):
            if self.busy():
                return
            self.invalidate()
            if not Path(self.report.text()).is_file():
                QMessageBox.information(self, '选择周报', '请先选择周报文件。'); return
            try:
                self.pending_preview_hash = preview_fingerprint(self.report.text(), root / 'payload/auth/active-template.json')
            except OSError:
                QMessageBox.information(self, '配置模板', '请先登录并保存模板配置。'); return
            self.ps('Invoke-DingTalkWeeklyReport.ps1', ['-ReportPath', self.report.text()], 'preview')

        def send(self):
            try: current = preview_fingerprint(self.report.text(), root / 'payload/auth/active-template.json')
            except OSError: current = None
            if current is None or current != self.preview_hash:
                self.invalidate(); QMessageBox.information(self, '重新预览', '文件或模板已经变化，请重新预览。'); return
            if QMessageBox.question(self, '提交到钉钉', '将按刚才预览的内容创建一条真实钉钉日志。确认提交？', QMessageBox.Yes | QMessageBox.No, QMessageBox.No) != QMessageBox.Yes: return
            self.invalidate()
            self.ps('Invoke-DingTalkWeeklyReport.ps1', ['-ReportPath', self.report.text(), '-Submit', '-ConfirmText', 'CONFIRM_CREATE_DINGTALK_REPORT'])

        def test(self):
            if config['mode'] in {'art', 'canvas'}: self.start_web()
            else: self.finish_test()

        def finish_test(self, error=None):
            if getattr(self, 'test_finished', False): return
            self.test_finished = True
            result = {'id': config['id'], 'window': self.windowTitle(), 'mode': config['mode'], 'version': config['version'], 'ok': not error, 'external_actions': 0}
            if self.ready and not error:
                try:
                    with urllib.request.urlopen(self.ready + '/api/health', timeout=5) as response:
                        result['http_status'] = response.status
                        result['health'] = json.loads(response.read())
                except Exception as exc: result.update(ok=False, error=str(exc))
            if error: result['error'] = error
            self.test_path.parent.mkdir(parents=True, exist_ok=True)
            self.grab().save(str(self.test_path.with_suffix('.png')))
            self.stop()
            result['child_stopped'] = not self.busy()
            self.test_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
            QTimer.singleShot(0, app.quit)

        def closeEvent(self, event):
            self.stop(); event.accept()

    window = Window(); window.show()
    def exception_hook(kind, value, tb):
        error = ''.join(traceback.format_exception(kind, value, tb))
        if self_test:
            window.finish_test(error=error)
        else:
            window.log.appendPlainText(error)
            window.status.setText('操作遇到问题，请查看结果。')
    sys.excepthook = exception_hook
    return app.exec()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--worker', action='store_true')
    parser.add_argument('--data-root')
    parser.add_argument('--token')
    parser.add_argument('--self-test-output')
    args = parser.parse_args()
    root = root_path()
    if args.worker:
        # Windowed PyInstaller has no standard streams; explicit handles make
        # this internal worker usable through QProcess pipes.
        if sys.stdout is None:
            import ctypes
            import msvcrt
            ctypes.windll.kernel32.GetStdHandle.restype = ctypes.c_void_p
            handle = ctypes.windll.kernel32.GetStdHandle(-11)
            sys.stdout = os.fdopen(msvcrt.open_osfhandle(handle, os.O_WRONLY), 'w', encoding='utf-8', closefd=False)
        return worker(root, args.data_root, args.token)
    contain_children()
    config = json.loads((root / 'app.json').read_text(encoding='utf-8'))
    return run_gui(root, config, args.self_test_output)


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception:
        if '--self-test-output' in sys.argv:
            path = Path(sys.argv[sys.argv.index('--self-test-output') + 1])
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({'ok': False, 'error': traceback.format_exc()}, ensure_ascii=False, indent=2), encoding='utf-8')
        else:
            raise
