"""User inbox aggregating assigned tasks and latest unreviewed external reports."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, selectinload

from ..auth import Principal, require_user_principal
from ..database import get_db
from ..models import AgentToken, Report, ReportReview, Task, User, WorkspaceInvitation
from ..schemas import InboxView, TaskView, ensure_utc

router = APIRouter(prefix="/api", tags=["inbox"])


def _latest_unreviewed_reports_subquery(
    workspace_id: UUID,
    user_id: UUID,
    *,
    include_done: bool,
):
    task_filters = [
        Task.workspace_id == workspace_id,
        Task.archived_at.is_(None),
    ]
    if not include_done:
        task_filters.append(Task.status != "done")

    # Rank all reports per active task first so an older external report cannot
    # take rank 1 after a newer report by the current user was posted.
    ranked_reports = (
        select(
            Report.id.label("report_id"),
            Report.task_id.label("task_id"),
            Report.content.label("content"),
            Report.source.label("source"),
            Report.actor_user_id.label("actor_user_id"),
            Report.agent_token_id.label("agent_token_id"),
            Report.created_at.label("updated_at"),
            func.row_number()
            .over(partition_by=Report.task_id, order_by=(Report.created_at.desc(), Report.id.desc()))
            .label("rank"),
        )
        .join(Task, Task.id == Report.task_id)
        .where(*task_filters)
        .subquery()
    )
    filters = (
        ranked_reports.c.rank == 1,
        ranked_reports.c.actor_user_id.is_distinct_from(user_id),
        ~select(ReportReview.id)
        .where(
            ReportReview.report_id == ranked_reports.c.report_id,
            ReportReview.reviewer_user_id == user_id,
        )
        .exists(),
    )
    return ranked_reports, filters


def pending_reviews_count_for_user(
    db: Session,
    workspace_id: UUID,
    user_id: UUID,
    *,
    include_done: bool = False,
) -> int:
    ranked_reports, filters = _latest_unreviewed_reports_subquery(
        workspace_id, user_id, include_done=include_done
    )
    return db.scalar(select(func.count()).select_from(ranked_reports).where(*filters)) or 0


@router.get("/inbox", response_model=InboxView)
def list_inbox(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=1000),
    include_done: bool = Query(default=False),
    kind: Literal["all", "tasks", "reports"] = Query(default="all"),
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    task_filters = [
        Task.workspace_id == principal.workspace_id,
        Task.assignee_user_id == principal.user_id,
        Task.archived_at.is_(None),
    ]
    if not include_done:
        task_filters.append(Task.status != "done")

    tasks_total = db.scalar(select(func.count(Task.id)).where(*task_filters)) or 0
    ranked_reports, report_filter = _latest_unreviewed_reports_subquery(
        principal.workspace_id, principal.user_id, include_done=include_done
    )
    reports_total = db.scalar(select(func.count()).select_from(ranked_reports).where(*report_filter)) or 0
    pending_invitations_count = (
        db.scalar(
            select(func.count(WorkspaceInvitation.id)).where(
                WorkspaceInvitation.invitee_user_id == principal.user_id,
                WorkspaceInvitation.status == "pending",
            )
        )
        or 0
    )

    items: list[dict[str, object]] = []
    if kind in ("all", "tasks"):
        assigned = db.scalars(
            select(Task)
            .options(selectinload(Task.assignee))
            .where(*task_filters)
            .order_by(Task.updated_at.desc(), Task.id.desc())
            .limit(limit + offset)
        ).all()
        for task in assigned:
            items.append({
                "kind": "task",
                "updated_at": ensure_utc(task.updated_at),
                "sort_id": str(task.id),
                "task": TaskView.model_validate(task),
                "report": None,
            })

    if kind in ("all", "reports"):
        report_rows = db.execute(
            select(
                ranked_reports,
                Task.title,
                case(
                    (ranked_reports.c.source == "agent", AgentToken.name),
                    else_=User.email,
                ).label("actor_name"),
            )
            .join(Task, Task.id == ranked_reports.c.task_id)
            .outerjoin(User, User.id == ranked_reports.c.actor_user_id)
            .outerjoin(AgentToken, AgentToken.id == ranked_reports.c.agent_token_id)
            .where(*report_filter)
            .order_by(ranked_reports.c.updated_at.desc(), ranked_reports.c.report_id.desc())
            .limit(limit + offset)
        ).all()
        for report in report_rows:
            items.append({
                "kind": "report_review",
                "updated_at": ensure_utc(report.updated_at),
                "sort_id": str(report.report_id),
                "task_id": report.task_id,
                "task_title": report.title,
                "report": {
                    "id": report.report_id,
                    "task_id": report.task_id,
                    "content": report.content,
                    "source": report.source,
                    "actor_user_id": report.actor_user_id,
                    "actor_name": report.actor_name,
                    "created_at": report.updated_at,
                },
            })

    items.sort(key=lambda item: (item["updated_at"], item["sort_id"]), reverse=True)
    if kind == "tasks":
        total = tasks_total
    elif kind == "reports":
        total = reports_total
    else:
        total = tasks_total + reports_total

    page = items[offset : offset + limit]
    tasks = [item["task"] for item in page if item["kind"] == "task"]
    reports = [
        {
            "report": item["report"],
            "task_id": item["task_id"],
            "task_title": item["task_title"],
        }
        for item in page
        if item["kind"] == "report_review"
    ]
    return {
        "tasks": tasks,
        "reports": reports,
        "total": total,
        "tasks_total": tasks_total,
        "reports_total": reports_total,
        "pending_invitations_count": pending_invitations_count,
        "limit": limit,
        "offset": offset,
    }
