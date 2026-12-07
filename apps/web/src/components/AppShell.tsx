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

export const NAV_ITEMS = [
  { to: "/", label: "Overview", end: true, Icon: LayoutDashboard },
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
    <div className="min-h-screen bg-[#f5f7f0] text-[#18382a]">
      <header className="sticky top-0 z-10 border-b border-[#e2e8dd] bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <img src="/mark.svg" width="38" height="38" alt="" />
            <div>
              <p className="font-bold tracking-tight">Tasklutein</p>
              <p className="text-xs text-[#657369]">任务与工作汇报</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-[#53675a]">{session.user.email}</span>
            <label className="sr-only" htmlFor="workspace-select">
              切换工作区
            </label>
            <select
              id="workspace-select"
              aria-label="切换工作区"
              className="input w-auto max-w-44 py-2"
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
                hasWorkspaceError ? "text-red-700" : "text-[#5b7360]"
              }`}
            >
              {hasWorkspaceError ? (
                <Circle size={13} />
              ) : fetching ? (
                <RefreshCw size={13} />
              ) : (
                <CheckCircle2 size={13} />
              )}
              {status}
            </span>
            <button
              type="button"
              className="secondary-btn"
              aria-label="刷新数据"
              onClick={() => void client.invalidateQueries()}
              disabled={fetching}
            >
              <RefreshCw size={15} />
              <span className="hidden sm:inline">刷新</span>
            </button>
            <button type="button" className="secondary-btn" onClick={signOut}>
              <LogOut size={15} />
              <span>退出</span>
            </button>
          </div>
          <nav aria-label="主导航" className="flex w-full gap-2 overflow-x-auto pb-0.5 lg:hidden">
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
          <div className="sticky top-28 rounded-2xl border border-[#e2e8dd] bg-white p-3">
            <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#768279]">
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
            <div className="mt-5 border-t border-[#edf1ea] px-3 pt-4 text-xs leading-5 text-[#718076]">
              <span className="block font-medium text-[#53675a]">
                {workspace.kind === "team" ? "团队工作区" : "私人工作区"}
              </span>
              {workspace.name}
            </div>
          </div>
        </aside>
        <main className="min-w-0">
          <Outlet />
          <footer className="py-8 text-center text-xs text-[#718076]">
            Tasklutein · People and agents working together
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
        `flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium transition ${
          isActive
            ? "bg-[#e9f3e6] text-[#24523a]"
            : "text-[#5c6e61] hover:bg-[#f3f7f0] hover:text-[#274a36]"
        }`
      }
    >
      {children}
    </NavLink>
  );
}
