from __future__ import annotations

import pandas as pd


def filter_universe(bars: pd.DataFrame) -> pd.DataFrame:
    """Placeholder for future A-share-specific filters such as ST and suspensions."""
    return bars.sort_values(["date", "symbol"]).reset_index(drop=True)
