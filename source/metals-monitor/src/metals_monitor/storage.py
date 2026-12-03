from __future__ import annotations

import sqlite3
from pathlib import Path

from src.metals_monitor.alerts import Alert
from src.metals_monitor.history import Candle
from src.metals_monitor.market_data import Quote
from src.metals_monitor.news import NewsItem


def init_db(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    try:
        statements = [
            """
            CREATE TABLE IF NOT EXISTS quotes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                name TEXT NOT NULL,
                price REAL NOT NULL,
                unit TEXT NOT NULL,
                change_pct REAL NOT NULL,
                bid REAL,
                ask REAL,
                source TEXT NOT NULL,
                update_time TEXT NOT NULL,
                is_fallback INTEGER NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS news (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                url TEXT NOT NULL,
                source TEXT NOT NULL,
                published_at TEXT NOT NULL,
                category TEXT NOT NULL,
                score INTEGER NOT NULL,
                UNIQUE(title, url)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                level TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL,
                category TEXT DEFAULT 'market',
                symbol TEXT,
                bias TEXT DEFAULT '',
                explanation TEXT DEFAULT ''
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS ohlc (
                symbol TEXT NOT NULL,
                timeframe TEXT NOT NULL,
                datetime TEXT NOT NULL,
                open REAL NOT NULL,
                high REAL NOT NULL,
                low REAL NOT NULL,
                close REAL NOT NULL,
                source TEXT NOT NULL,
                source_type TEXT NOT NULL,
                PRIMARY KEY (symbol, timeframe, datetime)
            )
            """,
        ]
        for statement in statements:
            conn.execute(statement)
        _ensure_alert_columns(conn)
        conn.commit()
    finally:
        conn.close()


def save_quotes(path: Path, quotes: list[Quote]) -> None:
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        conn.executemany(
            """
            INSERT INTO quotes
            (symbol, name, price, unit, change_pct, bid, ask, source, update_time, is_fallback)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    quote.symbol,
                    quote.name,
                    quote.price,
                    quote.unit,
                    quote.change_pct,
                    quote.bid,
                    quote.ask,
                    quote.source,
                    quote.update_time.isoformat(),
                    int(quote.is_fallback),
                )
                for quote in quotes
            ],
        )
        conn.commit()
    finally:
        conn.close()


def save_ohlc(path: Path, candles: list[Candle]) -> None:
    if not candles:
        return
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        conn.executemany(
            """
            INSERT OR REPLACE INTO ohlc
            (symbol, timeframe, datetime, open, high, low, close, source, source_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    candle.symbol,
                    candle.timeframe,
                    candle.datetime.isoformat(),
                    candle.open,
                    candle.high,
                    candle.low,
                    candle.close,
                    candle.source,
                    candle.source_type,
                )
                for candle in candles
            ],
        )
        conn.commit()
    finally:
        conn.close()


def save_news(path: Path, items: list[NewsItem]) -> None:
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        conn.executemany(
            """
            INSERT OR IGNORE INTO news
            (title, url, source, published_at, category, score)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            [(item.title, item.url, item.source, item.published_at.isoformat(), item.category, item.score) for item in items],
        )
        conn.commit()
    finally:
        conn.close()


def save_alerts(path: Path, alerts: list[Alert]) -> None:
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        conn.executemany(
            """
            INSERT INTO alerts (level, title, message, created_at, category, symbol, bias, explanation)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    alert.level,
                    alert.title,
                    alert.message,
                    alert.created_at.isoformat(),
                    alert.category,
                    alert.symbol,
                    alert.bias,
                    alert.explanation,
                )
                for alert in alerts
            ],
        )
        conn.commit()
    finally:
        conn.close()


def load_quote_history(path: Path, limit: int = 240) -> list[dict[str, object]]:
    if not path.exists():
        return []
    conn = sqlite3.connect(path)
    try:
        conn.row_factory = sqlite3.Row
        cursor = conn.execute(
            """
            SELECT symbol, name, price, unit, change_pct, source, update_time
            FROM quotes
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        )
        rows = cursor.fetchall()
        cursor.close()
        result = [dict(row) for row in reversed(rows)]
        return result
    finally:
        conn.close()


def load_ohlc_history(path: Path, timeframe: str, limit: int = 2000) -> list[dict[str, object]]:
    if not path.exists():
        return []
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        conn.row_factory = sqlite3.Row
        cursor = conn.execute(
            """
            SELECT symbol, timeframe, datetime, open, high, low, close, source, source_type
            FROM ohlc
            WHERE timeframe = ?
            ORDER BY datetime DESC
            LIMIT ?
            """,
            (timeframe, limit),
        )
        rows = cursor.fetchall()
        cursor.close()
        return [dict(row) for row in reversed(rows)]
    finally:
        conn.close()


def count_ohlc_for_symbol(path: Path, symbol: str, timeframe: str) -> int:
    if not path.exists():
        return 0
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        cursor = conn.execute(
            "SELECT COUNT(*) FROM ohlc WHERE symbol = ? AND timeframe = ?",
            (symbol, timeframe),
        )
        count = int(cursor.fetchone()[0])
        cursor.close()
        return count
    finally:
        conn.close()


def upsert_latest_quote_as_candle(path: Path, quote: Quote, timeframe: str) -> None:
    candle = Candle(
        symbol=quote.symbol,
        timeframe=timeframe,
        datetime=quote.update_time.replace(second=0, microsecond=0),
        open=quote.price,
        high=quote.price,
        low=quote.price,
        close=quote.price,
        source=quote.source,
        source_type="spot" if not quote.is_fallback else "fallback",
    )
    save_ohlc(path, [candle])


def load_alert_history(path: Path, limit: int = 100) -> list[dict[str, object]]:
    if not path.exists():
        return []
    init_db(path)
    conn = sqlite3.connect(path)
    try:
        conn.row_factory = sqlite3.Row
        cursor = conn.execute(
            """
            SELECT level, title, message, created_at, category, symbol, bias, explanation
            FROM alerts
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        )
        rows = cursor.fetchall()
        cursor.close()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def _ensure_alert_columns(conn: sqlite3.Connection) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(alerts)").fetchall()}
    migrations = {
        "category": "ALTER TABLE alerts ADD COLUMN category TEXT DEFAULT 'market'",
        "symbol": "ALTER TABLE alerts ADD COLUMN symbol TEXT",
        "bias": "ALTER TABLE alerts ADD COLUMN bias TEXT DEFAULT ''",
        "explanation": "ALTER TABLE alerts ADD COLUMN explanation TEXT DEFAULT ''",
    }
    for column, statement in migrations.items():
        if column not in columns:
            conn.execute(statement)
