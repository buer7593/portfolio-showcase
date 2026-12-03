from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class SymbolConfig:
    symbol: str
    name: str
    unit: str
    fallback_price: float


@dataclass(frozen=True)
class AlertConfig:
    price_move_pct: float
    gold_silver_ratio_high: float
    gold_silver_ratio_low: float
    hotspot_score: int
    stale_minutes: int
    rsi_overbought: float = 70.0
    rsi_oversold: float = 30.0
    bollinger_band_pct: float = 0.05
    volatility_pct: float = 1.2


@dataclass(frozen=True)
class IndicatorConfig:
    timeframe_minutes: int = 5
    history_limit: int = 720
    ma_fast: int = 5
    ma_slow: int = 20
    rsi_period: int = 14
    bollinger_period: int = 20
    bollinger_std: float = 2.0


@dataclass(frozen=True)
class HistoryConfig:
    enabled: bool = True
    lookback_days: int = 60
    timeframe: str = "15m"
    provider: str = "free"
    refresh_hours: int = 6
    allow_proxy_fallback: bool = True


@dataclass(frozen=True)
class NewsConfig:
    query: str
    max_records: int
    lookback_hours: int
    keywords: dict[str, list[str]]


@dataclass(frozen=True)
class MonitorConfig:
    refresh_seconds: int
    database_path: Path
    symbols: list[SymbolConfig]
    alerts: AlertConfig
    indicators: IndicatorConfig
    history: HistoryConfig
    news: NewsConfig


def load_config(path: Path) -> MonitorConfig:
    raw = json.loads(path.read_text(encoding="utf-8"))
    return MonitorConfig(
        refresh_seconds=int(raw.get("refresh_seconds", 60)),
        database_path=Path(raw.get("database_path", "data/metals_monitor/metals_monitor.sqlite3")),
        symbols=[SymbolConfig(**item) for item in raw["symbols"]],
        alerts=AlertConfig(**raw["alerts"]),
        indicators=IndicatorConfig(**raw.get("indicators", {})),
        history=HistoryConfig(**raw.get("history", {})),
        news=NewsConfig(**raw["news"]),
    )
