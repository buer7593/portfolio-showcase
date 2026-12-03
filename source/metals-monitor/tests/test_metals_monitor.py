import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.metals_monitor.alerts import build_alerts
from src.metals_monitor import backfill as backfill_module
from src.metals_monitor.backfill import ensure_history_backfilled
from src.metals_monitor.config import AlertConfig, load_config
from src.metals_monitor.history import BackfillResult, Candle, parse_yahoo_chart
from src.metals_monitor.indicators import gold_silver_ratio
from src.metals_monitor.market_data import Quote
from src.metals_monitor.news import NewsItem, score_title
from src.metals_monitor.storage import load_ohlc_history, load_quote_history, save_ohlc, save_quotes
from src.metals_monitor.technicals import build_ohlc, compute_technical_snapshots, compute_technical_snapshots_from_ohlc


class MetalsMonitorTests(unittest.TestCase):
    def test_load_config_reads_symbols_and_thresholds(self):
        config = load_config(ROOT / "configs" / "metals_monitor.json")

        self.assertEqual("XAUUSD", config.symbols[0].symbol)
        self.assertEqual("XAGUSD", config.symbols[1].symbol)
        self.assertGreater(config.alerts.gold_silver_ratio_high, config.alerts.gold_silver_ratio_low)
        self.assertTrue(config.history.enabled)
        self.assertEqual(60, config.history.lookback_days)
        self.assertEqual("15m", config.history.timeframe)

    def test_gold_silver_ratio_uses_latest_quote_prices(self):
        quotes = [
            Quote("XAUUSD", "gold", 3300.0, "USD/oz", 0.0, None, None, "test", datetime.now(timezone.utc)),
            Quote("XAGUSD", "silver", 33.0, "USD/oz", 0.0, None, None, "test", datetime.now(timezone.utc)),
        ]

        self.assertEqual(100.0, gold_silver_ratio(quotes))

    def test_score_title_detects_keyword_category(self):
        config = load_config(ROOT / "configs" / "metals_monitor.json")

        category, score = score_title("Gold rises as Fed rate cut bets pressure dollar", config.news.keywords)

        self.assertEqual("\u7f8e\u8054\u50a8/\u5229\u7387", category)
        self.assertGreaterEqual(score, 4)

    def test_build_alerts_flags_ratio_and_hotspot(self):
        quotes = [
            Quote("XAUUSD", "gold", 3300.0, "USD/oz", 0.8, None, None, "test", datetime.now(timezone.utc)),
            Quote("XAGUSD", "silver", 30.0, "USD/oz", 0.0, None, None, "test", datetime.now(timezone.utc)),
        ]
        news = [
            NewsItem("Gold and Fed rate headlines", "https://example.com/a", "example", datetime.now(timezone.utc), "Fed", 5),
            NewsItem("Silver demand news", "https://example.com/b", "example", datetime.now(timezone.utc), "Fed", 5),
        ]
        alerts = build_alerts(
            quotes,
            ratio=110.0,
            news_items=news,
            config=AlertConfig(0.6, 95.0, 70.0, 8, 10),
        )

        self.assertGreaterEqual(len(alerts), 3)

    def test_storage_round_trip_quote_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "monitor.sqlite3"
            quote = Quote("XAUUSD", "gold", 3300.0, "USD/oz", 0.1, 3299.0, 3301.0, "test", datetime.now(timezone.utc))

            save_quotes(db_path, [quote])
            history = load_quote_history(db_path)

        self.assertEqual(1, len(history))
        self.assertEqual("XAUUSD", history[0]["symbol"])
        self.assertEqual(3300.0, history[0]["price"])

    def test_technical_snapshots_compute_trend_indicators(self):
        config = load_config(ROOT / "configs" / "metals_monitor.json")
        history = []
        for i in range(140):
            history.append(
                {
                    "symbol": "XAUUSD",
                    "name": "gold",
                    "price": 100.0 + i,
                    "unit": "USD/oz",
                    "change_pct": 0.1,
                    "source": "test",
                    "update_time": f"2026-06-06T{i // 60:02d}:{i % 60:02d}:00+00:00",
                }
            )

        ohlc = build_ohlc(history, timeframe_minutes=5)
        snapshots = compute_technical_snapshots(history, config.indicators)

        self.assertFalse(ohlc.empty)
        self.assertIn("XAUUSD", snapshots)
        self.assertEqual("\u504f\u591a", snapshots["XAUUSD"].trend)
        self.assertIsNotNone(snapshots["XAUUSD"].ma_fast)

    def test_parse_yahoo_chart_converts_response_to_candles(self):
        payload = {
            "chart": {
                "result": [
                    {
                        "timestamp": [1_800_000_000, 1_800_000_900],
                        "indicators": {
                            "quote": [
                                {
                                    "open": [3300.0, 3301.0],
                                    "high": [3302.0, 3303.0],
                                    "low": [3299.0, 3300.0],
                                    "close": [3301.0, 3302.0],
                                }
                            ]
                        },
                    }
                ],
                "error": None,
            }
        }

        candles = parse_yahoo_chart(payload, "XAUUSD", "15m", "yahoo:XAUUSD=X", "spot")

        self.assertEqual(2, len(candles))
        self.assertEqual("XAUUSD", candles[0].symbol)
        self.assertEqual("15m", candles[0].timeframe)
        self.assertEqual(3301.0, candles[0].close)
        self.assertEqual("spot", candles[0].source_type)

    def test_ohlc_storage_deduplicates_symbol_timeframe_datetime(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "monitor.sqlite3"
            candle = Candle(
                symbol="XAUUSD",
                timeframe="15m",
                datetime=datetime(2026, 6, 6, tzinfo=timezone.utc),
                open=3300.0,
                high=3310.0,
                low=3290.0,
                close=3305.0,
                source="test",
                source_type="spot",
            )

            save_ohlc(db_path, [candle])
            save_ohlc(db_path, [candle])
            rows = load_ohlc_history(db_path, "15m", limit=10)

        self.assertEqual(1, len(rows))
        self.assertEqual("XAUUSD", rows[0]["symbol"])
        self.assertEqual(3305.0, rows[0]["close"])

    def test_technical_snapshots_prefer_ohlc_history(self):
        config = load_config(ROOT / "configs" / "metals_monitor.json")
        candles = []
        start = datetime(2026, 6, 6, tzinfo=timezone.utc)
        for i in range(140):
            candles.append(
                {
                    "symbol": "XAGUSD",
                    "datetime": (start + timedelta(minutes=i * 15)).isoformat(),
                    "open": 30.0 + i,
                    "high": 30.5 + i,
                    "low": 29.5 + i,
                    "close": 30.2 + i,
                    "source": "test",
                    "source_type": "spot",
                }
            )

        snapshots = compute_technical_snapshots_from_ohlc(candles, config.indicators)

        self.assertIn("XAGUSD", snapshots)
        self.assertEqual("\u504f\u591a", snapshots["XAGUSD"].trend)

    def test_backfill_deduplicates_repeated_history_rows(self):
        config = load_config(ROOT / "configs" / "metals_monitor.json")
        candle = Candle(
            symbol="XAUUSD",
            timeframe="15m",
            datetime=datetime(2026, 6, 6, tzinfo=timezone.utc),
            open=3300.0,
            high=3310.0,
            low=3290.0,
            close=3305.0,
            source="test",
            source_type="spot",
        )
        original_fetch = backfill_module.fetch_historical_candle_rows

        def fake_fetch(symbol, history_config, timeout=0):
            return BackfillResult(symbol.symbol, "ok", "loaded", 1, "test", "spot"), [candle]

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "monitor.sqlite3"
            backfill_module.fetch_historical_candle_rows = fake_fetch
            try:
                ensure_history_backfilled(db_path, [config.symbols[0]], config.history)
                ensure_history_backfilled(db_path, [config.symbols[0]], config.history)
            finally:
                backfill_module.fetch_historical_candle_rows = original_fetch
            rows = load_ohlc_history(db_path, "15m", limit=10)

        self.assertEqual(1, len(rows))
        self.assertEqual("spot", rows[0]["source_type"])

    def test_backfill_failure_returns_status_without_writing_rows(self):
        config = load_config(ROOT / "configs" / "metals_monitor.json")
        original_fetch = backfill_module.fetch_historical_candle_rows

        def fake_fetch(symbol, history_config, timeout=0):
            return BackfillResult(symbol.symbol, "failed", "source unavailable", 0), []

        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "monitor.sqlite3"
            backfill_module.fetch_historical_candle_rows = fake_fetch
            try:
                summary = ensure_history_backfilled(db_path, [config.symbols[0]], config.history)
            finally:
                backfill_module.fetch_historical_candle_rows = original_fetch
            rows = load_ohlc_history(db_path, "15m", limit=10)

        self.assertEqual("failed", summary.status)
        self.assertEqual([], rows)


if __name__ == "__main__":
    unittest.main()
