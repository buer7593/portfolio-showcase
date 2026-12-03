from __future__ import annotations

from src.metals_monitor.market_data import Quote


def gold_silver_ratio(quotes: list[Quote]) -> float | None:
    prices = {quote.symbol: quote.price for quote in quotes}
    gold = prices.get("XAUUSD")
    silver = prices.get("XAGUSD")
    if not gold or not silver:
        return None
    return gold / silver


def quote_snapshot(quotes: list[Quote]) -> dict[str, float]:
    return {quote.symbol: quote.price for quote in quotes}
