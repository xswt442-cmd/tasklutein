from uuid import UUID

from app.main import app
from app.models import Report, ReportReview
from conftest import (
    agent_headers,
    bootstrap_identity,
    create_team_and_invite,
    user_headers,
    workspace_headers,
)
from fastapi.testclient import TestClient
from sqlalchemy import select


def test_report_review_upsert_permissions_archive_and_cascade(client: TestClient):
    member_headers = bootstrap_identity(client, "review-member", "reviewer@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member_headers = workspace_headers(member_headers, workspace_id)
    task = client.post("/api/tasks", headers=owner_headers, json={"title": "Review task"}).json()["task"]
    agent_key = client.post("/api/agent-tokens", headers=owner_headers, json={"name": "Report agent"})
    report_response = client.post(
        f"/api/tasks/{task['id']}/reports",
        headers=agent_headers(agent_key.json()["secret"]),
        json={"content": "Work submitted"},
    )
    assert report_response.status_code == 201, report_response.text
    report_id = report_response.json()["report"]["id"]

    first = client.put(
        f"/api/reports/{report_id}/review", headers=team_member_headers,
        json={"score": 3, "verdict": "needs_work", "note": "Add details"},
    )
    assert first.status_code == 200, first.text
    review_id = first.json()["review"]["id"]
    assert first.json()["review"]["is_self_review"] is False

    second = client.put(
        f"/api/reports/{report_id}/review", headers=team_member_headers,
        json={"score": 5, "verdict": "approved", "note": "Accepted"},
    )
    assert second.status_code == 200, second.text
    assert second.json()["review"]["id"] == review_id
    assert len(second.json()["reviews"]) == 1
    assert second.json()["review"]["score"] == 5

    # Self-review by the token's creator is allowed and flagged with is_self_review=True.
    self_rev = client.put(
        f"/api/reports/{report_id}/review", headers=owner_headers,
        json={"score": 4, "verdict": "approved"},
    )
    assert self_rev.status_code == 200, self_rev.text
    assert self_rev.json()["review"]["is_self_review"] is True

    # Agent calling GET /reviews gets my_review=None even though its creator reviewed the report.
    agent_reviews = client.get(
        f"/api/reports/{report_id}/reviews",
        headers=agent_headers(agent_key.json()["secret"]),
    )
    assert agent_reviews.status_code == 200
    assert agent_reviews.json()["my_review"] is None
    assert len(agent_reviews.json()["reviews"]) == 2

    forbidden = client.put(
        f"/api/reports/{report_id}/review", headers=agent_headers(agent_key.json()["secret"]),
        json={"score": 1, "verdict": "needs_work"},
    )
    assert forbidden.status_code == 403

    archived = client.delete(f"/api/tasks/{task['id']}?history=keep", headers=owner_headers)
    assert archived.status_code == 204
    archived_put = client.put(
        f"/api/reports/{report_id}/review", headers=team_member_headers,
        json={"score": 4, "verdict": "approved"},
    )
    assert archived_put.status_code == 409
    assert archived_put.json()["code"] == "task_archived"

    disposable = client.post("/api/tasks", headers=owner_headers, json={"title": "Cascade task"}).json()["task"]
    disposable_report = client.post(
        f"/api/tasks/{disposable['id']}/reports", headers=team_member_headers,
        json={"content": "Human report"},
    ).json()["report"]
    review = client.put(
        f"/api/reports/{disposable_report['id']}/review", headers=owner_headers,
        json={"score": 4, "verdict": "approved"},
    )
    assert review.status_code == 200, review.text
    assert client.delete(f"/api/tasks/{disposable['id']}?history=delete", headers=owner_headers).status_code == 204
    assert client.get(f"/api/reports/{disposable_report['id']}/reviews", headers=owner_headers).status_code == 404
    with app.state.test_session_factory() as db:
        assert db.scalar(select(ReportReview).where(ReportReview.report_id == UUID(disposable_report["id"]))) is None


def test_inbox_pages_assigned_tasks_and_latest_unreviewed_external_reports(client: TestClient):
    member_headers = bootstrap_identity(client, "inbox-member", "inbox-member@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member_headers = workspace_headers(member_headers, workspace_id)
    member_id = client.get("/api/me", headers=team_member_headers).json()["user"]["id"]
    task = client.post("/api/tasks", headers=owner_headers, json={"title": "Inbox assignment"}).json()["task"]
    assigned = client.patch(
        f"/api/tasks/{task['id']}", headers=owner_headers,
        json={"assignee_user_id": member_id, "expected_version": task["version"]},
    )
    assert assigned.status_code == 200, assigned.text
    agent_key = client.post("/api/agent-tokens", headers=owner_headers, json={"name": "Inbox agent"})
    assert agent_key.status_code == 201, agent_key.text
    report = client.post(
        f"/api/tasks/{task['id']}/reports", headers=agent_headers(agent_key.json()["secret"]),
        json={"content": "Review this submitted work"},
    )
    assert report.status_code == 201, report.text
    report_id = report.json()["report"]["id"]

    first_page = client.get("/api/inbox", headers=team_member_headers, params={"limit": 1})
    assert first_page.status_code == 200, first_page.text
    assert first_page.json()["total"] == 2
    assert first_page.json()["tasks_total"] == 1
    assert first_page.json()["reports_total"] == 1
    assert first_page.json()["pending_invitations_count"] == 0
    assert first_page.json()["reports"][0]["report"]["actor_name"] == "Inbox agent"
    second_page = client.get("/api/inbox", headers=team_member_headers, params={"limit": 1, "offset": 1})
    assert second_page.status_code == 200, second_page.text
    assert second_page.json()["tasks"][0]["id"] == task["id"]

    owner_inbox = client.get("/api/inbox", headers=owner_headers)
    assert owner_inbox.status_code == 200, owner_inbox.text
    assert owner_inbox.json()["total"] == 0
    with app.state.test_session_factory() as db:
        legacy_report = db.get(Report, UUID(report_id))
        assert legacy_report is not None
        legacy_report.actor_user_id = None
        db.commit()

    review = client.put(
        f"/api/reports/{report_id}/review", headers=team_member_headers,
        json={"score": 4, "verdict": "approved"},
    )
    assert review.status_code == 200, review.text
    reviewed_inbox = client.get("/api/inbox", headers=team_member_headers)
    assert reviewed_inbox.json()["total"] == 1
    assert reviewed_inbox.json()["reports"] == []

    owner_inbox = client.get("/api/inbox", headers=owner_headers)
    assert owner_inbox.status_code == 200, owner_inbox.text
    assert owner_inbox.json()["total"] == 1
    assert owner_inbox.json()["reports"][0]["report"]["actor_user_id"] is None


def test_inbox_filters_done_tasks_kind_offset_and_window_function(client: TestClient):
    member_headers = bootstrap_identity(client, "inbox-filter-member", "inbox-filter@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member_headers = workspace_headers(member_headers, workspace_id)
    member_id = client.get("/api/me", headers=team_member_headers).json()["user"]["id"]

    # Pending invitation for member in a second team shows up in pending_invitations_count.
    team2 = client.post("/api/workspaces", headers=user_headers(), json={"name": "Second Team"}).json()["workspace"]
    client.post(
        f"/api/workspaces/{team2['id']}/invitations",
        headers=user_headers(),
        json={"email": "inbox-filter@example.test"},
    )

    done_task = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Done task", "status": "done", "assignee_user_id": member_id},
    ).json()["task"]
    client.post(
        f"/api/tasks/{done_task['id']}/reports",
        headers=owner_headers,
        json={"content": "Done task report"},
    )

    active_task = client.post(
        "/api/tasks",
        headers=owner_headers,
        json={"title": "Active task", "status": "in_progress", "assignee_user_id": member_id},
    ).json()["task"]
    # Window function test: Owner posts report #1, then Member posts newer report #2.
    # Member's inbox must NOT show Owner's older report #1 because latest report is #2 (by Member).
    client.post(
        f"/api/tasks/{active_task['id']}/reports",
        headers=owner_headers,
        json={"content": "Owner earlier report"},
    )
    client.post(
        f"/api/tasks/{active_task['id']}/reports",
        headers=team_member_headers,
        json={"content": "Member newer report"},
    )

    default_inbox = client.get("/api/inbox", headers=team_member_headers).json()
    assert default_inbox["tasks_total"] == 1
    assert default_inbox["reports_total"] == 0
    assert default_inbox["total"] == 1
    assert default_inbox["pending_invitations_count"] == 1

    with_done = client.get("/api/inbox", headers=team_member_headers, params={"include_done": "true"}).json()
    assert with_done["tasks_total"] == 2
    assert with_done["reports_total"] == 1
    assert with_done["total"] == 3

    only_tasks = client.get(
        "/api/inbox", headers=team_member_headers, params={"include_done": "true", "kind": "tasks"}
    ).json()
    assert len(only_tasks["tasks"]) == 2
    assert only_tasks["reports"] == []
    assert only_tasks["tasks_total"] == 2
    assert only_tasks["reports_total"] == 1

    only_reports = client.get(
        "/api/inbox", headers=team_member_headers, params={"include_done": "true", "kind": "reports"}
    ).json()
    assert only_reports["tasks"] == []
    assert len(only_reports["reports"]) == 1

    assert client.get("/api/inbox", headers=team_member_headers, params={"offset": 1001}).status_code == 422
