"""Read, restore, and delete archived task snapshots."""
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi import status as http_status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..activity import record_activity
from ..auth import Principal, require_principal, require_workspace_owner
from ..database import get_db
from ..models import Task, WorkspaceMember, utc_now
from ..queries import find_archived_task, task_search_filter
from ..report_views import report_page
from ..schemas import (
    ArchivedTaskEnvelope,
    ArchivedTaskList,
    ArchivedTaskView,
    ReportList,
    TaskEnvelope,
    TaskView,
)

router = APIRouter(prefix="/api/history/tasks", tags=["history"])


@router.get("", response_model=ArchivedTaskList)
def list_archived_tasks(
    q: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    filters = [Task.workspace_id == principal.workspace_id, Task.archived_at.is_not(None)]
    search_clause = task_search_filter(q)
    if search_clause is not None:
        filters.append(search_clause)
    tasks = db.scalars(
        select(Task)
        .options(selectinload(Task.assignee))
        .where(*filters)
        .order_by(Task.archived_at.desc(), Task.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    total = db.scalar(select(func.count(Task.id)).where(*filters)) or 0
    return {"tasks": tasks, "total": total, "limit": limit, "offset": offset}


@router.get("/{task_id}", response_model=ArchivedTaskEnvelope)
def get_archived_task(
    task_id: UUID,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    task = find_archived_task(db, task_id, principal.workspace_id)
    return {"task": ArchivedTaskView.model_validate(task)}


@router.get("/{task_id}/reports", response_model=ReportList)
def list_archived_reports(
    task_id: UUID,
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    task = find_archived_task(db, task_id, principal.workspace_id)
    return report_page(db, task.id, limit=limit, offset=offset)


@router.post("/{task_id}/restore", response_model=TaskEnvelope)
def restore_archived_task(
    task_id: UUID,
    request: Request,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_workspace_owner),
):
    assignee_hint = db.scalar(
        select(Task.assignee_user_id).where(
            Task.id == task_id,
            Task.workspace_id == principal.workspace_id,
            Task.archived_at.is_not(None),
        )
    )
    if assignee_hint is not None:
        # Lock WorkspaceMember before Task to match _remove_workspace_member's lock order.
        db.scalar(
            select(WorkspaceMember.user_id)
            .where(
                WorkspaceMember.workspace_id == principal.workspace_id,
                WorkspaceMember.user_id == assignee_hint,
            )
            .with_for_update()
        )
    task = find_archived_task(db, task_id, principal.workspace_id, lock=True)
    if task.assignee_user_id is not None:
        still_member = db.scalar(
            select(WorkspaceMember.user_id)
            .where(
                WorkspaceMember.workspace_id == principal.workspace_id,
                WorkspaceMember.user_id == task.assignee_user_id,
            )
            .with_for_update()
        )
        if still_member is None:
            task.assignee_user_id = None
    task.archived_at = None
    task.version += 1
    task.updated_at = utc_now()
    record_activity(db, request, principal, task, "task.updated", {"restored": True})
    db.commit()
    db.refresh(task)
    return {"task": TaskView.model_validate(task)}


@router.delete("/{task_id}", status_code=http_status.HTTP_204_NO_CONTENT)
def delete_archived_task(
    task_id: UUID,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_workspace_owner),
):
    task = db.scalar(
        select(Task)
        .where(Task.id == task_id, Task.workspace_id == principal.workspace_id)
        .with_for_update()
    )
    if task is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    if task.archived_at is None:
        raise HTTPException(status_code=409, detail="task_not_archived")
    db.delete(task)
    db.commit()
    return Response(status_code=http_status.HTTP_204_NO_CONTENT)
