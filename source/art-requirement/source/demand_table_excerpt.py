from __future__ import annotations
from datetime import datetime, timedelta
from typing import Any

FIELD_ALIASES = {
    "projectName": ["项目", "项目名", "项目名称", "project", "projectName"],
    "title": ["需求标题", "标题", "需求项", "需求名称", "名称", "title"],
    "description": ["需求描述", "描述", "原始需求", "内容", "说明", "description"],
    "requirementType": ["需求类型", "类型", "美术类型", "分类", "requirementType"],
    "usageContext": ["使用场景", "场景", "触发场景", "usageContext"],
    "deliverables": ["交付内容", "交付物", "产出", "deliverables"],
    "priority": ["优先级", "优先度", "priority"],
    "owner": ["负责人", "制作人", "owner"],
}

def now_text() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")

class DemandTool:
    def _normalize_row(self, row: dict[str, Any]) -> dict[str, str]:
        normalized = {}
        for target, aliases in FIELD_ALIASES.items():
            normalized[target] = self._first_value(row, aliases)
        normalized["projectName"] = normalized["projectName"] or "未命名项目"
        normalized["title"] = normalized["title"] or self._title_from_description(normalized["description"])
        normalized["description"] = normalized["description"] or "待确认"
        normalized["requirementType"] = normalized["requirementType"] or "待确认"
        normalized["targetEffect"] = normalized["description"]
        normalized["usageContext"] = normalized["usageContext"] or "待确认"
        normalized["deliverables"] = normalized["deliverables"] or "需求确认稿"
        normalized["priority"] = normalized["priority"] or "待确认"
        normalized["owner"] = normalized["owner"] or "待确认"
        return normalized

    def _first_value(self, row: dict[str, Any], aliases: list[str]) -> str:
        for alias in aliases:
            for key, val in row.items():
                if str(key).strip().lower() == alias.lower():
                    return str(val or "").strip()
        return ""

    def _title_from_description(self, description: str) -> str:
        text = (description or "").strip()
        return text[:24] if text else "未命名需求"

    def _confirmation_markdown(self, batch: dict[str, Any], items: list[dict[str, Any]], attachments: list[dict[str, Any]]) -> str:
        lines = [
            "# 美术需求确认稿",
            "",
            "## 批次信息",
            "",
            f"- 项目名称：{batch['projectName']}",
            f"- 批次 ID：{batch['id']}",
            f"- 来源文件：{batch['sourceFile'] or '待确认'}",
            f"- 生成时间：{now_text()}",
            "",
            "## 需求项",
            "",
            "| ID | 状态 | 类型 | 标题 | 目标效果 | 使用场景 | 交付内容 | 优先级 | 负责人 | 风险 | 待确认 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
        for item in items:
            lines.append(
                "| {id} | {status} | {requirementType} | {title} | {targetEffect} | {usageContext} | {deliverables} | {priority} | {owner} | {riskNotes} | {questions} |".format(
                    **{key: self._md_cell(value) for key, value in item.items()}
                )
            )
        lines.extend(["", "## 附件清单", ""])
        if attachments:
            for attachment in attachments:
                lines.append(f"- {attachment['originalName']}：{attachment['summary']} ({attachment['storedPath']})")
        else:
            lines.append("- 暂无")
        return "\n".join(lines) + "\n"

    def _md_cell(self, value: Any) -> str:
        return str(value or "待确认").replace("\n", "<br>").replace("|", "\\|")
