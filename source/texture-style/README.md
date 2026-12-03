# Unity 材质贴图风格化工具

独立 Unity Editor 工具。当前主方向是 **Unity + ComfyUI 的 AI BaseColor 贴图风格化处理器**：Unity 负责选材质、读取 BaseColor、提交 ComfyUI 任务、导入结果和 SceneView 临时预览；ComfyUI 负责把 BaseColor 做成保形手绘风格化贴图。

这不是 Shader 参数面板，也不是 Substance/Painter 插件封装。第一版只处理单张 BaseColor，默认输出新 PNG，不覆盖原贴图、不修改原材质。

## 菜单入口

```text
Tools/Xx工具箱/材质贴图风格化工具
```

## 当前能力

- 输入预览对象/Prefab、原材质、BaseColor。
- 自动从材质读取 `_BaseMap` 或 `_MainTex`。
- 连接本机 ComfyUI：默认 `http://127.0.0.1:8188`。
- 通过 ComfyUI API 上传 BaseColor，提交 img2img 工作流。
- 默认保形手绘提示词，低重绘强度，尽量保留 UV 布局和材质结构。
- 输出 `<原贴图名>_AIStylized.png`。
- 输出目录沿用项目贴图结构，优先落到同级 `Texs`。
- 通过 `MaterialPropertyBlock` 临时预览输出贴图，不替换 `sharedMaterials`。

## 外部 AI 底座

外部工具和模型不放入 Unity `Assets`，统一放在：

```text
[本地路径已脱敏]
```

关键脚本：

```text
外部AI贴图风格化底座\Install-ComfyTextureStylizer.ps1
外部AI贴图风格化底座\Start-ComfyTextureStylizer.ps1
外部AI贴图风格化底座\BaseColor保形手绘工作流说明.md
```

安装脚本会尝试下载 ComfyUI Windows portable 和默认 SD1.5 fp16 checkpoint。模型文件较大，下载时间取决于网络。

## 重要边界

- 第一版只做单张 BaseColor。
- 第一版不处理 Normal、Roughness、Metallic、AO。
- 第一版不做批量。
- 第一版不训练模型，不接云端服务。
- 第一版不改 Shader/HLSL。
- 默认不改原材质；只做临时预览和新贴图输出。
- 如果效果不够，下一阶段再接 ControlNet Tile、LoRA、风格样张或项目专属工作流。
