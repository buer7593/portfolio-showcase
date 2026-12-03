from __future__ import annotations

import re
from typing import Any

_SANITIZE = re.compile(r'["\[\]{}<>`|#;]')


def _clean(value: Any, cap: int = 80) -> str:
    text = _SANITIZE.sub(" ", str(value or ""))
    text = re.sub(r"\s+", " ", text).strip()
    return text[:cap] or "…"


def render(payload: dict[str, Any]) -> dict[str, Any]:
    goal = _clean(payload.get("goal"), 100)
    status = _clean(payload.get("status"), 30)
    steps = payload.get("steps") if isinstance(payload.get("steps"), list) else []
    lines = ["flowchart TD", f'    T0["任务：{goal}"]']
    previous = "T0"
    failed: list[str] = []
    for index, step in enumerate(steps[:30], start=1):
        step = step if isinstance(step, dict) else {}
        node = f"S{index}"
        title = _clean(step.get("title") or step.get("toolName"), 90)
        step_status = _clean(step.get("status"), 20)
        lines.append(f'    {node}["#{index} {title} · {step_status}"]')
        lines.append(f"    {previous} --> {node}")
        if step_status in {"failed", "error"}:
            failed.append(node)
        previous = node
    if len(steps) > 30:
        lines.append(f'    SX["…（还有 {len(steps) - 30} 步）"]')
        lines.append(f"    {previous} --> SX")
        previous = "SX"
    lines.append(f'    R0["结果：{status} · 共 {len(steps)} 步"]')
    lines.append(f"    {previous} --> R0")
    if failed:
        lines.append(f"    class {','.join(failed)} err")
        lines.append("    classDef err fill:#fde8e8,stroke:#e02424,color:#771d1d")
    return {"mermaid": "\n".join(lines), "stepCount": len(steps)}
