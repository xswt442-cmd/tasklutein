import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ListTodo, Plus, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../api/client";
import { invalidateTaskMutations, queryKeys } from "../api/queryKeys";
import type { Session, TaskPage, TaskSort, TaskStatus, WorkspaceMember } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { Pagination } from "../components/Pagination";
import { StatusBadge } from "../components/StatusBadge";
import { useUrlPagination } from "../hooks/usePagination";
import { formatDate, statusLabels } from "../lib/format";
import { useWorkspace } from "../workspace";

const validStatuses = new Set<TaskStatus>(["todo", "in_progress", "done"]);
const validSorts = new Set<TaskSort>(["updated_desc", "created_desc"]);

export function TasksPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { workspace } = useWorkspace();
  const { searchParams, limit, offset, updateParams, setOffset } = useUrlPagination({
    offsetKey: "offset",
    defaultLimit: 25,
  });

  const statusValue = searchParams.get("status");
  const status =
    statusValue && validStatuses.has(statusValue as TaskStatus)
      ? (statusValue as TaskStatus)
      : "all";
  const q = searchParams.get("q")?.trim() ?? "";
  const sortValue = searchParams.get("sort");
  const sort =
    sortValue && validSorts.has(sortValue as TaskSort) ? (sortValue as TaskSort) : "updated_desc";
  const assignee = searchParams.get("assignee") ?? "all";

  const [searchDraft, setSearchDraft] = useState(q);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [newStatus, setNewStatus] = useState<TaskStatus>("todo");
  const [newAssignee, setNewAssignee] = useState("");

  useEffect(() => setSearchDraft(q), [q]);

  const tasks = useQuery({
    queryKey: queryKeys.tasks(workspace.id, { status, q, sort, assignee, limit, offset }),
    queryFn: () => {
      const params = new URLSearchParams({
        sort,
        limit: String(limit),
        offset: String(offset),
      });
      if (status !== "all") params.set("status", status);
      if (q) params.set("q", q);
      if (assignee !== "all") params.set("assignee", assignee);
      return api<TaskPage>("/tasks?" + params.toString());
    },
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === workspace.id ? previousData : undefined,
  });

  const members = useQuery({
    queryKey: queryKeys.members(workspace.id),
    queryFn: () => api<{ members: WorkspaceMember[] }>(`/workspaces/${workspace.id}/members`),
    enabled: workspace.kind === "team",
  });

  useUrlPagination({
    offsetKey: "offset",
    defaultLimit: 25,
    total: tasks.data?.total,
    actualLimit: tasks.data?.limit,
    isPlaceholderData: tasks.isPlaceholderData,
  });

  const createTask = useMutation({
    mutationFn: () =>
      api<{ task: { id: string } }>("/tasks", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          description,
          status: newStatus,
          ...(newAssignee ? { assignee_user_id: newAssignee } : {}),
        }),
      }),
    onSuccess: async ({ task }) => {
      setTitle("");
      setDescription("");
      setNewStatus("todo");
      setNewAssignee("");
      await invalidateTaskMutations(queryClient, workspace.id);
      navigate(`/tasks/${task.id}`);
    },
  });

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    updateParams({ q: searchDraft.trim() || null, offset: null });
  }

  function clearFilters() {
    setSearchDraft("");
    updateParams({ q: null, status: null, assignee: null, sort: null, offset: null });
  }

  function submitCreate(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || createTask.isPending) return;
    createTask.mutate();
  }

  const data = tasks.data;
  const session = queryClient.getQueryData<Session>(queryKeys.sessionBootstrap());
  const assignees =
    workspace.kind === "team"
      ? members.data?.members ?? []
      : session
        ? [{ user_id: session.user.id, email: session.user.email }]
        : [];
  const hasFilters = Boolean(q || status !== "all" || assignee !== "all");

  return (
    <div className="space-y-6">
      <div>
        <h2 className="page-title">任务</h2>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          搜索、筛选和更新当前任务。归档后可在历史页面查看或恢复。
        </p>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="card min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold">任务列表</h3>
            <div className="flex items-center gap-3">
              {hasFilters && (
                <button type="button" className="compact-btn" onClick={clearFilters}>
                  <X size={14} /> 清空筛选
                </button>
              )}
              <span className="num-tabular text-sm text-[var(--text-muted)]">
                {data ? `共 ${data.total} 项` : "正在读取…"}
              </span>
            </div>
          </div>

          <form onSubmit={submitSearch} className="mb-4 flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="task-search">
              搜索任务
            </label>
            <input
              id="task-search"
              className="input min-w-0 flex-1"
              type="search"
              maxLength={200}
              placeholder="搜索标题或说明"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
            />
            <button type="submit" className="secondary-btn">
              <Search size={16} /> 搜索
            </button>
          </form>

          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_1fr]">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              任务状态
              <select
                aria-label="按任务状态筛选"
                className="input mt-1.5"
                value={status}
                onChange={(event) =>
                  updateParams({
                    status: event.target.value === "all" ? null : event.target.value,
                    offset: null,
                  })
                }
              >
                <option value="all">全部状态</option>
                {(Object.entries(statusLabels) as [TaskStatus, string][]).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              排序
              <select
                aria-label="任务排序"
                className="input mt-1.5"
                value={sort}
                onChange={(event) => updateParams({ sort: event.target.value, offset: null })}
              >
                <option value="updated_desc">最近更新</option>
                <option value="created_desc">最近创建</option>
              </select>
            </label>
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              负责人
              <select
                aria-label="按负责人筛选"
                className="input mt-1.5"
                value={assignee}
                onChange={(event) =>
                  updateParams({
                    assignee: event.target.value === "all" ? null : event.target.value,
                    offset: null,
                  })
                }
              >
                <option value="all">所有任务</option>
                <option value="me">分配给我</option>
                <option value="unassigned">未分配</option>
                {members.data?.members.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.email}
                  </option>
                ))}
                {assignee !== "all" &&
                  assignee !== "me" &&
                  assignee !== "unassigned" &&
                  !members.data?.members.some((member) => member.user_id === assignee) && (
                    <option value={assignee}>已筛选成员（{assignee.slice(0, 8)}…）</option>
                  )}
              </select>
            </label>
          </div>

          {tasks.isError && <ApiFeedback error={tasks.error} onRetry={() => void tasks.refetch()} />}
          {tasks.isPending && (
            <p className="py-12 text-center text-sm text-[var(--text-muted)]">正在加载任务…</p>
          )}
          {data && data.tasks.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <span className="metric-icon">
                <ListTodo size={18} aria-hidden="true" />
              </span>
              <p className="text-sm text-[var(--text-muted)]">
                {hasFilters ? "没有符合条件的任务。" : "这里还没有任务。"}
              </p>
            </div>
          )}
          {data && data.tasks.length > 0 && (
            <div className="divide-y divide-[var(--border-subtle)]">
              {data.tasks.map((task) => (
                <Link key={task.id} to={`/tasks/${task.id}`} className="task-list-row">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">
                      {task.title}
                    </span>
                    <span className="mt-1 block truncate text-xs text-[var(--text-muted)]">
                      {task.description || "暂无说明"}
                    </span>
                  </span>
                  <StatusBadge status={task.status} />
                  {task.assignee_name && (
                    <span className="hidden max-w-40 truncate rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-xs text-[var(--text-secondary)] sm:inline">
                      负责人：{task.assignee_name}
                    </span>
                  )}
                  <time className="num-tabular hidden shrink-0 text-xs text-[var(--text-muted)] sm:block">
                    {formatDate(task.updated_at)}
                  </time>
                  <ArrowRight className="shrink-0 text-[var(--text-muted)]" size={16} />
                </Link>
              ))}
            </div>
          )}

          {data && (
            <Pagination
              offset={offset}
              limit={data.limit}
              total={data.total}
              fetching={tasks.isFetching}
              onOffsetChange={setOffset}
              onLimitChange={(nextLimit) =>
                updateParams({ limit: String(nextLimit), offset: null })
              }
            />
          )}
        </section>

        <section className="card">
          <h3 className="mb-4 text-lg font-semibold">创建任务</h3>
          <form onSubmit={submitCreate} className="space-y-3">
            <label className="block text-sm font-medium">
              标题
              <input
                className="input mt-1.5"
                aria-label="新任务标题"
                value={title}
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
                required
              />
            </label>
            <label className="block text-sm font-medium">
              说明
              <textarea
                className="input mt-1.5 min-h-28 resize-y"
                aria-label="新任务说明"
                value={description}
                maxLength={4000}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                初始状态
                <select
                  aria-label="新任务状态"
                  className="input mt-1.5"
                  value={newStatus}
                  onChange={(event) => setNewStatus(event.target.value as TaskStatus)}
                >
                  {(Object.entries(statusLabels) as [TaskStatus, string][]).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                负责人
                <select
                  aria-label="新任务负责人"
                  className="input mt-1.5"
                  value={newAssignee}
                  onChange={(event) => setNewAssignee(event.target.value)}
                >
                  <option value="">未分配</option>
                  {assignees.map((member) => (
                    <option key={member.user_id} value={member.user_id}>
                      {member.email}
                    </option>
                  ))}
                </select>
                {workspace.kind === "team" && members.isError && (
                  <span className="mt-1 flex items-center gap-2 text-[11px] text-[var(--danger)]">
                    <span>成员列表加载失败</span>
                    <button
                      type="button"
                      className="underline"
                      onClick={() => void members.refetch()}
                    >
                      重试
                    </button>
                  </span>
                )}
              </label>
            </div>
            {createTask.isError && <ApiFeedback error={createTask.error} />}
            <button
              className="primary-btn w-full"
              type="submit"
              disabled={!title.trim() || createTask.isPending}
            >
              <Plus size={16} />
              {createTask.isPending ? "正在创建…" : "创建任务"}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
