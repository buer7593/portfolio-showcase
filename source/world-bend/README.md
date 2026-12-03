# Unity 世界弯曲导出

将场景弯曲效果固化进网格顶点，并对负缩放导致的三角形索引绕序作校正。源码摘录包含顶点、颜色和 UV 通道的烘焙过程。

代码需要 Unity 编辑器和相应宿主类型。

## 文件

- [WorldBendWinding.cs](source/WorldBendWinding.cs)
- [WorldBendMeshBakerExcerpt.cs](source/WorldBendMeshBakerExcerpt.cs)
