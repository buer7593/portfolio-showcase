from __future__ import annotations

import pandas as pd


def add_forward_return_label(features: pd.DataFrame, horizon_days: int) -> pd.DataFrame:
    frames = []
    for _, group in features.sort_values(["symbol", "date"]).groupby("symbol", sort=False):
        g = group.copy()
        g["label"] = g["close"].shift(-horizon_days) / g["close"] - 1
        frames.append(g)

    labeled = pd.concat(frames, ignore_index=True)
    return labeled.dropna(subset=["label"]).reset_index(drop=True)
