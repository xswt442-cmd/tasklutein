"""Per-user Agent keys and the MCP identity endpoint."""
import secrets
from datetime import UTC, datetime
from hashlib import sha256
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import Principal, require_agent_principal, require_user_principal
from ..database import get_db
from ..models import AgentToken, User, Workspace, WorkspaceMember
from ..schemas import (
    AgentTokenCreate,
    AgentTokenCreateResponse,
    AgentTokenEnvelope,
    AgentTokenList,
    AgentTokenUpdate,
    AgentTokenView,
    AgentWhoamiView,
    ensure_utc,
)

router = APIRouter(prefix="/api", tags=["agent credentials"])
DISPLAY_PREFIX_LENGTH = len("tlu_") + 3


def token_view(token: AgentToken, created_by_email: str | None) -> AgentTokenView:
    now = datetime.now(UTC)
    is_expired = token.expires_at is not None and ensure_utc(token.expires_at) <= now
    return AgentTokenView(
        id=token.id,
        name=token.name,
        prefix=token.prefix[:DISPLAY_PREFIX_LENGTH],
        created_by_user_id=token.created_by,
        created_by_email=created_by_email,
        is_expired=is_expired,
        created_at=token.created_at,
        expires_at=token.expires_at,
        revoked_at=token.revoked_at,
    )


@router.get("/agent-tokens", response_model=AgentTokenList)
def list_agent_tokens(
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    filters = [AgentToken.workspace_id == principal.workspace_id]
    if principal.workspace_role != "owner":
        filters.append(AgentToken.created_by == principal.user_id)
    rows = db.execute(
        select(AgentToken, User.email)
        .outerjoin(User, User.id == AgentToken.created_by)
        .where(*filters)
        .order_by(AgentToken.created_at.desc(), AgentToken.id.desc())
    ).all()
    return {"tokens": [token_view(token, email) for token, email in rows]}


@router.post("/agent-tokens", response_model=AgentTokenCreateResponse, status_code=201)
def create_agent_token(
    payload: AgentTokenCreate,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    member = db.scalar(
        select(WorkspaceMember)
        .where(
            WorkspaceMember.workspace_id == principal.workspace_id,
            WorkspaceMember.user_id == principal.user_id,
        )
        .with_for_update()
    )
    if member is None:
        raise HTTPException(status_code=403, detail="workspace_access_denied")
    secret = "tlu_" + secrets.token_urlsafe(32)
    token = AgentToken(
        workspace_id=principal.workspace_id,
        created_by=principal.user_id,
        name=payload.name,
        token_hash=sha256(secret.encode("utf-8")).hexdigest(),
        prefix=secret[:DISPLAY_PREFIX_LENGTH],
        expires_at=payload.expires_at,
    )
    db.add(token)
    db.commit()
    db.refresh(token)
    return {"token": token_view(token, principal.email), "secret": secret}


@router.patch("/agent-tokens/{token_id}", response_model=AgentTokenEnvelope)
def update_agent_token(
    token_id: UUID,
    payload: AgentTokenUpdate,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    token = db.scalar(
        select(AgentToken)
        .where(
            AgentToken.id == token_id,
            AgentToken.workspace_id == principal.workspace_id,
        )
        .with_for_update()
    )
    if token is None:
        raise HTTPException(status_code=404, detail="agent_token_not_found")
    if token.created_by != principal.user_id and principal.workspace_role != "owner":
        raise HTTPException(status_code=403, detail="agent_token_forbidden")
    if token.revoked_at is not None:
        raise HTTPException(status_code=409, detail="agent_token_revoked")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(token, field, value)
    db.commit()
    db.refresh(token)
    creator = db.get(User, token.created_by)
    return {"token": token_view(token, creator.email if creator else None)}


@router.delete("/agent-tokens/{token_id}", status_code=204)
def delete_agent_token(
    token_id: UUID,
    principal: Principal = Depends(require_user_principal),
    db: Session = Depends(get_db),
):
    token = db.scalar(
        select(AgentToken).where(
            AgentToken.id == token_id,
            AgentToken.workspace_id == principal.workspace_id,
        )
    )
    if token is None:
        raise HTTPException(status_code=404, detail="agent_token_not_found")
    if token.created_by != principal.user_id and principal.workspace_role != "owner":
        raise HTTPException(status_code=403, detail="agent_token_forbidden")
    db.delete(token)
    db.commit()
    return Response(status_code=204)


@router.get("/agent/whoami", response_model=AgentWhoamiView)
def agent_whoami(
    principal: Principal = Depends(require_agent_principal),
    db: Session = Depends(get_db),
):
    workspace = db.get(Workspace, principal.workspace_id)
    if workspace is None:
        raise HTTPException(status_code=401, detail="unauthorized")
    return {
        "user_id": principal.user_id,
        "workspace_id": principal.workspace_id,
        "workspace_name": workspace.name,
        "workspace_kind": workspace.kind,
        "workspace_role": principal.workspace_role,
        "agent_token_id": principal.agent_token_id,
        "agent_token_name": principal.agent_token_name,
    }
