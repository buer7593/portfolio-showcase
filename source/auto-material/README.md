# Unity 自动赋予材质贴图

这是一个 Unity 编辑器提效工具，用来解决 3ds Max 多维子材质模型导入 Unity 后，材质槽名称丢失、Element 难识别、贴图需要手动匹配的问题。

工具会根据模型 SubMesh 的 UV 象限创建或复用材质球，再从同级 `Texs` 目录自动匹配贴图，并把材质赋回 `Mesh Renderer` 的 Element。它也提供 Element 彩色预览、手动映射和模型色差诊断功能，方便处理自动规则覆盖不了的特殊模型。

## 适用场景

- Max 模型使用多维子材质，导入 Unity 后 Element 数量还在，但材质名丢失。
- 场景目录中有 `Models`、`Mats`、`Texs` 等固定资源目录。
- 需要批量创建 `SampleProject/Env_Lit` 材质，并自动匹配 `_D`、`_Mask`、`_N` 等贴图。
- 同材质同贴图仍出现色差，需要快速对比 Renderer、Mesh、Material 差异。

## 功能概览

- 按 UV 象限创建或复用 `SampleProject/Env_Lit` 材质。
- 自动从 `Mats` 同级的 `Texs` 目录匹配贴图。
- 支持 `_BaseMap`、`_MaskMap`、`_BumpMap` 自动赋值。
- 法线贴图匹配成功后自动启用 `_NORMALMAP`。
- 支持 `Scene_` 前缀兼容。
- 支持 `wujian/wujuan` 这类一字差异容错，同时避免 `qizi/bazi` 这类误匹配。
- 支持 Element 单项预览、全部彩色预览、手动映射。
- 支持两个模型的色差诊断，并优先输出差异摘要。

## 菜单入口

```text
Tools/Xx工具箱/Unity自动赋予材质贴图
```

## 推荐目录结构

```text
场景目录
├─ Models
├─ Mats
├─ Prefabs
└─ Texs
```

工具会优先根据选中材质或选中模型推导 `Mats` 目录，再从 `Mats` 的同级目录查找 `Texs`。

## 安装方式

方式一：导入发布包

```text
release/Unity自动赋予材质贴图.unitypackage
```

方式二：手动复制脚本

```text
Assets/Editor/AssetTools/UnityAutoMaterialTextureWindow.cs
```

放入 Unity 工程后等待编译完成，再从菜单打开工具。

## 常用流程

### 场景刚从 Max 导入后

1. 选中场景里的模型对象。
2. 打开工具窗口。
3. 确认 `Mats` 目录正确。
4. 点击 `按UV象限创建Env_Lit材质`。
5. 如贴图没有完全匹配，再点击 `自动匹配Texs贴图`。

### 只给已有材质重新找贴图

1. 在 Project 面板选中一个或多个材质球，或选中已经挂有材质的场景模型。
2. 点击 `自动匹配Texs贴图`。
3. 工具会优先处理选中的材质；如果没有选中材质，则处理选中模型身上的材质。

### Element 顺序不确定时

1. 选中场景模型。
2. 展开 `Element手动修复`。
3. 点击 `刷新 Element`。
4. 使用 `预览` 或 `全部彩色预览` 判断每个 Element 对应模型哪一块。
5. 手动拖入正确材质。
6. 点击 `应用映射`。

## 匹配规则

### UV 象限

```text
1001 = 第一象限
1002 = 第二象限
1003 = 第三象限
1011/1012/1013 = 上一行象限
```

多象限模型材质命名：

```text
模型名_1001.mat
模型名_1002.mat
模型名_1003.mat
```

单象限模型材质命名：

```text
模型名.mat
```

### 贴图属性

```text
_BaseMap  <-  _D / _BaseColor / _BaseMap / _Albedo / _Diffuse / _Color
_MaskMap  <-  _Mask / _M / _ORM / _MRA
_BumpMap  <-  _N / _Normal / _NormalMap
```

匹配时会综合判断：

- 场景前缀是否一致
- UV 象限是否一致
- 材质字段是否一致或足够接近
- 贴图类型是否能对应到材质属性

## 仓库结构

```text
Assets/Editor/AssetTools/UnityAutoMaterialTextureWindow.cs
docs/Unity自动赋予材质贴图_说明.md
docs/images/Unity自动赋予材质贴图流程图.png
release/Unity自动赋予材质贴图.unitypackage
scripts/test-material-key-compat.ps1
```

当前统一归档目录：

```text
[本地路径已脱敏]
```

## 验证

仓库内提供一个轻量回归检查脚本，用于确认材质字段容错逻辑不会再次把 `qizi` 错配到 `bazi`：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-material-key-compat.ps1
```

## 注意事项

- 目标工程需要存在 `SampleProject/Env_Lit` Shader。
- 工具不会覆盖已有同名材质，会优先复用。
- 自动贴图匹配要求 `Mats` 与 `Texs` 同级。
- 建议选中场景里的模型对象，而不是只选 Project 面板里的 FBX。
- 彩色预览会临时替换 Renderer 材质，可使用 `恢复原材质` 或 Ctrl+Z 撤回。
