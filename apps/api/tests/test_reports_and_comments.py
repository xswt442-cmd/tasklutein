from uuid import UUID

from app.models import ReportComment
from conftest import (
    agent_headers,
    bootstrap_identity,
    create_team_and_invite,
    user_headers,
    workspace_headers,
)
from fastapi.testclient import TestClient


def test_report_comments_are_workspace_scoped_paginated_and_attributed(client: TestClient):
    task = client.post("/api/tasks", headers=user_headers(), json={"title": "Report comments"}).json()["task"]
    report = client.post(
        f"/api/tasks/{task['id']}/reports", headers=user_headers(), json={"content": "Implementation progress"}
    ).json()["report"]
    agent_name = "Commenting Agent"
    agent_token = client.post("/api/agent-tokens", headers=user_headers(), json={"name": agent_name})
    assert agent_token.status_code == 201, agent_token.text
    agent_secret = agent_token.json()["secret"]
    agent_token_id = agent_token.json()["token"]["id"]
    agent = agent_headers(agent_secret)
    comments_url = f"/api/reports/{report['id']}/comments"

    agent_comment = client.post(comments_url, headers=agent, json={"content": "I verified the API path."})
    user_comment = client.post(comments_url, headers=user_headers(), json={"content": "Thanks, I reviewed it."})
    assert agent_comment.status_code == 201, agent_comment.text
    assert user_comment.status_code == 201, user_comment.text
    assert agent_comment.json()["comment"] == {
        "id": agent_comment.json()["comment"]["id"],
        "report_id": report["id"],
        "content": "I verified the API path.",
        "source": "agent",
        "actor_name": agent_name,
        "can_delete": False,
        "created_at": agent_comment.json()["comment"]["created_at"],
    }
    assert user_comment.json()["comment"]["source"] == "user"
    assert user_comment.json()["comment"]["actor_name"] == "local-test@example.test"
    assert user_comment.json()["comment"]["can_delete"] is True

    first_page = client.get(comments_url, headers=user_headers(), params={"limit": 1, "offset": 0})
    second_page = client.get(comments_url, headers=agent, params={"limit": 1, "offset": 1})
    assert first_page.status_code == second_page.status_code == 200
    assert first_page.json()["total"] == second_page.json()["total"] == 2
    assert first_page.json()["comments"][0]["id"] == agent_comment.json()["comment"]["id"]
    assert first_page.json()["comments"][0]["can_delete"] is True
    assert second_page.json()["comments"][0]["id"] == user_comment.json()["comment"]["id"]
    assert second_page.json()["comments"][0]["can_delete"] is False
    assert first_page.json()["comments"][0]["created_at"] <= second_page.json()["comments"][0]["created_at"]

    task_after_comments = client.get(f"/api/tasks/{task['id']}", headers=user_headers()).json()["task"]
    assert task_after_comments["updated_at"] == task["updated_at"]
    events = client.get("/api/activity", headers=user_headers(), params={"task_id": task["id"]}).json()
    assert events["total"] == 2
    assert {event["event_type"] for event in events["activities"]} == {"task.created", "report.created"}

    outsider = user_headers(subject="report-comment-outsider", email="report-comment-outsider@example.test")
    assert client.post("/api/session/bootstrap", headers=outsider).status_code == 200
    assert client.get(comments_url, headers=outsider).status_code == 404
    assert client.post(comments_url, headers=outsider, json={"content": "intrusion"}).status_code == 404
    assert client.delete(
        f"{comments_url}/{agent_comment.json()['comment']['id']}", headers=outsider
    ).status_code == 404
    assert client.delete(
        f"{comments_url}/{agent_comment.json()['comment']['id']}", headers=agent
    ).status_code == 403
    assert client.delete(f"/api/agent-tokens/{agent_token_id}", headers=user_headers()).status_code == 204
    assert client.post(comments_url, headers=agent, json={"content": "Deleted key"}).status_code == 401
    after_key_delete = client.get(comments_url, headers=user_headers()).json()["comments"]
    agent_comment_after_delete = next(comment for comment in after_key_delete if comment["id"] == agent_comment.json()["comment"]["id"])
    assert agent_comment_after_delete["source"] == "agent"
    assert agent_comment_after_delete["actor_name"] is None
    assert client.delete(
        f"{comments_url}/{agent_comment.json()['comment']['id']}", headers=user_headers()
    ).status_code == 204

    remaining = client.get(comments_url, headers=user_headers())
    assert remaining.status_code == 200
    assert remaining.json()["total"] == 1
    assert remaining.json()["comments"][0]["id"] == user_comment.json()["comment"]["id"]


def test_report_comments_validate_content_and_archived_reports_are_read_only(client: TestClient):
    task = client.post("/api/tasks", headers=user_headers(), json={"title": "Archived comments"}).json()["task"]
    report = client.post(
        f"/api/tasks/{task['id']}/reports", headers=user_headers(), json={"content": "Report before archive"}
    ).json()["report"]
    comments_url = f"/api/reports/{report['id']}/comments"

    assert client.post(comments_url, headers=user_headers(), json={"content": "  \n "}).status_code == 422
    assert client.post(comments_url, headers=user_headers(), json={"content": "x" * 2001}).status_code == 422
    assert client.post(
        comments_url, headers=user_headers(), json={"content": "comment", "source": "agent"}
    ).status_code == 422
    created = client.post(comments_url, headers=user_headers(), json={"content": "Keep with archive"})
    assert created.status_code == 201, created.text

    archived = client.delete(f"/api/tasks/{task['id']}", headers=user_headers(), params={"history": "keep"})
    assert archived.status_code == 204
    listed = client.get(comments_url, headers=user_headers())
    assert listed.status_code == 200
    assert listed.json()["comments"][0]["content"] == "Keep with archive"
    assert listed.json()["comments"][0]["can_delete"] is False

    late_post = client.post(comments_url, headers=user_headers(), json={"content": "too late"})
    assert late_post.status_code == 409
    assert late_post.json()["code"] == "task_archived"

    late_delete = client.delete(
        f"{comments_url}/{created.json()['comment']['id']}", headers=user_headers()
    )
    assert late_delete.status_code == 409
    assert late_delete.json()["code"] == "task_archived"


def test_report_comments_cascade_with_archived_history_cleanup(client: TestClient):
    archived_task = client.post(
        "/api/tasks", headers=user_headers(), json={"title": "Archived comment cleanup"}
    ).json()["task"]
    archived_report = client.post(
        f"/api/tasks/{archived_task['id']}/reports", headers=user_headers(), json={"content": "Archived report"}
    ).json()["report"]
    archived_comment = client.post(
        f"/api/reports/{archived_report['id']}/comments", headers=user_headers(), json={"content": "Remove with archive"}
    ).json()["comment"]

    # Active task cannot have its history cleared via DELETE /api/history/tasks/{id}.
    not_archived = client.delete(f"/api/history/tasks/{archived_task['id']}", headers=user_headers())
    assert not_archived.status_code == 409
    assert not_archived.json()["code"] == "task_not_archived"

    assert client.delete(
        f"/api/tasks/{archived_task['id']}", headers=user_headers(), params={"history": "keep"}
    ).status_code == 204
    assert client.delete(f"/api/history/tasks/{archived_task['id']}", headers=user_headers()).status_code == 204

    with client.app.state.test_session_factory() as db:
        assert db.get(ReportComment, UUID(archived_comment["id"])) is None


def test_report_view_aggregates_comments_and_reviews_and_enforces_comment_delete_permissions(client: TestClient):
    member_headers = bootstrap_identity(client, "comment-member", "comment-member@example.test")
    workspace_id, _ = create_team_and_invite(client, member_headers)
    owner_headers = workspace_headers(user_headers(), workspace_id)
    team_member = workspace_headers(member_headers, workspace_id)

    task = client.post("/api/tasks", headers=owner_headers, json={"title": "Aggregate task"}).json()["task"]
    report1 = client.post(
        f"/api/tasks/{task['id']}/reports", headers=owner_headers, json={"content": "First report"}
    ).json()["report"]
    report2 = client.post(
        f"/api/tasks/{task['id']}/reports", headers=team_member, json={"content": "Second report"}
    ).json()["report"]

    assert report1["comment_count"] == 0
    assert report1["review_count"] == 0
    assert report1["latest_verdict"] is None

    owner_comment = client.post(
        f"/api/reports/{report1['id']}/comments", headers=owner_headers, json={"content": "Owner comment"}
    ).json()["comment"]
    member_comment = client.post(
        f"/api/reports/{report1['id']}/comments", headers=team_member, json={"content": "Member comment"}
    ).json()["comment"]

    # Reviews on report1
    client.put(
        f"/api/reports/{report1['id']}/review", headers=team_member,
        json={"score": 3, "verdict": "needs_work"},
    )
    client.put(
        f"/api/reports/{report1['id']}/review", headers=owner_headers,
        json={"score": 5, "verdict": "approved"},
    )

    listed_reports = client.get(f"/api/tasks/{task['id']}/reports", headers=owner_headers).json()["reports"]
    r1_view = next(r for r in listed_reports if r["id"] == report1["id"])
    r2_view = next(r for r in listed_reports if r["id"] == report2["id"])
    assert r1_view["comment_count"] == 2
    assert r1_view["review_count"] == 2
    assert r1_view["latest_verdict"] == "approved"
    assert r2_view["comment_count"] == 0
    assert r2_view["review_count"] == 0
    assert r2_view["latest_verdict"] is None

    # Member sees can_delete=True only on own comment, False on owner's comment; deleting owner's returns 403.
    member_comments = client.get(f"/api/reports/{report1['id']}/comments", headers=team_member).json()["comments"]
    owner_c_for_member = next(c for c in member_comments if c["id"] == owner_comment["id"])
    member_c_for_member = next(c for c in member_comments if c["id"] == member_comment["id"])
    assert owner_c_for_member["can_delete"] is False
    assert member_c_for_member["can_delete"] is True

    forbidden = client.delete(f"/api/reports/{report1['id']}/comments/{owner_comment['id']}", headers=team_member)
    assert forbidden.status_code == 403
    assert forbidden.json()["code"] == "comment_delete_forbidden"

    # Owner can delete member's comment.
    assert client.delete(f"/api/reports/{report1['id']}/comments/{member_comment['id']}", headers=owner_headers).status_code == 204
    # Member can delete own comment (create another and delete).
    member_comment2 = client.post(
        f"/api/reports/{report1['id']}/comments", headers=team_member, json={"content": "Self delete"}
    ).json()["comment"]
    assert client.delete(f"/api/reports/{report1['id']}/comments/{member_comment2['id']}", headers=team_member).status_code == 204
