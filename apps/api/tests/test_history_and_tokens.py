from datetime import UTC, datetime, timedelta
from uuid import UUID

from app.main import app
from app.models import Activity, AgentToken
from conftest import (
    agent_headers,
    bootstrap_identity,
    create_team_and_invite,
    issue_agent_key,
    user_headers,
    workspace_headers,
)
from fastapi.testclient import TestClient
from sqlalchemy import select


def test_agent_key_metadata_exposes_only_the_short_display_prefix(client: TestClient):
    created = client.post("/api/agent-tokens", headers=user_headers(), json={"name": "Short display"})
    assert created.status_code == 201
    payload = created.json()
    expected_prefix = payload["secret"][:7]

    assert payload["token"]["prefix"] == expected_prefix
    assert payload["token"]["created_by_email"] == "local-test@example.test"
    assert payload["token"]["is_expired"] is False
    assert "secret" not in payload["token"]
    assert "token_hash" not in payload["token"]
    listed = client.get("/api/agent-tokens", headers=user_headers()).json()["tokens"]
    assert listed == [payload["token"]]
    assert listed[0]["prefix"] == expected_prefix
    assert payload["secret"][7:] not in str(listed)


def test_agent_key_can_update_name_and_expiration(client: TestClient):
    created = client.post("/api/agent-tokens", headers=user_headers(), json={"name": "Before edit"})
    token_id = created.json()["token"]["id"]
    expiry = (datetime.now(UTC) + timedelta(days=2)).isoformat()

    updated = client.patch(
        f"/api/agent-tokens/{token_id}",
        headers=user_headers(),
        json={"name": "After edit", "expires_at": expiry},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["token"]["name"] == "After edit"
    returned_expiry = datetime.fromisoformat(updated.json()["token"]["expires_at"].replace("Z", "+00:00"))
    if returned_expiry.tzinfo is None:
        returned_expiry = returned_expiry.replace(tzinfo=UTC)
    assert returned_expiry == datetime.fromisoformat(expiry)
    assert updated.json()["token"]["prefix"] == created.json()["secret"][:7]
    assert "secret" not in updated.json()["token"]

    cleared_expiry = client.patch(
        f"/api/agent-tokens/{token_id}", headers=user_headers(), json={"expires_at": None}
    )
    assert cleared_expiry.status_code == 200, cleared_expiry.text
    assert cleared_expiry.json()["token"]["name"] == "After edit"
    assert cleared_expiry.json()["token"]["expires_at"] is None


def test_agent_key_delete_is_workspace_scoped_and_removes_metadata(client: TestClient):
    created = client.post("/api/agent-tokens", headers=user_headers(), json={"name": "Delete this row"})
    token_id = created.json()["token"]["id"]
    other_headers = user_headers(subject="other-key-owner", email="other-key-owner@example.test")
    assert client.post("/api/session/bootstrap", headers=other_headers).status_code == 200

    assert client.patch(
        f"/api/agent-tokens/{token_id}", headers=other_headers, json={"name": "Cross-workspace"}
    ).status_code == 404
    assert client.patch(
        f"/api/agent-tokens/{token_id}",
        headers=agent_headers(created.json()["secret"]),
        json={"name": "Agent cannot edit"},
    ).status_code == 403
    assert client.delete(
        f"/api/agent-tokens/{token_id}", headers=agent_headers(created.json()["secret"])
    ).status_code == 403

    assert client.delete(f"/api/agent-tokens/{token_id}", headers=other_headers).status_code == 404
    deleted = client.delete(f"/api/agent-tokens/{token_id}", headers=user_headers())
    assert deleted.status_code == 204
    assert client.get("/api/agent-tokens", headers=user_headers()).json()["tokens"] == []
    assert client.delete(f"/api/agent-tokens/{token_id}", headers=user_headers()).status_code == 404
    assert client.patch(
        f"/api/agent-tokens/{token_id}", headers=user_headers(), json={"name": "After delete"}
    ).status_code == 404
    factory = app.state.test_session_factory
    with factory() as db:
        assert db.get(AgentToken, UUID(token_id)) is None


def test_team_agent_token_isolation_and_whoami_details(client: TestClient):
    member_headers = bootstrap_identity(client, "tok-member", "tok-member@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member = workspace_headers(member_headers, workspace_id)

    owner_key = client.post("/api/agent-tokens", headers=owner_headers, json={"name": "Owner Key"}).json()
    member_key = client.post("/api/agent-tokens", headers=team_member, json={"name": "Member Key"}).json()

    # Expired flag reflects past expires_at.
    with app.state.test_session_factory.begin() as db:
        row = db.get(AgentToken, UUID(member_key["token"]["id"]))
        assert row is not None
        row.expires_at = datetime.now(UTC) - timedelta(minutes=5)

    owner_tokens = client.get("/api/agent-tokens", headers=owner_headers).json()["tokens"]
    assert len(owner_tokens) == 2
    member_row_for_owner = next(t for t in owner_tokens if t["id"] == member_key["token"]["id"])
    assert member_row_for_owner["created_by_email"] == "tok-member@example.test"
    assert member_row_for_owner["is_expired"] is True

    member_tokens = client.get("/api/agent-tokens", headers=team_member).json()["tokens"]
    assert [t["id"] for t in member_tokens] == [member_key["token"]["id"]]

    # Member cannot modify or delete Owner's token.
    assert client.patch(
        f"/api/agent-tokens/{owner_key['token']['id']}", headers=team_member, json={"name": "Hijack"}
    ).status_code == 403
    assert client.delete(
        f"/api/agent-tokens/{owner_key['token']['id']}", headers=team_member
    ).status_code == 403

    # Whoami includes workspace_name, workspace_kind, workspace_role.
    whoami = client.get("/api/agent/whoami", headers=agent_headers(owner_key["secret"]))
    assert whoami.status_code == 200
    assert whoami.json()["workspace_name"] == "Small team"
    assert whoami.json()["workspace_kind"] == "team"
    assert whoami.json()["workspace_role"] == "owner"

    # Owner can delete Member's token.
    assert client.delete(f"/api/agent-tokens/{member_key['token']['id']}", headers=owner_headers).status_code == 204


def test_agent_activity_identifies_the_verified_key(client: TestClient):
    secret = issue_agent_key(client, "History MCP Agent")
    created = client.post(
        "/api/tasks",
        headers=agent_headers(secret),
        json={"title": "Agent activity", "description": "Agent task description."},
    )
    assert created.status_code == 201
    task = created.json()["task"]
    activity = client.get(
        "/api/activity",
        headers=user_headers(),
        params={"source": "agent", "task_id": task["id"]},
    )
    assert activity.status_code == 200
    assert activity.json()["total"] == 1
    event = activity.json()["activities"][0]
    assert event["event_type"] == "task.created"
    assert event["actor_type"] == "agent"
    assert event["actor_name"] == "History MCP Agent"
    assert event["agent_token_id"] is not None
    assert event["actor_user_id"] is not None
    assert event["request_id"] == created.headers["X-Request-ID"]
    assert "Agent task description" not in str(event["summary"])
    assert client.get(
        "/api/activity",
        headers=user_headers(),
        params={"source": "user", "task_id": task["id"]},
    ).json()["total"] == 0

    report = client.post(
        f"/api/tasks/{task['id']}/reports",
        headers=agent_headers(secret),
        json={"content": "Report by a verified Agent key."},
    )
    assert report.status_code == 201
    assert report.json()["report"]["actor_name"] == "History MCP Agent"
    listed_report = client.get(f"/api/tasks/{task['id']}/reports", headers=user_headers()).json()["reports"][0]
    assert listed_report["actor_name"] == "History MCP Agent"


def test_history_actor_name_tracks_current_agent_key_name(client: TestClient):
    key = client.post("/api/agent-tokens", headers=user_headers(), json={"name": "Before rename"})
    assert key.status_code == 201, key.text
    token_id = UUID(key.json()["token"]["id"])
    secret = key.json()["secret"]

    task = client.post("/api/tasks", headers=user_headers(), json={"title": "Rename attribution"})
    assert task.status_code == 201, task.text
    task_id = task.json()["task"]["id"]
    report = client.post(
        f"/api/tasks/{task_id}/reports",
        headers=agent_headers(secret),
        json={"content": "Reported before the key rename."},
    )
    assert report.status_code == 201, report.text
    report_id = UUID(report.json()["report"]["id"])
    assert report.json()["report"]["actor_name"] == "Before rename"

    renamed = client.patch(
        f"/api/agent-tokens/{token_id}", headers=user_headers(), json={"name": "After rename"}
    )
    assert renamed.status_code == 200, renamed.text

    listed_report = client.get(f"/api/tasks/{task_id}/reports", headers=user_headers()).json()["reports"][0]
    assert listed_report["id"] == str(report_id)
    assert listed_report["source"] == "agent"
    assert listed_report["actor_name"] == "After rename"
    activities = client.get(
        "/api/activity", headers=user_headers(), params={"source": "agent", "task_id": task_id}
    ).json()["activities"]
    assert len(activities) == 1
    assert activities[0]["event_type"] == "report.created"
    assert activities[0]["agent_token_id"] == str(token_id)
    assert activities[0]["actor_name"] == "After rename"

    with app.state.test_session_factory() as db:
        from app.models import Report
        stored_report = db.get(Report, report_id)
        stored_activity = db.scalar(
            select(Activity).where(
                Activity.task_id == UUID(task_id),
                Activity.event_type == "report.created",
            )
        )
        assert stored_report is not None and stored_report.agent_token_id == token_id
        assert stored_activity is not None and stored_activity.agent_token_id == token_id


def test_archiving_restore_and_archived_history_delete(client: TestClient):
    created = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Archive snapshot", "description": "Complete task description."},
    )
    assert created.status_code == 201
    original = created.json()["task"]
    task_id = original["id"]
    report_content = "Complete report content for the archived task."
    report = client.post(
        f"/api/tasks/{task_id}/reports",
        headers=user_headers(),
        json={"content": report_content},
    )
    assert report.status_code == 201

    # Active task cannot be deleted via /api/history/tasks/{id} or restored.
    active_clear = client.delete(f"/api/history/tasks/{task_id}", headers=user_headers())
    assert active_clear.status_code == 409
    assert active_clear.json()["code"] == "task_not_archived"
    assert client.post(f"/api/history/tasks/{task_id}/restore", headers=user_headers()).status_code == 404

    archived = client.delete(f"/api/tasks/{task_id}?history=keep", headers=user_headers())
    assert archived.status_code == 204
    assert client.get("/api/tasks", headers=user_headers()).json()["total"] == 0
    assert client.get("/api/overview", headers=user_headers()).json()["total"] == 0
    assert client.get(f"/api/tasks/{task_id}", headers=user_headers()).status_code == 404
    assert client.get(f"/api/tasks/{task_id}/reports", headers=user_headers()).status_code == 404

    history = client.get(f"/api/history/tasks/{task_id}", headers=user_headers())
    assert history.status_code == 200
    archived_task = history.json()["task"]
    datetime.fromisoformat(archived_task["archived_at"].replace("Z", "+00:00"))
    assert {key: archived_task[key] for key in original} == original

    # Restore brings task back to active list with incremented version and restored activity.
    restored = client.post(f"/api/history/tasks/{task_id}/restore", headers=user_headers())
    assert restored.status_code == 200, restored.text
    assert restored.json()["task"]["version"] == original["version"] + 1
    assert client.get(f"/api/tasks/{task_id}", headers=user_headers()).status_code == 200
    assert client.get(f"/api/history/tasks/{task_id}", headers=user_headers()).status_code == 404
    acts = client.get("/api/activity", headers=user_headers(), params={"task_id": task_id}).json()["activities"]
    assert acts[0]["event_type"] == "task.updated"
    assert acts[0]["summary"] == {"restored": True}

    # Re-archive and delete archived history permanently.
    assert client.delete(f"/api/tasks/{task_id}?history=keep", headers=user_headers()).status_code == 204
    cleared = client.delete(f"/api/history/tasks/{task_id}", headers=user_headers())
    assert cleared.status_code == 204
    assert client.get(f"/api/history/tasks/{task_id}", headers=user_headers()).status_code == 404
    assert client.get(f"/api/history/tasks/{task_id}/reports", headers=user_headers()).status_code == 404
    assert client.get("/api/activity", headers=user_headers(), params={"task_id": task_id}).json()["total"] == 0


def test_activity_and_history_cleanup_are_workspace_scoped_and_owner_only(client: TestClient):
    other_headers = user_headers(subject="activity-other-user", email="activity-other@example.test")
    assert client.post("/api/session/bootstrap", headers=other_headers).status_code == 200
    own_task = client.post("/api/tasks", headers=user_headers(), json={"title": "Own activity task"}).json()["task"]
    other_task = client.post("/api/tasks", headers=other_headers, json={"title": "Foreign activity task"}).json()["task"]
    own_events = client.get("/api/activity", headers=user_headers()).json()
    other_events = client.get("/api/activity", headers=other_headers).json()
    own_event = next(item for item in own_events["activities"] if item["task_id"] == own_task["id"])
    other_event = next(item for item in other_events["activities"] if item["task_id"] == other_task["id"])

    assert client.get(
        "/api/activity", headers=user_headers(), params={"task_id": other_task["id"]}
    ).json()["total"] == 0
    assert client.get(f"/api/history/tasks/{other_task['id']}", headers=user_headers()).status_code == 404
    assert client.delete(f"/api/activity/{other_event['id']}", headers=user_headers()).status_code == 404

    agent_secret = issue_agent_key(client, "History read-only Agent")
    agent = agent_headers(agent_secret)
    assert client.delete(f"/api/activity/{own_event['id']}", headers=agent).status_code == 403
    assert client.delete(f"/api/history/tasks/{own_task['id']}", headers=agent).status_code == 403
    assert client.delete(f"/api/tasks/{own_task['id']}?history=keep", headers=agent).status_code == 403

    # Team member cannot restore, clear archived history, or delete activity.
    member_headers = bootstrap_identity(client, "hist-member", "hist-member@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member = workspace_headers(member_headers, workspace_id)
    team_task = client.post("/api/tasks", headers=owner_headers, json={"title": "Team hist"}).json()["task"]
    team_event_id = client.get("/api/activity", headers=owner_headers, params={"task_id": team_task["id"]}).json()["activities"][0]["id"]
    assert client.delete(f"/api/activity/{team_event_id}", headers=team_member).status_code == 403
    assert client.delete(f"/api/tasks/{team_task['id']}?history=keep", headers=owner_headers).status_code == 204
    assert client.post(f"/api/history/tasks/{team_task['id']}/restore", headers=team_member).status_code == 403
    assert client.delete(f"/api/history/tasks/{team_task['id']}", headers=team_member).status_code == 403

    assert client.delete(f"/api/activity/{own_event['id']}", headers=user_headers()).status_code == 204
    remaining = client.get(
        "/api/activity", headers=user_headers(), params={"task_id": own_task["id"], "source": "user"}
    )
    assert remaining.status_code == 200
    assert remaining.json()["total"] == 0


def test_restore_archived_task_clears_departed_assignee(client: TestClient):
    member_headers = bootstrap_identity(client, "restore-member", "restore-member@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member = workspace_headers(member_headers, workspace_id)
    member_id = client.get("/api/me", headers=team_member).json()["user"]["id"]

    created = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Departed assignee task", "assignee_user_id": member_id},
    )
    assert created.status_code == 201
    task_id = created.json()["task"]["id"]
    assert client.delete(f"/api/tasks/{task_id}?history=keep", headers=owner_headers).status_code == 204
    assert client.post(f"/api/workspaces/{workspace_id}/leave", headers=team_member).status_code == 204

    restored = client.post(f"/api/history/tasks/{task_id}/restore", headers=owner_headers)
    assert restored.status_code == 200
    assert restored.json()["task"]["assignee_user_id"] is None
