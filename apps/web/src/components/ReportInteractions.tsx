import { MessageSquare, ClipboardCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { ReportCommentPanel } from "./ReportComments";
import { ReportReviewPanel } from "./ReportReviews";

export function ReportInteractions({
  reportId,
  taskId,
  commentCount = 0,
  reviewCount = 0,
  readOnly = false,
  defaultReviewExpanded = false,
}: {
  reportId: string;
  taskId: string;
  commentCount?: number;
  reviewCount?: number;
  readOnly?: boolean;
  defaultReviewExpanded?: boolean;
}) {
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsMounted, setCommentsMounted] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(defaultReviewExpanded);
  const [reviewsMounted, setReviewsMounted] = useState(defaultReviewExpanded);

  useEffect(() => {
    if (defaultReviewExpanded) {
      setReviewsOpen(true);
      setReviewsMounted(true);
    }
  }, [defaultReviewExpanded]);

  const commentLabel = commentsOpen
    ? "收起评论"
    : commentCount > 0
      ? `查看评论（${commentCount}）`
      : "查看评论";

  const reviewLabel = reviewsOpen
    ? "收起评审"
    : reviewCount > 0
      ? `查看评审与验收（${reviewCount}）`
      : "查看评审与验收";

  return (
    <div className="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="compact-btn"
          aria-expanded={commentsOpen}
          aria-controls={`report-comments-${reportId}`}
          onClick={() => {
            setCommentsMounted(true);
            setCommentsOpen((open) => !open);
          }}
        >
          <MessageSquare size={13} aria-hidden="true" />
          {commentLabel}
        </button>
        <button
          type="button"
          className="compact-btn"
          aria-expanded={reviewsOpen}
          aria-controls={`report-reviews-${reportId}`}
          onClick={() => {
            setReviewsMounted(true);
            setReviewsOpen((open) => !open);
          }}
        >
          <ClipboardCheck size={13} aria-hidden="true" />
          {reviewLabel}
        </button>
      </div>

      <div id={`report-comments-${reportId}`} hidden={!commentsOpen}>
        {commentsMounted && (
          <div className="mt-3">
            <ReportCommentPanel reportId={reportId} taskId={taskId} readOnly={readOnly} />
          </div>
        )}
      </div>

      <div id={`report-reviews-${reportId}`} hidden={!reviewsOpen}>
        {reviewsMounted && (
          <div className="mt-3">
            <ReportReviewPanel reportId={reportId} taskId={taskId} readOnly={readOnly} />
          </div>
        )}
      </div>
    </div>
  );
}
