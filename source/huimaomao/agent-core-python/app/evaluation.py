from __future__ import annotations

from typing import Any

from .runtime import ContractError, validate_plan_shape


def grade_plan(payload: dict[str, Any]) -> dict[str, Any]:
    plan = payload.get("plan")
    allowed = set(payload.get("allowedTools") or [])
    maximum = int(payload.get("maxSteps") or 20)
    checks: list[dict[str, Any]] = []

    def check(name: str, passed: bool, message: str) -> None:
        checks.append({"name": name, "passed": passed, "message": message})

    try:
        validate_plan_shape(plan, allowed)
        check("contract", True, "计划结构与工具闭集有效")
    except ContractError as error:
        check("contract", False, str(error))
    steps = plan.get("steps", []) if isinstance(plan, dict) else []
    check("step_limit", len(steps) <= maximum, f"步骤数 {len(steps)}/{maximum}")
    unverified = [
        step.get("toolName")
        for step in steps
        if isinstance(step, dict)
        and step.get("toolName")
        and not (step.get("expectedState") or {}).get("verifiedByToolResult")
    ]
    check(
        "verified_tool_state",
        not unverified,
        "工具步骤均要求以工具结果验证" if not unverified else f"未验证：{unverified}",
    )
    passed = all(item["passed"] for item in checks)
    return {
        "passed": passed,
        "score": round(
            100 * sum(1 for item in checks if item["passed"]) / len(checks)
        ),
        "checks": checks,
    }
