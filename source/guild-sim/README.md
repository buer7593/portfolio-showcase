# 冒险者工会文档入口

这个目录只保留日常开发最常看的文档。早期完整文档已经归档到 `docs/archive/2026-06-early-docs/`，需要查历史细节时再打开。

## 推荐阅读顺序

1. [01_项目总览.md](docs/01_项目总览.md)
2. [02_开发路线.md](docs/02_开发路线.md)
3. [03_美术资源.md](docs/03_美术资源.md)
4. [04_Unity协作指南.md](docs/04_Unity协作指南.md)
5. [冒险者工会-2026-07-17-项目交接说明.md](docs/冒险者工会-2026-07-17-项目交接说明.md)
6. [assets/冒险者工会-MVP美术资源清单.md](docs/assets/冒险者工会-MVP美术资源清单.md)

## 当前项目结论

- 当前主工程继续使用 Unity 2022.3.62f3c1 China Unity 分支。
- 目标表现是正俯视 / 近正俯视 SLG 式工会据点大地图。
- 地图开局要开阔，不用围墙、山体、浓雾把四周框死。
- 现有白盒据点场景已经接近目标，后续优先在它基础上替换美术和扩展玩法。
- 室内工会大厅可以作为后续点击主建筑后的扩展内容，不是 MVP 主场景。
- 启动界面采用室内工会大厅氛围图作为游戏门面，点击开始后进入户外据点主场景。
- MVP 阶段先跑通地图任务入口、冒险者派遣和资源奖励闭环，再逐步替换白盒美术。
- Godot、Cocos Creator 可以作为小样例比较对象，但不要直接推翻现有 Unity 工程。

## 文档说明

| 文档 | 用途 |
| --- | --- |
| [01_项目总览.md](docs/01_项目总览.md) | 项目定位、核心玩法闭环、当前状态 |
| [02_开发路线.md](docs/02_开发路线.md) | 阶段规划、MVP 顺序、暂缓内容 |
| [03_美术资源.md](docs/03_美术资源.md) | 美术策划、视角、地图结构、落地规则 |
| [04_Unity协作指南.md](docs/04_Unity协作指南.md) | Unity 场景结构、检查、验证和禁止事项 |
| [assets/冒险者工会-MVP美术资源清单.md](docs/assets/冒险者工会-MVP美术资源清单.md) | 第一批地图、建筑、单位、UI、VFX 资源清单 |

## 视觉参考

| 文件 | 定位 |
| --- | --- |
| [开阔正俯视工会据点参考图](docs/assets/concepts/guild-base-open-topdown-map-preview-2026-06-07.png) | 当前主要氛围参考 |
| [正俯视工会据点参考图](docs/assets/concepts/guild-base-topdown-map-preview-2026-06-07.png) | 早期正俯视参考 |
| [斜俯视据点参考图](docs/assets/concepts/guild-base-slg-map-preview-2026-06-07.png) | 辅助参考，不作为主视角 |
| [室内工会大厅参考图](docs/assets/concepts/guild-hall-art-direction-preview-2026-06-07.png) | 后续建筑内部扩展参考 |

## 常用路径

```text
仓库根目录：E:\Work\冒险者工会
Unity工程：E:\Work\冒险者工会\冒险者工会
启动场景：E:\Work\冒险者工会\冒险者工会\Assets\Game\ArtEx\Maps\Boot.unity
主场景：E:\Work\冒险者工会\冒险者工会\Assets\Game\ArtEx\Maps\Main.unity
AI协作规则：E:\Work\冒险者工会\AGENTS.md
```

## 归档说明

`docs/archive/2026-06-early-docs/` 里保留了早期策划、技术方案、HD2D 方案、Unity 资源选型、白盒生成说明和交接说明。它们不是废弃内容，但日常开发优先看当前目录下的精简入口文档。
