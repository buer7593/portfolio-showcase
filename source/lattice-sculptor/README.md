# Unity Mesh 晶格弯曲与笔刷雕刻工具

这是一个面向美术和地编的 Unity 2022.3 Editor 插件。它可以把一个层级或多个静态 `MeshFilter` 合并成不覆盖源资源的临时工作 Mesh，通过类似 3ds Max FFD Box 的三维晶格直接改变顶点，并使用表面法线笔刷继续鼓起、凹陷、平滑或还原，最后保存新 Mesh 并导出单对象 FBX。

## 安装与入口

将 `Assets/Editor/XxTools/MeshLatticeSculptor/` 合并到目标 Unity 工程的 Editor 目录。菜单入口：

`Tools/Xx工具箱/Mesh晶格弯曲与笔刷雕刻工具`

目标工程需要 Unity FBX Exporter 4.x；SampleProject 当前为 4.2.1。

## 使用

1. 选择一个层级或多个带 `MeshFilter + MeshRenderer` 的静态对象。
2. 打开工具，设置晶格 X/Y/Z 数量（每轴 2–8），点击“创建合并工作 Mesh”。
3. 在 Scene 视图空白处拖框选择晶格点；`Shift` 追加、`Ctrl/Cmd` 减选，选中点显示为橙色，拖动选区中心移动手柄即可整体变形。
4. 选择 Inflate、Deflate、Smooth 或 Restore，调整半径和强度后在模型表面拖动。
5. 保存场景后点击“保存新 Mesh 并导出 FBX”。

生成资源进入：

`Assets/Res/Art/Maps/BattleMap/<当前场景名>/MeshDeformerGenerated/<时间戳_名称_vNNN>/`

## 安全边界

- 不覆盖源 FBX、源 Mesh、Prefab 或旧版本。
- 支持关闭 Read/Write 的静态 Mesh；通过 Editor 只读 MeshData 快照读取，不修改 ModelImporter 或重新导入源 FBX。
- 首版只支持静态 Mesh，不支持 SkinnedMeshRenderer、Terrain、自动焊接、重拓扑、碰撞和 LOD。
- 工作对象与拾取 Collider 都是 `DontSaveInEditor` 临时对象。
- FBX 保留单对象几何与材质槽，不承诺转换 Unity Shader 为 Max 材质网络。

## 当前验证

- Unity 2022.3.57f1c2 隔离工程 EditMode：15/15 Passed；覆盖关闭 Read/Write、框选追加/减选以及群组移动仅影响选中点。
- SampleProject 本地插件 56/56 文件 SHA-256 一致，UnityMCP 刷新后编辑器非编译/非更新，`MeshLattice` Console error 为 0。
- SampleProject 的窗口枚举受工程既有 Roslyn `ReflectionTypeLoadException` 阻塞；真实 Scene 连续拖动手感、实际 FBX 生成和 3ds Max 导入仍待人工验收。
