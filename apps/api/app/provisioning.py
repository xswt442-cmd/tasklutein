"""Idempotent user and personal workspace provisioning."""
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import AccessIdentity
from .models import User, Workspace, WorkspaceMember


def provision_user_workspace(db: Session, identity: AccessIdentity) -> tuple[User, Workspace]:
    user = db.scalar(
        select(User).where(
            User.access_issuer == identity.issuer,
            User.access_subject == identity.subject,
        )
    )
    if user is None:
        user = User(
            access_issuer=identity.issuer,
            access_subject=identity.subject,
            email=identity.email,
        )
        db.add(user)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            user = db.scalar(
                select(User).where(
                    User.access_issuer == identity.issuer,
                    User.access_subject == identity.subject,
                )
            )
            if user is None:
                raise

    if user.disabled_at is not None:
        db.rollback()
        raise HTTPException(status_code=403, detail="user_disabled")

    workspace = db.scalar(
        select(Workspace).where(Workspace.owner_id == user.id, Workspace.kind == "personal")
    )
    if workspace is None:
        workspace = Workspace(owner_id=user.id, name="Personal workspace", kind="personal")
        db.add(workspace)
        try:
            db.flush()
            db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role="owner"))
            db.flush()
        except IntegrityError as exc:
            db.rollback()
            user = db.scalar(
                select(User).where(
                    User.access_issuer == identity.issuer,
                    User.access_subject == identity.subject,
                )
            )
            if user is None:
                raise
            if user.disabled_at is not None:
                raise HTTPException(status_code=403, detail="user_disabled") from exc
            workspace = db.scalar(
                select(Workspace).where(Workspace.owner_id == user.id, Workspace.kind == "personal")
            )
            if workspace is None:
                raise
    membership = db.get(WorkspaceMember, (workspace.id, user.id))
    if membership is None:
        membership = WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role="owner")
        db.add(membership)

    if user.email != identity.email:
        user.email = identity.email
    db.commit()
    db.refresh(user)
    db.refresh(workspace)
    return user, workspace
