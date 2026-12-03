# Unity Mesh 地形雕刻工具

Unity Mesh 地形雕刻工具是一个面向美术和地编的 Unity Editor 工具项目，目标是从规则网格平面出发，通过 Scene 视图笔刷制作海岸缓坡、自然丘陵和连续断崖。

当前已完成首版 Unity 代码、可视化 EditorWindow、Scene 视图笔刷、曲线断崖、材质权重和版本化保存，并在 Unity 2022.3.57f1c2 通过 39 项 EditMode 测试。真实 Scene 手工操作、URP/HDRP 显示和 513 峰值内存仍待实机验收。

## 当前入口

- 设计规格：`docs/2026-08-12-Unity-Mesh地形雕刻工具设计.md`
- 实施计划：`docs/superpowers/plans/2026-08-12-Unity-Mesh地形雕刻工具实施计划.md`
- 项目交接：`Unity Mesh地形雕刻工具_详细交接说明_20260820.md`
- 源码：`Assets/Editor/XxTools/MeshTerrainSculptor/`
- Shader：`Assets/XxTools/MeshTerrainSculptor/Shaders/`
- 验证场景：`Assets/Scenes/MeshTerrainSculptorValidation.unity`
- 菜单：`Tools/Xx工具箱/Mesh地形雕刻工具`

## 安装与使用

1. 将本项目 `Assets/Editor/XxTools/MeshTerrainSculptor/` 和 `Assets/XxTools/MeshTerrainSculptor/` 合并到目标 Unity 工程的同名路径。
2. 从 `Tools/Xx工具箱/Mesh地形雕刻工具` 打开中文可视化窗口。
3. 点击“创建新会话资产”，设置画布宽度、长度、129/257/513 分辨率与海平面。
4. 点击“新建临时预览平面”，在 Scene 视图使用左键绘制；`Shift` 反向，`Ctrl` 临时平滑，`Esc` 取消当前笔画。
5. 使用“根据笔刷重建预览”查看非破坏性笔画结果；断崖区可添加控制点、翻转海侧并确认生成。
6. 选择可选自定义材质，点击“保存新版本”。输出自动进入当前场景的 `TerrainGenerated/<时间戳_vNNN>/`。

窗口分为画布、雕刻笔刷、断崖曲线和保存四区。预览对象使用 `DontSaveInEditor`，关闭窗口时销毁；正式保存不会覆盖旧版本。

## 已确认首版范围

- 新建规则网格画布，或复制已有 Mesh 并重采样为规则网格副本。
- 海岸过渡、丘陵、抬高、压低、平滑、平台化笔刷。
- 非破坏性笔刷记录与 Unity Undo/Redo。
- 先画曲线、再编辑控制点、最后确认生成的断崖工作流。
- 断崖由平坦高台边缘和独立侧面 Mesh 组成，侧面提供基础 UV 与独立材质槽。
- 普通地面支持 RGBA 控制贴图和顶点色两种材质权重，默认控制贴图。
- 内置管线、URP、HDRP 示例材质适配，并允许接入符合属性约定的自定义材质。
- 每次保存创建独立版本，不覆盖原始 Mesh 或旧版本资源。

## 明确不在首版范围

- 自动创建海水。
- MeshCollider、LOD 和运行时分块加载。
- 自动散布树木、草、石头或独立岩石模型。
- 直接雕刻任意拓扑 Mesh。
- 自动生成完整战斗关卡、道路、出生点或据点。

## 资源落点

工具部署源码位于本项目 `Assets/Editor/XxTools/MeshTerrainSculptor/`。这是可合并的 Unity Assets 交付包和最小验证工程，不是完整游戏工程。

插件在目标 Unity 工程生成的 Mesh、控制贴图、材质和参数数据必须写入：

`Assets/Res/Art/Maps/BattleMap/<当前场景名>/TerrainGenerated/<版本>/`

自定义材质必须具有 `_ControlMap`、`_Layer0`、`_Layer1`、`_Layer2`、`_Layer3` 属性。内置管线与 SRP 示例 Shader 已导入验证；URP/HDRP 实际显示仍需在对应可写工程验收。
