# Unity 贴图重映射工具

把贴图来源模型的表面颜色重映射到贴图接收模型的 UV 上。贴图来源模型提供正确外观，贴图接收模型是最终需要使用新贴图的模型。工具会自动从来源模型材质读取 BaseColor，不再要求重复选择源贴图。

## 当前状态

- Unity Editor 窗口入口：`Tools/Xx工具箱/Unity贴图重映射工具/贴图重映射`
- 批量合图窗口入口：`Tools/Xx工具箱/Unity贴图重映射工具/批量合图`
- Blender 后台烘焙脚本已完成。
- 支持单模型局部重映射，也支持高级多模型批量模式。
- 自动从贴图来源模型材质的 `_BaseMap`、`_MainTex` 或 `_BaseColorMap` 读取唯一 BaseColor。
- 默认使用 50% 灰色作为未烘焙区域背景；需要保留已有图集时才启用自定义目标底图。
- 支持目标 UV tile 偏移自动 wrap 到 0-1。
- 支持贴图来源模型自动对齐到接收模型包围盒中心和统一缩放。
- 单图重映射可选择或拖入 Project 内任意输出目录，并记住上次选择；批量合图保留自动识别和手动选择两种输出模式。
- 输出 PNG 可自动导入 Unity，并回填到目标材质颜色贴图。
- 新增纯 Unity 侧批量合图：对当前场景选中的静态小物件生成 BaseColor、Mask、Normal 图集、Mesh UV 副本和共享材质。

## 底座依赖声明

本插件推荐复用统一的 `Blender后台处理插件底座`，但本插件不是底座本体，也不在插件目录内复制底座。

- 底座仓库：https://example.invalid/private-repository
- 克隆地址：https://example.invalid/private-repository
- 统一本地路径：`[本地路径已脱敏]`
- 当前底座任务：`texture_auto_mapping`

拉取本插件后，建议先运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\ensure_blender_backend.ps1
```

脚本会优先复用已有有效底座；如果底座不存在才 clone；如果目标路径存在但不是有效底座，会停止并提示人工处理，不覆盖、不删除。

## 远端拉取顺序

1. 先拉取或检查 `Blender后台处理插件底座`。
2. 再拉取本插件 `unity-texture-remap-tool`。
3. 把 `Assets/TextureRemapTool` 合并到目标 Unity 工程。
4. 如果项目使用统一底座客户端，确保 `Assets/Editor/XxTools/BlenderBackend` 只存在一份公共版本。
5. 在 Unity 中配置本机 `blender.exe` 路径后运行工具。

## 安装方式

把以下目录复制到目标 Unity 工程：

```text
Assets/TextureRemapTool
```

等待 Unity 编译完成后，从菜单打开工具。

## 使用流程

### 贴图重映射

1. 在 Unity 中准备贴图来源模型和贴图接收模型。
2. 确保来源模型外观正确，且材质 BaseColor 属性绑定了一张独立贴图资源。
3. 确保来源模型和接收模型形体一致，接收模型已有 UV。
4. 打开 `Tools/Xx工具箱/Unity贴图重映射工具/贴图重映射`。
5. 填入 Blender 路径、贴图来源模型和贴图接收模型；工具会自动显示识别到的 BaseColor。
6. 默认使用 50% 灰底；如果要保留已有图集内容，开启“使用自定义目标底图”后再选择底图。
7. 设置分辨率并点击 `开始重映射`。
8. 选择 Project 内的输出目录；工具生成 PNG 后可选回填到接收模型材质。

### 批量合图

1. 在当前场景中选中木桶、箱子、栅栏等静态小物件。
2. 打开 `Tools/Xx工具箱/Unity贴图重映射工具/批量合图`。
3. 点击 `从当前选择收集小物件`。
4. 选择自动识别场景资源目录，或切换到手动模式指定 Project 内输出根目录。
5. 设置图集尺寸和 Padding。
6. 点击 `生成图集并回填`。
7. 工具会生成 `Atlas_BaseColor.png`、`Atlas_Mask.png`、`Atlas_Normal.png`、`AtlasMaterial.mat`、`AtlasMeshes/*.mesh` 和 `AtlasReport.json`。
8. 成功处理的场景实例会改用 Mesh 副本和共享材质，原 FBX、原 Mesh、原材质和原贴图不会被覆盖。

批量合图默认按 SampleProject 场景资源结构分类输出：

```text
场景资源目录/Texs/Atlas/Atlas_BaseColor.png
场景资源目录/Texs/Atlas/Atlas_Mask.png
场景资源目录/Texs/Atlas/Atlas_Normal.png
场景资源目录/Mats/AtlasMaterial.mat
场景资源目录/Models/AtlasMeshes/*.mesh
场景资源目录/AtlasReport.json
```

批量合图可自动识别场景资源目录，也可手动选择输出根目录；两种模式都保持 `Texs/Atlas`、`Mats`、`Models/AtlasMeshes` 分类结构。

## 默认 Blender 路径

```text
[本地路径已脱敏]
```

如本机路径不同，在窗口里点击 `选择` 指定 `blender.exe`。工具调用 Blender 时会自动使用 `--factory-startup`，避免用户本机 Blender 插件影响后台烘焙。

## 输入要求

- 贴图来源模型和接收模型必须来自 FBX、OBJ、GLB 或 GLTF 文件。
- 贴图接收模型必须已有 UV。
- 来源模型材质必须能从 `_BaseMap`、`_MainTex` 或 `_BaseColorMap` 自动识别出唯一的独立 Texture2D 贴图资源。
- 单图重映射输出目录必须位于当前 Unity Project 的 `Assets` 内。
- 贴图重映射 v1 只处理 BaseColor，不处理 Normal、Mask、ORM、Emission 等 PBR 贴图。
- 批量合图 v1 只处理场景静态小物件，支持 BaseColor、Mask、Normal 三类图集，不处理角色和 SkinnedMeshRenderer。
- 批量合图自动输出目录依赖当前场景已保存，或已收集物件能推导到场景资源目录；否则需要切换手动模式。
- SampleProject 的 ArtEx 场景如果不在标准资源目录内，工具会按当前场景名到 `Assets/Res/Art/Maps` 下匹配同名资源目录。

## 目录结构

```text
插件声明.md
plugin.json
scripts/ensure_blender_backend.ps1
Assets/TextureRemapTool/Editor/TextureRemapWindow.cs
Assets/TextureRemapTool/Editor/TextureAtlasBatchWindow.cs
Assets/TextureRemapTool/Editor/TextureRemapSettings.cs
Assets/TextureRemapTool/Editor/TextureRemapTool.Editor.asmdef
Assets/TextureRemapTool/Editor/Blender/texture_remap_bake.py
docs/Unity贴图重映射工具_详细交接说明_20260722.md
release/发布清单.txt
```

## 发布范围

本插件目录不应包含底座仓库副本、运行日志、输出缓存、`__pycache__` 或 `.pyc`。正式发布时只提交插件自身源码、脚本和声明文档。
