# Substance Painter 社区 MCP 审查

这是 Substance Painter 社区 MCP 审查与安全插件资料仓库，用于保留社区 MCP 原始包、安全白名单插件、安装交接文档和后续 Unity 到 Substance Painter 工具调用的 Painter 端命令来源。

## 当前内容

- `Substance-Paint-MCP-main.zip`：社区 MCP 原始压缩包。
- `Substance-Paint-MCP-main/`：原始解压内容，用于回查来源。
- `Substance-Paint-MCP-safe/`：已整理的安全版本，Painter 端只保留白名单命令。
- `另一台电脑Codex安装交接文档.md`：跨机器安装和交接说明。

## 维护边界

- 本目录是审查与安全插件来源，不是 Unity 工具入口。
- Painter 端只允许白名单命令，不开放任意 Python 执行。
- Unity 一键导入 Substance Painter 工具需要 Painter 命令时，应引用本目录内的安全版本。
- 后续新增部署包、截图或交接说明必须继续放在本目录，不写入 C 盘临时目录。

## 远端归属

本仓库作为 `<本机路径>` 伞仓库的 submodule 使用。根伞仓库只记录固定提交指针，本目录源码和资料由独立仓库维护。
