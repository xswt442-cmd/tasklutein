import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowRight, Clock3, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router";
import { api, formatApiError } from "../api/client";
import { invalidateHistoryMutations, queryKeys } from "../api/queryKeys";
import type {
  Activity,
  ActivityEventType,
  ActivityPage,
  ActivitySource,
  ArchivedTask,
  ArchivedTaskPage,
} from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Pagination } from "../components/Pagination";
import { SourceBadge } from "../components/SourceBadge";
import { StatusBadge } from "../components/StatusBadge";
import { useUrlPagination } from "../hooks/usePagination";
import {
  eventLabels,
  formatActivitySummary,
  formatActorName,
  formatDateTime,
} from "../lib/format";
import { useWorkspace } from "../workspace";

const validEventTypes = new Set<ActivityEventType>(
  Object.keys(eventLabels) as ActivityEventType[],
);
const validSources = new Set<ActivitySource>(["user", "agent"]);

export function HistoryPage() {
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const isOwner = workspace.role === "owner";

  const {
    searchParams,
    limit,
    offset: archiveOffset,
    updateParams,
    setOffset: setArchiveOffset,
  } = useUrlPagination({ offsetKey: "archive_offset", defaultLimit: 25 });

  const view = searchParams.get("view") === "activity" ? "activity" : "archive";
  const q = searchParams.get("q")?.trim() ?? "";
  const eventValue = searchParams.get("event_type");
  const eventType =
    eventValue && validEventTypes.has(eventValue as ActivityEventType)
      ? (eventValue as ActivityEventType)
      : "";
  const sourceValue = searchParams.get("source");
  const source =
    sourceValue && validSources.has(sourceValue as ActivitySource)
      ? (sourceValue as ActivitySource)
      : "";
  const taskFilter = searchParams.get("task_id")?.trim() ?? "";
  const activityOffsetValue = Number(searchParams.get("activity_offset") ?? 0);
  const activityOffset =
    Number.isSafeInteger(activityOffsetValue) && activityOffsetValue >= 0
      ? activityOffsetValue
      : 0;

  const [searchDraft, setSearchDraft] = useState(q);
  const [taskDraft, setTaskDraft] = useState(taskFilter);
  const [pendingDeleteActivity, setPendingDeleteActivity] = useState<Activity | null>(null);

  useEffect(() => setSearchDraft(q), [q]);
  useEffect(() => setTaskDraft(taskFilter), [taskFilter]);

  const archivesQuery = useQuery({
    queryKey: queryKeys.historyTasks(workspace.id, { q, limit, archiveOffset }),
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(limit), offset: String(archiveOffset) });
      if (q) params.set("q", q);
      return api<ArchivedTaskPage>("/history/tasks?" + params.toString());
    },
    enabled: view === "archive",
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[2] === workspace.id ? previousData : undefined,
  });

  const activityQuery = useQuery({
    queryKey: queryKeys.activity(workspace.id, {
      eventType,
      source,
      taskFilter,
      limit,
      activityOffset,
    }),
    queryFn: () => {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(activityOffset),
      });
      if (eventType) params.set("event_type", eventType);
      if (source) params.set("source", source);
      if (taskFilter) params.set("task_id", taskFilter);
      return api<ActivityPage>("/activity?" + params.toString());
    },
    enabled: view === "activity",
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === workspace.id ? previousData : undefined,
  });

  useUrlPagination({
    offsetKey: "archive_offset",
    defaultLimit: 25,
    total: archivesQuery.data?.total,
    actualLimit: archivesQuery.data?.limit,
    isPlaceholderData: archivesQuery.isPlaceholderData,
    enabled: view === "archive",
  });

  useUrlPagination({
    offsetKey: "activity_offset",
    defaultLimit: 25,
    total: activityQuery.data?.total,
    actualLimit: activityQuery.data?.limit,
    isPlaceholderData: activityQuery.isPlaceholderData,
    enabled: view === "activity",
  });

  const deleteActivity = useMutation({
    mutationFn: (eventId: string) => api<void>(`/activity/${eventId}`, { method: "DELETE" }),
    onSuccess: async () => {
      setPendingDeleteActivity(null);
      await invalidateHistoryMutations(queryClient, workspace.id);
    },
  });

  function setView(nextView: "archive" | "activity") {
    updateParams({ view: nextView === "archive" ? null : nextView });
  }

  function submitArchiveSearch(event: FormEvent) {
    event.preventDefault();
    updateParams({ q: searchDraft.trim() || null, archive_offset: null });
  }

  function submitTaskFilter(event: FormEvent) {
    event.preventDefault();
    updateParams({ task_id: taskDraft.trim() || null, activity_offset: null });
  }

  const archiveData = archivesQuery.data;
  const activityData = activityQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="page-title">历史</h2>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          查看只读归档任务和可管理的活动记录。
        </p>
      </div>

      <div role="group" aria-label="历史类型" className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={view === "archive"}
          className={view === "archive" ? "primary-btn" : "secondary-btn"}
          onClick={() => setView("archive")}
        >
          <Archive size={15} />
          归档任务
        </button>
        <button
          type="button"
          aria-pressed={view === "activity"}
          className={view === "activity" ? "primary-btn" : "secondary-btn"}
          onClick={() => setView("activity")}
        >
          <Clock3 size={15} />
          活动记录
        </button>
      </div>

      {view === "archive" && (
        <section aria-label="归档任务" className="card min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold">归档任务</h3>
            <span className="num-tabular text-sm text-[var(--text-muted)]">
              {archiveData ? `共 ${archiveData.total} 项` : "正在读取…"}
            </span>
          </div>
          <form onSubmit={submitArchiveSearch} className="mb-4 flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="history-search">
              搜索归档任务
            </label>
            <input
              id="history-search"
              className="input min-w-0 flex-1"
              type="search"
              maxLength={200}
              placeholder="搜索标题或说明"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
            />
            <button type="submit" className="secondary-btn">
              搜索
            </button>
          </form>
          {archivesQuery.isError && (
            <ApiFeedback error={archivesQuery.error} onRetry={() => void archivesQuery.refetch()} />
          )}
          {archivesQuery.isPending && (
            <p role="status" className="py-12 text-center text-sm text-[var(--text-muted)]">
              正在加载归档任务…
            </p>
          )}
          {archiveData && archiveData.tasks.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <span className="metric-icon">
                <Archive size={18} aria-hidden="true" />
              </span>
              <p className="text-sm text-[var(--text-muted)]">
                {q ? "没有符合条件的归档任务。" : "还没有归档任务。"}
              </p>
            </div>
          )}
          {archiveData && archiveData.tasks.length > 0 && (
            <div className="divide-y divide-[var(--border-subtle)]">
              {archiveData.tasks.map((task: ArchivedTask) => (
                <Link
                  key={task.id}
                  to={`/history/tasks/${task.id}`}
                  className="task-list-row"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold text-[var(--text-primary)]">
                      {task.title}
                    </span>
                    <span className="mt-1 block truncate text-xs text-[var(--text-muted)]">
                      {task.description || "暂无说明"}
                    </span>
                  </span>
                  <StatusBadge status={task.status} />
                  <time className="num-tabular hidden shrink-0 text-xs text-[var(--text-muted)] sm:block">
                    归档于 {formatDateTime(task.archived_at)}
                  </time>
                  <ArrowRight className="shrink-0 text-[var(--text-muted)]" size={16} />
                </Link>
              ))}
            </div>
          )}
          {archiveData && (
            <Pagination
              offset={archiveOffset}
              limit={archiveData.limit}
              total={archiveData.total}
              fetching={archivesQuery.isFetching}
              onOffsetChange={setArchiveOffset}
            />
          )}
        </section>
      )}

      {view === "activity" && (
        <section aria-label="活动记录" className="card min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-semibold">活动记录</h3>
            <span className="num-tabular text-sm text-[var(--text-muted)]">
              {activityData ? `共 ${activityData.total} 条` : "正在读取…"}
            </span>
          </div>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              活动类型
              <select
                aria-label="按活动类型筛选"
                className="input mt-1.5"
                value={eventType}
                onChange={(event) =>
                  updateParams({
                    event_type: event.target.value || null,
                    activity_offset: null,
                  })
                }
              >
                <option value="">全部类型</option>
                {(Object.entries(eventLabels) as [ActivityEventType, string][]).map(
                  ([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label className="text-xs font-medium text-[var(--text-secondary)]">
              来源
              <select
                aria-label="按来源筛选"
                className="input mt-1.5"
                value={source}
                onChange={(event) =>
                  updateParams({ source: event.target.value || null, activity_offset: null })
                }
              >
                <option value="">全部来源</option>
                <option value="user">用户</option>
                <option value="agent">Agent</option>
              </select>
            </label>
            <form onSubmit={submitTaskFilter} className="sm:col-span-2">
              <label className="block text-xs font-medium text-[var(--text-secondary)]" htmlFor="activity-task-id">
                任务 ID
              </label>
              <div className="mt-1.5 flex min-w-0 gap-2">
                <input
                  id="activity-task-id"
                  className="input min-w-0 flex-1"
                  value={taskDraft}
                  onChange={(event) => setTaskDraft(event.target.value)}
                  placeholder="输入任务 ID"
                />
                <button type="submit" className="secondary-btn">
                  筛选
                </button>
              </div>
            </form>
          </div>
          {deleteActivity.isError && (
            <div className="mb-4">
              <ApiFeedback error={deleteActivity.error} />
            </div>
          )}
          {activityQuery.isError && (
            <ApiFeedback error={activityQuery.error} onRetry={() => void activityQuery.refetch()} />
          )}
          {activityQuery.isPending && (
            <p role="status" className="py-12 text-center text-sm text-[var(--text-muted)]">
              正在加载活动记录…
            </p>
          )}
          {activityData && activityData.activities.length === 0 && (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <span className="metric-icon">
                <Clock3 size={18} aria-hidden="true" />
              </span>
              <p className="text-sm text-[var(--text-muted)]">没有符合条件的活动记录。</p>
            </div>
          )}
          {activityData && activityData.activities.length > 0 && (
            <div className="divide-y divide-[var(--border-subtle)]">
              {activityData.activities.map((activity) => (
                <article key={activity.id} className="min-w-0 py-4 first:pt-1">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-ink)]">
                          {eventLabels[activity.event_type]}
                        </span>
                        <span className="text-xs text-[var(--text-secondary)]">
                          {formatActorName(activity.actor_name, activity.actor_type)}
                        </span>
                        <SourceBadge source={activity.actor_type} />
                        <time className="num-tabular text-xs text-[var(--text-muted)]">
                          {formatDateTime(activity.occurred_at)}
                        </time>
                      </div>
                      <p className="mt-2 break-words text-sm font-semibold text-[var(--text-primary)]">
                        <Link
                          to={
                            activity.task_is_archived
                              ? `/history/tasks/${activity.task_id}`
                              : `/tasks/${activity.task_id}`
                          }
                          className="hover:underline"
                        >
                          {activity.task_title}
                        </Link>
                      </p>
                      <p className="prose-width mt-1 break-words text-xs leading-5 text-[var(--text-secondary)]">
                        {formatActivitySummary(activity)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span className="break-all font-mono text-[11px] text-[var(--text-muted)]">
                          任务 ID：{activity.task_id}
                        </span>
                        <button
                          type="button"
                          className="compact-btn underline"
                          onClick={() => {
                            setTaskDraft(activity.task_id);
                            updateParams({ task_id: activity.task_id, activity_offset: null });
                          }}
                        >
                          按此任务筛选
                        </button>
                      </div>
                    </div>
                    {isOwner && (
                      <div className="flex shrink-0 items-center sm:justify-end">
                        <button
                          type="button"
                          className="quiet-danger-btn"
                          disabled={deleteActivity.isPending}
                          onClick={() => {
                            deleteActivity.reset();
                            setPendingDeleteActivity(activity);
                          }}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          删除此活动
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {activityData && (
            <Pagination
              offset={activityOffset}
              limit={activityData.limit}
              total={activityData.total}
              fetching={activityQuery.isFetching}
              onOffsetChange={(nextOffset) =>
                updateParams({ activity_offset: nextOffset > 0 ? String(nextOffset) : null })
              }
              totalUnit="条"
            />
          )}
        </section>
      )}

      <ConfirmDialog
        open={pendingDeleteActivity !== null}
        title="删除这条活动记录？"
        description="只删除这条活动记录？任务和工作汇报会保留。"
        error={deleteActivity.isError ? formatApiError(deleteActivity.error) : null}
        confirmLabel="确认删除"
        loading={deleteActivity.isPending}
        onCancel={() => {
          if (!deleteActivity.isPending) {
            deleteActivity.reset();
            setPendingDeleteActivity(null);
          }
        }}
        onConfirm={() => {
          if (pendingDeleteActivity) deleteActivity.mutate(pendingDeleteActivity.id);
        }}
      />
    </div>
  );
}
