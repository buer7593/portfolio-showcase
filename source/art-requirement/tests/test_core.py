import csv
import json
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from app.core import DemandTool


class DemandToolTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.tool = DemandTool(self.root)

    def tearDown(self):
        self.tmp.cleanup()

    def write_csv(self, rows):
        path = self.root / "needs.csv"
        with path.open("w", encoding="utf-8-sig", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)
        return path

    def seed_dashboard_data(self):
        batches = [
            (1, "旧批次", "old.csv", "2026-07-09 08:00:00", "2026-07-09 08:00:00"),
            (2, "新批次", "new.csv", "2026-07-15 09:00:00", "2026-07-15 09:00:00"),
        ]
        items = [
            (1, 1, "特效", "旧特效", "草稿", "2026-07-09 10:00:00", "2026-07-09 10:00:00"),
            (2, 1, "特效", "冰晶弹", "待确认", "2026-07-13 09:00:00", "2026-07-13 10:00:00"),
            (3, 1, "UI", "结算图标", "已确认", "2026-07-14 09:00:00", "2026-07-14 09:00:00"),
            (4, 1, "角色", "鱼人首领", "已导出", "2026-07-14 11:00:00", "2026-07-15 08:00:00"),
            (5, 2, "场景", "海底大厅", "草稿", "2026-07-15 09:00:00", "2026-07-15 09:00:00"),
            (6, 2, "动画", "宝箱开启", "已导出", "2026-07-15 10:00:00", "2026-07-15 11:00:00"),
            (7, 2, "", "空类型需求", "已确认", "2026-07-12 10:00:00", "2026-07-12 10:00:00"),
        ]
        with closing(sqlite3.connect(self.tool.db_path)) as conn, conn:
            conn.executemany(
                "INSERT INTO batches(id, project_name, source_file, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                batches,
            )
            conn.executemany(
                """
                INSERT INTO items(
                    id, batch_id, source, project_name, requirement_type, title, description,
                    target_effect, usage_context, deliverables, reference_assets, risk_notes,
                    questions, priority, owner, status, created_at, updated_at
                ) VALUES (?, ?, '需求表格', '测试项目', ?, ?, '描述', '目标效果', '场景',
                          '确认稿', '', '', '', '中', '测试负责人', ?, ?, ?)
                """,
                items,
            )
            conn.execute(
                "INSERT INTO attachments(id, batch_id, original_name, stored_path, summary, created_at) VALUES (1, 1, '参考.png', 'ignored.png', '图片附件', '2026-07-15 10:30:00')"
            )
            conn.executemany(
                "INSERT INTO exports(id, batch_id, markdown_path, json_path, created_at) VALUES (?, ?, ?, ?, ?)",
                [
                    (1, 2, "ignored-1.md", "ignored-1.json", "2026-07-14 12:00:00"),
                    (2, 1, "ignored-2.md", "ignored-2.json", "2026-07-15 11:30:00"),
                ],
            )

    def test_import_table_creates_batch_and_draft_items(self):
        path = self.write_csv([
            {
                "项目": "像素捕鱼",
                "需求标题": "冰晶追踪弹",
                "需求描述": "玩家释放技能后出现蓝色冰晶弹，命中鱼群时爆开。",
                "需求类型": "特效",
                "负责人": "小王",
                "优先级": "高",
            },
            {
                "项目": "像素捕鱼",
                "需求标题": "结算面板图标",
                "需求描述": "补一个金币结算图标，偏像素风。",
                "需求类型": "UI",
                "负责人": "",
                "优先级": "中",
            },
        ])

        result = self.tool.import_table(path)

        self.assertEqual(result["itemCount"], 2)
        self.assertEqual(result["batch"]["projectName"], "像素捕鱼")
        items = self.tool.list_items(result["batch"]["id"])
        self.assertEqual([item["status"] for item in items], ["草稿", "草稿"])
        self.assertEqual(items[0]["title"], "冰晶追踪弹")
        self.assertEqual(items[1]["owner"], "待确认")

    def test_attachment_is_saved_and_summarized_for_batch(self):
        table = self.write_csv([{"项目": "像素捕鱼", "需求标题": "需求A", "需求描述": "描述A"}])
        batch_id = self.tool.import_table(table)["batch"]["id"]
        source = self.root / "note.txt"
        source.write_text("参考：整体偏蓝紫色，爆点要短促。", encoding="utf-8")

        attachment = self.tool.save_attachment(batch_id, source)

        self.assertTrue(Path(attachment["storedPath"]).exists())
        self.assertIn("整体偏蓝紫色", attachment["summary"])
        self.assertEqual(len(self.tool.list_attachments(batch_id)), 1)

    def test_analyze_batch_fills_missing_fields_and_questions_without_fabricating_owner(self):
        table = self.write_csv([
            {
                "项目": "像素捕鱼",
                "需求标题": "鱼人Boss登场",
                "需求描述": "需要一个入场表现，强调压迫感和水波。",
                "需求类型": "",
                "负责人": "",
            }
        ])
        batch_id = self.tool.import_table(table)["batch"]["id"]

        analyzed = self.tool.analyze_batch(batch_id)

        item = analyzed["items"][0]
        self.assertEqual(item["requirementType"], "待确认")
        self.assertEqual(item["owner"], "待确认")
        self.assertIn("确认需求类型", item["questions"])
        self.assertIn("压迫感", item["targetEffect"])

    def test_update_item_and_export_confirmation_markdown(self):
        table = self.write_csv([{"项目": "像素捕鱼", "需求标题": "金币图标", "需求描述": "补金币图标"}])
        batch_id = self.tool.import_table(table)["batch"]["id"]
        item_id = self.tool.list_items(batch_id)[0]["id"]
        self.tool.update_item(item_id, {"status": "已确认", "owner": "小李", "riskNotes": "缺参考图"})

        exported = self.tool.export_confirmation(batch_id)

        text = Path(exported["markdownPath"]).read_text(encoding="utf-8")
        self.assertIn("# 美术需求确认稿", text)
        self.assertIn("金币图标", text)
        self.assertIn("小李", text)
        self.assertIn("缺参考图", text)
        self.assertEqual(json.loads(Path(exported["jsonPath"]).read_text(encoding="utf-8"))["batchId"], batch_id)

    @patch("app.core.now_text", return_value="2026-07-15 12:00:00")
    def test_dashboard_summary_returns_zero_contract_for_empty_database(self, _mock_now):
        data = self.tool.dashboard_summary()

        self.assertTrue(data["ok"])
        self.assertEqual(data["generatedAt"], "2026-07-15 12:00:00")
        self.assertEqual(data["rangeDays"], 7)
        self.assertEqual(
            data["summary"],
            {
                "batchCount": 0,
                "itemCount": 0,
                "pendingCount": 0,
                "confirmedCount": 0,
                "exportedStatusCount": 0,
                "attachmentCount": 0,
                "exportCount": 0,
                "weekCreatedCount": 0,
                "weekUpdatedCount": 0,
            },
        )
        self.assertEqual(data["typeDistribution"], [])
        self.assertEqual(len(data["trend"]), 7)
        self.assertEqual(data["trend"][0]["date"], "2026-07-09")
        self.assertEqual(data["trend"][-1]["date"], "2026-07-15")
        self.assertTrue(
            all(point["created"] == point["updated"] == point["exported"] == 0 for point in data["trend"])
        )
        self.assertEqual(data["recentActivity"], [])
        self.assertEqual(data["recentBatches"], [])

    @patch("app.core.now_text", return_value="2026-07-15 12:00:00")
    def test_dashboard_summary_aggregates_existing_tables_without_fabrication(self, _mock_now):
        self.seed_dashboard_data()

        data = self.tool.dashboard_summary(7)

        self.assertEqual(data["summary"]["batchCount"], 2)
        self.assertEqual(data["summary"]["itemCount"], 7)
        self.assertEqual(data["summary"]["pendingCount"], 3)
        self.assertEqual(data["summary"]["confirmedCount"], 2)
        self.assertEqual(data["summary"]["exportedStatusCount"], 2)
        self.assertEqual(data["summary"]["attachmentCount"], 1)
        self.assertEqual(data["summary"]["exportCount"], 2)
        self.assertEqual(data["summary"]["weekCreatedCount"], 5)
        self.assertEqual(data["summary"]["weekUpdatedCount"], 3)
        self.assertEqual(data["typeDistribution"][0], {"label": "特效", "count": 2})
        self.assertEqual(data["typeDistribution"][-1], {"label": "其他", "count": 1})
        by_date = {point["date"]: point for point in data["trend"]}
        self.assertEqual(
            by_date["2026-07-13"],
            {"date": "2026-07-13", "created": 1, "updated": 1, "exported": 0},
        )
        self.assertEqual(
            by_date["2026-07-15"],
            {"date": "2026-07-15", "created": 2, "updated": 2, "exported": 1},
        )
        self.assertLessEqual(len(data["recentActivity"]), 8)
        self.assertEqual(data["recentActivity"][0]["kind"], "confirmation_exported")
        self.assertNotIn("itemId", data["recentActivity"][0])
        item_activity = next(activity for activity in data["recentActivity"] if activity["kind"] == "item_updated")
        self.assertIsInstance(item_activity["itemId"], int)
        self.assertEqual(data["recentBatches"][0]["id"], 1)
        self.assertEqual(data["recentBatches"][0]["updatedAt"], "2026-07-15 11:30:00")

    @patch("app.core.now_text", return_value="2026-07-15 12:00:00")
    def test_dashboard_summary_supports_30_days_and_rejects_other_ranges(self, _mock_now):
        data = self.tool.dashboard_summary(30)

        self.assertEqual(len(data["trend"]), 30)
        self.assertEqual(data["trend"][0]["date"], "2026-06-16")
        with self.assertRaisesRegex(ValueError, "7 或 30"):
            self.tool.dashboard_summary(14)


if __name__ == "__main__":
    unittest.main()
