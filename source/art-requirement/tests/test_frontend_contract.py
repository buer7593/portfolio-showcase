import re
import unittest
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]


class DashboardFrontendContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (PROJECT_ROOT / "web" / "index.html").read_text(encoding="utf-8")
        cls.app = (PROJECT_ROOT / "web" / "app.js").read_text(encoding="utf-8")
        cls.platform = (PROJECT_ROOT / "web" / "platform.js").read_text(encoding="utf-8")
        cls.tapd_css = (PROJECT_ROOT / "web" / "tapd.css").read_text(encoding="utf-8")
        dashboard_path = PROJECT_ROOT / "web" / "dashboard.js"
        cls.dashboard = dashboard_path.read_text(encoding="utf-8") if dashboard_path.exists() else ""

    def test_dashboard_script_loads_before_app_with_defer(self):
        dashboard = '<script defer src="./dashboard.js"></script>'
        app = '<script defer src="./app.js"></script>'
        self.assertIn(dashboard, self.html)
        self.assertIn(app, self.html)
        self.assertLess(self.html.index(dashboard), self.html.index(app))

    def test_exposes_platform_shell_and_existing_real_routes(self):
        for marker in (
            'id="dashboardView"',
            'id="workspaceView"',
            'id="batchesView"',
            'id="platformTopbar"',
            'id="platformOverview"',
            'id="platformRequirements"',
            'id="platformWorkItems"',
            'id="platformSchedule"',
            'id="platformQuality"',
            'id="platformApproval"',
            'id="platformMemory"',
            'id="platformSettings"',
            'id="platformReports"',
            'href="#workspace"',
            'data-project-view="requirements"',
            'data-project-view="schedule"',
            'data-project-view="work-items"',
            'data-project-view="quality"',
            'data-project-view="reports"',
            'data-project-view="memory"',
            'data-project-view="settings"',
            'href="#batches"',
        ):
            self.assertIn(marker, self.html)

    def test_sidebar_only_contains_projects_and_settings(self):
        navigation = re.search(
            r'<aside id="appSidebar".*?</aside>',
            self.html,
            re.DOTALL,
        )
        self.assertIsNotNone(navigation)
        markup = navigation.group(0)
        self.assertIn('id="sidebarProjectList"', markup)
        self.assertIn('id="sidebarSettingsLink"', markup)
        self.assertIn("项目", markup)
        self.assertIn("项目设置", markup)
        for removed in ("我的工作台", "当前迭代", "项目概览", "需求", "迭代", "工作项", "质量", "报表", "知识库", "检查环境"):
            self.assertNotIn(removed, markup)
        self.assertNotIn('id="platformProjectSelect"', markup)
        self.assertNotIn('id="platformIterationSelect"', markup)
        self.assertIn('byId("sidebarProjectList").innerHTML', self.platform)
        self.assertIn('byId("sidebarSettingsLink").setAttribute("href"', self.platform)

    def test_tapd_reference_shell_is_explicit(self):
        self.assertIn('<link rel="stylesheet" href="./tapd.css">', self.html)
        for marker in (
            'id="tapdNavToggle"',
            'id="tapdTopProjectName"',
            'class="tapd-top-navigation"',
            'id="projectIterationRail"',
            'id="tapdIterationList"',
            'id="tapdProjectHeaderName"',
            'id="tapdProjectProgress"',
            'id="tapdProjectTabs"',
        ):
            self.assertIn(marker, self.html)
        for label in ("项目概览", "项目驾驶舱", "项目需求", "迭代管理", "测试管理", "项目文档", "搜索", "通知", "审批", "更多"):
            self.assertIn(label, self.html)

    def test_project_navigation_and_iteration_navigation_are_separate_scopes(self):
        top_navigation = re.search(r'<nav class="tapd-top-navigation".*?</nav>', self.html, re.DOTALL)
        iteration_navigation = re.search(r'<div id="tapdProjectTabs".*?</nav>\s*</div>', self.html, re.DOTALL)
        self.assertIsNotNone(top_navigation)
        self.assertIsNotNone(iteration_navigation)
        self.assertIn('data-project-view="overview"', top_navigation.group(0))
        self.assertNotIn("data-iteration-view", top_navigation.group(0))
        self.assertIn('id="tapdIterationTabsName"', iteration_navigation.group(0))
        self.assertIn("当前迭代", iteration_navigation.group(0))
        self.assertEqual(iteration_navigation.group(0).count("data-iteration-view"), 6)
        for label in ("迭代概览", "需求", "任务", "缺陷", "看板", "甘特图"):
            self.assertIn(f"<strong>{label}</strong>", iteration_navigation.group(0))
        self.assertIn("hashForIterationView", self.platform)
        self.assertIn("scopedWorkItems", self.platform)
        self.assertIn('control.closest(".tapd-top-navigation")', self.platform)
        self.assertIn('overview: "迭代概览"', self.platform)

    def test_project_pages_are_independent_from_iteration_workspace(self):
        self.assertIn('data-navigation-scope="project"', self.html)
        self.assertIn('byId("dashboardView").dataset.navigationScope = state.scope', self.platform)
        self.assertIn('state.scope === "iteration" ? iterationWorkItems() : allItems', self.platform)
        self.assertIn('[data-navigation-scope="project"] .tapd-project-rail', self.tapd_css)
        self.assertIn('[data-navigation-scope="project"] .tapd-project-tabs-wrap', self.tapd_css)
        self.assertIn('[data-navigation-scope="project"] .tapd-current-view', self.tapd_css)
        self.assertIn('data-open-iteration="${iteration.id}"', self.platform)
        self.assertIn('byId("iterationList").addEventListener("click"', self.platform)

    def test_tapd_project_chrome_uses_real_project_context(self):
        for marker in (
            'byId("tapdTopProjectName").textContent',
            'byId("tapdProjectHeaderName").textContent',
            'byId("tapdIterationList").innerHTML',
            'byId("tapdProjectProgress").style.width',
            'byId("tapdRequirementCount").textContent',
            'byId("tapdTaskCount").textContent',
            'byId("tapdDefectCount").textContent',
        ):
            self.assertIn(marker, self.platform)

    def test_main_flow_and_requirement_pool_are_explicit(self):
        for marker in (
            'id="deliveryFlow"',
            'id="requirementsList"',
            'id="decomposeForm"',
            "需求进入",
            "AI 智能拆分",
            "进入迭代",
            "执行协作",
            "测试缺陷",
            "人工验收",
            "导入表格需求",
            'id="legacyDemandInsights"',
            'id="requirementCreateForm"',
        ):
            self.assertIn(marker, self.html)

    def test_workspace_has_project_entry_and_real_portfolio_regions(self):
        for marker in (
            'id="workspaceSummary"',
            'id="workspaceProjectGrid"',
            'id="workspaceMyWork"',
            'id="workspaceActivity"',
            'id="workspaceProjectCreateForm"',
            "进入项目",
            "项目进度",
        ):
            self.assertIn(marker, self.html)

    def test_project_report_has_real_progress_regions(self):
        for marker in (
            'id="reportSummary"',
            'id="reportStatusChart"',
            'id="reportDisciplineChart"',
            'id="reportTrendChart"',
            'id="reportIterationList"',
            'data-report-days="7"',
            'data-report-days="30"',
        ):
            self.assertIn(marker, self.html)

    def test_platform_preview_covers_three_disciplines_and_tapd_core_areas(self):
        for marker in (
            'value="美术"',
            'value="程序"',
            'value="TA"',
            "项目工作台",
            "需求 / 任务 / 缺陷",
            "质量",
            "人工验收",
            "知识库",
        ):
            self.assertIn(marker, self.html)

    def test_platform_shell_exposes_real_collaboration_controls(self):
        for marker in (
            'id="platformUserSelect"',
            'id="sidebarProjectList"',
            'id="tapdIterationList"',
            'id="decomposeTitle"',
            'id="workItemsBody"',
            'id="workItemCreateForm"',
            'id="iterationCreateForm"',
            'id="testCaseCreateForm"',
            'id="defectCreateForm"',
            'id="approvalQueue"',
            'id="memoryList"',
            'id="auditList"',
        ):
            self.assertIn(marker, self.html)
        self.assertNotIn("不会写入数据库", self.html)

    def test_platform_script_loads_before_existing_application(self):
        platform = '<script defer src="./platform.js"></script>'
        app = '<script defer src="./app.js"></script>'
        self.assertIn(platform, self.html)
        self.assertLess(self.html.index(platform), self.html.index(app))

    def test_dashboard_has_approved_regions_and_controls(self):
        for marker in (
            'id="dashboardMetrics"',
            'id="typeDistributionChart"',
            'id="dashboardTrendChart"',
            'id="recentActivityList"',
            'id="dashboardQuickActions"',
            'id="dashboardRefreshBtn"',
            'data-dashboard-days="7"',
            'data-dashboard-days="30"',
        ):
            self.assertIn(marker, self.html)
        self.assertEqual(self.html.count("data-dashboard-metric="), 8)

    def test_dashboard_module_exposes_only_three_public_entries(self):
        self.assertRegex(
            self.dashboard,
            r"window\.ArtWorkflowDashboard\s*=\s*Object\.freeze\(\s*\{\s*load\s*,\s*render\s*,\s*markStale\s*\}\s*\)",
        )
        self.assertIn("requestGeneration", self.dashboard)
        self.assertIn("generation !== requestGeneration", self.dashboard)
        for key in (
            "batchCount",
            "itemCount",
            "pendingCount",
            "confirmedCount",
            "exportedStatusCount",
            "attachmentCount",
            "exportCount",
            "weekCreatedCount",
            "weekUpdatedCount",
        ):
            self.assertIn(key, self.dashboard)

    def test_app_routes_hashes_through_unsaved_guard(self):
        for name in (
            "parseHashRoute",
            "canonicalHash",
            "applyRoute",
            "handleHashChange",
            "navigateToWorkspace",
            "applyPendingFilter",
        ):
            self.assertRegex(self.app, rf"(?:async\s+)?function\s+{name}\s*\(")
        self.assertIn('guardUnsavedChanges("离开需求批次")', self.app)
        self.assertIn('history.replaceState(null, "", lastAcceptedHash)', self.app)
        self.assertIn("platformView", self.app)
        self.assertIn("projectId", self.app)
        self.assertIn("iterationId", self.app)
        self.assertIn('parts[2] === "iteration"', self.app)
        self.assertIn('route.scope === "iteration"', self.app)
        self.assertIn("#project/", self.app)
        self.assertIn("#workspace", self.app)
        self.assertGreaterEqual(self.app.count("window.ResearchPlatform?.openProject"), 2)
        self.assertIn('control.setAttribute("href", hashForIterationView(control.dataset.iterationView))', self.platform)
        self.assertNotIn("#dashboard/", self.html)
        self.assertIn("row.hidden", self.app)
        helper = re.search(
            r"function\s+applyPendingFilter\s*\([^)]*\)\s*\{(?P<body>.*?)(?=\n\})",
            self.app,
            re.DOTALL,
        )
        self.assertIsNotNone(helper)
        self.assertNotIn("renderItems(", helper.group("body"))

    def test_frontend_does_not_add_external_runtime_dependencies(self):
        self.assertNotRegex(self.html, r'https?://[^"\']+')
        self.assertNotRegex(
            self.html,
            r"chart\.js|echarts|highcharts|fonts\.googleapis",
            re.IGNORECASE,
        )


if __name__ == "__main__":
    unittest.main()
