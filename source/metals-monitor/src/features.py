from __future__ import annotations

import numpy as np
import pandas as pd


FEATURE_COLUMNS = [
    "return_1d",
    "return_5d",
    "return_20d",
    "return_60d",
    "reversal_5d",
    "volatility_20d",
    "volatility_60d",
    "ma_gap_5d",
    "ma_gap_20d",
    "volume_ratio_20d",
    "amount_log",
    "intraday_range",
]


def build_features(bars: pd.DataFrame, min_history_days: int) -> pd.DataFrame:
    bars = bars.sort_values(["symbol", "date"]).copy()
    parts = []

    for _, group in bars.groupby("symbol", sort=False):
        g = group.copy()
        close = g["close"]
        volume = g["volume"]
        returns = close.pct_change()

        g["return_1d"] = returns
        g["return_5d"] = close.pct_change(5)
        g["return_20d"] = close.pct_change(20)
        g["return_60d"] = close.pct_change(60)
        g["reversal_5d"] = -g["return_5d"]
        g["volatility_20d"] = returns.rolling(20).std()
        g["volatility_60d"] = returns.rolling(60).std()
        g["ma_gap_5d"] = close / close.rolling(5).mean() - 1
        g["ma_gap_20d"] = close / close.rolling(20).mean() - 1
        g["volume_ratio_20d"] = volume / volume.rolling(20).mean() - 1
        g["amount_log"] = np.log1p(g["amount"])
        g["intraday_range"] = (g["high"] - g["low"]) / g["close"]
        g["history_days"] = np.arange(1, len(g) + 1)
        parts.append(g)

    features = pd.concat(parts, ignore_index=True)
    features = features[features["history_days"] >= min_history_days].copy()
    features = features.dropna(subset=FEATURE_COLUMNS)
    return features.drop(columns=["history_days"]).reset_index(drop=True)
