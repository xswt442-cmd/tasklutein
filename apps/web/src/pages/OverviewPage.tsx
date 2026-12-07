import { useQuery } from "@tanstack/react-query";
import { Archive, ArrowRight, CheckCircle2, Circle, Clock3, Inbox, ListTodo, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { api } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import type { Overview, Task, TaskPage } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { SourceBadge } from "../components/SourceBadge";
import { StatusBadge } from "../components/StatusBadge";
import { eventLabels, formatActorName, formatShortDateTime, statusLabels } from "../lib/format";
import { useWorkspace } from "../workspace";

export function OverviewPage() {
  const { workspace } = useWorkspace();
  const overview = useQuery({
    queryKey: queryKeys.overview(workspace.id),
    queryFn: () => api<Overview>("/overview"),
  });
  const recentTasks = useQuery({
    queryKey: queryKeys.tasks(workspace.id, { sort: "updated_desc", limit: 6, offset: 0 }),
    queryFn: () => api<TaskPage>("/tasks?sort=updated_desc&limit=6&offset=0"),
  });

  if (overview.isError) {
    return <ApiFeedback error={overview.error} onRetry={() => void overview.refetch()} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="page-title">概览</h2>
          <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
            概览当前工作区的任务状态与近期更新。
          </p>
        </div>
        <span className="num-tabular text-xs text-[var(--text-muted)]">
          {overview.data ? `统计于 ${formatShortDateTime(overview.data.generated_at)}` : "正在读取统计…"}
        </span>
      </div>

      <section aria-label="任务统计" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="metric-card">
          <span className="metric-icon">
            <ListTodo size={18} />
          </span>
          <p className="metric-label">当前任务总数</p>
          <p className="metric-value">{overview.data?.total ?? "—"}</p>
        </div>
        {(["todo", "in_progress", "done"] as const).map((status) => {
          const Icon =
            status === "done" ? CheckCircle2 : status === "in_progress" ? Clock3 : Circle;
          return (
            <Link
              className="metric-card"
              key={status}
              to={`/tasks?status=${status}&limit=25&offset=0`}
            >
              <span className="metric-icon">
                <Icon size={18} />
              </span>
              <p className="metric-label">{statusLabels[status]}</p>
              <p className="metric-value">{overview.data?.by_status[status] ?? "—"}</p>
            </Link>
          );
        })}
      </section>

      <section aria-label="个人与归档摘要" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Link className="metric-card" to="/inbox?kind=tasks">
          <span className="metric-icon">
            <Inbox size={18} />
          </span>
          <p className="metric-label">指派给我</p>
          <p className="metric-value">{overview.data?.assigned_to_me_count ?? "—"}</p>
        </Link>
        <Link className="metric-card" to="/inbox?kind=reports">
          <span className="metric-icon">
            <Clock3 size={18} />
          </span>
          <p className="metric-label">待我评审</p>
          <p className="metric-value">{overview.data?.pending_reviews_count ?? "—"}</p>
        </Link>
        <Link className="metric-card" to="/history?view=archive">
          <span className="metric-icon">
            <Archive size={18} />
          </span>
          <p className="metric-label">已归档</p>
          <p className="metric-value">{overview.data?.archived_count ?? "—"}</p>
        </Link>
      </section>

      <section className="card">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">最近更新的任务</h3>
          <Link className="quiet-link" to="/tasks">
            全部任务 <ArrowRight size={15} />
          </Link>
        </div>
        {recentTasks.isError && (
          <ApiFeedback error={recentTasks.error} onRetry={() => void recentTasks.refetch()} />
        )}
        {recentTasks.isPending && (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">正在加载任务…</p>
        )}
        {recentTasks.data?.tasks.length === 0 && (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <span className="metric-icon">
              <ListTodo size={18} aria-hidden="true" />
            </span>
            <p className="text-sm text-[var(--text-muted)]">还没有任务，先创建一个任务开始协作。</p>
            <Link className="primary-btn" to="/tasks">
              新建任务
            </Link>
          </div>
        )}
        {recentTasks.data && recentTasks.data.tasks.length > 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {recentTasks.data.tasks.map((task: Task) => (
              <Link
                key={task.id}
                to={`/tasks/${task.id}`}
                className="task-list-row"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[var(--text-primary)]">
                    {task.title}
                  </span>
                  <span className="mt-1 block truncate text-xs text-[var(--text-muted)]">
                    {task.description || "暂无说明"}
                  </span>
                </span>
                <StatusBadge status={task.status} />
                <time className="num-tabular hidden shrink-0 text-xs text-[var(--text-muted)] sm:block">
                  {formatShortDateTime(task.updated_at)}
                </time>
                <ArrowRight className="shrink-0 text-[var(--text-muted)]" size={16} />
              </Link>
            ))}
          </div>
        )}
        {recentTasks.isFetching && !recentTasks.isPending && (
          <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <RefreshCw size={13} className="animate-spin" /> 正在更新
          </p>
        )}
      </section>

      <section className="card">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">最近活动</h3>
          <Link className="quiet-link" to="/history?view=activity">
            全部活动 <ArrowRight size={15} />
          </Link>
        </div>
        {overview.data && overview.data.recent_activities.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <span className="metric-icon">
              <Clock3 size={18} aria-hidden="true" />
            </span>
            <p className="text-sm text-[var(--text-muted)]">还没有活动记录。</p>
          </div>
        )}
        {overview.data && overview.data.recent_activities.length > 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {overview.data.recent_activities.map((activity) => (
              <article
                key={activity.id}
                className="flex min-w-0 flex-col gap-1 py-3 first:pt-1 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    <Link
                      to={
                        activity.event_type === "task.deleted"
                          ? `/history/tasks/${activity.task_id}`
                          : `/tasks/${activity.task_id}`
                      }
                      className="hover:underline"
                    >
                      {activity.task_title}
                    </Link>
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                    <span>
                      {eventLabels[activity.event_type]} ·{" "}
                      {formatActorName(activity.actor_name, activity.actor_type)}
                    </span>
                    <SourceBadge source={activity.actor_type} />
                  </div>
                </div>
                <time className="num-tabular shrink-0 text-xs text-[var(--text-muted)]">
                  {formatShortDateTime(activity.occurred_at)}
                </time>
              </article>
            ))}
          </div>
        )}
        {overview.isFetching && !overview.isPending && (
          <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <RefreshCw size={13} className="animate-spin" /> 正在更新
          </p>
        )}
      </section>
    </div>
  );
}
