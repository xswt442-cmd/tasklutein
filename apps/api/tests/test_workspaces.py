from datetime import UTC, datetime
from uuid import UUID

from app.main import app
from app.models import (
    Activity,
    AgentToken,
    Report,
    ReportComment,
    User,
    WorkspaceInvitation,
)
from conftest import (
    agent_headers,
    bootstrap_identity,
    create_team_and_invite,
    user_headers,
    workspace_headers,
)
from fastapi.testclient import TestClient
from sqlalchemy import select


def test_workspace_isolation_and_scope_for_tasks_reports_and_overview(client: TestClient):
    other_identity = user_headers(subject="other-user", email="other@example.test")
    bootstrapped = client.post("/api/session/bootstrap", headers=other_identity)
    assert bootstrapped.status_code == 200

    own = client.post("/api/tasks", headers=user_headers(), json={"title": "Private task"})
    other = client.post("/api/tasks", headers=other_identity, json={"title": "Other task"})
    assert own.status_code == other.status_code == 201
    own_id = own.json()["task"]["id"]
    other_id = other.json()["task"]["id"]
    other_key = client.post(
        "/api/agent-tokens", headers=other_identity, json={"name": "Other workspace Agent"}
    )
    assert other_key.status_code == 201
    other_agent_headers = agent_headers(other_key.json()["secret"])

    own_report = client.post(
        f"/api/tasks/{own_id}/reports", headers=user_headers(), json={"content": "Private report"}
    )
    assert own_report.status_code == 201

    other_tasks = client.get("/api/tasks", headers=other_identity).json()
    assert [task["id"] for task in other_tasks["tasks"]] == [other_id]
    assert other_tasks["total"] == 1
    assert client.get(f"/api/tasks/{own_id}", headers=other_identity).status_code == 404
    assert client.get("/api/tasks", headers=other_agent_headers).json()["tasks"][0]["id"] == other_id
    assert client.get(f"/api/tasks/{own_id}", headers=other_agent_headers).status_code == 404
    assert client.patch(
        f"/api/tasks/{own_id}", headers=other_identity, json={"status": "done", "expected_version": 1}
    ).status_code == 404
    assert client.delete(f"/api/tasks/{own_id}", headers=other_identity).status_code == 404
    assert client.get(f"/api/tasks/{own_id}/reports", headers=other_identity).status_code == 404
    assert client.post(
        f"/api/tasks/{own_id}/reports", headers=other_identity, json={"content": "cross scope"}
    ).status_code == 404

    own_overview = client.get("/api/overview", headers=user_headers()).json()
    other_overview = client.get("/api/overview", headers=other_identity).json()
    assert own_overview["total"] == 1
    assert own_overview["by_status"] == {"todo": 1, "in_progress": 0, "done": 0}
    assert other_overview["total"] == 1

    assert client.get(f"/api/tasks/{other_id}", headers=user_headers()).status_code == 404


def test_registered_user_invitation_and_workspace_header_isolation(client: TestClient):
    member_headers = bootstrap_identity(client, "workspace-member", "member@example.test")
    workspace_id, _invitation_id = create_team_and_invite(client, member_headers)

    owner_workspaces = client.get("/api/workspaces", headers=user_headers()).json()["workspaces"]
    member_workspaces = client.get("/api/workspaces", headers=member_headers).json()["workspaces"]
    assert any(item["id"] == workspace_id and item["role"] == "owner" for item in owner_workspaces)
    assert any(item["id"] == workspace_id and item["role"] == "member" for item in member_workspaces)

    team_owner = workspace_headers(user_headers(), workspace_id)
    team_member = workspace_headers(member_headers, workspace_id)
    created = client.post("/api/tasks", headers=team_owner, json={"title": "Team task"})
    assert created.status_code == 201, created.text
    task = created.json()["task"]
    assert client.get(f"/api/tasks/{task['id']}", headers=team_member).status_code == 200
    assert client.get("/api/tasks", headers=user_headers()).json()["total"] == 0
    assert client.get(f"/api/tasks/{task['id']}", headers=user_headers()).status_code == 404

    forged = workspace_headers(bootstrap_identity(client, "outsider", "outsider@example.test"), workspace_id)
    assert client.get("/api/tasks", headers=forged).status_code == 404
    assert client.get(f"/api/workspaces/{workspace_id}/members", headers=forged).status_code == 404


def test_team_owner_permissions_rename_and_invitation_lifecycle(client: TestClient):
    member_headers = bootstrap_identity(client, "perm-member", "perm-member@example.test")
    outsider_headers = bootstrap_identity(client, "perm-outsider", "perm-outsider@example.test")
    extra_headers = bootstrap_identity(client, "perm-extra", "perm-extra@example.test")
    disabled_headers = bootstrap_identity(client, "perm-disabled", "perm-disabled@example.test")

    with app.state.test_session_factory.begin() as db:
        disabled_user = db.scalar(select(User).where(User.access_subject == "perm-disabled"))
        assert disabled_user is not None
        disabled_user.disabled_at = datetime.now(UTC)

    workspace_id, accepted_inv_id = create_team_and_invite(client, member_headers)
    member_id = client.get("/api/me", headers=workspace_headers(member_headers, workspace_id)).json()["user"]["id"]

    # Member calling owner-only endpoints gets 403 workspace_owner_required; outsider gets 404.
    for method, url, kwargs in (
        ("PATCH", f"/api/workspaces/{workspace_id}", {"json": {"name": "Renamed"}}),
        ("GET", f"/api/workspaces/{workspace_id}/invitations", {}),
        ("POST", f"/api/workspaces/{workspace_id}/invitations", {"json": {"email": "perm-extra@example.test"}}),
        ("DELETE", f"/api/workspaces/{workspace_id}/invitations/{accepted_inv_id}", {}),
        ("DELETE", f"/api/workspaces/{workspace_id}/members/{member_id}", {}),
    ):
        member_res = client.request(method, url, headers=member_headers, **kwargs)
        assert member_res.status_code == 403, f"{method} {url}: {member_res.text}"
        assert member_res.json()["code"] == "workspace_owner_required"

        outsider_res = client.request(method, url, headers=outsider_headers, **kwargs)
        assert outsider_res.status_code == 404, f"{method} {url}: {outsider_res.text}"
        assert outsider_res.json()["code"] == "workspace_not_found"

    # Owner renames team workspace; personal workspace cannot be renamed via team endpoint.
    renamed = client.patch(
        f"/api/workspaces/{workspace_id}",
        headers=user_headers(),
        json={"name": "Renamed Team"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["workspace"]["name"] == "Renamed Team"

    personal_id = client.get("/api/me", headers=user_headers()).json()["workspace"]["id"]
    assert client.patch(
        f"/api/workspaces/{personal_id}",
        headers=user_headers(),
        json={"name": "Nope"},
    ).status_code == 404

    # Disabled user cannot be invited; malformed email without domain dot is rejected.
    assert client.post(
        f"/api/workspaces/{workspace_id}/invitations",
        headers=user_headers(),
        json={"email": disabled_headers["X-Tasklutein-Access-Email"]},
    ).status_code == 404
    assert client.post(
        f"/api/workspaces/{workspace_id}/invitations",
        headers=user_headers(),
        json={"email": "foo@bar"},
    ).status_code == 422

    # Owner invites extra user and withdraws pending invitation.
    pending = client.post(
        f"/api/workspaces/{workspace_id}/invitations",
        headers=user_headers(),
        json={"email": extra_headers["X-Tasklutein-Access-Email"]},
    )
    assert pending.status_code == 201, pending.text
    pending_id = pending.json()["invitation"]["id"]

    withdrawn = client.delete(
        f"/api/workspaces/{workspace_id}/invitations/{pending_id}",
        headers=user_headers(),
    )
    assert withdrawn.status_code == 204
    assert client.delete(
        f"/api/workspaces/{workspace_id}/invitations/{accepted_inv_id}",
        headers=user_headers(),
    ).status_code == 404
    assert client.get(f"/api/workspaces/{workspace_id}/invitations", headers=user_headers()).status_code == 200


def test_dirty_pending_invitation_can_still_be_declined(client: TestClient):
    member_headers = bootstrap_identity(client, "dirty-inv-member", "dirty-inv@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_id = client.get("/api/me", headers=user_headers()).json()["user"]["id"]
    member_id = client.get("/api/me", headers=member_headers).json()["user"]["id"]

    with app.state.test_session_factory.begin() as db:
        dirty = WorkspaceInvitation(
            workspace_id=UUID(workspace_id),
            invitee_user_id=UUID(member_id),
            invited_by_user_id=UUID(owner_id),
            status="pending",
        )
        db.add(dirty)
        db.flush()
        dirty_id = str(dirty.id)

    declined = client.post(f"/api/invitations/{dirty_id}/decline", headers=member_headers)
    assert declined.status_code == 200, declined.text
    assert declined.json()["invitation"]["status"] == "declined"


def test_member_removal_invalidates_team_agent_key_and_preserves_archived_tasks(client: TestClient):
    member_headers = bootstrap_identity(client, "removable-member", "removable@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member_headers = workspace_headers(member_headers, workspace_id)
    member_id = client.get("/api/me", headers=team_member_headers).json()["user"]["id"]
    key = client.post("/api/agent-tokens", headers=team_member_headers, json={"name": "Team agent"})
    assert key.status_code == 201, key.text
    secret = key.json()["secret"]
    token_id = key.json()["token"]["id"]

    active_task = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Active assigned task", "assignee_user_id": member_id},
    ).json()["task"]
    archived_task = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Archived assigned task", "assignee_user_id": member_id},
    ).json()["task"]
    agent_report = client.post(
        f"/api/tasks/{active_task['id']}/reports",
        headers=agent_headers(secret),
        json={"content": "Report before removal"},
    ).json()["report"]
    client.post(
        f"/api/reports/{agent_report['id']}/comments",
        headers=agent_headers(secret),
        json={"content": "Comment before removal"},
    )
    assert client.delete(f"/api/tasks/{archived_task['id']}?history=keep", headers=owner_headers).status_code == 204
    archived_before = client.get(f"/api/history/tasks/{archived_task['id']}", headers=owner_headers).json()["task"]

    removed = client.delete(
        f"/api/workspaces/{workspace_id}/members/{member_id}",
        headers=user_headers(),
    )
    assert removed.status_code == 204, removed.text
    current = client.get(f"/api/tasks/{active_task['id']}", headers=owner_headers).json()["task"]
    assert current["assignee_user_id"] is None
    assert current["version"] == active_task["version"] + 1

    # Archived snapshot is strictly untouched.
    archived_after = client.get(f"/api/history/tasks/{archived_task['id']}", headers=owner_headers).json()["task"]
    assert archived_after == archived_before
    assert archived_after["assignee_user_id"] == member_id

    assert client.get("/api/agent/whoami", headers=agent_headers(secret)).status_code == 401
    assert client.get("/api/tasks", headers=team_member_headers).status_code == 404

    # History preserved with agent_token_id=None, and AgentToken row is hard-deleted.
    with app.state.test_session_factory() as db:
        assert db.get(AgentToken, UUID(token_id)) is None
        stored_report = db.get(Report, UUID(agent_report["id"]))
        assert stored_report is not None and stored_report.agent_token_id is None
        stored_comment = db.scalar(select(ReportComment).where(ReportComment.report_id == UUID(agent_report["id"])))
        assert stored_comment is not None and stored_comment.agent_token_id is None
        stored_act = db.scalar(select(Activity).where(Activity.task_id == UUID(active_task["id"]), Activity.event_type == "report.created"))
        assert stored_act is not None and stored_act.agent_token_id is None

    # Re-inviting and accepting does NOT revive the deleted key.
    reinv = client.post(
        f"/api/workspaces/{workspace_id}/invitations",
        headers=user_headers(),
        json={"email": member_headers["X-Tasklutein-Access-Email"]},
    )
    assert reinv.status_code == 201
    assert client.post(f"/api/invitations/{reinv.json()['invitation']['id']}/accept", headers=member_headers).status_code == 200
    assert client.get("/api/agent/whoami", headers=agent_headers(secret)).status_code == 401


def test_member_leave_workspace_clears_active_tasks_and_deletes_keys(client: TestClient):
    member_headers = bootstrap_identity(client, "leaving-member", "leaving@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member_headers = workspace_headers(member_headers, workspace_id)
    member_id = client.get("/api/me", headers=team_member_headers).json()["user"]["id"]

    # Owner cannot leave their own team.
    owner_leave = client.post(f"/api/workspaces/{workspace_id}/leave", headers=user_headers())
    assert owner_leave.status_code == 409
    assert owner_leave.json()["code"] == "workspace_owner_cannot_leave"

    key = client.post("/api/agent-tokens", headers=team_member_headers, json={"name": "Leaving agent"})
    secret = key.json()["secret"]
    active_task = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Leave active", "assignee_user_id": member_id},
    ).json()["task"]
    archived_task = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Leave archived", "assignee_user_id": member_id},
    ).json()["task"]
    assert client.delete(f"/api/tasks/{archived_task['id']}?history=keep", headers=owner_headers).status_code == 204
    archived_before = client.get(f"/api/history/tasks/{archived_task['id']}", headers=owner_headers).json()["task"]

    left = client.post(f"/api/workspaces/{workspace_id}/leave", headers=member_headers)
    assert left.status_code == 204

    current = client.get(f"/api/tasks/{active_task['id']}", headers=owner_headers).json()["task"]
    assert current["assignee_user_id"] is None
    assert current["version"] == active_task["version"] + 1
    assert client.get(f"/api/history/tasks/{archived_task['id']}", headers=owner_headers).json()["task"] == archived_before
    assert client.get("/api/agent/whoami", headers=agent_headers(secret)).status_code == 401
    assert client.get("/api/tasks", headers=team_member_headers).status_code == 404


def test_members_endpoint_supports_agents_and_personal_workspaces(client: TestClient):
    personal_id = client.get("/api/me", headers=user_headers()).json()["workspace"]["id"]
    personal_members = client.get(f"/api/workspaces/{personal_id}/members", headers=user_headers())
    assert personal_members.status_code == 200
    assert len(personal_members.json()["members"]) == 1
    assert personal_members.json()["members"][0]["role"] == "owner"

    member_headers = bootstrap_identity(client, "members-agent-peer", "peer@example.test")
    team_id, _ = create_team_and_invite(client, member_headers)
    team_owner = workspace_headers(user_headers(), team_id)
    team_secret = client.post("/api/agent-tokens", headers=team_owner, json={"name": "Team reader"}).json()["secret"]
    personal_secret = client.post("/api/agent-tokens", headers=user_headers(), json={"name": "Personal reader"}).json()["secret"]

    team_members = client.get(f"/api/workspaces/{team_id}/members", headers=agent_headers(team_secret))
    assert team_members.status_code == 200
    assert len(team_members.json()["members"]) == 2
    assert client.get(f"/api/workspaces/{team_id}/members", headers=agent_headers(personal_secret)).status_code == 404
