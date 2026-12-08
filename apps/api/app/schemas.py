"""HTTP request and response contracts."""
import re
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    field_validator,
    model_validator,
)

EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

TaskStatus = Literal["todo", "in_progress", "done"]
TaskSort = Literal["updated_desc", "created_desc"]
ReviewVerdict = Literal["approved", "needs_work"]
WorkspaceKind = Literal["personal", "team"]
WorkspaceRole = Literal["owner", "member"]
InvitationStatus = Literal["pending", "accepted", "declined"]
ActivityEventType = Literal[
    "task.created",
    "task.updated",
    "task.status_changed",
    "task.deleted",
    "report.created",
]
ActivityActorType = Literal["user", "agent"]


def ensure_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _serialize_utc_datetime(value: datetime) -> str:
    return ensure_utc(value).isoformat().replace("+00:00", "Z")


UtcDatetime = Annotated[
    datetime,
    PlainSerializer(_serialize_utc_datetime, return_type=str, when_used="json"),
]


def _strip_non_empty(value: str, field_name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be blank")
    return cleaned


def _validate_future_utc(expires_at: datetime | None) -> datetime | None:
    if expires_at is None:
        return None
    if expires_at.tzinfo is None or expires_at.utcoffset() is None:
        raise ValueError("expires_at must include a timezone")
    if expires_at <= datetime.now(UTC):
        raise ValueError("expires_at must be in the future")
    return expires_at.astimezone(UTC)


class HealthView(BaseModel):
    status: str
    service: str


class ReadyView(BaseModel):
    status: str


class SessionUserView(BaseModel):
    id: UUID
    email: str
    created_at: UtcDatetime


class SessionWorkspaceView(BaseModel):
    id: UUID
    name: str
    kind: WorkspaceKind
    role: WorkspaceRole
    created_at: UtcDatetime


class SessionView(BaseModel):
    user: SessionUserView
    workspace: SessionWorkspaceView


class WorkspaceCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str) -> str:
        return _strip_non_empty(name, "name")


class WorkspaceUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str) -> str:
        return _strip_non_empty(name, "name")


class WorkspaceSummaryView(BaseModel):
    id: UUID
    name: str
    kind: WorkspaceKind
    role: WorkspaceRole


class WorkspaceList(BaseModel):
    workspaces: list[WorkspaceSummaryView]
    current_workspace_id: UUID


class WorkspaceEnvelope(BaseModel):
    workspace: WorkspaceSummaryView


class WorkspaceMemberView(BaseModel):
    user_id: UUID
    email: str
    role: WorkspaceRole
    joined_at: UtcDatetime


class WorkspaceMemberList(BaseModel):
    members: list[WorkspaceMemberView]


class WorkspaceInvitationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=320)

    @field_validator("email")
    @classmethod
    def clean_email(cls, email: str) -> str:
        email = email.strip().lower()
        if not EMAIL_PATTERN.fullmatch(email):
            raise ValueError("email must be valid")
        return email


class WorkspaceInvitationView(BaseModel):
    id: UUID
    workspace_id: UUID
    workspace_name: str
    invitee_user_id: UUID
    invitee_email: str
    invited_by_email: str
    status: InvitationStatus
    created_at: UtcDatetime
    responded_at: UtcDatetime | None = None


class WorkspaceInvitationList(BaseModel):
    invitations: list[WorkspaceInvitationView]


class WorkspaceInvitationEnvelope(BaseModel):
    invitation: WorkspaceInvitationView


class TaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=4000)
    status: TaskStatus = "todo"
    assignee_user_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, title: str) -> str:
        return _strip_non_empty(title, "title")


class TaskUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=4000)
    status: TaskStatus | None = None
    assignee_user_id: UUID | None = None
    expected_version: int | None = Field(default=None, ge=1)

    @field_validator("title")
    @classmethod
    def clean_title(cls, title: str | None) -> str | None:
        if title is None:
            return None
        return _strip_non_empty(title, "title")

    @model_validator(mode="after")
    def at_least_one_field(self):
        changes = self.model_fields_set - {"expected_version"}
        if self.expected_version is not None and not changes:
            raise ValueError("supply at least one field to update")
        null_fields = [
            name for name in sorted(changes - {"assignee_user_id"}) if getattr(self, name) is None
        ]
        if null_fields:
            raise ValueError(f"{', '.join(null_fields)} must not be null")
        return self


class TaskView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    title: str
    description: str
    status: TaskStatus
    assignee_user_id: UUID | None = None
    assignee_name: str | None = None
    version: int
    created_at: UtcDatetime
    updated_at: UtcDatetime


class TaskEnvelope(BaseModel):
    task: TaskView


class TaskList(BaseModel):
    tasks: list[TaskView]
    total: int
    limit: int
    offset: int


class ArchivedTaskView(TaskView):
    archived_at: UtcDatetime


class ArchivedTaskEnvelope(BaseModel):
    task: ArchivedTaskView


class ArchivedTaskList(BaseModel):
    tasks: list[ArchivedTaskView]
    total: int
    limit: int
    offset: int


class ReportCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=8000)

    @field_validator("content")
    @classmethod
    def clean_content(cls, content: str) -> str:
        return _strip_non_empty(content, "content")


class ReportView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    task_id: UUID
    content: str
    source: Literal["user", "agent"]
    actor_name: str | None = None
    comment_count: int = 0
    review_count: int = 0
    latest_verdict: ReviewVerdict | None = None
    created_at: UtcDatetime


class ReportEnvelope(BaseModel):
    report: ReportView


class ReportList(BaseModel):
    reports: list[ReportView]
    total: int
    limit: int
    offset: int


class ReportCommentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=2000)

    @field_validator("content")
    @classmethod
    def clean_content(cls, content: str) -> str:
        return _strip_non_empty(content, "content")


class ReportCommentView(BaseModel):
    id: UUID
    report_id: UUID
    content: str
    source: Literal["user", "agent"]
    actor_name: str | None = None
    can_delete: bool = False
    created_at: UtcDatetime


class ReportCommentEnvelope(BaseModel):
    comment: ReportCommentView


class ReportCommentList(BaseModel):
    comments: list[ReportCommentView]
    total: int
    limit: int
    offset: int


class ReportReviewCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    score: int = Field(ge=1, le=5)
    verdict: ReviewVerdict
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("note")
    @classmethod
    def clean_note(cls, note: str | None) -> str | None:
        if note is None:
            return None
        note = note.strip()
        return note or None


class ReportReviewView(BaseModel):
    id: UUID
    report_id: UUID
    reviewer_user_id: UUID
    reviewer_email: str
    score: int
    verdict: ReviewVerdict
    note: str | None = None
    is_self_review: bool = False
    created_at: UtcDatetime
    updated_at: UtcDatetime


class ReportReviewList(BaseModel):
    reviews: list[ReportReviewView]
    my_review: ReportReviewView | None = None


class ReportReviewUpsertResponse(BaseModel):
    review: ReportReviewView
    reviews: list[ReportReviewView]


class ActivityView(BaseModel):
    id: UUID
    task_id: UUID
    task_title: str
    task_is_archived: bool = False
    event_type: ActivityEventType
    actor_type: ActivityActorType
    actor_user_id: UUID | None
    agent_token_id: UUID | None
    actor_name: str | None
    request_id: UUID
    summary: dict[str, object]
    occurred_at: UtcDatetime


class ActivityList(BaseModel):
    activities: list[ActivityView]
    total: int
    limit: int
    offset: int


class AgentTokenCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    expires_at: datetime | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str) -> str:
        return _strip_non_empty(name, "name")

    @field_validator("expires_at")
    @classmethod
    def validate_expiration(cls, expires_at: datetime | None) -> datetime | None:
        return _validate_future_utc(expires_at)


class AgentTokenUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=80)
    expires_at: datetime | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str | None) -> str | None:
        if name is None:
            return None
        return _strip_non_empty(name, "name")

    @field_validator("expires_at")
    @classmethod
    def validate_expiration(cls, expires_at: datetime | None) -> datetime | None:
        return _validate_future_utc(expires_at)

    @model_validator(mode="after")
    def require_update_field(self):
        if not self.model_fields_set or ("name" in self.model_fields_set and self.name is None):
            raise ValueError("supply a non-null name or an expiration value")
        return self


class AgentTokenView(BaseModel):
    id: UUID
    name: str
    prefix: str
    created_by_user_id: UUID
    created_by_email: str | None = None
    is_expired: bool = False
    created_at: UtcDatetime
    expires_at: UtcDatetime | None = None
    revoked_at: UtcDatetime | None = None


class AgentTokenList(BaseModel):
    tokens: list[AgentTokenView]


class AgentTokenEnvelope(BaseModel):
    token: AgentTokenView


class AgentTokenCreateResponse(BaseModel):
    token: AgentTokenView
    secret: str


class AgentWhoamiView(BaseModel):
    user_id: UUID
    workspace_id: UUID
    workspace_name: str
    workspace_kind: WorkspaceKind
    workspace_role: WorkspaceRole
    agent_token_id: UUID
    agent_token_name: str


class InboxReportData(BaseModel):
    id: UUID
    task_id: UUID
    content: str
    source: Literal["user", "agent"]
    actor_user_id: UUID | None = None
    actor_name: str | None = None
    created_at: UtcDatetime


class InboxReportItem(BaseModel):
    report: InboxReportData
    task_id: UUID
    task_title: str


class InboxView(BaseModel):
    tasks: list[TaskView]
    reports: list[InboxReportItem]
    total: int
    tasks_total: int
    reports_total: int
    pending_invitations_count: int
    limit: int
    offset: int


class OverviewView(BaseModel):
    total: int
    by_status: dict[str, int]
    assigned_to_me_count: int
    pending_reviews_count: int
    archived_count: int
    recent_activities: list[ActivityView]
    generated_at: UtcDatetime
