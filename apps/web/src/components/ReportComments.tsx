import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api/client";
import { queryKeys } from "../api/queryKeys";
import type { ReportCommentPage } from "../api/types";
import { formatActorName, formatDateTime } from "../lib/format";
import { useWorkspace } from "../workspace";
import { ApiFeedback } from "./ApiFeedback";
import { ConfirmDialog } from "./ConfirmDialog";
import { SourceBadge } from "./SourceBadge";

export function ReportComments({
  reportId,
  taskId,
  initialCount = 0,
  readOnly = false,
}: {
  reportId: string;
  taskId: string;
  initialCount?: number;
  readOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = expanded
    ? "收起评论"
    : initialCount > 0
      ? `查看评论（${initialCount}）`
      : "查看评论";

  return (
    <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
      <button
        type="button"
        className="compact-btn"
        aria-expanded={expanded}
        aria-controls={`report-comments-${reportId}`}
        onClick={() => setExpanded((open) => !open)}
      >
        {label}
      </button>
      <div id={`report-comments-${reportId}`} hidden={!expanded}>
        {expanded && (
          <ReportCommentPanel reportId={reportId} taskId={taskId} readOnly={readOnly} />
        )}
      </div>
    </div>
  );
}

export function ReportCommentPanel({
  reportId,
  taskId,
  readOnly,
}: {
  reportId: string;
  taskId: string;
  readOnly: boolean;
}) {
  const { workspace } = useWorkspace();
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const commentsQuery = useQuery({
    queryKey: queryKeys.reportComments(workspace.id, reportId, 25, offset),
    queryFn: () =>
      api<ReportCommentPage>(`/reports/${reportId}/comments?limit=25&offset=${offset}`),
  });

  useEffect(() => {
    const data = commentsQuery.data;
    if (!data || offset === 0 || offset < data.total) return;
    setOffset(data.total === 0 ? 0 : Math.floor((data.total - 1) / data.limit) * data.limit);
  }, [offset, commentsQuery.data]);

  const createComment = useMutation({
    mutationFn: () =>
      api(`/reports/${reportId}/comments`, {
        method: "POST",
        body: JSON.stringify({ content: draft.trim() }),
      }),
    onSuccess: async () => {
      setDraft("");
      setOffset(0);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.reportComments(workspace.id, reportId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.reports(workspace.id, taskId) }),
      ]);
    },
  });

  const deleteComment = useMutation({
    mutationFn: (commentId: string) =>
      api<void>(`/reports/${reportId}/comments/${commentId}`, { method: "DELETE" }),
    onSuccess: async () => {
      setPendingDeleteId(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.reportComments(workspace.id, reportId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.reports(workspace.id, taskId) }),
      ]);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim() && !createComment.isPending) createComment.mutate();
  }

  return (
    <div>
      <h4 className="text-xs font-semibold text-[var(--text-secondary)]">评论</h4>
      {!readOnly && (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor={`comment-${reportId}`}>
            添加评论
          </label>
          <input
            id={`comment-${reportId}`}
            className="input min-w-0 flex-1"
            maxLength={2000}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="添加评论…"
          />
          <button
            className="secondary-btn"
            type="submit"
            disabled={!draft.trim() || createComment.isPending}
          >
            {createComment.isPending ? "正在提交…" : "评论"}
          </button>
        </form>
      )}
      {createComment.isError && <ApiFeedback error={createComment.error} />}
      {commentsQuery.isError && (
        <ApiFeedback error={commentsQuery.error} onRetry={() => void commentsQuery.refetch()} />
      )}
      {commentsQuery.isPending && (
        <p className="mt-2 text-xs text-[var(--text-muted)]">正在加载评论…</p>
      )}
      {commentsQuery.data?.total === 0 && !commentsQuery.isError && (
        <p className="mt-2 text-xs text-[var(--text-muted)]">
          {readOnly ? "暂无评论。" : "还没有评论。"}
        </p>
      )}
      {commentsQuery.data?.comments.map((comment) => (
        <div
          key={comment.id}
          className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-secondary)]">
                {formatActorName(comment.actor_name, comment.source)}
              </span>
              <SourceBadge source={comment.source} />
              <time>{formatDateTime(comment.created_at)}</time>
            </div>
            <p className="prose-width mt-1 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">
              {comment.content}
            </p>
          </div>
          {!readOnly && comment.can_delete && (
            <button
              type="button"
              className="quiet-danger-btn shrink-0"
              disabled={deleteComment.isPending}
              onClick={() => setPendingDeleteId(comment.id)}
            >
              删除
            </button>
          )}
        </div>
      ))}
      {deleteComment.isError && <ApiFeedback error={deleteComment.error} />}
      {commentsQuery.data && commentsQuery.data.total > commentsQuery.data.limit && (
        <div className="num-tabular mt-2 flex items-center justify-end gap-2 text-xs text-[var(--text-muted)]">
          <span>
            评论 {offset + 1}–{Math.min(offset + commentsQuery.data.comments.length, commentsQuery.data.total)} /{" "}
            {commentsQuery.data.total}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="上一页评论"
            disabled={offset === 0 || commentsQuery.isFetching}
            onClick={() => setOffset(Math.max(0, offset - commentsQuery.data!.limit))}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="下一页评论"
            disabled={
              offset + commentsQuery.data.limit >= commentsQuery.data.total ||
              commentsQuery.isFetching
            }
            onClick={() => setOffset(offset + commentsQuery.data!.limit)}
          >
            <ArrowRight size={14} />
          </button>
        </div>
      )}
      <ConfirmDialog
        open={pendingDeleteId !== null}
        title="删除这条评论？"
        description="删除后无法恢复。"
        confirmLabel="确认删除"
        loading={deleteComment.isPending}
        onCancel={() => {
          if (!deleteComment.isPending) setPendingDeleteId(null);
        }}
        onConfirm={() => {
          if (pendingDeleteId) deleteComment.mutate(pendingDeleteId);
        }}
      />
    </div>
  );
}
