# Unity 手机端场景性能检测器

这是一个用于 Unity 的手机端场景性能检测工具。它以“无损扫描”为原则，只读取当前场景、Game 视图和相机可见对象信息，不会自动修改场景、材质、灯光、贴图或导入设置。

工具会汇总场景渲染压力、可见面数、批次、材质槽、灯光阴影、勾边、粒子、LOD、碰撞体、后处理等风险点，并输出分组问题和优化建议，方便 TA、场景美术和关卡制作人员快速定位手机端性能隐患。

## 工具入口

把仓库中的脚本复制到 Unity 项目的以下目录：

```text
Assets/Editor/AssetTools/MobileScenePerformanceAuditor.cs
Assets/Editor/AssetTools/LandformSceneBattleQuickTester.cs
Assets/Editor/AssetTools/ShadowProxyMeshCombiner.cs
Assets/Editor/AssetTools/SceneMaterialTextureUsageViewer.cs
```

Unity 编译完成后，从菜单打开：

```text
Tools/Xx工具箱/场景性能检测器
Tools/Xx工具箱/地编当前场景战斗测试
Tools/Xx工具箱/Shadow代理网格合并
Tools/Xx工具箱/当前场景材质贴图路径查看器
```

## 主要功能

- 扫描当前场景的渲染器、材质槽、着色器、绘制调用和渲染状态切换估算。
- 读取 Unity Game Stats 当前 Game 视图统计数据。
- 按 Game 相机估算当前画面可见渲染器、三角面数和勾边额外三角面数。
- 检查灯光、实时阴影、点光源、反射探针和相机风险。
- 检查粒子系统、网格碰撞体、LOD 组件、静态标记和后处理风险。
- 检查高面数对象、重复道具、材质槽过多和空材质槽。
- 按分类展示勾边、灯光、渲染、几何、材质、粒子和 LOD 建议。
- 支持导出 Markdown 格式检测报告。
- 支持把当前选中 GameObject 集合及其子节点下的 shadow 代理网格安全合并成一个 ShadowsOnly Mesh。
- 支持查看当前场景实际使用的材质球、贴图属性、准确资产路径和跨目录引用。
- 支持本机按项目已有导入配置临时预览 2048 贴图，并用检查/恢复脚本防止高上限配置误提交。

## 性能参考

工具界面内已加入简短参考提示，适用于不加角色、不加战斗特效、不加战斗 UI 的空场景或静态场景：

| 档位 | 可见三角面数 | 批次 | 渲染状态切换 | 备注 |
|---|---:|---:|---:|---|
| 低端安卓 | 5-10 万 | 150 以下 | 30 以下 | 保守目标 |
| 中端机 | 10-20 万 | 200 以下 | 30-60 | 常规目标 |
| 表现型副本 | 20-30 万 | 200-300 | 60+ 需排查 | 需要重点观察 |

补充原则：

- 勾边会让 Unity Stats 里的三角面数接近翻倍。
- 地面、墙体、背景和大量重复道具优先关闭实时勾边。
- 手机端只保留 1 盏主方向光，实时阴影建议 0-1 盏。
- Point Light 尽量 Baked，ReflectionProbe 建议 Baked 且优先 256-512。
- 最终性能判断以真机 Profiler 和 Unity Game Stats 当前视图为准。

## 使用建议

1. 打开目标 Unity 场景。
2. 切换到目标手机比例的 Game 视图。
3. 打开 Unity Game Stats。
4. 打开 `Tools/Xx工具箱/场景性能检测器`。
5. 确认 `按Game相机估算` 已勾选，并选择正确检测相机。
6. 点击 `扫描当前场景`。
7. 优先查看 `Unity Stats 当前Game视图`。
8. 其次查看 `Game相机可见估算`。
9. 最后用 `全场景资源上限估算` 查找潜在资源问题。

## 适用场景

- 手机端 Unity 场景性能预检
- 空场景或静态场景渲染压力评估
- 场景美术提交前自查
- TA 对场景资源进行快速巡检
- 项目组建立移动端场景性能参考标准
- 地编在当前制作场景中一键进入固定模板战斗测试
- Shadow 代理数量较多时，合并代理网格以降低 Shadow casters、Batches 和 Renderer 数量

## 地编战斗测试工具

`LandformSceneBattleQuickTester.cs` 用于在当前打开的地编场景里一键启动战斗测试。

- 自动扫描 `Assets/Res/Art/Settings/Battle/Landform`，通过 `LandformSet.scene` 匹配当前 Scene。
- 使用 `11110` 作为模板 BattleId，运行时虚拟 BattleId 固定为 `9911110`。
- 在 Lua 内存中浅拷贝 `ExcelConfig.FightSceneConfig[11110]` 和对应 NPC 配置，只把虚拟配置的 `scene` 改成识别到的 `LandformSet` 资源名，并用 `rawset` 写入运行时表项，避免 ExcelConfig 的空 `__newindex` 丢弃 `9911110`。
- 未进入 Play Mode 时会先记录当前地编场景路径，再切到 `Assets/Res/Scenes/Launcher.unity` 初始化完整游戏环境并进入 Play Mode。
- 进入 Play Mode 前如果当前场景有未保存改动，Unity 会弹出保存确认；用户取消时工具不会继续启动。
- `Launcher.unity` 初始化 Lua、资源、UI 和战斗环境后，工具会等待 `GameLoginPanel` 初始化到稳定点，再主动加载战斗模块并自动进入运行时虚拟 BattleId。
- 停止 Play Mode 后，工具会自动恢复到点击测试前记录的原地编场景。
- Lua / 战斗模块就绪后调用 `BattleDebugData.CreateBattleData(9911110)` 与 `BattleViewsControl.EnterBattleFromCSharp(data, loadCallback, nil)`，并在回调中兜底关闭登录 UI，避免战斗场景已加载但登录页仍覆盖。
- 战斗内点击“重新开始”会继续使用虚拟 BattleId，因此仍回到当前地编场景。
- 不写入 `FightSceneConfig.lua`、`FightSceneConfig_*.lua`、`SimulatorCopyConfig.lua` 或任何生成 Lua 配置表。

## Shadow 代理网格合并工具

`ShadowProxyMeshCombiner.cs` 用于把当前选中 GameObject 集合及其子节点下的 shadow 代理网格合并成一个 `shadow_combined`。

- 默认只生成新合并节点并禁用原始 shadow Renderer，不删除原对象。
- 支持 `使用当前选中集合`、`预览统计`、`生成合并代理`、`恢复原始代理`。
- 工具读取 Unity 当前所有选中的 GameObject；如果父节点和子节点同时被选中，只保留父节点，避免重复合并同一 Renderer。
- 工具不会自动提升到 `Root/shadow` 或合并整个 shadow 层；只会合并选中根集合及其子树，未选中的兄弟节点不会参与。
- `shadow_combined` 会创建到选中根集合的共同父节点下，避免藏到某个子物体内部。
- 预览统计会显示不可读 Mesh 数；生成时会临时开启对应 ModelImporter 的 Read/Write，合并结束或失败后恢复原导入设置。
- 输出目录优先从当前场景名推导，必须直接落到 `Assets/Res/Art/Maps/BattleMap/<SceneName>/Models/`，不会再写到 `.unity` 场景目录，也不会新建 `Generated/ShadowProxy`。
- shadow 代理可以引用 `Assets/Res/Art/Maps/Common/` 下的公共 Mesh；公共 Mesh 只参与合并，不决定输出目录。
- 只合并当前 active 且 Renderer enabled 的 `MeshFilter + MeshRenderer`，忽略 SkinnedMeshRenderer、粒子、空 Mesh、空材质和已有 `shadow_combined`。
- 按材质分组保留 SubMesh，输出 Mesh 使用 `IndexFormat.UInt32`，避免 65k 顶点限制。
- 合并 Renderer 固定为 `ShadowCastingMode.ShadowsOnly`，`receiveShadows = false`。
- 合并 Mesh 和恢复清单直接输出到地图资源 `Models/`。
- 恢复时读取 manifest，按本次选中根集合、原始 Renderer 的 `GlobalObjectId` 和 enabled 状态回滚，避免同场景多次合并后恢复错对象。
- 生成前会检查旧场景目录或旧 `Models/Generated/ShadowProxy` 误产物，只清理未被当前场景引用的工具产物。
- 该工具主要降低 Shadow casters、Batches 和 Renderer 数量，不承诺降低 Tris；如果一个大 Bounds 导致阴影剔除变差，应恢复后改用分块合并方案。
- SampleProject 工程内副本仅作为本机编辑器工具，并通过 `[本地路径已脱敏]` 本地忽略，不推送 SampleProject 远端。

## 当前场景材质贴图路径查看器

`SceneMaterialTextureUsageViewer.cs` 用于扫描当前活动场景实际使用的材质球和贴图路径，帮助检查是否引用了其他目录下的材质或贴图。

- 入口：`Tools/Xx工具箱/当前场景材质贴图路径查看器`。
- 默认包含未激活对象，扫描所有 `Renderer.sharedMaterials`，覆盖 MeshRenderer、SkinnedMeshRenderer、粒子/特效 Renderer 等继承 `Renderer` 的组件。
- 额外扫描 `Terrain.materialTemplate`，避免地形材质遗漏。
- 按材质球聚合显示材质路径、Shader、引用对象数量和场景对象路径。
- 展开材质后显示每个贴图属性名、贴图名、贴图资源路径和所在目录。
- 当前地图资源目录按场景名推导，例如 `Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/`。
- 材质或贴图不在当前地图资源目录下时标记为跨目录；无资产路径的内置/运行时资源也会提示。
- 支持只显示异常路径、关键字过滤、定位材质、定位贴图和定位引用对象。
- 只读扫描，不修改场景、材质、贴图、导入设置或引用关系。

## 场景贴图 2048 本地预览脚本

`脚本/贴图导入上限本地切换/` 用于本机按 SampleProject 项目已有 `ModelAutoReimporter / ModelImportSetting.asset` 体系临时预览 2048 贴图，方便在 Unity 中手动检查高清贴图效果，同时防止高上限配置或 `.meta` 被误提交到 SampleProject 远端。

- `StartPreview2048.ps1`：只创建本地快照并输出操作提示，不修改任何 SampleProject 工程跟踪文件。
- `CheckPreview2048BeforeCommit.ps1`：检查 `ModelImportSetting.asset` 和当前场景贴图 `.meta` 是否存在高于 Git HEAD 的本地预览值。
- `RestorePreview2048.ps1`：按本地快照恢复配置和 `.meta`；没有快照时可显式使用 Git HEAD 回退。
- 不再使用 `LocalTextureLimitOverride.cs`、`.active` 开关或 SampleProject 本地 pre-commit hook。
- 2048 预览由用户在 Unity 菜单 `SampleProject/Tools/贴图资源调整` 里手动调整目标配置项，并只对需要查看的贴图手动 Apply/Reimport。

常用命令：

```powershell
powershell -ExecutionPolicy Bypass -File 脚本\贴图导入上限本地切换\StartPreview2048.ps1 -SceneName Scene_ZD_HML1_xbxlcyc
powershell -ExecutionPolicy Bypass -File 脚本\贴图导入上限本地切换\CheckPreview2048BeforeCommit.ps1 -SceneName Scene_ZD_HML1_xbxlcyc
powershell -ExecutionPolicy Bypass -File 脚本\贴图导入上限本地切换\RestorePreview2048.ps1 -SceneName Scene_ZD_HML1_xbxlcyc
```

## 目录结构

```text
Assets/Editor/AssetTools/
  MobileScenePerformanceAuditor.cs
  MobileScenePerformanceAuditor.cs.meta
  LandformSceneBattleQuickTester.cs
  LandformSceneBattleQuickTester.cs.meta
  ShadowProxyMeshCombiner.cs
  ShadowProxyMeshCombiner.cs.meta
  SceneMaterialTextureUsageViewer.cs
  SceneMaterialTextureUsageViewer.cs.meta
  Tests/
    SceneMaterialTextureUsageViewerTests.cs

资料汇总/
  Unity手机端场景性能检测器开发流程/
    开发流程.html
    开发流程.png

脚本/
  贴图导入上限本地切换/
    StartPreview2048.ps1
    CheckPreview2048BeforeCommit.ps1
    RestorePreview2048.ps1

Unity场景性能检测器_详细交接说明_20260702.md
手机端场景性能压力区间参考表.md
手机端场景性能压力区间参考表.xlsx
```

## 仓库范围

本仓库只保留工具源码和相关说明资料，不包含 Unity 大工程、场景、模型、贴图、运行缓存、生成报告或任何密钥。

忽略内容包括：

- `Library/`
- `Temp/`
- `Obj/`
- `Build/`
- `Builds/`
- `Logs/`
- `UserSettings/`
- `.vs/`
- `.idea/`
- `.vscode/`
- `Texs/`
- `output/`
- `*.env`
- `*.secret`

## 当前状态

- 工具名称：`场景性能检测器`
- 菜单路径：`Tools/Xx工具箱/场景性能检测器`
- 主脚本：`Assets/Editor/AssetTools/MobileScenePerformanceAuditor.cs`
- 辅助工具：`地编当前场景战斗测试`
- 辅助菜单：`Tools/Xx工具箱/地编当前场景战斗测试`
- 辅助脚本：`Assets/Editor/AssetTools/LandformSceneBattleQuickTester.cs`
- Shadow 工具：`Shadow代理网格合并`
- Shadow 菜单：`Tools/Xx工具箱/Shadow代理网格合并`
- Shadow 脚本：`Assets/Editor/AssetTools/ShadowProxyMeshCombiner.cs`
- 材质贴图路径查看工具：`当前场景材质贴图路径查看器`
- 材质贴图路径查看菜单：`Tools/Xx工具箱/当前场景材质贴图路径查看器`
- 材质贴图路径查看脚本：`Assets/Editor/AssetTools/SceneMaterialTextureUsageViewer.cs`
- 当前性质：无损扫描和建议输出
- 仓库状态：私有仓库，仅用于项目工具维护
- 最新交接：`Unity场景性能检测器_详细交接说明_20260702.md`
