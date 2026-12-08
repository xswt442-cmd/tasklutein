"""Task CRUD endpoints."""
from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi import status as http_status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..activity import record_activity
from ..auth import Principal, require_principal, require_workspace_owner
from ..database import get_db
from ..models import Task, WorkspaceMember, utc_now
from ..queries import find_active_task, task_search_filter
from ..schemas import (
    TaskCreate,
    TaskEnvelope,
    TaskList,
    TaskSort,
    TaskStatus,
    TaskUpdate,
    TaskView,
)

router = APIRouter(prefix="/api/tasks", tags=["tasks"])


def _require_member_for_assignment(db: Session, workspace_id: UUID, user_id: UUID) -> None:
    member = db.scalar(
        select(WorkspaceMember)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
        .with_for_update(read=True)
    )
    if member is None:
        raise HTTPException(status_code=404, detail="workspace_member_not_found")


@router.get("", response_model=TaskList)
def list_tasks(
    status: TaskStatus | None = None,
    q: str | None = Query(default=None, max_length=200),
    sort: TaskSort = "updated_desc",
    assignee: str | None = Query(default=None, max_length=36),
    limit: int | None = Query(default=None, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    effective_limit = limit if limit is not None else 200
    filters = [Task.workspace_id == principal.workspace_id, Task.archived_at.is_(None)]
    if status is not None:
        filters.append(Task.status == status)
    if assignee == "me":
        filters.append(Task.assignee_user_id == principal.user_id)
    elif assignee == "unassigned":
        filters.append(Task.assignee_user_id.is_(None))
    elif assignee is not None:
        try:
            assignee_id = UUID(assignee)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="invalid_assignee_filter") from exc
        if db.get(WorkspaceMember, (principal.workspace_id, assignee_id)) is None:
            return {"tasks": [], "total": 0, "limit": effective_limit, "offset": offset}
        filters.append(Task.assignee_user_id == assignee_id)
    search_clause = task_search_filter(q)
    if search_clause is not None:
        filters.append(search_clause)
    order = Task.updated_at.desc() if sort == "updated_desc" else Task.created_at.desc()
    tasks = db.scalars(
        select(Task)
        .options(selectinload(Task.assignee))
        .where(*filters)
        .order_by(order, Task.id.desc())
        .offset(offset)
        .limit(effective_limit)
    ).all()
    total = db.scalar(select(func.count(Task.id)).where(*filters)) or 0
    return {"tasks": tasks, "total": total, "limit": effective_limit, "offset": offset}


@router.post("", response_model=TaskEnvelope, status_code=http_status.HTTP_201_CREATED)
def create_task(
    payload: TaskCreate,
    request: Request,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    if payload.assignee_user_id is not None:
        _require_member_for_assignment(db, principal.workspace_id, payload.assignee_user_id)
    task = Task(**payload.model_dump(), workspace_id=principal.workspace_id)
    db.add(task)
    db.flush()
    changed_fields = ["title", "description", "status"]
    if task.assignee_user_id is not None:
        changed_fields.append("assignee_user_id")
    record_activity(
        db,
        request,
        principal,
        task,
        "task.created",
        {"changed_fields": changed_fields, "status_after": task.status},
    )
    db.commit()
    db.refresh(task)
    task = find_active_task(db, task.id, principal.workspace_id)
    return {"task": TaskView.model_validate(task)}


@router.get("/{task_id}", response_model=TaskEnvelope)
def get_task(
    task_id: UUID,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    return {"task": TaskView.model_validate(find_active_task(db, task_id, principal.workspace_id))}


@router.patch("/{task_id}", response_model=TaskEnvelope)
def update_task(
    task_id: UUID,
    payload: TaskUpdate,
    request: Request,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_principal),
):
    requested = payload.model_dump(exclude_unset=True)
    expected_version = requested.pop("expected_version", None)
    if expected_version is None:
        raise HTTPException(status_code=428, detail="expected_version_required")

    preview_task = find_active_task(db, task_id, principal.workspace_id, lock=False)
    if expected_version != preview_task.version:
        latest_task = TaskView.model_validate(preview_task).model_dump(mode="json")
        raise HTTPException(
            status_code=409,
            detail={"code": "task_version_conflict", "latest_task": latest_task},
        )

    if "assignee_user_id" in requested and requested["assignee_user_id"] is not None:
        _require_member_for_assignment(db, principal.workspace_id, requested["assignee_user_id"])

    task = find_active_task(db, task_id, principal.workspace_id, lock=True, populate_existing=True)
    if expected_version != task.version:
        latest_task = TaskView.model_validate(task).model_dump(mode="json")
        raise HTTPException(
            status_code=409,
            detail={"code": "task_version_conflict", "latest_task": latest_task},
        )
    changed_fields = [
        field for field in ("title", "description", "status", "assignee_user_id")
        if field in requested and getattr(task, field) != requested[field]
    ]
    if not changed_fields:
        return {"task": TaskView.model_validate(task)}

    status_before = task.status
    for field in changed_fields:
        setattr(task, field, requested[field])
    task.updated_at = datetime.now(UTC)
    task.version += 1
    if task.status != status_before:
        event_type = "task.status_changed"
        summary = {
            "changed_fields": changed_fields,
            "status_before": status_before,
            "status_after": task.status,
        }
    else:
        event_type = "task.updated"
        summary = {"changed_fields": changed_fields}
    record_activity(db, request, principal, task, event_type, summary)
    db.commit()
    task = db.scalar(
        select(Task)
        .options(selectinload(Task.assignee))
        .where(Task.id == task.id, Task.workspace_id == principal.workspace_id)
        .execution_options(populate_existing=True)
    )
    return {"task": TaskView.model_validate(task)}


@router.delete("/{task_id}", status_code=http_status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: UUID,
    request: Request,
    history: Literal["keep", "delete"] = Query(default="delete"),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_workspace_owner),
):
    task = find_active_task(db, task_id, principal.workspace_id, lock=True)
    if history == "keep":
        task.archived_at = utc_now()
        record_activity(db, request, principal, task, "task.deleted", {"status": task.status})
    else:
        db.delete(task)
    db.commit()
    return Response(status_code=http_status.HTTP_204_NO_CONTENT)
