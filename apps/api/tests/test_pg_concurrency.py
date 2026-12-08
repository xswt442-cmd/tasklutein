"""PostgreSQL concurrency and atomicity integration checks."""
import threading
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from alembic import command
from app.main import app
from fastapi.testclient import TestClient
from pg_helpers import (
    activity_page,
    alembic_config,
    create_report,
    create_task,
    new_identity,
    require_postgres_url,
    task_counts,
)
from sqlalchemy import create_engine, text

require_postgres_url()


def test_postgres_activity_insert_failure_rolls_back_task_update(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app, raise_server_exceptions=False) as client:
        headers, _identity = new_identity(client, "activity-failure")
        task = create_task(client, headers)
        task_id = task["id"]
        trigger_suffix = uuid4().hex
        function_name = f"reject_task_update_activity_{trigger_suffix}"
        trigger_name = f"reject_task_update_activity_{trigger_suffix}"
        with create_engine(postgres_database).begin() as connection:
            connection.execute(
                text(
                    f"CREATE FUNCTION {function_name}() RETURNS trigger LANGUAGE plpgsql AS $$ "
                    "BEGIN IF NEW.event_type = 'task.updated' THEN RAISE EXCEPTION 'forced activity failure'; "
                    "END IF; RETURN NEW; END $$"
                )
            )
            connection.execute(
                text(
                    f"CREATE TRIGGER {trigger_name} BEFORE INSERT ON activities "
                    f"FOR EACH ROW EXECUTE FUNCTION {function_name}()"
                )
            )
        try:
            failed = client.patch(
                f"/api/tasks/{task_id}", headers=headers,
                json={"title": f"Rollback {uuid4().hex}", "expected_version": task["version"]}
            )
            assert failed.status_code == 500
        finally:
            with create_engine(postgres_database).begin() as connection:
                connection.execute(text(f"DROP TRIGGER IF EXISTS {trigger_name} ON activities"))
                connection.execute(text(f"DROP FUNCTION IF EXISTS {function_name}()"))

        after_failure = client.get(f"/api/tasks/{task_id}", headers=headers)
        assert after_failure.status_code == 200
        assert after_failure.json()["task"] == task
        assert activity_page(client, headers, task_id)["total"] == 1


def test_postgres_concurrent_report_and_archive_leave_consistent_history(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "archive-race")
        task = create_task(client, headers)
        task_id = task["id"]
        existing_report = create_report(client, headers, task_id)

    barrier = threading.Barrier(2)
    racing_content = f"Racing report {uuid4().hex}"

    def create_racing_report():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.post(
                f"/api/tasks/{task_id}/reports", headers=headers, json={"content": racing_content}
            )

    def archive_task():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.delete(f"/api/tasks/{task_id}", headers=headers, params={"history": "keep"})

    with ThreadPoolExecutor(max_workers=2) as executor:
        report_future = executor.submit(create_racing_report)
        archive_future = executor.submit(archive_task)
        report_response = report_future.result(timeout=30)
        archive_response = archive_future.result(timeout=30)

    assert archive_response.status_code == 204, archive_response.text
    assert report_response.status_code in {201, 404}, report_response.text
    with TestClient(app) as client:
        reports = client.get(f"/api/history/tasks/{task_id}/reports", headers=headers)
        assert reports.status_code == 200, reports.text
        assert reports.json()["total"] == (2 if report_response.status_code == 201 else 1)
        contents = {item["content"] for item in reports.json()["reports"]}
        expected_contents = {existing_report["content"]}
        if report_response.status_code == 201:
            expected_contents.add(racing_content)
        assert contents == expected_contents
        event_types = [event["event_type"] for event in activity_page(client, headers, task_id)["activities"]]
        assert event_types.count("task.deleted") == 1
        assert event_types.count("report.created") == (2 if report_response.status_code == 201 else 1)
        assert client.get(f"/api/tasks/{task_id}", headers=headers).status_code == 404

    with create_engine(postgres_database).connect() as connection:
        orphan_reports = connection.scalar(
            text("SELECT count(*) FROM reports r LEFT JOIN tasks t ON t.id = r.task_id WHERE t.id IS NULL")
        )
        orphan_activities = connection.scalar(
            text(
                "SELECT count(*) FROM activities a LEFT JOIN tasks t ON t.id = a.task_id "
                "WHERE t.id IS NULL OR a.workspace_id <> t.workspace_id"
            )
        )
    assert orphan_reports == 0
    assert orphan_activities == 0


def test_postgres_concurrent_task_update_and_archive_freeze_one_consistent_snapshot(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "update-archive-race")
        task = create_task(client, headers)
        task_id = task["id"]

    barrier = threading.Barrier(2)

    def update_task():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.patch(f"/api/tasks/{task_id}", headers=headers,
                                json={"status": "done", "expected_version": task["version"]})

    def archive_task():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.delete(f"/api/tasks/{task_id}", headers=headers, params={"history": "keep"})

    with ThreadPoolExecutor(max_workers=2) as executor:
        update_future = executor.submit(update_task)
        archive_future = executor.submit(archive_task)
        update_response = update_future.result(timeout=30)
        archive_response = archive_future.result(timeout=30)

    assert update_response.status_code in {200, 404}, update_response.text
    assert archive_response.status_code == 204, archive_response.text
    with TestClient(app) as client:
        snapshot = client.get(f"/api/history/tasks/{task_id}", headers=headers)
        assert snapshot.status_code == 200, snapshot.text
        expected_status = "done" if update_response.status_code == 200 else "todo"
        assert snapshot.json()["task"]["status"] == expected_status
        event_types = [event["event_type"] for event in activity_page(client, headers, task_id)["activities"]]
        assert event_types.count("task.created") == 1
        assert event_types.count("task.deleted") == 1
        assert event_types.count("task.status_changed") == (1 if update_response.status_code == 200 else 0)
        assert client.get(f"/api/tasks/{task_id}", headers=headers).status_code == 404


def test_postgres_same_version_task_updates_have_one_winner(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, _owner = new_identity(client, "version-race-owner")
        member_headers, _member = new_identity(client, "version-race-member")
        created_workspace = client.post("/api/workspaces", headers=owner_headers, json={"name": "Version race"})
        assert created_workspace.status_code == 201, created_workspace.text
        workspace_id = created_workspace.json()["workspace"]["id"]
        invitation = client.post(
            f"/api/workspaces/{workspace_id}/invitations", headers=owner_headers,
            json={"email": member_headers["X-Tasklutein-Access-Email"]},
        )
        assert invitation.status_code == 201, invitation.text
        accepted = client.post(
            f"/api/invitations/{invitation.json()['invitation']['id']}/accept", headers=member_headers
        )
        assert accepted.status_code == 200, accepted.text
        team_owner = {**owner_headers, "X-Tasklutein-Workspace-ID": workspace_id}
        team_member = {**member_headers, "X-Tasklutein-Workspace-ID": workspace_id}
        task = create_task(client, team_owner)
        task_id = task["id"]
        initial = client.get(f"/api/tasks/{task_id}", headers=team_member).json()["task"]
        assert initial["version"] == 1

    barrier = threading.Barrier(2)

    def update(headers: dict[str, str], title: str):
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.patch(
                f"/api/tasks/{task_id}", headers=headers,
                json={"title": title, "expected_version": initial["version"]},
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        outcomes = list(executor.map(
            lambda args: update(*args),
            ((team_owner, "Owner versioned update"), (team_member, "Member versioned update")),
        ))

    assert sorted(response.status_code for response in outcomes) == [200, 409]
    conflict = next(response for response in outcomes if response.status_code == 409)
    assert conflict.json()["code"] == "task_version_conflict"
    assert conflict.json()["latest_task"]["version"] == 2
    with TestClient(app) as client:
        final = client.get(f"/api/tasks/{task_id}", headers=team_owner).json()["task"]
        activities = activity_page(client, team_owner, task_id)
    assert final["version"] == 2
    assert final["title"] in {"Owner versioned update", "Member versioned update"}
    assert activities["total"] == 2
    assert sum(event["event_type"] == "task.updated" for event in activities["activities"]) == 1


def test_postgres_member_removal_racing_assignee_update_keeps_version_and_history_consistent(
    postgres_database: str,
):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, _owner = new_identity(client, "assignee-race-owner")
        member_headers, member = new_identity(client, "assignee-race-member")
        workspace = client.post("/api/workspaces", headers=owner_headers, json={"name": "Removal race"})
        assert workspace.status_code == 201, workspace.text
        workspace_id = workspace.json()["workspace"]["id"]
        invitation = client.post(
            f"/api/workspaces/{workspace_id}/invitations", headers=owner_headers,
            json={"email": member_headers["X-Tasklutein-Access-Email"]},
        )
        assert invitation.status_code == 201, invitation.text
        assert client.post(
            f"/api/invitations/{invitation.json()['invitation']['id']}/accept", headers=member_headers
        ).status_code == 200
        team_owner = {**owner_headers, "X-Tasklutein-Workspace-ID": workspace_id}
        task = create_task(client, team_owner)
        task_id = task["id"]

    barrier = threading.Barrier(2)

    def assign_member():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.patch(
                f"/api/tasks/{task_id}", headers=team_owner,
                json={"assignee_user_id": member["user"]["id"], "expected_version": task["version"]},
            )

    def remove_member():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.delete(
                f"/api/workspaces/{workspace_id}/members/{member['user']['id']}", headers=owner_headers
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        assign_future = executor.submit(assign_member)
        remove_future = executor.submit(remove_member)
        assignment = assign_future.result(timeout=30)
        removal = remove_future.result(timeout=30)

        assert assignment.status_code in {200, 404}, assignment.text
    assert removal.status_code == 204, removal.text
    with TestClient(app) as client:
        current = client.get(f"/api/tasks/{task_id}", headers=team_owner).json()["task"]
        events = activity_page(client, team_owner, task_id)
        assert client.get("/api/tasks", headers={**member_headers, "X-Tasklutein-Workspace-ID": workspace_id}).status_code == 404

    assert current["assignee_user_id"] is None
    if assignment.status_code == 200:
        assert current["version"] == 3
        assert events["total"] == 3
    else:
        assert current["version"] == 1
        assert events["total"] == 1
    assert sum(event["event_type"] == "task.updated" for event in events["activities"]) == current["version"] - 1


def test_postgres_concurrent_report_and_physical_delete_remove_the_whole_group(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "delete-race")
        task = create_task(client, headers)
        task_id = task["id"]
        create_report(client, headers, task_id)

    barrier = threading.Barrier(2)

    def create_racing_report():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.post(
                f"/api/tasks/{task_id}/reports", headers=headers, json={"content": f"Race delete {uuid4().hex}"}
            )

    def delete_task_and_history():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.delete(f"/api/tasks/{task_id}", headers=headers, params={"history": "delete"})

    with ThreadPoolExecutor(max_workers=2) as executor:
        report_future = executor.submit(create_racing_report)
        delete_future = executor.submit(delete_task_and_history)
        report_response = report_future.result(timeout=30)
        delete_response = delete_future.result(timeout=30)

    assert delete_response.status_code == 204, delete_response.text
    assert report_response.status_code in {201, 404}, report_response.text
    assert task_counts(postgres_database, task_id) == (0, 0, 0)
    with TestClient(app) as client:
        assert client.get(f"/api/tasks/{task_id}", headers=headers).status_code == 404
        assert client.get(f"/api/history/tasks/{task_id}", headers=headers).status_code == 404
        assert client.get("/api/activity", headers=headers, params={"task_id": task_id}).json()["total"] == 0


def test_postgres_concurrent_report_comment_and_archive_leave_consistent_history(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        headers, _identity = new_identity(client, "report-comment-archive-race")
        task = create_task(client, headers)
        report = create_report(client, headers, task["id"])

    barrier = threading.Barrier(2)

    def add_comment():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.post(
                f"/api/reports/{report['id']}/comments",
                headers=headers,
                json={"content": f"Comment racing archive {uuid4().hex}"},
            )

    def archive_task():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.delete(f"/api/tasks/{task['id']}", headers=headers, params={"history": "keep"})

    with ThreadPoolExecutor(max_workers=2) as executor:
        comment_future = executor.submit(add_comment)
        archive_future = executor.submit(archive_task)
        comment_response = comment_future.result(timeout=30)
        archive_response = archive_future.result(timeout=30)

    assert comment_response.status_code in {201, 409}, comment_response.text
    assert archive_response.status_code == 204, archive_response.text
    with TestClient(app) as client:
        comments = client.get(f"/api/reports/{report['id']}/comments", headers=headers)
        assert comments.status_code == 200, comments.text
        assert comments.json()["total"] == (1 if comment_response.status_code == 201 else 0)
    with create_engine(postgres_database).connect() as connection:
        orphan_comments = connection.scalar(
            text(
                "SELECT count(*) FROM report_comments c LEFT JOIN reports r ON r.id = c.report_id "
                "WHERE r.id IS NULL"
            )
        )
        task_is_archived = connection.scalar(
            text("SELECT archived_at IS NOT NULL FROM tasks WHERE id = :task_id"),
            {"task_id": task["id"]},
        )
    assert orphan_comments == 0
    assert task_is_archived is True


def test_postgres_concurrent_agent_token_create_and_member_removal_never_revives_key(postgres_database: str):
    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, _ = new_identity(client, "token-race-owner")
        member_headers, _ = new_identity(client, "token-race-member")
        member_user = client.get("/api/me", headers=member_headers).json()["user"]
        workspace_id = client.post(
            "/api/workspaces", headers=owner_headers, json={"name": f"Race Team {uuid4().hex}"}
        ).json()["workspace"]["id"]
        invitation_id = client.post(
            f"/api/workspaces/{workspace_id}/invitations",
            headers=owner_headers,
            json={"email": member_user["email"]},
        ).json()["invitation"]["id"]
        assert client.post(f"/api/invitations/{invitation_id}/accept", headers=member_headers).status_code == 200

    barrier = threading.Barrier(2)
    team_member_headers = {**member_headers, "X-Tasklutein-Workspace-ID": workspace_id}

    def create_token():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.post(
                "/api/agent-tokens",
                headers=team_member_headers,
                json={"name": f"Racing key {uuid4().hex}"},
            )

    def remove_member():
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.delete(
                f"/api/workspaces/{workspace_id}/members/{member_user['id']}",
                headers=owner_headers,
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        token_future = executor.submit(create_token)
        remove_future = executor.submit(remove_member)
        token_response = token_future.result(timeout=30)
        remove_response = remove_future.result(timeout=30)

    assert remove_response.status_code == 204, remove_response.text
    assert token_response.status_code in {201, 403, 404}, token_response.text

    with TestClient(app) as client:
        reinvite_id = client.post(
            f"/api/workspaces/{workspace_id}/invitations",
            headers=owner_headers,
            json={"email": member_user["email"]},
        ).json()["invitation"]["id"]
        assert client.post(f"/api/invitations/{reinvite_id}/accept", headers=member_headers).status_code == 200

        if token_response.status_code == 201:
            secret = token_response.json()["secret"]
            whoami = client.get(
                "/api/agent/whoami",
                headers={
                    "X-Tasklutein-Gateway": owner_headers["X-Tasklutein-Gateway"],
                    "Authorization": f"Bearer {secret}",
                },
            )
            assert whoami.status_code == 401, whoami.text

    with create_engine(postgres_database).connect() as connection:
        remaining_tokens = connection.scalar(
            text(
                "SELECT count(*) FROM agent_tokens "
                "WHERE workspace_id = :wid AND created_by = :uid"
            ),
            {"wid": workspace_id, "uid": member_user["id"]},
        )
    assert remaining_tokens == 0


def test_postgres_interleaved_agent_token_create_and_member_removal_serialized(postgres_database: str):
    import time

    from app.models import AgentToken
    from sqlalchemy import event

    command.upgrade(alembic_config(), "head")
    with TestClient(app) as client:
        owner_headers, _ = new_identity(client, "token-interleave-owner")
        member_headers, _ = new_identity(client, "token-interleave-member")
        member_user = client.get("/api/me", headers=member_headers).json()["user"]
        workspace_id = client.post(
            "/api/workspaces", headers=owner_headers, json={"name": f"Interleave {uuid4().hex}"}
        ).json()["workspace"]["id"]
        invitation_id = client.post(
            f"/api/workspaces/{workspace_id}/invitations",
            headers=owner_headers,
            json={"email": member_user["email"]},
        ).json()["invitation"]["id"]
        assert client.post(f"/api/invitations/{invitation_id}/accept", headers=member_headers).status_code == 200

    token_inserting = threading.Event()
    remove_launched = threading.Event()
    lock_wait_detected = threading.Event()
    probe_engine = create_engine(postgres_database, isolation_level="AUTOCOMMIT")
    team_member_headers = {**member_headers, "X-Tasklutein-Workspace-ID": workspace_id}

    def before_insert_listener(_mapper, _connection, target):
        if str(target.workspace_id) == workspace_id and str(target.created_by) == member_user["id"]:
            token_inserting.set()
            assert remove_launched.wait(timeout=15)
            deadline = time.monotonic() + 15.0
            with probe_engine.connect() as probe_conn:
                while time.monotonic() < deadline:
                    waiting = probe_conn.scalar(
                        text(
                            "SELECT count(*) FROM pg_stat_activity "
                            "WHERE datname = current_database() "
                            "AND state = 'active' "
                            "AND wait_event_type = 'Lock' "
                            "AND query LIKE '%workspace_members%'"
                        )
                    )
                    if waiting and waiting > 0:
                        lock_wait_detected.set()
                        return
                    time.sleep(0.01)
            raise AssertionError("Timed out waiting for remove_member to block on workspace_members lock")

    event.listen(AgentToken, "before_insert", before_insert_listener)
    try:
        def create_token():
            with TestClient(app) as client:
                return client.post(
                    "/api/agent-tokens",
                    headers=team_member_headers,
                    json={"name": f"Interleaved key {uuid4().hex}"},
                )

        def remove_member():
            with TestClient(app) as client:
                assert token_inserting.wait(timeout=15)
                remove_launched.set()
                return client.delete(
                    f"/api/workspaces/{workspace_id}/members/{member_user['id']}",
                    headers=owner_headers,
                )

        with ThreadPoolExecutor(max_workers=2) as executor:
            token_future = executor.submit(create_token)
            remove_future = executor.submit(remove_member)
            token_response = token_future.result(timeout=30)
            remove_response = remove_future.result(timeout=30)
    finally:
        event.remove(AgentToken, "before_insert", before_insert_listener)
        probe_engine.dispose()

    assert lock_wait_detected.is_set()

    assert remove_response.status_code == 204, remove_response.text
    assert token_response.status_code == 201, token_response.text
    secret = token_response.json()["secret"]

    with TestClient(app) as client:
        reinvite_id = client.post(
            f"/api/workspaces/{workspace_id}/invitations",
            headers=owner_headers,
            json={"email": member_user["email"]},
        ).json()["invitation"]["id"]
        assert client.post(f"/api/invitations/{reinvite_id}/accept", headers=member_headers).status_code == 200
        whoami = client.get(
            "/api/agent/whoami",
            headers={
                "X-Tasklutein-Gateway": owner_headers["X-Tasklutein-Gateway"],
                "Authorization": f"Bearer {secret}",
            },
        )
        assert whoami.status_code == 401, whoami.text
