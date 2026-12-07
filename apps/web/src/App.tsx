import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, probeSession, setApiWorkspaceId } from "./api/client";
import { queryKeys } from "./api/queryKeys";
import type { Session, WorkspaceList } from "./api/types";
import { ApiFeedback } from "./components/ApiFeedback";
import { AppShell } from "./components/AppShell";
import { BootstrapErrorView, GuestPreview } from "./components/GuestPreview";
import { ArchivedTaskDetailPage } from "./pages/ArchivedTaskDetailPage";
import { HistoryPage } from "./pages/HistoryPage";
import { InboxPage } from "./pages/InboxPage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TaskDetailPage } from "./pages/TaskDetailPage";
import { TasksPage } from "./pages/TasksPage";
import { TeamPage } from "./pages/TeamPage";
import { WorkspaceContext } from "./workspace";

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: 10_000 },
          mutations: { retry: false },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Workspace />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

function Workspace() {
  const client = useQueryClient();
  const previousUser = useRef<string | null>(null);
  const bootstrap = useQuery({
    queryKey: queryKeys.sessionBootstrap(),
    queryFn: probeSession,
  });

  useEffect(() => {
    const userId = bootstrap.data?.user.id;
    if (!userId) return;
    if (previousUser.current && previousUser.current !== userId) {
      client.clear();
      setApiWorkspaceId(null);
    } else if (!previousUser.current) {
      setApiWorkspaceId(null);
    }
    previousUser.current = userId;
  }, [bootstrap.data?.user.id, client]);

  function signOut() {
    client.clear();
    setApiWorkspaceId(null);
    previousUser.current = null;
    window.location.assign("/cdn-cgi/access/logout");
  }

  if (bootstrap.isPending) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f7f0] p-6">
        <p role="status">正在载入 Tasklutein…</p>
      </main>
    );
  }
  if (bootstrap.isError) {
    return <BootstrapErrorView error={bootstrap.error} onRetry={() => void bootstrap.refetch()} />;
  }
  if (!bootstrap.data) {
    return <GuestPreview />;
  }
  return <WorkspaceRoutes session={bootstrap.data} signOut={signOut} />;
}

function WorkspaceRoutes({ session, signOut }: { session: Session; signOut: () => void }) {
  const client = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const workspaceList = useQuery({
    queryKey: queryKeys.workspaces(),
    queryFn: () => api<WorkspaceList>("/workspaces"),
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const workspaces = workspaceList.data?.workspaces ?? [];
  const currentId = selectedId ?? workspaceList.data?.current_workspace_id ?? session.workspace.id;
  const current =
    workspaces.find((workspace) => workspace.id === currentId) ??
    workspaces.find((workspace) => workspace.id === session.workspace.id) ?? {
      id: session.workspace.id,
      name: session.workspace.name,
      kind: session.workspace.kind ?? "personal",
      role: session.workspace.role ?? "owner",
    };

  useEffect(() => {
    if (workspaceList.data && !selectedId) {
      setApiWorkspaceId(workspaceList.data.current_workspace_id);
    }
  }, [workspaceList.data, selectedId]);

  useEffect(() => {
    if (
      !(workspaceList.error instanceof ApiError) ||
      workspaceList.error.code !== "workspace_not_found" ||
      currentId === session.workspace.id
    ) {
      return;
    }
    setApiWorkspaceId(session.workspace.id);
    setSelectedId(session.workspace.id);
    client.removeQueries({
      predicate: (query) => !["session", "workspaces", "invitations"].includes(String(query.queryKey[0])),
    });
    void client.invalidateQueries({ queryKey: queryKeys.workspaces() });
  }, [client, currentId, session.workspace.id, workspaceList.error]);

  function selectWorkspace(id: string) {
    if (id === currentId) return;

    if (location.pathname.startsWith("/tasks/")) {
      navigate("/tasks", { replace: true });
    } else if (location.pathname.startsWith("/history/tasks/")) {
      navigate("/history", { replace: true });
    } else if (location.pathname === "/tasks" || location.pathname === "/history") {
      setSearchParams(
        (currentParams) => {
          const next = new URLSearchParams(currentParams);
          for (const key of ["assignee", "task_id", "offset", "archive_offset", "activity_offset"]) {
            next.delete(key);
          }
          return next;
        },
        { replace: true },
      );
    }

    setApiWorkspaceId(id);
    client.removeQueries({
      predicate: (query) => !["session", "workspaces", "invitations"].includes(String(query.queryKey[0])),
    });
    setSelectedId(id);
  }

  return (
    <WorkspaceContext.Provider value={{ workspace: current, workspaces, selectWorkspace }}>
      {workspaceList.isError && (
        <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6 lg:px-8">
          <ApiFeedback error={workspaceList.error} onRetry={() => void workspaceList.refetch()} />
        </div>
      )}
      <Routes>
        <Route
          element={
            <AppShell
              key={current.id}
              session={session}
              signOut={signOut}
              hasWorkspaceError={workspaceList.isError}
            />
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="tasks" element={<TasksPage />} />
          <Route path="tasks/:taskId" element={<TaskDetailPage />} />
          <Route path="inbox" element={<InboxPage />} />
          <Route path="team" element={<TeamPage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="history/tasks/:taskId" element={<ArchivedTaskDetailPage />} />
          <Route path="settings" element={<SettingsPage session={session} />} />
          <Route
            path="*"
            element={
              <section className="card text-center">
                <p className="eyebrow">404</p>
                <h2 className="mt-2 text-xl font-semibold">页面不存在</h2>
                <NavLink to="/" className="primary-btn mt-5 inline-flex">
                  返回工作台
                </NavLink>
              </section>
            }
          />
        </Route>
      </Routes>
    </WorkspaceContext.Provider>
  );
}
