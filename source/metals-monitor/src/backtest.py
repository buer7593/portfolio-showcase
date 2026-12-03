from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from src.date_utils import resolve_date, resolve_market_date


@dataclass(frozen=True)
class BacktestConfig:
    start_date: str
    end_date: str
    initial_cash: float
    rebalance_days: int
    top_n: int
    commission_rate: float
    slippage_rate: float


def run_backtest(predictions: pd.DataFrame, bars: pd.DataFrame, config: BacktestConfig) -> tuple[pd.DataFrame, pd.DataFrame]:
    price_table = bars.pivot(index="date", columns="symbol", values="close").sort_index()
    score_table = predictions.pivot(index="date", columns="symbol", values="score").sort_index()
    dates = price_table.loc[resolve_date(config.start_date) : resolve_market_date(config.end_date)].index
    if len(dates) < 2:
        raise ValueError("Backtest date range has too few trading days.")

    equity = float(config.initial_cash)
    holdings: dict[str, float] = {}
    equity_rows = []
    trade_rows = []
    cost_rate = config.commission_rate + config.slippage_rate

    for i, date in enumerate(dates):
        prices = price_table.loc[date].dropna()
        portfolio_value = sum(shares * prices.get(symbol, 0.0) for symbol, shares in holdings.items())
        if holdings:
            equity = portfolio_value

        equity_rows.append({"date": date, "equity": equity})

        should_rebalance = i % config.rebalance_days == 0 and date in score_table.index
        if should_rebalance:
            scores = score_table.loc[date].dropna().sort_values(ascending=False)
            selected = [symbol for symbol in scores.index if symbol in prices.index][: config.top_n]
            if selected:
                turnover_value = equity
                equity -= turnover_value * cost_rate
                target_value = equity / len(selected)
                holdings = {symbol: target_value / prices[symbol] for symbol in selected}
                trade_rows.append(
                    {
                        "date": date,
                        "symbols": ",".join(selected),
                        "position_count": len(selected),
                        "equity_after_cost": equity,
                        "cost": turnover_value * cost_rate,
                    }
                )

    return pd.DataFrame(equity_rows), pd.DataFrame(trade_rows)
