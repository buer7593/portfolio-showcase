#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""提效工具目录同步器正式桌面窗口。"""

from __future__ import annotations

import datetime as dt
import importlib.util
import os
import queue
import sys
import threading
import traceback
from pathlib import Path
from tkinter import BOTH, END, LEFT, RIGHT, TOP, VERTICAL, X, Y, Button, Frame, Label, StringVar, Text, Tk, Toplevel, messagebox
from tkinter import ttk


BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
SCRIPT_DIR = Path(__file__).resolve().parent
CORE_PATH = BUNDLE_DIR / "工具目录同步器.py"
SYNC_TOOL_FOLDER = "提效工具目录同步器"


def load_core():
    spec = importlib.util.spec_from_file_location("tools_directory_sync_core", CORE_PATH)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载同步器核心：{CORE_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


core = load_core()


class QueueLogger:
    """File logger that streams messages back to the Tkinter main thread."""

    def __init__(self, root: Path, events: "queue.Queue[tuple]") -> None:
        log_dir = root / SYNC_TOOL_FOLDER / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        self.path = log_dir / f"工具目录同步器_GUI_{stamp}.log"
        self.events = events

    def write(self, text: str = "") -> None:
        line = text if text is not None else ""
        with self.path.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(line + "\n")
        self.events.put(("log", line))


class SyncApp:
    def __init__(self, root_arg: str | None = None) -> None:
        self.window = Tk()
        self.window.title("提效工具目录同步器")
        self.window.geometry("1180x760")
        self.window.minsize(980, 620)

        self.events: "queue.Queue[tuple]" = queue.Queue()
        self.root_path = core.normalize_root(root_arg)
        self.busy = False
        self.last_status = None

        self.root_text = StringVar(value=f"根目录：{self.root_path}")
        self.branch_text = StringVar(value="根分支：读取中")
        self.remote_text = StringVar(value="远端状态：读取中")
        self.dirty_text = StringVar(value="Dirty：读取中")
        self.log_text = StringVar(value="日志：")

        self._build_ui()
        self.window.after(120, self._poll_events)
        self.refresh_status()

    def _build_ui(self) -> None:
        top = Frame(self.window, padx=12, pady=10)
        top.pack(side=TOP, fill=X)
        Label(top, textvariable=self.root_text, anchor="w", font=("Microsoft YaHei UI", 10, "bold")).pack(fill=X)

        summary = Frame(top)
        summary.pack(fill=X, pady=(8, 0))
        Label(summary, textvariable=self.branch_text, width=30, anchor="w").pack(side=LEFT)
        Label(summary, textvariable=self.remote_text, width=58, anchor="w").pack(side=LEFT, padx=(12, 0))
        Label(summary, textvariable=self.dirty_text, width=22, anchor="w").pack(side=LEFT, padx=(12, 0))

        buttons = Frame(top)
        buttons.pack(fill=X, pady=(10, 0))
        self.btn_refresh = Button(buttons, text="刷新状态", command=self.refresh_status, width=14)
        self.btn_pull = Button(buttons, text="拉取最新远端", command=self.pull_latest, width=16)
        self.btn_push = Button(buttons, text="提交并推送", command=self.preview_push, width=16)
        self.btn_push_selected = Button(buttons, text="推送选中仓库", command=self.preview_selected_push, width=16)
        for button in [self.btn_refresh, self.btn_pull, self.btn_push, self.btn_push_selected]:
            button.pack(side=LEFT, padx=(0, 8))

        governance_buttons = Frame(top)
        governance_buttons.pack(fill=X, pady=(8, 0))
        self.btn_doctor = Button(governance_buttons, text="治理检查", command=self.governance_doctor, width=14)
        self.btn_generate = Button(governance_buttons, text="生成入口文档", command=self.generate_governance, width=16)
        self.btn_logs = Button(governance_buttons, text="打开日志目录", command=self.open_logs, width=14)
        self.btn_root = Button(governance_buttons, text="打开工具目录", command=self.open_root, width=14)
        for button in [self.btn_doctor, self.btn_generate, self.btn_logs, self.btn_root]:
            button.pack(side=LEFT, padx=(0, 8))

        table_frame = Frame(self.window, padx=12)
        table_frame.pack(fill=BOTH, expand=True)
        columns = ("name", "branch", "upstream", "head", "ahead", "behind", "dirty")
        self.tree = ttk.Treeview(table_frame, columns=columns, show="headings", height=18)
        headings = {
            "name": "项目",
            "branch": "分支",
            "upstream": "远端跟踪",
            "head": "当前提交",
            "ahead": "本地领先",
            "behind": "远端领先",
            "dirty": "未提交",
        }
        widths = {
            "name": 300,
            "branch": 110,
            "upstream": 210,
            "head": 90,
            "ahead": 80,
            "behind": 80,
            "dirty": 80,
        }
        for col in columns:
            self.tree.heading(col, text=headings[col])
            self.tree.column(col, width=widths[col], minwidth=60, anchor="w")
        scroll = ttk.Scrollbar(table_frame, orient=VERTICAL, command=self.tree.yview)
        self.tree.configure(yscrollcommand=scroll.set)
        self.tree.pack(side=LEFT, fill=BOTH, expand=True)
        scroll.pack(side=RIGHT, fill=Y)

        log_frame = Frame(self.window, padx=12, pady=10)
        log_frame.pack(fill=BOTH)
        Label(log_frame, textvariable=self.log_text, anchor="w").pack(fill=X)
        self.log_panel = Text(log_frame, height=12, wrap="word", font=("Consolas", 10))
        log_scroll = ttk.Scrollbar(log_frame, orient=VERTICAL, command=self.log_panel.yview)
        self.log_panel.configure(yscrollcommand=log_scroll.set)
        self.log_panel.pack(side=LEFT, fill=BOTH, expand=True)
        log_scroll.pack(side=RIGHT, fill=Y)

    def _set_busy(self, busy: bool) -> None:
        self.busy = busy
        state = "disabled" if busy else "normal"
        for button in [
            self.btn_refresh,
            self.btn_pull,
            self.btn_push,
            self.btn_push_selected,
            self.btn_doctor,
            self.btn_generate,
        ]:
            button.configure(state=state)

    def _append_log(self, text: str) -> None:
        self.log_panel.insert(END, text + "\n")
        self.log_panel.see(END)

    def _poll_events(self) -> None:
        try:
            while True:
                item = self.events.get_nowait()
                kind = item[0]
                if kind == "log":
                    self._append_log(item[1])
                elif kind == "status":
                    self._apply_status(item[1])
                    self._set_busy(False)
                    self._append_log("状态刷新完成。")
                elif kind == "pull_done":
                    self._apply_status(item[1])
                    self._set_busy(False)
                    messagebox.showinfo("拉取完成", "根仓库和 submodule 已完成安全拉取。")
                elif kind == "push_preview":
                    self._set_busy(False)
                    self._show_push_confirmation(item[1], item[2])
                elif kind == "selected_push_preview":
                    self._set_busy(False)
                    self._show_selected_push_confirmation(item[1], item[2], item[3], item[4])
                elif kind == "push_done":
                    self._apply_status(item[1])
                    self._set_busy(False)
                    messagebox.showinfo("提交完成", "提交、推送和根仓库 submodule 指针更新流程已结束。")
                elif kind == "selected_push_done":
                    self._apply_status(item[1])
                    self._set_busy(False)
                    messagebox.showinfo("选中推送完成", "选中仓库推送流程已结束。")
                elif kind == "doctor_done":
                    report = item[1]
                    self._set_busy(False)
                    summary = f"错误：{len(report.errors)}，警告：{len(report.warnings)}"
                    if report.ok:
                        messagebox.showinfo("治理检查通过", summary)
                    else:
                        messagebox.showwarning("治理检查未通过", summary + "\n请查看日志中的具体问题。")
                elif kind == "generate_done":
                    self._apply_status(item[1])
                    self._set_busy(False)
                    messagebox.showinfo("生成完成", "README、HTML、项目清单和远端状态清单已统一生成。")
                elif kind == "error":
                    self._set_busy(False)
                    self._append_log(f"错误：{item[1]}")
                    messagebox.showerror("操作中止", item[1])
        except queue.Empty:
            pass
        self.window.after(120, self._poll_events)

    def _apply_status(self, status) -> None:
        self.last_status = status
        self.repo_by_name = {repo.name: repo for repo in status.submodules}
        root_info = status.root
        remote = root_info.upstream or "未设置 upstream"
        sync_state = f"ahead {root_info.ahead} / behind {root_info.behind}"
        self.branch_text.set(f"根分支：{root_info.branch or 'DETACHED'}")
        self.remote_text.set(f"远端：{remote}（{sync_state}）")
        self.dirty_text.set(f"未提交仓库：{status.dirty_repo_count} / {status.submodule_count + 1}")
        self.log_text.set("日志：0 表示干净或已同步；非 0 表示需要提交、推送或拉取。完整日志保存在 提效工具目录同步器/logs")

        self.tree.delete(*self.tree.get_children())
        self.tree.insert(
            "",
            END,
            values=(
                "ROOT",
                root_info.branch,
                remote,
                root_info.head,
                root_info.ahead,
                root_info.behind,
                len(root_info.dirty),
            ),
        )
        for repo in status.submodules:
            self.tree.insert(
                "",
                END,
                values=(
                    repo.name,
                    repo.branch or "DETACHED",
                    repo.upstream or "未设置",
                    repo.head,
                    repo.ahead,
                    repo.behind,
                    len(repo.dirty),
                ),
            )

    def _run_background(self, label: str, worker) -> None:
        if self.busy:
            messagebox.showwarning("正在执行", "当前已有操作在执行，请等待完成。")
            return
        self._set_busy(True)
        self._append_log(f"\n=== {label} ===")

        def target() -> None:
            try:
                logger = QueueLogger(self.root_path, self.events)
                self.events.put(("log", f"日志文件：{logger.path}"))
                worker(logger)
            except Exception as exc:  # GUI needs to surface all background failures.
                detail = str(exc) or exc.__class__.__name__
                tb = traceback.format_exc()
                self.events.put(("log", tb.rstrip()))
                self.events.put(("error", detail))

        thread = threading.Thread(target=target, daemon=True)
        thread.start()

    def refresh_status(self) -> None:
        def worker(logger: QueueLogger) -> None:
            status = core.print_status(self.root_path, logger)
            self.events.put(("status", status))

        self._run_background("刷新状态", worker)

    def governance_doctor(self) -> None:
        def worker(logger: QueueLogger) -> None:
            report = core.run_governance_doctor(self.root_path, logger)
            self.events.put(("doctor_done", report))

        self._run_background("治理检查", worker)

    def generate_governance(self) -> None:
        def worker(logger: QueueLogger) -> None:
            core.generate_governance_documents(self.root_path, logger)
            status = core.scan_workspace(self.root_path, logger)
            self.events.put(("generate_done", status))

        self._run_background("生成入口文档", worker)

    def pull_latest(self) -> None:
        message = (
            "拉取会在发现任一 dirty 仓库时立即中止。\n\n"
            "子仓库将严格同步到根仓库固定的 submodule 版本，"
            "不会自动追踪各子仓库 main/master 最新提交。确认开始？"
        )
        if not messagebox.askyesno("拉取最新远端", message):
            return

        def worker(logger: QueueLogger) -> None:
            status = core.pull_latest(self.root_path, logger)
            self.events.put(("pull_done", status))

        self._run_background("拉取最新远端", worker)

    def preview_push(self) -> None:
        def worker(logger: QueueLogger) -> None:
            repos = core.collect_changed_submodules(self.root_path, logger)
            root_dirty = core.print_push_preview(self.root_path, repos, logger)
            self.events.put(("push_preview", repos, root_dirty))

        self._run_background("生成提交预览", worker)

    def preview_selected_push(self) -> None:
        selected = self.tree.selection()
        if not selected:
            messagebox.showwarning("未选择仓库", "请先在表格中选中 ROOT 或一个 submodule 仓库。")
            return
        values = self.tree.item(selected[0], "values")
        if not values:
            messagebox.showwarning("未选择仓库", "请先在表格中选中 ROOT 或一个 submodule 仓库。")
            return
        repo_name = str(values[0])

        def worker(logger: QueueLogger) -> None:
            if repo_name == "ROOT":
                root_paths = core.root_direct_changed_paths(self.root_path, logger)
                root_dirty = core.collect_root_changes(self.root_path, logger)
                logger.write("将只处理 ROOT 根仓库治理文件，不处理任何 submodule。")
                if root_paths:
                    logger.write("ROOT 将提交的治理文件：")
                    for path in root_paths:
                        logger.write(f"  {path}")
                else:
                    logger.write("ROOT 没有需要提交的治理文件改动。")
                self.events.put(("selected_push_preview", repo_name, None, root_paths, root_dirty))
                return

            submodules = dict(core.get_submodules(self.root_path, logger))
            if repo_name not in submodules:
                raise core.SyncError(f"未找到 submodule：{repo_name}")
            repo = core.get_repo_info(repo_name, submodules[repo_name], logger)
            root_dirty = core.print_selected_push_preview(self.root_path, repo, logger)
            self.events.put(("selected_push_preview", repo_name, repo, None, root_dirty))

        self._run_background(f"生成选中推送预览：{repo_name}", worker)

    def _show_push_confirmation(self, repos, root_dirty: list[str]) -> None:
        if not repos and not root_dirty:
            messagebox.showinfo("无改动", "没有需要提交或推送的改动。")
            self.refresh_status()
            return
        text = self._build_preview_text(repos, root_dirty)
        accepted = self._confirm_long_text("确认提交并推送", text)
        if not accepted:
            self._append_log("用户取消提交并推送。")
            return

        def worker(logger: QueueLogger) -> None:
            status = core.push_all(self.root_path, logger, yes=True)
            if status is None:
                status = core.scan_workspace(self.root_path, logger)
            self.events.put(("push_done", status))

        self._run_background("提交并推送", worker)

    def _show_selected_push_confirmation(self, repo_name: str, repo, root_paths, root_dirty: list[str]) -> None:
        if repo_name == "ROOT":
            if not root_paths:
                messagebox.showinfo("无改动", "ROOT 没有需要提交或推送的治理文件改动。")
                self.refresh_status()
                return
            text = self._build_selected_root_preview_text(root_paths, root_dirty)
        else:
            if repo is None:
                messagebox.showerror("选中推送失败", f"未找到选中仓库：{repo_name}")
                return
            if not repo.dirty and repo.ahead <= 0:
                messagebox.showinfo("无改动", f"{repo.name} 没有需要提交或推送的内容。")
                self.refresh_status()
                return
            text = self._build_selected_repo_preview_text(repo, root_dirty)

        accepted = self._confirm_long_text("确认推送选中仓库", text)
        if not accepted:
            self._append_log("用户取消推送选中仓库。")
            return

        def worker(logger: QueueLogger) -> None:
            if repo_name == "ROOT":
                status = core.push_root_only(self.root_path, logger)
            else:
                status = core.push_selected_submodule(self.root_path, repo_name, logger)
            self.events.put(("selected_push_done", status))

        self._run_background(f"推送选中仓库：{repo_name}", worker)

    def _build_selected_repo_preview_text(self, repo, root_dirty: list[str]) -> str:
        lines = [f"将只提交并推送选中仓库：{repo.name}", ""]
        lines.append(f"[{repo.name}] ahead={repo.ahead} dirty={len(repo.dirty)}")
        if repo.dirty:
            for item in repo.dirty[:50]:
                lines.append(f"  {item}")
            if len(repo.dirty) > 50:
                lines.append(f"  ... 还有 {len(repo.dirty) - 50} 项")
        else:
            lines.append("  工作区干净，但存在未推送提交。")
        lines.append("")
        lines.append("[ROOT]")
        if root_dirty:
            lines.append("  选中仓库提交后，只会尝试提交该 submodule 的根仓库指针。")
            lines.append("  根仓库其他改动会保留，不会被本次选中推送一起提交。")
        else:
            lines.append("  当前干净；如选中仓库提交后指针变化，会自动提交该 submodule 指针。")
        lines.append("")
        lines.append("确认后将只处理选中仓库，并在最后提交对应根仓库 submodule 指针。")
        return "\n".join(lines)

    def _build_selected_root_preview_text(self, root_paths: list[str], root_dirty: list[str]) -> str:
        lines = ["将只提交并推送 ROOT 根仓库治理文件，不处理任何 submodule。", ""]
        lines.append("[ROOT 将提交]")
        for path in root_paths[:80]:
            lines.append(f"  {path}")
        if len(root_paths) > 80:
            lines.append(f"  ... 还有 {len(root_paths) - 80} 项")
        submodule_dirty = [item for item in root_dirty if item[3:].strip() not in root_paths]
        if submodule_dirty:
            lines.append("")
            lines.append("以下根状态不会在本次 ROOT 选中推送中提交：")
            for item in submodule_dirty[:30]:
                lines.append(f"  {item}")
            if len(submodule_dirty) > 30:
                lines.append(f"  ... 还有 {len(submodule_dirty) - 30} 项")
        lines.append("")
        lines.append("确认后将只提交 ROOT 治理文件并推送根仓库。")
        return "\n".join(lines)

    def _build_preview_text(self, repos, root_dirty: list[str]) -> str:
        lines = ["将提交并推送以下内容：", ""]
        if repos:
            for repo in repos:
                lines.append(f"[{repo.name}] ahead={repo.ahead} dirty={len(repo.dirty)}")
                if repo.dirty:
                    for item in repo.dirty[:30]:
                        lines.append(f"  {item}")
                    if len(repo.dirty) > 30:
                        lines.append(f"  ... 还有 {len(repo.dirty) - 30} 项")
                else:
                    lines.append("  工作区干净，但存在未推送提交。")
                lines.append("")
        else:
            lines.append("无子仓库文件改动或未推送提交。")
            lines.append("")

        lines.append("[ROOT]")
        if root_dirty:
            for item in root_dirty[:50]:
                lines.append(f"  {item}")
            if len(root_dirty) > 50:
                lines.append(f"  ... 还有 {len(root_dirty) - 50} 项")
        else:
            lines.append("  当前干净；如子仓库提交后指针变化，会自动提交根仓库指针。")
        lines.append("")
        lines.append("确认后将执行 add -A、commit、push，并在最后提交根仓库 submodule 指针。")
        return "\n".join(lines)

    def _confirm_long_text(self, title: str, content: str) -> bool:
        dialog = Toplevel(self.window)
        dialog.title(title)
        dialog.geometry("760x520")
        dialog.transient(self.window)
        dialog.grab_set()

        Label(dialog, text="请确认待提交清单：", anchor="w", padx=10, pady=8).pack(fill=X)
        body_frame = Frame(dialog, padx=10)
        body_frame.pack(fill=BOTH, expand=True)
        text = Text(body_frame, wrap="word", font=("Consolas", 10))
        scroll = ttk.Scrollbar(body_frame, orient=VERTICAL, command=text.yview)
        text.configure(yscrollcommand=scroll.set)
        text.insert(END, content)
        text.configure(state="disabled")
        text.pack(side=LEFT, fill=BOTH, expand=True)
        scroll.pack(side=RIGHT, fill=Y)

        result = {"accepted": False}

        def accept() -> None:
            result["accepted"] = True
            dialog.destroy()

        def cancel() -> None:
            dialog.destroy()

        actions = Frame(dialog, padx=10, pady=10)
        actions.pack(fill=X)
        Button(actions, text="确认提交并推送", command=accept, width=18).pack(side=RIGHT, padx=(8, 0))
        Button(actions, text="取消", command=cancel, width=10).pack(side=RIGHT)
        self.window.wait_window(dialog)
        return result["accepted"]

    def open_logs(self) -> None:
        log_dir = self.root_path / SYNC_TOOL_FOLDER / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        os.startfile(log_dir)

    def open_root(self) -> None:
        os.startfile(self.root_path)

    def run(self) -> None:
        self.window.mainloop()


def parse_args(argv: list[str]) -> tuple[str | None, bool]:
    root_arg: str | None = None
    status_only = False
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg == "--root" and index + 1 < len(argv):
            root_arg = argv[index + 1]
            index += 2
        elif arg == "status":
            status_only = True
            index += 1
        else:
            index += 1
    return root_arg, status_only


def main(argv: list[str] | None = None) -> int:
    try:
        root_arg, status_only = parse_args(argv or sys.argv[1:])
        app = SyncApp(root_arg)
        if status_only:
            app.refresh_status()
        app.run()
        return 0
    except core.SyncError as exc:
        messagebox.showerror("启动失败", str(exc))
        return 1
    except Exception as exc:
        messagebox.showerror("启动失败", f"{exc}\n\n{traceback.format_exc()}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
