from __future__ import annotations

from datetime import date, timedelta


def resolve_date(value: str) -> str:
    if value.lower() in {"today", "current_date"}:
        return date.today().isoformat()
    return value


def resolve_market_date(value: str) -> str:
    resolved = date.fromisoformat(resolve_date(value))
    while resolved.weekday() >= 5:
        resolved -= timedelta(days=1)
    return resolved.isoformat()
