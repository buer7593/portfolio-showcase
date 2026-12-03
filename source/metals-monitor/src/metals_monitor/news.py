from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import quote_plus

import requests

from src.metals_monitor.config import NewsConfig


GENERAL_METALS = "\u7efc\u5408\u8d35\u91d1\u5c5e"


@dataclass(frozen=True)
class NewsItem:
    title: str
    url: str
    source: str
    published_at: datetime
    category: str
    score: int


def fetch_hotspots(config: NewsConfig, timeout: float = 8.0) -> list[NewsItem]:
    try:
        return _fetch_gdelt(config, timeout=timeout)
    except Exception:
        return []


def _fetch_gdelt(config: NewsConfig, timeout: float) -> list[NewsItem]:
    start = datetime.now(timezone.utc) - timedelta(hours=config.lookback_hours)
    start_date = start.strftime("%Y%m%d%H%M%S")
    query = quote_plus(config.query)
    url = (
        "https://api.gdeltproject.org/api/v2/doc/doc"
        f"?query={query}&mode=artlist&format=json&maxrecords={config.max_records}"
        f"&sort=hybridrel&startdatetime={start_date}"
    )
    response = requests.get(url, timeout=timeout)
    response.raise_for_status()
    articles = response.json().get("articles", [])
    return [_article_to_news_item(article, config.keywords) for article in articles if article.get("title")]


def _article_to_news_item(article: dict[str, object], keywords: dict[str, list[str]]) -> NewsItem:
    title = str(article.get("title", "")).strip()
    category, score = score_title(title, keywords)
    return NewsItem(
        title=title,
        url=str(article.get("url", "")),
        source=str(article.get("sourceCommonName", "GDELT")),
        published_at=_parse_gdelt_date(article.get("seendate")),
        category=category,
        score=score,
    )


def score_title(title: str, keywords: dict[str, list[str]]) -> tuple[str, int]:
    lowered = title.lower()
    best_category = GENERAL_METALS
    best_score = 1
    for category, terms in keywords.items():
        score = sum(2 for term in terms if term.lower() in lowered)
        if score > best_score:
            best_category = category
            best_score = score
    metal_bonus = 2 if any(term in lowered for term in ["gold", "silver", "xau", "xag"]) else 0
    return best_category, best_score + metal_bonus


def summarize_hotspots(items: list[NewsItem]) -> dict[str, int]:
    summary: dict[str, int] = {}
    for item in items:
        summary[item.category] = summary.get(item.category, 0) + item.score
    return dict(sorted(summary.items(), key=lambda pair: pair[1], reverse=True))


def _parse_gdelt_date(value: object) -> datetime:
    if not value:
        return datetime.now(timezone.utc)
    text = str(value)
    for fmt in ("%Y%m%dT%H%M%SZ", "%Y%m%d%H%M%S"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return datetime.now(timezone.utc)
