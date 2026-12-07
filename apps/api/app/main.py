"""ASGI application. API services run on the host."""
import os

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from .auth import Principal, require_principal
from .database import get_db
from .errors import logger, register_exception_handlers  # noqa: F401
from .middleware import GatewayMiddleware
from .routers.activities import router as activity_router
from .routers.agent_tokens import router as agent_token_router
from .routers.history import router as history_router
from .routers.inbox import router as inbox_router
from .routers.invitations import router as invitation_router
from .routers.overview import router as overview_router
from .routers.report_comments import router as report_comment_router
from .routers.reports import router as report_router
from .routers.reviews import router as report_review_router
from .routers.session import router as session_router
from .routers.tasks import router as task_router
from .routers.workspaces import router as workspace_router
from .schemas import HealthView, ReadyView

app = FastAPI(
    title="Tasklutein API",
    description="Task and progress report API for people and MCP agents.",
    version="0.1.0",
)

origins = [
    origin.strip()
    for origin in os.getenv("WEB_ORIGINS", "http://localhost:5173").split(",")
    if origin.strip()
]
# Register GatewayMiddleware before CORSMiddleware so CORSMiddleware runs outermost
# and answers OPTIONS preflight requests without requiring gateway headers.
app.add_middleware(GatewayMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Tasklutein-Workspace-ID"],
)
register_exception_handlers(app)


@app.get("/api/health", tags=["health"], response_model=HealthView)
def health():
    return {"status": "ok", "service": "tasklutein"}


@app.get("/api/ready", tags=["health"], response_model=ReadyView)
def ready(
    _principal: Principal = Depends(require_principal),
    db: Session = Depends(get_db),
):
    try:
        db.execute(text("SELECT 1"))
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(status_code=503, detail="database_unavailable") from exc
    return {"status": "ready"}


app.include_router(session_router)
app.include_router(workspace_router)
app.include_router(invitation_router)
app.include_router(agent_token_router)
app.include_router(activity_router)
app.include_router(history_router)
app.include_router(task_router)
app.include_router(report_router)
app.include_router(report_comment_router)
app.include_router(report_review_router)
app.include_router(inbox_router)
app.include_router(overview_router)
