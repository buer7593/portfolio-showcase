import unittest
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]


class BrandingTests(unittest.TestCase):
    def test_public_name_and_example_path_use_current_platform_direction(self):
        html = (PROJECT_ROOT / "web" / "index.html").read_text(encoding="utf-8")
        runner = (PROJECT_ROOT / "run.py").read_text(encoding="utf-8")

        self.assertIn("项目需求拆解与研发协同平台", html)
        self.assertIn("项目需求拆解与研发协同平台", runner)
        self.assertIn("samples/示例需求表.csv", html)
        self.assertIn('<link rel="icon" href="data:,">', html)
        self.assertNotIn("美术需求整合工具", html)
        self.assertNotIn("美术需求整合工具", runner)

    def test_current_release_has_one_current_formal_handoff(self):
        readme = (PROJECT_ROOT / "README.md").read_text(encoding="utf-8")
        html = (PROJECT_ROOT / "web" / "index.html").read_text(encoding="utf-8")
        handoffs = sorted(PROJECT_ROOT.glob("美术需求工作流工具_详细交接说明_*.md"))

        self.assertIn("- 当前版本：`v0.8.3`", readme)
        self.assertIn("v0.8.3", html)
        self.assertEqual(len(handoffs), 1)
        self.assertIn(f"- 正式交接：`{handoffs[0].name}`", readme)
        handoff = handoffs[0].read_text(encoding="utf-8")
        self.assertIn("- 当前版本：`v0.8.3`", handoff)


if __name__ == "__main__":
    unittest.main()
