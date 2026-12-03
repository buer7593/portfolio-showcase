import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / 'scripts'))
os.environ.setdefault('QT_QPA_PLATFORM', 'offscreen')
import catalog_updates as updates
import project_workflow as flow
import host_catalog
from catalog import scan_catalog


class CatalogUpdatesTests(unittest.TestCase):
    def setUp(self):
        sandbox = PROJECT / 'tests/运行沙盒'
        sandbox.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=sandbox)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.toolbox = self.root / '小风工具箱'
        self.max_root = self.toolbox / 'Max'
        self.max_root.mkdir(parents=True)
        (self.root / '项目注册表.json').write_text(json.dumps({'projects': []}), encoding='utf-8')

    def publish_fixture(self, host='Blender'):
        row = flow.init_project(self.toolbox, kind='plugin', host=host, name='测试插件', ident='new_' + host.lower(), version='1.0.0')
        project = Path(row['project'])
        source = 'plugin.ms' if host == 'Max' else 'plugin.py'
        (project / source).write_text('# first', encoding='utf-8')
        manifest = json.loads((project / flow.DRAFT).read_text(encoding='utf-8'))
        manifest['files'] = [{'source': source, 'target': source}]
        if host == 'Max':
            manifest['files'][0]['target_root'] = 'scripts'
        (project / flow.DRAFT).write_text(json.dumps(manifest), encoding='utf-8')
        flow.publish_project(project)
        return project, source

    def test_only_formal_publication_changes_signature(self):
        project, source = self.publish_fixture()
        first = updates.signature(self.max_root)
        (project / source).write_text('# development', encoding='utf-8')
        (project / 'audit').mkdir(exist_ok=True)
        (project / 'audit/插件安装清单.json').write_text('{}', encoding='utf-8')
        self.assertEqual(first, updates.signature(self.max_root))
        flow.publish_project(project)
        self.assertNotEqual(first, updates.signature(self.max_root))

    def test_frozen_host_payload_tamper_blocks_install(self):
        project, _ = self.publish_fixture()
        formal = json.loads((project / flow.HOST_MANIFEST).read_text(encoding='utf-8'))
        row = host_catalog.load(self.max_root)[0]
        self.assertEqual(row['status'], '可安装')
        (project / formal['files'][0]['source']).write_text('# tampered', encoding='utf-8')
        row = host_catalog.load(self.max_root)[0]
        self.assertEqual(row['status'], '交付异常')
        self.assertFalse(updates.release_summary({}, [row]))

    def test_incomplete_publication_not_announced(self):
        for host in ('Blender', 'Max'):
            with self.subTest(host=host):
                project, _ = self.publish_fixture(host)
                (project / flow.EVENT).unlink()
                if host == 'Max':
                    plugins, _, issues = scan_catalog(self.max_root)
                    self.assertFalse(plugins)
                    self.assertTrue(issues)
                else:
                    self.assertEqual(host_catalog.load(self.max_root)[0]['status'], '交付异常')

    def test_stable_change_debounce_and_repeat(self):
        state = updates.StableChange()
        self.assertFalse(state.observe('a'))
        self.assertFalse(state.observe('b'))
        self.assertFalse(state.observe('c'))
        self.assertTrue(state.observe('c'))
        state.commit('c')
        self.assertFalse(state.observe('c'))

    def test_new_max_publication_can_be_bundled(self):
        self.publish_fixture('Max')
        flow.init_project(self.toolbox, kind='plugin', host='Max', name='未发布草稿', ident='draft_max', version='1.0.0')
        from bundle_release import prepare, validate
        destination = self.root / '包/Max'
        docs = self.toolbox / '管理器'
        (docs / 'docs').mkdir(parents=True, exist_ok=True)
        (docs / 'README.md').write_text('# 测试管理器', encoding='utf-8')
        (docs / 'docs/新插件接入说明.md').write_text('# 测试接入', encoding='utf-8')
        prepare(self.max_root, destination)
        validate(destination)
        plugins, _, issues = scan_catalog(destination)
        self.assertIn('new_max', plugins)
        self.assertFalse(issues)

    def test_legacy_host_is_adopted_without_moving_project(self):
        project = self.toolbox / 'Unity/旧SP插件'
        project.mkdir(parents=True)
        (project / 'addon.py').write_text('# fixture', encoding='utf-8')
        value = dict(id='legacy_sp', name='旧SP插件', host='SubstancePainter', version='1.0.0',
                     kind='painter', files=[{'source': 'addon.py', 'target': 'addon.py'}])
        (project / flow.HOST_MANIFEST).write_text(json.dumps(value), encoding='utf-8')
        (project / '旧SP插件_详细交接说明_20261014.md').write_text('# 交接', encoding='utf-8')
        registry = dict(projects=[dict(id='legacy_sp', name='旧SP插件', path='小风工具箱/Unity/旧SP插件',
                                       host='SubstancePainter', version='1.0.0')])
        (self.root / '项目注册表.json').write_text(json.dumps(registry), encoding='utf-8')
        flow.publish_project(project)
        record = host_catalog.load(self.max_root)[0]
        self.assertEqual(record['host'], 'SubstancePainter')
        self.assertEqual(record['status'], '可安装')

    def test_legacy_unity_assets_can_publish_without_manual_manifest(self):
        project = self.toolbox / 'Unity/旧Unity插件'
        source = project / 'Assets/Editor/Test.cs'
        source.parent.mkdir(parents=True)
        source.write_text('// fixture', encoding='utf-8')
        (project / '旧Unity插件_详细交接说明_20261014.md').write_text('# 交接', encoding='utf-8')
        relative = project.relative_to(self.root).as_posix()
        registry = dict(projects=[dict(id='legacy_unity', name='旧Unity插件', path=relative,
            version='1.0.0', deliverables=[relative + '/Assets'], delivery_stage='可安装')])
        (self.root / '项目注册表.json').write_text(json.dumps(registry), encoding='utf-8')
        flow.publish_project(project)
        self.assertTrue((project / flow.EVENT).is_file())
        self.assertEqual(host_catalog.load(self.max_root)[0]['status'], '可安装')

    def test_ui_automatically_refreshes_once_and_announces_revision(self):
        from PySide6.QtWidgets import QApplication
        from PySide6.QtCore import QSettings
        from qt_ui import InstallerWindow
        import time
        app = QApplication.instance() or QApplication([])
        project, source = self.publish_fixture()
        with patch.object(InstallerWindow, 'refresh'):
            window = InstallerWindow(self.max_root, PROJECT)
            app.processEvents()  # Consume constructor startup callback under the patch.
        window._catalog_timer.stop()
        window.catalog_settings = QSettings(str(self.root / 'settings.ini'), QSettings.Format.IniFormat)
        def wait_for(predicate):
            deadline = time.monotonic() + 10
            while predicate() and time.monotonic() < deadline:
                app.processEvents()
                time.sleep(.01)
            self.assertFalse(predicate())
        try:
            window.refresh()
            wait_for(lambda: window.busy)
            (project / source).write_text('# next release', encoding='utf-8')
            flow.publish_project(project)
            window._poll_catalog()
            wait_for(lambda: window._catalog_thread is not None)
            window._poll_catalog()
            wait_for(lambda: window._catalog_thread is not None or window.busy)
            self.assertEqual(len(window._catalog_notifications), 1)
            self.assertIn('发现 1 项', window.catalog_notice.text())
            self.assertEqual(window.category_records[0]['release_revision'], 2)
            with patch.object(window, 'refresh') as refreshed:
                window._poll_catalog()
                wait_for(lambda: window._catalog_thread is not None)
                refreshed.assert_not_called()
        finally:
            window.close()
            app.processEvents()
    def test_library_location_and_offline(self):
        self.assertEqual(updates.normalize_library(self.root), self.max_root)
        self.assertEqual(updates.normalize_library(self.toolbox), self.max_root)
        self.assertEqual(updates.normalize_library(self.max_root), self.max_root)
        with self.assertRaises(ValueError):
            updates.normalize_library(self.root / 'missing')
        with self.assertRaises(OSError):
            updates.signature(self.root / 'missing')

    def test_valid_versions_only_in_notifications(self):
        old = {'Max/a': {'name': '插件', 'version': '1', 'revision': 1, 'fingerprint': 'a'}}
        new = {'Max/a': dict(old['Max/a'], revision=2, fingerprint='b')}
        self.assertEqual(updates.changes(old, new)[0]['kind'], '更新')
        self.assertFalse(updates.changes(new, new))

    def test_gui_refresh_waits_for_host_install(self):
        from PySide6.QtWidgets import QApplication
        from qt_ui import InstallerWindow
        app = QApplication.instance() or QApplication([])
        with patch('qt_ui.host_catalog.load', return_value=[]), patch.object(InstallerWindow, 'refresh'):
            window = InstallerWindow(self.max_root, PROJECT)
        window._catalog_timer.stop()
        try:
            class Host:
                _busy = True
                _worker = None
            window.category_pages['Test'] = (4, Host())
            self.assertTrue(window._any_busy())
            window._poll_catalog()
            self.assertIsNone(window._catalog_thread)
            with self.assertRaises(ValueError):
                window._change_library(self.max_root)
        finally:
            window.category_pages.clear()
            window.close()
            app.processEvents()


if __name__ == '__main__':
    unittest.main()
