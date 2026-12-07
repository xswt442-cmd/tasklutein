"""PostgreSQL integration checks for history, agent tokens, comments, and scoping."""
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from uuid import uuid4

from alembic import command
from app.main import app
from fastapi.testclient import TestClient
from pg_helpers import (
    activity_page,
    agent_headers,
    alembic_config,
    create_report,
    create_task,
    issue_agent_key,
    new_identity,
    require_postgres_url,
    task_counts,
)
from sqlalchemy import create_engine, text

require_postgres_url()


def test_postgres_agent_key_metadata_updates_and_delete_remove_record(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, _owner = new_identity(client, "agent-key-owner")
        other_headers, _other = new_identity(client, "agent-key-other")
        secret, token_id = issue_agent_key(client, owner_headers, "Before edit")
        listed = client.get("/api/agent-tokens", headers=owner_headers)
        assert listed.status_code == 200, listed.text
        metadata = next(token for token in listed.json()["tokens"] if token["id"] == token_id)
        assert metadata["prefix"] == secret[:7]
        assert "secret" not in metadata and "token_hash" not in metadata

        expires_at = (datetime.now(UTC) + timedelta(days=3)).isoformat()
        updated = client.patch(
            f"/api/agent-tokens/{token_id}",
            headers=owner_headers,
            json={"name": "After edit", "expires_at": expires_at},
        )
        assert updated.status_code == 200, updated.text
        updated_metadata = updated.json()["token"]
        assert updated_metadata["name"] == "After edit"
        assert updated_metadata["prefix"] == secret[:7]
        assert "secret" not in updated_metadata and "token_hash" not in updated_metadata

        assert client.patch(
            f"/api/agent-tokens/{token_id}",
            headers=other_headers,
            json={"name": "Cross-workspace edit"},
        ).status_code == 404
        assert client.patch(
            f"/api/agent-tokens/{token_id}",
            headers=agent_headers(secret),
            json={"name": "Agent edit"},
        ).status_code == 403

        assert client.delete(f"/api/agent-tokens/{token_id}", headers=other_headers).status_code == 404
        deleted = client.delete(f"/api/agent-tokens/{token_id}", headers=owner_headers)
        assert deleted.status_code == 204
        assert client.delete(f"/api/agent-tokens/{token_id}", headers=owner_headers).status_code == 404
        final_tokens = client.get("/api/agent-tokens", headers=owner_headers).json()["tokens"]
        assert final_tokens == []
        assert client.patch(
            f"/api/agent-tokens/{token_id}",
            headers=owner_headers,
            json={"name": "After delete"},
        ).status_code == 404
        assert client.get("/api/agent/whoami", headers=agent_headers(secret)).status_code == 401


def test_postgres_agent_key_delete_preserves_history_and_removes_key_data(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, owner = new_identity(client, "agent-key-delete-history")
        secret, token_id = issue_agent_key(client, owner_headers, "Delete with history")
        agent = agent_headers(secret)
        task = create_task(client, owner_headers)
        agent_report = client.post(
            f"/api/tasks/{task['id']}/reports", headers=agent, json={"content": "Keep this report"}
        )
        assert agent_report.status_code == 201, agent_report.text
        report_id = agent_report.json()["report"]["id"]
        comment = client.post(
            f"/api/reports/{report_id}/comments", headers=agent, json={"content": "Keep this comment"}
        )
        assert comment.status_code == 201, comment.text
        comment_id = comment.json()["comment"]["id"]

        assert client.delete(f"/api/agent-tokens/{token_id}", headers=owner_headers).status_code == 204
        assert client.get("/api/agent-tokens", headers=owner_headers).json()["tokens"] == []
        assert client.get("/api/agent/whoami", headers=agent).status_code == 401
        reports = client.get(f"/api/tasks/{task['id']}/reports", headers=owner_headers).json()["reports"]
        assert reports[0]["id"] == report_id
        assert reports[0]["content"] == "Keep this report"
        assert reports[0]["actor_name"] is None
        comments = client.get(f"/api/reports/{report_id}/comments", headers=owner_headers).json()["comments"]
        assert comments[0]["id"] == comment_id
        assert comments[0]["content"] == "Keep this comment"
        assert comments[0]["actor_name"] is None

    with create_engine(postgres_database).connect() as connection:
        token_count = connection.scalar(text("SELECT count(*) FROM agent_tokens WHERE id = :id"), {"id": token_id})
        token_hash_count = connection.scalar(
            text("SELECT count(*) FROM agent_tokens WHERE token_hash = :hash"),
            {"hash": sha256(secret.encode("utf-8")).hexdigest()},
        )
        report_refs = connection.execute(
            text("SELECT agent_token_id, actor_user_id FROM reports WHERE id = :id"), {"id": report_id}
        ).one()
        comment_refs = connection.execute(
            text("SELECT agent_token_id, actor_user_id FROM report_comments WHERE id = :id"), {"id": comment_id}
        ).one()
        activity_refs = connection.execute(
            text("SELECT agent_token_id FROM activities WHERE event_type = 'report.created' AND task_id = :id"),
            {"id": task["id"]},
        ).one()
    assert token_count == 0
    assert token_hash_count == 0
    assert report_refs.agent_token_id is None
    assert str(report_refs.actor_user_id) == owner["user"]["id"]
    assert comment_refs.agent_token_id is None
    assert str(comment_refs.actor_user_id) == owner["user"]["id"]
    assert activity_refs.agent_token_id is None


def test_postgres_task_report_and_archive_events_have_exact_semantics(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "event-contract")
        created = client.post(
            "/api/tasks",
            headers=headers,
            json={"title": f"Created {uuid4().hex}", "description": f"Private description {uuid4().hex}"},
        )
        assert created.status_code == 201, created.text
        task = created.json()["task"]
        task_id = task["id"]
        events = activity_page(client, headers, task_id)
        assert events["total"] == 1
        created_event = events["activities"][0]
        assert created_event["event_type"] == "task.created"
        assert created_event["actor_type"] == "user"
        assert created_event["request_id"] == created.headers["X-Request-ID"]
        assert task["description"] not in str(created_event["summary"])

        no_op = client.patch(
            f"/api/tasks/{task_id}",
            headers=headers,
            json={"title": task["title"], "description": task["description"], "status": task["status"],
                  "expected_version": task["version"]},
        )
        assert no_op.status_code == 200, no_op.text
        assert no_op.json()["task"]["updated_at"] == task["updated_at"]
        assert activity_page(client, headers, task_id)["total"] == 1

        updated = client.patch(f"/api/tasks/{task_id}", headers=headers,
                               json={"title": f"Updated {uuid4().hex}", "expected_version": task["version"]})
        assert updated.status_code == 200, updated.text
        updated_event = next(
            event for event in activity_page(client, headers, task_id)["activities"]
            if event["event_type"] == "task.updated"
        )
        assert updated_event["request_id"] == updated.headers["X-Request-ID"]
        assert updated_event["summary"] == {"changed_fields": ["title"]}

        status_changed = client.patch(
            f"/api/tasks/{task_id}", headers=headers,
            json={"status": "in_progress", "expected_version": updated.json()["task"]["version"]}
        )
        assert status_changed.status_code == 200, status_changed.text
        status_event = next(
            event for event in activity_page(client, headers, task_id)["activities"]
            if event["event_type"] == "task.status_changed"
        )
        assert status_event["request_id"] == status_changed.headers["X-Request-ID"]
        assert status_event["summary"] == {
            "changed_fields": ["status"], "status_before": "todo", "status_after": "in_progress"
        }

        report_content = f"Private report content {uuid4().hex}"
        report_response = client.post(
            f"/api/tasks/{task_id}/reports", headers=headers, json={"content": report_content}
        )
        assert report_response.status_code == 201, report_response.text
        assert report_response.json()["report"]["actor_name"] == headers["X-Tasklutein-Access-Email"]
        report = report_response.json()["report"]
        current = client.get(f"/api/tasks/{task_id}", headers=headers)
        assert current.status_code == 200
        assert current.json()["task"]["updated_at"] == status_changed.json()["task"]["updated_at"]

        archived = client.delete(f"/api/tasks/{task_id}", headers=headers, params={"history": "keep"})
        assert archived.status_code == 204, archived.text
        all_events = activity_page(client, headers, task_id)["activities"]
        assert len(all_events) == 5
        assert {event["event_type"] for event in all_events} == {
            "task.created", "task.updated", "task.status_changed", "report.created", "task.deleted"
        }
        report_event = next(event for event in all_events if event["event_type"] == "report.created")
        assert report_event["request_id"] == report_response.headers["X-Request-ID"]
        assert report_event["summary"] == {"report_id": report["id"]}
        assert report_content not in str(all_events)
        deleted_event = next(event for event in all_events if event["event_type"] == "task.deleted")
        assert deleted_event["request_id"] == archived.headers["X-Request-ID"]
        assert deleted_event["actor_type"] == "user"


def test_postgres_archive_preserves_full_task_and_report_snapshot(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "archive-snapshot")
        task = create_task(client, headers)
        task_id = task["id"]
        changed = client.patch(
            f"/api/tasks/{task_id}",
            headers=headers,
            json={"title": f"Final {uuid4().hex}", "description": f"Final description {uuid4().hex}",
                  "status": "done", "expected_version": task["version"]},
        )
        assert changed.status_code == 200, changed.text
        expected_task = changed.json()["task"]
        reports_before = [create_report(client, headers, task_id) for _ in range(3)]
        archived = client.delete(f"/api/tasks/{task_id}", headers=headers, params={"history": "keep"})
        assert archived.status_code == 204, archived.text

        for response in (
            client.get(f"/api/tasks/{task_id}", headers=headers),
            client.patch(f"/api/tasks/{task_id}", headers=headers,
                         json={"status": "todo", "expected_version": expected_task["version"]}),
            client.get(f"/api/tasks/{task_id}/reports", headers=headers),
            client.post(f"/api/tasks/{task_id}/reports", headers=headers, json={"content": f"late {uuid4().hex}"}),
        ):
            assert response.status_code == 404, response.text

        detail = client.get(f"/api/history/tasks/{task_id}", headers=headers)
        assert detail.status_code == 200, detail.text
        archived_task = detail.json()["task"]
        for field in ("id", "title", "description", "status", "created_at", "updated_at"):
            assert archived_task[field] == expected_task[field]

        reports_after = []
        for offset in range(3):
            page = client.get(
                f"/api/history/tasks/{task_id}/reports", headers=headers, params={"limit": 1, "offset": offset}
            )
            assert page.status_code == 200, page.text
            assert page.json()["total"] == 3
            reports_after.extend(page.json()["reports"])
        expected_reports = {(r["id"], r["task_id"], r["content"]) for r in reports_before}
        assert {(r["id"], r["task_id"], r["content"]) for r in reports_after} == expected_reports

        with create_engine(postgres_database).connect() as connection:
            archived_at = connection.scalar(text("SELECT archived_at FROM tasks WHERE id = :id"), {"id": task_id})
            persisted_reports = connection.execute(
                text("SELECT id, task_id, content FROM reports WHERE task_id = :id"), {"id": task_id}
            ).all()
        assert archived_at is not None and archived_at.utcoffset() is not None
        assert {(str(r.id), str(r.task_id), r.content) for r in persisted_reports} == expected_reports


def test_postgres_history_cleanup_and_physical_delete_have_distinct_semantics(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "cleanup-contract")

        current = create_task(client, headers)
        current_id = current["id"]
        create_report(client, headers, current_id)
        assert task_counts(postgres_database, current_id) == (1, 1, 2)
        rejected_active = client.delete(f"/api/history/tasks/{current_id}", headers=headers)
        assert rejected_active.status_code == 409, rejected_active.text
        assert rejected_active.json()["code"] == "task_not_archived"
        assert task_counts(postgres_database, current_id) == (1, 1, 2)

        archived = create_task(client, headers)
        archived_id = archived["id"]
        create_report(client, headers, archived_id)
        deleted = client.delete(f"/api/tasks/{archived_id}", headers=headers, params={"history": "keep"})
        assert deleted.status_code == 204, deleted.text
        assert task_counts(postgres_database, archived_id) == (1, 1, 3)
        cleared_archived = client.delete(f"/api/history/tasks/{archived_id}", headers=headers)
        assert cleared_archived.status_code == 204, cleared_archived.text
        assert task_counts(postgres_database, archived_id) == (0, 0, 0)
        assert client.get(f"/api/tasks/{archived_id}", headers=headers).status_code == 404
        assert client.get(f"/api/history/tasks/{archived_id}", headers=headers).status_code == 404
        assert client.get(f"/api/history/tasks/{archived_id}/reports", headers=headers).status_code == 404

        physical = create_task(client, headers)
        physical_id = physical["id"]
        create_report(client, headers, physical_id)
        physically_deleted = client.delete(
            f"/api/tasks/{physical_id}", headers=headers, params={"history": "delete"}
        )
        assert physically_deleted.status_code == 204, physically_deleted.text
        assert task_counts(postgres_database, physical_id) == (0, 0, 0)
        assert client.get("/api/activity", headers=headers, params={"task_id": physical_id}).json()["total"] == 0


def test_postgres_activity_deletion_and_history_reads_are_workspace_scoped(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        alice_headers, _alice = new_identity(client, "history-owner")
        bob_headers, _bob = new_identity(client, "history-outsider")
        task = create_task(client, alice_headers)
        task_id = task["id"]
        report = create_report(client, alice_headers, task_id)
        active_owner_events = activity_page(client, alice_headers, task_id)
        assert active_owner_events["total"] == 2
        report_event_id = next(
            event["id"] for event in active_owner_events["activities"] if event["event_type"] == "report.created"
        )
        assert client.get("/api/activity", headers=bob_headers).json()["total"] == 0
        assert client.get(f"/api/tasks/{task_id}", headers=bob_headers).status_code == 404
        assert client.patch(f"/api/tasks/{task_id}", headers=bob_headers,
                            json={"status": "done", "expected_version": 1}).status_code == 404
        assert client.get(f"/api/tasks/{task_id}/reports", headers=bob_headers).status_code == 404
        assert client.delete(f"/api/activity/{report_event_id}", headers=bob_headers).status_code == 404
        assert client.delete(f"/api/history/tasks/{task_id}", headers=bob_headers).status_code == 404
        assert client.delete(
            f"/api/tasks/{task_id}", headers=bob_headers, params={"history": "delete"}
        ).status_code == 404
        archived = client.delete(f"/api/tasks/{task_id}", headers=alice_headers, params={"history": "keep"})
        assert archived.status_code == 204, archived.text

        owner_activity = activity_page(client, alice_headers, task_id)
        assert owner_activity["total"] == 3
        report_event_id = next(
            event["id"] for event in owner_activity["activities"] if event["event_type"] == "report.created"
        )
        assert client.get("/api/activity", headers=bob_headers).json()["total"] == 0
        assert client.get(f"/api/tasks/{task_id}", headers=bob_headers).status_code == 404
        assert client.patch(f"/api/tasks/{task_id}", headers=bob_headers,
                            json={"status": "done", "expected_version": 1}).status_code == 404
        assert client.get(f"/api/tasks/{task_id}/reports", headers=bob_headers).status_code == 404
        assert client.get(f"/api/history/tasks/{task_id}", headers=bob_headers).status_code == 404
        assert client.get(f"/api/history/tasks/{task_id}/reports", headers=bob_headers).status_code == 404
        assert client.delete(f"/api/activity/{report_event_id}", headers=bob_headers).status_code == 404
        assert client.delete(f"/api/history/tasks/{task_id}", headers=bob_headers).status_code == 404
        assert client.delete(
            f"/api/tasks/{task_id}", headers=bob_headers, params={"history": "delete"}
        ).status_code == 404
        assert activity_page(client, alice_headers, task_id)["total"] == 3

        removed = client.delete(f"/api/activity/{report_event_id}", headers=alice_headers)
        assert removed.status_code == 204, removed.text
        remaining = activity_page(client, alice_headers, task_id)
        assert remaining["total"] == 2
        assert report_event_id not in {event["id"] for event in remaining["activities"]}
        archived_reports = client.get(f"/api/history/tasks/{task_id}/reports", headers=alice_headers)
        assert archived_reports.status_code == 200
        assert [item["id"] for item in archived_reports.json()["reports"]] == [report["id"]]
        assert task_counts(postgres_database, task_id) == (1, 1, 2)


def test_postgres_report_comments_keep_principal_scope_and_cascade_with_reports(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, owner = new_identity(client, "report-comments-owner")
        outsider_headers, _outsider = new_identity(client, "report-comments-outsider")
        task = create_task(client, owner_headers)
        report = create_report(client, owner_headers, task["id"])
        comments_url = f"/api/reports/{report['id']}/comments"
        user_comment = client.post(comments_url, headers=owner_headers, json={"content": "Human review"})
        assert user_comment.status_code == 201, user_comment.text
        agent_secret, agent_id = issue_agent_key(client, owner_headers, "Postgres comments Agent")
        agent_comment = client.post(
            comments_url, headers=agent_headers(agent_secret), json={"content": "Agent review"}
        )
        assert agent_comment.status_code == 201, agent_comment.text
        agent_comment_id = agent_comment.json()["comment"]["id"]

        assert client.get(comments_url, headers=outsider_headers).status_code == 404
        assert client.post(comments_url, headers=outsider_headers, json={"content": "No access"}).status_code == 404
        assert client.delete(f"{comments_url}/{agent_comment_id}", headers=outsider_headers).status_code == 404
        assert client.delete(f"{comments_url}/{agent_comment_id}", headers=agent_headers(agent_secret)).status_code == 403

        archived = client.delete(f"/api/tasks/{task['id']}", headers=owner_headers, params={"history": "keep"})
        assert archived.status_code == 204, archived.text
        archived_comments = client.get(comments_url, headers=owner_headers)
        assert archived_comments.status_code == 200, archived_comments.text
        assert archived_comments.json()["total"] == 2
        assert client.post(comments_url, headers=owner_headers, json={"content": "Archived"}).status_code == 409
        assert client.delete(f"{comments_url}/{agent_comment_id}", headers=owner_headers).status_code == 409

        physical = create_task(client, owner_headers)
        physical_report = create_report(client, owner_headers, physical["id"])
        physical_comment = client.post(
            f"/api/reports/{physical_report['id']}/comments",
            headers=owner_headers,
            json={"content": "Delete with task"},
        )
        assert physical_comment.status_code == 201, physical_comment.text
        assert client.delete(
            f"/api/tasks/{physical['id']}", headers=owner_headers, params={"history": "delete"}
        ).status_code == 204

    with create_engine(postgres_database).connect() as connection:
        persisted = connection.execute(
            text(
                "SELECT source, actor_user_id, agent_token_id FROM report_comments WHERE id = :id"
            ),
            {"id": agent_comment_id},
        ).one()
        archived_task_id = task["id"]
        remaining_archived = connection.scalar(
            text("SELECT count(*) FROM report_comments WHERE report_id = :report_id"),
            {"report_id": report["id"]},
        )
        physical_remaining = connection.scalar(
            text("SELECT count(*) FROM report_comments WHERE report_id = :report_id"),
            {"report_id": physical_report["id"]},
        )
        orphan_comments = connection.scalar(
            text(
                "SELECT count(*) FROM report_comments c LEFT JOIN reports r ON r.id = c.report_id "
                "WHERE r.id IS NULL"
            )
        )
    assert persisted.source == "agent"
    assert str(persisted.actor_user_id) == owner["user"]["id"]
    assert str(persisted.agent_token_id) == agent_id
    assert remaining_archived == 2
    assert physical_remaining == 0
    assert orphan_comments == 0
    with TestClient(app) as client:
        assert client.delete(f"/api/history/tasks/{archived_task_id}", headers=owner_headers).status_code == 204
    with create_engine(postgres_database).connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM report_comments")) == 0
