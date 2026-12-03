from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from src.metals_monitor.config import IndicatorConfig


@dataclass(frozen=True)
class TechnicalSnapshot:
    symbol: str
    close: float
    ma_fast: float | None
    ma_slow: float | None
    rsi: float | None
    macd: float | None
    macd_signal: float | None
    bollinger_upper: float | None
    bollinger_lower: float | None
    atr_pct: float | None
    trend: str


def build_ohlc(history: list[dict[str, object]], timeframe_minutes: int) -> pd.DataFrame:
    if not history:
        return pd.DataFrame(columns=["symbol", "datetime", "open", "high", "low", "close"])

    frame = pd.DataFrame(history).copy()
    frame["update_time"] = pd.to_datetime(frame["update_time"], utc=True)
    frame["price"] = frame["price"].astype(float)
    frames = []

    for symbol, group in frame.sort_values("update_time").groupby("symbol"):
        indexed = group.set_index("update_time")
        ohlc = indexed["price"].resample(f"{timeframe_minutes}min").ohlc().dropna()
        if ohlc.empty:
            continue
        ohlc["symbol"] = symbol
        ohlc = ohlc.reset_index().rename(columns={"update_time": "datetime"})
        frames.append(ohlc[["symbol", "datetime", "open", "high", "low", "close"]])

    if not frames:
        return pd.DataFrame(columns=["symbol", "datetime", "open", "high", "low", "close"])
    return pd.concat(frames, ignore_index=True)


def compute_technical_snapshots(history: list[dict[str, object]], config: IndicatorConfig) -> dict[str, TechnicalSnapshot]:
    ohlc = build_ohlc(history, config.timeframe_minutes)
    return compute_technical_snapshots_from_frame(ohlc, config)


def compute_technical_snapshots_from_ohlc(
    candles: list[dict[str, object]],
    config: IndicatorConfig,
) -> dict[str, TechnicalSnapshot]:
    if not candles:
        return {}
    ohlc = pd.DataFrame(candles).copy()
    ohlc["datetime"] = pd.to_datetime(ohlc["datetime"], utc=True)
    for column in ["open", "high", "low", "close"]:
        ohlc[column] = ohlc[column].astype(float)
    return compute_technical_snapshots_from_frame(ohlc, config)


def compute_technical_snapshots_from_frame(
    ohlc: pd.DataFrame,
    config: IndicatorConfig,
) -> dict[str, TechnicalSnapshot]:
    snapshots: dict[str, TechnicalSnapshot] = {}
    if ohlc.empty:
        return snapshots

    for symbol, group in ohlc.groupby("symbol"):
        g = group.sort_values("datetime").copy()
        close = g["close"].astype(float)
        high = g["high"].astype(float)
        low = g["low"].astype(float)
        latest_close = float(close.iloc[-1])
        ma_fast = _last(close.rolling(config.ma_fast).mean())
        ma_slow = _last(close.rolling(config.ma_slow).mean())
        rsi = _last(_rsi(close, config.rsi_period))
        macd, macd_signal = _macd(close)
        upper, lower = _bollinger(close, config.bollinger_period, config.bollinger_std)
        atr_pct = _last(((high - low) / close * 100).rolling(config.ma_fast).mean())
        trend = _trend_label(latest_close, ma_fast, ma_slow, rsi)
        snapshots[symbol] = TechnicalSnapshot(
            symbol=symbol,
            close=latest_close,
            ma_fast=ma_fast,
            ma_slow=ma_slow,
            rsi=rsi,
            macd=_last(macd),
            macd_signal=_last(macd_signal),
            bollinger_upper=_last(upper),
            bollinger_lower=_last(lower),
            atr_pct=atr_pct,
            trend=trend,
        )
    return snapshots


def _rsi(close: pd.Series, period: int) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0).rolling(period).mean()
    loss = (-delta.clip(upper=0)).rolling(period).mean()
    rs = gain / loss.replace(0, pd.NA)
    return 100 - (100 / (1 + rs))


def _macd(close: pd.Series) -> tuple[pd.Series, pd.Series]:
    fast = close.ewm(span=12, adjust=False).mean()
    slow = close.ewm(span=26, adjust=False).mean()
    macd = fast - slow
    signal = macd.ewm(span=9, adjust=False).mean()
    return macd, signal


def _bollinger(close: pd.Series, period: int, std_multiplier: float) -> tuple[pd.Series, pd.Series]:
    middle = close.rolling(period).mean()
    std = close.rolling(period).std()
    return middle + std * std_multiplier, middle - std * std_multiplier


def _trend_label(close: float, ma_fast: float | None, ma_slow: float | None, rsi: float | None) -> str:
    if ma_fast is None or ma_slow is None:
        return "\u6837\u672c\u4e0d\u8db3"
    if close > ma_fast > ma_slow:
        return "\u504f\u591a"
    if close < ma_fast < ma_slow:
        return "\u504f\u7a7a"
    if rsi is not None and rsi >= 70:
        return "\u8d85\u4e70"
    if rsi is not None and rsi <= 30:
        return "\u8d85\u5356"
    return "\u9707\u8361"


def _last(series: pd.Series) -> float | None:
    valid = series.dropna()
    if valid.empty:
        return None
    return float(valid.iloc[-1])
