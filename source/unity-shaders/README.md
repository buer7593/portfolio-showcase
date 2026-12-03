# Xx_Shader

`Xx_Shader` 是 Unity Shader 工具统一工程，集中保存草刷、地表纹理刷、Shadowmask、EnvLit、SampleProjectLit、VFX Standard、BlendDecal、CloudShadow、DecalGradient Shader 相关代码、完整依赖、交接资料和部署包。

## 当前内容

| 模块 | 路径 | 说明 |
| --- | --- | --- |
| 草刷工具 | `Assets/Editor/GrassBrush/` | Editor 草刷、Profile、测试、Shadowmask 采样、BattleMap 资源目录输出、Lightmap UV 保护、逐连通叶片岛根尖 Alpha 渐变和生成后单株草片剔除交接文档。 |
| 地表纹理刷工具 | `Assets/TerrainMaskBrush/` | TerrainMaskBrush、RGBA 地表 Mask、Outline Mask、预览 Shader 和测试。 |
| 环境工具 Shader | `Assets/Res/Shaders/Xxshader/Environment/` | `GrassBrushLit`、顶点二维 Value Noise 的 `GrassBrushWorldColorLit`，以及片元双层 3D Simplex 的 `GrassBrushPolygonNatureNoiseLit` 等独立环境 Shader。 |
| EnvLit Shader | `Assets/Res/Shaders/Xxshader/EnvLit/` | SampleProject EnvLit 实现同步为 Xx 自有入口，并包含 BlendDecal、CloudShadow、DecalGradient 等扩展。 |
| SampleProjectLit Shader | `Assets/Res/Shaders/Xxshader/SampleProjectLit/` | `SampleProject/PBR/SampleProjectLit`、`SampleProject/PBR/SampleProjectLitAlpha` 及其 HLSL。 |
| VFX Standard Shader | `Assets/Res/Shaders/Xxshader/VFX/` | `SampleProject/VFX_Standard` 及其完整运行时 HLSL。 |
| FBX 兼容材质预览 | `Assets/Editor/XxShaderLib/Tools/FbxMaterialPreview/` | 选择带 Mesh 的 FBX 时默认显示临时 URP Lit/Standard 预览，保留原贴图与颜色，不修改 FBX、正式材质、场景或业务 Shader。 |
| 固定视角 Reflection Probe 捕捉 | `Assets/Editor/ReflectionProbeReferenceCapture/` | 仅在本地烘焙时临时使用固定参考相机的视图矩阵，让边缘光和屏幕空间自发光按主相机效果写入 Baked Reflection Probe；运行时只读取烘焙 EXR。 |
| Xx 公共运行时依赖 | `Assets/Res/Shaders/Xx/Shader/` | 所有受管 Shader 共用的 `Common`、`Pass`、`Environment` HLSL。 |
| Xx Shader 编辑器依赖 | `Assets/Editor/XxShaderLib/` | `CustomPass_ShaderGUI`、`ShaderGUIBase`、PropertyDrawer、PBRSetup 和 Layer/Tag 工具。 |
| 部署包 | `release/` | `EnvLit_ReflectionDepthFade_20260716.unitypackage` 是统一目录迁移前的历史交付包；当前 Shader 完整版本以 `Xxshader`、`Xx/Shader`、`XxShaderLib` 三个 Assets 根为准。草刷与地表纹理笔刷包保持原用途。 |
| 资料 | `docs/` | 迁移清单、来源清单、交接说明、流程图和性能对照资料。 |

## Shader 菜单命名

EnvLit 同源重复入口已经合并，仓库只保留 Xx 自有 ShaderLab 入口；运行时依赖按 Xx_Shader 目录规则映射。QH、SampleProject 的独立 ShaderLab 名称保持不变：

- `Xx/Env_Lit`
- `Xx/Env_Lit_Alpha`
- `Xx/Env_Lit_Wave`
- `SampleProject/PBR/SampleProjectLit`
- `SampleProject/PBR/SampleProjectLitAlpha`
- `SampleProject/VFX_Standard`
- `SampleProject/Env/GrassBrushWorldColorLit`
- `SampleProject/Env/GrassBrushPolygonNatureNoiseLit`

## 来源仓库

本仓库由以下四个仓库的最新 HEAD 合并而来：

- `[私有来源引用已脱敏]`
- `[私有来源引用已脱敏]`
- `[私有来源引用已脱敏]`
- `[私有来源引用已脱敏]`

SampleProject Client 工程通常只作为依赖对照；只有用户明确批准时才做按文件映射的本地同步。SampleProject 中新增的外部 Editor 工具必须本地忽略，不提交、不推送。

## 使用建议

1. 将需要的 `Assets/` 子目录复制或合并到目标 Unity 工程。
2. 保持 `.meta` 文件与资源一起移动，避免 Unity GUID 丢失。
3. 使用受管 Shader 时，需要同时包含 `Assets/Res/Shaders/Xx/Shader/` 公共运行时依赖；需要自定义材质面板时还要包含 `Assets/Editor/XxShaderLib/`。
4. 修改 Shader / HLSL / C# 时保持 UTF-8 与 CRLF，避免 Unity 的换行警告。
5. 固定视角探针烘焙入口：先在 Hierarchy 选中目标 Reflection Probe，再执行 `Tools/Xx工具箱/固定视角 Reflection Probe 烘焙`。工具固定使用 `Camera_zhandou`；首次烘焙优先写入当前场景父目录下的同名光照数据子目录，即 `<场景目录>/<场景名>/`，与 `LightingData.asset` 放在一起，并使用 `ReflectionProbe-` 前缀。若工程没有该同名子目录才回退到 `.unity` 文件所在目录。
6. FBX 兼容预览无需菜单：在 Project 中选择带 `MeshRenderer` 或 `SkinnedMeshRenderer` 的 `.fbx` 根资源后，Inspector 默认选中“FBX兼容预览（不改材质）”；左键拖动旋转，滚轮缩放。
7. 草低频世界色差使用独立 `GrassBrushWorldColorLit`，保留原根尖渐变；推荐从 8 米色块、0.35 强度开始调整。默认强度 0，不会改变原颜色路径。
8. Polygon Nature 精确参考版使用独立 `GrassBrushPolygonNatureNoiseLit`：片元阶段计算小尺度和大尺度两次 3D Simplex，再用三种颜色及 `max(草贴图, 噪声颜色)` 合成。颜色链路只读取顶点 Alpha 作为根尖与风权重，不读取顶点 RGB，避免蓝色遮罩覆盖世界噪声。它比顶点二维版更接近参考效果，也明显更贵，应只给需要这种大范围三色变化的草材质使用。
9. 草刷根尖 Alpha 按每个连通叶片岛独立归一化；UV/法线接缝产生的同位置重复顶点会先在分析层合并，不修改源 Mesh 拓扑。旧草块需重新生成或单独重算 Alpha 才会获得新渐变。

## 维护入口

- 迁移清单：`docs/迁移清单.md`
- 来源仓库清单：`docs/来源仓库清单.txt`
- 草刷工具项目交接：`docs/GrassBrush_草刷工具当前项目详细交接文档_20260703.md`
- 地表纹理笔刷项目交接：`docs/TerrainMaskBrush_地表纹理笔刷项目交接文档_20260703.md`
- Xx_Shader 细节参考：`docs/Xx_Shader_详细交接说明_20260821.md`
- EnvLit 反射深度淡出修改说明：`docs/EnvLit反射深度淡出_修改说明_20260716.md`
- EnvLit 反射深度淡出 Unity 导入包：`release/EnvLit_ReflectionDepthFade_20260716.unitypackage`
