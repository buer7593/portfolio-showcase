from __future__ import annotations

import csv
import json
import shutil
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

try:
    from openpyxl import load_workbook
except Exception:  # pragma: no cover - optional runtime dependency
    load_workbook = None


STATUSES = {"草稿", "待确认", "已确认", "已导出"}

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


def safe_name(name: str) -> str:
    cleaned = "".join("_" if char in '\\/:*?"<>|' else char for char in (name or "").strip())
    return cleaned or "未命名"


class DemandTool:
    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.data_dir = self.root / "data"
        self.workspace_dir = self.root / "workspace"
        self.export_dir = self.root / "exports"
        self.db_path = self.data_dir / "app.db"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.workspace_dir.mkdir(parents=True, exist_ok=True)
        self.export_dir.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS batches (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_name TEXT NOT NULL,
                    source_file TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    batch_id INTEGER NOT NULL,
                    source TEXT NOT NULL DEFAULT '需求表格',
                    project_name TEXT NOT NULL,
                    requirement_type TEXT NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL,
                    target_effect TEXT NOT NULL,
                    usage_context TEXT NOT NULL,
                    deliverables TEXT NOT NULL,
                    reference_assets TEXT NOT NULL,
                    risk_notes TEXT NOT NULL,
                    questions TEXT NOT NULL,
                    priority TEXT NOT NULL,
                    owner TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(batch_id) REFERENCES batches(id)
                );

                CREATE TABLE IF NOT EXISTS attachments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    batch_id INTEGER NOT NULL,
                    original_name TEXT NOT NULL,
                    stored_path TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(batch_id) REFERENCES batches(id)
                );

                CREATE TABLE IF NOT EXISTS exports (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    batch_id INTEGER NOT NULL,
                    markdown_path TEXT NOT NULL,
                    json_path TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(batch_id) REFERENCES batches(id)
                );
                """
            )

    def import_table(self, path: str | Path) -> dict[str, Any]:
        table_path = Path(path)
        rows = self._read_table(table_path)
        if not rows:
            raise ValueError("需求表为空")

        first = self._normalize_row(rows[0])
        project_name = first["projectName"] or "未命名项目"
        created_at = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO batches(project_name, source_file, created_at, updated_at) VALUES (?, ?, ?, ?)",
                (project_name, str(table_path), created_at, created_at),
            )
            batch_id = int(cur.lastrowid)
            for raw in rows:
                item = self._normalize_row(raw)
                self._insert_item(conn, batch_id, item, created_at)

        return {"batch": self.get_batch(batch_id), "itemCount": len(rows)}

    def _read_table(self, path: Path) -> list[dict[str, str]]:
        suffix = path.suffix.lower()
        if suffix in {".csv", ".tsv"}:
            delimiter = "\t" if suffix == ".tsv" else ","
            with path.open("r", encoding="utf-8-sig", newline="") as f:
                return [dict(row) for row in csv.DictReader(f, delimiter=delimiter)]
        if suffix in {".xlsx", ".xlsm"}:
            if load_workbook is None:
                raise RuntimeError("当前 Python 环境缺少 openpyxl，不能读取 xlsx")
            workbook = load_workbook(path, read_only=True, data_only=True)
            sheet = workbook.active
            values = list(sheet.iter_rows(values_only=True))
            if not values:
                return []
            headers = [str(cell or "").strip() for cell in values[0]]
            rows = []
            for line in values[1:]:
                if not any(cell not in (None, "") for cell in line):
                    continue
                rows.append({headers[i]: str(line[i] or "").strip() for i in range(len(headers))})
            return rows
        raise ValueError(f"不支持的表格格式：{path.suffix}")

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

    def _insert_item(self, conn: sqlite3.Connection, batch_id: int, item: dict[str, str], timestamp: str) -> None:
        questions = []
        if item["requirementType"] == "待确认":
            questions.append("确认需求类型")
        if item["owner"] == "待确认":
            questions.append("确认负责人")
        conn.execute(
            """
            INSERT INTO items(
                batch_id, source, project_name, requirement_type, title, description, target_effect,
                usage_context, deliverables, reference_assets, risk_notes, questions, priority, owner,
                status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                batch_id,
                "需求表格",
                item["projectName"],
                item["requirementType"],
                item["title"],
                item["description"],
                item["targetEffect"],
                item["usageContext"],
                item["deliverables"],
                "",
                "",
                "\n".join(questions),
                item["priority"],
                item["owner"],
                "草稿",
                timestamp,
                timestamp,
            ),
        )

    def get_batch(self, batch_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT * FROM batches WHERE id = ?", (batch_id,)).fetchone()
        if row is None:
            raise KeyError(f"找不到需求批次：{batch_id}")
        return self._batch_dict(row)

    def list_batches(self) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn, conn:
            rows = conn.execute("SELECT * FROM batches ORDER BY id DESC").fetchall()
        return [self._batch_dict(row) for row in rows]

    def dashboard_summary(self, days: int = 7) -> dict[str, Any]:
        if days not in {7, 30}:
            raise ValueError("days 只支持 7 或 30")

        generated_at = now_text()
        current = datetime.strptime(generated_at, "%Y-%m-%d %H:%M:%S")
        first_day = current.date() - timedelta(days=days - 1)
        range_start = f"{first_day.isoformat()} 00:00:00"
        week_start = (current - timedelta(days=current.weekday())).replace(
            hour=0,
            minute=0,
            second=0,
            microsecond=0,
        ).strftime("%Y-%m-%d %H:%M:%S")

        with closing(self._connect()) as conn:
            conn.execute("PRAGMA query_only = ON")
            conn.execute("BEGIN")
            try:
                summary = self._dashboard_counts(conn, week_start, generated_at)
                type_distribution = self._dashboard_types(conn)
                trend = self._dashboard_trend(conn, first_day, days, range_start, generated_at)
                recent_activity = self._dashboard_activity(conn)
                recent_batches = self._dashboard_batches(conn)
            finally:
                conn.rollback()

        return {
            "ok": True,
            "generatedAt": generated_at,
            "rangeDays": days,
            "summary": summary,
            "typeDistribution": type_distribution,
            "trend": trend,
            "recentActivity": recent_activity,
            "recentBatches": recent_batches,
        }

    def _dashboard_counts(
        self,
        conn: sqlite3.Connection,
        week_start: str,
        generated_at: str,
    ) -> dict[str, int]:
        row = conn.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM batches) AS batch_count,
                (SELECT COUNT(*) FROM items) AS item_count,
                (SELECT COUNT(*) FROM items WHERE status IN ('草稿', '待确认')) AS pending_count,
                (SELECT COUNT(*) FROM items WHERE status = '已确认') AS confirmed_count,
                (SELECT COUNT(*) FROM items WHERE status = '已导出') AS exported_status_count,
                (SELECT COUNT(*) FROM attachments) AS attachment_count,
                (SELECT COUNT(*) FROM exports) AS export_count,
                (SELECT COUNT(*) FROM items WHERE created_at BETWEEN ? AND ?) AS week_created_count,
                (
                    SELECT COUNT(*) FROM items
                    WHERE updated_at BETWEEN ? AND ? AND updated_at > created_at
                ) AS week_updated_count
            """,
            (week_start, generated_at, week_start, generated_at),
        ).fetchone()
        return {
            "batchCount": int(row["batch_count"]),
            "itemCount": int(row["item_count"]),
            "pendingCount": int(row["pending_count"]),
            "confirmedCount": int(row["confirmed_count"]),
            "exportedStatusCount": int(row["exported_status_count"]),
            "attachmentCount": int(row["attachment_count"]),
            "exportCount": int(row["export_count"]),
            "weekCreatedCount": int(row["week_created_count"]),
            "weekUpdatedCount": int(row["week_updated_count"]),
        }

    def _dashboard_types(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            """
            SELECT
                CASE
                    WHEN TRIM(requirement_type) = '' THEN '待确认'
                    ELSE TRIM(requirement_type)
                END AS label,
                COUNT(*) AS count
            FROM items
            GROUP BY label
            ORDER BY count DESC, label ASC
            """
        ).fetchall()
        values = [{"label": row["label"], "count": int(row["count"])} for row in rows]
        if len(values) <= 5:
            return values
        return values[:5] + [
            {"label": "其他", "count": sum(value["count"] for value in values[5:])}
        ]

    def _dashboard_trend(
        self,
        conn: sqlite3.Connection,
        first_day,
        days: int,
        range_start: str,
        generated_at: str,
    ) -> list[dict[str, Any]]:
        created = {
            row["day"]: int(row["count"])
            for row in conn.execute(
                """
                SELECT SUBSTR(created_at, 1, 10) AS day, COUNT(*) AS count
                FROM items
                WHERE created_at BETWEEN ? AND ?
                GROUP BY day
                """,
                (range_start, generated_at),
            ).fetchall()
        }
        updated = {
            row["day"]: int(row["count"])
            for row in conn.execute(
                """
                SELECT SUBSTR(updated_at, 1, 10) AS day, COUNT(*) AS count
                FROM items
                WHERE updated_at BETWEEN ? AND ? AND updated_at > created_at
                GROUP BY day
                """,
                (range_start, generated_at),
            ).fetchall()
        }
        exported = {
            row["day"]: int(row["count"])
            for row in conn.execute(
                """
                SELECT SUBSTR(created_at, 1, 10) AS day, COUNT(*) AS count
                FROM exports
                WHERE created_at BETWEEN ? AND ?
                GROUP BY day
                """,
                (range_start, generated_at),
            ).fetchall()
        }

        trend = []
        for index in range(days):
            date_text = (first_day + timedelta(days=index)).isoformat()
            trend.append({
                "date": date_text,
                "created": created.get(date_text, 0),
                "updated": updated.get(date_text, 0),
                "exported": exported.get(date_text, 0),
            })
        return trend

    def _dashboard_activity(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            """
            SELECT kind, title, detail, occurred_at, batch_id, item_id
            FROM (
                SELECT
                    'batch_imported' AS kind,
                    '导入需求批次' AS title,
                    b.project_name AS detail,
                    b.created_at AS occurred_at,
                    b.id AS batch_id,
                    NULL AS item_id,
                    b.id AS tie_id
                FROM batches b
                UNION ALL
                SELECT
                    'item_updated',
                    '更新需求项',
                    COALESCE(NULLIF(TRIM(i.title), ''), '未命名需求') || ' · ' || i.status,
                    i.updated_at,
                    i.batch_id,
                    i.id,
                    i.id
                FROM items i
                WHERE i.updated_at > i.created_at
                UNION ALL
                SELECT
                    'attachment_added',
                    '添加参考附件',
                    a.original_name,
                    a.created_at,
                    a.batch_id,
                    NULL,
                    a.id
                FROM attachments a
                UNION ALL
                SELECT
                    'confirmation_exported',
                    '导出确认稿',
                    b.project_name,
                    e.created_at,
                    e.batch_id,
                    NULL,
                    e.id
                FROM exports e
                JOIN batches b ON b.id = e.batch_id
            )
            ORDER BY occurred_at DESC, tie_id DESC, kind ASC
            LIMIT 8
            """
        ).fetchall()

        result = []
        for row in rows:
            activity = {
                "kind": row["kind"],
                "title": row["title"],
                "detail": row["detail"],
                "occurredAt": row["occurred_at"],
                "batchId": int(row["batch_id"]),
            }
            if row["item_id"] is not None:
                activity["itemId"] = int(row["item_id"])
            result.append(activity)
        return result

    def _dashboard_batches(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            """
            SELECT
                b.id,
                b.project_name,
                b.created_at,
                MAX(
                    b.updated_at,
                    COALESCE(
                        (SELECT MAX(i.updated_at) FROM items i WHERE i.batch_id = b.id),
                        b.updated_at
                    ),
                    COALESCE(
                        (SELECT MAX(a.created_at) FROM attachments a WHERE a.batch_id = b.id),
                        b.updated_at
                    ),
                    COALESCE(
                        (SELECT MAX(e.created_at) FROM exports e WHERE e.batch_id = b.id),
                        b.updated_at
                    )
                ) AS effective_updated_at,
                (SELECT COUNT(*) FROM items i WHERE i.batch_id = b.id) AS item_count,
                (
                    SELECT COUNT(*) FROM items i
                    WHERE i.batch_id = b.id AND i.status IN ('草稿', '待确认')
                ) AS pending_count
            FROM batches b
            ORDER BY effective_updated_at DESC, b.id DESC
            LIMIT 5
            """
        ).fetchall()
        return [
            {
                "id": int(row["id"]),
                "projectName": row["project_name"],
                "createdAt": row["created_at"],
                "updatedAt": row["effective_updated_at"],
                "itemCount": int(row["item_count"]),
                "pendingCount": int(row["pending_count"]),
            }
            for row in rows
        ]

    def list_items(self, batch_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn, conn:
            rows = conn.execute("SELECT * FROM items WHERE batch_id = ? ORDER BY id", (batch_id,)).fetchall()
        return [self._item_dict(row) for row in rows]

    def update_item(self, item_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        allowed = {
            "source": "source",
            "projectName": "project_name",
            "requirementType": "requirement_type",
            "title": "title",
            "description": "description",
            "targetEffect": "target_effect",
            "usageContext": "usage_context",
            "deliverables": "deliverables",
            "referenceAssets": "reference_assets",
            "riskNotes": "risk_notes",
            "questions": "questions",
            "priority": "priority",
            "owner": "owner",
            "status": "status",
        }
        assignments = []
        values: list[Any] = []
        for key, val in patch.items():
            if key not in allowed:
                continue
            if key == "status" and val not in STATUSES:
                raise ValueError(f"不支持的状态：{val}")
            assignments.append(f"{allowed[key]} = ?")
            values.append(str(val))
        if not assignments:
            return self.get_item(item_id)
        assignments.append("updated_at = ?")
        values.append(now_text())
        values.append(item_id)
        with closing(self._connect()) as conn, conn:
            conn.execute(f"UPDATE items SET {', '.join(assignments)} WHERE id = ?", values)
        return self.get_item(item_id)

    def get_item(self, item_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        if row is None:
            raise KeyError(f"找不到需求项：{item_id}")
        return self._item_dict(row)

    def save_attachment(self, batch_id: int, source_path: str | Path) -> dict[str, Any]:
        batch = self.get_batch(batch_id)
        source = Path(source_path)
        if not source.exists():
            raise FileNotFoundError(source)
        target_dir = self.workspace_dir / safe_name(batch["projectName"]) / f"batch_{batch_id}" / "attachments"
        target_dir.mkdir(parents=True, exist_ok=True)
        target = self._unique_path(target_dir / source.name)
        shutil.copy2(source, target)
        summary = self._summarize_file(target)
        created_at = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO attachments(batch_id, original_name, stored_path, summary, created_at) VALUES (?, ?, ?, ?, ?)",
                (batch_id, source.name, str(target), summary, created_at),
            )
            attachment_id = int(cur.lastrowid)
        return {
            "id": attachment_id,
            "batchId": batch_id,
            "originalName": source.name,
            "storedPath": str(target),
            "summary": summary,
            "createdAt": created_at,
        }

    def list_attachments(self, batch_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn, conn:
            rows = conn.execute("SELECT * FROM attachments WHERE batch_id = ? ORDER BY id", (batch_id,)).fetchall()
        return [self._attachment_dict(row) for row in rows]

    def _unique_path(self, path: Path) -> Path:
        if not path.exists():
            return path
        stem = path.stem
        suffix = path.suffix
        index = 2
        while True:
            candidate = path.with_name(f"{stem}_{index}{suffix}")
            if not candidate.exists():
                return candidate
            index += 1

    def _summarize_file(self, path: Path) -> str:
        suffix = path.suffix.lower()
        if suffix in {".txt", ".md", ".markdown", ".csv", ".tsv", ".log", ".json"}:
            text = path.read_text(encoding="utf-8", errors="ignore").strip()
            return text[:500] or "文本附件为空"
        if suffix in {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}:
            return f"图片附件：{path.name}"
        if suffix in {".docx", ".xlsx", ".pptx", ".pdf"}:
            return f"文档附件：{path.name}，第一版仅保存文件并记录摘要。"
        return f"附件：{path.name}"

    def analyze_batch(self, batch_id: int) -> dict[str, Any]:
        items = self.list_items(batch_id)
        for item in items:
            questions = set(filter(None, item["questions"].splitlines()))
            patch = {}
            if not item["targetEffect"] or item["targetEffect"] == "待确认":
                patch["targetEffect"] = item["description"]
            if item["requirementType"] == "待确认":
                questions.add("确认需求类型")
            if item["owner"] == "待确认":
                questions.add("确认负责人")
            patch["questions"] = "\n".join(sorted(questions))
            patch["status"] = "待确认"
            self.update_item(item["id"], patch)
        return {"batch": self.get_batch(batch_id), "items": self.list_items(batch_id)}

    def export_confirmation(self, batch_id: int) -> dict[str, Any]:
        batch = self.get_batch(batch_id)
        items = self.list_items(batch_id)
        attachments = self.list_attachments(batch_id)
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        base_name = f"{safe_name(batch['projectName'])}_需求确认稿_batch_{batch_id}_{timestamp}"
        markdown_path = self.export_dir / f"{base_name}.md"
        json_path = self.export_dir / f"{base_name}.json"
        markdown = self._confirmation_markdown(batch, items, attachments)
        markdown_path.write_text(markdown, encoding="utf-8")
        payload = {"batchId": batch_id, "batch": batch, "items": items, "attachments": attachments}
        json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO exports(batch_id, markdown_path, json_path, created_at) VALUES (?, ?, ?, ?)",
                (batch_id, str(markdown_path), str(json_path), now_text()),
            )
            conn.execute("UPDATE items SET status = '已导出', updated_at = ? WHERE batch_id = ?", (now_text(), batch_id))
        return {"batchId": batch_id, "markdownPath": str(markdown_path), "jsonPath": str(json_path)}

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

    def _batch_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "projectName": row["project_name"],
            "sourceFile": row["source_file"],
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
        }

    def _item_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "batchId": row["batch_id"],
            "source": row["source"],
            "projectName": row["project_name"],
            "requirementType": row["requirement_type"],
            "title": row["title"],
            "description": row["description"],
            "targetEffect": row["target_effect"],
            "usageContext": row["usage_context"],
            "deliverables": row["deliverables"],
            "referenceAssets": row["reference_assets"],
            "riskNotes": row["risk_notes"],
            "questions": row["questions"],
            "priority": row["priority"],
            "owner": row["owner"],
            "status": row["status"],
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
        }

    def _attachment_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "batchId": row["batch_id"],
            "originalName": row["original_name"],
            "storedPath": row["stored_path"],
            "summary": row["summary"],
            "createdAt": row["created_at"],
        }
