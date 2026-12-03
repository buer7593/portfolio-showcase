import sys
import tempfile
import unittest
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from app.platform import PlatformService


class PlatformServiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.platform = PlatformService(self.root)
        self.bootstrap = self.platform.bootstrap()
        self.admin_id = self.bootstrap["currentUser"]["id"]
        self.project_id = self.bootstrap["currentProject"]["id"]
        self.iteration_id = self.bootstrap["currentIteration"]["id"]

    def tearDown(self):
        self.tmp.cleanup()

    def test_bootstrap_seeds_project_members_iteration_and_permissions(self):
        self.assertGreaterEqual(len(self.bootstrap["users"]), 4)
        self.assertEqual(
            {member["discipline"] for member in self.bootstrap["members"]},
            {"协同", "美术", "程序", "TA"},
        )
        self.assertEqual(self.bootstrap["currentProject"]["status"], "进行中")
        self.assertEqual(self.bootstrap["currentIteration"]["status"], "进行中")
        self.assertTrue(self.bootstrap["permissions"]["canManageProject"])
        self.assertTrue(self.bootstrap["permissions"]["canWrite"])

    def test_decompose_persists_parent_children_dependencies_and_audit(self):
        result = self.platform.decompose_requirement(
            project_id=self.project_id,
            iteration_id=self.iteration_id,
            actor_user_id=self.admin_id,
            text="主城增加昼夜切换，夜间建筑需要发光标识，低端机必须稳定运行。",
            title="主城昼夜氛围升级",
        )

        self.assertEqual(result["parent"]["kind"], "需求")
        self.assertEqual(result["parent"]["status"], "待确认")
        self.assertEqual(len(result["children"]), 6)
        self.assertEqual({item["discipline"] for item in result["children"]}, {"美术", "程序", "TA"})
        self.assertEqual(len(result["dependencies"]), 2)

        items = self.platform.list_work_items(self.project_id)
        self.assertEqual(len(items), 7)
        self.assertTrue(all(item["parentId"] == result["parent"]["id"] for item in result["children"]))
        self.assertEqual(self.platform.project_overview(self.project_id)["summary"]["workItemCount"], 7)
        self.assertIn("decompose_requirement", {entry["action"] for entry in self.platform.list_audit(self.project_id)})

    def test_work_item_comment_test_approval_and_memory_form_closed_loop(self):
        decomposed = self.platform.decompose_requirement(
            self.project_id,
            self.iteration_id,
            self.admin_id,
            "角色受击需要新的表现，并确保低端机性能稳定。",
            "角色受击表现升级",
        )
        task = decomposed["children"][0]
        art_user = next(user for user in self.bootstrap["users"] if user["discipline"] == "美术")

        updated = self.platform.update_work_item(
            task["id"],
            self.admin_id,
            {"assigneeUserId": art_user["id"], "status": "进行中", "estimateHours": 16},
        )
        self.assertEqual(updated["assignee"]["name"], art_user["name"])
        self.assertEqual(updated["status"], "进行中")

        comment = self.platform.add_comment(task["id"], art_user["id"], "已补充首版效果与资源清单。")
        self.assertEqual(comment["author"]["id"], art_user["id"])

        test_case = self.platform.create_test_case(
            project_id=self.project_id,
            work_item_id=task["id"],
            actor_user_id=self.admin_id,
            title="低端机表现与性能检查",
            steps="进入目标场景并切换三档画质",
            expected="入口清晰且帧率达到项目标准",
        )
        self.assertEqual(test_case["status"], "待执行")

        executed = self.platform.update_test_case(
            test_case["id"],
            self.admin_id,
            {"status": "失败", "actualResult": "低端机夜景入口对比度不足"},
        )
        self.assertEqual(executed["status"], "失败")
        self.assertIn("对比度不足", executed["actualResult"])

        self.platform.update_work_item(task["id"], self.admin_id, {"status": "待测试"})
        defect = self.platform.create_work_item(
            self.project_id, self.iteration_id, self.admin_id, "缺陷", "美术",
            "低端机入口对比度不足", parent_id=task["id"], status="未开始", priority="高",
        )
        self.platform.update_test_case(test_case["id"], self.admin_id, {"status": "通过", "actualResult": "降级参数调整后通过"})
        self.assertEqual(self.platform.get_work_item(task["id"])["status"], "待测试")
        self.platform.update_work_item(defect["id"], self.admin_id, {"status": "已完成"})
        self.assertEqual(self.platform.get_work_item(task["id"])["status"], "待验收")

        reviewed = self.platform.review_work_item(
            work_item_id=task["id"],
            reviewer_user_id=self.admin_id,
            decision="驳回",
            evidence="缺少目标机型运行截图",
            confidence=0.35,
            comment="补齐证据后重新提交",
        )
        self.assertEqual(reviewed["workItem"]["status"], "已驳回")
        self.assertEqual(reviewed["approval"]["decision"], "驳回")
        memories = self.platform.list_memories(self.project_id)
        self.assertTrue(any("目标机型" in memory["content"] for memory in memories))
        self.assertGreaterEqual(len(self.platform.list_audit(self.project_id)), 10)

    def test_read_only_member_cannot_change_project_data(self):
        viewer = self.platform.create_user("观察员", "制作部", "协同", "成员")
        self.platform.add_project_member(self.project_id, viewer["id"], "只读", self.admin_id)

        with self.assertRaisesRegex(PermissionError, "只读"):
            self.platform.create_work_item(
                project_id=self.project_id,
                iteration_id=self.iteration_id,
                actor_user_id=viewer["id"],
                kind="任务",
                discipline="协同",
                title="不应创建成功",
            )

    def test_workspace_and_project_report_use_real_project_data(self):
        requirement = self.platform.create_work_item(
            self.project_id, self.iteration_id, self.admin_id,
            "需求", "协同", "跨端登录改版", status="进行中", priority="高",
        )
        art_task = self.platform.create_work_item(
            self.project_id, self.iteration_id, self.admin_id,
            "任务", "美术", "登录界面视觉", parent_id=requirement["id"], status="已完成",
        )
        self.platform.create_work_item(
            self.project_id, self.iteration_id, self.admin_id,
            "任务", "程序", "登录状态接入", parent_id=requirement["id"], status="进行中",
        )
        second = self.platform.create_project("战斗编辑器", "战斗策划与程序协作", self.admin_id)

        workspace = self.platform.workspace_overview(self.admin_id)
        self.assertEqual(workspace["summary"]["projectCount"], 2)
        self.assertEqual(workspace["summary"]["activeProjectCount"], 1)
        self.assertEqual(workspace["summary"]["workItemCount"], 3)
        first_card = next(project for project in workspace["projects"] if project["id"] == self.project_id)
        self.assertEqual(first_card["summary"]["requirementCount"], 1)
        self.assertEqual(first_card["summary"]["completedCount"], 1)
        self.assertEqual(first_card["progress"], 33)
        self.assertEqual(first_card["currentIteration"]["id"], self.iteration_id)
        self.assertEqual(next(project for project in workspace["projects"] if project["id"] == second["id"])["progress"], 0)

        report = self.platform.project_report(self.project_id, days=30)
        self.assertEqual(report["summary"]["requirementCount"], 1)
        self.assertEqual(report["summary"]["taskCount"], 2)
        self.assertEqual(report["summary"]["completedCount"], 1)
        self.assertEqual(report["summary"]["completionRate"], 33)
        self.assertEqual(sum(row["count"] for row in report["statusDistribution"]), 3)
        self.assertEqual(
            {row["discipline"]: row["count"] for row in report["disciplineDistribution"]},
            {"协同": 1, "美术": 1, "程序": 1},
        )
        self.assertEqual(len(report["trend"]), 30)
        self.assertEqual(report["iterations"][0]["workItemCount"], 3)
        self.assertEqual(report["iterations"][0]["completedCount"], 1)
        self.assertEqual(art_task["status"], "已完成")

        with self.assertRaisesRegex(ValueError, "days"):
            self.platform.project_report(self.project_id, days=14)


if __name__ == "__main__":
    unittest.main()
