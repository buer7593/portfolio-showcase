# Blender 后台处理插件底座

用于统一承载 Blender 后台批处理任务，先覆盖后台启动、任务入参、日志回传、结果输出，以及 Unity 侧或本地侧触发入口。

远端仓库：

```text
<私有地址>
```

统一本地部署路径：

```text
<本机路径>
```

## 第一版目录结构

```text
backend/
  run_blender_task.py
  blender_backend/
tasks/
  model_check_reset/
  model_decimate/
  model_safe_process/
  model_quad_remesh/
  texture_auto_mapping/
scripts/
  run_task.ps1
unity/
  BlenderBackendClient.cs
examples/
docs/
logs/
outputs/
```

## 任务入口

```powershell
cd .
.\scripts\run_task.ps1 -ListTasks -Task dummy
.\scripts\run_task.ps1 -Task model_check_reset -Params .\examples\model_check_reset.sample.json
.\scripts\run_task.ps1 -Task texture_auto_mapping -Params .\examples\texture_auto_mapping.sample.json
```

真实处理时传入 Blender：

```powershell
.\scripts\run_task.ps1 -Task model_check_reset -Params .\examples\model_check_reset.sample.json -Blender "<本机路径>"
```

## 已挂接任务

- `model_check_reset`：模型检查重置。
- `model_decimate`：Blender Decimate 模型减面，支持可选 `axis_fix=x_minus_90/none`。
- `model_safe_process`：模型安全预处理。
- `model_quad_remesh`：Quad Remesher 四边面化；任务只接收业务插件传入的脚本和引擎路径，Quad Remesher vendor 文件随 `unity-hybrid-3d-tools` 减面插件仓库维护，不放入本底座仓库。
- `texture_auto_mapping`：贴图一键映射；默认使用任务目录内置的 `texture_remap_bake.py`，调用方无需重复提供烘焙脚本，也可用 `bake_script` 参数显式覆盖。

## 正式通道与兜底规则

正式路径：

```text
业务工具窗口/流程 -> BlenderBackendClient -> Blender后台处理插件底座 -> tasks/<task_id>/task.py
```

允许的兜底：

```text
单个业务工具内部 -> RunProcess(DefaultBlenderPath, arguments)
```

禁止路径：

```text
业务工具 A -> 业务工具 B 的兜底
业务工具 A -> 业务工具 B 的窗口/临时脚本
新工具 -> 复制一套 Blender 启动、日志、输出协议
```

- 业务工具的正式 Blender 后台通道必须通过 `BlenderBackendClient.RunTaskAsync(task_id, params)` 调用本底座。
- 历史业务工具可以在自身内部保留旧的 `RunProcess(DefaultBlenderPath, arguments)` 作为应急兜底。
- 兜底方法、临时 Blender 脚本和窗口流程不得暴露给其它工具复用。
- 新 Blender 任务必须挂到 `tasks/`，不得复制 `run_task.ps1`、日志输出、结果协议或自建公共 Blender 启动器。
- Blender 相关插件本地部署前必须先检查 `<本机路径>`；已有有效底座则复用，缺失时才从本仓库 clone。

## 输出约定

- 日志：`logs/<job_id>.jsonl`
- 结果：`outputs/<job_id>/result.json`
- 任务产物：统一放在对应 `outputs/<job_id>/` 下。

## 交接与接入说明

- 底座交接说明：`Blender后台处理插件底座_详细交接说明_20260723.md`
- Disney 工程接入说明：`docs\Disney工程接入说明_2026-06-18.md`

Disney 工程只是底座调用方，不是底座维护仓库。Blender 后台正式入口只有 `<本机路径>`。

## 后续维护方向

1. `texture_auto_mapping` 的真实烘焙脚本已经迁入底座，Unity 与 Max 调用方统一只传模型、贴图、输出和烘焙参数。
2. 后续先补齐 Blender 真实样例回归，再按需要从本底座导出可复制的 Unity package 或 zip 部署包。
