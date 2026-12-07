"""Human review records for workspace progress reports."""
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import Principal, require_principal, require_user_principal
from ..database import get_db
from ..models import ReportReview, User
from ..queries import find_report_and_task, lock_active_report
from ..schemas import (
    ReportReviewCreate,
    ReportReviewList,
    ReportReviewUpsertResponse,
    ReportReviewView,
)

router = APIRouter(prefix="/api/reports", tags=["report reviews"])


def _review_view(
    review: ReportReview,
    email: str,
    report_actor_user_id: UUID | None,
) -> ReportReviewView:
    is_self = report_actor_user_id is not None and review.reviewer_user_id == report_actor_user_id
    return ReportReviewView(
        id=review.id,
        report_id=review.report_id,
        reviewer_user_id=review.reviewer_user_id,
        reviewer_email=email,
        score=review.score,
        verdict=review.verdict,
        note=review.note,
        is_self_review=is_self,
        created_at=review.created_at,
        updated_at=review.updated_at,
    )


def _reviews(
    db: Session,
    report_id: UUID,
    report_actor_user_id: UUID | None,
) -> list[ReportReviewView]:
    rows = db.execute(
        select(ReportReview, User.email)
        .join(User, User.id == ReportReview.reviewer_user_id)
        .where(ReportReview.report_id == report_id)
        .order_by(ReportReview.updated_at.desc(), ReportReview.id)
    ).all()
    return [_review_view(review, email, report_actor_user_id) for review, email in rows]


@router.get("/{report_id}/reviews", response_model=ReportReviewList)
def list_reviews(
    report_id: UUID,
    principal: Principal = Depends(require_principal),
    db: Session = Depends(get_db),
):
    report, _task = find_report_and_task(db, report_id, principal.workspace_id)
    reviews = _reviews(db, report_id, report.actor_user_id)
    my_review = None
    if principal.actor_type == "user":
        my_review = next(
            (review for review in reviews if review.reviewer_user_id == principal.user_id),
            None,
        )
    return {"reviews": reviews, "my_review": my_review}


@router.put("/{report_id}/review", response_model=ReportReviewUpsertResponse)
def upsert_review(
    report_id: UUID,
    payload: ReportReviewCreate,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    report, _task = lock_active_report(db, report_id, principal.workspace_id)
    review = db.scalar(
        select(ReportReview)
        .where(ReportReview.report_id == report.id, ReportReview.reviewer_user_id == principal.user_id)
        .with_for_update()
    )
    now = datetime.now(UTC)
    if review is None:
        review = ReportReview(
            report_id=report.id,
            reviewer_user_id=principal.user_id,
            score=payload.score,
            verdict=payload.verdict,
            note=payload.note,
            created_at=now,
            updated_at=now,
        )
        db.add(review)
    else:
        review.score = payload.score
        review.verdict = payload.verdict
        review.note = payload.note
        review.updated_at = now
    db.commit()
    db.refresh(review)
    reviews = _reviews(db, report_id, report.actor_user_id)
    return {
        "review": next(item for item in reviews if item.reviewer_user_id == principal.user_id),
        "reviews": reviews,
    }
