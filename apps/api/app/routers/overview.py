"""Workspace overview metrics."""
from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..activity import activity_page
from ..auth import Principal, require_principal
from ..database import get_db
from ..models import Task, utc_now
from ..schemas import OverviewView, TaskStatus
from .inbox import pending_reviews_count_for_user

router = APIRouter(prefix="/api/overview", tags=["overview"])


@router.get("", response_model=OverviewView)
def get_overview(
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    by_status = {status: 0 for status in TaskStatus.__args__}
    counts = db.execute(
        select(Task.status, func.count(Task.id))
        .where(Task.workspace_id == principal.workspace_id, Task.archived_at.is_(None))
        .group_by(Task.status)
    ).all()
    for status, count in counts:
        by_status[status] = count

    assigned_to_me_count = (
        db.scalar(
            select(func.count(Task.id)).where(
                Task.workspace_id == principal.workspace_id,
                Task.assignee_user_id == principal.user_id,
                Task.archived_at.is_(None),
                Task.status != "done",
            )
        )
        or 0
    )
    archived_count = (
        db.scalar(
            select(func.count(Task.id)).where(
                Task.workspace_id == principal.workspace_id,
                Task.archived_at.is_not(None),
            )
        )
        or 0
    )
    pending_reviews_count = (
        pending_reviews_count_for_user(db, principal.workspace_id, principal.user_id, include_done=False)
        if principal.actor_type == "user"
        else 0
    )
    recent_activities = activity_page(
        db,
        principal.workspace_id,
        limit=5,
        include_total=False,
    )["activities"]

    return {
        "total": sum(by_status.values()),
        "by_status": by_status,
        "assigned_to_me_count": assigned_to_me_count,
        "pending_reviews_count": pending_reviews_count,
        "archived_count": archived_count,
        "recent_activities": recent_activities,
        "generated_at": utc_now(),
    }
