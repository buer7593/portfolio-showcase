# Unity 一键导入 Substance Painter 工具

## 工具状态

已部署到 SampleProject 工程，可用于 Unity 选中模型后一键创建 Substance Painter BaseColor 工程。当前仓库只维护工具自身源码和 Painter 插件源码，不提交 SampleProject 工程内容。

## 功能概述

- Unity 菜单：`Tools/Xx工具箱/Substance Painter/选中模型创建SP任务`
- 选中一个或多个场景模型后生成任务包：`model.fbx`、`textures/`、`task.json`、目标 `.spp` 路径
- 通过 `127.0.0.1:9877` 调用 Substance Painter 安全插件
- 普通单材质模型：创建 BaseColor 填充层，贴图优先，无贴图回退颜色
- 普通多材质模型：按 Texture Set 与材质名一对一匹配并分别创建 BaseColor 层
- UDIM/多象限模型：Unity 导出临时单材质 FBX，让 SP 形成一个 Texture Set 下多个 UV Tile，并创建 `Unity_BaseColor_UDIM`
- Unity 会在创建任务前检查 SP 插件版本；如果 Painter 仍加载旧插件，会提示重新启用 `painter_plugin` 或重启 SP

## 目录说明

- `Assets/Editor/XxTools/UnityToSubstancePainter/`：Unity Editor 工具源码
- `Painter插件/painter_plugin.py`：Substance Painter 安全插件源码
- `release/部署说明.md`：部署步骤
- `资料汇总/Unity一键导入SubstancePainter工具_详细交接说明_20260729.md`：维护交接说明

## 部署方式

1. 把 `Assets/Editor/XxTools/UnityToSubstancePainter/` 合并到目标 Unity 工程的 `Assets/Editor/XxTools/` 下。
2. 把 `Painter插件/painter_plugin.py` 复制到：

```text
[本地路径已脱敏]
```

3. 重启 Substance Painter，或在 `Python > Plugins` 中关闭并重新启用 `painter_plugin`。
4. 在 Unity 中打开菜单并创建任务。

## 注意事项

- 修改 `painter_plugin.py` 后，SP 不会自动热更新已加载的旧插件，必须重新启用插件或重启 SP。
- Unity 的版本检查只能提示旧插件，不会自动关闭 SP 工程或自动重载插件。
- SampleProject 工程中的部署副本仅作为目标工程同步结果，不属于本仓库提交范围。
