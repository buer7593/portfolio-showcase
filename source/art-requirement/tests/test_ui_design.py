import re
import unittest
from html.parser import HTMLParser
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]


class _MarkupInspector(HTMLParser):
    def __init__(self):
        super().__init__()
        self.elements = []
        self.labels = []
        self.captions = []
        self._current_label = None
        self._current_caption = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        self.elements.append((tag, attributes))
        if tag == "label":
            self._current_label = {"attributes": attributes, "text": []}
        elif tag == "caption":
            self._current_caption = []

    def handle_data(self, data):
        if self._current_label is not None:
            self._current_label["text"].append(data)
        if self._current_caption is not None:
            self._current_caption.append(data)

    def handle_endtag(self, tag):
        if tag == "label" and self._current_label is not None:
            self._current_label["text"] = "".join(self._current_label["text"]).strip()
            self.labels.append(self._current_label)
            self._current_label = None
        elif tag == "caption" and self._current_caption is not None:
            self.captions.append("".join(self._current_caption).strip())
            self._current_caption = None

    def element_with_id(self, element_id):
        return next(
            ((tag, attrs) for tag, attrs in self.elements if attrs.get("id") == element_id),
            None,
        )


class HtmlDesignTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        html = (PROJECT_ROOT / "web" / "index.html").read_text(encoding="utf-8")
        cls.markup = _MarkupInspector()
        cls.markup.feed(html)

    def test_exposes_workflow_search_and_summary_regions(self):
        for element_id in ("workflowSteps", "batchSearch", "summaryGrid"):
            with self.subTest(element_id=element_id):
                self.assertIsNotNone(self.markup.element_with_id(element_id))

    def test_exposes_dashboard_and_batch_view_landmarks(self):
        for element_id in ("dashboardView", "batchesView", "dashboardMetrics", "recentActivityList"):
            with self.subTest(element_id=element_id):
                self.assertIsNotNone(self.markup.element_with_id(element_id))

    def test_exposes_tapd_project_navigation_landmarks(self):
        for element_id in ("tapdNavToggle", "projectIterationRail", "tapdProjectHeaderName", "tapdProjectTabs", "sidebarProjectList", "sidebarSettingsLink"):
            with self.subTest(element_id=element_id):
                self.assertIsNotNone(self.markup.element_with_id(element_id))

    def test_announces_ui_messages_and_collapses_diagnostics(self):
        ui_message = self.markup.element_with_id("uiMessage")
        self.assertIsNotNone(ui_message)
        self.assertIn(ui_message[1].get("aria-live"), {"polite", "assertive"})

        diagnostics = self.markup.element_with_id("diagnosticsPanel")
        self.assertIsNotNone(diagnostics)
        self.assertEqual(diagnostics[0], "details")

    def test_uses_visible_labels_for_form_fields(self):
        visible_labels = []
        for label in self.markup.labels:
            attributes = label["attributes"]
            class_names = set(attributes.get("class", "").split())
            is_hidden = (
                "hidden" in attributes
                or attributes.get("aria-hidden") == "true"
                or bool(class_names & {"sr-only", "visually-hidden"})
            )
            if attributes.get("for") and label["text"] and not is_hidden:
                visible_labels.append(label)

        self.assertTrue(visible_labels, "页面应提供至少一个有文本且关联控件的可见 label")

    def test_table_describes_itself_and_scopes_column_headers(self):
        self.assertTrue(
            any(caption for caption in self.markup.captions),
            "需求表格应提供有文本的 caption",
        )
        column_headers = [
            attrs
            for tag, attrs in self.markup.elements
            if tag == "th" and attrs.get("scope") == "col"
        ]
        self.assertTrue(column_headers, '表头应使用 scope="col"')


class CssDesignTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = "\n".join(
            (PROJECT_ROOT / "web" / name).read_text(encoding="utf-8")
            for name in ("styles.css", "platform.css", "tapd.css")
        )

    def test_tapd_reference_uses_light_dense_product_tokens(self):
        tapd_css = (PROJECT_ROOT / "web" / "tapd.css").read_text(encoding="utf-8")
        for token in ("#ffffff", "#f5f7fa", "#e5e9f0", "#1677ff", "#1f2329", "#646a73"):
            with self.subTest(token=token):
                self.assertIn(token, tapd_css.lower())
        self.assertIn("--tapd-topbar-height: 64px", tapd_css)
        self.assertIn("--tapd-rail-width: 250px", tapd_css)
        self.assertIn(".tapd-top-navigation", tapd_css)
        self.assertIn(".tapd-project-rail", tapd_css)
        self.assertIn(".platform-table", tapd_css)

    def test_uses_approved_cpa_dark_tokens(self):
        for token in (
            "#11110f",
            "#191815",
            "#201f1b",
            "#2c2a25",
            "#f4f2ec",
            "#a7a39a",
            "#d9ef68",
            "#62d6a7",
        ):
            with self.subTest(token=token):
                self.assertIn(token, self.css.lower())

    def test_uses_the_767px_mobile_breakpoint(self):
        self.assertRegex(
            self.css,
            r"@media\s*\([^)]*max-width\s*:\s*767px[^)]*\)",
        )

    def test_mobile_cards_render_data_labels(self):
        self.assertRegex(self.css, r"\[\s*data-label\s*\]")
        self.assertRegex(
            self.css,
            r"content\s*:\s*attr\(\s*data-label\s*\)",
        )

    def test_keyboard_focus_has_a_visible_style(self):
        self.assertIn(":focus-visible", self.css)
        focus_rule = re.search(
            r"(?:button|input):focus-visible[^{]*\{(?P<body>[^}]*)\}",
            self.css,
            re.DOTALL,
        )
        self.assertIsNotNone(focus_rule)
        self.assertRegex(self.css, r":focus-visible[^\{]*\{[^\}]*outline\s*:\s*2px\s+solid\s+var\(--primary\)")

    def test_saturated_primary_fill_is_reserved_for_actions_and_progress(self):
        self.assertEqual(
            self.css.count("background-color: var(--primary);"),
            1,
            "饱和主色按钮填充只能由统一主操作规则提供",
        )
        self.assertNotRegex(
            self.css,
            r"\.platform-card\s*\{[^}]*background(?:-color)?\s*:\s*var\(--primary\)",
        )

    def test_summary_tiles_use_the_card_radius(self):
        summary_rule = re.search(r"\.summary-card\s*\{(?P<body>[^}]*)\}", self.css, re.DOTALL)
        self.assertIsNotNone(summary_rule)
        self.assertIn("border-radius: var(--radius-card);", summary_rule.group("body"))

    def test_tablet_layout_uses_compact_global_navigation(self):
        tablet_block = re.search(
            r"@media\s*\([^)]*max-width\s*:\s*1199px[^)]*\)\s*\{(?P<body>.*?)(?=\n@media|\Z)",
            self.css,
            re.DOTALL,
        )
        self.assertIsNotNone(tablet_block)
        self.assertRegex(tablet_block.group("body"), r"grid-template-columns\s*:\s*72px")

    def test_small_layout_keeps_all_dashboard_metrics(self):
        self.assertRegex(self.css, r"@media\s*\([^)]*max-width\s*:\s*419px")
        self.assertNotRegex(self.css, r"dashboard-metric[^}]*display\s*:\s*none")

    def test_scrollable_table_does_not_expand_the_workspace_card(self):
        self.assertRegex(
            self.css,
            r"\.workspace-card\s*\{[^}]*min-width\s*:\s*0\s*;",
            "工作区卡片必须允许收缩，避免桌面表格撑出页面级横向滚动",
        )

    def test_compact_controls_keep_required_touch_target_sizes(self):
        self.assertRegex(
            self.css,
            r"td\s+input\s*,\s*td\s+textarea\s*,\s*td\s+select\s*\{[^}]*min-height\s*:\s*40px\s*;",
        )
        mobile_block = re.search(
            r"@media\s*\([^)]*max-width\s*:\s*767px[^)]*\)\s*\{(?P<body>.*?)(?=\n@media|\Z)",
            self.css,
            re.DOTALL,
        )
        self.assertIsNotNone(mobile_block)
        mobile_css = mobile_block.group("body")
        for selector in (".icon-button", ".button.ghost", "td input", "td select"):
            with self.subTest(selector=selector):
                self.assertRegex(
                    mobile_css,
                    rf"{re.escape(selector)}[^{{]*\{{[^}}]*min-height\s*:\s*44px\s*;",
                )

    def test_row_feedback_distinguishes_dirty_and_error_states(self):
        self.assertRegex(
            self.css,
            r"\.row-feedback\.dirty\s*\{[^}]*color\s*:\s*var\(--warning\)\s*;",
        )
        self.assertRegex(
            self.css,
            r"\.row-feedback\.error\s*\{[^}]*color\s*:\s*var\(--error\)\s*;",
        )


class JavascriptDesignTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.javascript = (PROJECT_ROOT / "web" / "app.js").read_text(encoding="utf-8")

    def assertDefinesFunction(self, function_name):
        self.assertRegex(
            self.javascript,
            rf"\b(?:(?:async\s+)?function\s+{re.escape(function_name)}\s*\(|"
            rf"(?:const|let|var)\s+{re.escape(function_name)}\s*=)",
            f"app.js 应定义 {function_name}",
        )

    def test_defines_busy_and_message_helpers(self):
        self.assertDefinesFunction("setBusy")
        self.assertDefinesFunction("showMessage")

    def test_defines_field_error_helper(self):
        self.assertDefinesFunction("setFieldError")

    def test_defines_summary_and_workflow_updates(self):
        self.assertDefinesFunction("updateSummary")
        self.assertDefinesFunction("updateWorkflow")

    def test_handles_diagnostics_copy_and_clear_actions(self):
        self.assertIn("copyDiagnostics", self.javascript)
        self.assertIn("clearDiagnostics", self.javascript)
        self.assertIn("navigator.clipboard.writeText", self.javascript)

    def test_primary_action_follows_the_current_workflow_stage(self):
        self.assertDefinesFunction("setPrimaryAction")

    def test_field_errors_return_focus_to_the_invalid_input(self):
        helper = re.search(
            r"function\s+setFieldError\s*\([^)]*\)\s*\{(?P<body>.*?)(?=\n\})",
            self.javascript,
            re.DOTALL,
        )
        self.assertIsNotNone(helper)
        self.assertIn("input.focus", helper.group("body"))

    def test_batch_selection_discards_stale_responses(self):
        self.assertIn("batchSelectionToken", self.javascript)
        self.assertRegex(self.javascript, r"\+\+batchSelectionToken")
        self.assertRegex(self.javascript, r"selectionToken\s*!==\s*batchSelectionToken")

    def test_api_strictly_rejects_non_json_responses(self):
        self.assertIn("响应不是有效的 JSON", self.javascript)
        self.assertRegex(self.javascript, r"content-type", re.IGNORECASE)

    def test_import_reports_created_batch_when_followup_load_fails(self):
        self.assertIn("已导入批次 #", self.javascript)
        self.assertIn("但加载失败，请刷新重试", self.javascript)

    def test_tracks_and_guards_unsaved_row_edits(self):
        self.assertDefinesFunction("guardUnsavedChanges")
        self.assertIn("dirtyItems", self.javascript)
        self.assertGreaterEqual(
            self.javascript.count("guardUnsavedChanges("),
            5,
            "切批次、导入、整理和导出都必须经过未保存检查",
        )

    def test_batch_mutations_share_a_generation_guard(self):
        self.assertIn("batchMutationGeneration", self.javascript)
        self.assertDefinesFunction("startBatchMutation")
        self.assertDefinesFunction("finishBatchMutation")
        self.assertGreaterEqual(self.javascript.count("startBatchMutation("), 4)
        self.assertGreaterEqual(self.javascript.count("finishBatchMutation("), 4)
        self.assertRegex(
            self.javascript,
            r"mutation\.selectionToken\s*===\s*batchSelectionToken",
        )
        self.assertRegex(
            self.javascript,
            r"mutation\.generation\s*===\s*batchMutationGeneration",
        )


class PlatformJavascriptTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.javascript = (PROJECT_ROOT / "web" / "platform.js").read_text(encoding="utf-8")

    def test_platform_uses_real_api_for_closed_loop_workflows(self):
        for function_name in (
            "setPlatformView",
            "loadPlatform",
            "runBreakdown",
            "loadWorkItems",
            "createWorkItem",
            "updateWorkItem",
            "createTestCase",
            "updateTestCase",
            "createDefect",
            "reviewWorkItem",
            "renderAudit",
        ):
            self.assertRegex(
                self.javascript,
                rf"function\s+{function_name}\s*\(",
            )
        self.assertIn("data-platform-view", self.javascript)
        self.assertIn("data-discipline-filter", self.javascript)
        for endpoint in (
            "/api/platform/bootstrap",
            "/api/platform/decompose",
            "/api/platform/work-items",
            "/api/platform/tests/create",
            "/api/platform/tests/update",
            "/api/platform/approvals/review",
            "/api/platform/audit",
        ):
            self.assertIn(endpoint, self.javascript)
        self.assertNotIn("runBreakdownPreview", self.javascript)

    def test_platform_exposes_stable_internal_navigation(self):
        self.assertIn("requirements", self.javascript)
        self.assertIn("settings", self.javascript)
        self.assertIn("hashForView", self.javascript)
        self.assertIn("loadWorkspace", self.javascript)
        self.assertIn("renderWorkspace", self.javascript)
        self.assertIn("loadReport", self.javascript)
        self.assertIn("renderReport", self.javascript)
        self.assertIn("openProject", self.javascript)
        self.assertRegex(
            self.javascript,
            r"window\.ResearchPlatform\s*=\s*Object\.freeze",
        )


if __name__ == "__main__":
    unittest.main()
