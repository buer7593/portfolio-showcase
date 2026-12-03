# 插件技能安装

> 跨客户端技能、插件与可复用工作流的中文维护仓库。

<!-- WROK-NAV:BEGIN -->
正式位置：`./workspace`。

[当前目录交接](项目交接说明.md) · [返回工作台](<../工作台.html>)
<!-- WROK-NAV:END -->


主目录：`./workspace`。最新交接见 [项目交接说明](项目交接说明.md)。统一清单入口为 [管理中心](管理中心/README.md)。

远端仓库：[github.com/buer7593/skill-plugin-registry](https://github.com/buer7593/skill-plugin-registry)，私有仓库，默认分支为 `main`。


## 统一仓库范围

本仓库统一管理可迁移的 Codex / ClawHub Skill、插件配置资料、安装记录和维护文档。顶层仓库只纳入经过范围核对的可迁移内容。独立 Git 仓库保留各自历史，由其原仓库继续维护，不作为顶层仓库的普通文件快照。

当前纳入的项目 Skill：

| Skill | 目录 | 署名或用途 |
| --- | --- | --- |
| `answer-me-with-html` | `管理中心/skills/answer-me-with-html/` | HTML 回答页 |
| `frontend-design` | `管理中心/skills/frontend-design/` | 前端设计 |
| `frontend-workflow` | `管理中心/skills/frontend-workflow/` | 七步前端工作流入口 |
| `hallmark` | `管理中心/skills/hallmark/` | 页面设计 |
| `html-to-pptx` | `管理中心/skills/html-to-pptx/` | HTML 转 PPTX |
| `magic-ui` | `管理中心/skills/magic-ui/` | Magic UI 组件 |
| `md-to-pptx` | `管理中心/skills/md-to-pptx/` | Markdown 转 PPTX |
| `motion` | `管理中心/skills/motion/` | 动效设计 |
| `powerpoint-pptx-cn` | `管理中心/skills/powerpoint-pptx-cn/` | 中文 PowerPoint |
| `react-bits` | `管理中心/skills/react-bits/` | React Bits 组件 |
| `reference-image-prompt-director` | `管理中心/skills/reference-image-prompt-director/` | 小风提示词规则 |
| `harry-potter-magic-awakening-prompts` | `管理中心/skills/harry-potter-magic-awakening-prompts/` | 明亮高饱和的魔法童话场景提示词 |
| `afk2-inspired-environment-prompts` | `管理中心/skills/afk2-inspired-environment-prompts/` | 绘本式 3D 奇幻场景提示词 |
| `eastern-fantasy-cinematic-prompts` | `管理中心/skills/eastern-fantasy-cinematic-prompts/` | 东方玄幻和西域奇幻的写实提示词 |
| `refine-and-stitch-image` | `管理中心/skills/refine-and-stitch-image/` | 按像素坐标局部修图、细化与回拼 |
| `image-prompt-reverse` | `管理中心/skills/image-prompt-reverse/` | 从参考图反推主体、构图、光影、材质和完整生图提示词 |
| `image-style-prompt-reverse-engineer` | `管理中心/skills/image-style-prompt-reverse-engineer/` | 提炼可复用的画风和视觉语言 |
| `ui-ux-pro-max` | `管理中心/skills/ui-ux-pro-max/` | UI/UX 设计 |

技能入口、`agents/openai.yaml`、全局规则和专项参考模块均随 Skill 副本保存。账户级实际加载目录仍按 Codex 当前技能发现机制单独核验。

## 当前 Git 管理边界

第一阶段基线提交为 `0f22bda46705bf85d1c6599723a99d5e5c8c2963`。第二阶段候选区在此基础上增加 131 个经过脱敏和验证的候选文件。

| 边界 | 当前内容 | 管理方式 |
| --- | --- | --- |
| 已推送 | `管理中心/`、`.clawhub/`、根目录规则和交接文档 | 继续由 `skill-plugin-registry` 管理 |
| 第二阶段候选 | `管理中心/候选纳入_第二阶段/`，包含基础设施、Skill、盘点和标题治理候选 | 已纳入顶层仓库，作为可审查 staging，不替换活动目录 |
| 本地资料区 | `本地资料/`，集中保存 3ds Max、CC Switch、ChatGPT、Provider Sync、REA、FlClash、RustDesk、配置备份和项目交接资料 | 由顶层 `.gitignore` 忽略，候选文件须单独审查、脱敏和显式纳入 |
| 独立 Git | `独立仓库/` 下的独立项目、`管理中心/外部Skill仓库/` 下的上游索引、`本地资料/ChatGPT桌面客户端/下载工具/codex-app-mirror-src/` | 保留各自 Git 历史，不作为顶层快照 |
| 临时与历史资料 | `_归档/`、`.codex-tmp/`、归档 Skill 备份和历史交接 | 保留恢复证据，按审计结果归档或清理 |

顶层 `.gitignore` 已明确本机资料区和独立 Git 边界。所有 Skill 与插件先从 [管理中心](管理中心/README.md) 查询归属和实际路径。候选脚本、文档或 Skill 进入仓库前，先核对文件闭包、敏感信息和许可证。第二阶段候选区只保存经过核对的脱敏副本，原始资料仍按本机边界维护。

首个提交纳入技能副本、安装记录、插件与技能管理文档和审计资料。大型安装介质、运行环境、历史归档和独立嵌套 Git 仓库继续保留在本地，并按各自边界维护。

## 目录索引

| 目录 | 内容 |
| --- | --- |
| [管理中心](管理中心/README.md) | 全量 Skill、插件、来源、运行时和归档索引 |
| [前端设计工作流](前端设计工作流/前端设计正式流程.md) | Gemini Canvas、Google Stitch、Codex/DSH 与前端技能的正式流程 |
| [独立插件登记](管理中心/独立插件登记.md) | 与小风工具箱项目注册表对接的独立插件清单 |
| [管理中心/外部Skill仓库](管理中心/外部Skill仓库/) | 上游仓库、技能来源及安装清单 |
| [REA逆向分析技能](本地资料/REA逆向分析技能/项目交接说明.md) | Codex 原环境与 DSH 独立 REA、技能及验收记录 |
| [管理中心/skills](管理中心/skills/) | 项目技能副本，与默认安装目录分开维护 |
| [管理中心/候选纳入_第二阶段](管理中心/候选纳入_第二阶段/) | 已核对的脱敏候选 staging，不等同于活动安装目录 |
| [本地资料](本地资料/) | 本机工具、运行环境、配置备份和项目维护资料，统一保留在本地 |
| [独立仓库](独立仓库/) | 独立 Git 项目及其各自历史 |
| [Astra规则适配归档](_归档/Astra规则适配_20261118/) | 已停止维护的规则适配资料，保留原始内容 |
| [Codex技能卸载备份归档](_归档/Codex技能卸载备份_20261118/) | 已卸载 `chinese-novelist` Skill 的恢复副本，保留原始内容 |
| [_归档](_归档/) | 历史交接、整理审计、历史快照和运行环境离线包 |

`.clawhub/` 保留技能安装记录，`.git/` 保留本地版本管理数据。本项目的提交和推送按任务明确授权执行。

2026-10-09 已归并同产品目录，删除失败下载残片和可再生成的 Python 缓存；唯一备份、完整安装介质、运行环境、已安装技能和历史审计均保留。

本地项目技能副本不等同于实际加载目录。旧绝对路径和清理明细见 [日期交接](项目交接说明.md)。

## 前端设计正式流程

[前端设计正式工作流](前端设计工作流/前端设计正式流程.md)覆盖新官网、已有设计系统的后台和已有 Google Stitch 稿的续接。需要视觉探索时使用 Gemini Canvas，在 Google Stitch 生成多屏高保真预览与规范交付前先确认设计方向（已停用 Figma）。

在 Codex 或 DSH 的新会话中说「使用前端工作流帮我设计页面」。反重力可使用 `/frontend-workflow`，由 Codex 或 DSH 其中一端主责实现与验收。详见 [触发指南](前端设计工作流/工作流触发指南.html)、[七步流程图](前端设计工作流/Gemini-Canvas-Figma-前端工作流.html)和[反重力接入说明](前端设计工作流/反重力前端工作流安装-20261202.html)。

内部工单试点使用合成数据，复验方法见[试点设计与验收标准](前端设计工作流/试点-内部工单/DESIGN.md)及[浏览器验收记录](前端设计工作流/前端工作流试点验收-20261201.html)。

2026-10-26：本项目已恢复为独立真实目录，与提效工具目录同级；正式入口不再使用 Junction。恢复证据见当前交接。
