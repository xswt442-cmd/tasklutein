import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Save, Send, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, ApiError } from "../api/client";
import {
  invalidateHistoryMutations,
  invalidateReportMutations,
  invalidateTaskMutations,
  queryKeys,
} from "../api/queryKeys";
import type { ReportPage, Session, Task, TaskStatus, WorkspaceMember } from "../api/types";
import { ApiFeedback } from "../components/ApiFeedback";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Pagination } from "../components/Pagination";
import { ReportComments } from "../components/ReportComments";
import { ReportReviews } from "../components/ReportReviews";
import { useUrlPagination } from "../hooks/usePagination";
import { formatActorName, formatDateTime, statusLabels, verdictLabels } from "../lib/format";
import { useWorkspace } from "../workspace";

export function TaskDetailPage() {
  const { taskId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { workspace } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const isOwner = workspace.role === "owner";

  const [editing, setEditing] = useState(false);
  const [showDeleteOptions, setShowDeleteOptions] = useState(false);
  const [pendingDeleteMode, setPendingDeleteMode] = useState<"keep" | "delete" | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editVersion, setEditVersion] = useState<number | null>(null);
  const [reportDraft, setReportDraft] = useState("");
  const [conflictTask, setConflictTask] = useState<Task | null>(null);
  const [savedTaskNotice, setSavedTaskNotice] = useState(false);
  const [savedReportNotice, setSavedReportNotice] = useState(false);

  const targetReportId = searchParams.get("report");
  const { offset: reportOffset, setOffset: setReportOffset } = useUrlPagination({
    offsetKey: "reports_offset",
    defaultLimit: 25,
    enabled: Boolean(taskId),
  });

  const taskQuery = useQuery({
    queryKey: queryKeys.task(workspace.id, taskId),
    queryFn: () => api<{ task: Task }>("/tasks/" + taskId),
    enabled: Boolean(taskId),
  });

  const members = useQuery({
    queryKey: queryKeys.members(workspace.id),
    queryFn: () => api<{ members: WorkspaceMember[] }>(`/workspaces/${workspace.id}/members`),
    enabled: workspace.kind === "team",
  });

  const reportsQuery = useQuery({
    queryKey: queryKeys.reports(workspace.id, taskId, 25, reportOffset),
    queryFn: () => api<ReportPage>(`/tasks/${taskId}/reports?limit=25&offset=${reportOffset}`),
    enabled: Boolean(taskId),
  });

  useUrlPagination({
    offsetKey: "reports_offset",
    defaultLimit: 25,
    total: reportsQuery.data?.total,
    actualLimit: reportsQuery.data?.limit,
    enabled: Boolean(taskId),
  });

  useEffect(() => {
    if (!targetReportId || !reportsQuery.data) return;
    const element = document.getElementById(`report-${targetReportId}`);
    if (element && typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [targetReportId, reportsQuery.data]);

  useEffect(() => {
    if (!savedTaskNotice) return;
    const timer = window.setTimeout(() => setSavedTaskNotice(false), 2500);
    return () => window.clearTimeout(timer);
  }, [savedTaskNotice]);

  useEffect(() => {
    if (!savedReportNotice) return;
    const timer = window.setTimeout(() => setSavedReportNotice(false), 2500);
    return () => window.clearTimeout(timer);
  }, [savedReportNotice]);

  const updateTask = useMutation({
    mutationFn: (
      changes: Partial<Pick<Task, "title" | "description" | "status" | "assignee_user_id">> & {
        expected_version: number;
      },
    ) => api<{ task: Task }>("/tasks/" + taskId, { method: "PATCH", body: JSON.stringify(changes) }),
    onSuccess: async ({ task }) => {
      queryClient.setQueryData(queryKeys.task(workspace.id, taskId), { task });
      setEditing(false);
      setConflictTask(null);
      setSavedTaskNotice(true);
      await invalidateTaskMutations(queryClient, workspace.id, taskId);
    },
    onError: (error) => {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        error.payload?.latest_task &&
        typeof error.payload.latest_task === "object"
      ) {
        setConflictTask(error.payload.latest_task as Task);
      }
    },
  });

  const addReport = useMutation({
    mutationFn: () =>
      api(`/tasks/${taskId}/reports`, {
        method: "POST",
        body: JSON.stringify({ content: reportDraft.trim() }),
      }),
    onSuccess: async () => {
      setReportDraft("");
      setSavedReportNotice(true);
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("reports_offset");
          return next;
        },
        { replace: true },
      );
      await invalidateReportMutations(queryClient, workspace.id, taskId);
    },
  });

  const deleteTask = useMutation({
    mutationFn: (history: "keep" | "delete") =>
      api<void>(`/tasks/${taskId}?history=${history}`, { method: "DELETE" }),
    onSuccess: async (_result, history) => {
      setPendingDeleteMode(null);
      await invalidateHistoryMutations(queryClient, workspace.id, taskId);
      navigate(history === "keep" ? `/history/tasks/${taskId}` : "/tasks");
    },
  });

  function beginEditing(task: Task) {
    setEditTitle(task.title);
    setEditDescription(task.description);
    setEditVersion(task.version);
    setEditing(true);
    setConflictTask(null);
    updateTask.reset();
  }

  function cancelEditing() {
    setEditing(false);
    setConflictTask(null);
    updateTask.reset();
  }

  function saveDetails(event?: FormEvent) {
    event?.preventDefault();
    if (!editTitle.trim() || updateTask.isPending || editVersion === null) return;
    updateTask.mutate({
      title: editTitle.trim(),
      description: editDescription,
      expected_version: editVersion,
    });
  }

  function submitReport(event?: FormEvent) {
    event?.preventDefault();
    if (!reportDraft.trim() || addReport.isPending) return;
    addReport.mutate();
  }

  if (taskQuery.isPending) {
    return <p className="py-16 text-center text-sm text-[#69776d]">正在加载任务…</p>;
  }
  if (taskQuery.isError) {
    return (
      <div className="space-y-4">
        <Link className="quiet-link" to="/tasks">
          <ArrowLeft size={15} /> 返回任务列表
        </Link>
        <ApiFeedback error={taskQuery.error} onRetry={() => void taskQuery.refetch()} />
      </div>
    );
  }

  const task = taskQuery.data.task;
  const session = queryClient.getQueryData<Session>(queryKeys.sessionBootstrap());
  const assignees =
    workspace.kind === "team"
      ? members.data?.members ?? []
      : session
        ? [{ user_id: session.user.id, email: session.user.email }]
        : [];
  const reportData = reportsQuery.data;

  return (
    <div className="space-y-5">
      <Link className="quiet-link" to="/tasks">
        <ArrowLeft size={15} /> 返回任务列表
      </Link>

      <section className="card">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">任务详情</p>
            {editing ? (
              <h2 className="page-title mt-1">编辑任务</h2>
            ) : (
              <h2 className="page-title mt-1 break-words">{task.title}</h2>
            )}
            <p className="mt-2 flex flex-wrap gap-x-1 text-xs text-[#68766c]">
              <span>
                创建于 <time className="whitespace-nowrap">{formatDateTime(task.created_at)}</time>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                最近更新 <time className="whitespace-nowrap">{formatDateTime(task.updated_at)}</time>
              </span>
              {savedTaskNotice && (
                <>
                  <span aria-hidden="true">·</span>
                  <span role="status" className="font-medium text-[#26704b]">
                    已保存
                  </span>
                </>
              )}
            </p>
          </div>
          {!editing && (
            <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
              <button type="button" className="secondary-btn" onClick={() => beginEditing(task)}>
                <Pencil size={15} />
                编辑
              </button>
              {isOwner && (
                <button
                  type="button"
                  className="danger-btn"
                  aria-expanded={showDeleteOptions}
                  aria-controls="task-delete-options"
                  onClick={() => setShowDeleteOptions((shown) => !shown)}
                  disabled={deleteTask.isPending}
                >
                  <Trash2 size={15} />
                  {deleteTask.isPending ? "正在删除…" : "删除任务"}
                </button>
              )}
            </div>
          )}
        </div>

        {!editing && isOwner && showDeleteOptions && (
          <div
            id="task-delete-options"
            className="mt-5 rounded-xl border border-[#e6ece3] bg-[#f8faf5] p-4"
          >
            <h3 className="text-sm font-semibold">选择删除方式</h3>
            <p className="mt-1 text-xs leading-5 text-[#66746a]">
              归档后任务从当前列表移除，任务字段、报告和活动会保留在历史页面。
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                className="primary-btn justify-center"
                disabled={deleteTask.isPending}
                onClick={() => setPendingDeleteMode("keep")}
              >
                删除任务（保留历史，推荐）
              </button>
              <button
                type="button"
                className="danger-btn justify-center"
                disabled={deleteTask.isPending}
                onClick={() => setPendingDeleteMode("delete")}
              >
                删除任务及历史记录
              </button>
            </div>
            {deleteTask.isError && (
              <div className="mt-3">
                <ApiFeedback error={deleteTask.error} />
              </div>
            )}
          </div>
        )}

        {editing ? (
          <form onSubmit={saveDetails} className="mt-6 space-y-4">
            <label className="block text-sm font-medium">
              标题
              <input
                className="input mt-1.5"
                value={editTitle}
                maxLength={120}
                required
                autoFocus
                onChange={(event) => setEditTitle(event.target.value)}
              />
            </label>
            <label className="block text-sm font-medium">
              说明
              <textarea
                className="input mt-1.5 min-h-32 resize-y"
                value={editDescription}
                maxLength={4000}
                onChange={(event) => setEditDescription(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                    event.preventDefault();
                    saveDetails();
                  }
                }}
              />
            </label>
            {updateTask.isError && !conflictTask && <ApiFeedback error={updateTask.error} />}
            <div className="flex justify-end gap-2">
              <button type="button" className="secondary-btn" onClick={cancelEditing}>
                <X size={15} />
                取消
              </button>
              <button
                type="submit"
                className="primary-btn"
                disabled={!editTitle.trim() || updateTask.isPending}
              >
                <Save size={15} />
                {updateTask.isPending ? "正在保存…" : "保存"}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-6 grid gap-5 md:grid-cols-[1fr_220px]">
            <div>
              <h3 className="eyebrow">任务说明</h3>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#46574c]">
                {task.description || "暂无说明"}
              </p>
            </div>
            <label className="block text-sm font-medium">
              任务状态
              <select
                className="input mt-1.5"
                value={task.status}
                disabled={updateTask.isPending}
                onChange={(event) =>
                  updateTask.mutate({
                    status: event.target.value as TaskStatus,
                    expected_version: task.version,
                  })
                }
              >
                {(Object.entries(statusLabels) as [TaskStatus, string][]).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium">
              负责人
              <select
                className="input mt-1.5"
                value={task.assignee_user_id ?? ""}
                disabled={updateTask.isPending || (workspace.kind === "team" && members.isPending)}
                onChange={(event) =>
                  updateTask.mutate({
                    assignee_user_id: event.target.value || null,
                    expected_version: task.version,
                  })
                }
              >
                <option value="">未分配</option>
                {assignees.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {member.email}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {updateTask.isError && !editing && !conflictTask && (
          <div className="mt-4">
            <ApiFeedback error={updateTask.error} />
          </div>
        )}
        {conflictTask && (
          <div className="mt-4 rounded-xl border border-[#f1d6a6] bg-[#fffaf0] p-4">
            <p className="text-sm font-semibold text-[#7a4b08]">
              此任务已被其他成员或 Agent 更新。
            </p>
            <p className="mt-1 text-xs text-[#765f3b]">
              服务器当前版本为 v{conflictTask.version}：{conflictTask.title}
            </p>
            {editing && (
              <p className="mt-1 text-xs text-[#765f3b]">
                标题和说明草稿仍保留在编辑框中；继续后会基于此版本重新提交。
              </p>
            )}
            <button
              type="button"
              className="secondary-btn mt-3"
              onClick={() => {
                queryClient.setQueryData(queryKeys.task(workspace.id, taskId), { task: conflictTask });
                if (!editing) {
                  setEditTitle(conflictTask.title);
                  setEditDescription(conflictTask.description);
                }
                setEditVersion(conflictTask.version);
                setEditing(true);
                setConflictTask(null);
                updateTask.reset();
              }}
            >
              {editing ? "保留草稿并基于最新版本重新确认" : "用最新版本开始编辑"}
            </button>
          </div>
        )}
      </section>

      <section className="card">
        <div className="mb-4 flex items-end justify-between gap-3">
          <div>
            <p className="eyebrow">任务记录</p>
            <h3 className="mt-1 text-lg font-semibold">工作汇报</h3>
          </div>
          <span className="text-xs text-[#6a776e]">
            {reportData ? `共 ${reportData.total} 条` : ""}
          </span>
        </div>

        <form
          onSubmit={submitReport}
          className="mb-6 space-y-3 rounded-xl border border-[#e6ece3] bg-[#f8faf5] p-4"
        >
          <label htmlFor="report-content" className="text-sm font-medium">
            添加工作汇报
          </label>
          <textarea
            id="report-content"
            aria-label="工作汇报内容"
            className="input min-h-24 resize-y"
            maxLength={8000}
            value={reportDraft}
            placeholder="记录实际完成的工作、测试和结果…（Ctrl/Cmd + Enter 提交）"
            onChange={(event) => setReportDraft(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                submitReport();
              }
            }}
            required
          />
          {addReport.isError && <ApiFeedback error={addReport.error} />}
          {savedReportNotice && (
            <p role="status" className="text-xs font-medium text-[#26704b]">
              汇报已提交
            </p>
          )}
          <button
            type="submit"
            className="primary-btn"
            disabled={!reportDraft.trim() || addReport.isPending}
          >
            <Send size={15} />
            {addReport.isPending ? "正在提交…" : "添加汇报"}
          </button>
        </form>

        {reportsQuery.isError && (
          <ApiFeedback error={reportsQuery.error} onRetry={() => void reportsQuery.refetch()} />
        )}
        {reportsQuery.isPending && (
          <p className="py-8 text-center text-sm text-[#69776d]">正在加载汇报…</p>
        )}
        {reportData?.reports.length === 0 && (
          <p className="py-8 text-center text-sm text-[#69776d]">
            暂无汇报。Agent 也可以通过 MCP 在这里记录进度。
          </p>
        )}
        {reportData && reportData.reports.length > 0 && (
          <div className="divide-y divide-[#edf1ea]">
            {reportData.reports.map((report) => (
              <article
                key={report.id}
                id={`report-${report.id}`}
                className="py-4 first:pt-1 last:pb-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-[#2f7253]">
                      {formatActorName(report.actor_name, report.source, "人工")}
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
                />
                <ReportReviews
                  reportId={report.id}
                  taskId={task.id}
                  initialCount={report.review_count}
                  defaultExpanded={targetReportId === report.id}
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
        open={pendingDeleteMode !== null}
        title={pendingDeleteMode === "keep" ? "删除当前任务并保留历史？" : "永久删除任务及历史记录？"}
        description={
          pendingDeleteMode === "keep"
            ? "任务字段、全部工作汇报和活动会保存到历史页面，只读查看。"
            : "任务、全部工作汇报和活动会立即永久删除。此操作无法撤销。"
        }
        confirmLabel={pendingDeleteMode === "keep" ? "确认归档" : "确认删除"}
        tone={pendingDeleteMode === "keep" ? "primary" : "danger"}
        loading={deleteTask.isPending}
        onCancel={() => {
          if (!deleteTask.isPending) setPendingDeleteMode(null);
        }}
        onConfirm={() => {
          if (pendingDeleteMode) deleteTask.mutate(pendingDeleteMode);
        }}
      />
    </div>
  );
}
