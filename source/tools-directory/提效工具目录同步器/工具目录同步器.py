#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""提效工具目录 submodule 伞仓库同步器核心逻辑与 CLI 入口。"""

from __future__ import annotations

import argparse
import datetime as dt
import importlib.util
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Protocol


FORBIDDEN_ROOTS = []
SYNC_TOOL_FOLDER = "提效工具目录同步器"
DEFAULT_SUBMODULE_COMMIT_PREFIX = "chore: sync tool repository changes"
DEFAULT_ROOT_COMMIT_PREFIX = "chore: update submodule pointers"
GOVERNANCE_MODULE_PATH = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent)) / "项目治理.py"


class SyncError(RuntimeError):
    """Raised when a safe sync operation cannot continue."""


def load_governance_module():
    """Load the governance module from source or the PyInstaller bundle."""
    spec = importlib.util.spec_from_file_location("tools_directory_governance", GOVERNANCE_MODULE_PATH)
    if spec is None or spec.loader is None:
        raise SyncError(f"无法加载项目治理模块：{GOVERNANCE_MODULE_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


governance = load_governance_module()


class LogWriter(Protocol):
    path: Path

    def write(self, text: str = "") -> None:
        ...


class Logger:
    """Console + file logger used by the CLI and reusable by GUI wrappers."""

    def __init__(self, root: Path, *, prefix: str = "工具目录同步器") -> None:
        log_dir = root / SYNC_TOOL_FOLDER / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        self.path = log_dir / f"{prefix}_{stamp}.log"

    def write(self, text: str = "") -> None:
        print(text)
        with self.path.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(text + "\n")


@dataclass
class RepoInfo:
    name: str
    path: Path
    branch: str
    upstream: str
    head: str
    ahead: int
    behind: int
    dirty: list[str]

    @property
    def is_dirty(self) -> bool:
        return bool(self.dirty)


@dataclass
class WorkspaceStatus:
    root: RepoInfo
    submodules: list[RepoInfo]

    @property
    def dirty_repo_count(self) -> int:
        return int(self.root.is_dirty) + sum(1 for repo in self.submodules if repo.is_dirty)

    @property
    def submodule_count(self) -> int:
        return len(self.submodules)


def ensure_utf8_console() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except AttributeError:
        pass


def is_tools_root(path: Path) -> bool:
    git_path = path / ".git"
    gitmodules_path = path / ".gitmodules"
    if not git_path.exists() or not gitmodules_path.is_file():
        return False
    try:
        text = gitmodules_path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        text = gitmodules_path.read_text(encoding="utf-8-sig", errors="replace")
    return "path" in text and "url" in text


def walk_up_for_tools_root(start: Path) -> Path | None:
    current = start if start.is_dir() else start.parent
    try:
        current = current.resolve()
    except OSError:
        current = current.absolute()
    for candidate in [current, *current.parents]:
        if is_tools_root(candidate):
            return candidate
    return None


def discover_default_root() -> Path:
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        candidates.append(Path(sys.executable))
    candidates.extend([Path(__file__), Path.cwd()])
    for candidate in candidates:
        root = walk_up_for_tools_root(candidate)
        if root:
            return root
    searched = "、".join(str(path) for path in candidates)
    raise SyncError(
        "无法自动找到提效工具目录根仓库。请把同步器放在根仓库 提效工具目录同步器/工具目录同步器/ 下运行，"
        f"或使用 --root <路径> 指定根仓库。已检查：{searched}"
    )


def assert_not_forbidden(path: Path) -> None:
    for forbidden in FORBIDDEN_ROOTS:
        forbidden_resolved = forbidden.resolve()
        try:
            path.relative_to(forbidden_resolved)
        except ValueError:
            continue
        raise SyncError(f"拒绝在受保护目录内运行：{path}")


def normalize_root(root: str | os.PathLike[str] | None = None) -> Path:
    path = Path(root).expanduser().resolve() if root else discover_default_root()
    assert_not_forbidden(path)
    if not is_tools_root(path):
        raise SyncError(f"不是有效根仓库：{path}")
    return path


def command_text(args: Iterable[str]) -> str:
    return " ".join(str(arg) for arg in args)


def run_git(repo: Path, args: list[str], logger: LogWriter, check: bool = True) -> str:
    command = ["git", "-C", str(repo), "-c", "core.quotepath=false", *args]
    logger.write(f"> {command_text(command)}")
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    startupinfo = None
    creationflags = 0
    if os.name == "nt":
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startupinfo.wShowWindow = subprocess.SW_HIDE
        creationflags = subprocess.CREATE_NO_WINDOW
    completed = subprocess.run(
        command,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        env=env,
        startupinfo=startupinfo,
        creationflags=creationflags,
    )
    output = completed.stdout.rstrip()
    if output:
        logger.write(output)
    if check and completed.returncode != 0:
        raise SyncError(f"命令失败（{completed.returncode}）：{command_text(command)}")
    return output


def git_lines(repo: Path, args: list[str], logger: LogWriter, check: bool = True) -> list[str]:
    output = run_git(repo, args, logger, check=check)
    return [line for line in output.splitlines() if line.strip()]


def get_submodules(root: Path, logger: LogWriter) -> list[tuple[str, Path]]:
    lines = git_lines(root, ["config", "--file", ".gitmodules", "--get-regexp", r"^submodule\..*\.path$"], logger)
    submodules: list[tuple[str, Path]] = []
    for line in lines:
        marker = ".path "
        if marker not in line:
            continue
        rel = line.split(marker, 1)[1].strip()
        submodules.append((rel, root / rel))
    return sorted(submodules, key=lambda item: item[0].casefold())


def first_line(repo: Path, args: list[str], logger: LogWriter, check: bool = False) -> str:
    lines = git_lines(repo, args, logger, check=check)
    return lines[0].strip() if lines else ""


def get_repo_info(name: str, path: Path, logger: LogWriter) -> RepoInfo:
    branch = first_line(path, ["branch", "--show-current"], logger)
    upstream = ""
    if branch:
        upstream = first_line(path, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], logger, check=False)
    head = first_line(path, ["rev-parse", "--short", "HEAD"], logger)
    dirty = git_lines(path, ["status", "--porcelain=v1"], logger, check=False)
    ahead = 0
    behind = 0
    if upstream:
        counts = first_line(path, ["rev-list", "--left-right", "--count", f"{upstream}...HEAD"], logger, check=False)
        parts = counts.split()
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            behind = int(parts[0])
            ahead = int(parts[1])
    return RepoInfo(name, path, branch, upstream, head, ahead, behind, dirty)


def scan_workspace(root: Path, logger: LogWriter) -> WorkspaceStatus:
    root_info = get_repo_info("ROOT", root, logger)
    submodules = [get_repo_info(name, path, logger) for name, path in get_submodules(root, logger)]
    return WorkspaceStatus(root_info, submodules)


def collect_root_changes(root: Path, logger: LogWriter) -> list[str]:
    return git_lines(root, ["status", "--porcelain=v1"], logger, check=False)


def print_status(root: Path, logger: LogWriter) -> WorkspaceStatus:
    logger.write("提效工具目录同步器 - 状态检查")
    logger.write(f"根目录：{root}")
    status = scan_workspace(root, logger)
    root_info = status.root
    logger.write(
        f"ROOT | branch={root_info.branch} upstream={root_info.upstream} "
        f"head={root_info.head} ahead={root_info.ahead} behind={root_info.behind} dirty={len(root_info.dirty)}"
    )
    for info in status.submodules:
        logger.write(
            f"{info.name} | branch={info.branch} upstream={info.upstream} "
            f"head={info.head} ahead={info.ahead} behind={info.behind} dirty={len(info.dirty)}"
        )
    logger.write(f"SubmoduleCount={status.submodule_count} DirtyRepoCount={status.dirty_repo_count}")
    logger.write(f"日志：{logger.path}")
    return status


def load_governance_registry(root: Path):
    try:
        return governance.load_registry(root)
    except governance.GovernanceError as exc:
        raise SyncError(str(exc)) from exc


def run_governance_doctor(root: Path, logger: LogWriter, *, check_generated: bool = True):
    """同步器中的可选治理入口；检查本身不参与提交或推送。"""
    registry = load_governance_registry(root)
    try:
        audit = governance.check_governance(root, scope="all", check_generated=check_generated)
    except governance.GovernanceError as exc:
        raise SyncError(str(exc)) from exc
    report = audit.report

    logger.write("提效工具目录治理检查")
    logger.write(
        f"ProjectCount={len(registry.projects)} "
        f"SubmoduleCount={sum(project.management == 'submodule' for project in registry.projects)} "
        f"RootTrackedCount={sum(project.management == 'root' for project in registry.projects)}"
    )
    for issue in report.errors:
        logger.write(f"ERROR | {issue}")
    for issue in report.warnings:
        logger.write(f"WARN  | {issue}")
    logger.write(f"GovernanceResult={'PASS' if report.ok else 'FAIL'} Errors={len(report.errors)} Warnings={len(report.warnings)}")
    return report


def generate_governance_documents(root: Path, logger: LogWriter) -> dict[str, str]:
    """同步器中的可选生成入口；不会触发提交或推送。"""
    try:
        rendered = governance.generate_governance(root)
    except governance.GovernanceError as exc:
        raise SyncError(str(exc)) from exc
    logger.write("已从项目注册表生成入口文档：")
    for relative in rendered:
        logger.write(f"  {relative}")
    return rendered


def assert_clean_for_pull(root: Path, logger: LogWriter) -> None:
    status = scan_workspace(root, logger)
    if status.root.dirty:
        logger.write("根仓库存在本地改动，停止拉取：")
        for line in status.root.dirty:
            logger.write(f"  {line}")
        raise SyncError("请先提交或手动处理根仓库改动。")
    dirty_repos = [repo for repo in status.submodules if repo.dirty]
    if dirty_repos:
        for repo in dirty_repos:
            logger.write(f"{repo.name} 存在本地改动，停止拉取：")
            for line in repo.dirty:
                logger.write(f"  {line}")
        raise SyncError("请先提交或手动处理子仓库改动。")


def pull_latest(root: Path, logger: LogWriter) -> WorkspaceStatus:
    assert_clean_for_pull(root, logger)
    logger.write("开始拉取根仓库最新远端。")
    run_git(root, ["fetch", "--all", "--prune"], logger)
    run_git(root, ["pull", "--ff-only"], logger)
    run_git(root, ["submodule", "sync", "--recursive"], logger)
    logger.write("按根仓库固定指针同步全部 submodule；不会自动合并子仓库 upstream。")
    run_git(root, ["submodule", "update", "--init", "--recursive"], logger)
    logger.write("拉取完成；submodule 出现 DETACHED HEAD 属于固定版本的正常状态。")
    return scan_workspace(root, logger)


def collect_changed_submodules(root: Path, logger: LogWriter) -> list[RepoInfo]:
    changed: list[RepoInfo] = []
    for name, path in get_submodules(root, logger):
        info = get_repo_info(name, path, logger)
        if info.dirty or info.ahead > 0:
            changed.append(info)
    return changed


def print_push_preview(root: Path, repos: list[RepoInfo], logger: LogWriter) -> list[str]:
    logger.write("将要处理的子仓库改动：")
    if not repos:
        logger.write("  无子仓库文件改动或未推送提交。")
    for repo in repos:
        logger.write(f"\n[{repo.name}] ahead={repo.ahead} dirty={len(repo.dirty)}")
        if repo.dirty:
            for line in repo.dirty:
                logger.write(f"  {line}")
        else:
            logger.write("  工作区干净，但存在未推送提交。")
    root_dirty = collect_root_changes(root, logger)
    logger.write("\n根仓库当前状态：")
    if root_dirty:
        for line in root_dirty:
            logger.write(f"  {line}")
    else:
        logger.write("  干净；子仓库提交后如指针变化，会自动提交根仓库指针。")
    return root_dirty


def print_selected_push_preview(root: Path, repo: RepoInfo, logger: LogWriter) -> list[str]:
    logger.write(f"将要处理选中仓库：{repo.name}")
    logger.write(f"[{repo.name}] ahead={repo.ahead} dirty={len(repo.dirty)}")
    if repo.dirty:
        for line in repo.dirty:
            logger.write(f"  {line}")
    elif repo.ahead > 0:
        logger.write("  工作区干净，但存在未推送提交。")
    else:
        logger.write("  该仓库没有文件改动或未推送提交。")
    root_dirty = collect_root_changes(root, logger)
    logger.write("\n根仓库当前状态：")
    if root_dirty:
        for line in root_dirty:
            logger.write(f"  {line}")
    else:
        logger.write("  干净；选中子仓库提交后如指针变化，会自动提交该 submodule 指针。")
    return root_dirty


def confirm(question: str) -> bool:
    answer = input(f"{question} 输入 y 确认：").strip().lower()
    return answer in {"y", "yes"}


def commit_and_push_repo(repo: RepoInfo, logger: LogWriter) -> None:
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    message = f"{DEFAULT_SUBMODULE_COMMIT_PREFIX} {stamp}"
    if not repo.upstream:
        raise SyncError(f"{repo.name} 没有 upstream，停止提交。")
    if repo.dirty:
        run_git(repo.path, ["add", "-A"], logger)
        staged = git_lines(repo.path, ["diff", "--cached", "--name-status"], logger, check=False)
        if not staged:
            logger.write(f"{repo.name} 没有 staged 改动。")
        else:
            logger.write(f"{repo.name} staged 文件：")
            for line in staged:
                logger.write(f"  {line}")
            run_git(repo.path, ["commit", "-m", message], logger)
    else:
        logger.write(f"{repo.name} 工作区干净，准备推送未推送提交。")
    branch = repo.branch or "HEAD"
    remote = repo.upstream.split("/")[0]
    remote_branch = repo.upstream.split("/", 1)[1] if "/" in repo.upstream else branch
    run_git(repo.path, ["push", remote, f"{branch}:{remote_branch}"], logger)


def commit_and_push_root(root: Path, logger: LogWriter) -> None:
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    message = f"{DEFAULT_ROOT_COMMIT_PREFIX} {stamp}"
    run_git(root, ["add", "-A"], logger)
    staged = git_lines(root, ["diff", "--cached", "--name-status"], logger, check=False)
    if not staged:
        logger.write("根仓库没有需要提交的指针或治理文件改动。")
        return
    logger.write("根仓库 staged 文件：")
    for line in staged:
        logger.write(f"  {line}")
    run_git(root, ["commit", "-m", message], logger)
    root_info = get_repo_info("ROOT", root, logger)
    if not root_info.upstream:
        raise SyncError("根仓库没有 upstream，无法推送。")
    remote = root_info.upstream.split("/")[0]
    remote_branch = root_info.upstream.split("/", 1)[1] if "/" in root_info.upstream else root_info.branch
    run_git(root, ["push", remote, f"{root_info.branch}:{remote_branch}"], logger)


def commit_and_push_root_paths(root: Path, paths: list[str], logger: LogWriter) -> None:
    if not paths:
        logger.write("没有指定需要提交的根仓库路径。")
        return
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    message = f"{DEFAULT_ROOT_COMMIT_PREFIX} {stamp}"
    run_git(root, ["add", "-A", "--", *paths], logger)
    staged = git_lines(root, ["diff", "--cached", "--name-status", "--", *paths], logger, check=False)
    if not staged:
        logger.write("根仓库没有需要提交的选中路径改动。")
        return
    logger.write("根仓库选中路径 staged 文件：")
    for line in staged:
        logger.write(f"  {line}")
    run_git(root, ["commit", "-m", message], logger)
    root_info = get_repo_info("ROOT", root, logger)
    if not root_info.upstream:
        raise SyncError("根仓库没有 upstream，无法推送。")
    remote = root_info.upstream.split("/")[0]
    remote_branch = root_info.upstream.split("/", 1)[1] if "/" in root_info.upstream else root_info.branch
    run_git(root, ["push", remote, f"{root_info.branch}:{remote_branch}"], logger)


def root_direct_changed_paths(root: Path, logger: LogWriter) -> list[str]:
    submodule_paths = {name for name, _ in get_submodules(root, logger)}
    changed: list[str] = []
    for line in collect_root_changes(root, logger):
        path = line[3:].strip()
        if " -> " in path:
            path = path.rsplit(" -> ", 1)[1].strip()
        if not path:
            continue
        if path in submodule_paths or any(path.startswith(f"{submodule}/") for submodule in submodule_paths):
            continue
        changed.append(path)
    return changed


def commit_and_push_root_direct_only(root: Path, logger: LogWriter) -> None:
    paths = root_direct_changed_paths(root, logger)
    if not paths:
        logger.write("根仓库没有需要提交的治理文件改动。")
        return
    commit_and_push_root_paths(root, paths, logger)


def push_selected_submodule(root: Path, repo_name: str, logger: LogWriter) -> WorkspaceStatus:
    submodules = dict(get_submodules(root, logger))
    if repo_name not in submodules:
        raise SyncError(f"未找到 submodule：{repo_name}")
    repo = get_repo_info(repo_name, submodules[repo_name], logger)
    print_selected_push_preview(root, repo, logger)
    if not repo.dirty and repo.ahead <= 0:
        logger.write(f"{repo.name} 没有需要提交或推送的内容。")
        return scan_workspace(root, logger)
    commit_and_push_repo(repo, logger)
    commit_and_push_root_paths(root, [repo.name], logger)
    logger.write(f"{repo.name} 选中推送流程完成。")
    return scan_workspace(root, logger)


def push_root_only(root: Path, logger: LogWriter) -> WorkspaceStatus:
    logger.write("将只处理根仓库治理文件，不处理任何 submodule。")
    commit_and_push_root_direct_only(root, logger)
    logger.write("根仓库选中推送流程完成。")
    return scan_workspace(root, logger)


def push_all(root: Path, logger: LogWriter, yes: bool) -> WorkspaceStatus | None:
    repos = collect_changed_submodules(root, logger)
    root_dirty = print_push_preview(root, repos, logger)
    if not repos and not root_dirty:
        logger.write("没有需要提交的改动。")
        return scan_workspace(root, logger)
    if not yes and not confirm("确认提交并推送以上改动吗？"):
        logger.write("用户取消。")
        return None
    for repo in repos:
        fresh = get_repo_info(repo.name, repo.path, logger)
        commit_and_push_repo(fresh, logger)
    commit_and_push_root(root, logger)
    logger.write("提交与推送流程完成。")
    return scan_workspace(root, logger)


def interactive_menu(root: Path, logger: LogWriter) -> int:
    while True:
        print("\n提效工具目录同步器")
        print("1. 拉取最新远端")
        print("2. 提交并推送全部改动")
        print("3. 只检查状态")
        print("4. 治理检查")
        print("5. 生成入口文档")
        print("6. 退出")
        choice = input("请选择：").strip()
        try:
            if choice == "1":
                pull_latest(root, logger)
            elif choice == "2":
                push_all(root, logger, yes=False)
            elif choice == "3":
                print_status(root, logger)
            elif choice == "4":
                run_governance_doctor(root, logger)
            elif choice == "5":
                generate_governance_documents(root, logger)
            elif choice == "6":
                return 0
            else:
                print("请输入 1-6。")
        except SyncError as exc:
            logger.write(f"错误：{exc}")
            return 1


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="提效工具目录 submodule 伞仓库同步器")
    parser.add_argument(
        "command",
        nargs="?",
        choices=["status", "pull", "push", "doctor", "generate"],
        help="执行命令",
    )
    parser.add_argument("--root", default=None, help="指定根仓库路径；不传时从 EXE、脚本或当前目录自动向上查找")
    parser.add_argument("--yes", action="store_true", help="push 时跳过确认")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    ensure_utf8_console()
    args = parse_args(argv or sys.argv[1:])
    try:
        root = normalize_root(args.root)
        logger = Logger(root)
        if not args.command:
            return interactive_menu(root, logger)
        if args.command == "status":
            print_status(root, logger)
        elif args.command == "pull":
            pull_latest(root, logger)
        elif args.command == "push":
            push_all(root, logger, yes=args.yes)
        elif args.command == "doctor":
            report = run_governance_doctor(root, logger)
            return 0 if report.ok else 1
        elif args.command == "generate":
            generate_governance_documents(root, logger)
        return 0
    except SyncError as exc:
        print(f"错误：{exc}")
        return 1
    except KeyboardInterrupt:
        print("用户中断。")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
