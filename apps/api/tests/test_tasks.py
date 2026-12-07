from uuid import UUID, uuid4

from app.main import app
from conftest import (
    agent_headers,
    bootstrap_identity,
    create_team_and_invite,
    issue_agent_key,
    user_headers,
    workspace_headers,
)
from fastapi.testclient import TestClient
from sqlalchemy import text


def test_assignee_must_be_a_workspace_member(client: TestClient):
    outsider_headers = bootstrap_identity(client, "not-a-member", "outsider2@example.test")
    outsider_id = client.get("/api/me", headers=outsider_headers).json()["user"]["id"]
    assert client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Invalid assignee", "assignee_user_id": outsider_id},
    ).status_code == 404

    task = client.post("/api/tasks", headers=user_headers(), json={"title": "Private task"}).json()["task"]
    response = client.patch(
        f"/api/tasks/{task['id']}",
        headers=user_headers(),
        json={"assignee_user_id": outsider_id, "expected_version": task["version"]},
    )
    assert response.status_code == 404
    assert response.json()["detail"] == "workspace_member_not_found"


def test_create_task_with_assignee_and_assignee_filter_for_non_member(client: TestClient):
    me_id = client.get("/api/me", headers=user_headers()).json()["user"]["id"]
    created = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Assigned on create", "status": "in_progress", "assignee_user_id": me_id},
    )
    assert created.status_code == 201, created.text
    task = created.json()["task"]
    assert task["assignee_user_id"] == me_id
    assert task["assignee_name"] == "local-test@example.test"

    # Filtering by a UUID that is not a workspace member returns an empty list, not 404.
    non_member_filter = client.get("/api/tasks", headers=user_headers(), params={"assignee": str(uuid4())})
    assert non_member_filter.status_code == 200
    assert non_member_filter.json()["tasks"] == []
    assert non_member_filter.json()["total"] == 0


def test_task_patch_requires_current_version_and_checks_task_before_assignee(client: TestClient):
    outsider_headers = bootstrap_identity(client, "patch-outsider", "patch-outsider@example.test")
    outsider_id = client.get("/api/me", headers=outsider_headers).json()["user"]["id"]

    # Nonexistent task with non-member assignee returns 404 task_not_found, not workspace_member_not_found.
    nonexistent = client.patch(
        f"/api/tasks/{uuid4()}",
        headers=user_headers(),
        json={"assignee_user_id": outsider_id, "expected_version": 1},
    )
    assert nonexistent.status_code == 404
    assert nonexistent.json()["code"] == "task_not_found"

    task = client.post("/api/tasks", headers=user_headers(), json={"title": "Versioned task"}).json()["task"]
    task_id = task["id"]
    missing = client.patch(f"/api/tasks/{task_id}", headers=user_headers(), json={"title": "No version"})
    assert missing.status_code == 428
    assert missing.json()["code"] == "expected_version_required"

    null_status = client.patch(
        f"/api/tasks/{task_id}",
        headers=user_headers(),
        json={"title": "ok", "status": None, "expected_version": 1},
    )
    assert null_status.status_code == 422
    assert "status" in str(null_status.json()["detail"])

    changed = client.patch(
        f"/api/tasks/{task_id}", headers=user_headers(),
        json={"title": "Current update", "expected_version": task["version"]},
    )
    assert changed.status_code == 200
    current_version = changed.json()["task"]["version"]

    # Stale expected_version with non-member assignee returns 409 task_version_conflict.
    stale_with_outsider = client.patch(
        f"/api/tasks/{task_id}", headers=user_headers(),
        json={"assignee_user_id": outsider_id, "expected_version": task["version"]},
    )
    assert stale_with_outsider.status_code == 409
    assert stale_with_outsider.json()["code"] == "task_version_conflict"
    assert stale_with_outsider.json()["latest_task"]["version"] == current_version

    no_op = client.patch(
        f"/api/tasks/{task_id}", headers=user_headers(),
        json={"title": changed.json()["task"]["title"], "expected_version": current_version},
    )
    assert no_op.status_code == 200
    assert no_op.json()["task"]["version"] == current_version
    assert client.get("/api/activity", headers=user_headers(), params={"task_id": task_id}).json()["total"] == 2


def test_task_delete_requires_workspace_owner(client: TestClient):
    member_headers = bootstrap_identity(client, "delete-member", "delete-member@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member = workspace_headers(member_headers, workspace_id)

    task = client.post("/api/tasks", headers=team_member, json={"title": "Member created"}).json()["task"]
    for history in ("keep", "delete"):
        forbidden = client.delete(f"/api/tasks/{task['id']}?history={history}", headers=team_member)
        assert forbidden.status_code == 403
        assert forbidden.json()["code"] == "workspace_owner_required"

    assert client.delete(f"/api/tasks/{task['id']}?history=keep", headers=owner_headers).status_code == 204


def test_task_update_and_activity_commit_atomically(client: TestClient):
    task = client.post("/api/tasks", headers=user_headers(), json={"title": "Atomic task"}).json()["task"]
    with app.state.test_session_factory() as db:
        db.execute(text("CREATE TRIGGER reject_task_update_activity BEFORE INSERT ON activities "
                        "WHEN NEW.event_type = 'task.updated' BEGIN SELECT RAISE(ABORT, 'reject activity'); END"))
        db.commit()
    try:
        with TestClient(app, raise_server_exceptions=False) as failing_client:
            failed = failing_client.patch(
                f"/api/tasks/{task['id']}", headers=user_headers(),
                json={"title": "Must roll back", "expected_version": task["version"]},
            )
            assert failed.status_code == 500
    finally:
        with app.state.test_session_factory() as db:
            db.execute(text("DROP TRIGGER reject_task_update_activity"))
            db.commit()
    current = client.get(f"/api/tasks/{task['id']}", headers=user_headers()).json()["task"]
    assert current == task
    assert client.get("/api/activity", headers=user_headers(), params={"task_id": task["id"]}).json()["total"] == 1


def test_task_search_pagination_and_overview_use_the_full_workspace(client: TestClient):
    me_id = client.get("/api/me", headers=user_headers()).json()["user"]["id"]
    first = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Plan 50%_Release", "description": "prepare the handoff", "assignee_user_id": me_id},
    )
    second = client.post("/api/tasks", headers=user_headers(), json={"title": "Release notes"})
    third = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Archive report", "status": "in_progress"},
    )
    fourth = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Done assigned", "status": "done", "assignee_user_id": me_id},
    )
    archived = client.post("/api/tasks", headers=user_headers(), json={"title": "Archived one"}).json()["task"]
    assert [first.status_code, second.status_code, third.status_code, fourth.status_code] == [201, 201, 201, 201]
    assert client.delete(f"/api/tasks/{archived['id']}?history=keep", headers=user_headers()).status_code == 204

    literal_search = client.get(
        "/api/tasks", headers=user_headers(), params={"q": "50%_release", "limit": 25}
    )
    assert literal_search.status_code == 200
    assert literal_search.json()["total"] == 1
    assert literal_search.json()["tasks"][0]["id"] == first.json()["task"]["id"]

    page_one = client.get(
        "/api/tasks", headers=user_headers(), params={"status": "todo", "limit": 1, "offset": 0}
    )
    page_two = client.get(
        "/api/tasks", headers=user_headers(), params={"status": "todo", "limit": 1, "offset": 1}
    )
    assert page_one.status_code == page_two.status_code == 200
    assert page_one.json()["total"] == page_two.json()["total"] == 2
    assert page_one.json()["limit"] == page_two.json()["limit"] == 1
    assert page_one.json()["offset"] == 0
    assert page_two.json()["offset"] == 1
    assert page_one.json()["tasks"][0]["id"] != page_two.json()["tasks"][0]["id"]

    overview = client.get("/api/overview", headers=user_headers())
    assert overview.status_code == 200
    body = overview.json()
    assert body["total"] == 4
    assert body["by_status"] == {"todo": 2, "in_progress": 1, "done": 1}
    assert body["assigned_to_me_count"] == 1
    assert body["pending_reviews_count"] == 0
    assert body["archived_count"] == 1
    assert body["generated_at"].endswith("Z")

    secret = issue_agent_key(client, "Overview Agent")
    agent_overview = client.get("/api/overview", headers=agent_headers(secret)).json()
    assert agent_overview["pending_reviews_count"] == 0

    assert client.get("/api/tasks?limit=0", headers=user_headers()).status_code == 422
    assert client.get("/api/tasks?sort=client_supplied_sql", headers=user_headers()).status_code == 422


def test_task_lifecycle_agent_keys_and_report_provenance(client: TestClient):
    from app.models import AgentToken, Report

    first_secret = issue_agent_key(client, "CI Agent")
    second_secret = issue_agent_key(client, "Review Agent")
    first_whoami = client.get("/api/agent/whoami", headers=agent_headers(first_secret))
    second_whoami = client.get("/api/agent/whoami", headers=agent_headers(second_secret))
    assert first_whoami.status_code == second_whoami.status_code == 200
    assert first_whoami.json()["agent_token_id"] != second_whoami.json()["agent_token_id"]
    assert first_whoami.json()["workspace_id"] == second_whoami.json()["workspace_id"]

    created = client.post("/api/tasks", headers=user_headers(), json={"title": "  Ship feature  "})
    assert created.status_code == 201
    task = created.json()["task"]
    assert task["title"] == "Ship feature"
    assert task["status"] == "todo"

    task_id = task["id"]
    assert client.get("/api/tasks", headers=agent_headers(first_secret)).json()["tasks"][0]["id"] == task_id

    updated = client.patch(
        "/api/tasks/" + task_id,
        headers=agent_headers(first_secret),
        json={"status": "done", "expected_version": task["version"]},
    )
    assert updated.status_code == 200
    assert updated.json()["task"]["status"] == "done"

    user_report = client.post(
        f"/api/tasks/{task_id}/reports", headers=user_headers(), json={"content": "Checked manually."}
    )
    agent_report = client.post(
        "/api/tasks/" + task_id + "/reports",
        headers=agent_headers(first_secret),
        json={"content": "Verified after running tests."},
    )
    assert user_report.status_code == agent_report.status_code == 201
    assert user_report.json()["report"]["source"] == "user"
    assert agent_report.json()["report"]["source"] == "agent"
    reports = client.get(f"/api/tasks/{task_id}/reports", headers=user_headers()).json()
    assert reports["total"] == 2
    assert {item["source"] for item in reports["reports"]} == {"user", "agent"}

    factory = app.state.test_session_factory
    with factory() as db:
        from sqlalchemy import select
        stored_reports = db.scalars(select(Report).where(Report.task_id == UUID(task["id"]))).all()
        agent_token = db.scalar(select(AgentToken).where(AgentToken.name == "CI Agent"))
        assert agent_token is not None
        stored_agent_report = next(report for report in stored_reports if report.source == "agent")
        stored_user_report = next(report for report in stored_reports if report.source == "user")
        assert stored_agent_report.agent_token_id == agent_token.id
        assert stored_agent_report.actor_user_id == agent_token.created_by
        assert stored_user_report.agent_token_id is None
        assert stored_user_report.actor_user_id == agent_token.created_by

    tokens = client.get("/api/agent-tokens", headers=user_headers()).json()["tokens"]
    ci_token = next(token for token in tokens if token["name"] == "CI Agent")
    deleted = client.delete(f"/api/agent-tokens/{ci_token['id']}", headers=user_headers())
    assert deleted.status_code == 204
    assert client.get("/api/agent/whoami", headers=agent_headers(first_secret)).status_code == 401
    assert client.get("/api/agent/whoami", headers=agent_headers(second_secret)).status_code == 200
    remaining_tokens = client.get("/api/agent-tokens", headers=user_headers()).json()["tokens"]
    assert len(remaining_tokens) == 1
    assert remaining_tokens[0]["prefix"] == second_secret[:7]
    listed_reports = client.get(f"/api/tasks/{task_id}/reports", headers=user_headers()).json()["reports"]
    agent_report_item = next(report for report in listed_reports if report["source"] == "agent")
    assert agent_report_item["actor_name"] is None

    assert client.delete("/api/tasks/" + task_id, headers=user_headers()).status_code == 204
    assert client.get("/api/tasks/" + task_id, headers=user_headers()).status_code == 404
    assert client.get("/api/tasks/" + task_id + "/reports", headers=user_headers()).status_code == 404


def test_task_and_report_changes_create_scoped_activity_events(client: TestClient):
    created = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Activity test task", "description": "Do not copy this description into history."},
    )
    assert created.status_code == 201
    task = created.json()["task"]
    task_id = task["id"]

    created_events = client.get("/api/activity", headers=user_headers(), params={"task_id": task_id})
    assert created_events.status_code == 200
    assert created_events.json()["total"] == 1
    created_event = created_events.json()["activities"][0]
    assert created_event["event_type"] == "task.created"
    assert created_event["actor_type"] == "user"
    assert created_event["actor_name"] == "local-test@example.test"
    assert created_event["request_id"] == created.headers["X-Request-ID"]
    assert "Do not copy this description" not in str(created_event["summary"])

    unchanged = client.patch(
        f"/api/tasks/{task_id}",
        headers=user_headers(),
        json={"title": task["title"], "status": task["status"], "expected_version": task["version"]},
    )
    assert unchanged.status_code == 200
    assert unchanged.json()["task"]["updated_at"] == task["updated_at"]
    assert client.get("/api/activity", headers=user_headers(), params={"task_id": task_id}).json()["total"] == 1

    changed = client.patch(
        f"/api/tasks/{task_id}",
        headers=user_headers(),
        json={"title": "Updated activity task", "status": "in_progress", "expected_version": unchanged.json()["task"]["version"]},
    )
    assert changed.status_code == 200
    assert changed.json()["task"]["version"] == task["version"] + 1
    changed_event = client.get("/api/activity", headers=user_headers(), params={"task_id": task_id}).json()[
        "activities"
    ][0]
    assert changed_event["event_type"] == "task.status_changed"
    assert changed_event["request_id"] == changed.headers["X-Request-ID"]
    assert changed_event["summary"] == {
        "changed_fields": ["title", "status"],
        "status_before": "todo",
        "status_after": "in_progress",
    }

    report_content = "A report body must not be duplicated into activity history."
    report = client.post(
        f"/api/tasks/{task_id}/reports",
        headers=user_headers(),
        json={"content": report_content},
    )
    assert report.status_code == 201
    assert report.json()["report"]["actor_name"] == "local-test@example.test"
    listed_reports = client.get(f"/api/tasks/{task_id}/reports", headers=user_headers()).json()
    assert listed_reports["reports"][0]["actor_name"] == "local-test@example.test"
    current = client.get(f"/api/tasks/{task_id}", headers=user_headers()).json()["task"]
    assert current["updated_at"] == changed.json()["task"]["updated_at"]

    activity_page = client.get("/api/activity", headers=user_headers(), params={"task_id": task_id}).json()
    assert activity_page["total"] == 3
    report_event = activity_page["activities"][0]
    assert report_event["event_type"] == "report.created"
    assert report_event["actor_type"] == "user"
    assert report_event["actor_name"] == "local-test@example.test"
    assert report_event["request_id"] == report.headers["X-Request-ID"]
    assert report_event["summary"] == {"report_id": report.json()["report"]["id"]}
    assert report_content not in str(activity_page["activities"])
