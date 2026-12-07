import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api/client";
import { invalidateHistoryMutations, queryKeys } from "../api/queryKeys";
import type { ArchivedTask, ReportPage, Task } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Pagination } from "../components/Pagination";
import { ReportComments } from "../components/ReportComments";
import { ReportReviews } from "../components/ReportReviews";
import { useUrlPagination } from "../hooks/usePagination";
import { formatActorName, formatDateTime, statusLabels, verdictLabels } from "../lib/format";
import { useWorkspace } from "../workspace";

export function ArchivedTaskDetailPage() {
  const { workspace } = useWorkspace();
  const { taskId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isOwner = workspace.role === "owner";
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const taskQuery = useQuery({
    queryKey: queryKeys.historyTask(workspace.id, taskId),
    queryFn: () => api<{ task: ArchivedTask }>(`/history/tasks/${taskId}`),
    enabled: Boolean(taskId),
  });

  const { offset: reportOffset, setOffset: setReportOffset } = useUrlPagination({
    offsetKey: "reports_offset",
    defaultLimit: 25,
    enabled: Boolean(taskId),
  });

  const reportsQuery = useQuery({
    queryKey: queryKeys.historyReports(workspace.id, taskId, 25, reportOffset),
    queryFn: () => api<ReportPage>(`/history/tasks/${taskId}/reports?limit=25&offset=${reportOffset}`),
    enabled: Boolean(taskId),
  });

  useUrlPagination({
    offsetKey: "reports_offset",
    defaultLimit: 25,
    total: reportsQuery.data?.total,
    actualLimit: reportsQuery.data?.limit,
    enabled: Boolean(taskId),
  });

  const restoreTask = useMutation({
    mutationFn: () => api<{ task: Task }>(`/history/tasks/${taskId}/restore`, { method: "POST" }),
    onSuccess: async ({ task }) => {
      await invalidateHistoryMutations(queryClient, workspace.id, taskId);
      navigate(`/tasks/${task.id}`);
    },
  });

  const clearTaskHistory = useMutation({
    mutationFn: () => api<void>(`/history/tasks/${taskId}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirmClearOpen(false);
      await invalidateHistoryMutations(queryClient, workspace.id, taskId);
      navigate("/history?view=archive");
    },
  });

  if (taskQuery.isPending) {
    return (
      <p role="status" className="py-16 text-center text-sm text-[#69776d]">
        正在加载归档任务…
      </p>
    );
  }
  if (taskQuery.isError) {
    return (
      <div className="space-y-4">
        <Link className="quiet-link" to="/history?view=archive">
          <ArrowLeft size={15} /> 返回历史记录
        </Link>
        <ApiFeedback error={taskQuery.error} onRetry={() => void taskQuery.refetch()} />
      </div>
    );
  }

  const task = taskQuery.data.task;
  const reportData = reportsQuery.data;

  return (
    <div className="space-y-5">
      <Link className="quiet-link" to="/history?view=archive">
        <ArrowLeft size={15} /> 返回历史记录
      </Link>

      <section className="card">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="eyebrow">归档任务 · 只读</p>
            <h2 className="page-title mt-1 break-words">{task.title}</h2>
          </div>
          {isOwner && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="secondary-btn shrink-0"
                disabled={restoreTask.isPending || clearTaskHistory.isPending}
                onClick={() => restoreTask.mutate()}
              >
                <RotateCcw size={15} />
                {restoreTask.isPending ? "正在恢复…" : "恢复到任务列表"}
              </button>
              <button
                type="button"
                className="danger-btn shrink-0"
                disabled={clearTaskHistory.isPending || restoreTask.isPending}
                onClick={() => setConfirmClearOpen(true)}
              >
                <Trash2 size={15} />
                {clearTaskHistory.isPending ? "正在清除…" : "清除归档及全部历史"}
              </button>
            </div>
          )}
        </div>

        <dl className="mt-6 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="eyebrow">任务说明</dt>
            <dd className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#46574c]">
              {task.description || "暂无说明"}
            </dd>
          </div>
          <div className="grid content-start gap-4 sm:grid-cols-2">
            <div>
              <dt className="eyebrow">删除时状态</dt>
              <dd className="mt-2 text-sm">{statusLabels[task.status]}</dd>
            </div>
            <div>
              <dt className="eyebrow">负责人</dt>
              <dd className="mt-2 text-sm">{task.assignee_name ?? "未分配"}</dd>
            </div>
            <div>
              <dt className="eyebrow">任务 ID</dt>
              <dd className="mt-2 break-all font-mono text-xs text-[#66746a]">{task.id}</dd>
            </div>
            <div>
              <dt className="eyebrow">创建时间</dt>
              <dd className="mt-2 text-sm">{formatDateTime(task.created_at)}</dd>
            </div>
            <div>
              <dt className="eyebrow">最后更新</dt>
              <dd className="mt-2 text-sm">{formatDateTime(task.updated_at)}</dd>
            </div>
            <div>
              <dt className="eyebrow">归档时间</dt>
              <dd className="mt-2 text-sm">{formatDateTime(task.archived_at)}</dd>
            </div>
          </div>
        </dl>
        <p className="mt-5 rounded-lg bg-[#f2f6ef] p-3 text-xs leading-5 text-[#53675a]">
          归档内容只读。{isOwner ? "所有者可恢复任务或永久清除归档记录。" : "仅工作区所有者可恢复或清除归档记录。"}
        </p>
        {(restoreTask.isError || clearTaskHistory.isError) && (
          <div className="mt-4">
            <ApiFeedback error={restoreTask.error ?? clearTaskHistory.error} />
          </div>
        )}
      </section>

      <section className="card">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">完整历史</p>
            <h3 className="mt-1 text-lg font-semibold">工作汇报</h3>
          </div>
          <span className="text-xs text-[#6a776e]">
            {reportData ? `共 ${reportData.total} 条` : ""}
          </span>
        </div>
        {reportsQuery.isError && (
          <ApiFeedback error={reportsQuery.error} onRetry={() => void reportsQuery.refetch()} />
        )}
        {reportsQuery.isPending && (
          <p role="status" className="py-8 text-center text-sm text-[#69776d]">
            正在加载历史汇报…
          </p>
        )}
        {reportData?.reports.length === 0 && (
          <p className="py-8 text-center text-sm text-[#69776d]">此任务没有工作汇报。</p>
        )}
        {reportData && reportData.reports.length > 0 && (
          <div className="divide-y divide-[#edf1ea]">
            {reportData.reports.map((report) => (
              <article key={report.id} className="py-4 first:pt-1 last:pb-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#2f7253]">
                      {formatActorName(report.actor_name, report.source)}
                    </span>
                    {report.latest_verdict && (
                      <span className="rounded-full bg-[#edf1ea] px-2 py-0.5 text-[11px] font-medium text-[#53675a]">
                        {verdictLabels[report.latest_verdict]}
                      </span>
                    )}
                  </div>
                  <time className="text-xs text-[#718076]">{formatDateTime(report.created_at)}</time>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#46574c]">
                  {report.content}
                </p>
                <ReportComments
                  reportId={report.id}
                  taskId={task.id}
                  initialCount={report.comment_count}
                  readOnly
                />
                <ReportReviews
                  reportId={report.id}
                  taskId={task.id}
                  initialCount={report.review_count}
                  readOnly
                />
              </article>
            ))}
          </div>
        )}
        {reportData && reportData.total > reportData.limit && (
          <Pagination
            offset={reportOffset}
            limit={reportData.limit}
            total={reportData.total}
            fetching={reportsQuery.isFetching}
            onOffsetChange={setReportOffset}
            prevLabel="上一页汇报"
            nextLabel="下一页汇报"
            totalUnit="条"
          />
        )}
      </section>

      <ConfirmDialog
        open={confirmClearOpen}
        title="清除归档及全部历史？"
        description="将永久删除此归档任务、全部工作汇报、评论和活动记录。此操作无法撤销。"
        confirmLabel="确认删除"
        loading={clearTaskHistory.isPending}
        onCancel={() => {
          if (!clearTaskHistory.isPending) setConfirmClearOpen(false);
        }}
        onConfirm={() => clearTaskHistory.mutate()}
      />
    </div>
  );
}
