from __future__ import annotations

import hashlib
import hmac
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.compact import compact_text, crush_json
from app.evaluation import grade_plan
from app.runtime import finalize_plan, prepare_plan, provider_tool_name
from app.security import NonceStore, verify
from app.task_canvas import render


class CoreTests(unittest.TestCase):
    def test_prepare_and_finalize_tool_plan(self) -> None:
        prepared = prepare_plan(
            {
                "goal": "读取角色记录",
                "model": "gpt-5.6-terra",
                "reasoningEffort": "medium",
                "modelMode": "tool_calling",
                "tools": [
                    {
                        "name": "character.list",
                        "version": "1",
                        "riskLevel": "read",
                        "inputSchema": {
                            "type": "object",
                            "properties": {},
                            "additionalProperties": False,
                        },
                    }
                ],
                "memorySummary": "",
                "skillInstructions": "",
            }
        )
        self.assertEqual(prepared["knownTools"], ["character.list"])
        self.assertEqual(
            prepared["request"]["tools"][0]["function"]["name"],
            provider_tool_name("character.list"),
        )
        result = {
            "choices": [
                {
                    "message": {
                        "content": "",
                        "tool_calls": [
                            {
                                "function": {
                                    "name": provider_tool_name("character.list"),
                                    "arguments": "{}",
                                }
                            }
                        ],
                    }
                }
            ]
        }
        plan = finalize_plan(
            {"result": result, "knownTools": ["character.list"]}
        )["plan"]
        self.assertEqual(plan["intent"], "execute")
        self.assertTrue(
            plan["steps"][0]["expectedState"]["verifiedByToolResult"]
        )

    def test_statistical_compaction_preserves_errors(self) -> None:
        records = [{"id": index, "value": "x" * 80} for index in range(40)]
        records[25] = {"id": 25, "error": "关键失败"}
        crushed = crush_json({"items": records}, 1800)
        self.assertIsNotNone(crushed)
        self.assertIn("关键失败", crushed)
        self.assertIn("统计压缩", crushed)
        self.assertLess(len(crushed), len(json.dumps(records, ensure_ascii=False)))
        self.assertTrue(compact_text("x" * 100, 40).endswith("…〔已压缩〕"))

    def test_hmac_contract_matches_node_canonical_format(self) -> None:
        raw = b'{"goal":"test"}'
        fields = {
            "method": "POST",
            "pathname": "/v1/plan/prepare",
            "owner": "user-a",
            "role": "user",
            "timestamp": "2000000000",
            "nonce": "nonce_123",
            "body_hash": hashlib.sha256(raw).hexdigest(),
        }
        canonical = "\n".join(
            (
                fields["method"],
                fields["pathname"],
                fields["owner"],
                fields["role"],
                fields["timestamp"],
                fields["nonce"],
                fields["body_hash"],
            )
        )
        secret = "test-signing-secret-that-is-at-least-32-characters"
        signature = hmac.new(
            secret.encode(), canonical.encode(), hashlib.sha256
        ).hexdigest()
        identity = verify(
            method=fields["method"],
            pathname=fields["pathname"],
            headers={
                "x-agent-token": "test-service-token-1234567890",
                "x-agent-owner": fields["owner"],
                "x-agent-role": fields["role"],
                "x-agent-timestamp": fields["timestamp"],
                "x-agent-nonce": fields["nonce"],
                "x-agent-body-sha256": fields["body_hash"],
                "x-agent-signature": signature,
            },
            raw_body=raw,
            service_token="test-service-token-1234567890",
            hmac_secret=secret,
            ttl_seconds=60,
            nonce_store=NonceStore(),
            now=2_000_000_000,
        )
        self.assertEqual(identity.owner, "user-a")

    def test_grader_and_task_canvas_are_deterministic(self) -> None:
        plan = {
            "intent": "execute",
            "summary": "读取角色",
            "steps": [
                {
                    "title": "读取角色",
                    "toolName": "character.list",
                    "toolVersion": "1",
                    "arguments": {},
                    "expectedState": {"verifiedByToolResult": True},
                }
            ],
        }
        grade = grade_plan(
            {
                "plan": plan,
                "allowedTools": ["character.list"],
                "maxSteps": 20,
            }
        )
        self.assertTrue(grade["passed"])
        self.assertEqual(grade["score"], 100)
        canvas = render(
            {"goal": "读取角色", "status": "completed", "steps": plan["steps"]}
        )
        self.assertIn("flowchart TD", canvas["mermaid"])
        self.assertEqual(canvas["stepCount"], 1)


if __name__ == "__main__":
    unittest.main()
