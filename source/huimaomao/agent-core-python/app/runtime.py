from __future__ import annotations

import json
from typing import Any

from .compact import compact_text

INTENTS = {"answer", "execute", "clarify"}
PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "intent": {"type": "string", "enum": sorted(INTENTS)},
        "summary": {"type": "string", "minLength": 1, "maxLength": 4000},
        "steps": {
            "type": "array",
            "minItems": 1,
            "maxItems": 20,
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "minLength": 1, "maxLength": 500},
                    "toolName": {"type": "string", "minLength": 1, "maxLength": 200},
                    "toolVersion": {"type": "string", "minLength": 1, "maxLength": 20},
                    "arguments": {"type": "object"},
                    "expectedState": {"type": "object"},
                },
                "required": ["title"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["intent", "summary", "steps"],
    "additionalProperties": False,
}
TOOL_CALLING_RESPONSE_SCHEMA = {
    **PLAN_SCHEMA,
    "properties": {
        **PLAN_SCHEMA["properties"],
        "steps": {
            "type": "array",
            "minItems": 1,
            "maxItems": 20,
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "minLength": 1, "maxLength": 500}
                },
                "required": ["title"],
                "additionalProperties": False,
            },
        },
    },
}


class ContractError(Exception):
    def __init__(self, code: str, message: str, details: Any = None):
        super().__init__(message)
        self.code = code
        self.details = details


def provider_tool_name(tool_name: str) -> str:
    return f"grsai_{tool_name.replace('_', '_u_').replace('.', '_d_')}"


def contract_tool_name(provider_name: str) -> str:
    if not provider_name.startswith("grsai_"):
        raise ContractError("unknown_model_tool", "Model selected an unknown tool")
    return provider_name[6:].replace("_d_", ".").replace("_u_", "_")


def prepare_plan(payload: dict[str, Any]) -> dict[str, Any]:
    goal = _required_text(payload, "goal", 100_000)
    model = _required_text(payload, "model", 200)
    reasoning = _required_text(payload, "reasoningEffort", 50)
    mode = payload.get("modelMode")
    if mode not in {"tool_calling", "strict_json"}:
        raise ContractError("invalid_model_mode", "Unsupported model mode")
    tools = payload.get("tools")
    if not isinstance(tools, list) or len(tools) > 25:
        raise ContractError("invalid_tools", "Tool catalog must be an array")
    memory = compact_text(payload.get("memorySummary", ""), 20_000)
    skill = compact_text(payload.get("skillInstructions", ""), 20_000)
    names: list[str] = []
    provider_tools = []
    for tool in tools:
        if not isinstance(tool, dict):
            raise ContractError("invalid_tool", "Tool contract must be an object")
        name = _required_text(tool, "name", 200)
        input_schema = tool.get("inputSchema")
        if not isinstance(input_schema, dict):
            raise ContractError("invalid_tool_schema", f"Missing schema for {name}")
        names.append(name)
        provider_tools.append(
            {
                "type": "function",
                "function": {
                    "name": provider_tool_name(name),
                    "description": (
                        f"{name}: {tool.get('riskLevel', 'read')} tool, "
                        f"version {tool.get('version', '1')}"
                    ),
                    "parameters": input_schema,
                },
            }
        )
    system = (
        "First classify the request as answer, execute, or clarify and return it "
        "as intent. Create a safe execution plan using only these tools when needed: "
        f"{', '.join(names)}. Never claim tool success before a verified tool result."
    )
    if skill:
        system += f" Follow this versioned Skill method: {skill}"
    if memory:
        system += (
            " Use only this owner- and project-scoped memory as context: "
            f"{memory}"
        )
    request: dict[str, Any] = {
        "model": model,
        "reasoning_effort": reasoning,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": goal},
        ],
        "temperature": 0,
    }
    schema = PLAN_SCHEMA
    if mode == "tool_calling":
        request["tools"] = provider_tools
        schema = TOOL_CALLING_RESPONSE_SCHEMA
    request["response_format"] = {
        "type": "json_schema",
        "json_schema": {"name": "agent_plan", "strict": True, "schema": schema},
    }
    return {
        "request": request,
        "knownTools": names,
        "context": {
            "goalChars": len(goal),
            "memoryChars": len(memory),
            "skillChars": len(skill),
            "toolCount": len(names),
        },
    }


def finalize_plan(payload: dict[str, Any]) -> dict[str, Any]:
    result = payload.get("result")
    if not isinstance(result, dict):
        raise ContractError("empty_model_response", "Model returned no plan")
    known_tools = set(payload.get("knownTools") or [])
    message = ((result.get("choices") or [{}])[0] or {}).get("message") or {}
    calls = message.get("tool_calls")
    if isinstance(calls, list) and calls:
        steps = []
        for index, call in enumerate(calls):
            function = call.get("function") if isinstance(call, dict) else None
            function = function if isinstance(function, dict) else {}
            tool_name = contract_tool_name(str(function.get("name") or ""))
            if tool_name not in known_tools:
                raise ContractError(
                    "unknown_model_tool", "Model selected an unknown tool"
                )
            arguments = function.get("arguments", "{}")
            if isinstance(arguments, str):
                try:
                    arguments = json.loads(arguments or "{}")
                except json.JSONDecodeError as error:
                    raise ContractError(
                        "invalid_model_tool_arguments",
                        "Model returned invalid tool arguments",
                    ) from error
            if not isinstance(arguments, dict):
                raise ContractError(
                    "invalid_model_tool_arguments",
                    "Model returned invalid tool arguments",
                )
            steps.append(
                {
                    "title": f"执行 {tool_name}",
                    "toolName": tool_name,
                    "toolVersion": "1",
                    "arguments": arguments,
                    "expectedState": {
                        "verifiedByToolResult": True,
                        "ordinal": index + 1,
                    },
                }
            )
        plan = {
            "intent": "execute",
            "summary": (
                message.get("content")
                if isinstance(message.get("content"), str)
                and message.get("content")
                else "执行已选择的工具"
            ),
            "steps": steps,
        }
    else:
        content = message.get("content")
        if isinstance(content, dict):
            plan = content
        elif isinstance(content, str):
            try:
                plan = json.loads(content)
            except json.JSONDecodeError as error:
                raise ContractError(
                    "invalid_model_json", "Model returned invalid JSON"
                ) from error
        else:
            raise ContractError("empty_model_response", "Model returned no plan")
    validate_plan_shape(plan, known_tools)
    return {"plan": plan}


def validate_plan_shape(plan: Any, known_tools: set[str]) -> None:
    if not isinstance(plan, dict) or set(plan) - {"intent", "summary", "steps"}:
        raise ContractError("invalid_model_plan", "Model returned an invalid plan")
    if plan.get("intent") not in INTENTS:
        raise ContractError("invalid_model_plan", "Model returned an invalid intent")
    summary = plan.get("summary")
    if not isinstance(summary, str) or not summary or len(summary) > 4000:
        raise ContractError("invalid_model_plan", "Model returned an invalid summary")
    steps = plan.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= 20:
        raise ContractError("invalid_model_plan", "Model returned invalid steps")
    allowed_keys = {
        "title",
        "toolName",
        "toolVersion",
        "arguments",
        "expectedState",
    }
    for step in steps:
        if (
            not isinstance(step, dict)
            or set(step) - allowed_keys
            or not isinstance(step.get("title"), str)
            or not step["title"]
        ):
            raise ContractError("invalid_model_plan", "Model returned an invalid step")
        tool_name = step.get("toolName")
        if tool_name is not None and tool_name not in known_tools:
            raise ContractError("unknown_model_tool", "Model selected an unknown tool")
        if "arguments" in step and not isinstance(step["arguments"], dict):
            raise ContractError("invalid_model_plan", "Tool arguments must be an object")


def _required_text(payload: dict[str, Any], key: str, maximum: int) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value or len(value) > maximum:
        raise ContractError("invalid_request", f"{key} must be non-empty text")
    return value
