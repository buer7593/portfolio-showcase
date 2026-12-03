from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import plotly.graph_objects as go
import streamlit as st
import streamlit.components.v1 as components

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.metals_monitor.alerts import build_alerts
from src.metals_monitor.backfill import BackfillSummary, ensure_history_backfilled
from src.metals_monitor.config import load_config
from src.metals_monitor.indicators import gold_silver_ratio
from src.metals_monitor.market_data import fetch_quotes
from src.metals_monitor.news import fetch_hotspots, summarize_hotspots
from src.metals_monitor.storage import (
    load_alert_history,
    load_ohlc_history,
    load_quote_history,
    save_alerts,
    save_news,
    save_quotes,
    upsert_latest_quote_as_candle,
)
from src.metals_monitor.technicals import (
    TechnicalSnapshot,
    compute_technical_snapshots,
    compute_technical_snapshots_from_ohlc,
)


CONFIG_PATH = ROOT / "configs" / "metals_monitor.json"


def main() -> None:
    st.set_page_config(page_title="\u91d1\u94f6\u5b9e\u65f6\u76d1\u63a7", page_icon="XAU", layout="wide")
    config = load_config(CONFIG_PATH)
    _apply_theme()
    _enable_auto_refresh(config.refresh_seconds)
    runtime_alerts = _sidebar_controls(config.alerts)

    _render_header(config.refresh_seconds)

    backfill = _ensure_history(config.refresh_seconds)
    quotes, news_items = _load_live_data(config.refresh_seconds)
    ratio = gold_silver_ratio(quotes)

    save_quotes(config.database_path, quotes)
    for quote in quotes:
        upsert_latest_quote_as_candle(config.database_path, quote, config.history.timeframe)
    save_news(config.database_path, news_items)

    ohlc_history = load_ohlc_history(config.database_path, config.history.timeframe, limit=config.indicators.history_limit)
    quote_history = load_quote_history(config.database_path, limit=config.indicators.history_limit)
    technicals = compute_technical_snapshots_from_ohlc(ohlc_history, config.indicators)
    if not technicals:
        technicals = compute_technical_snapshots(quote_history, config.indicators)
    alerts = build_alerts(quotes, ratio, news_items, runtime_alerts, technicals)
    save_alerts(config.database_path, alerts)

    _render_data_status(backfill, ohlc_history)
    _render_price_cards(quotes, ratio)
    left, right = st.columns([2, 1])
    with left:
        _render_signal_explainer(technicals, alerts)
        _render_chart(config.database_path, config.history.timeframe)
        _render_hotspots(news_items)
    with right:
        _render_alerts(alerts)
        _render_technical_panel(technicals)
        _render_hotspot_summary(news_items)
        _render_alert_history(config.database_path)


@st.cache_data(ttl=30)
def _load_live_data(refresh_seconds: int):
    config = load_config(CONFIG_PATH)
    quotes = fetch_quotes(config.symbols)
    news_items = fetch_hotspots(config.news)
    return quotes, news_items


@st.cache_data(ttl=21600)
def _ensure_history(refresh_seconds: int) -> BackfillSummary:
    config = load_config(CONFIG_PATH)
    return ensure_history_backfilled(config.database_path, config.symbols, config.history)


def _enable_auto_refresh(refresh_seconds: int) -> None:
    milliseconds = max(5, int(refresh_seconds)) * 1000
    components.html(
        f"""
        <script>
          window.setTimeout(function () {{
            window.parent.location.reload();
          }}, {milliseconds});
        </script>
        """,
        height=0,
    )


def _sidebar_controls(config):
    st.sidebar.markdown("### V1 \u9884\u8b66\u53c2\u6570")
    if st.sidebar.button("\u7acb\u5373\u5237\u65b0 / \u6e05\u7f13\u5b58"):
        st.cache_data.clear()
    return type(config)(
        price_move_pct=st.sidebar.slider("\u4ef7\u683c\u6ce2\u52a8\u9608\u503c %", 0.1, 5.0, float(config.price_move_pct), 0.1),
        gold_silver_ratio_high=st.sidebar.slider("\u91d1\u94f6\u6bd4\u504f\u9ad8", 70.0, 130.0, float(config.gold_silver_ratio_high), 1.0),
        gold_silver_ratio_low=st.sidebar.slider("\u91d1\u94f6\u6bd4\u504f\u4f4e", 40.0, 100.0, float(config.gold_silver_ratio_low), 1.0),
        hotspot_score=st.sidebar.slider("\u70ed\u70b9\u5347\u6e29\u9608\u503c", 2, 30, int(config.hotspot_score), 1),
        stale_minutes=config.stale_minutes,
        rsi_overbought=st.sidebar.slider("RSI \u8d85\u4e70", 55.0, 90.0, float(config.rsi_overbought), 1.0),
        rsi_oversold=st.sidebar.slider("RSI \u8d85\u5356", 10.0, 45.0, float(config.rsi_oversold), 1.0),
        bollinger_band_pct=config.bollinger_band_pct,
        volatility_pct=st.sidebar.slider("\u6ce2\u52a8\u653e\u5927\u9608\u503c %", 0.2, 5.0, float(config.volatility_pct), 0.1),
    )


def _apply_theme() -> None:
    st.markdown(
        """
        <style>
        :root {
          --canvas: #0b0e11;
          --panel: #1e2329;
          --panel-2: #151a20;
          --hairline: #2b3139;
          --hairline-strong: #3b424d;
          --ink: #eaecef;
          --muted: #929aa5;
          --subtle: #707a8a;
          --accent: #fcd535;
          --accent-2: #f0b90b;
          --gold: #fcd535;
          --silver: #cdd1d6;
          --danger: #f6465d;
          --success: #0ecb81;
        }
        .stApp {
          background:
            radial-gradient(circle at 18% 0%, rgba(252, 213, 53, 0.16), transparent 28%),
            radial-gradient(circle at 88% 6%, rgba(14, 203, 129, 0.10), transparent 22%),
            linear-gradient(180deg, #11151a 0%, var(--canvas) 48%, #07090c 100%);
          color: var(--ink);
        }
        .block-container {
          max-width: 1440px;
          padding-top: 28px;
          padding-bottom: 48px;
        }
        [data-testid="stHeader"], [data-testid="stToolbar"] {
          background: transparent;
        }
        [data-testid="stSidebar"] {
          background: #0b0e11;
          border-right: 1px solid var(--hairline);
        }
        [data-testid="stSidebar"] * {
          color: var(--ink);
        }
        [data-testid="stSidebar"] [data-testid="stMarkdownContainer"] p,
        [data-testid="stSidebar"] label {
          color: #cdd1d6;
        }
        [data-testid="stSidebar"] h1,
        [data-testid="stSidebar"] h2,
        [data-testid="stSidebar"] h3 {
          color: var(--accent);
        }
        h1, h2, h3, p, span, div {
          letter-spacing: 0;
        }
        .terminal-shell {
          border: 1px solid var(--hairline);
          background: linear-gradient(180deg, rgba(30, 35, 41, 0.96), rgba(13, 17, 22, 0.98));
          border-radius: 8px;
          padding: 18px 20px;
          box-shadow: 0 24px 80px rgba(0, 0, 0, 0.40);
        }
        .topbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 18px;
          border-bottom: 1px solid var(--hairline);
          padding-bottom: 16px;
          margin-bottom: 18px;
        }
        .brand-kicker {
          color: var(--accent);
          font: 500 12px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace;
          text-transform: uppercase;
        }
        .brand-title {
          color: var(--ink);
          font-size: 30px;
          font-weight: 650;
          line-height: 1.1;
          margin: 5px 0 0;
        }
        .status-pill {
          border: 1px solid var(--hairline-strong);
          background: rgba(30, 35, 41, 0.86);
          border-radius: 999px;
          color: #d0d6e0;
          padding: 7px 12px;
          font-size: 12px;
          white-space: nowrap;
        }
        .quote-card {
          min-height: 148px;
          border: 1px solid var(--hairline);
          background: linear-gradient(180deg, rgba(30, 35, 41, 0.98), rgba(18, 23, 29, 0.98));
          border-radius: 8px;
          padding: 18px;
          position: relative;
          overflow: hidden;
        }
        .quote-card::after {
          content: "";
          position: absolute;
          inset: 0;
          background: linear-gradient(135deg, rgba(252, 213, 53, 0.12), transparent 44%);
          pointer-events: none;
        }
        .quote-card:hover {
          border-color: rgba(252, 213, 53, 0.42);
        }
        .quote-label {
          color: var(--muted);
          font-size: 13px;
          margin-bottom: 12px;
          position: relative;
          z-index: 1;
        }
        .quote-value {
          color: #ffffff;
          font: 650 32px/1.1 ui-monospace, SFMono-Regular, Consolas, monospace;
          position: relative;
          z-index: 1;
        }
        .quote-delta {
          margin-top: 12px;
          color: var(--success);
          font: 500 13px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace;
          position: relative;
          z-index: 1;
        }
        .quote-delta.down { color: var(--danger); }
        .quote-meta {
          color: var(--subtle);
          font-size: 12px;
          margin-top: 10px;
          position: relative;
          z-index: 1;
        }
        .section-panel {
          border: 1px solid var(--hairline);
          background: rgba(18, 23, 29, 0.94);
          border-radius: 8px;
          padding: 16px 18px;
          margin-top: 14px;
        }
        .section-title {
          color: var(--accent);
          font-size: 15px;
          font-weight: 620;
          margin: 0 0 12px;
        }
        .news-item {
          border-top: 1px solid var(--hairline);
          padding: 12px 0;
        }
        .news-item:first-of-type { border-top: 0; }
        .news-title {
          color: var(--ink);
          font-size: 14px;
          font-weight: 560;
          text-decoration: none;
        }
        .news-meta {
          color: var(--muted);
          font-size: 12px;
          margin-top: 5px;
        }
        .alert-card {
          border: 1px solid rgba(246, 70, 93, 0.42);
          background: rgba(246, 70, 93, 0.10);
          border-radius: 8px;
          padding: 12px;
          margin-bottom: 10px;
        }
        .alert-card.info {
          border-color: rgba(252, 213, 53, 0.38);
          background: rgba(252, 213, 53, 0.10);
        }
        .alert-title {
          color: var(--ink);
          font-size: 13px;
          font-weight: 620;
        }
        .alert-msg {
          color: #d0d6e0;
          font-size: 12px;
          margin-top: 6px;
        }
        .stButton>button {
          border: 1px solid var(--hairline-strong);
          background: var(--accent);
          color: #181a20;
          border-radius: 8px;
          padding: 8px 14px;
          font-weight: 600;
        }
        .stButton>button:hover {
          border-color: var(--accent-2);
          color: #181a20;
          background: var(--accent-2);
        }
        [data-testid="stStatusWidget"] {
          color: var(--muted);
        }
        [data-testid="stDecoration"] {
          background-image: linear-gradient(90deg, var(--danger), var(--accent), var(--success));
        }
        .stSpinner > div {
          background: var(--panel) !important;
          color: var(--ink) !important;
          border: 1px solid var(--hairline);
          border-radius: 8px;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )


def _render_header(refresh_seconds: int) -> None:
    st.markdown(
        f"""
        <div class="terminal-shell">
          <div class="topbar">
            <div>
              <div class="brand-kicker">METALS EXCHANGE MONITOR</div>
              <div class="brand-title">\u91d1\u94f6\u5b9e\u65f6\u76d1\u63a7\u7ec8\u7aef</div>
            </div>
            <div class="status-pill">\u672c\u5730\u8fd0\u884c · \u5237\u65b0\u5468\u671f {refresh_seconds}s · \u7814\u7a76\u7528</div>
          </div>
        </div>
        """,
        unsafe_allow_html=True,
    )


def _render_price_cards(quotes, ratio) -> None:
    columns = st.columns(3)
    for column, quote in zip(columns[:2], quotes):
        direction_class = "down" if quote.change_pct < 0 else ""
        delta = f"{quote.change_pct:+.2f}%"
        column.markdown(
            f"""
            <div class="quote-card">
              <div class="quote-label">{quote.name} · {quote.symbol}</div>
              <div class="quote-value">{quote.price:,.3f}</div>
              <div class="quote-delta {direction_class}">{delta} · {quote.unit}</div>
              <div class="quote-meta">\u6765\u6e90 {quote.source} · {quote.update_time.astimezone().strftime('%H:%M:%S')}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    columns[2].markdown(
        f"""
        <div class="quote-card">
          <div class="quote-label">\u91d1\u94f6\u6bd4 · XAU/XAG</div>
          <div class="quote-value">{ratio:.2f}</div>
          <div class="quote-delta">Ratio Monitor</div>
          <div class="quote-meta">\u9ad8\u4f4e\u9608\u503c\u7531\u914d\u7f6e\u63a7\u5236</div>
        </div>
        """
        if ratio
        else """<div class="quote-card"><div class="quote-label">\u91d1\u94f6\u6bd4</div><div class="quote-value">\u65e0\u6570\u636e</div></div>""",
        unsafe_allow_html=True,
    )


def _render_data_status(backfill: BackfillSummary, ohlc_history: list[dict[str, object]]) -> None:
    status_label = {
        "ok": "\u5386\u53f2\u5df2\u8865\u9f50",
        "partial": "\u5386\u53f2\u90e8\u5206\u53ef\u7528",
        "failed": "\u5386\u53f2\u6e90\u5931\u8d25",
        "disabled": "\u5386\u53f2\u8865\u6570\u5173\u95ed",
    }.get(backfill.status, backfill.status)
    source_types = sorted({str(row.get("source_type", "")) for row in ohlc_history if row.get("source_type")})
    source_label = ", ".join(source_types) if source_types else "\u5b9e\u65f6\u5feb\u7167"
    st.markdown(
        f"""
        <div class="section-panel">
          <div class="section-title">\u6570\u636e\u72b6\u6001</div>
          <div class="news-meta">{status_label} · K\u7ebf {len(ohlc_history)} \u6761 · \u6765\u6e90 {source_label} · {backfill.message}</div>
        </div>
        """,
        unsafe_allow_html=True,
    )


def _render_chart(database_path: Path, timeframe: str) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">\u4ef7\u683c\u8f68\u8ff9</div>', unsafe_allow_html=True)
    history = load_ohlc_history(database_path, timeframe, limit=1200)
    if not history:
        quote_history = load_quote_history(database_path, limit=240)
        if not quote_history:
            st.info("\u6682\u65e0\u5386\u53f2\u8f68\u8ff9\uff0c\u81ea\u52a8\u5237\u65b0\u540e\u5f00\u59cb\u8bb0\u5f55\u3002")
            st.markdown("</div>", unsafe_allow_html=True)
            return
        frame = pd.DataFrame(quote_history)
        frame["datetime"] = pd.to_datetime(frame["update_time"])
        frame["close"] = frame["price"].astype(float)
        st.caption("\u5386\u53f2K\u7ebf\u6e90\u6682\u4e0d\u53ef\u7528\uff0c\u5f53\u524d\u56fe\u8868\u4f7f\u7528\u5b9e\u65f6\u5feb\u7167\u8f68\u8ff9\u3002")
    else:
        frame = pd.DataFrame(history)
        frame["datetime"] = pd.to_datetime(frame["datetime"])
    fig = go.Figure()
    colors = {"XAUUSD": "#fcd535", "XAGUSD": "#cdd1d6"}
    for symbol, group in frame.groupby("symbol"):
        fig.add_trace(
            go.Scatter(
                x=group["datetime"],
                y=group["close"],
                mode="lines+markers",
                name=symbol,
                line=dict(color=colors.get(symbol, "#f0b90b"), width=2),
                marker=dict(size=5),
            )
        )
    fig.update_layout(
        height=390,
        margin=dict(l=18, r=18, t=6, b=18),
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="#0f141a",
        font=dict(color="#d0d6e0"),
        legend=dict(orientation="h", y=1.08, x=0),
        xaxis=dict(gridcolor="#2b3139", zerolinecolor="#2b3139"),
        yaxis=dict(gridcolor="#2b3139", zerolinecolor="#2b3139"),
    )
    st.plotly_chart(fig, use_container_width=True)
    st.markdown("</div>", unsafe_allow_html=True)


def _render_signal_explainer(technicals: dict[str, TechnicalSnapshot], alerts) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">V1 \u4fe1\u53f7\u89e3\u91ca</div>', unsafe_allow_html=True)
    if not technicals and not alerts:
        st.info("\u6682\u65e0\u8db3\u591f\u5386\u53f2\u6837\u672c\u751f\u6210\u6280\u672f\u4fe1\u53f7\u3002")
        st.markdown("</div>", unsafe_allow_html=True)
        return
    for symbol, snapshot in technicals.items():
        st.markdown(
            f"""
            <div class="news-item">
              <div class="news-title">{symbol} · {snapshot.trend}</div>
              <div class="news-meta">MA\u5feb\u7ebf {fmt(snapshot.ma_fast)} · MA\u6162\u7ebf {fmt(snapshot.ma_slow)} · RSI {fmt(snapshot.rsi)} · MACD {fmt(snapshot.macd)}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    for alert in alerts[:4]:
        if alert.explanation:
            st.markdown(
                f"""
                <div class="news-item">
                  <div class="news-title">{alert.title} · {alert.bias}</div>
                  <div class="news-meta">{alert.explanation}</div>
                </div>
                """,
                unsafe_allow_html=True,
            )
    st.markdown("</div>", unsafe_allow_html=True)


def _render_hotspots(news_items) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">\u5b9e\u65f6\u70ed\u70b9</div>', unsafe_allow_html=True)
    if not news_items:
        st.info("\u6682\u65e0\u70ed\u70b9\u65b0\u95fb\uff0c\u53ef\u80fd\u662f\u7f51\u7edc\u6216\u65b0\u95fb\u6e90\u6682\u65f6\u4e0d\u53ef\u7528\u3002")
        st.markdown("</div>", unsafe_allow_html=True)
        return
    for item in news_items[:12]:
        st.markdown(
            f"""
            <div class="news-item">
              <a class="news-title" href="{item.url}" target="_blank">{item.title}</a>
              <div class="news-meta">{item.category} · \u70ed\u5ea6 {item.score} · {item.source} · {item.published_at.astimezone().strftime('%Y-%m-%d %H:%M')}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    st.markdown("</div>", unsafe_allow_html=True)


def _render_alerts(alerts) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">\u9884\u8b66\u96f7\u8fbe</div>', unsafe_allow_html=True)
    if not alerts:
        st.success("\u5f53\u524d\u6ca1\u6709\u89e6\u53d1\u9884\u8b66\u3002")
        st.markdown("</div>", unsafe_allow_html=True)
        return
    for alert in alerts:
        info_class = "info" if alert.level != "warning" else ""
        st.markdown(
            f"""
            <div class="alert-card {info_class}">
              <div class="alert-title">{alert.title}</div>
              <div class="alert-msg">{alert.message}</div>
              <div class="alert-msg">{alert.bias} · {alert.category}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    st.markdown("</div>", unsafe_allow_html=True)


def _render_technical_panel(technicals: dict[str, TechnicalSnapshot]) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">\u6280\u672f\u6307\u6807</div>', unsafe_allow_html=True)
    if not technicals:
        st.info("\u5386\u53f2\u6837\u672c\u4e0d\u8db3\uff0c\u7ee7\u7eed\u8fd0\u884c\u540e\u4f1a\u81ea\u52a8\u751f\u6210\u3002")
        st.markdown("</div>", unsafe_allow_html=True)
        return
    for symbol, snapshot in technicals.items():
        st.markdown(
            f"""
            <div class="alert-card info">
              <div class="alert-title">{symbol} · {snapshot.trend}</div>
              <div class="alert-msg">RSI {fmt(snapshot.rsi)} · ATR% {fmt(snapshot.atr_pct)} · \u4e0a\u8f68 {fmt(snapshot.bollinger_upper)} · \u4e0b\u8f68 {fmt(snapshot.bollinger_lower)}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    st.markdown("</div>", unsafe_allow_html=True)


def _render_hotspot_summary(news_items) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">\u70ed\u70b9\u5206\u5e03</div>', unsafe_allow_html=True)
    summary = summarize_hotspots(news_items)
    if not summary:
        st.info("\u6682\u65e0\u70ed\u70b9\u5206\u5e03\u3002")
        st.markdown("</div>", unsafe_allow_html=True)
        return
    frame = pd.DataFrame([{"topic": key, "score": value} for key, value in summary.items()])
    st.bar_chart(frame, x="topic", y="score")
    st.markdown("</div>", unsafe_allow_html=True)


def _render_alert_history(database_path: Path) -> None:
    st.markdown('<div class="section-panel"><div class="section-title">\u9884\u8b66\u5386\u53f2</div>', unsafe_allow_html=True)
    rows = load_alert_history(database_path, limit=8)
    if not rows:
        st.info("\u6682\u65e0\u5386\u53f2\u9884\u8b66\u3002")
        st.markdown("</div>", unsafe_allow_html=True)
        return
    for row in rows:
        st.markdown(
            f"""
            <div class="news-item">
              <div class="news-title">{row.get('title', '')}</div>
              <div class="news-meta">{row.get('created_at', '')} · {row.get('bias', '')} · {row.get('category', '')}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    st.markdown("</div>", unsafe_allow_html=True)


def fmt(value: float | None) -> str:
    if value is None:
        return "--"
    return f"{value:.2f}"


if __name__ == "__main__":
    main()
