"""Shared plugin installation workspace for all non-Max categories."""
from pathlib import Path
from PySide6.QtCore import Qt, QThread, QTimer
from PySide6.QtGui import QColor, QTextOption
from PySide6.QtWidgets import (QWidget, QVBoxLayout, QHBoxLayout, QLineEdit, QComboBox,
    QTableWidget, QTableWidgetItem, QHeaderView, QTextBrowser, QPushButton, QFileDialog,
    QMessageBox, QLabel, QFrame, QScrollArea, QSizePolicy, QDialog, QDialogButtonBox)
import host_catalog
import integration_core
import portable_launch
from target_picker import TargetPicker

KINDS = {"unity": "Unity 工程", "blender": "Blender 插件目录", "painter": "Substance Painter 插件目录", "portable": "独立工具目录"}
TARGET_HELP = {
    "painter": "选择 Substance Painter 的 python/plugins 目录。安装后在 Painter 插件菜单启用 painter_plugin。",
    "unity": "选择包含 Assets 和 ProjectSettings 的 Unity 工程。预览将核对文件与依赖，安装保留原文件备份。",
    "blender": "选择对应 Blender 版本的 scripts/addons 目录。安装后在 Blender 偏好设置中启用插件。",
    "portable": "选择软件存放目录，放置后点击“打开工具”，也可直接双击目录中的 EXE。整体保留软件文件夹即可使用。",
}

class _Task(QThread):
    def __init__(self, task, parent):
        super().__init__(parent)
        self.task = task
        self.outcome = None
    def run(self):
        try:
            self.outcome = (True, self.task())
        except Exception as error:
            self.outcome = (False, str(error))

def label(text, name=None):
    widget = QLabel(text)
    if name:
        widget.setObjectName(name)
    widget.setWordWrap(True)
    widget.setMinimumWidth(0)
    return widget

class _DetailBrowser(QTextBrowser):
    """Grow with wrapped content; the containing target card owns scrolling."""
    def __init__(self):
        super().__init__()
        self._fitting = False
        self._fit_timer = QTimer(self)
        self._fit_timer.setSingleShot(True)
        self._fit_timer.timeout.connect(self._fit)
        self.setStyleSheet("QTextBrowser { color: #9aaabe; background: transparent; border: none; padding: 0px; }")
        self.document().setDocumentMargin(0)
        self.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.document().documentLayout().documentSizeChanged.connect(self._schedule_fit)
        self.document().contentsChanged.connect(self._schedule_fit)

    def _schedule_fit(self, *_):
        # Hidden pages and frozen startup can update text before the final layout.
        # Coalesce changes, then measure after Qt has applied viewport geometry.
        if not self._fitting:
            self._fit_timer.start(0)

    def showEvent(self, event):
        super().showEvent(event)
        self._schedule_fit()

    def _fit(self, *_):
        if getattr(self, "_fitting", False):
            return
        self._fitting = True
        try:
            self.document().setTextWidth(max(1, self.viewport().width()))
            self.setFixedHeight(max(180, int(self.document().size().height()) + 16))
        finally:
            self._fitting = False

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._schedule_fit()

class HostLibrary(QWidget):
    def __init__(self, max_root, open_path, category=None, records=None):
        super().__init__()
        self.max_root, self.open_path, self.category = max_root, open_path, category
        self.records, self.all_records, self.states = [], [], {}
        self.checked, self.plan = set(), None
        self._generation, self._busy, self._worker = 0, False, None
        self._targets = {}
        self._mode = {"Unity": "unity", "Blender": "blender", "SubstancePainter": "painter"}.get(category, "portable")
        self._scan_timer = QTimer(self)
        self._scan_timer.setSingleShot(True)
        self._scan_timer.timeout.connect(self._refresh_status)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(18)
        metrics = QHBoxLayout()
        metrics.setSpacing(12)
        self.metrics = {}
        for key, title, hint in (("discovered", "已发现插件", "来自当前分类"), ("detected", "已检测到安装", "核对所选目标及本机已有工具"), ("selected", "本次已选", "依赖将在预览时补齐")):
            card = QFrame(objectName="card")
            cl = QVBoxLayout(card)
            cl.setContentsMargins(17, 12, 17, 12)
            cl.setSpacing(1)
            row = QHBoxLayout()
            row.addWidget(label(title, "muted"), 1)
            value = label("0", "accentStat" if key == "selected" else "stat")
            row.addWidget(value)
            cl.addLayout(row)
            cl.addWidget(label(hint, "small"))
            self.metrics[key] = value
            metrics.addWidget(card, 1)
        layout.addLayout(metrics)
        body = QHBoxLayout()
        body.setSpacing(16)
        center = QFrame(objectName="card")
        center.setMinimumWidth(0)
        column = QVBoxLayout(center)
        column.setContentsMargins(14, 14, 14, 10)
        column.setSpacing(10)
        bar = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText("搜索插件名称或 ID…")
        self.search.textChanged.connect(self.filter)
        self.host = QComboBox()
        self.host.setMinimumWidth(110)
        self.host.addItem("全部类型")
        self.host.currentTextChanged.connect(self.filter)
        self.status_filter = QComboBox()
        self.status_filter.addItems(["全部状态", "已安装", "未安装", "可更新", "需要处理", "仅提供说明"])
        self.status_filter.currentTextChanged.connect(self.filter)
        bar.addWidget(self.search, 1)
        bar.addWidget(self.host)
        bar.addWidget(self.status_filter)
        column.addLayout(bar)
        row = QHBoxLayout()
        row.addWidget(label("插件列表", "sectionTitle"), 1)
        self.select_button, self.update_button, self.clear_button = QPushButton("选择当前列表"), QPushButton("选择可更新"), QPushButton("清空选择")
        for button in (self.select_button, self.update_button, self.clear_button):
            button.setObjectName("link")
            row.addWidget(button)
        self.select_button.clicked.connect(self.select_visible)
        self.update_button.clicked.connect(lambda: self.select_visible(updates_only=True))
        self.clear_button.clicked.connect(self.clear_selection)
        column.addLayout(row)
        self.table = QTableWidget(0, 4)
        self.table.setHorizontalHeaderLabels(["", "插件名称 / 目录版本", "已安装版本", "安装状态"])
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setMinimumSectionSize(30)
        for col, width in ((0, 34), (2, 130), (3, 145)):
            header.setSectionResizeMode(col, QHeaderView.ResizeMode.Fixed)
            self.table.setColumnWidth(col, width)
        self.table.verticalHeader().hide()
        self.table.setAlternatingRowColors(True)
        self.table.setShowGrid(False)
        self.table.setWordWrap(False)
        self.table.setTextElideMode(Qt.TextElideMode.ElideRight)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table.currentCellChanged.connect(self.details)
        self.table.itemChanged.connect(self._check_changed)
        column.addWidget(self.table, 1)
        self.summary = label("选择安装目标后核对版本与安装状态。", "small")
        column.addWidget(self.summary)
        body.addWidget(center, 1)
        self.target_scroll = QScrollArea(objectName="installationDetails")
        self.target_scroll.setWidgetResizable(True)
        self.target_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.target_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.target_scroll.setFixedWidth(320)
        target_card = QFrame(objectName="targetCard")
        target_card.setMinimumWidth(0)
        right = QVBoxLayout(target_card)
        right.setContentsMargins(16, 17, 16, 17)
        right.setSpacing(10)
        right.addWidget(label("安装目标", "sectionTitle"))
        eyebrow = label("TARGET ENVIRONMENT", "eyebrow")
        right.addWidget(eyebrow)
        self.target_kind = QComboBox()
        self.target_kind.setSizeAdjustPolicy(QComboBox.SizeAdjustPolicy.AdjustToMinimumContentsLengthWithIcon)
        self.target_kind.setMinimumContentsLength(8)
        self.target_kind.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        for kind, title in KINDS.items():
            self.target_kind.addItem(title, kind)
        self.target_kind.setCurrentIndex(self.target_kind.findData(self._mode))
        self.target_kind.currentIndexChanged.connect(self._kind_changed)
        right.addWidget(self.target_kind)
        self.target_label = label(KINDS[self._mode], "muted")
        right.addWidget(self.target_label)
        self.target = QLineEdit()
        self.target.setPlaceholderText("请选择安装目标…")
        self.target.textChanged.connect(self._target_changed)
        right.addWidget(self.target)
        self.target_picker = TargetPicker(self._mode, category, lambda: self.target.text())
        self.target_picker.chosen.connect(self._choose_discovered)
        self.target.editingFinished.connect(lambda: self.target_picker.remember(self.target.text().strip()))
        right.addWidget(self.target_picker)
        self.browse_button = QPushButton("选择安装目录…")
        self.browse_button.clicked.connect(self.choose_target)
        right.addWidget(self.browse_button)
        self.target_help = label(TARGET_HELP[self._mode], "muted")
        right.addWidget(self.target_help)
        right.addSpacing(8)
        right.addWidget(label("插件详情", "sectionTitle"))
        self.detail = _DetailBrowser()
        self.detail.setFrameShape(QFrame.Shape.NoFrame)
        self.detail.setOpenExternalLinks(False)
        self.detail.setWordWrapMode(QTextOption.WrapMode.WrapAnywhere)
        self.detail.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.detail.setMinimumWidth(0)
        self.detail.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        right.addWidget(self.detail)
        self.open_button, self.guide_button, self.export_button = QPushButton("打开项目目录  ↗"), QPushButton("查看使用说明"), QPushButton("导出安装包")
        self.launch_button = QPushButton("打开工具  →")
        self.launch_button.setObjectName("primary")
        self.launch_button.clicked.connect(self.launch_tool)
        self.open_button.clicked.connect(self.open_project)
        self.guide_button.clicked.connect(self.show_guide)
        self.export_button.clicked.connect(self.export)
        for button in (self.open_button, self.guide_button, self.export_button):
            right.addWidget(button)
        right.addStretch()
        self.target_scroll.setWidget(target_card)
        body.addWidget(self.target_scroll)
        layout.addLayout(body, 1)
        footer = QFrame(objectName="footer")
        actions = QHBoxLayout(footer)
        actions.setContentsMargins(14, 12, 14, 12)
        self.message = label("选择需要安装或更新的插件，先预览本次改动。", "muted")
        actions.addWidget(self.message, 1)
        actions.addWidget(self.launch_button)
        self.history_button, self.preview_button, self.install_button = QPushButton("安装历史 / 恢复"), QPushButton("预览安装"), QPushButton("安装所选插件  →")
        self.install_button.setObjectName("primary")
        self.history_button.clicked.connect(self.show_history)
        self.preview_button.clicked.connect(self.preview)
        self.install_button.clicked.connect(self.install)
        for button in (self.history_button, self.preview_button, self.install_button):
            actions.addWidget(button)
        layout.addWidget(footer)
        self.reload(records)

    def _eligible(self, record):
        contract = record.get("install") or {}
        return bool(contract.get("kind") == self._mode and contract.get("files") and not contract.get("blocked_reason"))

    def _state(self, record):
        contract = record.get("install") or {}
        if not contract.get("files") or contract.get("blocked_reason"):
            return {"status": "仅提供说明", "installed": None, "detected": False, "note": contract.get("blocked_reason") or record.get("notes") or "此项目尚无可自动安装的交付文件，请查看使用说明。"}
        if contract.get("kind") != self._mode:
            return {"status": "切换安装目标", "installed": None, "detected": False, "note": "请切换到“" + KINDS.get(contract.get("kind"), str(contract.get("kind"))) + "”后安装。"}
        return self.states.get(record["id"], {"status": "待检测" if self.target.text().strip() else "待选择目标", "installed": None, "detected": False})

    def _invalidate(self):
        self.plan = None
        self._generation += 1
        self._buttons()

    def reload(self, records=None):
        self._invalidate()
        try:
            self.all_records = host_catalog.load(self.max_root) if records is None else records
            self.records = [r for r in self.all_records if not self.category or r["host"] == self.category]
            self.summary.setText("识别所选目标和本机已有工具；安装操作只写入右侧所选目标。")
        except Exception as error:
            self.records = []
            self.summary.setText("目录读取失败：" + str(error))
        self.checked.intersection_update(r["id"] for r in self.records if self._eligible(r))
        self.states = {}
        selected_type = self.host.currentText()
        self.host.blockSignals(True)
        self.host.clear()
        self.host.addItems(["全部类型", *sorted({r.get("group", "工具与插件") for r in self.records})])
        self.host.setCurrentIndex(max(0, self.host.findText(selected_type)))
        self.host.blockSignals(False)
        self._render()
        self.target_picker.refresh(self._mode)
        if self.target.text().strip() or self._mode == 'portable':
            self._scan_timer.start(250)

    def _render(self):
        self.table.blockSignals(True)
        self.table.setRowCount(len(self.records))
        for row, record in enumerate(self.records):
            state = self._state(record)
            check = QTableWidgetItem()
            check.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
            if self._eligible(record):
                check.setFlags(check.flags() | Qt.ItemFlag.ItemIsUserCheckable)
                check.setCheckState(Qt.CheckState.Checked if record["id"] in self.checked else Qt.CheckState.Unchecked)
            check.setToolTip(state.get("note") or "勾选后预览安装")
            self.table.setItem(row, 0, check)
            version = record.get("version") or record.get("release_version") or "未标注"
            for col, value in enumerate((record["name"] + "\n" + str(version), state.get("installed") or "—", state.get("status") or "待检测"), 1):
                item = QTableWidgetItem(str(value))
                item.setToolTip(str(value) + ("\n" + str(state["note"]) if state.get("note") else ""))
                if col == 3 and state.get("status") in {"已安装", "最新"}:
                    item.setForeground(QColor("#c9ff59"))
                self.table.setItem(row, col, item)
            self.table.setRowHeight(row, 60)
        self.table.blockSignals(False)
        self.filter()
        self._metrics()
        self._buttons()

    def filter(self, *_):
        if not hasattr(self, "table"):
            return
        query, group, status = self.search.text().strip().casefold(), self.host.currentText(), self.status_filter.currentText()
        visible = []
        for row, record in enumerate(self.records):
            state = self._state(record)
            actual = state.get("status", "")
            match = status == "全部状态" or actual == status
            if status == "已安装":
                match = bool(state.get("detected"))
            elif status == "可更新":
                match = "更新" in actual
            elif status == "需要处理":
                match = any(word in actual for word in ("异常", "冲突", "缺失", "修改", "失败", "不匹配", "需修复", "文件已变更"))
            show = query in (record["name"] + record["id"]).casefold() and (group == "全部类型" or group == record.get("group", "工具与插件")) and match
            self.table.setRowHidden(row, not show)
            if show:
                visible.append(row)
        if self.table.currentRow() not in visible:
            self.table.setCurrentCell(visible[0] if visible else -1, 1)
        self.details()

    def current(self):
        row = self.table.currentRow()
        return self.records[row] if 0 <= row < len(self.records) and not self.table.isRowHidden(row) else None

    def details(self, *_):
        record = self.current()
        location = self._state(record).get('location') if record else None
        portable = bool(record and record.get('install', {}).get('kind') == 'portable')
        entries = record.get('install', {}).get('entrypoints', []) if record else []
        self.launch_button.setVisible(portable)
        self.launch_button.setEnabled(bool(portable and len(entries) == 1 and entries[0].lower().endswith('.exe')
                                           and self._state(record).get('status') == '已安装') and not self._busy)
        self.open_button.setText('打开本机目录  ↗' if location else '打开项目目录  ↗')
        self.open_button.setEnabled(bool(record and (location or record.get("project"))) and not self._busy)
        self.guide_button.setEnabled(bool(record) and not self._busy)
        self.export_button.setVisible(True)
        self.export_button.setEnabled(bool(record and record.get("files")) and not self._busy)
        if not record:
            self.detail.setPlainText("没有符合条件的插件。")
            return
        contract, state = record.get("install") or {}, self._state(record)
        names = {r["id"]: r["name"] for r in self.all_records}
        deps = "、".join(names.get(pid, pid) for pid in (contract.get("dependencies") or record.get("dependencies") or [])) or "无"
        requirements = contract.get("requirements") or []
        version = record.get("version") or record.get("release_version") or "未标注"
        text = f"{record['name']}\n\n{record.get('description') or ''}\n\n版本  {version}\n已安装  {state.get('installed') or '—'}\n状态  {state.get('status')}\n\n分类  {record['host']} / {record.get('group', '工具与插件')}\n依赖  {deps}"
        if not record.get("version") and record.get("release_version"):
            text += "\n版本号为本工具箱的交付版本。"
        if requirements:
            text += "\n\n运行要求\n" + "\n".join(str(r) for r in requirements)
        if state.get('location'):
            text += '\n\n本机位置\n' + state['location']
            text += '\n\n使用入口\n' + '\n'.join(state.get('entrypoints', []))
        if state.get("note"):
            text += "\n\n" + str(state["note"])
        if contract.get("files"):
            text += f"\n\n交付文件  {len(contract['files'])} 个"
        self.detail.setPlainText(text)

    def _metrics(self):
        self.metrics["discovered"].setText(str(len(self.records)))
        self.metrics["detected"].setText(str(sum(bool(self._state(r).get("detected")) for r in self.records)) if self.target.text().strip() or self._mode == 'portable' else "—")
        self.metrics["selected"].setText(str(len(self.checked)))

    def _buttons(self):
        if not hasattr(self, "install_button"):
            return
        ready = bool(self.checked and self.target.text().strip()) and not self._busy
        self.preview_button.setEnabled(ready)
        self.install_button.setEnabled(ready and self.plan is not None)
        self.history_button.setEnabled(bool(self.target.text().strip()) and not self._busy)
        self.preview_button.setText('预览放置' if self._mode == 'portable' else '预览安装')
        self.install_button.setText('放置所选软件  →' if self._mode == 'portable' else '安装所选插件  →')

    def _check_changed(self, item):
        if item.column() != 0:
            return
        record = self.records[item.row()]
        if self._eligible(record) and item.checkState() == Qt.CheckState.Checked:
            self.checked.add(record["id"])
        else:
            self.checked.discard(record["id"])
        self._invalidate()
        self._metrics()

    def select_visible(self, _checked=False, updates_only=False):
        for row, record in enumerate(self.records):
            if not self.table.isRowHidden(row) and self._eligible(record) and (not updates_only or "更新" in self._state(record).get("status", "")):
                self.checked.add(record["id"])
        self._invalidate()
        self._render()

    def clear_selection(self):
        self.checked.clear()
        self._invalidate()
        self._render()

    def _kind_changed(self, *_):
        self._targets[self._mode] = self.target.text()
        self._mode = self.target_kind.currentData()
        self.checked.clear()
        self.states = {}
        self.target_label.setText(KINDS[self._mode])
        self.target_help.setText(TARGET_HELP[self._mode])
        self.target.setText(self._targets.get(self._mode, ""))
        self._invalidate()
        self._render()

        self.target_picker.refresh(self._mode)

    def _target_changed(self, *_):
        self.target.setToolTip(self.target.text())
        self.states = {}
        self._invalidate()
        self._render()
        self._scan_timer.start(450)

    def choose_target(self):
        folder = QFileDialog.getExistingDirectory(self, "选择" + KINDS[self._mode], self.target.text())
        if folder:
            self.target.setText(folder)
            self.target.setCursorPosition(0)
            self.target_picker.remember(folder)

    def _choose_discovered(self, row):
        self.target.setText(row['path'])
        self.target.setCursorPosition(0)

    def showEvent(self, event):
        super().showEvent(event)
        if (self.target.text().strip() or self._mode == 'portable') and not self.states:
            self._scan_timer.start(300)

    def _refresh_status(self):
        if getattr(self.window(), '_smoke_output', None):
            return  # The screenshot pass takes a synchronous, read-only snapshot.
        if self._busy or not self.isVisible() or (not self.target.text().strip() and self._mode != 'portable'):
            return
        generation, target, mode, records = self._generation, self.target.text().strip() or None, self._mode, list(self.records)
        def complete(states):
            if generation == self._generation:
                self.states = {item["id"]: item for item in states}
                self._render()
        self._dispatch("正在核对插件安装状态…", lambda: integration_core.library_statuses(records, target, mode), complete)

    def set_busy(self, busy):
        self._busy = bool(busy)
        for widget in (self.table, self.target, self.target_kind, self.target_picker, self.browse_button, self.select_button, self.update_button, self.clear_button):
            widget.setEnabled(not busy)
        self._buttons()
        self.details()
        if not busy and self.isVisible() and self.target.text().strip() and not self.states:
            self._scan_timer.start(300)

    def _dispatch(self, text, task, success):
        if self._busy:
            return
        self._scan_timer.stop()
        self.set_busy(True)
        self.message.setText(text)
        def finish(outcome):
            self.set_busy(False)
            if outcome[0]:
                self.message.setText("操作完成。")
                success(outcome[1])
            else:
                self.message.setText("操作未完成，请检查提示后重试。")
                QMessageBox.warning(self, "操作未完成", str(outcome[1]))
        def wrapped():
            try:
                return True, task()
            except Exception as error:
                return False, str(error)
        runner = getattr(self.window(), "_run", None)
        if callable(runner):
            runner(text, wrapped, finish)
        else:
            self._worker = _Task(task, self)
            worker = self._worker
            worker.finished.connect(lambda: finish(worker.outcome))
            worker.start()

    def _show_text(self, title, text, accept=None):
        dialog = QDialog(self)
        dialog.setWindowTitle(title)
        dialog.resize(780, 540)
        layout = QVBoxLayout(dialog)
        browser = QTextBrowser()
        browser.setWordWrapMode(QTextOption.WrapMode.WrapAnywhere)
        browser.setPlainText(text)
        layout.addWidget(browser)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Cancel if accept else QDialogButtonBox.StandardButton.Close)
        if accept:
            buttons.addButton(accept, QDialogButtonBox.ButtonRole.AcceptRole).setObjectName("primary")
        buttons.accepted.connect(dialog.accept)
        buttons.rejected.connect(dialog.reject)
        layout.addWidget(buttons)
        return dialog.exec() == QDialog.DialogCode.Accepted

    def preview(self):
        if not self.checked or not self.target.text().strip():
            return
        generation = self._generation
        records, ids, target, mode = list(self.all_records), sorted(self.checked), Path(self.target.text().strip()), self._mode
        def complete(plan):
            if generation != self._generation:
                return
            self.plan = plan
            self._buttons()
            self.message.setText("预览已就绪。核对安装目标、文件和依赖后即可安装。")
            self._show_text("安装预览", self._plan_text(plan))
        self._dispatch("正在检查安装文件和依赖…", lambda: integration_core.create_plan(records, ids, target, mode), complete)

    def install(self):
        if self.plan is None or self._busy:
            return
        plan = self.plan
        if not self._show_text("确认安装", self._plan_text(plan), "确认安装"):
            return
        self.plan = None
        def complete(result):
            self.reload(self.all_records)
            if result.get("status") == "无需更改" or result.get("changed") == 0:
                self.message.setText("所选插件已是当前版本，无需更改。")
            else:
                self.message.setText("软件已放置完成。选择软件后点击“打开工具”，也可在目录中双击 EXE。" if self._mode == 'portable'
                                     else "安装完成；请按使用说明打开或加载插件。可从安装历史恢复。")
        self._dispatch("正在安装所选插件…", lambda: integration_core.apply_plan(plan), complete)

    def show_history(self):
        if not self.target.text().strip():
            return
        target = Path(self.target.text().strip())
        self._dispatch("正在读取安装历史…", lambda: integration_core.list_transactions(target), lambda entries: self._history_dialog(target, entries))

    def _history_dialog(self, target, entries):
        dialog = QDialog(self)
        dialog.setWindowTitle("安装历史 / 恢复")
        dialog.resize(820, 500)
        layout = QVBoxLayout(dialog)
        layout.addWidget(label("安装目标：" + str(target), "muted"))
        table = QTableWidget(len(entries), 3)
        table.setHorizontalHeaderLabels(["安装记录", "时间", "状态"])
        table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
        table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        table.verticalHeader().hide()
        for row, entry in enumerate(entries):
            for col, value in enumerate((entry.get("id") or entry.get("transaction"), entry.get("time") or entry.get("created") or entry.get("created_at") or "", {"completed": "已安装", "rolled_back": "已恢复", "prepared": "安装中断", "failed": "安装失败"}.get(entry.get("status"), entry.get("status", "")))):
                table.setItem(row, col, QTableWidgetItem(str(value)))
        layout.addWidget(table)
        layout.addWidget(label("选择一次安装记录，恢复安装前的文件；若文件之后被修改，系统会保护现有内容。" if entries else "当前目标还没有安装记录。", "muted"))
        restore = QPushButton("恢复所选安装")
        restore.setEnabled(bool(entries))
        layout.addWidget(restore)
        def rollback():
            row = table.currentRow()
            if row < 0:
                return
            identity = entries[row].get("id") or entries[row].get("transaction")
            if not identity or not self._show_text("确认恢复", f"安装目标：{target}\n安装记录：{identity}\n\n将恢复此次安装前的文件。当前文件与安装记录不一致时会拒绝覆盖。", "确认恢复"):
                return
            dialog.accept()
            def restored(result):
                self.reload(self.all_records)
                self.message.setText("已恢复所选安装，请重新加载宿主插件。")
            self._dispatch("正在恢复安装前的文件…", lambda: integration_core.rollback(target, identity), restored)
        restore.clicked.connect(rollback)
        if entries:
            table.selectRow(0)
        dialog.exec()

    def open_project(self):
        record = self.current()
        if record:
            location = self._state(record).get('location') or record.get('project')
            if location:
                self.open_path(Path(location))

    def launch_tool(self):
        record = self.current()
        if not record or self._busy:
            return
        target = self.target.text().strip() or None
        self._dispatch('正在核对并打开软件…', lambda: portable_launch.launch(record, target),
                       lambda result: self.message.setText('已打开：' + record['name']))

    def _plan_text(self, plan):
        existing = [r['name'] + '：' + self._state(r)['location'] for r in self.records
                    if r['id'] in self.checked and self._state(r).get('existing_local')]
        notice = ('本机已有以下工具，本次操作会部署到右侧所选目录，不修改原目录：\n'
                  + '\n'.join(existing) + '\n\n') if existing else ''
        return notice + integration_core.describe_plan(plan)

    def show_guide(self):
        record = self.current()
        if record:
            self._show_text(record["name"] + " · 使用说明", record.get("guide") or "暂无使用说明。")

    def export(self):
        record = self.current()
        if not record:
            return
        folder = QFileDialog.getExistingDirectory(self, "选择文件包保存目录")
        if folder:
            target = Path(folder) / (record["name"] + "_安装包.zip")
            self._dispatch("正在导出文件包…", lambda: host_catalog.export(record, target), lambda result: self.message.setText("文件包已导出：" + str(target)))

    def smoke_state(self):
        return {"mode": self._mode, "target": self.target.text(), "selected": sorted(self.checked),
                "detected_targets": self.target_picker.candidates,
                "metrics": {key: int(value.text()) if value.text().isdigit() else None for key, value in self.metrics.items()},
                "table": [{"id": record["id"], "visible": not self.table.isRowHidden(row), "selectable": self._eligible(record),
                           "version": self.table.item(row, 1).text().split("\n")[-1], "installed": self.table.item(row, 2).text(), "status": self.table.item(row, 3).text()}
                          for row, record in enumerate(self.records)],
                "right_scroll_overflow": self.target_scroll.horizontalScrollBar().maximum(),
                "inner_vertical_overflow": self.detail.verticalScrollBar().maximum(), "has_preview": self.plan is not None,
                "controls": {"preview": True, "install": True, "history": True, "target": True,
                             "launch_visible": not self.launch_button.isHidden(),
                             "launch_enabled": self.launch_button.isEnabled()}}

    def closeEvent(self, event):
        if self._busy:
            event.ignore()
        else:
            super().closeEvent(event)
