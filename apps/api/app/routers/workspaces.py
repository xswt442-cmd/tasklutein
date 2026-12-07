"""Workspace selection, rename, membership, and leave/removal operations."""
from dataclasses import replace
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..activity import record_activity
from ..auth import Principal, require_principal, require_user_principal
from ..database import get_db
from ..models import AgentToken, Task, User, Workspace, WorkspaceMember
from ..schemas import (
    WorkspaceCreate,
    WorkspaceEnvelope,
    WorkspaceList,
    WorkspaceMemberList,
    WorkspaceUpdate,
)

router = APIRouter(prefix="/api", tags=["workspaces"])


def require_membership(db: Session, workspace_id: UUID, user_id: UUID) -> WorkspaceMember:
    membership = db.get(WorkspaceMember, (workspace_id, user_id))
    if membership is None:
        raise HTTPException(status_code=404, detail="workspace_not_found")
    return membership


def require_team_workspace(db: Session, workspace_id: UUID) -> Workspace:
    workspace = db.get(Workspace, workspace_id)
    if workspace is None or workspace.kind != "team":
        raise HTTPException(status_code=404, detail="workspace_not_found")
    return workspace


def require_team_owner(db: Session, workspace_id: UUID, user_id: UUID) -> Workspace:
    membership = require_membership(db, workspace_id, user_id)
    workspace = require_team_workspace(db, workspace_id)
    if membership.role != "owner":
        raise HTTPException(status_code=403, detail="workspace_owner_required")
    return workspace


def _remove_workspace_member(
    db: Session,
    request: Request,
    principal: Principal,
    workspace_id: UUID,
    target_user_id: UUID,
    *,
    actor_role: str,
) -> None:
    member = db.scalar(
        select(WorkspaceMember)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == target_user_id,
        )
        .with_for_update()
    )
    if member is None or member.role != "member":
        raise HTTPException(status_code=404, detail="workspace_member_not_found")

    tasks = db.scalars(
        select(Task)
        .where(
            Task.workspace_id == workspace_id,
            Task.assignee_user_id == target_user_id,
            Task.archived_at.is_(None),
        )
        .order_by(Task.id)
        .with_for_update()
    ).all()
    now = datetime.now(UTC)
    activity_principal = replace(principal, workspace_id=workspace_id, workspace_role=actor_role)
    for task in tasks:
        task.assignee_user_id = None
        task.version += 1
        task.updated_at = now
        record_activity(
            db,
            request,
            activity_principal,
            task,
            "task.updated",
            {"changed_fields": ["assignee_user_id"]},
        )

    # Hard-delete team Agent keys created by the departing member so re-inviting never revives old keys.
    db.execute(
        delete(AgentToken).where(
            AgentToken.workspace_id == workspace_id,
            AgentToken.created_by == target_user_id,
        )
    )
    db.delete(member)
    db.commit()


@router.get("/workspaces", response_model=WorkspaceList)
def list_workspaces(
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == principal.user_id)
        .order_by(Workspace.kind, Workspace.name, Workspace.id)
    ).all()
    return {
        "workspaces": [
            {
                "id": workspace.id,
                "name": workspace.name,
                "kind": workspace.kind,
                "role": role,
            }
            for workspace, role in rows
        ],
        "current_workspace_id": principal.workspace_id,
    }


@router.post("/workspaces", response_model=WorkspaceEnvelope, status_code=201)
def create_workspace(
    payload: WorkspaceCreate,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    workspace = Workspace(owner_id=principal.user_id, name=payload.name, kind="team")
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=principal.user_id, role="owner"))
    db.commit()
    db.refresh(workspace)
    return {
        "workspace": {
            "id": workspace.id,
            "name": workspace.name,
            "kind": workspace.kind,
            "role": "owner",
        }
    }


@router.patch("/workspaces/{workspace_id}", response_model=WorkspaceEnvelope)
def update_workspace(
    workspace_id: UUID,
    payload: WorkspaceUpdate,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    workspace = require_team_owner(db, workspace_id, principal.user_id)
    workspace.name = payload.name
    db.commit()
    db.refresh(workspace)
    return {
        "workspace": {
            "id": workspace.id,
            "name": workspace.name,
            "kind": workspace.kind,
            "role": "owner",
        }
    }


@router.get("/workspaces/{workspace_id}/members", response_model=WorkspaceMemberList)
def list_members(
    workspace_id: UUID,
    principal: Principal = Depends(require_principal),
    db: Session = Depends(get_db),
):
    if principal.actor_type == "agent":
        if workspace_id != principal.workspace_id:
            raise HTTPException(status_code=404, detail="workspace_not_found")
    else:
        require_membership(db, workspace_id, principal.user_id)
    workspace = db.get(Workspace, workspace_id)
    if workspace is None:
        raise HTTPException(status_code=404, detail="workspace_not_found")
    rows = db.execute(
        select(WorkspaceMember, User.email)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id)
        .order_by(WorkspaceMember.role, User.email, User.id)
    ).all()
    return {
        "members": [
            {
                "user_id": member.user_id,
                "email": email,
                "role": member.role,
                "joined_at": member.joined_at,
            }
            for member, email in rows
        ]
    }


@router.post("/workspaces/{workspace_id}/leave", status_code=204)
def leave_workspace(
    workspace_id: UUID,
    request: Request,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    membership = require_membership(db, workspace_id, principal.user_id)
    require_team_workspace(db, workspace_id)
    if membership.role == "owner":
        raise HTTPException(status_code=409, detail="workspace_owner_cannot_leave")
    _remove_workspace_member(
        db,
        request,
        principal,
        workspace_id,
        principal.user_id,
        actor_role="member",
    )
    return Response(status_code=204)


@router.delete("/workspaces/{workspace_id}/members/{user_id}", status_code=204)
def remove_member(
    workspace_id: UUID,
    user_id: UUID,
    request: Request,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    require_team_owner(db, workspace_id, principal.user_id)
    if user_id == principal.user_id:
        raise HTTPException(status_code=409, detail="workspace_owner_cannot_leave")
    _remove_workspace_member(
        db,
        request,
        principal,
        workspace_id,
        user_id,
        actor_role="owner",
    )
    return Response(status_code=204)
