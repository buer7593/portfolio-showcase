from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from src.metals_monitor.config import AlertConfig
from src.metals_monitor.market_data import Quote
from src.metals_monitor.news import NewsItem, summarize_hotspots
from src.metals_monitor.technicals import TechnicalSnapshot


@dataclass(frozen=True)
class Alert:
    level: str
    title: str
    message: str
    created_at: datetime
    category: str = "market"
    symbol: str | None = None
    bias: str = "\u98ce\u9669"
    explanation: str = ""


def build_alerts(
    quotes: list[Quote],
    ratio: float | None,
    news_items: list[NewsItem],
    config: AlertConfig,
    technicals: dict[str, TechnicalSnapshot] | None = None,
) -> list[Alert]:
    alerts: list[Alert] = []
    now = datetime.now(timezone.utc)
    alerts.extend(_price_alerts(quotes, config, now))
    alerts.extend(_ratio_alerts(ratio, config, now))
    alerts.extend(_hotspot_alerts(news_items, config, now))
    alerts.extend(_technical_alerts(technicals or {}, config, now))
    return alerts


def _price_alerts(quotes: list[Quote], config: AlertConfig, now: datetime) -> list[Alert]:
    alerts: list[Alert] = []
    for quote in quotes:
        if abs(quote.change_pct) >= config.price_move_pct:
            direction = "\u4e0a\u6da8" if quote.change_pct > 0 else "\u4e0b\u8dcc"
            alerts.append(
                Alert(
                    level="warning",
                    title=f"{quote.name}\u5feb\u901f{direction}",
                    message=f"{quote.symbol} \u5f53\u524d\u6da8\u8dcc\u5e45 {quote.change_pct:.2f}%, \u8d85\u8fc7\u9608\u503c {config.price_move_pct:.2f}%.",
                    created_at=now,
                    category="price",
                    symbol=quote.symbol,
                    bias="\u504f\u591a" if quote.change_pct > 0 else "\u504f\u7a7a",
                    explanation=f"\u77ed\u7ebf\u4ef7\u683c\u6ce2\u52a8\u8d85\u8fc7\u9608\u503c, \u9700\u8981\u7ed3\u5408\u65b0\u95fb\u70ed\u70b9\u548c\u6280\u672f\u4f4d\u7f6e\u5224\u65ad\u662f\u5426\u5ef6\u7eed.",
                )
            )
        if quote.is_fallback:
            alerts.append(
                Alert(
                    level="info",
                    title=f"{quote.name}\u4f7f\u7528\u5907\u7528\u62a5\u4ef7",
                    message=f"{quote.symbol} \u5b9e\u65f6\u62a5\u4ef7\u6e90\u6682\u4e0d\u53ef\u7528, \u5f53\u524d\u663e\u793a\u672c\u5730\u5907\u7528\u4ef7\u683c.",
                    created_at=now,
                    category="data",
                    symbol=quote.symbol,
                    bias="\u98ce\u9669",
                    explanation="\u6570\u636e\u6e90\u5931\u6548\u65f6\u4ef7\u683c\u4e0d\u53ef\u7528\u4e8e\u5b9e\u76d8\u51b3\u7b56, \u8bf7\u4f18\u5148\u786e\u8ba4\u884c\u60c5\u6e90.",
                )
            )
    return alerts


def _ratio_alerts(ratio: float | None, config: AlertConfig, now: datetime) -> list[Alert]:
    if ratio is None:
        return []
    if ratio >= config.gold_silver_ratio_high:
        return [
            Alert(
                level="warning",
                title="\u91d1\u94f6\u6bd4\u504f\u9ad8",
                message=f"\u5f53\u524d\u91d1\u94f6\u6bd4 {ratio:.2f}, \u9ad8\u4e8e\u9608\u503c {config.gold_silver_ratio_high:.2f}.",
                created_at=now,
                category="ratio",
                bias="\u767d\u94f6\u76f8\u5bf9\u504f\u5f31",
                explanation="\u91d1\u94f6\u6bd4\u504f\u9ad8\u5e38\u8868\u793a\u9ec4\u91d1\u76f8\u5bf9\u767d\u94f6\u66f4\u5f3a, \u4e5f\u53ef\u80fd\u53cd\u6620\u907f\u9669\u60c5\u7eea\u6216\u767d\u94f6\u9700\u6c42\u8d70\u5f31.",
            )
        ]
    if ratio <= config.gold_silver_ratio_low:
        return [
            Alert(
                level="warning",
                title="\u91d1\u94f6\u6bd4\u504f\u4f4e",
                message=f"\u5f53\u524d\u91d1\u94f6\u6bd4 {ratio:.2f}, \u4f4e\u4e8e\u9608\u503c {config.gold_silver_ratio_low:.2f}.",
                created_at=now,
                category="ratio",
                bias="\u767d\u94f6\u76f8\u5bf9\u504f\u5f3a",
                explanation="\u91d1\u94f6\u6bd4\u504f\u4f4e\u8868\u793a\u767d\u94f6\u76f8\u5bf9\u9ec4\u91d1\u66f4\u5f3a, \u9700\u5173\u6ce8\u5de5\u4e1a\u9700\u6c42\u548c\u98ce\u9669\u504f\u597d\u53d8\u5316.",
            )
        ]
    return []


def _hotspot_alerts(news_items: list[NewsItem], config: AlertConfig, now: datetime) -> list[Alert]:
    alerts: list[Alert] = []
    for category, score in summarize_hotspots(news_items).items():
        if score >= config.hotspot_score:
            alerts.append(
                Alert(
                    level="warning",
                    title=f"{category}\u70ed\u70b9\u5347\u6e29",
                    message=f"\u8fc7\u53bb\u65b0\u95fb\u4e2d\u8be5\u4e3b\u9898\u7d2f\u8ba1\u70ed\u5ea6 {score}, \u8fbe\u5230\u9608\u503c {config.hotspot_score}.",
                    created_at=now,
                    category="hotspot",
                    bias="\u4e8b\u4ef6\u9a71\u52a8",
                    explanation=f"{category} \u76f8\u5173\u65b0\u95fb\u5bc6\u96c6\u51fa\u73b0, \u53ef\u80fd\u653e\u5927\u91d1\u94f6\u77ed\u7ebf\u6ce2\u52a8.",
                )
            )
    return alerts


def _technical_alerts(
    snapshots: dict[str, TechnicalSnapshot],
    config: AlertConfig,
    now: datetime,
) -> list[Alert]:
    alerts: list[Alert] = []
    for symbol, snapshot in snapshots.items():
        if snapshot.rsi is not None and snapshot.rsi >= config.rsi_overbought:
            alerts.append(
                Alert(
                    level="warning",
                    title=f"{symbol} RSI\u8d85\u4e70",
                    message=f"RSI {snapshot.rsi:.1f}, \u9ad8\u4e8e {config.rsi_overbought:.1f}.",
                    created_at=now,
                    category="technical",
                    symbol=symbol,
                    bias="\u8ffd\u9ad8\u98ce\u9669",
                    explanation="\u8d85\u4e70\u4e0d\u7b49\u4e8e\u7acb\u5373\u4e0b\u8dcc, \u4f46\u8868\u793a\u77ed\u7ebf\u4e70\u76d8\u62e5\u6324, \u5e94\u8b66\u60d5\u56de\u64a4.",
                )
            )
        if snapshot.rsi is not None and snapshot.rsi <= config.rsi_oversold:
            alerts.append(
                Alert(
                    level="warning",
                    title=f"{symbol} RSI\u8d85\u5356",
                    message=f"RSI {snapshot.rsi:.1f}, \u4f4e\u4e8e {config.rsi_oversold:.1f}.",
                    created_at=now,
                    category="technical",
                    symbol=symbol,
                    bias="\u53cd\u5f39\u89c2\u5bdf",
                    explanation="\u8d85\u5356\u8868\u793a\u77ed\u7ebf\u629b\u538b\u8f83\u96c6\u4e2d, \u53ef\u5173\u6ce8\u662f\u5426\u51fa\u73b0\u4fee\u590d\u6027\u53cd\u5f39.",
                )
            )
        if snapshot.ma_fast is not None and snapshot.ma_slow is not None:
            if snapshot.close > snapshot.ma_fast > snapshot.ma_slow:
                alerts.append(
                    Alert(
                        level="info",
                        title=f"{symbol}\u5747\u7ebf\u504f\u591a",
                        message=f"\u6536\u76d8 {snapshot.close:.2f} > MA{snapshot.ma_fast:.2f} > MA{snapshot.ma_slow:.2f}.",
                        created_at=now,
                        category="technical",
                        symbol=symbol,
                        bias="\u504f\u591a",
                        explanation="\u5feb\u6162\u5747\u7ebf\u5448\u591a\u5934\u6392\u5217, \u8bf4\u660e\u5f53\u524d\u8d8b\u52bf\u5bf9\u591a\u5934\u66f4\u6709\u5229.",
                    )
                )
            if snapshot.close < snapshot.ma_fast < snapshot.ma_slow:
                alerts.append(
                    Alert(
                        level="info",
                        title=f"{symbol}\u5747\u7ebf\u504f\u7a7a",
                        message=f"\u6536\u76d8 {snapshot.close:.2f} < MA{snapshot.ma_fast:.2f} < MA{snapshot.ma_slow:.2f}.",
                        created_at=now,
                        category="technical",
                        symbol=symbol,
                        bias="\u504f\u7a7a",
                        explanation="\u5feb\u6162\u5747\u7ebf\u5448\u7a7a\u5934\u6392\u5217, \u8bf4\u660e\u5f53\u524d\u8d8b\u52bf\u5bf9\u7a7a\u5934\u66f4\u6709\u5229.",
                    )
                )
        if snapshot.atr_pct is not None and snapshot.atr_pct >= config.volatility_pct:
            alerts.append(
                Alert(
                    level="warning",
                    title=f"{symbol}\u6ce2\u52a8\u7387\u653e\u5927",
                    message=f"\u8fd1\u671f\u5e73\u5747\u632f\u5e45 {snapshot.atr_pct:.2f}%, \u9ad8\u4e8e {config.volatility_pct:.2f}%.",
                    created_at=now,
                    category="technical",
                    symbol=symbol,
                    bias="\u98ce\u9669",
                    explanation="\u6ce2\u52a8\u653e\u5927\u65f6\u6b62\u635f\u548c\u4ed3\u4f4d\u9700\u66f4\u4fdd\u5b88, \u907f\u514d\u88ab\u77ed\u7ebf\u626b\u635f.",
                )
            )
    return alerts
