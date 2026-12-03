from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable

import requests

from src.metals_monitor.config import SymbolConfig


@dataclass(frozen=True)
class Quote:
    symbol: str
    name: str
    price: float
    unit: str
    change_pct: float
    bid: float | None
    ask: float | None
    source: str
    update_time: datetime
    is_fallback: bool = False


SINA_SYMBOLS = {
    "XAUUSD": "hf_XAU",
    "XAGUSD": "hf_XAG",
}


def fetch_quotes(symbols: Iterable[SymbolConfig], timeout: float = 5.0) -> list[Quote]:
    return [fetch_quote(symbol, timeout=timeout) for symbol in symbols]


def fetch_quote(symbol: SymbolConfig, timeout: float = 5.0) -> Quote:
    try:
        return _fetch_sina_quote(symbol, timeout=timeout)
    except Exception:
        return _fallback_quote(symbol)


def _fetch_sina_quote(symbol: SymbolConfig, timeout: float) -> Quote:
    sina_symbol = SINA_SYMBOLS[symbol.symbol]
    url = f"https://hq.sinajs.cn/list={sina_symbol}"
    response = requests.get(url, timeout=timeout, headers={"Referer": "https://finance.sina.com.cn/"})
    response.raise_for_status()
    response.encoding = "gbk"
    fields = _parse_sina_payload(response.text)
    price = float(fields[0])
    prev_close = float(fields[7]) if len(fields) > 7 and fields[7] else price
    change_pct = ((price / prev_close) - 1) * 100 if prev_close else 0.0
    return Quote(
        symbol=symbol.symbol,
        name=symbol.name,
        price=price,
        unit=symbol.unit,
        change_pct=change_pct,
        bid=_safe_float(fields[2] if len(fields) > 2 else None),
        ask=_safe_float(fields[3] if len(fields) > 3 else None),
        source="sina",
        update_time=datetime.now(timezone.utc),
    )


def _parse_sina_payload(payload: str) -> list[str]:
    if '="' not in payload:
        raise ValueError("Unexpected Sina quote payload.")
    content = payload.split('="', 1)[1].rsplit('"', 1)[0]
    fields = [field.strip() for field in content.split(",")]
    if not fields or not fields[0]:
        raise ValueError("Sina quote payload is empty.")
    return fields


def _fallback_quote(symbol: SymbolConfig) -> Quote:
    now = datetime.now(timezone.utc)
    wave = math.sin(now.timestamp() / 300)
    price = symbol.fallback_price * (1 + wave * 0.0015)
    return Quote(
        symbol=symbol.symbol,
        name=symbol.name,
        price=round(price, 4),
        unit=symbol.unit,
        change_pct=round(wave * 0.15, 4),
        bid=round(price * 0.9998, 4),
        ask=round(price * 1.0002, 4),
        source="fallback",
        update_time=now,
        is_fallback=True,
    )


def _safe_float(value: str | None) -> float | None:
    if value in {None, ""}:
        return None
    try:
        return float(value)
    except ValueError:
        return None
