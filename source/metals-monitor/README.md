# AI 量化与贵金属实时监控

这是一个本地运行的中文量化工具项目，当前包含两条能力线：

- A 股量化研究 MVP：日频数据加载、多因子特征、机器学习评分、简化回测和中文控制台入口。
- 贵金属实时监控 MVP/V1：追踪伦敦金现 `XAU/USD`、伦敦银现 `XAG/USD`、金银比、实时热点新闻、规则预警、技术指标和 15 分钟 K 线历史回补。

数据和分析结果仅用于研究与辅助观察，不构成投资建议。

## 快速启动

首次使用先安装依赖：

```powershell
setup_env.bat
```

启动 A 股量化流程：

```powershell
run.bat
```

启动贵金属实时监控仪表盘：

```powershell
run_metals_monitor.bat
```

仪表盘默认地址：

```text
http://127.0.0.1:8501/
```

## 贵金属监控功能

当前 V1 已支持：

- 自动刷新实时行情，默认每 60 秒刷新。
- 追踪 `XAUUSD`、`XAGUSD` 和金银比。
- 启动时尝试回补近 60 天 `15m` K 线。
- 优先使用公开免 Key 的现货源；如使用代理数据，会明确标注为 `proxy`。
- 历史源失败时不中断页面，改用实时行情继续运行，并在页面显示失败/降级状态。
- 技术指标优先基于 K 线计算，包括 MA、RSI、MACD、布林带和 ATR。
- 实时热点新闻来自公开新闻源，用于辅助识别影响金银价格的宏观与避险事件。

主要配置文件：

```text
configs/metals_monitor.json
```

本地运行数据默认写入：

```text
data/metals_monitor/metals_monitor.sqlite3
```

该 SQLite 文件属于本地运行产物，默认不会提交到 Git。

## A 股量化流程

默认配置使用合成数据，便于先验证本地流程：

```text
configs/config.json
```

如需切换到 AkShare A 股数据，可参考：

```text
configs/config.akshare.example.json
```

统一行情字段：

```text
date, symbol, open, high, low, close, volume, amount
```

常见输出：

```text
data/raw/
data/processed/features.csv
data/processed/predictions.csv
reports/equity_curve.csv
reports/trades.csv
reports/metrics.json
```

## 测试

运行测试：

```powershell
.venv\Scripts\python.exe -m unittest discover -s tests
```

## 打包

如需打包 EXE：

```powershell
build_exe.bat
```

生成目录：

```text
dist\
```

## 注意事项

- 公开行情源可能不稳定，系统会明确显示历史源失败、fallback 或 proxy 状态。
- 当前回测仍为 MVP 级别，尚未完整处理 ST、停牌、涨跌停、T+1、印花税、真实交易日历和退市等 A 股实盘约束。
- 本项目不保存任何付费 API Key；如后续接入正式数据源，应使用本地环境变量或私有配置文件管理密钥。
