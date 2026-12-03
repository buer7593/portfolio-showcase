from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from src.metals_monitor.config import HistoryConfig, SymbolConfig
from src.metals_monitor.history import BackfillResult, fetch_historical_candle_rows


HISTORY_FETCH_TIMEOUT_SECONDS = 3.0
from src.metals_monitor.storage import count_ohlc_for_symbol, save_ohlc


@dataclass(frozen=True)
class BackfillSummary:
    status: str
    message: str
    results: list[BackfillResult]


def ensure_history_backfilled(
    db_path: Path,
    symbols: list[SymbolConfig],
    config: HistoryConfig,
) -> BackfillSummary:
    if not config.enabled:
        return BackfillSummary("disabled", "Historical backfill is disabled.", [])

    min_expected = _minimum_expected_candles(config)
    results: list[BackfillResult] = []

    for symbol in symbols:
        existing = count_ohlc_for_symbol(db_path, symbol.symbol, config.timeframe)
        if existing >= min_expected:
            results.append(
                BackfillResult(
                    symbol=symbol.symbol,
                    status="cached",
                    message=f"Historical cache has {existing} candles.",
                    candles=existing,
                )
            )
            continue

        result, candles = fetch_historical_candle_rows(symbol, config, timeout=HISTORY_FETCH_TIMEOUT_SECONDS)
        if candles:
            save_ohlc(db_path, candles)
        results.append(result)

    if all(result.status in {"cached", "ok"} for result in results):
        return BackfillSummary("ok", "Historical data is ready.", results)
    if any(result.status in {"cached", "ok"} for result in results):
        return BackfillSummary("partial", "Historical data is partially available.", results)
    return BackfillSummary("failed", "Historical data source failed; continuing with live quotes.", results)


def _minimum_expected_candles(config: HistoryConfig) -> int:
    if config.timeframe.endswith("m"):
        minutes = int(config.timeframe[:-1])
        return max(10, int(config.lookback_days * 24 * 60 / minutes * 0.35))
    if config.timeframe.endswith("h"):
        hours = int(config.timeframe[:-1])
        return max(10, int(config.lookback_days * 24 / hours * 0.35))
    return max(5, int(config.lookback_days * 0.35))
