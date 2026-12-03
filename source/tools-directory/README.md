# Unity 提效工具统一目录

[小风工具箱 Max 本批发布与通知](<小风工具箱/Max/本批发布协同.md>)

正式入口：`<本机路径>`  
浏览器入口：`index.html`  
协作指南：`AGENTS.md`  
项目目录与状态索引：`项目注册表.json`<br>
插件组合契约：`插件组合配置.json`<br>
插件组合清单：`插件组合清单.md`<br>
根仓库远端：`<私有地址>`

这里是提效工具目录治理与 submodule 伞仓库。根仓库管理规则、项目注册表、插件组合契约、生成入口和检查脚本；工具源码、部署包和大体量资料资产由对应 submodule 仓库维护。

`<本机路径>` 是本机推荐管理位置；其他电脑可以 clone 到任意目录。同步器会从自身所在位置向上自动识别根仓库，不要求路径必须是 `<本机路径>`。

## 拉取方式

首次拉取完整工具目录：

```powershell
git clone --recurse-submodules <私有地址>
```

已拉取根仓库后补齐工具：

```powershell
git submodule update --init --recursive
```

更新某个工具后，需要回到根仓库提交 submodule 指针，根仓库记录的是固定版本，不会自动跟随子仓库最新提交。

## 桌面同步器

人工日常操作可双击正式桌面软件处理拉取、提交和 submodule 指针更新：

```powershell
提效工具目录同步器\工具目录同步器\提效工具目录同步器.exe
```

在其他电脑上，只要 EXE 位于该 clone 仓库的 `提效工具目录同步器\工具目录同步器\` 下，双击后会自动识别实际 clone 根目录。命令行调试时也可用 `--root <根仓库路径>` 手动指定。

窗口内提供 `刷新状态`、`治理检查`、`生成入口文档`、`拉取最新远端`、`提交并推送`、`推送选中仓库`、`打开日志目录`、`打开工具目录`。`拉取最新远端` 会先更新根仓库，再把所有 submodule 严格同步到根仓库记录的固定提交，不会自动追踪各子仓库 `main/master` 最新提交；拉取后显示 `DETACHED HEAD` 属于固定版本的正常状态。`提交并推送` 会先弹出全量待提交清单，确认后逐个提交并推送子仓库，最后自动回到根仓库提交并推送 submodule 指针。`推送选中仓库` 只处理表格当前选中的 `ROOT` 或单个 submodule；选中 submodule 时只提交该子仓库并回根仓库提交对应指针，选中 `ROOT` 时只提交根仓库治理文件。

项目治理使用独立 CLI，只负责检查和入口生成，不执行 Git 提交或推送：

```powershell
python 提效工具目录同步器\项目治理.py check --changed
python 提效工具目录同步器\项目治理.py check --all
python 提效工具目录同步器\项目治理.py generate
```

同步器 CLI 保留为 Git/submodule 维护入口；Codex 获得明确发布授权后可直接使用原生 Git，不要求经过同步器：

```powershell
python 提效工具目录同步器\工具目录同步器.py status
python 提效工具目录同步器\工具目录同步器.py doctor
python 提效工具目录同步器\工具目录同步器.py generate
python 提效工具目录同步器\工具目录同步器.py pull
python 提效工具目录同步器\工具目录同步器.py push
```

构建 GUI EXE 使用 `提效工具目录同步器\构建工具目录同步器.ps1`；如需调试版 CLI EXE，可执行 `提效工具目录同步器\构建工具目录同步器.ps1 -BuildCli`。

## 仓库管理方式

- 根仓库直接跟踪：`AGENTS.md`、`项目注册表.json`、`插件组合配置.json`、`插件组合清单.md`、`README.md`、`index.html`、`.gitignore`、`.gitattributes`、`.gitmodules`、`工具项目清单.md`、`远端状态清单.md`、`提效工具目录同步器/检查工具目录状态.ps1`、`提效工具目录同步器/项目治理.py`、`提效工具目录同步器/工具目录同步器.py`、`提效工具目录同步器/工具目录同步器_GUI.py`、`提效工具目录同步器/构建工具目录同步器.ps1`、`提效工具目录同步器/tests/`、`提效工具目录同步器/提效工具目录同步器_详细交接说明_20260804.md`、`提效工具目录同步器/工具目录同步器/提效工具目录同步器.exe`、`TA成长路线与知识体系/`、`路径乱码修复/`、`项目智能工作流中枢/`、`周报整理规则技能/`。
- Submodule 管理：27 个顶层工具或资料目录。
- 当前真实顶层项目/资料单元：32 个。其中 27 个 Submodule、5 个根仓库直接跟踪单元。
- 本地忽略：`.agents/`、`.codex/`。

## 近期活跃与待验收

<!-- BEGIN GENERATED:readme-recent -->
生成日期：2026-11-30。本表由 `项目注册表.json` 生成，版本、交付成熟度和验收状态分列维护。

| 项目 | 生命周期 | 交付成熟度 | 验收 | 版本 | 当前状态 | 下一步 | 入口 | 交接 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Codex中文编码治理 | 维护 | 可安装 | 局部通过 | — | 可使用；独立私有仓库，安装包使用 Git LFS 管理。 | 在另一台 Windows 电脑复核安装包、PowerShell 编码基线和 Git LFS 拉取流程。 | [入口](<Codex中文编码治理/README.md>) | [交接](<Codex中文编码治理/Codex中文编码治理_详细交接说明_20260729.md>) |
| 图片物体尺寸估算工具 | 活跃 | 可构建 | 局部通过 | v1.2.0 | 可构建、可启动，待真实视觉模型 API 联调。 | 接入真实视觉模型 API，验证含参照物和无参照物两类尺寸估算。 | [入口](<图片物体尺寸估算工具/README.md>) | [交接](<图片物体尺寸估算工具/图片物体尺寸估算工具_详细交接说明_20260721.md>) |
| 美术需求工作流工具 | 活跃 | 已实机验证 | 局部通过 | v0.8.3 | 可运行；独立项目页面与进入后显示的迭代空间已分离。 | 继续按真实项目数据验证项目页、迭代页和报表口径的一致性。 | [入口](<美术需求工作流工具/README.md>) | [交接](<美术需求工作流工具/美术需求工作流工具_详细交接说明_20260729.md>) |
| Unity全局调色工具 | 活跃 | 已实机验证 | 局部通过 | v0.9.5 | 五阶段优化完成，结构重构通过 Unity 实机编译与 29 项定向测试；仍待用户最终验收。 | 完成用户最终验收，并在下一次实际改动后更新日期化交接文档。 | [入口](<Unity全局调色工具/README.md>) | [交接](<Unity全局调色工具/docs/Unity全局调色工具_详细交接说明_20260724.md>) |
| Unity一键导入SubstancePainter工具 | 活跃 | 可安装 | 局部通过 | — | 可部署，已加入 Substance Painter 9877 端口重复绑定防护，待 SP 实机联调。 | 在 Substance Painter 实机完成新建项目、BaseColor 铺设和端口复用验收。 | [入口](<Unity一键导入SubstancePainter工具/README.md>) | [交接](<Unity一键导入SubstancePainter工具/资料汇总/Unity一键导入SubstancePainter工具_详细交接说明_20260729.md>) |
| AFK2石材材质包 | 孵化 | 资料 | 未验收 | — | 已拉取，待本地验证和整理。 | 在 Substance Painter 中完成材质包本地验证，并补齐正式交接文档。 | [入口](<AFK2石材材质包/AFK2石头母材质制作包/README.md>) | [交接](<AFK2石材材质包/AFK2石头母材质制作包/README.md>) |
| Unity材质贴图风格化工具 | 活跃 | 可安装 | 局部通过 | — | 可部署，工具从 Unity Editor 独立连接本地 ComfyUI 服务。 | 完成 Unity 到 ComfyUI 的真实贴图生成验收，清理未使用的 BlenderPath 遗留字段，并生成项目名加日期的正式交接。 | [入口](<Unity材质贴图风格化工具/README.md>) | [交接](<Unity材质贴图风格化工具/docs/交接说明.md>) |
| Xx_Shader | 活跃 | 可安装 | 局部通过 | — | 可部署，是草刷、顶点二维世界色差、Polygon Nature 双层 3D 世界噪声、地表纹理刷、FBX 兼容预览、Shadowmask、EnvLit 等 Shader 与 Editor 工具的统一维护入口。 | 由美术在目标草场景调整 Polygon Nature 三色与两级尺度，并在目标设备对比片元双层 3D Simplex 和顶点二维 Value Noise 的 GPU 时间与视觉收益；升级 Unity 大版本时复核 Inspector 内部预览字段。 | [入口](<Xx_Shader/README.md>) | [交接](<Xx_Shader/docs/Xx_Shader_详细交接说明_20260821.md>) |
| Blender后台处理插件底座 | 活跃 | 可构建 | 局部通过 | — | 后台调用骨架可跑通，贴图重映射任务已内置真实烘焙脚本。 | 使用真实项目资产完成一次端到端后台烘焙验证。 | [入口](<Blender后台处理插件底座/README.md>) | [交接](<Blender后台处理插件底座/Blender后台处理插件底座_详细交接说明_20260723.md>) |
| Unity贴图重映射工具 | 活跃 | 可安装 | 局部通过 | — | 可部署，可将来源模型 BaseColor 重映射到接收模型已有 UV。 | 使用真实单图与批量合图样例复核输出路径、灰底和 UV 重映射结果。 | [入口](<Unity贴图重映射工具/README.md>) | [交接](<Unity贴图重映射工具/docs/Unity贴图重映射工具_详细交接说明_20260722.md>) |
| Max贴图重映射工具 | 活跃 | 可安装 | 阻塞 | v1.1.0_max_native_rtt | 原生结构、静态测试与 Max 2022 加载通过；真实 RTT 尚未生成输出。 | 定位并修复真实 RTT 无输出问题，然后进行一次接收模型贴图烘焙验收。 | [入口](<Max贴图重映射工具/README.md>) | [交接](<Max贴图重映射工具/Max贴图重映射工具_详细交接说明_20260723.md>) |
| 钉钉周报直写工具 | 维护 | 已实机验证 | 通过 | 0.1.0 | 真实模板预览、正式提交和详情回查通过，PowerShell 5.1 序列化卡死已修复。 | 维持默认预览和明确确认双重保护，并在模板字段变化时重新验证。 | [入口](<钉钉周报直写工具/README.md>) | [交接](<钉钉周报直写工具/钉钉周报直写工具_详细交接说明_20260725.md>) |
| Unity → 3ds Max 的桥接工具 | 维护 | 可安装 | 局部通过 | 1.2.3 | 可部署，覆盖导入时保留已有场景实例材质。 | 完成一次 Unity 导出到 Max 覆盖导入验收，并合并或清理旧交接候选。 | [入口](<小风工具箱/Max/Unity → 3ds Max 的桥接工具/UnityToMaxBridge_最新部署包.zip>) | [交接](<小风工具箱/Max/Unity → 3ds Max 的桥接工具/UnityToMaxBridge_项目交接与更新日志.md>) |
| 3ds Max MCP工具 | 维护 | 已实机验证 | 通过 | 1.0.5 | 独立私有仓库；Codex MCP 注册与 116 个工具握手已验证。 | 按需维护 MCP 工具协议兼容性，并继续禁止向第三方 upstream 推送。 | [入口](<小风工具箱/Max/3ds Max MCP工具/README.md>) | [交接](<小风工具箱/Max/3ds Max MCP工具/3ds Max MCP工具_详细交接说明_20260723.md>) |
| Max楼梯与路径建模提效工具 | 维护 | 可安装 | 局部通过 | — | 可使用，脚本由独立 Submodule 管理。 | 按脚本模块维护最小回归样例，并在新增功能后更新正式交接。 | [入口](<Max楼梯与路径建模提效工具/README.md>) | [交接](<Max楼梯与路径建模提效工具/docs/Max楼梯与路径建模提效工具_详细交接说明_20260711.md>) |
| Max低模匹配高模工具 | 维护 | 已实机验证 | 局部通过 | 1.2.0_blender_backend / 1.2.0_max_native | Blender 后端为默认入口并已通过实机探针；Max 原生后端保留为独立备用。 | 后续修改时分别回归 Blender 默认入口和 Max 原生备用入口，避免共享 globals 或结果后缀。 | [入口](<Max低模匹配高模工具/README.md>) | [交接](<Max低模匹配高模工具/资料汇总/Max低模匹配高模工具_详细交接说明_20260724.md>) |
| Max优化三角面工具 | 活跃 | 可安装 | 未验收 | 1.0.0 | 本地可部署，待 3ds Max 实机验证。 | 完成一次 3ds Max 真实模型优化验证，并生成符合当前命名规则的正式交接文档。 | [入口](<小风工具箱/Max/Max优化三角面工具/README.md>) | [交接](<小风工具箱/Max/Max优化三角面工具/资料汇总/项目详细交接说明_20260617_继续对话.md>) |
<!-- END GENERATED:readme-recent -->

## 工具总索引

<!-- BEGIN GENERATED:readme-index -->
| 项目 | 分类 | 管理方式 | 生命周期 | 交付成熟度 | 验收 | 主要内容 | 快速入口 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `小风工具箱/Max/3ds Max MCP工具/` | Max | Submodule | 维护 | 已实机验证 | 通过 | 包含 3ds Max MCP server、native bridge、Python / uv 环境、skills、tests 和安装脚本；第三方来源仅保留为 upstream。 | [入口](<小风工具箱/Max/3ds Max MCP工具/README.md>) |
| `小风工具箱/Max/Max优化三角面工具/` | Max | Submodule | 活跃 | 可安装 | 未验收 | 手动优化当前选中对象的三角面，不接入 Unity 自动导入监听，也不自动导出或回写 Unity。 | [入口](<小风工具箱/Max/Max优化三角面工具/README.md>) |
| `Max低模匹配高模工具/` | Max | Submodule | 维护 | 已实机验证 | 局部通过 | 默认通过 Blender Shrinkwrap 投射低模，Max 原生 MeshProjIntersect/Laplacian 使用独立入口；高模只读、低模拓扑保持不变。 | [入口](<Max低模匹配高模工具/README.md>) |
| `Max楼梯与路径建模提效工具/` | Max | Submodule | 维护 | 可安装 | 局部通过 | 提供楼梯、弧形踏步、侧墙参考边、沿路径排队及配套建模提效脚本。 | [入口](<Max楼梯与路径建模提效工具/README.md>) |
| `Max贴图重映射工具/` | Max | Submodule | 活跃 | 可安装 | 阻塞 | 使用 3ds Max 原生 Projection 与 Render To Texture，将来源模型 BaseColor 烘焙到接收模型已有 UV。 | [入口](<Max贴图重映射工具/README.md>) |
| `灵狐命名器/` | Max | Submodule | 维护 | 可安装 | 局部通过 | 3ds Max 命名器相关工具说明与周报展示资料。 | [入口](<灵狐命名器/README.md>) |
| `AFK2石材材质包/` | Substance / 材质资源 | Submodule | 孵化 | 资料 | 未验收 | 包含 AFK2 石头母材质参数、Substance Painter 应用资料、制作手册和验收清单。 | [入口](<AFK2石材材质包/AFK2石头母材质制作包/README.md>) |
| `SubstancePainter社区MCP/` | Substance / 材质资源 | Submodule | 维护 | 可安装 | 局部通过 | 保留 Substance Painter 社区 MCP 审查、安全白名单插件来源、安装交接和部署资料。 | [入口](<SubstancePainter社区MCP/README.md>) |
| `Unity Mesh地形雕刻工具/` | Unity / Shader | Submodule | 活跃 | 可构建 | 局部通过 | 从规则平面或已有 Mesh 的重采样副本出发，通过海岸过渡、丘陵和通用笔刷雕刻起伏地面，并用可编辑曲线生成独立断崖侧面 Mesh。 | [入口](<Unity Mesh地形雕刻工具/README.md>) |
| `Unity Mesh晶格弯曲与笔刷雕刻工具/` | Unity / Shader | Submodule | 活跃 | 可构建 | 局部通过 | 将多个静态 Mesh 合并为不覆盖源资源的工作 Mesh，通过类似 3ds Max FFD Box 的三维晶格直接弯曲顶点，并用表面法线笔刷继续控制局部起伏。 | [入口](<Unity Mesh晶格弯曲与笔刷雕刻工具/README.md>) |
| `UnityMCP常驻监控/` | Unity / Shader | Submodule | 维护 | 已实机验证 | 局部通过 | 用于守护 Unity MCP 连接、阻止 AssetImportWorker 抢占端口登记、处理 Codex 客户端预期断连日志，并保留旧版 HTTP 后台状态与常驻任务维护入口。 | [入口](<UnityMCP常驻监控/README.md>) |
| `Unity世界弯曲形变烘焙导出工具/` | Unity / Shader | Submodule | 活跃 | 已实机验证 | 局部通过 | 读取当前 World Bend Shader 全局参数，将画面中的 Spherical 或 Horizontal 世界坐标弯曲固化到新 Mesh，并导出供 3ds Max 使用的 FBX。 | [入口](<Unity世界弯曲形变烘焙导出工具/README.md>) |
| `Unity全局调色工具/` | Unity / Shader | Submodule | 活跃 | 已实机验证 | 局部通过 | 对场景 MeshRenderer 的 BaseColor 进行全局调色，支持 GPU 预览、颜色空间诊断、分帧保存、崩溃恢复、保护贴图和 Undo 恢复。 | [入口](<Unity全局调色工具/README.md>) |
| `Unity场景性能检测器/` | Unity / Shader | Submodule | 维护 | 可安装 | 局部通过 | 面向 Unity 场景性能检测和地编验证，附带 Shadow 代理网格合并、材质贴图路径查看及贴图导入上限本地切换脚本。 | [入口](<Unity场景性能检测器/README.md>) |
| `Unity材质贴图风格化工具/` | Unity / Shader | Submodule | 活跃 | 可安装 | 局部通过 | 通过本地 ComfyUI 服务生成风格化 BaseColor 与 Ramp 贴图，不依赖 Blender 后台处理插件底座。 | [入口](<Unity材质贴图风格化工具/README.md>) |
| `Unity自动光滑组工具目录/` | Unity / Shader | Submodule | 维护 | 可安装 | 局部通过 | Unity 自动光滑组插件及其部署包、安装说明和流程资料。 | [入口](<Unity自动光滑组工具目录/README.md>) |
| `Unity自动赋予材质贴图/` | Unity / Shader | Submodule | 维护 | 可安装 | 局部通过 | 在 Unity 中自动识别并赋予材质贴图。 | [入口](<Unity自动赋予材质贴图/release/Unity自动赋予材质贴图.unitypackage>) |
| `Unity贴图重映射工具/` | Unity / Shader | Submodule | 活跃 | 可安装 | 局部通过 | 自动读取来源模型 BaseColor，通过 Blender 后台烘焙到接收模型 UV，支持单图和批量合图输出。 | [入口](<Unity贴图重映射工具/README.md>) |
| `Xx_Shader/` | Unity / Shader | Submodule | 活跃 | 可安装 | 局部通过 | 统一维护草刷、独立顶点二维 Value Noise 与片元双层 3D Simplex 草色变体、地表纹理刷、FBX 兼容材质预览、Shadowmask、Xx/Disney Shader、VFX Standard 及公共 HLSL、ShaderGUI 和 PropertyDrawer 依赖。 | [入口](<Xx_Shader/README.md>) |
| `场景构图检测器/` | Unity / Shader | Submodule | 维护 | 可安装 | 局部通过 | 用于 Unity 场景尺度与构图检查，提供 SceneScaleAuditor 编辑器插件及示例资料。 | [入口](<场景构图检测器/README.md>) |
| `Blender后台处理插件底座/` | 跨软件管线 | Submodule | 活跃 | 可构建 | 局部通过 | 统一 Blender 后台启动、JSON 入参、日志回传、结果输出以及 Unity、Max 和本地触发入口。 | [入口](<Blender后台处理插件底座/README.md>) |
| `小风工具箱/Max/Unity → 3ds Max 的桥接工具/` | 跨软件管线 | Submodule | 维护 | 可安装 | 局部通过 | 提供 Unity 导出、3ds Max 自动导入和覆盖导入保留材质的跨软件桥接流程。 | [入口](<小风工具箱/Max/Unity → 3ds Max 的桥接工具/UnityToMaxBridge_最新部署包.zip>) |
| `Unity一键导入SubstancePainter工具/` | 跨软件管线 | Submodule | 活跃 | 可安装 | 局部通过 | Unity 生成任务包并调用 Painter 安全插件，以白名单命令新建工程和铺设 BaseColor。 | [入口](<Unity一键导入SubstancePainter工具/README.md>) |
| `智能网格资产生成流程/` | 跨软件管线 | Submodule | 活跃 | 可安装 | 局部通过 | 整合 Tripo/Hunyuan 智能网格生成、Unity 编辑器插件和 Blender 后台处理流程。 | [入口](<智能网格资产生成流程/插件声明.md>) |
| `美术需求工作流工具/` | 跨软件管线 | Submodule | 活跃 | 已实机验证 | 局部通过 | 采用 TAPD 浅色高密度界面，维护全局工作台、项目、迭代、需求、工作项、质量、报表、知识库和需求整理导出闭环。 | [入口](<美术需求工作流工具/README.md>) |
| `项目智能工作流中枢/` | 跨软件管线 | RootTracked | 孵化 | 资料 | 未验收 | 维护星仔多 Agent 调度中台和项目智能工作流中枢方案，后续实现按具体接入决定。 | [入口](<项目智能工作流中枢/README.md>) |
| `Codex中文编码治理/` | 通用工具与资料 | Submodule | 维护 | 可安装 | 局部通过 | 检测 UTF-8、BOM、GBK 与常见乱码风险，并提供 Windows PowerShell 编码基线、异机部署、验证和修复规范。 | [入口](<Codex中文编码治理/README.md>) |
| `MagiHub源码/` | 通用工具与资料 | Submodule | 活跃 | 可构建 | 局部通过 | 统一管理模型供应商、账号、路由、API 密钥和用量。提供桌面客户端、Web 管理后台及模型调用网关。 | [入口](<MagiHub源码/README.md>) |
| `TA成长路线与知识体系/` | 通用工具与资料 | RootTracked | 维护 | 资料 | 通过 | 面向场景地编转 TA 的学习路线、能力结构和知识体系资料。 | [入口](<TA成长路线与知识体系/场景地编转TA学习路线.md>) |
| `周报整理规则技能/` | 通用工具与资料 | RootTracked | 维护 | 可安装 | 通过 | 以上次正式周报输出节点为统计起点，区分新工具开发日志和已有工具更新日志，并统一输出结构。 | [入口](<周报整理规则技能/README.md>) |
| `图片分块AI细化自由画布/` | 通用工具与资料 | Submodule | 活跃 | 可安装 | 局部通过 | 通过自由画布把大图自动或手动切成多个带重叠的小图，支持外部或可选平台 AI 细化后回导校验、统一倍率识别和完整拼接。 | [入口](<图片分块AI细化自由画布/README.md>) |
| `图片批量命名工具/` | 通用工具与资料 | Submodule | 维护 | 可安装 | 局部通过 | 用于 Windows 本地图片文件的批量重命名。 | [入口](<图片批量命名工具/README.md>) |
| `图片物体尺寸估算工具/` | 通用工具与资料 | Submodule | 活跃 | 可构建 | 局部通过 | 拖入单张图片并结合可选已知尺寸参照物，通过视觉模型估算物体宽、高、深度区间和置信度。 | [入口](<图片物体尺寸估算工具/README.md>) |
| `提效工具目录同步器/` | 通用工具与资料 | RootTracked | 活跃 | 已实机验证 | 通过 | 根伞仓库 Git/submodule 同步工具，处理固定指针拉取、状态检查、选中或全量提交推送；独立治理模块校验项目注册表和插件整合契约，区分源码副本与运行依赖并生成统一入口，也可由 GUI 便捷调用。 | [入口](<提效工具目录同步器/工具目录同步器/提效工具目录同步器.exe>) |
| `路径乱码修复/` | 通用工具与资料 | RootTracked | 维护 | 资料 | 局部通过 | 记录中文路径乱码修复、旧缓存迁移和后续清理注意事项。 | [入口](<路径乱码修复/路径乱码修复交接说明_2026-06-30.md>) |
| `钉钉周报直写工具/` | 通用工具与资料 | Submodule | 维护 | 已实机验证 | 通过 | 通过钉钉官方 DingTalk Workspace CLI 读取日志模板、生成周报预览，并在明确确认后安全创建日志。 | [入口](<钉钉周报直写工具/README.md>) |
| `项目提效工具视频演示/` | 通用工具与资料 | Submodule | 维护 | 资料 | 通过 | 集中维护项目提效工具的演示视频、PPT、压缩包和抽帧素材，不作为工具源码项目。 | [入口](<项目提效工具视频演示/README.md>) |
<!-- END GENERATED:readme-index -->

## 维护规则

1. 新工具先建立中文语义项目目录，再放源码、工程资源、部署包和说明文档。
2. 新建 GitHub 仓库必须有中文介绍：GitHub description、README 首段、根清单都要写清用途。
3. 项目提效工具相关对话中，不要在 C 盘创建新的文档资料或工具交付物。
4. 能归属到已有工具的资料，必须放回所属项目目录，不新建长期归档层。
5. 新增或更新工具后更新当日交接，按实际事实更新 `项目注册表.json`；组合、外部运行时或唯一源码归属变化时同步更新 `插件组合配置.json`，再运行治理模块 `generate` 和 `check --changed`；只有长期协作规则变化时才修改 `AGENTS.md`。
6. 中文 Markdown、HTML 和路径校验必须使用 UTF-8。
