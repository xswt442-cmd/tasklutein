import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Save, Send, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { ReportInteractions } from "../components/ReportInteractions";
import { SourceBadge } from "../components/SourceBadge";
import { StatusBadge } from "../components/StatusBadge";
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
  const [locateNotice, setLocateNotice] = useState<"stopped" | "not_found" | null>(null);

  const targetReportId = searchParams.get("report");
  const autoLocateDoneRef = useRef(false);
  const autoLocateStartOffsetRef = useRef<number | null>(null);
  const { offset: reportOffset, setOffset: setReportOffset, updateParams } = useUrlPagination({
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
    autoLocateDoneRef.current = false;
    autoLocateStartOffsetRef.current = null;
    setLocateNotice(null);
  }, [targetReportId, taskId]);

  useEffect(() => {
    if (!targetReportId || !taskQuery.data || !reportsQuery.data) return;
    if (autoLocateDoneRef.current) return;
    const element = document.getElementById(`report-${targetReportId}`);
    if (element) {
      autoLocateDoneRef.current = true;
      setLocateNotice(null);
      if (typeof element.scrollIntoView === "function") {
        element.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }
    if (autoLocateStartOffsetRef.current === null) {
      autoLocateStartOffsetRef.current = reportOffset;
    }
    const { reports, total, limit } = reportsQuery.data;
    if (reportOffset > 0 && reportOffset >= total) {
      // Wait for useUrlPagination to clamp an out-of-range offset before concluding not found.
      return;
    }
    const nextOffset = reportOffset + reports.length;
    const maxAutoOffset = autoLocateStartOffsetRef.current + 20 * limit;
    if (reports.length > 0 && nextOffset < total) {
      if (nextOffset <= maxAutoOffset) {
        updateParams({ reports_offset: String(nextOffset) });
      } else {
        autoLocateDoneRef.current = true;
        setLocateNotice("stopped");
      }
      return;
    }
    autoLocateDoneRef.current = true;
    setLocateNotice("not_found");
  }, [targetReportId, taskQuery.data, reportsQuery.data, reportOffset, updateParams]);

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
    return <p className="py-16 text-center text-sm text-[var(--text-muted)]">正在加载任务…</p>;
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
            <div className="flex flex-wrap items-center gap-2.5">
              {editing ? (
                <h2 className="page-title">编辑任务</h2>
              ) : (
                <h2 className="page-title break-words">{task.title}</h2>
              )}
              {!editing && <StatusBadge status={task.status} />}
            </div>
            <p className="num-tabular mt-2 flex flex-wrap gap-x-1.5 text-xs text-[var(--text-muted)]">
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
                  <span role="status" className="font-medium text-[var(--success-text)]">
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
            className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4"
          >
            <h3 className="text-sm font-semibold">选择删除方式</h3>
            <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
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
          <div className="mt-6 grid items-start gap-6 md:grid-cols-[minmax(0,1fr)_240px]">
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-muted)]">任务说明</h3>
              <p className="prose-width mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--text-secondary)]">
                {task.description || "暂无说明"}
              </p>
            </div>
            <div className="space-y-4">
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
          </div>
        )}

        {updateTask.isError && !editing && !conflictTask && (
          <div className="mt-4">
            <ApiFeedback error={updateTask.error} />
          </div>
        )}
        {conflictTask && (
          <div className="alert-warning mt-4">
            <p className="text-sm font-semibold">
              此任务已被其他成员或 Agent 更新。
            </p>
            <p className="mt-1 text-xs text-[var(--warning-muted)]">
              服务器当前版本为 v{conflictTask.version}：{conflictTask.title}
            </p>
            {editing && (
              <p className="mt-1 text-xs text-[var(--warning-muted)]">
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
          <h3 className="text-lg font-semibold">工作汇报</h3>
          <span className="num-tabular text-xs text-[var(--text-muted)]">
            {reportData ? `共 ${reportData.total} 条` : ""}
          </span>
        </div>

        <form
          onSubmit={submitReport}
          className="mb-6 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4"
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
            <p role="status" className="text-xs font-medium text-[var(--success-text)]">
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
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">正在加载汇报…</p>
        )}
        {reportData?.reports.length === 0 && (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">
            暂无汇报。Agent 也可以通过 MCP 在这里记录进度。
          </p>
        )}
        {reportData && reportData.reports.length > 0 && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {reportData.reports.map((report) => (
              <article
                key={report.id}
                id={`report-${report.id}`}
                className="py-4 first:pt-1 last:pb-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--accent-ink)]">
                      {formatActorName(report.actor_name, report.source, "人工")}
                    </span>
                    <SourceBadge source={report.source} />
                    {report.latest_verdict && (
                      <span className="rounded-full border border-[var(--border)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                        {verdictLabels[report.latest_verdict]}
                      </span>
                    )}
                  </div>
                  <time className="num-tabular text-xs text-[var(--text-muted)]">
                    {formatDateTime(report.created_at)}
                  </time>
                </div>
                <p className="prose-width mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--text-secondary)]">
                  {report.content}
                </p>
                <ReportInteractions
                  reportId={report.id}
                  taskId={task.id}
                  commentCount={report.comment_count}
                  reviewCount={report.review_count}
                  defaultReviewExpanded={targetReportId === report.id}
                />
              </article>
            ))}
          </div>
        )}

        {locateNotice && (
          <div role="status" className="alert-warning mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              {locateNotice === "stopped"
                ? "已自动查找 20 页汇报，尚未定位到目标汇报，可继续向后查找或手动翻页。"
                : "当前页及后续汇报中未找到目标汇报。"}
            </span>
            <div className="flex flex-wrap gap-2">
              {locateNotice === "stopped" && reportData && reportOffset + reportData.reports.length < reportData.total && (
                <button
                  type="button"
                  className="secondary-btn text-xs"
                  onClick={() => {
                    autoLocateStartOffsetRef.current = reportOffset + reportData.reports.length;
                    autoLocateDoneRef.current = false;
                    setLocateNotice(null);
                    setReportOffset(reportOffset + reportData.reports.length);
                  }}
                >
                  继续向后查找
                </button>
              )}
              {reportOffset > 0 && (
                <button
                  type="button"
                  className="secondary-btn text-xs"
                  onClick={() => {
                    autoLocateStartOffsetRef.current = 0;
                    autoLocateDoneRef.current = false;
                    setLocateNotice(null);
                    setReportOffset(0);
                  }}
                >
                  从第 1 页查找
                </button>
              )}
            </div>
          </div>
        )}

        {reportData && reportData.total > reportData.limit && (
          <Pagination
            offset={reportOffset}
            limit={reportData.limit}
            total={reportData.total}
            fetching={reportsQuery.isFetching}
            onOffsetChange={(nextOffset) => {
              autoLocateDoneRef.current = true;
              setLocateNotice(null);
              setReportOffset(nextOffset);
            }}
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
