from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

import requests

from src.metals_monitor.config import HistoryConfig, SymbolConfig


@dataclass(frozen=True)
class Candle:
    symbol: str
    timeframe: str
    datetime: datetime
    open: float
    high: float
    low: float
    close: float
    source: str
    source_type: str


@dataclass(frozen=True)
class BackfillResult:
    symbol: str
    status: str
    message: str
    candles: int
    source: str = ""
    source_type: str = ""


YAHOO_SYMBOLS = {
    "XAUUSD": ("XAUUSD=X", "spot"),
    "XAGUSD": ("XAGUSD=X", "spot"),
}

YAHOO_PROXY_SYMBOLS = {
    "XAUUSD": ("GC=F", "proxy"),
    "XAGUSD": ("SI=F", "proxy"),
}


def fetch_historical_candles(
    symbol: SymbolConfig,
    config: HistoryConfig,
    timeout: float = 3.0,
    get_json: Callable[[str, float], dict] | None = None,
) -> BackfillResult:
    if not config.enabled:
        return BackfillResult(symbol.symbol, "disabled", "Historical backfill is disabled.", 0)

    get_json = get_json or _get_json
    candidates = [YAHOO_SYMBOLS.get(symbol.symbol)]
    if config.allow_proxy_fallback:
        candidates.append(YAHOO_PROXY_SYMBOLS.get(symbol.symbol))

    errors = []
    for candidate in [item for item in candidates if item]:
        yahoo_symbol, source_type = candidate
        source = f"yahoo:{yahoo_symbol}"
        url = _yahoo_chart_url(yahoo_symbol, config.lookback_days, config.timeframe)
        try:
            payload = get_json(url, timeout)
            candles = parse_yahoo_chart(payload, symbol.symbol, config.timeframe, source, source_type)
        except Exception as exc:
            errors.append(f"{source}: {exc}")
            continue
        if candles:
            return BackfillResult(symbol.symbol, "ok", "Historical candles loaded.", len(candles), source, source_type)
        errors.append(f"{source}: empty response")

    return BackfillResult(symbol.symbol, "failed", "; ".join(errors) or "No historical source available.", 0)


def fetch_historical_candle_rows(
    symbol: SymbolConfig,
    config: HistoryConfig,
    timeout: float = 3.0,
) -> tuple[BackfillResult, list[Candle]]:
    candidates = [YAHOO_SYMBOLS.get(symbol.symbol)]
    if config.allow_proxy_fallback:
        candidates.append(YAHOO_PROXY_SYMBOLS.get(symbol.symbol))

    errors = []
    for candidate in [item for item in candidates if item]:
        yahoo_symbol, source_type = candidate
        source = f"yahoo:{yahoo_symbol}"
        url = _yahoo_chart_url(yahoo_symbol, config.lookback_days, config.timeframe)
        try:
            payload = _get_json(url, timeout)
            candles = parse_yahoo_chart(payload, symbol.symbol, config.timeframe, source, source_type)
        except Exception as exc:
            errors.append(f"{source}: {exc}")
            continue
        if candles:
            return BackfillResult(symbol.symbol, "ok", "Historical candles loaded.", len(candles), source, source_type), candles
        errors.append(f"{source}: empty response")
    return BackfillResult(symbol.symbol, "failed", "; ".join(errors) or "No historical source available.", 0), []


def parse_yahoo_chart(
    payload: dict,
    symbol: str,
    timeframe: str,
    source: str,
    source_type: str,
) -> list[Candle]:
    chart = payload.get("chart", {})
    if chart.get("error"):
        raise ValueError(str(chart["error"]))
    results = chart.get("result") or []
    if not results:
        return []

    result = results[0]
    timestamps = result.get("timestamp") or []
    quote_blocks = result.get("indicators", {}).get("quote") or []
    if not quote_blocks:
        return []
    quote = quote_blocks[0]
    candles = []

    for index, timestamp in enumerate(timestamps):
        values = {
            "open": _at(quote.get("open"), index),
            "high": _at(quote.get("high"), index),
            "low": _at(quote.get("low"), index),
            "close": _at(quote.get("close"), index),
        }
        if any(value is None for value in values.values()):
            continue
        candles.append(
            Candle(
                symbol=symbol,
                timeframe=timeframe,
                datetime=datetime.fromtimestamp(int(timestamp), tz=timezone.utc),
                open=float(values["open"]),
                high=float(values["high"]),
                low=float(values["low"]),
                close=float(values["close"]),
                source=source,
                source_type=source_type,
            )
        )
    return candles


def _yahoo_chart_url(symbol: str, lookback_days: int, timeframe: str) -> str:
    return f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range={lookback_days}d&interval={timeframe}"


def _get_json(url: str, timeout: float) -> dict:
    response = requests.get(url, timeout=timeout, headers={"User-Agent": "Mozilla/5.0"})
    response.raise_for_status()
    return response.json()


def _at(values: list[float | None] | None, index: int) -> float | None:
    if values is None or index >= len(values):
        return None
    return values[index]
