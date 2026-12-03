import sys
import types
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.data_loader import DataConfig, load_daily_bars


class DataLoaderTests(unittest.TestCase):
    def test_synthetic_loader_returns_standard_columns_and_cache(self):
        with TemporaryDirectory() as tmp:
            config = DataConfig(
                source="synthetic",
                start_date="2024-01-01",
                end_date="2024-03-31",
                n_stocks=3,
                seed=7,
            )

            bars = load_daily_bars(config, Path(tmp))
            cached = load_daily_bars(config, Path(tmp))

        self.assertEqual(
            ["date", "symbol", "open", "high", "low", "close", "volume", "amount"],
            list(bars.columns),
        )
        self.assertFalse(bars.empty)
        pd.testing.assert_frame_equal(bars, cached)

    def test_akshare_loader_requires_symbols(self):
        with TemporaryDirectory() as tmp:
            config = DataConfig(
                source="akshare",
                start_date="2024-01-01",
                end_date="2024-01-31",
            )

            with self.assertRaisesRegex(ValueError, "symbols"):
                load_daily_bars(config, Path(tmp))

    def test_akshare_loader_normalizes_chinese_columns_and_uses_cache(self):
        calls = []

        fake_akshare = types.SimpleNamespace()

        def stock_zh_a_hist(symbol, period, start_date, end_date, adjust):
            calls.append((symbol, period, start_date, end_date, adjust))
            return pd.DataFrame(
                {
                    "日期": ["2024-01-02"],
                    "开盘": [10.0],
                    "最高": [11.0],
                    "最低": [9.5],
                    "收盘": [10.5],
                    "成交量": [1000],
                    "成交额": [10500.0],
                }
            )

        fake_akshare.stock_zh_a_hist = stock_zh_a_hist
        previous = sys.modules.get("akshare")
        sys.modules["akshare"] = fake_akshare

        try:
            with TemporaryDirectory() as tmp:
                config = DataConfig(
                    source="akshare",
                    start_date="2024-01-01",
                    end_date="2024-01-31",
                    symbols=["000001"],
                    adjust="qfq",
                )

                bars = load_daily_bars(config, Path(tmp))
                cached = load_daily_bars(config, Path(tmp))
        finally:
            if previous is None:
                sys.modules.pop("akshare", None)
            else:
                sys.modules["akshare"] = previous

        self.assertEqual(
            [("000001", "daily", "20240101", "20240131", "qfq")],
            calls,
        )
        self.assertEqual("000001", bars.loc[0, "symbol"])
        self.assertEqual(pd.Timestamp("2024-01-02"), bars.loc[0, "date"])
        pd.testing.assert_frame_equal(bars, cached)


if __name__ == "__main__":
    unittest.main()
