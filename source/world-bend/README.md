# Unity 世界弯曲形变烘焙导出工具

读取 SampleProject 当前 `WorldBendController` 写入的全局 Shader 参数，逐顶点复刻 `WorldBend.hlsl` 的 Spherical/Horizontal 形变，把画面中的弯曲固化到新 Mesh，并通过 Unity FBX Exporter 导出一个 FBX。

菜单：`Tools/Xx工具箱/World Bend形变烘焙导出器`

使用：选择一个或多个场景对象或父层级，确认 World Bend 已启用，填写输出名后点击“烘焙当前形变并导出 FBX”。

输出固定进入：

`Assets/Res/Art/Maps/BattleMap/<当前场景名>/Models/<时间戳_名称>/`

工具使用 Editor MeshData 快照读取关闭 Read/Write 的静态 Mesh，保留子网格、UV、颜色和材质槽；新 Mesh 使用世界坐标并重算法线/切线。对单轴或奇数轴负缩放对象，工具会根据 `localToWorld.determinant < 0` 自动修正三角面绕序，避免归一化 Transform 后出现反面。源 Mesh、FBX、材质和场景对象不修改。

当前验证：Unity 2022.3.57f1c2 隔离 EditMode 16/16 Passed；SampleProject UnityMCP 刷新后 Editor 非编译/非更新，WorldBend 相关 Console error 为 0；正式项目与 SampleProject 13/13 文件 SHA-256 一致。实际捕鱼场景重新导出与 3ds Max 导入仍待操作验收。
