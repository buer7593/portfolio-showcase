from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.pipeline import PipelinePaths, run_pipeline


def main() -> int:
    base_dir = _runtime_base_dir()
    paths = PipelinePaths(
        config_path=base_dir / "configs" / "config.json",
        raw_dir=base_dir / "data" / "raw",
        processed_dir=base_dir / "data" / "processed",
        reports_dir=base_dir / "reports",
    )

    try:
        report = run_pipeline(paths)
    except Exception as exc:
        print(f"运行失败：{exc}")
        return 1

    print("")
    print("回测结果摘要")
    print(f"初始资金：{report['initial_equity']:,.2f}")
    print(f"最终权益：{report['final_equity']:,.2f}")
    print(f"总收益率：{report['total_return']:.2%}")
    print(f"年化收益率：{report['annual_return']:.2%}")
    print(f"年化波动率：{report['annual_volatility']:.2%}")
    print(f"夏普比率：{report['sharpe']:.3f}")
    print(f"最大回撤：{report['max_drawdown']:.2%}")
    print(f"模型：{report.get('model', 'unknown')}")
    return 0


def _runtime_base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return ROOT


if __name__ == "__main__":
    raise SystemExit(main())
