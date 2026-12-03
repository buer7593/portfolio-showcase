# 智能网格资产生成流程

这是当前统一维护的 Unity 智能网格资产生成工具仓库，目录位置：

```text
[本地路径已脱敏]
```

仓库只保留 Unity Editor 工具源码、Unity 侧底座调用接口、必要 `.meta` 文件和交接资料，不上传历史生成产物、视频、临时报告素材、Unity `Library/Temp`、底座 `outputs/logs` 等无关文件。

## 当前包含工具

Unity 菜单入口统一在：

```text
Tools/Xx工具箱
```

当前维护的 Unity 工具入口：

```text
Tools/Xx工具箱/Hybrid/混合3D生成器
Tools/Xx工具箱/Hunyuan/混元 3D 生成器
Tools/Xx工具箱/Tripo/智能网格生成器
Tools/Xx工具箱/Unity贴图重映射工具
Tools/Xx工具箱/Blender 后台减面测试
```

`Tools/Xx工具箱/Blender 后台减面测试` 同一面板内包含：

- 模型安全预处理
- Blender Decimate 减面
- Quad Remesher 四边面化

当前业务工具依赖的 Blender 后台任务包括：

```text
model_decimate
model_check_reset
model_safe_process
model_quad_remesh
texture_auto_mapping
```

## 本次整理结果

- 仓库目录已跟随到 `[本地路径已脱敏]`。
- 最新工具源码已从 SampleProject Unity 项目同步到 `Assets/TripoSmartMesh/Editor`。
- Blender 后台处理底座已有独立私有仓库：`https://example.invalid/private-repository`。
- 本插件声明见 `插件声明.md` 和 `plugin.json`；本地部署前先运行 `scripts/ensure_blender_backend.ps1` 检查统一底座。
- Unity 侧底座接口已同步到 `Assets/Editor/XxTools/BlenderBackend`。
- 贴图重映射工具已同步到 `Assets/Editor/XxTools/TextureRemapTool`。
- 旧版 `unity-tripo-smartmesh` 包、旧 zip、旧周报、旧脚本和历史输出文件已从当前仓库目录移除。
- 交接说明集中放在 `资料汇总`。
- Git 远端保持为私有仓库：

```text
https://example.invalid/private-repository
```

## 关键文件

```text
Assets/TripoSmartMesh/Editor/BlenderDecimateWindow.cs
Assets/TripoSmartMesh/Editor/Hybrid3DWindow.cs
Assets/TripoSmartMesh/Editor/HybridMeshSimplifier.cs
Assets/TripoSmartMesh/Editor/HybridUnityAssetImporter.cs
Assets/TripoSmartMesh/Editor/Hunyuan3DWindow.cs
Assets/TripoSmartMesh/Editor/TripoSmartMeshWindow.cs
Assets/TripoSmartMesh/Editor/TripoSmartMesh.Editor.asmdef
Vendor~/QuadRemesher/
Assets/Editor/XxTools/BlenderBackend/BlenderBackendClient.cs
Assets/Editor/XxTools/BlenderBackend/BlenderBackendWindow.cs
Assets/Editor/XxTools/TextureRemapTool/TextureRemapWindow.cs
scripts/ensure_blender_backend.ps1
资料汇总/智能网格资产生成流程_交接说明_2026-07-29.md
资料汇总/Blender底座清理执行说明_2026-06-18.md
```

## Blender 底座规则

- 正式底座仓库：`https://example.invalid/private-repository`。
- 统一本地底座路径：`[本地路径已脱敏]`。
- Unity 业务工具只通过 `Assets/Editor/XxTools/BlenderBackend/BlenderBackendClient.cs` 指向统一独立底座。
- 部署检查脚本：`scripts/ensure_blender_backend.ps1`，已有有效底座则复用，缺失时才 clone，不为项目内嵌底座兜底。
- 已接入任务：`model_decimate`、`model_check_reset`、`model_safe_process`、`texture_auto_mapping`。
- Quad Remesher 四边面化走底座任务 `model_quad_remesh`，但 Quad Remesher vendor 文件跟随本减面/智能网格业务仓库，放在项目根目录 `Vendor~/QuadRemesher/`，不提交到底座仓库，也不放入 Unity 资源导入路径。
- 混合3D生成器第二阶段智能减面优先调用底座 `model_decimate`；只有底座启动或输出校验失败时才回退到旧的直调 Blender 流程。
- 底座运行输出只保留在本地 `outputs/`、`logs/`，不进入 Git。
- 独立减面窗口、安全预处理和混合3D第二阶段智能减面只共享底座任务，不互相调用窗口、临时脚本或兜底方法。
- `智能网格资产生成流程` 项目内嵌的 `Blender后台处理插件底座` 不再作为默认运行源；后续删除前必须先确认没有唯一内容。

正式路径：

```text
业务工具窗口/流程 -> BlenderBackendClient -> [本地路径已脱敏]> tasks/<task_id>/task.py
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

## Blender 减面当前规则

- 不创建外层空物体。
- 不自动创建 `_Unity.prefab` 或 `_Hybrid.prefab`。
- 直接实例化减面后的模型资产到当前场景。
- 场景实例沿用原模型 `Position / Rotation / LocalScale`。
- 自动按 Renderer 名称匹配材质，匹配不到按顺序回退。
- 混合3D生成器第二阶段智能减面输出保持在源模型同目录，命名为 `_simplified_*.fbx`，执行通道优先走底座 `model_decimate`。
- FBX 导出保持 `bake_space_transform=False`，避免重新引入 100 倍单位问题。
- Blender 脚本默认会在导出前执行 `rotate_axis_apply=X,-90`；若 Unity bounds 轴向误差异常，会自动用 `axis_fix=none` 重跑并选择更接近源模型朝向的结果。
- 不把源实例旋转传给 Blender，不在 mesh data 中烘焙源对象旋转；源 Transform 只在 Unity 场景层继承。

## Quad Remesher 当前规则

- Quad Remesher 插件文件和 `EngineWin` 引擎位于项目根目录 `Vendor~/QuadRemesher/`，随本仓库 `unity-hybrid-3d-tools` 推送。
- `Vendor~` 是 Unity 忽略导入目录，禁止把 Quad Remesher 引擎整包放回 `Assets/TripoSmartMesh/` 下，避免 Unity 对 exe、dll、macOS app/framework 和图片资源执行 Import/Compress。
- Unity 面板参数对齐 Blender 插件：`Quad Count`、`Adaptive Size`、`Adapt Quad Count`、`Use Vertex Color`、`Use Materials`、`Use Normals Splitting`、`Detect Hard Edges by Angle`、`Symmetry X/Y/Z`。
- 运行路径仍为 `BlenderBackendClient -> Blender后台处理插件底座 -> model_quad_remesh`；底座任务只接收脚本和引擎路径，不保存 Quad Remesher 本体。
- 输出命名默认使用 `_quad_remesh.fbx`，不覆盖源模型。

## 编译验证

在 SampleProject Unity 项目根目录执行：

```powershell
cd /d [本地路径已脱敏]
& "[本地路径已脱敏]" exec "[本地路径已脱敏]" /nostdlib /noconfig /shared "@Library/Bee/artifacts/1900b0aE.dag/TripoSmartMesh.Editor.rsp" "@Library/Bee/artifacts/1900b0aE.dag/TripoSmartMesh.Editor.rsp2"
```

检查 Unity Console 或 Editor.log：

```powershell
Get-Content "$env:LOCALAPPDATA\Unity\Editor\Editor.log" -Tail 300 |
    Select-String -Pattern "error CS|TripoSmartMesh.Editor"
```

## 后续验证重点

1. 用 `Blender 后台减面测试` 跑烤炉模型，确认新模型不倒、不偏、不放大。
2. Console 应出现 `axis_fix_selected=x_minus_90`；异常模型可出现 `axis_fix_retry=true` 和 `axis_fix_selected=none`。
3. 新模型 `Position / Rotation / LocalScale` 应与源模型一致，材质应自动绑定。
4. 混合3D第二阶段 Blender 减面应优先出现 `task_id=model_decimate` 底座日志，并输出 `_simplified_*.fbx`。
5. Hunyuan / Tripo 单独入口普通云端生成 Prefab 逻辑保持不变。
