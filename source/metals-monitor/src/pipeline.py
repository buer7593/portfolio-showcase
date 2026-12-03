from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from src.backtest import BacktestConfig, run_backtest
from src.data_loader import DataConfig, load_daily_bars
from src.features import build_features
from src.labels import add_forward_return_label
from src.metrics import summarize_performance
from src.model import ModelConfig, train_and_predict
from src.universe import filter_universe


@dataclass(frozen=True)
class PipelinePaths:
    config_path: Path
    raw_dir: Path
    processed_dir: Path
    reports_dir: Path


def run_pipeline(paths: PipelinePaths, log: Callable[[str], None] = print) -> dict[str, Any]:
    config = json.loads(paths.config_path.read_text(encoding="utf-8"))
    paths.raw_dir.mkdir(parents=True, exist_ok=True)
    paths.processed_dir.mkdir(parents=True, exist_ok=True)
    paths.reports_dir.mkdir(parents=True, exist_ok=True)

    log("正在准备日频行情数据")
    bars = filter_universe(load_daily_bars(DataConfig(**config["data"]), paths.raw_dir))

    log("正在计算多因子特征")
    features = build_features(bars, min_history_days=config["features"]["min_history_days"])
    labeled = add_forward_return_label(features, horizon_days=config["label"]["horizon_days"])
    features.to_csv(paths.processed_dir / "features.csv", index=False)

    log("正在训练机器学习模型")
    predictions, diagnostics = train_and_predict(labeled, ModelConfig(**config["model"]))
    predictions.to_csv(paths.processed_dir / "predictions.csv", index=False)

    log("正在执行回测")
    equity_curve, trades = run_backtest(predictions, bars, BacktestConfig(**config["backtest"]))
    equity_curve.to_csv(paths.reports_dir / "equity_curve.csv", index=False)
    trades.to_csv(paths.reports_dir / "trades.csv", index=False)

    log("正在保存绩效报告")
    metrics = summarize_performance(equity_curve)
    report = {**metrics, **diagnostics}
    (paths.reports_dir / "metrics.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return report
