"""Team workspace invitation listing, creation, withdrawal, and response flows."""
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from ..auth import Principal, require_user_principal
from ..database import get_db
from ..models import User, Workspace, WorkspaceInvitation, WorkspaceMember
from ..schemas import (
    WorkspaceInvitationCreate,
    WorkspaceInvitationEnvelope,
    WorkspaceInvitationList,
    WorkspaceInvitationView,
)
from .workspaces import require_team_owner, require_team_workspace

router = APIRouter(prefix="/api", tags=["invitations"])


def _invitation_rows_query():
    invitee_user = aliased(User)
    inviter_user = aliased(User)
    return (
        select(
            WorkspaceInvitation,
            Workspace.name,
            invitee_user.email,
            inviter_user.email,
        )
        .join(Workspace, Workspace.id == WorkspaceInvitation.workspace_id)
        .join(invitee_user, invitee_user.id == WorkspaceInvitation.invitee_user_id)
        .join(inviter_user, inviter_user.id == WorkspaceInvitation.invited_by_user_id)
    )


def _to_invitation_view(
    invitation: WorkspaceInvitation,
    workspace_name: str,
    invitee_email: str,
    invited_by_email: str,
) -> WorkspaceInvitationView:
    return WorkspaceInvitationView(
        id=invitation.id,
        workspace_id=invitation.workspace_id,
        workspace_name=workspace_name,
        invitee_user_id=invitation.invitee_user_id,
        invitee_email=invitee_email,
        invited_by_email=invited_by_email,
        status=invitation.status,
        created_at=invitation.created_at,
        responded_at=invitation.responded_at,
    )


def _fetch_invitation_view(db: Session, invitation_id: UUID) -> WorkspaceInvitationView:
    row = db.execute(
        _invitation_rows_query().where(WorkspaceInvitation.id == invitation_id)
    ).one()
    return _to_invitation_view(*row)


@router.get("/workspaces/{workspace_id}/invitations", response_model=WorkspaceInvitationList)
def list_workspace_invitations(
    workspace_id: UUID,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    require_team_owner(db, workspace_id, principal.user_id)
    rows = db.execute(
        _invitation_rows_query()
        .where(WorkspaceInvitation.workspace_id == workspace_id)
        .order_by(WorkspaceInvitation.created_at.desc(), WorkspaceInvitation.id.desc())
    ).all()
    return {"invitations": [_to_invitation_view(*row) for row in rows]}


@router.post(
    "/workspaces/{workspace_id}/invitations",
    response_model=WorkspaceInvitationEnvelope,
    status_code=201,
)
def create_invitation(
    workspace_id: UUID,
    payload: WorkspaceInvitationCreate,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    require_team_owner(db, workspace_id, principal.user_id)
    invitee = db.scalar(
        select(User).where(func.lower(User.email) == payload.email, User.disabled_at.is_(None))
    )
    if invitee is None:
        raise HTTPException(status_code=404, detail="registered_user_not_found")
    if invitee.id == principal.user_id or db.get(WorkspaceMember, (workspace_id, invitee.id)) is not None:
        raise HTTPException(status_code=409, detail="user_already_member")
    invitation = WorkspaceInvitation(
        workspace_id=workspace_id,
        invitee_user_id=invitee.id,
        invited_by_user_id=principal.user_id,
    )
    db.add(invitation)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="invitation_already_pending") from exc
    return {"invitation": _fetch_invitation_view(db, invitation.id)}


@router.delete("/workspaces/{workspace_id}/invitations/{invitation_id}", status_code=204)
def withdraw_invitation(
    workspace_id: UUID,
    invitation_id: UUID,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    require_team_owner(db, workspace_id, principal.user_id)
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .where(
            WorkspaceInvitation.id == invitation_id,
            WorkspaceInvitation.workspace_id == workspace_id,
            WorkspaceInvitation.status == "pending",
        )
        .with_for_update()
    )
    if invitation is None:
        raise HTTPException(status_code=404, detail="invitation_not_found")
    db.delete(invitation)
    db.commit()
    return Response(status_code=204)


@router.get("/invitations", response_model=WorkspaceInvitationList)
def list_my_invitations(
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        _invitation_rows_query()
        .where(WorkspaceInvitation.invitee_user_id == principal.user_id)
        .order_by(WorkspaceInvitation.created_at.desc(), WorkspaceInvitation.id.desc())
    ).all()
    return {"invitations": [_to_invitation_view(*row) for row in rows]}


def _respond_to_invitation(
    invitation_id: UUID,
    status: str,
    principal: Principal,
    db: Session,
) -> dict[str, object]:
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .where(
            WorkspaceInvitation.id == invitation_id,
            WorkspaceInvitation.invitee_user_id == principal.user_id,
            WorkspaceInvitation.status == "pending",
        )
        .with_for_update()
    )
    if invitation is None:
        raise HTTPException(status_code=404, detail="invitation_not_found")
    if status == "accepted":
        if db.get(WorkspaceMember, (invitation.workspace_id, principal.user_id)) is not None:
            raise HTTPException(status_code=409, detail="user_already_member")
        require_team_workspace(db, invitation.workspace_id)
        db.add(WorkspaceMember(workspace_id=invitation.workspace_id, user_id=principal.user_id, role="member"))
    invitation.status = status
    invitation.responded_at = datetime.now(UTC)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="user_already_member") from exc
    return {"invitation": _fetch_invitation_view(db, invitation.id)}


@router.post("/invitations/{invitation_id}/accept", response_model=WorkspaceInvitationEnvelope)
def accept_invitation(
    invitation_id: UUID,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    return _respond_to_invitation(invitation_id, "accepted", principal, db)


@router.post("/invitations/{invitation_id}/decline", response_model=WorkspaceInvitationEnvelope)
def decline_invitation(
    invitation_id: UUID,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    return _respond_to_invitation(invitation_id, "declined", principal, db)
