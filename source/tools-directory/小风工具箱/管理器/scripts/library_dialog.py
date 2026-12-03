"""Maintenance controls use the same native UI and never install host plugins."""
from pathlib import Path
from PySide6.QtWidgets import (QDialog, QVBoxLayout, QFormLayout, QLineEdit, QComboBox,
    QDialogButtonBox, QLabel, QPushButton, QFileDialog, QMessageBox)
from PySide6.QtCore import Qt
from catalog_updates import normalize_library


def show_settings(window):
    dialog = QDialog(window)
    dialog.setWindowTitle('插件库与发布')
    dialog.resize(540, 340)
    layout = QVBoxLayout(dialog)
    current = QLabel('当前插件库\n' + str(window.max_root.parent))
    current.setWordWrap(True)
    current.setTextFormat(Qt.TextFormat.PlainText)
    layout.addWidget(current)
    hint = QLabel('本机或共享文件夹里的正式发布会自动检查并提示。\n离线时可使用应用内置插件；安装仍由你选择。')
    hint.setWordWrap(True)
    layout.addWidget(hint)
    def choose():
        selected = QFileDialog.getExistingDirectory(dialog, '选择小风工具箱或 Max 分类目录', str(window.max_root.parent))
        if selected:
            try:
                window._change_library(normalize_library(selected), remember=True)
                dialog.accept()
            except (ValueError, OSError) as error:
                QMessageBox.warning(dialog, '插件库未切换', str(error))
    for title, callback in [('选择插件库…', choose),
                            ('恢复默认／内置插件库', lambda: (window._default_library(), dialog.accept())),
                            ('新建插件或软件项目…', lambda: (dialog.accept(), new_project(window))),
                            ('发布已有项目更新…', lambda: (dialog.accept(), publish_project(window)))]:
        b = QPushButton(title)
        b.clicked.connect(callback)
        layout.addWidget(b)
    close = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
    close.rejected.connect(dialog.reject)
    layout.addWidget(close)
    dialog.exec()


def new_project(window):
    from project_workflow import init_project
    toolbox = window.max_root.parent
    if not (toolbox.parent / '项目注册表.json').is_file():
        QMessageBox.information(window, '先选择开发插件库', '内置发行只用于安装。请先选择带项目注册表的本机工具库，再创建项目。')
        return
    d = QDialog(window)
    d.setWindowTitle('新建项目 · 自动归类')
    layout = QVBoxLayout(d)
    form = QFormLayout()
    kind = QComboBox(); kind.addItem('宿主插件', 'plugin'); kind.addItem('独立软件', 'software')
    host = QComboBox(); host.addItems(['Max', 'Unity', 'Blender', 'SP'])
    def kinds_changed():
        host.clear()
        host.addItems(['Max', 'Unity', 'Blender', 'SP'] if kind.currentData() == 'plugin' else ['图片工具', '办公协作', '本地维护'])
    kind.currentIndexChanged.connect(kinds_changed)
    name, ident, version = QLineEdit(), QLineEdit(), QLineEdit('1.0.0')
    name.setPlaceholderText('中文项目名称'); ident.setPlaceholderText('例如 my_unity_tool')
    for caption, widget in [('项目类型', kind), ('所属分类', host), ('项目名称', name), ('唯一 ID', ident), ('初始版本', version)]:
        form.addRow(caption, widget)
    layout.addLayout(form)
    text = QLabel('创建源码目录和发布模板。填好实际文件并完成验证后，再发布到插件库。')
    text.setWordWrap(True); layout.addWidget(text)
    actions = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
    actions.button(QDialogButtonBox.StandardButton.Ok).setText('创建项目')
    actions.accepted.connect(d.accept); actions.rejected.connect(d.reject); layout.addWidget(actions)
    if d.exec() != QDialog.DialogCode.Accepted:
        return
    options = dict(kind=kind.currentData(), host=host.currentText(), name=name.text().strip(),
                   ident=ident.text().strip(), version=version.text().strip())
    def create():
        return init_project(toolbox, **options)
    def done(result):
        window.catalog_notice.setText('项目已按所属分类创建；填好发布模板并验证后，使用“发布已有项目更新”。')
        location = result.get('project') or result.get('path')
        if location:
            window.open_path(Path(location))
    window._run('正在创建项目…', create, done)


def publish_project(window):
    from project_workflow import publish_project as publish
    if not (window.max_root.parent.parent / '项目注册表.json').is_file():
        QMessageBox.information(window, '先选择开发插件库', '发布需要带项目注册表的本机开发库。')
        return
    selected = QFileDialog.getExistingDirectory(window, '选择已完成验证、准备发布的项目', str(window.max_root.parent))
    if not selected:
        return
    reply = QMessageBox.question(window, '发布插件更新', '将校验并发布该项目的当前文件、登记版本并通知管理器。\n请确认已完成该版本的必要验证。此操作不会安装插件。\n\n' + selected)
    if reply != QMessageBox.StandardButton.Yes:
        return
    window._run('正在校验并发布项目…', lambda: publish(Path(selected), toolbox=window.max_root.parent),
                lambda result: window.refresh())
