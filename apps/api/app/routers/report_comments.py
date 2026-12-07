"""Workspace-scoped comments on progress reports."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi import status as http_status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import Principal, require_principal, require_user_principal
from ..database import get_db
from ..models import AgentToken, ReportComment, User
from ..queries import find_report_and_task, lock_active_report, resolve_actor_name
from ..schemas import (
    ReportCommentCreate,
    ReportCommentEnvelope,
    ReportCommentList,
    ReportCommentView,
)

router = APIRouter(prefix="/api/reports/{report_id}/comments", tags=["report comments"])


def _can_delete_comment(
    principal: Principal,
    comment_actor_user_id: UUID,
    *,
    is_archived: bool,
) -> bool:
    if is_archived or principal.actor_type != "user":
        return False
    return principal.workspace_role == "owner" or comment_actor_user_id == principal.user_id


def _comment_view(
    comment: ReportComment,
    user_email: str | None,
    agent_name: str | None,
    *,
    can_delete: bool,
) -> ReportCommentView:
    return ReportCommentView(
        id=comment.id,
        report_id=comment.report_id,
        content=comment.content,
        source=comment.source,
        actor_name=resolve_actor_name(comment.source, user_email, agent_name),
        can_delete=can_delete,
        created_at=comment.created_at,
    )


@router.get("", response_model=ReportCommentList)
def list_report_comments(
    report_id: UUID,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    _report, task = find_report_and_task(db, report_id, principal.workspace_id)
    is_archived = task.archived_at is not None

    rows = db.execute(
        select(ReportComment, User.email, AgentToken.name)
        .outerjoin(User, ReportComment.actor_user_id == User.id)
        .outerjoin(AgentToken, ReportComment.agent_token_id == AgentToken.id)
        .where(ReportComment.report_id == report_id)
        .order_by(ReportComment.created_at, ReportComment.id)
        .offset(offset)
        .limit(limit)
    ).all()
    comments = [
        _comment_view(
            comment,
            user_email,
            agent_name,
            can_delete=_can_delete_comment(principal, comment.actor_user_id, is_archived=is_archived),
        )
        for comment, user_email, agent_name in rows
    ]
    total = db.scalar(
        select(func.count(ReportComment.id)).where(ReportComment.report_id == report_id)
    ) or 0
    return {"comments": comments, "total": total, "limit": limit, "offset": offset}


@router.post("", response_model=ReportCommentEnvelope, status_code=http_status.HTTP_201_CREATED)
def create_report_comment(
    report_id: UUID,
    payload: ReportCommentCreate,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    report, _task = lock_active_report(db, report_id, principal.workspace_id)
    comment = ReportComment(
        report_id=report.id,
        content=payload.content,
        source=principal.actor_type,
        actor_user_id=principal.user_id,
        agent_token_id=principal.agent_token_id,
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    return {
        "comment": _comment_view(
            comment,
            principal.email if principal.actor_type == "user" else None,
            principal.agent_token_name if principal.actor_type == "agent" else None,
            can_delete=principal.actor_type == "user",
        )
    }


@router.delete("/{comment_id}", status_code=http_status.HTTP_204_NO_CONTENT)
def delete_report_comment(
    report_id: UUID,
    comment_id: UUID,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_user_principal),
):
    report, _task = lock_active_report(db, report_id, principal.workspace_id)
    comment = db.scalar(
        select(ReportComment).where(
            ReportComment.id == comment_id,
            ReportComment.report_id == report.id,
        )
    )
    if comment is None:
        raise HTTPException(status_code=404, detail="report_comment_not_found")
    if comment.actor_user_id != principal.user_id and principal.workspace_role != "owner":
        raise HTTPException(status_code=403, detail="comment_delete_forbidden")
    db.delete(comment)
    db.commit()
    return Response(status_code=http_status.HTTP_204_NO_CONTENT)
