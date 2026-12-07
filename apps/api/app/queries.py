"""Shared database query helpers for tasks, reports, and actor attribution."""
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from .models import Report, Task


def resolve_actor_name(source: str, user_email: str | None, agent_name: str | None) -> str | None:
    return agent_name if source == "agent" else user_email


def task_search_filter(q: str | None):
    if not q or not q.strip():
        return None
    search = q.strip()
    return or_(
        Task.title.icontains(search, autoescape=True),
        Task.description.icontains(search, autoescape=True),
    )


def find_active_task(
    db: Session,
    task_id: UUID,
    workspace_id: UUID,
    *,
    lock: bool = False,
    populate_existing: bool = False,
) -> Task:
    statement = (
        select(Task)
        .options(selectinload(Task.assignee))
        .where(
            Task.id == task_id,
            Task.workspace_id == workspace_id,
            Task.archived_at.is_(None),
        )
    )
    if lock:
        statement = statement.with_for_update()
    if populate_existing:
        statement = statement.execution_options(populate_existing=True)
    task = db.scalar(statement)
    if task is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    return task


def find_archived_task(
    db: Session,
    task_id: UUID,
    workspace_id: UUID,
    *,
    lock: bool = False,
) -> Task:
    statement = (
        select(Task)
        .options(selectinload(Task.assignee))
        .where(
            Task.id == task_id,
            Task.workspace_id == workspace_id,
            Task.archived_at.is_not(None),
        )
    )
    if lock:
        statement = statement.with_for_update()
    task = db.scalar(statement)
    if task is None:
        raise HTTPException(status_code=404, detail="task_not_found")
    return task


def find_report_and_task(db: Session, report_id: UUID, workspace_id: UUID) -> tuple[Report, Task]:
    row = db.execute(
        select(Report, Task)
        .join(Task, Task.id == Report.task_id)
        .where(Report.id == report_id, Task.workspace_id == workspace_id)
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="report_not_found")
    return row[0], row[1]


def lock_active_report(db: Session, report_id: UUID, workspace_id: UUID) -> tuple[Report, Task]:
    task_id = db.scalar(
        select(Report.task_id)
        .join(Task, Report.task_id == Task.id)
        .where(Report.id == report_id, Task.workspace_id == workspace_id)
    )
    if task_id is None:
        raise HTTPException(status_code=404, detail="report_not_found")

    task = db.scalar(
        select(Task)
        .where(Task.id == task_id, Task.workspace_id == workspace_id)
        .with_for_update()
    )
    if task is None:
        raise HTTPException(status_code=404, detail="report_not_found")
    if task.archived_at is not None:
        raise HTTPException(status_code=409, detail="task_archived")

    # Re-read after obtaining the parent lock so history cleanup cannot race a
    # stale report snapshot into a comment or review write.
    report = db.scalar(select(Report).where(Report.id == report_id, Report.task_id == task.id))
    if report is None:
        raise HTTPException(status_code=404, detail="report_not_found")
    return report, task
