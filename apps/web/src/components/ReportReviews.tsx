import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { invalidateReviewMutations, queryKeys } from "../api/queryKeys";
import type { ReportReview, ReviewList, ReviewVerdict } from "../api/types";
import { verdictLabels } from "../lib/format";
import { useWorkspace } from "../workspace";
import { ApiFeedback } from "./ApiFeedback";

export function ReportReviews({
  reportId,
  taskId,
  initialCount = 0,
  readOnly = false,
  defaultExpanded = false,
}: {
  reportId: string;
  taskId?: string;
  initialCount?: number;
  readOnly?: boolean;
  defaultExpanded?: boolean;
}) {
  const { workspace } = useWorkspace();
  const client = useQueryClient();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [score, setScore] = useState("5");
  const [verdict, setVerdict] = useState<ReviewVerdict>("approved");
  const [note, setNote] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (defaultExpanded) setExpanded(true);
  }, [defaultExpanded]);

  const reviews = useQuery({
    queryKey: queryKeys.reportReviews(workspace.id, reportId),
    queryFn: () => api<ReviewList>(`/reports/${reportId}/reviews`),
    enabled: expanded,
  });

  useEffect(() => {
    if (!reviews.data?.my_review) return;
    setScore(String(reviews.data.my_review.score));
    setVerdict(reviews.data.my_review.verdict);
    setNote(reviews.data.my_review.note ?? "");
  }, [reviews.data?.my_review?.updated_at]);

  const save = useMutation({
    mutationFn: () =>
      api<{ review: ReportReview; reviews: ReportReview[] }>(`/reports/${reportId}/review`, {
        method: "PUT",
        body: JSON.stringify({ score: Number(score), verdict, note: note.trim() || null }),
      }),
    onSuccess: async () => {
      setSavedNotice(true);
      await invalidateReviewMutations(client, workspace.id, reportId, taskId);
    },
  });

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => setSavedNotice(false), 2500);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  const toggleLabel = expanded
    ? "收起评审"
    : initialCount > 0
      ? `查看评审与验收（${initialCount}）`
      : "查看评审与验收";

  return (
    <div className="mt-3 border-t border-[#edf1ea] pt-2">
      <button
        type="button"
        className="quiet-link"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        {toggleLabel}
      </button>
      <div hidden={!expanded}>
        {expanded && (
          <div className="mt-2 rounded-xl border border-[#e6ece3] bg-[#f8faf5] p-4">
            <h4 className="text-sm font-semibold">评审与验收</h4>
            {reviews.isError && (
              <ApiFeedback error={reviews.error} onRetry={() => void reviews.refetch()} />
            )}
            {reviews.isPending && (
              <p className="mt-2 text-xs text-[#69776d]">正在加载评审记录…</p>
            )}
            {reviews.data && reviews.data.reviews.length === 0 && (
              <p className="mt-2 text-xs text-[#69776d]">暂无评审记录。</p>
            )}
            {reviews.data?.reviews.map((review) => (
              <div key={review.id} className="mt-3 border-t border-[#e5ece2] pt-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <span>
                      {review.reviewer_email} · {review.score}/5
                    </span>
                    {review.is_self_review && (
                      <span className="rounded-full bg-[#edf1ea] px-2 py-0.5 text-[11px] font-medium text-[#53675a]">
                        自评
                      </span>
                    )}
                  </span>
                  <span
                    className={
                      review.verdict === "approved" ? "text-[#26704b]" : "text-[#9b5b1b]"
                    }
                  >
                    {verdictLabels[review.verdict]}
                  </span>
                </div>
                {review.note && (
                  <p className="mt-1 whitespace-pre-wrap text-[#56655a]">{review.note}</p>
                )}
              </div>
            ))}
            {!readOnly && (
              <form
                className="mt-4 grid gap-2 border-t border-[#e5ece2] pt-4 sm:grid-cols-[110px_1fr]"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!save.isPending) save.mutate();
                }}
              >
                <label className="text-xs font-medium">
                  评分
                  <select
                    className="input mt-1"
                    value={score}
                    onChange={(event) => setScore(event.target.value)}
                  >
                    {[5, 4, 3, 2, 1].map((value) => (
                      <option value={value} key={value}>
                        {value} / 5
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium">
                  验收状态
                  <select
                    className="input mt-1"
                    value={verdict}
                    onChange={(event) => setVerdict(event.target.value as ReviewVerdict)}
                  >
                    <option value="approved">通过</option>
                    <option value="needs_work">需要修改</option>
                  </select>
                </label>
                <label className="text-xs font-medium sm:col-span-2">
                  评语
                  <textarea
                    className="input mt-1 min-h-20 resize-y"
                    maxLength={1000}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    onKeyDown={(event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !save.isPending) {
                        event.preventDefault();
                        save.mutate();
                      }
                    }}
                    placeholder="可选，最多 1000 字（Ctrl/Cmd + Enter 提交）"
                  />
                </label>
                {save.isError && (
                  <div className="sm:col-span-2">
                    <ApiFeedback error={save.error} />
                  </div>
                )}
                {savedNotice && (
                  <p role="status" className="text-xs font-medium text-[#26704b] sm:col-span-2">
                    评审已保存
                  </p>
                )}
                <button
                  className="secondary-btn sm:col-span-2"
                  type="submit"
                  disabled={save.isPending}
                >
                  {reviews.data?.my_review ? "更新我的评审" : "提交评审"}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
