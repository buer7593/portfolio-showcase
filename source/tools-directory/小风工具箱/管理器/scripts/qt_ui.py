"""Native, manifest-driven desktop interface. Opening this UI never installs files."""
from __future__ import annotations

import json
import math
import os
import sys
import traceback
from pathlib import Path
from typing import Callable

from PySide6.QtCore import QObject, QThread, QTimer, Qt, QUrl, Signal, Slot, QSettings
from PySide6.QtGui import QColor, QDesktopServices, QFont, QIcon, QTextOption
from PySide6.QtWidgets import (
    QApplication, QComboBox, QDialog, QDialogButtonBox, QFileDialog, QFrame,
    QHBoxLayout, QHeaderView, QLabel, QLineEdit, QMainWindow, QMessageBox,
    QPlainTextEdit, QProgressBar, QPushButton, QScrollArea,
    QSizePolicy, QStackedWidget, QTableWidget, QTableWidgetItem, QTextBrowser,
    QVBoxLayout, QWidget,
)

from installer_core import (
    apply_plan, create_plan, describe_plan, discover, list_transactions,
    rollback, statuses, find_max_install,
)
from theme import STYLESHEET
from catalog import scan_catalog, EXTERNAL_CONTAINER
from hot_reload_status import toolbar_runtime_status
from host_ui import HostLibrary
from target_picker import TargetPicker
import host_catalog
import catalog_updates
from plugin_display import plugin_name, version_label, status_label

COMPONENT_TYPES = {
    "vendor": ("厂商组件", "由厂商维护", "使用原厂安装器管理版本"),
    "disabled": ("已停用", "保持停用", "确认需要后再核对兼容性并启用"),
    "unverified": ("待核对", "待核对来源与依赖", "补齐来源、依赖与兼容性证据"),
    "reference": ("关联项目", "保留独立管理", "查看原项目的当前交接与验证结果"),
}


def label(text: str, name: str = "", wrap: bool = False) -> QLabel:
    item = QLabel(text)
    if name:
        item.setObjectName(name)
    item.setWordWrap(wrap)
    return item


def button(text: str, callback: Callable, name: str = "") -> QPushButton:
    item = QPushButton(text)
    if name:
        item.setObjectName(name)
    item.setCursor(Qt.CursorShape.PointingHandCursor)
    item.clicked.connect(callback)
    return item


def is_managed(row: dict) -> bool:
    return bool(row.get("managed"))


class _Worker(QObject):
    result = Signal(object)
    failed = Signal(str)
    done = Signal()

    def __init__(self, task: Callable):
        super().__init__()
        self.task = task

    @Slot()
    def run(self):
        try:
            self.result.emit(self.task())
        except Exception as error:
            self.failed.emit(str(error) or traceback.format_exc())
        finally:
            self.done.emit()


class WrappedDetails(QTextBrowser):
    """Selectable plain text that wraps long paths and grows in the outer scroll area."""
    def __init__(self):
        super().__init__()
        self.setObjectName("muted")
        self.setFrameShape(QFrame.Shape.NoFrame)
        self.setStyleSheet("QTextBrowser { color: #9aaabe; background: transparent; border: none; padding: 0px; }")
        self.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.setWordWrapMode(QTextOption.WrapMode.WrapAtWordBoundaryOrAnywhere)
        self.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        self.setMinimumWidth(0)
        self.document().setDocumentMargin(0)
        self.document().documentLayout().documentSizeChanged.connect(self._fit_height)

    def setText(self, text):
        self.setPlainText(text)
        self._fit_height()

    def text(self):
        return self.toPlainText()

    def resizeEvent(self, event):
        super().resizeEvent(event)
        self._fit_height()

    def _fit_height(self, *_):
        height = math.ceil(self.document().size().height()) + 2 * self.frameWidth() + 2
        if self.height() != height:
            self.setFixedHeight(height)


class InstallerWindow(QMainWindow):
    def __init__(self, max_root: Path, project: Path):
        super().__init__()
        self.max_root = Path(max_root).resolve()
        self.project = Path(project).resolve()
        self.plugins: dict = {}
        self.catalog_issues: dict = {}
        self.component_records: list = []
        self.rows: dict = {}
        self.checked: set[str] = set()
        self.plan = None
        self.busy = False
        self._thread = None
        self._worker = None
        self._success_callback = None
        self._task_result = None
        self._task_error = None
        self._smoke_output: Path | None = None
        self._smoke_pending = False
        self.catalog_settings = QSettings('XiaoFeng', 'Toolbox')
        self._catalog_change = catalog_updates.StableChange()
        self._catalog_thread = self._catalog_worker = None
        self._observed_catalog = None
        self._catalog_notifications = []
        self._last_auto_profile = self.default_profile("2022")
        self.setWindowTitle("小风工具箱 · 插件管理中心")
        icon = self.project / "assets/app.ico"
        if icon.is_file():
            self.setWindowIcon(QIcon(str(icon)))
        self.resize(1400, 900)
        self.setMinimumSize(1100, 720)
        self.setStyleSheet(STYLESHEET)
        self._build()
        self.max_targets.refresh()
        saved = self.max_targets.settings.value(self.max_targets._key(), '', type=str)
        for i, row in enumerate(self.max_targets.candidates, start=1):
            if row['path'].replace('\\', '/').casefold() == saved.replace('\\', '/').casefold():
                self.max_targets.combo.setCurrentIndex(i)
                self.max_targets._choose(i, remember=False)
                break
        QTimer.singleShot(0, self.refresh)
        self._catalog_timer = QTimer(self)
        self._catalog_timer.setInterval(15000)
        self._catalog_timer.timeout.connect(self._poll_catalog)
        if not any(arg in sys.argv for arg in ('--smoke-output', '--self-test-output')):
            self._catalog_timer.start()

    def _any_busy(self):
        return self.busy or any(widget._busy or getattr(widget, '_worker', None) is not None
                                for _, widget in self.category_pages.values())

    def _library_settings(self):
        if self._any_busy() or self._catalog_thread is not None:
            self.catalog_notice.setText('正在检查或安装，请完成后再切换插件库。')
            return
        from library_dialog import show_settings
        show_settings(self)

    def _change_library(self, root, remember=False):
        if self._any_busy() or self._catalog_thread is not None:
            raise ValueError('正在检查或安装，请完成后再切换插件库。')
        self.max_root = Path(root).resolve()
        self._catalog_change = catalog_updates.StableChange()
        self.checked.clear()
        for _, widget in self.category_pages.values():
            widget.checked.clear()
            widget.max_root = self.max_root
            widget._invalidate()
        if remember:
            self.catalog_settings.setValue('catalog/root', str(self.max_root))
        self.refresh()

    def _default_library(self):
        from runtime_paths import resource, locate
        embedded = resource('bundled_max')
        root = embedded if getattr(sys, 'frozen', False) and embedded.is_dir() else locate()[0]
        self.catalog_settings.remove('catalog/root')
        self._change_library(root)

    def _poll_catalog(self):
        if self._any_busy() or self._catalog_thread is not None or self._smoke_output:
            return
        # One bounded reader, independent of user installs. No host files are written.
        self._observed_catalog = None
        thread = QThread(self)
        worker = _Worker(lambda: catalog_updates.signature(self.max_root))
        worker.moveToThread(thread)
        thread.started.connect(worker.run)
        worker.result.connect(self._catalog_seen)
        worker.failed.connect(self._catalog_unavailable)
        worker.done.connect(thread.quit)
        worker.done.connect(worker.deleteLater)
        thread.finished.connect(self._catalog_poll_finished)
        thread.finished.connect(thread.deleteLater)
        self._catalog_thread, self._catalog_worker = thread, worker
        thread.start()

    @Slot(object)
    def _catalog_seen(self, value):
        self._observed_catalog = value

    @Slot(str)
    def _catalog_unavailable(self, message):
        self.catalog_notice.setText('插件库暂时不可用；可在“插件库设置”切换内置库。' + str(message))

    @Slot()
    def _catalog_poll_finished(self):
        self._catalog_thread = self._catalog_worker = None
        value = self._observed_catalog
        if value and self._catalog_change.observe(value) and not self._any_busy():
            self.refresh()

    def _publication_notice(self):
        summary = catalog_updates.release_summary(self.plugins, self.category_records)
        key = catalog_updates.settings_key(self.max_root)
        previous = self.catalog_settings.value(key, '', type=str)
        try:
            previous = json.loads(previous) if previous else None
        except (ValueError, TypeError):
            previous = None
        changes = catalog_updates.changes(previous, summary) if isinstance(previous, dict) else []
        self._catalog_notifications = changes
        source = '内置插件库' if (self.max_root / '.内置插件发行.json').is_file() else '本地插件库'
        saved = self.catalog_settings.value('catalog/root', '', type=str)
        if saved and Path(saved).resolve() != self.max_root:
            source += '（配置的插件库离线，已使用可用库）'
        if changes:
            names = '、'.join(row['name'] + ' ' + str(row['version']) for row in changes[:3])
            self.catalog_notice.setText('发现 {} 项新增或更新：{}{}。列表已刷新，请选择后预览安装。'.format(
                len(changes), names, ' 等' if len(changes) > 3 else ''))
        elif self.catalog_issues or any(row.get('status') == '交付异常' for row in self.category_records):
            self.catalog_notice.setText(source + ' · 自动检查已开启；异常发布已隔离，请查看对应项目。')
        else:
            self.catalog_notice.setText(source + ' · 每 15 秒检查发布变化，稳定后刷新；安装由你选择。')
        if not self._smoke_output:
            merged = dict(previous) if isinstance(previous, dict) else {}
            merged.update(summary)
            self.catalog_settings.setValue(key, json.dumps(merged, ensure_ascii=False))

    @staticmethod
    def default_profile(year: str) -> str:
        base = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local")))
        return str(base / "Autodesk/3dsMax" / (year + " - 64bit") / "CHS")

    def _build(self):
        shell = QWidget(objectName="shell")
        self.setCentralWidget(shell)
        root = QHBoxLayout(shell)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)
        side = QFrame(objectName="sidebar")
        side.setFixedWidth(180)
        sl = QVBoxLayout(side)
        sl.setContentsMargins(16, 28, 16, 20)
        logo = label("XF", "logo")
        logo.setFixedSize(44, 44)
        logo.setAlignment(Qt.AlignmentFlag.AlignCenter)
        sl.addWidget(logo)
        sl.addSpacing(12)
        sl.addWidget(label("小风工具箱", "brand"))
        sl.addWidget(label("CREATOR WORKSPACE", "eyebrow"))
        sl.addSpacing(18)
        nav_container = QWidget(objectName="categoryNavigationContent")
        self.nav_layout = QVBoxLayout(nav_container)
        self.nav_layout.setContentsMargins(0, 0, 0, 0)
        self.nav_layout.setSpacing(4)
        nav_scroll = QScrollArea(objectName="categoryNavigation")
        nav_scroll.setWidgetResizable(True)
        nav_scroll.setFrameShape(QFrame.Shape.NoFrame)
        nav_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        nav_scroll.setWidget(nav_container)
        nav_scroll.setStyleSheet("QScrollArea#categoryNavigation, QWidget#categoryNavigationContent { background: #0f1620; border: none; }")
        sl.addWidget(nav_scroll, 1)
        self.nav = [None] * 4
        self.category_pages = {}
        self.category_records = []
        for index, title in ((0, "◈   MAX 插件库"), (3, "◇   Max 外部组件"), (1, "↶   Max 安装历史"), (2, "≡   使用说明")):
            nav = button(title, lambda _=False, i=index: self._page(i), "nav")
            nav.setCheckable(True)
            nav.setChecked(index == 0)
            self.nav_layout.addWidget(nav)
            self.nav[index] = nav
            if index == 3:
                nav.hide()  # Historical inventory stays on disk, not in daily navigation.
        self.nav_layout.addStretch()
        sl.addWidget(label("MAX / UNITY / MORE", "eyebrow"))
        sl.addSpacing(8)
        sl.addWidget(label("统一安装 · 独立维护\n更新与恢复都有记录", "small", True))
        sl.addSpacing(16)
        sl.addWidget(button("打开插件目录  ↗", lambda: self.open_path(self.max_root.parent), "link"))
        root.addWidget(side)
        body = QWidget()
        bl = QVBoxLayout(body)
        bl.setContentsMargins(26, 25, 26, 0)
        bl.setSpacing(18)
        heading = QHBoxLayout()
        titlebox = QVBoxLayout()
        titlebox.setSpacing(5)
        titlebox.addWidget(label("PLUGIN CONTROL CENTER", "eyebrow"))
        self.heading = label("MAX 插件库", "title")
        titlebox.addWidget(self.heading)
        self.subtitle = label("把创作工具集中在一起，每次安装都有据可查。", "muted")
        titlebox.addWidget(self.subtitle)
        heading.addLayout(titlebox)
        heading.addStretch()
        self.library_button = button("插件库设置", self._library_settings)
        heading.addWidget(self.library_button, alignment=Qt.AlignmentFlag.AlignTop)
        self.refresh_button = button("↻  刷新插件", self.refresh)
        heading.addWidget(self.refresh_button, alignment=Qt.AlignmentFlag.AlignTop)
        bl.addLayout(heading)
        self.catalog_notice = label("自动检查插件更新；安装前仍需预览确认。", "small", True)
        self.catalog_notice.setTextFormat(Qt.TextFormat.PlainText)
        bl.addWidget(self.catalog_notice)
        metrics = QHBoxLayout()
        metrics.setContentsMargins(0, 0, 0, 0)
        metrics.setSpacing(12)
        self.metric_labels = []
        for index, (title, description) in enumerate((
            ("已发现插件", "来自当前插件目录"),
            ("已检测到安装", "包含之前独立安装的插件"),
            ("本次已选", "依赖将在预览时补齐"),
        )):
            card = QFrame(objectName="card")
            cl = QVBoxLayout(card)
            cl.setContentsMargins(17, 12, 17, 12)
            cl.setSpacing(1)
            top = QHBoxLayout()
            top.addWidget(label(title, "muted"))
            top.addStretch()
            value = label("—", "accentStat" if index == 2 else "stat")
            top.addWidget(value)
            cl.addLayout(top)
            cl.addWidget(label(description, "small"))
            metrics.addWidget(card)
            self.metric_labels.append(value)
        self.metrics_container = QWidget()
        self.metrics_container.setLayout(metrics)
        bl.addWidget(self.metrics_container)
        self.pages = QStackedWidget()
        self._build_library()
        self._build_history()
        self._build_help()
        self._build_components()
        bl.addWidget(self.pages, 1)
        self.progress = QProgressBar()
        self.progress.setTextVisible(False)
        self.progress.setRange(0, 0)
        self.progress.hide()
        bl.addWidget(self.progress)
        footer = QFrame(objectName="footer")
        self.outer_footer = footer
        fl = QHBoxLayout(footer)
        fl.setContentsMargins(14, 14, 14, 16)
        statusbox = QVBoxLayout()
        statusbox.setSpacing(4)
        self.status = label("正在读取插件清单…", "muted", True)
        self.status.setTextFormat(Qt.TextFormat.PlainText)
        statusbox.addWidget(self.status)
        self.status_hint = label("先预览安装内容，再执行安装；已有工具栏入口会保留。", "small", True)
        statusbox.addWidget(self.status_hint)
        fl.addLayout(statusbox, 1)
        self.preview_button = button("预览安装", self.preview)
        self.install_button = button("安装所选插件  →", self.install, "primary")
        self.install_button.setEnabled(False)
        fl.addWidget(self.preview_button)
        fl.addWidget(self.install_button)
        bl.addWidget(footer)
        root.addWidget(body, 1)
        self._sync_category_pages()

    def _sync_category_pages(self, records=None):
        records = host_catalog.load(self.max_root) if records is None else records
        self.category_records = records
        names = host_catalog.categories(records)
        for category in names:
            if category not in self.category_pages:
                widget = HostLibrary(self.max_root, self.open_path, category=category, records=records)
                index = self.pages.addWidget(widget)
                nav = button("◇   " + category, lambda _=False, i=index: self._page(i), "nav")
                nav.setCheckable(True)
                self.nav.append(nav)
                self.category_pages[category] = (index, widget)
            else:
                index, widget = self.category_pages[category]
                widget.max_root = self.max_root
                widget.reload(records)
            self.nav[index].setText("◇   " + ("SP" if category == "SubstancePainter" else category) + "（" + str(len(widget.records)) + "）")
        # Refresh creates new categories without restarting and removes stale navigation.
        for category, (index, widget) in self.category_pages.items():
            self.nav[index].setVisible(category in names)
            if category not in names:
                widget.reload(records)
                if self.pages.currentIndex() == index:
                    self._page(0)
        for position, category in enumerate(names, start=1):
            nav = self.nav[self.category_pages[category][0]]
            self.nav_layout.removeWidget(nav)
            self.nav_layout.insertWidget(position, nav)

    def _build_library(self):
        page = QWidget()
        layout = QHBoxLayout(page)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(16)
        center = QFrame(objectName="card")
        center_layout = QVBoxLayout(center)
        center_layout.setContentsMargins(14, 14, 14, 10)
        center_layout.setSpacing(10)
        searchbar = QHBoxLayout()
        self.search = QLineEdit()
        self.search.setPlaceholderText("搜索插件名称或 ID…")
        self.search.textChanged.connect(self._filter)
        self.source_filter = QComboBox()
        self.source_filter.addItems(["全部插件", "自研与管线工具", "外部工具"])
        self.source_filter.currentTextChanged.connect(self._filter)
        self.filter = QComboBox()
        self.filter.addItems(["全部状态", "已安装", "未检测到安装", "未纳管", "已纳管", "需要关注", "本次已选"])
        self.filter.setMinimumWidth(116)
        self.filter.currentTextChanged.connect(self._filter)
        searchbar.addWidget(self.search, 1)
        searchbar.addWidget(self.source_filter)
        searchbar.addWidget(self.filter)
        center_layout.addLayout(searchbar)
        selectionbar = QHBoxLayout()
        selectionbar.addWidget(label("插件列表", "sectionTitle"))
        selectionbar.addStretch()
        self.select_all = button("选择当前列表", lambda: self._select(True), "link")
        self.select_updates = button("选择可更新", self._select_updates, "link")
        self.select_none = button("清空选择", lambda: self._select(False), "link")
        selectionbar.addWidget(self.select_all)
        selectionbar.addWidget(self.select_updates)
        selectionbar.addWidget(self.select_none)
        center_layout.addLayout(selectionbar)
        self.table = QTableWidget(0, 4)
        self.table.setHorizontalHeaderLabels(["", "插件名称 / 目录版本", "已安装版本", "安装状态"])
        self.table.verticalHeader().hide()
        self.table.setShowGrid(False)
        self.table.setAlternatingRowColors(True)
        self.table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table.setWordWrap(False)
        self.table.setTextElideMode(Qt.TextElideMode.ElideRight)
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(3, QHeaderView.ResizeMode.Fixed)
        self.table.setColumnWidth(0, 34)
        self.table.setColumnWidth(2, 130)
        self.table.setColumnWidth(3, 145)
        self.table.itemChanged.connect(self._check_changed)
        self.table.currentCellChanged.connect(self._details)
        center_layout.addWidget(self.table, 1)
        self.missing_notice = label("", "warning", True)
        self.missing_notice.setTextFormat(Qt.TextFormat.PlainText)
        self.missing_notice.hide()
        center_layout.addWidget(self.missing_notice)
        self.catalog_hint = label("仅显示带有效安装清单的当前版本；历史归档不参与安装。", "small", True)
        center_layout.addWidget(self.catalog_hint)
        layout.addWidget(center, 1)
        target_scroll = QScrollArea(objectName="installationDetails")
        target_scroll.setWidgetResizable(True)
        target_scroll.setFixedWidth(320)
        target_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        target = QFrame(objectName="targetCard")
        target_layout = QVBoxLayout(target)
        target_layout.setContentsMargins(16, 17, 16, 17)
        target_layout.setSpacing(10)
        target_layout.addWidget(label("安装目标", "sectionTitle"))
        target_layout.addWidget(label("TARGET ENVIRONMENT", "eyebrow"))
        target_layout.addSpacing(6)
        target_layout.addWidget(label("3ds Max 版本", "muted"))
        self.year = QComboBox()
        self.year.addItems([str(year) for year in range(2022, 2028)])
        self.year.currentTextChanged.connect(self._year_changed)
        target_layout.addWidget(self.year)
        target_layout.addWidget(label("用户配置目录", "muted"))
        self.profile = QLineEdit(self._last_auto_profile)
        self.profile.setCursorPosition(0)
        self.profile.setToolTip(self._last_auto_profile)
        self.profile.textChanged.connect(self._target_changed)
        target_layout.addWidget(self.profile)
        self.profile_browse = button("选择用户目录…", lambda: self._browse(self.profile))
        target_layout.addWidget(self.profile_browse)
        target_layout.addWidget(label("Max 程序目录", "muted"))
        self._last_auto_max = str(find_max_install("2022") or "")
        self.max_install = QLineEdit(self._last_auto_max)
        self.max_install.setCursorPosition(0)
        self.max_install.setPlaceholderText("包含 3dsmax.exe 的文件夹")
        self.max_install.textChanged.connect(self._target_changed)
        target_layout.addWidget(self.max_install)
        self.max_browse = button("选择程序目录…", lambda: self._browse(self.max_install))
        target_layout.addWidget(self.max_browse)
        self.max_targets = TargetPicker('max', current_path=lambda: self.profile.text() if Path(self.profile.text()).is_dir() else '')
        self.max_targets.chosen.connect(self._choose_max_target)
        target_layout.addWidget(self.max_targets)
        target_layout.addWidget(label("原生插件安装前需关闭 Max；先预览本次文件改动。", "notice", True))
        target_layout.addSpacing(10)
        target_layout.addWidget(label("插件详情", "sectionTitle"))
        self.detail = WrappedDetails()
        self.detail.setText("点击列表中的插件，查看版本、依赖与适用环境。")
        self.detail.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse | Qt.TextInteractionFlag.TextSelectableByKeyboard)
        target_layout.addWidget(self.detail)
        self.detail_button = button("打开项目文件夹  ↗", self._open_selected_project, "link")
        self.detail_button.setEnabled(False)
        target_layout.addWidget(self.detail_button)
        target_layout.addStretch()
        target_scroll.setWidget(target)
        layout.addWidget(target_scroll)
        self.pages.addWidget(page)

    def _build_history(self):
        page = QFrame(objectName="card")
        layout = QVBoxLayout(page)
        layout.setContentsMargins(20, 20, 20, 20)
        layout.addWidget(label("安装与恢复记录", "sectionTitle"))
        layout.addWidget(label("记录属于右侧配置的用户目录。恢复前会检查文件是否在安装后被修改。", "muted", True))
        self.history = QTableWidget(0, 3)
        self.history.setHorizontalHeaderLabels(["事务记录", "时间", "状态"])
        self.history.verticalHeader().hide()
        self.history.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.history.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.history.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.history.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
        self.history.setShowGrid(False)
        layout.addWidget(self.history, 1)
        actions = QHBoxLayout()
        self.history_hint = label("尚未读取记录", "small")
        actions.addWidget(self.history_hint, 1)
        self.history_refresh = button("刷新记录", self.refresh_history)
        self.restore_button = button("恢复选中记录", self.restore)
        actions.addWidget(self.history_refresh)
        actions.addWidget(self.restore_button)
        layout.addLayout(actions)
        self.pages.addWidget(page)

    def _build_help(self):
        page = QFrame(objectName="card")
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.setSpacing(18)
        layout.addWidget(label("从选择到安装，三步完成", "sectionTitle"))
        for title, text in (
            ("01   选择插件与环境", "勾选单个或多个插件，确认 Max 版本和用户配置目录。需要安装 MCP 时，再填写 Max 程序目录。"),
            ("02   预览安装内容", "安装器验证文件、版本与依赖，再列出将写入的路径。任何选择或路径变动都会使旧预览失效。"),
            ("03   安装并检查运行状态", "完成表示文件部署成功。普通脚本与顶部图标支持热刷新；仅原生组件需要关闭 Max 安装后重新启动。点击刷新插件核对顶部图标回执，实际功能需单独验证。"),
            ("单文件应用与后续更新", "应用自带当前发布的插件安装包，无需携带项目目录。维护端新增有效清单后刷新可识别，重新构建后即纳入新应用；已经发出的旧EXE不会自动获得未来版本。外部软件和第三方授权仍单独准备。"),
            ("版本与恢复", "安装器使用清单声明的版本和发布修订，不根据文件名或修改时间猜测。历史包不参与安装；安装前备份可在“安装历史”中恢复。"),
        ):
            layout.addWidget(label(title, "sectionTitle"))
            layout.addWidget(label(text, "muted", True))
        layout.addStretch()
        links = QHBoxLayout()
        links.addWidget(button("打开完整使用说明  ↗", lambda: self.open_path(self.project / "README.md")))
        links.addWidget(button("打开插件接入说明  ↗", self._open_onboarding))
        links.addStretch()
        layout.addLayout(links)
        self.pages.addWidget(page)

    def _build_components(self):
        page = QWidget()
        layout = QHBoxLayout(page)
        layout.setContentsMargins(0, 0, 0, 0)
        left = QFrame(objectName="card")
        content = QVBoxLayout(left)
        content.setContentsMargins(16, 16, 16, 16)
        self.component_summary = label("正在读取组件记录…", "muted", True)
        content.addWidget(self.component_summary)
        filters = QHBoxLayout()
        self.component_search = QLineEdit()
        self.component_search.setPlaceholderText("搜索组件名称或用途…")
        self.component_search.textChanged.connect(self._filter_components)
        self.component_filter = QComboBox()
        self.component_filter.addItems(["全部记录"] + [v[0] for v in COMPONENT_TYPES.values()])
        self.component_filter.currentTextChanged.connect(self._filter_components)
        filters.addWidget(self.component_search, 1)
        filters.addWidget(self.component_filter)
        content.addLayout(filters)
        self.component_table = QTableWidget(0, 3)
        self.component_table.setHorizontalHeaderLabels(["组件名称", "分类", "管理状态"])
        self.component_table.verticalHeader().hide()
        self.component_table.setShowGrid(False)
        self.component_table.setAlternatingRowColors(True)
        self.component_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.component_table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.component_table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.component_table.horizontalHeader().setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        for col, width in ((1, 90), (2, 170)):
            self.component_table.horizontalHeader().setSectionResizeMode(col, QHeaderView.ResizeMode.Fixed)
            self.component_table.setColumnWidth(col, width)
        self.component_table.itemSelectionChanged.connect(self._component_details)
        content.addWidget(self.component_table, 1)
        content.addWidget(label("按登记证据分类；未知类型归入待核对，保持现有安装与启用状态。", "small", True))
        layout.addWidget(left, 1)
        right = QFrame(objectName="card")
        right.setFixedWidth(320)
        details = QVBoxLayout(right)
        details.setContentsMargins(16, 16, 16, 16)
        details.addWidget(label("组件说明", "sectionTitle"))
        self.component_detail = QTextBrowser()
        self.component_detail.setFrameShape(QFrame.Shape.NoFrame)
        self.component_detail.setWordWrapMode(QTextOption.WrapMode.WrapAtWordBoundaryOrAnywhere)
        self.component_detail.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.component_detail.setStyleSheet("QTextBrowser { color: #9aaabe; background: transparent; border: none; }")
        details.addWidget(self.component_detail, 1)
        self.component_open = button("打开管理资料  ↗", self._open_component_project, "link")
        self.component_open.setEnabled(False)
        details.addWidget(self.component_open)
        layout.addWidget(right)
        self.pages.addWidget(page)

    def _load_components(self):
        self.component_table.setRowCount(0)
        counts = {}
        for index, record in enumerate(self.component_records):
            category, status, _ = COMPONENT_TYPES.get(record.get("component_type"), COMPONENT_TYPES["unverified"])
            counts[category] = counts.get(category, 0) + 1
            self.component_table.insertRow(index)
            for col, value in enumerate((record["name"], category, status)):
                item = QTableWidgetItem(value)
                item.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
                item.setToolTip(record["message"])
                self.component_table.setItem(index, col, item)
            self.component_table.setRowHeight(index, 52)
        self.component_summary.setText("{} 项组件记录   ·   ".format(len(self.component_records)) +
                                       " / ".join("{} {}".format(k, v) for k, v in counts.items()))
        self.nav[3].setText("◇   Max 组件（{}）".format(len(self.component_records)))
        self._filter_components()

    def _filter_components(self, *_):
        if not hasattr(self, "component_table"):
            return
        query = self.component_search.text().strip().casefold()
        mode = self.component_filter.currentText()
        visible_rows = []
        for index, record in enumerate(self.component_records):
            category = COMPONENT_TYPES.get(record.get("component_type"), COMPONENT_TYPES["unverified"])[0]
            visible = query in (record["name"] + " " + record["message"] + " " + category).casefold()
            visible = visible and (mode == "全部记录" or mode == category)
            self.component_table.setRowHidden(index, not visible)
            if visible:
                visible_rows.append(index)
        if self.component_table.currentRow() not in visible_rows:
            if visible_rows:
                self.component_table.setCurrentCell(visible_rows[0], 0)
            else:
                self.component_table.clearSelection()
                self.component_detail.setPlainText("没有符合条件的组件记录。")
                self.component_open.setEnabled(False)
        self._component_details()

    def _component_details(self):
        row = self.component_table.currentRow()
        if row < 0 or row >= len(self.component_records) or self.component_table.isRowHidden(row):
            return
        record = self.component_records[row]
        category, status, action = COMPONENT_TYPES.get(record.get("component_type"), COMPONENT_TYPES["unverified"])
        self.component_detail.setPlainText("{}\n\n{} · {}\n\n版本依据\n{}\n\n用途与当前情况\n{}\n\n下一步\n{}\n\n管理资料\n{}{}".format(
            record["name"], category, status, record.get("upstream_version") or "原版版本未核实",
            record["message"], action, record["project"],
            "\n\n关联位置\n" + str(record["reference"]) if record.get("reference") else ""))
        self.component_open.setEnabled(True)

    def _open_component_project(self):
        row = self.component_table.currentRow()
        if 0 <= row < len(self.component_records) and not self.component_table.isRowHidden(row):
            self.open_path(Path(self.component_records[row]["project"]))

    def _page(self, index: int):
        if self.busy:
            return
        self.pages.setCurrentIndex(index)
        category = next((name for name, (page, _) in self.category_pages.items() if page == index), None)
        self.heading.setText(category + (" 插件库" if category in {"Unity", "Blender", "UE", "Unreal", "Maya", "SubstancePainter", "Houdini", "Cinema4D"} else "") if category else ("MAX 插件库", "Max 安装历史", "使用说明", "Max 外部组件记录")[index])
        self.subtitle.setText("统一核对版本、预览安装，并保留可恢复的安装记录。" if category else (
            "把创作工具集中在一起，每次安装都有据可查。",
            "查看本机部署记录，在需要时恢复安装前的文件。",
            "了解安装流程，也为未来的新插件留好入口。",
            "查看厂商组件、已停用工具与待核对资料，保持原安装状态。",
        )[index])
        for i, nav in enumerate(self.nav):
            nav.setChecked(i == index)
        self.preview_button.setVisible(index == 0)
        self.install_button.setVisible(index == 0)
        self.metrics_container.setVisible(index == 0)
        self.outer_footer.setVisible(not bool(category))
        if index != 0:
            self._invalidate()
        if category:
            self.status.setText("当前分类：" + category)
            self.status_hint.setText("选择项目查看说明；可用交付操作按项目提供。")
        elif index == 3:
            self.status.setText("组件记录用于追溯与核对；此页不执行安装或启用。")
            self.status_hint.setText("选择记录查看用途、版本依据与下一步；管理资料可直接打开。")
        elif index == 0:
            self.status.setText("选择需要安装或更新的插件，可先预览本次改动。")
            self.status_hint.setText("先预览安装内容，再执行安装；已有工具栏入口会保留。")
        if index == 1:
            self.refresh_history()

    def _run(self, text: str, task: Callable, success: Callable):
        if self.busy:
            return
        self._set_busy(True)
        self.status.setText(text)
        self._success_callback = success
        self._task_result = None
        self._task_error = None
        thread = QThread(self)
        worker = _Worker(task)
        worker.moveToThread(thread)
        thread.started.connect(worker.run)
        worker.result.connect(self._store_result)
        worker.failed.connect(self._store_error)
        worker.done.connect(thread.quit)
        worker.done.connect(worker.deleteLater)
        thread.finished.connect(self._task_finished)
        thread.finished.connect(thread.deleteLater)
        self._thread, self._worker = thread, worker
        thread.start()

    @Slot(object)
    def _store_result(self, result):
        self._task_result = result

    @Slot(str)
    def _store_error(self, error):
        self._task_error = error

    @Slot()
    def _task_finished(self):
        callback, result, error = self._success_callback, self._task_result, self._task_error
        self._thread = self._worker = self._success_callback = None
        self._set_busy(False)
        if error is not None:
            self._error(error)
        elif callback:
            try:
                callback(result)
            except Exception as exception:
                self._error(str(exception))

    def _set_busy(self, busy: bool):
        self.busy = busy
        for _, widget in self.category_pages.values():
            widget.set_busy(busy)
        for item in (
            self.refresh_button, self.library_button, self.search, self.filter, self.source_filter, self.select_all, self.select_updates,
            self.select_none, self.table, self.year, self.profile, self.profile_browse,
            self.max_install, self.max_browse, self.max_targets, self.preview_button,
            self.history, self.history_refresh, self.restore_button,
            self.component_search, self.component_filter, self.component_table, *self.nav,
        ):
            item.setEnabled(not busy)
        self.install_button.setEnabled(not busy and self.plan is not None)
        self.progress.setVisible(busy)

    def _error(self, error: str):
        self._invalidate()
        self.status.setText("操作未完成，请检查提示后重试。")
        if self._smoke_output:
            self._finish_smoke(error)
            return
        dialog = QMessageBox(self)
        dialog.setIcon(QMessageBox.Icon.Warning)
        dialog.setWindowTitle("操作未完成")
        dialog.setText("安装器遇到了需要处理的问题。")
        dialog.setInformativeText(error[:1000])
        if len(error) > 1000:
            dialog.setDetailedText(error)
        dialog.exec()

    def _invalidate(self, *_):
        self.plan = None
        self.install_button.setEnabled(False)
        self.status_hint.setText("先预览安装内容，再执行安装；已有工具栏入口会保留。")

    def _target_changed(self, *_):
        self._invalidate()
        self.rows = {}
        self.profile.setToolTip(self.profile.text())
        self.max_install.setToolTip(self.max_install.text())
        self.metric_labels[1].setText("—")
        self.status.setText("安装目标已改变，请刷新状态或重新预览。")
        for row in range(self.table.rowCount()):
            self.table.item(row, 2).setText("待刷新")
            self.table.item(row, 3).setText("待刷新")

    def _year_changed(self, year: str):
        previous = self._last_auto_profile
        self._last_auto_profile = self.default_profile(year)
        if self.profile.text() == previous:
            self.profile.setText(self._last_auto_profile)
        previous_max = self._last_auto_max
        self._last_auto_max = str(find_max_install(year) or "")
        if self.max_install.text() == previous_max:
            self.max_install.setText(self._last_auto_max)
        self._target_changed()
        self.profile.setCursorPosition(0)
        self.max_install.setCursorPosition(0)

    def _choose_max_target(self, row):
        self.year.blockSignals(True)
        if row.get('version'):
            year = str(row['version'])
            if self.year.findText(year) < 0:
                self.year.addItem(year)
            self.year.setCurrentText(year)
        self.year.blockSignals(False)
        self.profile.blockSignals(True)
        self.max_install.blockSignals(True)
        if row.get('target_type') != 'program':
            self.profile.setText(row['path'])
        else:
            self.profile.setText('')
        self.max_install.setText(row.get('program_path', ''))
        self.profile.blockSignals(False)
        self.max_install.blockSignals(False)
        self._last_auto_profile, self._last_auto_max = self.profile.text(), self.max_install.text()
        self._target_changed()
        self.profile.setCursorPosition(0)
        self.max_install.setCursorPosition(0)
        if self.isVisible():
            self.refresh()

    def _browse(self, field: QLineEdit):
        path = QFileDialog.getExistingDirectory(self, "选择目录", field.text() or str(self.max_root))
        if path:
            field.setText(path)
            field.setCursorPosition(0)

    def refresh(self):
        if self._any_busy():
            return
        self._invalidate()
        profile = self.profile.text().strip()
        program = self.max_install.text().strip()
        year = self.year.currentText()
        def read():
            before = catalog_updates.signature(self.max_root)
            plugins, missing, issues = scan_catalog(self.max_root)
            hosts = host_catalog.load(self.max_root)
            after = catalog_updates.signature(self.max_root)
            return (plugins, missing, issues,
                    statuses(plugins, Path(profile), Path(program) if program else None, year=year) if profile else [],
                    toolbar_runtime_status(profile) if profile else None,
                    hosts, after if before == after else None)
        self._run("正在校验插件清单与安装状态…", read, self._loaded)

    def _loaded(self, result):
        self.plugins, missing, issues, state_rows, runtime = result[:5]
        self.component_records = [row for row in issues if row.get("kind") == "inventory"]
        self.catalog_issues = {"!invalid:" + row["project"]: row for row in issues if row.get("kind") != "inventory"}
        self._load_components()
        self._sync_category_pages(result[5] if len(result) > 5 else None)
        if len(result) > 6:
            self._catalog_change.commit(result[6] or 'unstable')
        self._publication_notice()
        self.rows = {row["id"]: row for row in state_rows}
        self.checked.intersection_update(self.plugins)
        self.table.blockSignals(True)
        self.table.setRowCount(0)
        for index, (plugin_id, plugin) in enumerate(sorted(self.plugins.items(), key=lambda pair: pair[1]["name"])):
            self.table.insertRow(index)
            check = QTableWidgetItem()
            check.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable | Qt.ItemFlag.ItemIsUserCheckable)
            check.setData(Qt.ItemDataRole.UserRole, plugin_id)
            check.setCheckState(Qt.CheckState.Checked if plugin_id in self.checked else Qt.CheckState.Unchecked)
            self.table.setItem(index, 0, check)
            state = self.rows.get(plugin_id, {})
            name = plugin_name(plugin)
            version = version_label(plugin, revision=plugin.get("release_revision"))
            title = QTableWidgetItem(name + "\n" + version)
            title.setToolTip(name + "\n当前版本：" + version + "\nID：" + plugin_id)
            if plugin.get("version_source") == "local_snapshot":
                title.setToolTip(name + "\n整合包版本：" + version + "\n原厂版本依据见详情\nID：" + plugin_id)
            self.table.setItem(index, 1, title)
            installed = str(state.get("installed") or "—")
            installed_item = QTableWidgetItem(version_label(plugin, installed, state.get("installed_revision")))
            installed_item.setToolTip(state.get("note", installed))
            self.table.setItem(index, 2, installed_item)
            status = str(state.get("status", "未读取"))
            status_item = QTableWidgetItem(status_label(status))
            status_item.setToolTip(state.get("note", status))
            color = "#c7f76a" if status == "最新" else "#56dce6" if state.get("detected") and not state.get("managed") else "#ecc88e" if status not in ("未检测到安装", "未读取") else "#91a6bf"
            status_item.setForeground(QColor(color))
            self.table.setItem(index, 3, status_item)
            self.table.setRowHeight(index, 60)
        for key, issue in self.catalog_issues.items():
            index = self.table.rowCount()
            self.table.insertRow(index)
            issue_status = issue.get("status", "发布异常 · 已隔离")
            for column, value in enumerate(["", issue["name"], "见详情", issue_status]):
                cell = QTableWidgetItem(value)
                cell.setFlags(Qt.ItemFlag.ItemIsEnabled | Qt.ItemFlag.ItemIsSelectable)
                cell.setToolTip(issue["message"])
                if column == 0:
                    cell.setData(Qt.ItemDataRole.UserRole, key)
                self.table.setItem(index, column, cell)
            self.table.setRowHeight(index, 60)
            self.rows[key] = {"status": issue_status, "note": issue["message"]}
        self.table.blockSignals(False)
        self.metric_labels[0].setText(str(len(self.plugins)))
        self.metric_labels[1].setText(str(sum(bool(row.get("detected")) for row in state_rows)))
        self._update_selection()
        notices = []
        if (self.max_root / ".内置插件发行.json").is_file():
            notices.append("正在使用应用内置安装包，无需项目目录。外部组件页是发行登记记录，不代表此电脑已安装。")
        error_count = sum(row.get("kind") != "inventory" for row in issues)
        if error_count:
            notices.append("已隔离 {} 个发布异常项目，其他插件可正常安装。点击异常行查看原因。".format(error_count))
        if missing:
            notices.append("以下项目缺少安装清单，暂未纳入：" + "、".join(map(str, missing)))
        self.missing_notice.setVisible(bool(notices))
        self.missing_notice.setText("\n".join(notices))
        self._filter()
        self.status.setText("已识别 {} 个插件，可选择单个或批量安装。".format(len(self.plugins)))
        if self.pages.currentIndex() == 3:
            self.status.setText("组件记录用于追溯与核对；此页不执行安装或启用。")
        if runtime:
            self.status_hint.setText(runtime["message"])
        if self.pages.currentIndex() == 3:
            self.status_hint.setText("选择记录查看用途、版本依据与下一步；管理资料可直接打开。")
        if self._smoke_output and not self._smoke_pending:
            self._smoke_pending = True
            QTimer.singleShot(400, self._finish_smoke)
        if getattr(self, "_history_after_refresh", False):
            self._history_after_refresh = False
            self.refresh_history()
        elif self.pages.currentIndex() == 1:
            self.refresh_history()

    def _check_changed(self, item: QTableWidgetItem):
        if item.column() != 0:
            return
        plugin_id = item.data(Qt.ItemDataRole.UserRole)
        if plugin_id not in self.plugins:
            return
        if item.checkState() == Qt.CheckState.Checked:
            self.checked.add(plugin_id)
        else:
            self.checked.discard(plugin_id)
        self._invalidate()
        self._update_selection()
        self._filter()

    def _select(self, selected: bool):
        self.table.blockSignals(True)
        visible = {self.table.item(row, 0).data(Qt.ItemDataRole.UserRole)
                   for row in range(self.table.rowCount()) if not self.table.isRowHidden(row)}
        self.checked = self.checked | (visible & self.plugins.keys()) if selected else set()
        for row in range(self.table.rowCount()):
            cell = self.table.item(row, 0)
            if cell.data(Qt.ItemDataRole.UserRole) in self.plugins:
                cell.setCheckState(Qt.CheckState.Checked if cell.data(Qt.ItemDataRole.UserRole) in self.checked else Qt.CheckState.Unchecked)
        self.table.blockSignals(False)
        self._invalidate()
        self._update_selection()
        self._filter()

    def _update_selection(self):
        self.metric_labels[2].setText(str(len(self.checked)))
        self.preview_button.setText("预览安装{}".format("（{}）".format(len(self.checked)) if self.checked else ""))

    def _select_updates(self):
        self.table.blockSignals(True)
        for row in range(self.table.rowCount()):
            cell = self.table.item(row, 0)
            pid = cell.data(Qt.ItemDataRole.UserRole)
            if not self.table.isRowHidden(row) and pid in self.plugins and self.rows.get(pid, {}).get("status") == "可更新":
                self.checked.add(pid)
                cell.setCheckState(Qt.CheckState.Checked)
        self.table.blockSignals(False)
        self._invalidate()
        self._update_selection()
        self._filter()

    def _filter(self, *_):
        query = self.search.text().strip().casefold()
        mode = self.filter.currentText()
        for row in range(self.table.rowCount()):
            plugin_id = self.table.item(row, 0).data(Qt.ItemDataRole.UserRole)
            plugin = self.plugins.get(plugin_id) or self.catalog_issues[plugin_id]
            state = self.rows.get(plugin_id, {})
            visible = query in (plugin_id + " " + plugin["name"]).casefold()
            external = Path(plugin.get("_project", plugin.get("project", ""))).parent.name == EXTERNAL_CONTAINER
            if self.source_filter.currentText() == "外部工具":
                visible = visible and external
            elif self.source_filter.currentText() == "自研与管线工具":
                visible = visible and not external
            if mode == "已安装":
                visible = visible and bool(state.get("detected"))
            elif mode == "未检测到安装":
                visible = visible and state.get("status") == "未检测到安装"
            elif mode == "未纳管":
                visible = visible and bool(state.get("detected")) and not is_managed(state)
            elif mode == "已纳管":
                visible = visible and is_managed(state)
            elif mode == "需要关注":
                visible = visible and state.get("status") not in ("最新", "已安装 · 未纳管", "未检测到安装")
            elif mode == "本次已选":
                visible = visible and plugin_id in self.checked
            self.table.setRowHidden(row, not visible)
        visible_rows = [row for row in range(self.table.rowCount()) if not self.table.isRowHidden(row)]
        if self.table.currentRow() not in visible_rows:
            if visible_rows:
                self.table.setCurrentCell(visible_rows[0], 1)
            else:
                self.table.setCurrentCell(-1, -1)
                self.detail.setText("没有符合条件的插件。")
                self.detail_button.setEnabled(False)

    def _current_id(self):
        row = self.table.currentRow()
        return self.table.item(row, 0).data(Qt.ItemDataRole.UserRole) if row >= 0 and self.table.item(row, 0) else None

    def _details(self, *_):
        plugin_id = self._current_id()
        plugin = self.plugins.get(plugin_id)
        self.detail_button.setEnabled(bool(plugin))
        if plugin_id in self.catalog_issues:
            issue = self.catalog_issues[plugin_id]
            self.detail.setText(issue["name"] + "\n\n" + issue.get("status", "发布异常 · 已隔离") + "\n" + issue["message"] +
                                "\n\n项目目录\n" + issue["project"] +
                                "\n\n此项暂不能安装，不表示本机已安装版本被删除；其他正常插件不受影响。")
            return
        if not plugin:
            return
        dependencies = [self.plugins.get(dep, {}).get("name", dep) for dep in plugin.get("dependencies", [])]
        scope = str(plugin.get("scope") or "按项目清单部署脚本与工具入口")
        display_version = version_label(plugin, revision=plugin.get("release_revision"))
        if plugin.get("version_source") == "local_snapshot":
            display_version += "（整合包版本）\n原厂版本  尚无可靠版本依据\n技术记录  " + plugin["version"]
        self.detail.setText("{}\n\n版本  {}\n发布修订  {}\n适用 Max  {}\n\n依赖\n{}\n\n{}".format(
            plugin_name(plugin), display_version, plugin.get("release_revision", 1),
            " / ".join(map(str, plugin.get("max_versions", []))) or "由清单定义",
            "、".join(dependencies) or "无额外插件依赖", scope,
        ))
        state = self.rows.get(plugin_id, {})
        evidence = state.get("evidence", {})
        observed = evidence.get("files", []) + evidence.get("macro_files", [])
        detail = self.detail.text() + "\n\n本机识别\n" + state.get("note", "请先刷新安装状态。")
        if observed:
            detail += "\n\n文件证据\n" + "\n\n".join(dict.fromkeys(observed))
        if evidence.get("different_layout_or_missing"):
            detail += "\n\n旧入口的部署布局可能不同；缺少统一布局文件不直接判为未安装。"
        self.detail.setText(detail)

    def preview(self):
        if not self.checked:
            QMessageBox.information(self, "选择插件", "请先勾选至少一个插件。")
            return
        if not self.profile.text().strip():
            self._error("请选择 Max 用户配置目录。")
            return
        plugins, ids = dict(self.plugins), sorted(self.checked)
        profile, year = Path(self.profile.text().strip()), self.year.currentText()
        max_install = Path(self.max_install.text().strip()) if self.max_install.text().strip() else None
        def build():
            plan = create_plan(plugins, ids, profile, year=year, max_install=max_install)
            return plan, describe_plan(plan)
        self._run("正在校验版本、依赖与目标文件…", build, self._preview_ready)

    def _preview_ready(self, result):
        plan, description = result
        dialog = QDialog(self)
        dialog.setWindowTitle("安装预览")
        dialog.resize(840, 640)
        layout = QVBoxLayout(dialog)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.addWidget(label("确认本次安装内容", "title"))
        plugins = description.get("plugins", [])
        layout.addWidget(label("{} 个插件（含依赖） · 写入 {} · 删除 {} · 保持不变 {}".format(
            len(plugins), description.get("writes", 0), description.get("deletes", 0), description.get("unchanged", 0)), "notice", True))
        info = QPlainTextEdit()
        info.setReadOnly(True)
        lines = ["插件与版本"] + ["  {}   {}".format(plugin_name(self.plugins[item["id"]]),
                 version_label(self.plugins[item["id"]], revision=self.plugins[item["id"]].get("release_revision"))) for item in plugins]
        lines += ["", "目标文件"] + ["  [{}] {}".format(item["action"], item["path"]) for item in description.get("targets", [])]
        info.setPlainText("\n".join(lines))
        layout.addWidget(info, 1)
        runtime_hint = ("本次涉及原生组件，需关闭 Max 安装后重新启动。" if description["requires_restart"]
                        else "普通脚本与顶部图标可热刷新；安装后点击刷新插件核对顶部图标运行状态。")
        layout.addWidget(label("执行安装会备份将被替换的文件。" + runtime_hint + "插件实际功能需单独验证。", "muted", True))
        buttons = QDialogButtonBox()
        cancel = buttons.addButton("返回修改", QDialogButtonBox.ButtonRole.RejectRole)
        accept = buttons.addButton("确认预览", QDialogButtonBox.ButtonRole.AcceptRole)
        accept.setObjectName("primary")
        buttons.accepted.connect(dialog.accept)
        buttons.rejected.connect(dialog.reject)
        layout.addWidget(buttons)
        if dialog.exec() == QDialog.DialogCode.Accepted:
            self.plan = plan
            self.install_button.setEnabled(True)
            self.status.setText("预览已确认，可执行安装。")
            self.status_hint.setText("含依赖 {} 个插件，{} 项写入；安装时会再次检查目标是否变化。".format(len(plugins), description.get("writes", 0)))
        else:
            self._invalidate()
            self.status.setText("已返回选择，尚未执行安装。")

    def install(self):
        if self.plan is None or self.busy:
            return
        plan = self.plan
        self._invalidate()
        self._run("正在备份并安装，请稍候…", lambda: apply_plan(plan), self._installed)

    def _installed(self, result):
        unchanged = result.get("status") == "unchanged"
        text = "所选插件已是当前版本，本次没有写入文件。" if unchanged else "文件安装完成。"
        if not unchanged:
            text += "\n写入 {} 项，删除 {} 项。".format(result.get("written", 0), result.get("deleted", 0))
            text += ("\n原生组件需启动 Max 后加载。" if result.get("requires_restart") else
                     "\n普通脚本与顶部图标可热刷新；点击刷新插件核对顶部图标回执，实际功能需单独验证。")
        QMessageBox.information(self, "安装结果", text)
        self.refresh()

    def refresh_history(self):
        if not self.profile.text().strip():
            self._error("请先在 MAX 插件库选择用户配置目录。")
            return
        profile = Path(self.profile.text().strip())
        self._run("正在读取安装记录…", lambda: list_transactions(profile), self._history_loaded)

    def _history_loaded(self, records):
        self.history.setRowCount(0)
        names = {"installed": "已安装", "rolled_back": "已恢复", "failed": "失败", "unchanged": "无变化", "rollback_failed": "恢复失败",
                 "applying": "安装进行中", "recovery_required": "需要恢复", "failed_restored": "安装失败 · 已还原"}
        for row, record in enumerate(records):
            self.history.insertRow(row)
            identity = QTableWidgetItem(str(record["id"]))
            identity.setData(Qt.ItemDataRole.UserRole, record["id"])
            identity.setToolTip(str(record["id"]))
            self.history.setItem(row, 0, identity)
            self.history.setItem(row, 1, QTableWidgetItem(str(record.get("created", ""))))
            self.history.setItem(row, 2, QTableWidgetItem(names.get(record.get("status"), str(record.get("status", "")))))
            self.history.setRowHeight(row, 46)
        self.history_hint.setText("{} 条记录 · {}".format(len(records), self.profile.text()))
        self.history_hint.setToolTip(self.profile.text())
        self.status.setText("安装记录已刷新。" if records else "当前用户目录没有统一安装记录。")

    def restore(self):
        row = self.history.currentRow()
        if row < 0:
            QMessageBox.information(self, "选择记录", "请先选择要恢复的安装记录。")
            return
        identity = self.history.item(row, 0).data(Qt.ItemDataRole.UserRole)
        answer = QMessageBox.question(self, "恢复安装前文件", "恢复记录 {}？\n\n安装器会检查文件是否变化。若有后续修改或不满足恢复条件，会停止恢复。".format(identity))
        if answer != QMessageBox.StandardButton.Yes:
            return
        self._invalidate()
        profile = Path(self.profile.text().strip())
        self._run("正在检查并恢复安装前的文件…", lambda: rollback(profile, identity), self._restored)

    def _restored(self, result):
        text = "已恢复该记录中的文件。"
        text += ("原生组件需启动 Max 后加载。" if result.get("requires_restart") else
                 "普通脚本与顶部图标可热刷新；点击刷新插件核对顶部图标回执，并检查恢复后的插件功能。")
        QMessageBox.information(self, "恢复结果", text)
        self._history_after_refresh = True
        self.refresh()

    def _open_selected_project(self):
        plugin = self.plugins.get(self._current_id(), {})
        if plugin.get("_project"):
            self.open_path(Path(plugin["_project"]))

    def _open_onboarding(self):
        candidates = [self.project / "新插件接入说明.md", self.project / "docs/新插件接入说明.md", self.project / "README.md"]
        self.open_path(next((path for path in candidates if path.is_file()), candidates[-1]))

    def open_path(self, path: Path):
        if not path.exists():
            QMessageBox.warning(self, "路径不存在", str(path))
            return
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(path)))

    def _finish_smoke(self, error=None):
        if not self._smoke_output:
            return
        output = self._smoke_output
        try:
            output.parent.mkdir(parents=True, exist_ok=True)
            screenshot = output.parent / "desktop.png"
            saved = self.grab().save(str(screenshot))
            data = {"plugins": len(self.plugins), "frozen": bool(getattr(sys, "frozen", False)),
                    "window_width": self.width(), "window_height": self.height(),
                    "screenshot": str(screenshot), "screenshot_saved": saved,
                    "max_root": str(self.max_root), "writes_to_max": 0}
            data.update(detected_installed=sum(bool(row.get("detected")) for row in self.rows.values()),
                        managed=sum(is_managed(row) for row in self.rows.values()),
                        installation_states=[{k: row.get(k) for k in ("id", "installed", "status", "managed", "detected")} for row in self.rows.values()])
            scroll = next(s for s in self.findChildren(QScrollArea) if s.objectName() != "categoryNavigation")
            data["detail_layout"] = {"viewport_width": scroll.viewport().width(),
                                     "content_width": scroll.widget().width(),
                                     "horizontal_overflow": scroll.horizontalScrollBar().maximum(),
                                     "inner_vertical_overflow": self.detail.verticalScrollBar().maximum()}
            data["catalog_issues"] = list(self.catalog_issues.values())
            import library_dialog
            import project_workflow
            data['publication_workflow'] = {'settings_button': self.library_button.isVisible(),
                'poll_interval_ms': self._catalog_timer.interval(),
                'settings_available': callable(library_dialog.show_settings),
                'publish_available': callable(project_workflow.publish_project)}
            data['detected_max_targets'] = self.max_targets.candidates
            data["component_records"] = self.component_records
            data['component_navigation_hidden'] = self.nav[3].isHidden()
            data['active_external_plugin_ids'] = sorted(set(self.plugins).intersection({'external_quad_chamfer', 'external_uvpackmaster', 'external_quadremesher_reference'}))
            data["library_rows"] = self.table.rowCount()
            data["display_rows"] = [[self.table.item(row, col).text() for col in (1, 2, 3)] for row in range(self.table.rowCount())]
            self.source_filter.setCurrentText("外部工具")
            QApplication.processEvents()
            external_shot = output.parent / "external_plugins.png"
            data["external_screenshot_saved"] = self.grab().save(str(external_shot))
            self.source_filter.setCurrentText("全部插件")
            data["component_rows"] = self.component_table.rowCount()
            data["library_has_inventory"] = any(self.table.item(row, 0).data(Qt.ItemDataRole.UserRole) in
                                              {"!invalid:" + record["project"] for record in self.component_records}
                                              for row in range(self.table.rowCount()))
            self._page(3)
            QApplication.processEvents()
            component_shot = output.parent / "components.png"
            data["component_screenshot_saved"] = self.grab().save(str(component_shot))
            data["component_install_hidden"] = not self.install_button.isVisible() and not self.preview_button.isVisible()
            data["component_screenshot"] = str(component_shot)
            data["host_projects"] = len(self.category_records)
            data["host_packages"] = sum(bool(r.get("files")) for r in self.category_records)
            data["category_pages"] = {}
            for category in host_catalog.categories(self.category_records):
                index, widget = self.category_pages[category]
                self._page(index)
                widget._scan_timer.stop()
                if widget.target.text().strip():
                    import integration_core
                    widget.states = {row['id']: row for row in integration_core.library_statuses(widget.records, Path(widget.target.text()), widget._mode)}
                    widget._render()
                for _ in range(3):
                    QApplication.processEvents()
                data["category_pages"][category] = {"ids": [r["id"] for r in widget.records],
                    "unified": widget.smoke_state(),
                    "typography": {label.text(): {'size': label.font().pixelSize(), 'weight': label.font().weight()} for label in widget.findChildren(QLabel) if label.objectName() == 'sectionTitle'},
                    "groups": sorted({r.get("group", "") for r in widget.records}),
                    "max_install_hidden": not self.install_button.isVisible(),
                    "screenshot_saved": self.grab().save(str(output.parent / (category + ".png")))}
            data["host_screenshot_saved"] = bool(data["category_pages"]) and all(r["screenshot_saved"] for r in data["category_pages"].values())
            data["host_max_install_hidden"] = all(r["max_install_hidden"] for r in data["category_pages"].values())
            data['typography'] = {label.text(): {'size': label.font().pixelSize(), 'weight': label.font().weight()} for label in self.pages.widget(0).findChildren(QLabel) if label.objectName() == 'sectionTitle'}
            if error:
                data["error"] = str(error)
            output.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as exc:
            import traceback
            output.write_text(json.dumps({'error': str(exc), 'traceback': traceback.format_exc()},
                ensure_ascii=False, indent=2), encoding='utf-8')
        finally:
            QApplication.instance().quit()

    def closeEvent(self, event):
        if self._any_busy() or self._catalog_thread is not None or (self._thread is not None and self._thread.isRunning()):
            self.status.setText("操作正在进行，请等待完成后关闭窗口。")
            event.ignore()
            return
        self._catalog_timer.stop()
        super().closeEvent(event)


def main(max_root: Path, project: Path, smoke_output: Path | None = None):
    app = QApplication.instance() or QApplication(sys.argv)
    app.setApplicationName("小风工具箱")
    app.setOrganizationName("小风工具箱")
    app.setFont(QFont("Microsoft YaHei UI", 10))
    window = InstallerWindow(max_root, project)
    window._smoke_output = Path(smoke_output) if smoke_output else None
    window.show()
    return app.exec()
