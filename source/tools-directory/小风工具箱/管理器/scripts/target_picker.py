"""Read-only target discovery controls shared by every plugin category."""
from PySide6.QtCore import Qt, Signal, QSettings
from pathlib import Path
from PySide6.QtWidgets import QWidget, QVBoxLayout, QComboBox, QPushButton, QLabel, QSizePolicy
import target_discovery


class TargetPicker(QWidget):
    chosen = Signal(object)

    def __init__(self, kind, category=None, current_path=lambda: ""):
        super().__init__()
        self.kind, self.category, self.current_path = kind, category, current_path
        self.candidates = []
        self.settings = QSettings('XiaoFeng', 'Toolbox')
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(8)
        self.combo = QComboBox()
        self.combo.setMinimumWidth(0)
        self.combo.setSizeAdjustPolicy(QComboBox.SizeAdjustPolicy.AdjustToMinimumContentsLengthWithIcon)
        self.combo.setMinimumContentsLength(8)
        self.combo.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        self.combo.activated.connect(self._choose)
        layout.addWidget(self.combo)
        self.refresh_button = QPushButton("自动识别安装目录")
        self.refresh_button.clicked.connect(lambda: self.refresh())
        layout.addWidget(self.refresh_button)
        self.hint = QLabel()
        self.hint.setObjectName("small")
        self.hint.setWordWrap(True)
        self.hint.setMinimumWidth(0)
        layout.addWidget(self.hint)

    def refresh(self, kind=None):
        if kind:
            self.kind = kind
        try:
            self.candidates = target_discovery.discover(self.kind, category=self.category)
        except Exception:
            self.candidates = []
            self.hint.setText("自动识别未完成，可重新识别或手动选择。")
            self.combo.clear()
            return
        self.combo.clear()
        self.combo.addItem("选择已识别的目录…", None)
        current = self.current_path().strip().replace("\\", "/").rstrip("/").casefold()
        match = -1
        for row in self.candidates:
            title = row['label'] + (" · " + row['version'] if self.kind == 'unity' and row.get('version') else '')
            if self.kind == 'unity':
                title += ' · ' + row['path']
            self.combo.addItem(title, row)
            index = self.combo.count() - 1
            self.combo.setItemData(index, row["path"] + "\n" + row["source"], Qt.ItemDataRole.ToolTipRole)
            if row["path"].replace("\\", "/").rstrip("/").casefold() == current:
                match = index
        preferred = self.settings.value(self._key(), '', type=str) if not current else ''
        preferred_index = next((i + 1 for i, row in enumerate(self.candidates) if row['path'].replace('\\', '/').casefold() == preferred.replace('\\', '/').casefold()), -1)
        if match >= 0:
            self.combo.setCurrentIndex(match)
            self._describe(self.combo.itemData(match))
        elif current:
            self.hint.setText("保留当前选择；可从候选目录中切换。")
        elif preferred_index > 0:
            self.combo.setCurrentIndex(preferred_index)
            self._choose(preferred_index, remember=False)
        elif preferred and Path(preferred).is_dir():
            self.chosen.emit(dict(path=preferred, label='上次选择', source='上次手动选择的目录'))
            self.hint.setText('已恢复上次手动选择的目录。')
        elif len(self.candidates) == 1:
            self.combo.setCurrentIndex(1)
            self._choose(1, remember=False)
        elif self.candidates:
            self.hint.setText(f"发现 {len(self.candidates)} 个目录，请选择本次安装目标。")
        else:
            self.hint.setText("未识别到目录，请手动选择。")
        self.combo.setVisible(bool(self.candidates))

    def _describe(self, row):
        self.hint.setText("目录来源：" + row["source"])
        self.combo.setToolTip(row["path"])

    def _key(self):
        return 'targets/' + (self.category or 'Max') + '/' + self.kind

    def remember(self, path):
        if path and Path(path).is_dir():
            self.settings.setValue(self._key(), str(path))

    def _choose(self, index, remember=True):
        row = self.combo.itemData(index)
        if row:
            self._describe(row)
            self.chosen.emit(row)
            if remember:
                self.settings.setValue(self._key(), row['path'])
