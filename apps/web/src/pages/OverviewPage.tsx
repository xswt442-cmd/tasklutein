import { useQuery } from "@tanstack/react-query";
import { Archive, ArrowRight, CheckCircle2, Circle, Clock3, Inbox, ListTodo, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { api } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import type { Overview, Task, TaskPage } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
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
          <p className="eyebrow">工作台</p>
          <h2 className="page-title">Overview</h2>
          <p className="mt-2 text-sm text-[#56655a]">概览当前工作区的任务状态与近期更新。</p>
        </div>
        <span className="text-xs text-[#6a776e]">
          {overview.data ? `统计于 ${formatShortDateTime(overview.data.generated_at)}` : "正在读取统计…"}
        </span>
      </div>

      <section aria-label="任务统计" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="metric-card col-span-2 lg:col-span-1">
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
              className="metric-card transition hover:border-[#b9d2bd] hover:shadow-sm"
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
        <Link className="metric-card transition hover:border-[#b9d2bd] hover:shadow-sm" to="/inbox?kind=tasks">
          <span className="metric-icon">
            <Inbox size={18} />
          </span>
          <p className="metric-label">指派给我</p>
          <p className="metric-value">{overview.data?.assigned_to_me_count ?? "—"}</p>
        </Link>
        <Link className="metric-card transition hover:border-[#b9d2bd] hover:shadow-sm" to="/inbox?kind=reports">
          <span className="metric-icon">
            <Clock3 size={18} />
          </span>
          <p className="metric-label">待我评审</p>
          <p className="metric-value">{overview.data?.pending_reviews_count ?? "—"}</p>
        </Link>
        <Link className="metric-card transition hover:border-[#b9d2bd] hover:shadow-sm" to="/history?view=archive">
          <span className="metric-icon">
            <Archive size={18} />
          </span>
          <p className="metric-label">已归档</p>
          <p className="metric-value">{overview.data?.archived_count ?? "—"}</p>
        </Link>
      </section>

      <section className="card">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="eyebrow">最近更新</p>
            <h3 className="mt-1 text-lg font-semibold">任务</h3>
          </div>
          <Link className="quiet-link" to="/tasks">
            全部任务 <ArrowRight size={15} />
          </Link>
        </div>
        {recentTasks.isError && (
          <ApiFeedback error={recentTasks.error} onRetry={() => void recentTasks.refetch()} />
        )}
        {recentTasks.isPending && (
          <p className="py-8 text-center text-sm text-[#647268]">正在加载任务…</p>
        )}
        {recentTasks.data?.tasks.length === 0 && (
          <p className="py-8 text-center text-sm text-[#647268]">还没有任务，可以从任务页面创建。</p>
        )}
        {recentTasks.data && recentTasks.data.tasks.length > 0 && (
          <div className="divide-y divide-[#edf1ea]">
            {recentTasks.data.tasks.map((task: Task) => (
              <Link
                key={task.id}
                to={`/tasks/${task.id}`}
                className="flex min-h-16 items-center gap-3 py-3 first:pt-1 last:pb-1"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[#203e30]">
                    {task.title}
                  </span>
                  <span className="mt-1 block truncate text-xs text-[#66746a]">
                    {task.description || "暂无说明"}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-[#f2f6ef] px-2.5 py-1 text-xs text-[#4e6c56]">
                  {statusLabels[task.status]}
                </span>
                <time className="hidden shrink-0 text-xs text-[#718076] sm:block">
                  {formatShortDateTime(task.updated_at)}
                </time>
                <ArrowRight className="shrink-0 text-[#789180]" size={16} />
              </Link>
            ))}
          </div>
        )}
        {recentTasks.isFetching && !recentTasks.isPending && (
          <p className="mt-3 flex items-center gap-2 text-xs text-[#718076]">
            <RefreshCw size={13} /> 正在更新
          </p>
        )}
      </section>

      <section className="card">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="eyebrow">工作区动态</p>
            <h3 className="mt-1 text-lg font-semibold">最近活动</h3>
          </div>
          <Link className="quiet-link" to="/history?view=activity">
            全部活动 <ArrowRight size={15} />
          </Link>
        </div>
        {overview.data && overview.data.recent_activities.length === 0 && (
          <p className="py-6 text-center text-sm text-[#647268]">还没有活动记录。</p>
        )}
        {overview.data && overview.data.recent_activities.length > 0 && (
          <div className="divide-y divide-[#edf1ea]">
            {overview.data.recent_activities.map((activity) => (
              <article
                key={activity.id}
                className="flex min-w-0 flex-col gap-1 py-3 first:pt-1 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#203e30]">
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
                  <p className="mt-1 text-xs text-[#66746a]">
                    {eventLabels[activity.event_type]} ·{" "}
                    {formatActorName(activity.actor_name, activity.actor_type)}
                  </p>
                </div>
                <time className="shrink-0 text-xs text-[#718076]">
                  {formatShortDateTime(activity.occurred_at)}
                </time>
              </article>
            ))}
          </div>
        )}
        {overview.isFetching && !overview.isPending && (
          <p className="mt-3 flex items-center gap-2 text-xs text-[#718076]">
            <RefreshCw size={13} /> 正在更新
          </p>
        )}
      </section>
    </div>
  );
}
