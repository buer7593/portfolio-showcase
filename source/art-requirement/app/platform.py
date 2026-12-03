from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any


PROJECT_STATUSES = {"规划中", "进行中", "已完成", "已归档"}
ITERATION_STATUSES = {"规划中", "进行中", "已完成", "已关闭"}
WORK_ITEM_KINDS = {"需求", "任务", "子任务", "缺陷"}
DISCIPLINES = {"协同", "策划", "美术", "程序", "TA", "测试"}
WORK_ITEM_STATUSES = {
    "草稿", "待确认", "待排期", "未开始", "进行中", "待测试", "测试中",
    "待验收", "已完成", "已驳回", "已关闭",
}
PRIORITIES = {"低", "中", "高", "紧急"}
TEST_CASE_STATUSES = {"待执行", "通过", "失败", "阻塞"}
PROJECT_ROLES = {"管理员", "项目经理", "成员", "只读"}
WRITE_ROLES = {"管理员", "项目经理", "成员"}
MANAGE_ROLES = {"管理员", "项目经理"}


def now_text() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class PlatformService:
    """研发协同平台领域服务。

    当前运行在本地可信环境中，actor_user_id 用于权限判断和审计。它不是公网身份
    认证；未来开放局域网或公网前必须在 HTTP 层接入真实会话或 SSO。
    """

    def __init__(self, root: str | Path):
        self.root = Path(root)
        self.data_dir = self.root / "data"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "app.db"
        self._init_db()
        self._seed_defaults()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_db(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS platform_users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    department TEXT NOT NULL,
                    discipline TEXT NOT NULL,
                    global_role TEXT NOT NULL,
                    active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS platform_projects (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL,
                    owner_user_id INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(owner_user_id) REFERENCES platform_users(id)
                );

                CREATE TABLE IF NOT EXISTS platform_project_members (
                    project_id INTEGER NOT NULL,
                    user_id INTEGER NOT NULL,
                    role TEXT NOT NULL,
                    joined_at TEXT NOT NULL,
                    PRIMARY KEY(project_id, user_id),
                    FOREIGN KEY(project_id) REFERENCES platform_projects(id) ON DELETE CASCADE,
                    FOREIGN KEY(user_id) REFERENCES platform_users(id)
                );

                CREATE TABLE IF NOT EXISTS platform_iterations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    goal TEXT NOT NULL DEFAULT '',
                    start_date TEXT NOT NULL,
                    end_date TEXT NOT NULL,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES platform_projects(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS platform_work_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id INTEGER NOT NULL,
                    iteration_id INTEGER,
                    parent_id INTEGER,
                    kind TEXT NOT NULL,
                    discipline TEXT NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL,
                    priority TEXT NOT NULL,
                    reporter_user_id INTEGER NOT NULL,
                    assignee_user_id INTEGER,
                    estimate_hours REAL NOT NULL DEFAULT 0,
                    start_date TEXT NOT NULL DEFAULT '',
                    due_date TEXT NOT NULL DEFAULT '',
                    acceptance_criteria TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT '手工创建',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES platform_projects(id) ON DELETE CASCADE,
                    FOREIGN KEY(iteration_id) REFERENCES platform_iterations(id),
                    FOREIGN KEY(parent_id) REFERENCES platform_work_items(id) ON DELETE CASCADE,
                    FOREIGN KEY(reporter_user_id) REFERENCES platform_users(id),
                    FOREIGN KEY(assignee_user_id) REFERENCES platform_users(id)
                );

                CREATE TABLE IF NOT EXISTS platform_dependencies (
                    work_item_id INTEGER NOT NULL,
                    depends_on_id INTEGER NOT NULL,
                    relation_type TEXT NOT NULL DEFAULT '前置依赖',
                    created_at TEXT NOT NULL,
                    PRIMARY KEY(work_item_id, depends_on_id),
                    FOREIGN KEY(work_item_id) REFERENCES platform_work_items(id) ON DELETE CASCADE,
                    FOREIGN KEY(depends_on_id) REFERENCES platform_work_items(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS platform_comments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    work_item_id INTEGER NOT NULL,
                    user_id INTEGER NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(work_item_id) REFERENCES platform_work_items(id) ON DELETE CASCADE,
                    FOREIGN KEY(user_id) REFERENCES platform_users(id)
                );

                CREATE TABLE IF NOT EXISTS platform_test_cases (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id INTEGER NOT NULL,
                    work_item_id INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    steps TEXT NOT NULL,
                    expected TEXT NOT NULL,
                    status TEXT NOT NULL,
                    assignee_user_id INTEGER,
                    created_by_user_id INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES platform_projects(id) ON DELETE CASCADE,
                    FOREIGN KEY(work_item_id) REFERENCES platform_work_items(id) ON DELETE CASCADE,
                    FOREIGN KEY(assignee_user_id) REFERENCES platform_users(id),
                    FOREIGN KEY(created_by_user_id) REFERENCES platform_users(id)
                );

                CREATE TABLE IF NOT EXISTS platform_approvals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    work_item_id INTEGER NOT NULL,
                    reviewer_user_id INTEGER NOT NULL,
                    decision TEXT NOT NULL,
                    evidence TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    comment TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(work_item_id) REFERENCES platform_work_items(id) ON DELETE CASCADE,
                    FOREIGN KEY(reviewer_user_id) REFERENCES platform_users(id)
                );

                CREATE TABLE IF NOT EXISTS platform_memories (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id INTEGER NOT NULL,
                    category TEXT NOT NULL,
                    title TEXT NOT NULL,
                    content TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    source_id INTEGER,
                    weight REAL NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES platform_projects(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS platform_audit_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id INTEGER NOT NULL,
                    user_id INTEGER NOT NULL,
                    action TEXT NOT NULL,
                    entity_type TEXT NOT NULL,
                    entity_id INTEGER,
                    detail_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(project_id) REFERENCES platform_projects(id) ON DELETE CASCADE,
                    FOREIGN KEY(user_id) REFERENCES platform_users(id)
                );

                CREATE INDEX IF NOT EXISTS idx_platform_work_project ON platform_work_items(project_id, updated_at);
                CREATE INDEX IF NOT EXISTS idx_platform_work_iteration ON platform_work_items(iteration_id, status);
                CREATE INDEX IF NOT EXISTS idx_platform_comments_work ON platform_comments(work_item_id, created_at);
                CREATE INDEX IF NOT EXISTS idx_platform_audit_project ON platform_audit_logs(project_id, created_at);
                """
            )
            test_columns = {row[1] for row in conn.execute("PRAGMA table_info(platform_test_cases)")}
            if "actual_result" not in test_columns:
                conn.execute("ALTER TABLE platform_test_cases ADD COLUMN actual_result TEXT NOT NULL DEFAULT ''")

    def _seed_defaults(self) -> None:
        with closing(self._connect()) as conn, conn:
            if conn.execute("SELECT COUNT(*) FROM platform_users").fetchone()[0]:
                return
            timestamp = now_text()
            users = [
                ("项目管理员", "研发中心", "协同", "管理员"),
                ("美术负责人", "美术部", "美术", "成员"),
                ("程序负责人", "程序部", "程序", "成员"),
                ("TA 负责人", "技术美术部", "TA", "成员"),
            ]
            user_ids = []
            for user in users:
                cur = conn.execute(
                    "INSERT INTO platform_users(name, department, discipline, global_role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (*user, timestamp, timestamp),
                )
                user_ids.append(int(cur.lastrowid))

            cur = conn.execute(
                "INSERT INTO platform_projects(name, description, status, owner_user_id, created_at, updated_at) VALUES (?, ?, '进行中', ?, ?, ?)",
                ("研发协同平台示例项目", "跨美术、程序、TA 的需求拆解与交付闭环", user_ids[0], timestamp, timestamp),
            )
            project_id = int(cur.lastrowid)
            member_roles = ["管理员", "成员", "成员", "成员"]
            conn.executemany(
                "INSERT INTO platform_project_members(project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)",
                [(project_id, user_id, role, timestamp) for user_id, role in zip(user_ids, member_roles)],
            )
            start = date.today()
            end = start + timedelta(days=13)
            conn.execute(
                "INSERT INTO platform_iterations(project_id, name, goal, start_date, end_date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '进行中', ?, ?)",
                (project_id, "首个闭环迭代", "跑通需求拆解、执行、测试和验收", start.isoformat(), end.isoformat(), timestamp, timestamp),
            )

    def create_user(self, name: str, department: str, discipline: str, global_role: str = "成员") -> dict[str, Any]:
        if discipline not in DISCIPLINES:
            raise ValueError(f"不支持的专业：{discipline}")
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO platform_users(name, department, discipline, global_role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (name.strip(), department.strip(), discipline, global_role, timestamp, timestamp),
            )
            user_id = int(cur.lastrowid)
        return self.get_user(user_id)

    def get_user(self, user_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT * FROM platform_users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise KeyError(f"找不到用户：{user_id}")
        return self._user_dict(row)

    def list_users(self) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT * FROM platform_users WHERE active = 1 ORDER BY id").fetchall()
        return [self._user_dict(row) for row in rows]

    def create_project(self, name: str, description: str, actor_user_id: int) -> dict[str, Any]:
        actor = self.get_user(actor_user_id)
        if actor["globalRole"] != "管理员":
            raise PermissionError("只有管理员可以创建项目")
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO platform_projects(name, description, status, owner_user_id, created_at, updated_at) VALUES (?, ?, '规划中', ?, ?, ?)",
                (name.strip(), description.strip(), actor_user_id, timestamp, timestamp),
            )
            project_id = int(cur.lastrowid)
            conn.execute(
                "INSERT INTO platform_project_members(project_id, user_id, role, joined_at) VALUES (?, ?, '管理员', ?)",
                (project_id, actor_user_id, timestamp),
            )
            self._audit(conn, project_id, actor_user_id, "create_project", "project", project_id, {"name": name})
        return self.get_project(project_id)

    def get_project(self, project_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn:
            row = conn.execute(
                """
                SELECT p.*, u.name AS owner_name
                FROM platform_projects p JOIN platform_users u ON u.id = p.owner_user_id
                WHERE p.id = ?
                """,
                (project_id,),
            ).fetchone()
        if row is None:
            raise KeyError(f"找不到项目：{project_id}")
        return self._project_dict(row)

    def list_projects(self, user_id: int | None = None) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            if user_id is None:
                rows = conn.execute(
                    "SELECT p.*, u.name AS owner_name FROM platform_projects p JOIN platform_users u ON u.id = p.owner_user_id ORDER BY p.id"
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT p.*, u.name AS owner_name
                    FROM platform_projects p
                    JOIN platform_users u ON u.id = p.owner_user_id
                    JOIN platform_project_members m ON m.project_id = p.id
                    WHERE m.user_id = ? ORDER BY p.id
                    """,
                    (user_id,),
                ).fetchall()
        return [self._project_dict(row) for row in rows]

    def add_project_member(self, project_id: int, user_id: int, role: str, actor_user_id: int) -> dict[str, Any]:
        if role not in PROJECT_ROLES:
            raise ValueError(f"不支持的项目角色：{role}")
        self._assert_permission(project_id, actor_user_id, manage=True)
        self.get_user(user_id)
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            conn.execute(
                """
                INSERT INTO platform_project_members(project_id, user_id, role, joined_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role
                """,
                (project_id, user_id, role, timestamp),
            )
            self._audit(conn, project_id, actor_user_id, "add_project_member", "user", user_id, {"role": role})
        return next(member for member in self.list_members(project_id) if member["id"] == user_id)

    def list_members(self, project_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT u.*, m.role AS project_role
                FROM platform_project_members m
                JOIN platform_users u ON u.id = m.user_id
                WHERE m.project_id = ? AND u.active = 1
                ORDER BY CASE m.role WHEN '管理员' THEN 0 WHEN '项目经理' THEN 1 WHEN '成员' THEN 2 ELSE 3 END, u.id
                """,
                (project_id,),
            ).fetchall()
        return [self._user_dict(row, row["project_role"]) for row in rows]

    def create_iteration(
        self,
        project_id: int,
        actor_user_id: int,
        name: str,
        start_date: str,
        end_date: str,
        goal: str = "",
        status: str = "规划中",
    ) -> dict[str, Any]:
        self._assert_permission(project_id, actor_user_id, manage=True)
        if status not in ITERATION_STATUSES:
            raise ValueError(f"不支持的迭代状态：{status}")
        if end_date < start_date:
            raise ValueError("迭代结束日期不能早于开始日期")
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO platform_iterations(project_id, name, goal, start_date, end_date, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (project_id, name.strip(), goal.strip(), start_date, end_date, status, timestamp, timestamp),
            )
            iteration_id = int(cur.lastrowid)
            self._audit(conn, project_id, actor_user_id, "create_iteration", "iteration", iteration_id, {"name": name})
        return self.get_iteration(iteration_id)

    def get_iteration(self, iteration_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT * FROM platform_iterations WHERE id = ?", (iteration_id,)).fetchone()
        if row is None:
            raise KeyError(f"找不到迭代：{iteration_id}")
        return self._iteration_dict(row)

    def list_iterations(self, project_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT * FROM platform_iterations WHERE project_id = ? ORDER BY start_date DESC, id DESC",
                (project_id,),
            ).fetchall()
        return [self._iteration_dict(row) for row in rows]

    def create_work_item(
        self,
        project_id: int,
        iteration_id: int | None,
        actor_user_id: int,
        kind: str,
        discipline: str,
        title: str,
        description: str = "",
        parent_id: int | None = None,
        status: str = "草稿",
        priority: str = "中",
        assignee_user_id: int | None = None,
        estimate_hours: float = 0,
        start_date: str = "",
        due_date: str = "",
        acceptance_criteria: str = "",
        source: str = "手工创建",
    ) -> dict[str, Any]:
        self._assert_permission(project_id, actor_user_id)
        self._validate_work_item(kind, discipline, status, priority)
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            work_item_id = self._insert_work_item(
                conn, project_id, iteration_id, parent_id, kind, discipline, title, description,
                status, priority, actor_user_id, assignee_user_id, estimate_hours, start_date,
                due_date, acceptance_criteria, source, timestamp,
            )
            self._audit(conn, project_id, actor_user_id, "create_work_item", "work_item", work_item_id, {"kind": kind, "title": title})
        return self.get_work_item(work_item_id)

    def _insert_work_item(
        self,
        conn: sqlite3.Connection,
        project_id: int,
        iteration_id: int | None,
        parent_id: int | None,
        kind: str,
        discipline: str,
        title: str,
        description: str,
        status: str,
        priority: str,
        reporter_user_id: int,
        assignee_user_id: int | None,
        estimate_hours: float,
        start_date: str,
        due_date: str,
        acceptance_criteria: str,
        source: str,
        timestamp: str,
    ) -> int:
        cur = conn.execute(
            """
            INSERT INTO platform_work_items(
                project_id, iteration_id, parent_id, kind, discipline, title, description,
                status, priority, reporter_user_id, assignee_user_id, estimate_hours,
                start_date, due_date, acceptance_criteria, source, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                project_id, iteration_id, parent_id, kind, discipline, title.strip(), description.strip(),
                status, priority, reporter_user_id, assignee_user_id, float(estimate_hours or 0),
                start_date or "", due_date or "", acceptance_criteria.strip(), source,
                timestamp, timestamp,
            ),
        )
        return int(cur.lastrowid)

    def update_work_item(self, work_item_id: int, actor_user_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        current = self.get_work_item(work_item_id)
        self._assert_permission(current["projectId"], actor_user_id)
        allowed = {
            "iterationId": "iteration_id",
            "parentId": "parent_id",
            "kind": "kind",
            "discipline": "discipline",
            "title": "title",
            "description": "description",
            "status": "status",
            "priority": "priority",
            "assigneeUserId": "assignee_user_id",
            "estimateHours": "estimate_hours",
            "startDate": "start_date",
            "dueDate": "due_date",
            "acceptanceCriteria": "acceptance_criteria",
        }
        assignments = []
        values: list[Any] = []
        for key, value in patch.items():
            if key not in allowed:
                continue
            assignments.append(f"{allowed[key]} = ?")
            values.append(value)
        if not assignments:
            return current
        kind = patch.get("kind", current["kind"])
        discipline = patch.get("discipline", current["discipline"])
        status = patch.get("status", current["status"])
        priority = patch.get("priority", current["priority"])
        self._validate_work_item(kind, discipline, status, priority)
        timestamp = now_text()
        assignments.append("updated_at = ?")
        values.extend([timestamp, work_item_id])
        with closing(self._connect()) as conn, conn:
            conn.execute(f"UPDATE platform_work_items SET {', '.join(assignments)} WHERE id = ?", values)
            parent_id = patch.get("parentId", current["parentId"])
            if current["kind"] == "缺陷" and status in {"已完成", "已关闭"} and parent_id:
                self._advance_quality_complete(conn, int(parent_id), timestamp)
            self._audit(conn, current["projectId"], actor_user_id, "update_work_item", "work_item", work_item_id, patch)
        return self.get_work_item(work_item_id)

    def get_work_item(self, work_item_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn:
            row = conn.execute(self._work_item_select() + " WHERE w.id = ?", (work_item_id,)).fetchone()
            if row is None:
                raise KeyError(f"找不到工作项：{work_item_id}")
            dependencies = self._dependency_map(conn, [work_item_id])
        return self._work_item_dict(row, dependencies.get(work_item_id, []))

    def list_work_items(
        self,
        project_id: int,
        iteration_id: int | None = None,
        kind: str | None = None,
        discipline: str | None = None,
        status: str | None = None,
    ) -> list[dict[str, Any]]:
        where = ["w.project_id = ?"]
        values: list[Any] = [project_id]
        for column, value in (("w.iteration_id", iteration_id), ("w.kind", kind), ("w.discipline", discipline), ("w.status", status)):
            if value not in (None, ""):
                where.append(f"{column} = ?")
                values.append(value)
        with closing(self._connect()) as conn:
            rows = conn.execute(
                self._work_item_select() + f" WHERE {' AND '.join(where)} ORDER BY w.parent_id IS NOT NULL, w.parent_id, w.id",
                values,
            ).fetchall()
            ids = [int(row["id"]) for row in rows]
            dependencies = self._dependency_map(conn, ids)
        return [self._work_item_dict(row, dependencies.get(int(row["id"]), [])) for row in rows]

    def _work_item_select(self) -> str:
        return """
            SELECT w.*, i.name AS iteration_name,
                   reporter.name AS reporter_name,
                   assignee.name AS assignee_name,
                   assignee.discipline AS assignee_discipline
            FROM platform_work_items w
            LEFT JOIN platform_iterations i ON i.id = w.iteration_id
            JOIN platform_users reporter ON reporter.id = w.reporter_user_id
            LEFT JOIN platform_users assignee ON assignee.id = w.assignee_user_id
        """

    def _dependency_map(self, conn: sqlite3.Connection, work_item_ids: list[int]) -> dict[int, list[int]]:
        if not work_item_ids:
            return {}
        marks = ",".join("?" for _ in work_item_ids)
        rows = conn.execute(
            f"SELECT work_item_id, depends_on_id FROM platform_dependencies WHERE work_item_id IN ({marks}) ORDER BY depends_on_id",
            work_item_ids,
        ).fetchall()
        result: dict[int, list[int]] = {}
        for row in rows:
            result.setdefault(int(row["work_item_id"]), []).append(int(row["depends_on_id"]))
        return result

    def decompose_requirement(
        self,
        project_id: int,
        iteration_id: int | None,
        actor_user_id: int,
        text: str,
        title: str = "",
    ) -> dict[str, Any]:
        self._assert_permission(project_id, actor_user_id)
        source_text = text.strip()
        if not source_text:
            raise ValueError("原始需求不能为空")
        root_title = title.strip() or source_text[:28]
        timestamp = now_text()
        templates = [
            ("美术", "场景、角色与视觉资源清单", "模型、贴图、动画、特效和界面资源齐全", 16),
            ("美术", "视觉规范与多状态表现", "关键状态的视觉层级清晰且可复核", 12),
            ("程序", "功能逻辑、状态与配置实现", "主流程、异常回退和配置字段通过联调", 20),
            ("程序", "交互接入与兼容降级", "低端机和异常条件下功能仍可用", 16),
            ("TA", "Shader、资源规范与性能预算", "材质、变体、批次和资源预算符合项目标准", 12),
            ("TA", "目标机型性能验证与验收证据", "提供目标机型帧率、批次和截图证据", 8),
        ]
        with closing(self._connect()) as conn, conn:
            parent_id = self._insert_work_item(
                conn, project_id, iteration_id, None, "需求", "协同", root_title, source_text,
                "待确认", "高", actor_user_id, None, 0, "", "",
                "美术、程序、TA 子任务全部完成并通过人工验收", "智能拆解 rule-v1", timestamp,
            )
            child_ids = []
            for discipline, suffix, acceptance, hours in templates:
                child_ids.append(self._insert_work_item(
                    conn, project_id, iteration_id, parent_id, "子任务", discipline,
                    f"{root_title}｜{suffix}", source_text, "待确认", "高", actor_user_id,
                    None, hours, "", "", acceptance, "智能拆解 rule-v1", timestamp,
                ))
            dependency_pairs = [(child_ids[1], child_ids[2]), (child_ids[3], child_ids[5])]
            conn.executemany(
                "INSERT INTO platform_dependencies(work_item_id, depends_on_id, relation_type, created_at) VALUES (?, ?, '前置依赖', ?)",
                [(work_id, depends_id, timestamp) for work_id, depends_id in dependency_pairs],
            )
            self._audit(
                conn, project_id, actor_user_id, "decompose_requirement", "work_item", parent_id,
                {"provider": "rule-v1", "childIds": child_ids, "dependencyCount": len(dependency_pairs)},
            )
        return {
            "parent": self.get_work_item(parent_id),
            "children": [self.get_work_item(work_id) for work_id in child_ids],
            "dependencies": [{"workItemId": work_id, "dependsOnId": depends_id} for work_id, depends_id in dependency_pairs],
            "questions": ["确认目标版本、负责人和截止日期", "确认目标机型与量化验收标准"],
            "provider": "rule-v1",
        }

    def add_comment(self, work_item_id: int, actor_user_id: int, content: str) -> dict[str, Any]:
        work_item = self.get_work_item(work_item_id)
        self._assert_permission(work_item["projectId"], actor_user_id)
        text = content.strip()
        if not text:
            raise ValueError("评论不能为空")
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO platform_comments(work_item_id, user_id, content, created_at) VALUES (?, ?, ?, ?)",
                (work_item_id, actor_user_id, text, timestamp),
            )
            comment_id = int(cur.lastrowid)
            self._audit(conn, work_item["projectId"], actor_user_id, "add_comment", "work_item", work_item_id, {"commentId": comment_id})
        return next(comment for comment in self.list_comments(work_item_id) if comment["id"] == comment_id)

    def list_comments(self, work_item_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT c.*, u.name AS author_name, u.discipline AS author_discipline
                FROM platform_comments c JOIN platform_users u ON u.id = c.user_id
                WHERE c.work_item_id = ? ORDER BY c.id
                """,
                (work_item_id,),
            ).fetchall()
        return [
            {
                "id": int(row["id"]),
                "workItemId": int(row["work_item_id"]),
                "content": row["content"],
                "author": {"id": int(row["user_id"]), "name": row["author_name"], "discipline": row["author_discipline"]},
                "createdAt": row["created_at"],
            }
            for row in rows
        ]

    def create_test_case(
        self,
        project_id: int,
        work_item_id: int,
        actor_user_id: int,
        title: str,
        steps: str,
        expected: str,
        assignee_user_id: int | None = None,
    ) -> dict[str, Any]:
        self._assert_permission(project_id, actor_user_id)
        work_item = self.get_work_item(work_item_id)
        if work_item["projectId"] != project_id:
            raise ValueError("测试用例与工作项不属于同一项目")
        timestamp = now_text()
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                """
                INSERT INTO platform_test_cases(
                    project_id, work_item_id, title, steps, expected, status,
                    assignee_user_id, created_by_user_id, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, '待执行', ?, ?, ?, ?)
                """,
                (project_id, work_item_id, title.strip(), steps.strip(), expected.strip(), assignee_user_id, actor_user_id, timestamp, timestamp),
            )
            test_id = int(cur.lastrowid)
            self._audit(conn, project_id, actor_user_id, "create_test_case", "test_case", test_id, {"workItemId": work_item_id})
        return next(test for test in self.list_test_cases(project_id) if test["id"] == test_id)

    def list_test_cases(self, project_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT t.*, w.title AS work_item_title, u.name AS assignee_name
                FROM platform_test_cases t
                JOIN platform_work_items w ON w.id = t.work_item_id
                LEFT JOIN platform_users u ON u.id = t.assignee_user_id
                WHERE t.project_id = ? ORDER BY t.id DESC
                """,
                (project_id,),
            ).fetchall()
        return [
            {
                "id": int(row["id"]), "projectId": int(row["project_id"]),
                "workItemId": int(row["work_item_id"]), "workItemTitle": row["work_item_title"],
                "title": row["title"], "steps": row["steps"], "expected": row["expected"],
                "status": row["status"], "actualResult": row["actual_result"],
                "assignee": ({"id": int(row["assignee_user_id"]), "name": row["assignee_name"]} if row["assignee_user_id"] else None),
                "createdAt": row["created_at"], "updatedAt": row["updated_at"],
            }
            for row in rows
        ]

    def update_test_case(self, test_case_id: int, actor_user_id: int, patch: dict[str, Any]) -> dict[str, Any]:
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT project_id, work_item_id FROM platform_test_cases WHERE id = ?", (test_case_id,)).fetchone()
        if row is None:
            raise KeyError(f"找不到测试用例：{test_case_id}")
        project_id = int(row["project_id"])
        work_item_id = int(row["work_item_id"])
        self._assert_permission(project_id, actor_user_id)
        allowed = {"status": "status", "actualResult": "actual_result", "assigneeUserId": "assignee_user_id"}
        assignments: list[str] = []
        values: list[Any] = []
        for key, column in allowed.items():
            if key not in patch:
                continue
            value = patch[key]
            if key == "status" and value not in TEST_CASE_STATUSES:
                raise ValueError(f"不支持的测试状态：{value}")
            if key == "actualResult":
                value = str(value).strip()
            assignments.append(f"{column} = ?")
            values.append(value)
        if not assignments:
            raise ValueError("没有可更新的测试字段")
        timestamp = now_text()
        assignments.append("updated_at = ?")
        values.extend([timestamp, test_case_id])
        with closing(self._connect()) as conn, conn:
            conn.execute(f"UPDATE platform_test_cases SET {', '.join(assignments)} WHERE id = ?", values)
            if patch.get("status") == "通过":
                self._advance_quality_complete(conn, work_item_id, timestamp)
            self._audit(conn, project_id, actor_user_id, "update_test_case", "test_case", test_case_id, patch)
        return next(test for test in self.list_test_cases(project_id) if test["id"] == test_case_id)

    def _advance_quality_complete(self, conn: sqlite3.Connection, work_item_id: int, timestamp: str) -> None:
        test_counts = conn.execute(
            "SELECT COUNT(*) AS total, SUM(CASE WHEN status <> '通过' THEN 1 ELSE 0 END) AS remaining FROM platform_test_cases WHERE work_item_id = ?",
            (work_item_id,),
        ).fetchone()
        open_defects = conn.execute(
            "SELECT COUNT(*) FROM platform_work_items WHERE parent_id = ? AND kind = '缺陷' AND status NOT IN ('已完成', '已关闭')",
            (work_item_id,),
        ).fetchone()[0]
        if int(test_counts["total"] or 0) > 0 and int(test_counts["remaining"] or 0) == 0 and int(open_defects) == 0:
            conn.execute(
                "UPDATE platform_work_items SET status = '待验收', updated_at = ? WHERE id = ? AND status IN ('待测试', '测试中')",
                (timestamp, work_item_id),
            )

    def review_work_item(
        self,
        work_item_id: int,
        reviewer_user_id: int,
        decision: str,
        evidence: str,
        confidence: float,
        comment: str,
    ) -> dict[str, Any]:
        work_item = self.get_work_item(work_item_id)
        self._assert_permission(work_item["projectId"], reviewer_user_id, manage=True)
        if decision not in {"通过", "驳回"}:
            raise ValueError("验收结论只支持通过或驳回")
        confidence_value = float(confidence)
        if not 0 <= confidence_value <= 1:
            raise ValueError("置信度必须在 0 到 1 之间")
        timestamp = now_text()
        next_status = "已完成" if decision == "通过" else "已驳回"
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO platform_approvals(work_item_id, reviewer_user_id, decision, evidence, confidence, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (work_item_id, reviewer_user_id, decision, evidence.strip(), confidence_value, comment.strip(), timestamp),
            )
            approval_id = int(cur.lastrowid)
            conn.execute("UPDATE platform_work_items SET status = ?, updated_at = ? WHERE id = ?", (next_status, timestamp, work_item_id))
            if decision == "驳回":
                memory_content = "；".join(part for part in (evidence.strip(), comment.strip()) if part)
                conn.execute(
                    "INSERT INTO platform_memories(project_id, category, title, content, source_type, source_id, weight, created_at) VALUES (?, '验收反馈', ?, ?, 'approval', ?, 1, ?)",
                    (work_item["projectId"], f"{work_item['title']} 的验收补充要求", memory_content, approval_id, timestamp),
                )
            self._audit(conn, work_item["projectId"], reviewer_user_id, "review_work_item", "work_item", work_item_id, {"decision": decision, "approvalId": approval_id})
        return {
            "workItem": self.get_work_item(work_item_id),
            "approval": next(approval for approval in self.list_approvals(work_item["projectId"]) if approval["id"] == approval_id),
        }

    def list_approvals(self, project_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT a.*, w.project_id, w.title AS work_item_title, u.name AS reviewer_name
                FROM platform_approvals a
                JOIN platform_work_items w ON w.id = a.work_item_id
                JOIN platform_users u ON u.id = a.reviewer_user_id
                WHERE w.project_id = ? ORDER BY a.id DESC
                """,
                (project_id,),
            ).fetchall()
        return [
            {
                "id": int(row["id"]), "workItemId": int(row["work_item_id"]),
                "workItemTitle": row["work_item_title"], "decision": row["decision"],
                "evidence": row["evidence"], "confidence": float(row["confidence"]),
                "comment": row["comment"],
                "reviewer": {"id": int(row["reviewer_user_id"]), "name": row["reviewer_name"]},
                "createdAt": row["created_at"],
            }
            for row in rows
        ]

    def list_memories(self, project_id: int) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT * FROM platform_memories WHERE project_id = ? ORDER BY weight DESC, id DESC",
                (project_id,),
            ).fetchall()
        return [
            {
                "id": int(row["id"]), "projectId": int(row["project_id"]),
                "category": row["category"], "title": row["title"], "content": row["content"],
                "sourceType": row["source_type"], "sourceId": row["source_id"],
                "weight": float(row["weight"]), "createdAt": row["created_at"],
            }
            for row in rows
        ]

    def list_audit(self, project_id: int, limit: int = 100) -> list[dict[str, Any]]:
        with closing(self._connect()) as conn:
            rows = conn.execute(
                """
                SELECT a.*, u.name AS user_name
                FROM platform_audit_logs a JOIN platform_users u ON u.id = a.user_id
                WHERE a.project_id = ? ORDER BY a.id DESC LIMIT ?
                """,
                (project_id, int(limit)),
            ).fetchall()
        return [
            {
                "id": int(row["id"]), "projectId": int(row["project_id"]),
                "user": {"id": int(row["user_id"]), "name": row["user_name"]},
                "action": row["action"], "entityType": row["entity_type"],
                "entityId": row["entity_id"], "detail": json.loads(row["detail_json"] or "{}"),
                "createdAt": row["created_at"],
            }
            for row in rows
        ]

    def project_overview(self, project_id: int) -> dict[str, Any]:
        with closing(self._connect()) as conn:
            counts = conn.execute(
                """
                SELECT COUNT(*) AS work_item_count,
                       SUM(CASE WHEN status = '已完成' THEN 1 ELSE 0 END) AS completed_count,
                       SUM(CASE WHEN kind = '缺陷' AND status NOT IN ('已完成', '已关闭') THEN 1 ELSE 0 END) AS open_defect_count,
                       SUM(CASE WHEN status IN ('待确认', '待验收') THEN 1 ELSE 0 END) AS pending_review_count
                FROM platform_work_items WHERE project_id = ?
                """,
                (project_id,),
            ).fetchone()
            test_count = conn.execute("SELECT COUNT(*) FROM platform_test_cases WHERE project_id = ?", (project_id,)).fetchone()[0]
            memory_count = conn.execute("SELECT COUNT(*) FROM platform_memories WHERE project_id = ?", (project_id,)).fetchone()[0]
        return {
            "project": self.get_project(project_id),
            "summary": {
                "workItemCount": int(counts["work_item_count"] or 0),
                "completedCount": int(counts["completed_count"] or 0),
                "openDefectCount": int(counts["open_defect_count"] or 0),
                "pendingReviewCount": int(counts["pending_review_count"] or 0),
                "testCaseCount": int(test_count),
                "memoryCount": int(memory_count),
                "memberCount": len(self.list_members(project_id)),
            },
            "iterations": self.list_iterations(project_id),
        }

    def workspace_overview(self, user_id: int) -> dict[str, Any]:
        """返回用户可见项目的真实组合视图。"""
        self.get_user(user_id)
        projects = self.list_projects(user_id)
        project_cards: list[dict[str, Any]] = []
        my_work: list[dict[str, Any]] = []
        recent_activity: list[dict[str, Any]] = []
        total_items = 0
        completed_items = 0
        open_defects = 0

        for project in projects:
            report = self.project_report(project["id"], days=30)
            iterations = self.list_iterations(project["id"])
            current_iteration = next(
                (iteration for iteration in iterations if iteration["status"] == "进行中"),
                iterations[0] if iterations else None,
            )
            project_cards.append({
                **project,
                "summary": report["summary"],
                "progress": report["summary"]["completionRate"],
                "currentIteration": current_iteration,
            })
            total_items += report["summary"]["workItemCount"]
            completed_items += report["summary"]["completedCount"]
            open_defects += report["summary"]["openDefectCount"]
            my_work.extend(
                item for item in self.list_work_items(project["id"])
                if item["assignee"] and item["assignee"]["id"] == user_id
                and item["status"] not in {"已完成", "已关闭"}
            )
            recent_activity.extend(self.list_audit(project["id"], limit=8))

        my_work.sort(key=lambda item: item["updatedAt"], reverse=True)
        recent_activity.sort(key=lambda entry: entry["createdAt"], reverse=True)
        return {
            "ok": True,
            "currentUser": self.get_user(user_id),
            "summary": {
                "projectCount": len(project_cards),
                "activeProjectCount": sum(project["status"] == "进行中" for project in projects),
                "workItemCount": total_items,
                "completedCount": completed_items,
                "openDefectCount": open_defects,
                "completionRate": round(completed_items * 100 / total_items) if total_items else 0,
            },
            "projects": project_cards,
            "myWork": my_work[:8],
            "recentActivity": recent_activity[:10],
        }

    def project_report(self, project_id: int, days: int = 30) -> dict[str, Any]:
        """生成一个项目的真实进度、分布和趋势报表。"""
        if days not in {7, 30}:
            raise ValueError("days 只支持 7 或 30")
        project = self.get_project(project_id)
        today = date.today()
        first_day = today - timedelta(days=days - 1)
        with closing(self._connect()) as conn:
            counts = conn.execute(
                """
                SELECT COUNT(*) AS work_item_count,
                       SUM(CASE WHEN kind = '需求' THEN 1 ELSE 0 END) AS requirement_count,
                       SUM(CASE WHEN kind IN ('任务', '子任务') THEN 1 ELSE 0 END) AS task_count,
                       SUM(CASE WHEN status IN ('已完成', '已关闭') THEN 1 ELSE 0 END) AS completed_count,
                       SUM(CASE WHEN kind = '缺陷' AND status NOT IN ('已完成', '已关闭') THEN 1 ELSE 0 END) AS open_defect_count,
                       SUM(CASE WHEN due_date <> '' AND due_date < ? AND status NOT IN ('已完成', '已关闭') THEN 1 ELSE 0 END) AS overdue_count,
                       SUM(estimate_hours) AS estimate_hours,
                       SUM(CASE WHEN status IN ('已完成', '已关闭') THEN estimate_hours ELSE 0 END) AS completed_hours
                FROM platform_work_items WHERE project_id = ?
                """,
                (today.isoformat(), project_id),
            ).fetchone()
            status_rows = conn.execute(
                "SELECT status, COUNT(*) AS count FROM platform_work_items WHERE project_id = ? GROUP BY status ORDER BY count DESC, status",
                (project_id,),
            ).fetchall()
            discipline_rows = conn.execute(
                "SELECT discipline, COUNT(*) AS count FROM platform_work_items WHERE project_id = ? GROUP BY discipline ORDER BY count DESC, discipline",
                (project_id,),
            ).fetchall()
            priority_rows = conn.execute(
                "SELECT priority, COUNT(*) AS count FROM platform_work_items WHERE project_id = ? GROUP BY priority ORDER BY count DESC, priority",
                (project_id,),
            ).fetchall()
            trend_rows = conn.execute(
                """
                SELECT day,
                       SUM(created_count) AS created_count,
                       SUM(updated_count) AS updated_count,
                       SUM(completed_count) AS completed_count
                FROM (
                    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS created_count, 0 AS updated_count, 0 AS completed_count
                    FROM platform_work_items WHERE project_id = ? AND substr(created_at, 1, 10) >= ? GROUP BY day
                    UNION ALL
                    SELECT substr(updated_at, 1, 10) AS day, 0, COUNT(*), 0
                    FROM platform_work_items WHERE project_id = ? AND substr(updated_at, 1, 10) >= ? GROUP BY day
                    UNION ALL
                    SELECT substr(updated_at, 1, 10) AS day, 0, 0, COUNT(*)
                    FROM platform_work_items WHERE project_id = ? AND status IN ('已完成', '已关闭') AND substr(updated_at, 1, 10) >= ? GROUP BY day
                ) GROUP BY day ORDER BY day
                """,
                (project_id, first_day.isoformat(), project_id, first_day.isoformat(), project_id, first_day.isoformat()),
            ).fetchall()
            iteration_rows = conn.execute(
                """
                SELECT i.id, i.name, i.status, i.start_date, i.end_date,
                       COUNT(w.id) AS work_item_count,
                       SUM(CASE WHEN w.status IN ('已完成', '已关闭') THEN 1 ELSE 0 END) AS completed_count,
                       SUM(CASE WHEN w.kind = '缺陷' AND w.status NOT IN ('已完成', '已关闭') THEN 1 ELSE 0 END) AS open_defect_count
                FROM platform_iterations i
                LEFT JOIN platform_work_items w ON w.iteration_id = i.id
                WHERE i.project_id = ?
                GROUP BY i.id ORDER BY i.start_date DESC, i.id DESC
                """,
                (project_id,),
            ).fetchall()

        work_item_count = int(counts["work_item_count"] or 0)
        completed_count = int(counts["completed_count"] or 0)
        by_day = {row["day"]: row for row in trend_rows}
        trend = []
        for offset in range(days):
            day = (first_day + timedelta(days=offset)).isoformat()
            row = by_day.get(day)
            trend.append({
                "date": day,
                "created": int(row["created_count"] or 0) if row else 0,
                "updated": int(row["updated_count"] or 0) if row else 0,
                "completed": int(row["completed_count"] or 0) if row else 0,
            })
        iterations = []
        for row in iteration_rows:
            item_count = int(row["work_item_count"] or 0)
            done_count = int(row["completed_count"] or 0)
            iterations.append({
                "id": int(row["id"]), "name": row["name"], "status": row["status"],
                "startDate": row["start_date"], "endDate": row["end_date"],
                "workItemCount": item_count, "completedCount": done_count,
                "openDefectCount": int(row["open_defect_count"] or 0),
                "progress": round(done_count * 100 / item_count) if item_count else 0,
            })
        return {
            "ok": True,
            "rangeDays": days,
            "generatedAt": now_text(),
            "project": project,
            "summary": {
                "workItemCount": work_item_count,
                "requirementCount": int(counts["requirement_count"] or 0),
                "taskCount": int(counts["task_count"] or 0),
                "completedCount": completed_count,
                "openDefectCount": int(counts["open_defect_count"] or 0),
                "overdueCount": int(counts["overdue_count"] or 0),
                "estimateHours": float(counts["estimate_hours"] or 0),
                "completedHours": float(counts["completed_hours"] or 0),
                "completionRate": round(completed_count * 100 / work_item_count) if work_item_count else 0,
            },
            "statusDistribution": [{"status": row["status"], "count": int(row["count"])} for row in status_rows],
            "disciplineDistribution": [{"discipline": row["discipline"], "count": int(row["count"])} for row in discipline_rows],
            "priorityDistribution": [{"priority": row["priority"], "count": int(row["count"])} for row in priority_rows],
            "trend": trend,
            "iterations": iterations,
        }

    def bootstrap(self, user_id: int | None = None, project_id: int | None = None) -> dict[str, Any]:
        users = self.list_users()
        if not users:
            raise RuntimeError("平台没有可用用户")
        current_user = self.get_user(user_id) if user_id else next((user for user in users if user["globalRole"] == "管理员"), users[0])
        projects = self.list_projects(current_user["id"])
        if not projects:
            raise PermissionError("当前用户尚未加入任何项目")
        current_project = self.get_project(project_id) if project_id else projects[0]
        member = self._membership(current_project["id"], current_user["id"])
        if member is None:
            raise PermissionError("当前用户不是该项目成员")
        iterations = self.list_iterations(current_project["id"])
        current_iteration = next((iteration for iteration in iterations if iteration["status"] == "进行中"), iterations[0] if iterations else None)
        role = member["role"]
        return {
            "ok": True,
            "currentUser": current_user,
            "currentProject": current_project,
            "currentIteration": current_iteration,
            "users": users,
            "projects": projects,
            "members": self.list_members(current_project["id"]),
            "iterations": iterations,
            "permissions": {
                "role": role,
                "canWrite": role in WRITE_ROLES,
                "canManageProject": role in MANAGE_ROLES,
                "canApprove": role in MANAGE_ROLES,
            },
            "overview": self.project_overview(current_project["id"]),
        }

    def _membership(self, project_id: int, user_id: int) -> sqlite3.Row | None:
        with closing(self._connect()) as conn:
            return conn.execute(
                "SELECT * FROM platform_project_members WHERE project_id = ? AND user_id = ?",
                (project_id, user_id),
            ).fetchone()

    def _assert_permission(self, project_id: int, user_id: int, manage: bool = False) -> str:
        self.get_user(user_id)
        membership = self._membership(project_id, user_id)
        if membership is None:
            raise PermissionError("当前用户不是项目成员")
        role = membership["role"]
        allowed = MANAGE_ROLES if manage else WRITE_ROLES
        if role not in allowed:
            raise PermissionError(f"当前项目角色为{role}，没有此操作权限")
        return role

    def _validate_work_item(self, kind: str, discipline: str, status: str, priority: str) -> None:
        if kind not in WORK_ITEM_KINDS:
            raise ValueError(f"不支持的工作项类型：{kind}")
        if discipline not in DISCIPLINES:
            raise ValueError(f"不支持的专业：{discipline}")
        if status not in WORK_ITEM_STATUSES:
            raise ValueError(f"不支持的工作项状态：{status}")
        if priority not in PRIORITIES:
            raise ValueError(f"不支持的优先级：{priority}")

    def _audit(
        self,
        conn: sqlite3.Connection,
        project_id: int,
        user_id: int,
        action: str,
        entity_type: str,
        entity_id: int | None,
        detail: dict[str, Any],
    ) -> None:
        conn.execute(
            "INSERT INTO platform_audit_logs(project_id, user_id, action, entity_type, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (project_id, user_id, action, entity_type, entity_id, json.dumps(detail, ensure_ascii=False), now_text()),
        )

    def _user_dict(self, row: sqlite3.Row, project_role: str | None = None) -> dict[str, Any]:
        data = {
            "id": int(row["id"]), "name": row["name"], "department": row["department"],
            "discipline": row["discipline"], "globalRole": row["global_role"],
            "active": bool(row["active"]), "createdAt": row["created_at"], "updatedAt": row["updated_at"],
        }
        if project_role is not None:
            data["projectRole"] = project_role
        return data

    def _project_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": int(row["id"]), "name": row["name"], "description": row["description"],
            "status": row["status"],
            "owner": {"id": int(row["owner_user_id"]), "name": row["owner_name"]},
            "createdAt": row["created_at"], "updatedAt": row["updated_at"],
        }

    def _iteration_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": int(row["id"]), "projectId": int(row["project_id"]), "name": row["name"],
            "goal": row["goal"], "startDate": row["start_date"], "endDate": row["end_date"],
            "status": row["status"], "createdAt": row["created_at"], "updatedAt": row["updated_at"],
        }

    def _work_item_dict(self, row: sqlite3.Row, dependency_ids: list[int]) -> dict[str, Any]:
        return {
            "id": int(row["id"]), "projectId": int(row["project_id"]),
            "iterationId": row["iteration_id"], "iterationName": row["iteration_name"],
            "parentId": row["parent_id"], "kind": row["kind"], "discipline": row["discipline"],
            "title": row["title"], "description": row["description"], "status": row["status"],
            "priority": row["priority"],
            "reporter": {"id": int(row["reporter_user_id"]), "name": row["reporter_name"]},
            "assignee": ({"id": int(row["assignee_user_id"]), "name": row["assignee_name"], "discipline": row["assignee_discipline"]} if row["assignee_user_id"] else None),
            "estimateHours": float(row["estimate_hours"]), "startDate": row["start_date"],
            "dueDate": row["due_date"], "acceptanceCriteria": row["acceptance_criteria"],
            "source": row["source"], "dependsOnIds": dependency_ids,
            "createdAt": row["created_at"], "updatedAt": row["updated_at"],
        }
