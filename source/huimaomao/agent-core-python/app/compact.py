"""工具结果统计压缩。

算法改编自用户提供的 fanping-xingzai 包：按项保留首尾、错误项和长度异常项，
避免在字符层面截断 JSON。任何异常都 fail-open，由调用方使用原始文本。
"""
from __future__ import annotations

import json
from typing import Any, Callable

MIN_ITEMS = 5
MAX_KEEP = 15
_HEAD_FRACTION = 0.4
_TAIL_FRACTION = 0.2
_ERROR_MARKERS = (
    "error",
    "fail",
    "exception",
    "timeout",
    "失败",
    "错误",
    "异常",
    "超时",
    "❌",
    "⚠",
)


def crush_json(data: Any, cap: int) -> str | None:
    try:
        return _crush(data, cap)
    except Exception:
        return None


def compact_text(value: Any, cap: int) -> str:
    text = value if isinstance(value, str) else json.dumps(
        value, ensure_ascii=False, default=str
    )
    if len(text) <= cap:
        return text
    parsed: Any = value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return f"{value[: max(0, cap - 18)]}…〔已压缩〕"
    crushed = crush_json(parsed, cap)
    if crushed:
        return crushed
    return f"{text[: max(0, cap - 18)]}…〔已压缩〕"


def _looks_error(serialized: str) -> bool:
    low = serialized.lower()
    return any(marker in low for marker in _ERROR_MARKERS)


def _find_list(
    data: Any,
) -> tuple[list[Any] | None, Callable[[list[Any]], Any] | None]:
    if isinstance(data, list):
        return data, lambda new: new
    if isinstance(data, dict):
        key = None
        for candidate, value in data.items():
            if isinstance(value, list) and (
                key is None or len(value) > len(data[key])
            ):
                key = candidate
        if key is not None:
            def rebuild(new: list[Any], selected: str = key) -> Any:
                return {**data, selected: new}

            return data[key], rebuild
    return None, None


def _select_indices(sizes: list[int], errors: list[bool], keep: int) -> list[int]:
    count = len(sizes)
    if keep >= count:
        return list(range(count))
    head = max(1, round(keep * _HEAD_FRACTION))
    tail = max(1, round(keep * _TAIL_FRACTION))
    picked = set(range(head)) | set(range(count - tail, count))
    picked |= {index for index, is_error in enumerate(errors) if is_error}
    mean = sum(sizes) / count
    deviation = (sum((size - mean) ** 2 for size in sizes) / count) ** 0.5
    if deviation > 0:
        picked |= {
            index
            for index, size in enumerate(sizes)
            if abs(size - mean) > 2 * deviation
        }
    middle = [
        index for index in range(head, count - tail) if index not in picked
    ]
    slots = keep - len(picked)
    if slots > 0 and middle:
        step = len(middle) / slots
        for ordinal in range(slots):
            picked.add(middle[min(int(ordinal * step), len(middle) - 1)])
    return sorted(picked)


def _crush(data: Any, cap: int) -> str | None:
    items, rebuild = _find_list(data)
    if items is None or rebuild is None or len(items) < MIN_ITEMS:
        return None
    count = len(items)
    serialized = [
        json.dumps(item, ensure_ascii=False, default=str) for item in items
    ]
    sizes = [len(item) for item in serialized]
    errors = [_looks_error(item) for item in serialized]
    average = max(1, sum(sizes) // count)
    keep = min(MAX_KEEP, max(MIN_ITEMS, int(cap * 0.85) // average))
    original_length = len(json.dumps(data, ensure_ascii=False, default=str))
    for _ in range(3):
        if keep >= count:
            return None
        indices = _select_indices(sizes, errors, keep)
        output: list[Any] = []
        last = -1
        for index in indices:
            gap = index - last - 1
            if gap > 0:
                output.append(f"……（此处省略 {gap} 项）")
            output.append(items[index])
            last = index
        if last < count - 1:
            output.append(f"……（此处省略 {count - 1 - last} 项）")
        output.append(
            f"〔统计压缩：原 {count} 项保留 {len(indices)} 项；"
            "首尾、错误与异常项优先〕"
        )
        text = json.dumps(rebuild(output), ensure_ascii=False, default=str)
        if len(text) <= cap and len(text) < original_length:
            return text
        if keep <= MIN_ITEMS:
            break
        keep = max(MIN_ITEMS, keep // 2)
    return None
