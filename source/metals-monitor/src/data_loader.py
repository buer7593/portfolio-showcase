from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from src.date_utils import resolve_date, resolve_market_date


STANDARD_COLUMNS = ["date", "symbol", "open", "high", "low", "close", "volume", "amount"]


@dataclass(frozen=True)
class DataConfig:
    source: str
    start_date: str
    end_date: str
    n_stocks: int = 80
    seed: int = 42
    symbols: list[str] | None = None
    adjust: str = "qfq"


def load_daily_bars(config: DataConfig, raw_dir: Path) -> pd.DataFrame:
    if config.source == "synthetic":
        raw_dir.mkdir(parents=True, exist_ok=True)
        cache_path = raw_dir / "synthetic_daily_bars.csv"
        if cache_path.exists():
            cached = pd.read_csv(cache_path, parse_dates=["date"], dtype={"symbol": str})
            if _cache_matches_request(cached, config):
                return _filter_requested_range(cached, config)

        bars = _make_synthetic_daily_bars(config)
        bars.to_csv(cache_path, index=False)
        return bars

    if config.source == "akshare":
        return _load_akshare_daily_bars(config, raw_dir)

    raise ValueError(f"Unsupported data source: {config.source}")


def _make_synthetic_daily_bars(config: DataConfig) -> pd.DataFrame:
    rng = np.random.default_rng(config.seed)
    dates = pd.bdate_range(resolve_date(config.start_date), resolve_market_date(config.end_date))
    symbols = [f"S{i:04d}" for i in range(1, config.n_stocks + 1)]
    rows = []

    for symbol in symbols:
        drift = rng.normal(0.00015, 0.00025)
        volatility = rng.uniform(0.012, 0.028)
        returns = rng.normal(drift, volatility, len(dates))
        base_price = rng.uniform(8.0, 120.0)
        close = base_price * np.exp(np.cumsum(returns))
        open_ = close * (1 + rng.normal(0, 0.004, len(dates)))
        high = np.maximum(open_, close) * (1 + rng.uniform(0, 0.018, len(dates)))
        low = np.minimum(open_, close) * (1 - rng.uniform(0, 0.018, len(dates)))
        volume = rng.integers(500_000, 20_000_000, len(dates))
        amount = volume * close

        frame = pd.DataFrame(
            {
                "date": dates,
                "symbol": symbol,
                "open": open_,
                "high": high,
                "low": low,
                "close": close,
                "volume": volume,
                "amount": amount,
            }
        )
        rows.append(frame)

    bars = pd.concat(rows, ignore_index=True)
    return bars[STANDARD_COLUMNS].sort_values(["date", "symbol"]).reset_index(drop=True)


def _load_akshare_daily_bars(config: DataConfig, raw_dir: Path) -> pd.DataFrame:
    raw_dir.mkdir(parents=True, exist_ok=True)
    cache_path = raw_dir / "akshare_daily_bars.csv"
    if cache_path.exists():
        cached = pd.read_csv(cache_path, parse_dates=["date"], dtype={"symbol": str})
        if _cache_matches_request(cached, config):
            return _filter_requested_range(cached, config)

    if not config.symbols:
        raise ValueError("AkShare data source requires symbols in config.json")

    try:
        import akshare as ak
    except ImportError as exc:
        raise ImportError(
            "AkShare is not installed. Run: .venv\\Scripts\\python.exe -m pip install akshare"
        ) from exc

    start_date = resolve_date(config.start_date).replace("-", "")
    end_date = resolve_market_date(config.end_date).replace("-", "")
    frames = []

    for symbol in config.symbols:
        print(f"正在下载 A 股日频行情：{symbol}")
        df = ak.stock_zh_a_hist(
            symbol=symbol,
            period="daily",
            start_date=start_date,
            end_date=end_date,
            adjust=config.adjust,
        )

        if df.empty:
            print(f"警告：{symbol} 没有下载到数据")
            continue

        df = df.rename(
            columns={
                "日期": "date",
                "开盘": "open",
                "最高": "high",
                "最低": "low",
                "收盘": "close",
                "成交量": "volume",
                "成交额": "amount",
            }
        )
        missing = [column for column in STANDARD_COLUMNS if column != "symbol" and column not in df.columns]
        if missing:
            raise ValueError(f"AkShare data for {symbol} is missing columns: {missing}")

        normalized = df[["date", "open", "high", "low", "close", "volume", "amount"]].copy()
        normalized["date"] = pd.to_datetime(normalized["date"])
        normalized["symbol"] = symbol
        frames.append(normalized)

    if not frames:
        raise RuntimeError("AkShare did not download any daily bar data")

    bars = pd.concat(frames, ignore_index=True)
    bars = bars[STANDARD_COLUMNS].sort_values(["date", "symbol"]).reset_index(drop=True)
    bars.to_csv(cache_path, index=False)
    return bars


def _cache_matches_request(bars: pd.DataFrame, config: DataConfig) -> bool:
    if bars.empty:
        return False

    if config.source == "synthetic":
        start_date = pd.Timestamp(resolve_date(config.start_date))
        end_date = pd.Timestamp(resolve_market_date(config.end_date))
        if bars["date"].min() > start_date or bars["date"].max() < end_date:
            return False
        return bars["symbol"].nunique() == config.n_stocks

    requested_symbols = set(config.symbols or [])
    cached_symbols = set(bars["symbol"].astype(str).unique())
    if not requested_symbols.issubset(cached_symbols):
        return False

    start_date = pd.Timestamp(resolve_date(config.start_date))
    end_date = pd.Timestamp(resolve_market_date(config.end_date))
    return bars["date"].max() >= start_date and bars["date"].min() <= end_date


def _filter_requested_range(bars: pd.DataFrame, config: DataConfig) -> pd.DataFrame:
    start_date = resolve_date(config.start_date)
    end_date = resolve_market_date(config.end_date)
    requested = bars[(bars["date"] >= start_date) & (bars["date"] <= end_date)].copy()
    if config.source == "akshare" and config.symbols:
        requested = requested[requested["symbol"].astype(str).isin(config.symbols)].copy()
    return requested.sort_values(["date", "symbol"]).reset_index(drop=True)
