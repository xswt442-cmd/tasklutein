import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CheckCircle2,
  Circle,
  Inbox as InboxIcon,
  LayoutDashboard,
  ListTodo,
  LogOut,
  RefreshCw,
  Settings,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router";
import type { Session } from "../api/types";
import { useWorkspace } from "../workspace";
import { ThemeQuickSwitcher } from "./ThemeSwitcher";

export const NAV_ITEMS = [
  { to: "/", label: "概览", end: true, Icon: LayoutDashboard },
  { to: "/tasks", label: "任务", end: false, Icon: ListTodo },
  { to: "/inbox", label: "待我处理", end: false, Icon: InboxIcon },
  { to: "/team", label: "团队", end: false, Icon: Users },
  { to: "/history", label: "历史", end: false, Icon: Archive },
  { to: "/settings", label: "设置", end: false, Icon: Settings },
] as const;

export function AppShell({
  session,
  signOut,
  hasWorkspaceError,
}: {
  session: Session;
  signOut: () => void;
  hasWorkspaceError: boolean;
}) {
  const { workspace, workspaces, selectWorkspace } = useWorkspace();
  const client = useQueryClient();
  const fetching = useIsFetching() > 0;
  const status = hasWorkspaceError ? "服务暂不可用" : fetching ? "正在同步" : "工作区已连接";

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <header className="surface-header sticky top-0 z-10">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:gap-3 sm:px-6 sm:py-3 lg:px-8">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <img src="/mark.svg" width="34" height="34" alt="" className="sm:h-[38px] sm:w-[38px]" />
            <div>
              <p className="font-bold tracking-tight">Tasklutein</p>
              <p className="hidden text-xs text-[var(--text-muted)] sm:block">任务与工作汇报</p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="hidden text-xs text-[var(--text-secondary)] md:inline">
              {session.user.email}
            </span>
            <label className="sr-only" htmlFor="workspace-select">
              切换工作区
            </label>
            <select
              id="workspace-select"
              aria-label="切换工作区"
              className="input w-auto max-w-28 py-1.5 text-xs sm:max-w-44 sm:py-2 sm:text-sm"
              value={workspace.id}
              disabled={workspaces.length < 2}
              onChange={(event) => selectWorkspace(event.target.value)}
            >
              {workspaces.length === 0 && <option value={workspace.id}>{workspace.name}</option>}
              {workspaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.kind === "team" ? " · 团队" : " · 个人"}
                </option>
              ))}
            </select>
            <span
              role="status"
              aria-live="polite"
              className={`hidden items-center gap-2 text-xs sm:inline-flex ${
                hasWorkspaceError ? "text-[var(--danger)]" : "text-[var(--text-muted)]"
              }`}
            >
              {hasWorkspaceError ? (
                <Circle size={13} />
              ) : fetching ? (
                <RefreshCw size={13} className="animate-spin" />
              ) : (
                <CheckCircle2 size={13} />
              )}
              {status}
            </span>
            <button
              type="button"
              className="secondary-btn px-2.5 sm:px-3.5"
              aria-label="刷新数据"
              onClick={() => void client.invalidateQueries()}
              disabled={fetching}
            >
              <RefreshCw size={15} className={fetching ? "animate-spin" : undefined} />
              <span className="hidden sm:inline">刷新</span>
            </button>
            <button type="button" className="secondary-btn px-2.5 sm:px-3.5" aria-label="退出" onClick={signOut}>
              <LogOut size={15} />
              <span className="hidden sm:inline">退出</span>
            </button>
          </div>
          <nav aria-label="主导航" className="flex w-full gap-1.5 overflow-x-auto pb-0.5 lg:hidden">
            {NAV_ITEMS.map(({ to, label, end, Icon }) => (
              <NavItem key={to} to={to} end={end}>
                <Icon size={15} />
                {label}
              </NavItem>
            ))}
          </nav>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1440px] gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:px-8 lg:py-8">
        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 shadow-[var(--shadow-card)]">
            <p className="px-3 pb-2 pt-1 text-xs font-semibold text-[var(--text-muted)]">
              工作区
            </p>
            <nav aria-label="侧边导航" className="space-y-1">
              {NAV_ITEMS.map(({ to, label, end, Icon }) => (
                <NavItem key={to} to={to} end={end}>
                  <Icon size={17} />
                  {label}
                </NavItem>
              ))}
            </nav>
            <div className="mt-5 border-t border-[var(--border-subtle)] px-3 pt-4 text-xs leading-5 text-[var(--text-muted)]">
              <span className="block font-medium text-[var(--text-secondary)]">
                {workspace.kind === "team" ? "团队工作区" : "私人工作区"}
              </span>
              <span className="block truncate">{workspace.name}</span>
              <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                <ThemeQuickSwitcher />
              </div>
            </div>
          </div>
        </aside>
        <main className="min-w-0">
          <Outlet />
          <footer className="py-8 text-center text-xs text-[var(--text-muted)]">
            Tasklutein · 人与 Agent 协作任务台
          </footer>
        </main>
      </div>
    </div>
  );
}

function NavItem({ to, end, children }: { to: string; end?: boolean; children: ReactNode }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-[background-color,color] duration-150 ${
          isActive
            ? "bg-[var(--bg-active)] text-[var(--accent-ink)]"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        }`
      }
    >
      {children}
    </NavLink>
  );
}
