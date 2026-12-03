from __future__ import annotations

import math

import pandas as pd


def summarize_performance(equity_curve: pd.DataFrame) -> dict[str, float]:
    equity = equity_curve["equity"].astype(float)
    returns = equity.pct_change().dropna()
    total_return = equity.iloc[-1] / equity.iloc[0] - 1
    annual_return = (1 + total_return) ** (252 / max(len(equity) - 1, 1)) - 1
    annual_volatility = returns.std() * math.sqrt(252) if not returns.empty else 0.0
    sharpe = annual_return / annual_volatility if annual_volatility else 0.0
    drawdown = equity / equity.cummax() - 1

    return {
        "initial_equity": float(equity.iloc[0]),
        "final_equity": float(equity.iloc[-1]),
        "total_return": float(total_return),
        "annual_return": float(annual_return),
        "annual_volatility": float(annual_volatility),
        "sharpe": float(sharpe),
        "max_drawdown": float(drawdown.min()),
    }
