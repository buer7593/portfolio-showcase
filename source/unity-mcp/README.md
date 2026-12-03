# Unity MCP 常驻监控

本项目统一维护 Unity MCP 的本机运行辅助与故障恢复资料。当前 SampleProject 工程的正式方案是 CoplayDev v1.0.0 TCP bridge 的本地主编辑器守护；旧版 HTTP 8080 watchdog 仅为历史兼容入口。

## 当前正式入口

- 源码模板：`部署模板/UnityMcpSessionAutoRestarter.cs`
- SampleProject 本地部署：`[本地路径已脱敏]`
- SampleProject 本地嵌入包：`[本地路径已脱敏]`
- 最新交接：`UnityMCP常驻监控_详细交接说明_20260811.md`
- SampleProject MCP 包：`com.coplaydev.unity-mcp` v1.0.0
- MCP 端口登记：`[本地路径已脱敏]`
- Codex 正式入口：`uv run --directory [本地路径已脱敏]`

SampleProject 部署脚本和本地嵌入包必须由 `[本地路径已脱敏]` 本地忽略，不得提交或推送到 SampleProject 远端。

## 解决的问题

CoplayDev v1.0.0 会在主 Unity 编辑器和 `AssetImportWorker` 中同时初始化 bridge。多个进程会竞争 6400 系列端口并覆盖同一份端口登记文件，Codex 可能因此连接到无法处理编辑器命令的 worker；当前 MCP server 的连接等待可达到 600 秒，表象就是调用超时或长时间卡住。

本地守护脚本会：

- 在 `AssetImportWorker` 中立即停止 Unity MCP bridge。
- 在主编辑器中检查 bridge 是否运行。
- 对比主 bridge 当前端口与全局端口登记。
- bridge 停止或登记被污染时调用 `StartAutoConnect()`，重新发布主编辑器端口。

SampleProject 当前还保留一个本地嵌入的 CoplayDev v1.0.0 包副本，用于把 `ConnectionReset`、`ConnectionAborted` 和 `Shutdown` 视为客户端正常断开。Codex 多任务各自启动 stdio MCP server 时，任务退出不再被 `UnityMcpBridge` 错记为 Console Error；其他未识别异常仍保持红色 Error。

## 部署与验收

1. 复制 `部署模板/UnityMcpSessionAutoRestarter.cs` 到 SampleProject 的 `Assets/__CodexLocal/Editor/`。
2. 确认 `.git/info/exclude` 包含 `/Client/Assets/__CodexLocal/` 和 `/Client/Assets/__CodexLocal.meta`。
3. 如需断连日志修复，确认 `/Client/Packages/com.coplaydev.unity-mcp/` 已本地忽略，并让 Package Manager 注册 `file:...\Packages\com.coplaydev.unity-mcp`。
4. 等待 Unity 完成包解析、脚本编译和 Domain Reload。
5. 确认 6400 系列端口只有主 Unity 进程监听，端口登记指向同一端口。
6. 通过 UnityMCP 调用 `manage_editor/get_state`，再读取 Unity Console Error。
7. 用“发送半包后强制断开”的回归探针确认同类 Error 计数不再增加。

当前实机验收结果见最新交接文档。

Codex 用户配置中的 `unityMCP` 必须使用上述 stdio server，不能指向旧版 `http://127.0.0.1:8080/mcp`。修改用户配置后，需要新建 Codex 任务或重启应用加载新的 MCP 会话。

## 旧版 HTTP 兼容文件

- `UnityMCP守护.ps1`：旧版中文入口。
- `UnityMCP-watchdog.ps1`：旧版 HTTP watchdog 主脚本。
- `检查UnityMCP状态.ps1`：旧版 HTTP 状态检查。
- `安装UnityMCP常驻任务.ps1`：注册旧版 Windows 计划任务。
- `卸载UnityMCP常驻任务.ps1`：移除旧版计划任务。

这些脚本检查旧 MCPForUnity 的 8080 HTTP Session，不是 SampleProject 当前 CoplayDev TCP bridge 的健康依据。不要用 8080 状态覆盖本次 TCP 验收结论。

## 维护边界

- 不强制结束 Unity，不自动拉起用户主动关闭的编辑器。
- 修改守护前先核对 `Packages/manifest.json` 与实际 PackageCache API。
- 不直接修改 `Library/PackageCache`，也不为了修复端口竞争擅自升级 Unity MCP 大版本。
- SampleProject 本地辅助脚本与嵌入包只保留在本地忽略路径；包内补丁必须与正式交接记录一致。
- `Packages/packages-lock.json` 会记录本地嵌入源，该条目不得提交到 SampleProject 远端；处理该文件时必须保留用户原有的其他包改动。
- 每次变更至少验证脚本编译、Console Error、主进程端口归属和一次 UnityMCP 实际调用。
