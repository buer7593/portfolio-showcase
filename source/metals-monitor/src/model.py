from __future__ import annotations

from dataclasses import dataclass

import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import r2_score

from src.features import FEATURE_COLUMNS


@dataclass(frozen=True)
class ModelConfig:
    train_end: str
    valid_end: str
    random_state: int = 42


def train_and_predict(labeled: pd.DataFrame, config: ModelConfig) -> tuple[pd.DataFrame, dict[str, float | str]]:
    train_end = pd.Timestamp(config.train_end)
    valid_end = pd.Timestamp(config.valid_end)
    train = labeled[labeled["date"] <= train_end]
    valid = labeled[(labeled["date"] > train_end) & (labeled["date"] <= valid_end)]
    predict_base = labeled[labeled["date"] > train_end].copy()

    if train.empty or predict_base.empty:
        raise ValueError("Not enough data to train and score stocks. Check date ranges.")

    model, model_name = _make_model(config.random_state)
    model.fit(train[FEATURE_COLUMNS], train["label"])
    predict_base["score"] = model.predict(predict_base[FEATURE_COLUMNS])

    diagnostics: dict[str, float | str] = {"model": model_name}
    if not valid.empty:
        diagnostics["valid_r2"] = float(r2_score(valid["label"], model.predict(valid[FEATURE_COLUMNS])))
    return predict_base[["date", "symbol", "score", "label", "close"]], diagnostics


def _make_model(random_state: int):
    try:
        from lightgbm import LGBMRegressor

        return (
            LGBMRegressor(
                n_estimators=200,
                learning_rate=0.04,
                num_leaves=31,
                subsample=0.85,
                colsample_bytree=0.85,
                random_state=random_state,
                verbose=-1,
            ),
            "LightGBM",
        )
    except ImportError:
        return (
            RandomForestRegressor(
                n_estimators=120,
                max_depth=8,
                min_samples_leaf=5,
                random_state=random_state,
                n_jobs=-1,
            ),
            "RandomForestRegressor",
        )
