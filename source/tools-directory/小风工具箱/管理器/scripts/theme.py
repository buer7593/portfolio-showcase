"""Visual tokens for the native Max plugin desktop manager."""

STYLESHEET = """
QWidget { color: #e6edf6; font-family: 'Microsoft YaHei UI', 'Segoe UI'; font-size: 13px; }
QMainWindow, QWidget#shell { background: #0b1018; }
QFrame#sidebar { background: #0e1520; border-right: 1px solid #202e3f; }
QFrame#card, QFrame#targetCard { background: #111b28; border: 1px solid #223044; border-radius: 12px; }
QFrame#footer { background: #111b28; border-top: 1px solid #223044; }
QLabel#brand { color: #f3f7fc; font-size: 18px; font-weight: 700; }
QLabel#eyebrow { color: #67cadd; font-size: 10px; font-weight: 600; letter-spacing: 2px; }
QLabel#title { color: #f3f7fc; font-size: 25px; font-weight: 700; }
QLabel#sectionTitle { color: #edf3fb; font-size: 14px; font-weight: 600; }
QLabel#muted { color: #9aaabe; }
QLabel#small { color: #8496ad; font-size: 12px; }
QLabel#stat { color: #f3f7fc; font-family: 'Segoe UI'; font-size: 27px; font-weight: 600; }
QLabel#accentStat { color: #c7f76a; font-family: 'Segoe UI'; font-size: 27px; font-weight: 600; }
QLabel#notice { color: #c2d3e6; background: #142535; border: 1px solid #28465a; border-radius: 7px; padding: 9px; }
QLabel#warning { color: #ecc88e; background: #2a241c; border: 1px solid #514332; border-radius: 7px; padding: 9px; }
QLabel#logo { color: #0b1018; background: #c7f76a; border-radius: 11px; font-family: 'Segoe UI'; font-size: 21px; font-weight: 800; }
QPushButton { background: #1a2839; border: 1px solid #2c4057; border-radius: 7px; padding: 9px 14px; color: #dce8f6; }
QPushButton:hover { background: #233750; border-color: #4a728e; }
QPushButton:pressed { background: #132233; }
QPushButton:disabled { color: #5b6b7e; background: #142030; border-color: #213043; }
QPushButton#primary { color: #101a09; background: #c7f76a; border-color: #c7f76a; font-weight: 700; }
QPushButton#primary:hover { background: #d5ff87; border-color: #d5ff87; }
QPushButton#primary:pressed { background: #acd750; }
QPushButton#primary:disabled { background: #34452c; border-color: #34452c; color: #84917a; }
QPushButton#nav { text-align: left; background: transparent; border: 1px solid transparent; padding: 12px 16px; color: #95a6bd; }
QPushButton#nav:checked { background: #1a2b2b; border-color: #354d3e; color: #d6fba1; font-weight: 600; }
QPushButton#nav:hover { background: #192536; color: #e4edf7; }
QPushButton#link { background: transparent; border: none; color: #73d3e4; text-align: left; padding-left: 0; }
QLineEdit, QComboBox { background: #0c1420; border: 1px solid #2b3a50; border-radius: 6px; min-height: 23px; padding: 6px 9px; selection-background-color: #355970; }
QLineEdit:focus, QComboBox:focus { border-color: #69bdcb; }
QLineEdit:disabled, QComboBox:disabled { color: #6b7c91; background: #101924; }
QComboBox::drop-down { border: none; width: 24px; }
QComboBox QAbstractItemView { background: #142132; color: #dce8f6; selection-background-color: #2a455b; }
QTableWidget { background: #111b28; alternate-background-color: #132031; border: none; gridline-color: #223044; outline: 0; selection-background-color: #253b50; selection-color: #f4f8fc; }
QTableWidget::item { padding: 8px 5px; border-bottom: 1px solid #1d2b3d; }
QTableWidget::item:selected { background: #243b4d; }
QHeaderView::section { background: #142131; color: #8fa5be; border: none; border-bottom: 1px solid #293b52; padding: 12px 7px; font-size: 12px; }
QTableWidget::indicator { width: 16px; height: 16px; }
QTableWidget::indicator:unchecked { border: 1px solid #506279; border-radius: 4px; background: #0c1520; }
QTableWidget::indicator:checked { border: 1px solid #c7f76a; border-radius: 4px; background: #c7f76a; }
QScrollBar:vertical { background: transparent; width: 9px; margin: 2px; }
QScrollBar::handle:vertical { background: #34485f; border-radius: 3px; min-height: 30px; }
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical { height: 0; }
QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical { background: none; }
QScrollArea { border: none; background: transparent; }
QTextBrowser, QPlainTextEdit { background: #0d1622; color: #b8cadd; border: 1px solid #293b51; border-radius: 7px; padding: 8px; selection-background-color: #31556b; }
QProgressBar { background: #1b2d3d; border: none; border-radius: 2px; min-height: 3px; max-height: 3px; }
QProgressBar::chunk { background: #c7f76a; border-radius: 2px; }
QToolTip { background: #203246; color: #eff5fc; border: 1px solid #42607c; padding: 6px; }
QDialog, QMessageBox { background: #111b28; }
"""
