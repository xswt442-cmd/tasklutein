"""Build report response views with verified actor names and comment/review summaries."""
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import AgentToken, Report, ReportComment, ReportReview, User
from .queries import resolve_actor_name
from .schemas import ReportView, ReviewVerdict


def report_view(
    report: Report,
    actor_name: str | None = None,
    *,
    comment_count: int = 0,
    review_count: int = 0,
    latest_verdict: ReviewVerdict | None = None,
) -> ReportView:
    return ReportView.model_validate(report).model_copy(
        update={
            "actor_name": actor_name,
            "comment_count": comment_count,
            "review_count": review_count,
            "latest_verdict": latest_verdict,
        }
    )


def report_page(db: Session, task_id: UUID, *, limit: int, offset: int) -> dict[str, object]:
    rows = db.execute(
        select(Report, User.email, AgentToken.name)
        .outerjoin(User, Report.actor_user_id == User.id)
        .outerjoin(AgentToken, Report.agent_token_id == AgentToken.id)
        .where(Report.task_id == task_id)
        .order_by(Report.created_at.desc(), Report.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()

    report_ids = [report.id for report, _user_email, _agent_name in rows]
    comment_counts: dict[UUID, int] = {}
    review_summaries: dict[UUID, tuple[int, ReviewVerdict]] = {}

    if report_ids:
        comment_rows = db.execute(
            select(ReportComment.report_id, func.count(ReportComment.id))
            .where(ReportComment.report_id.in_(report_ids))
            .group_by(ReportComment.report_id)
        ).all()
        comment_counts = {report_id: count for report_id, count in comment_rows}

        ranked_reviews = (
            select(
                ReportReview.report_id.label("report_id"),
                ReportReview.verdict.label("verdict"),
                func.count(ReportReview.id).over(partition_by=ReportReview.report_id).label("review_count"),
                func.row_number()
                .over(
                    partition_by=ReportReview.report_id,
                    order_by=(ReportReview.updated_at.desc(), ReportReview.id.desc()),
                )
                .label("rank"),
            )
            .where(ReportReview.report_id.in_(report_ids))
            .subquery()
        )
        review_rows = db.execute(
            select(
                ranked_reviews.c.report_id,
                ranked_reviews.c.review_count,
                ranked_reviews.c.verdict,
            ).where(ranked_reviews.c.rank == 1)
        ).all()
        review_summaries = {
            report_id: (review_count, verdict) for report_id, review_count, verdict in review_rows
        }

    reports = []
    for report, user_email, agent_name in rows:
        review_count, latest_verdict = review_summaries.get(report.id, (0, None))
        reports.append(
            report_view(
                report,
                resolve_actor_name(report.source, user_email, agent_name),
                comment_count=comment_counts.get(report.id, 0),
                review_count=review_count,
                latest_verdict=latest_verdict,
            )
        )
    total = db.scalar(select(func.count(Report.id)).where(Report.task_id == task_id)) or 0
    return {"reports": reports, "total": total, "limit": limit, "offset": offset}
