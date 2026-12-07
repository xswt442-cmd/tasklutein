import io
import json
from datetime import UTC, datetime

from app.main import app, logger
from app.models import User
from conftest import (
    GATEWAY_TOKEN,
    agent_headers,
    gateway_headers,
    issue_agent_key,
    user_headers,
)
from fastapi.testclient import TestClient
from sqlalchemy import select, text


def test_health_and_auth(client: TestClient):
    assert client.get("/api/health", headers=gateway_headers()).json()["status"] == "ok"

    missing = client.get("/api/tasks", headers=gateway_headers())
    assert missing.status_code == 401
    invalid = client.get(
        "/api/tasks",
        headers={**user_headers(), "X-Tasklutein-Access-Subject": "unbootstrapped"},
    )
    assert invalid.status_code == 401

    assert client.get("/api/tasks", headers=user_headers()).json() == {
        "tasks": [], "total": 0, "limit": 200, "offset": 0
    }
    assert client.get("/api/tasks", headers=agent_headers("tlu_invalid")).status_code == 401
    assert client.get("/api/ready", headers=user_headers()).json() == {"status": "ready"}

    non_bearer = client.get(
        "/api/tasks",
        headers={**gateway_headers(), "Authorization": "Basic dXNlcjpwYXNz"},
    )
    assert non_bearer.status_code == 401
    assert non_bearer.headers.get("WWW-Authenticate") == "Bearer"


def test_api_generates_request_ids_and_rejects_forged_origin_ids(client: TestClient):
    headers_with_invalid_id = {**user_headers(), "X-Request-ID": "caller-supplied"}
    response = client.get("/api/tasks", headers=headers_with_invalid_id)
    assert response.status_code == 200
    assert response.headers["X-Request-ID"] != "caller-supplied"
    assert response.json()["tasks"] == []

    response = client.get("/api/tasks", headers={**gateway_headers(), "X-Request-ID": "caller-supplied"})
    assert response.status_code == 401
    assert response.headers["X-Request-ID"] != "caller-supplied"


def test_request_completion_is_written_to_stderr(client: TestClient):
    handler = logger.handlers[0]
    original_stream = handler.stream
    capture = io.StringIO()
    handler.setStream(capture)
    try:
        response = client.get("/api/health", headers=gateway_headers())
    finally:
        handler.setStream(original_stream)
    assert response.status_code == 200

    output = capture.getvalue()
    events = [line for line in output.splitlines() if '"event":"request_complete"' in line]
    assert events
    assert '"request_id":"' + response.headers["X-Request-ID"] + '"' in events[-1]
    assert '"route":"/api/health"' in events[-1]
    assert '"status":200' in events[-1]


def test_api_errors_include_safe_codes_and_request_ids(client: TestClient):
    missing = client.get(
        "/api/tasks/00000000-0000-4000-8000-000000000001",
        headers=user_headers(),
    )
    assert missing.status_code == 404
    assert missing.json()["detail"] == "task_not_found"
    assert missing.json()["code"] == "task_not_found"
    assert missing.json()["request_id"] == missing.headers["X-Request-ID"]

    unmatched = client.get("/api/does-not-exist", headers=user_headers())
    assert unmatched.status_code == 404
    assert set(unmatched.json().keys()) == {"detail", "code", "request_id"}
    assert unmatched.json()["request_id"] == unmatched.headers["X-Request-ID"]

    wrong_method = client.delete("/api/health", headers=user_headers())
    assert wrong_method.status_code == 405
    assert set(wrong_method.json().keys()) == {"detail", "code", "request_id"}
    assert wrong_method.json()["request_id"] == wrong_method.headers["X-Request-ID"]

    invalid = client.post(
        "/api/tasks",
        headers=user_headers(),
        json={"title": "Sensitive title that exceeds the allowed field length " + "x" * 120},
    )
    assert invalid.status_code == 422
    assert invalid.json()["code"] == "validation_error"
    assert invalid.json()["request_id"] == invalid.headers["X-Request-ID"]
    assert "input" not in str(invalid.json()["detail"])
    assert "Sensitive title" not in str(invalid.json())


def test_unhandled_500_logs_exc_type_and_sanitized_traceback(client: TestClient):
    with app.state.test_session_factory() as db:
        db.execute(
            text(
                "CREATE TRIGGER fail_task_insert BEFORE INSERT ON tasks "
                "BEGIN SELECT RAISE(ABORT, 'boom'); END"
            )
        )
        db.commit()

    handler = logger.handlers[0]
    original_stream = handler.stream
    capture = io.StringIO()
    handler.setStream(capture)
    try:
        with TestClient(app, raise_server_exceptions=False) as failing_client:
            res = failing_client.post(
                "/api/tasks",
                headers=user_headers(),
                json={"title": "Trigger 500"},
            )
    finally:
        handler.setStream(original_stream)
        with app.state.test_session_factory() as db:
            db.execute(text("DROP TRIGGER IF EXISTS fail_task_insert"))
            db.commit()

    assert res.status_code == 500
    assert res.json()["code"] == "internal_error"
    output = capture.getvalue()
    assert GATEWAY_TOKEN not in output
    failed_lines = [line for line in output.splitlines() if '"event":"request_failed"' in line]
    assert failed_lines
    payload = json.loads(failed_lines[-1])
    assert payload["request_id"] == res.json()["request_id"]
    assert payload["status"] == 500
    assert payload["exc_type"]
    assert payload["traceback"]


def test_identity_validation_and_origin_csrf_rejection(client: TestClient):
    malformed_identity = {
        **user_headers(),
        "X-Tasklutein-Access-Email": "not-an-email",
    }
    assert client.get("/api/tasks", headers=malformed_identity).status_code == 401

    disallowed_origin = user_headers(origin="https://attacker.example")
    response = client.post("/api/tasks", headers=disallowed_origin, json={"title": "blocked"})
    assert response.status_code == 403
    assert response.json()["code"] == "origin_not_allowed"

    no_origin = user_headers()
    no_origin.pop("Origin")
    assert client.post("/api/tasks", headers=no_origin, json={"title": "blocked"}).status_code == 403


def test_disabled_user_rejects_user_and_agent_credentials(client: TestClient):
    secret = issue_agent_key(client, "Disabled owner Agent")
    factory = app.state.test_session_factory
    with factory.begin() as db:
        user = db.scalar(select(User).where(User.access_subject == "local-test-user"))
        assert user is not None
        user.disabled_at = datetime.now(UTC)

    assert client.get("/api/tasks", headers=user_headers()).status_code == 403
    assert client.get("/api/tasks", headers=agent_headers(secret)).status_code == 403
    bootstrap = client.post("/api/session/bootstrap", headers=user_headers())
    assert bootstrap.status_code == 403
    assert bootstrap.json()["code"] == "user_disabled"


def test_validation(client: TestClient):
    assert client.post("/api/tasks", headers=user_headers(), json={"title": " "}).status_code == 422
    assert client.post("/api/tasks", headers=user_headers(), json={"title": "ok", "source": "agent"}).status_code == 422
    created = client.post("/api/tasks", headers=user_headers(), json={"title": "valid"})
    task_id = created.json()["task"]["id"]
    assert client.patch(
        "/api/tasks/" + task_id, headers=user_headers(), json={"expected_version": 1}
    ).status_code == 422
    assert client.post(
        "/api/tasks/" + task_id + "/reports",
        headers=user_headers(),
        json={"content": "report", "source": "agent"},
    ).status_code == 422
    assert client.get("/api/tasks", headers=user_headers(), params={"status": "unknown"}).status_code == 422


def test_utc_timestamps_end_with_z_across_endpoints(client: TestClient):
    issue_agent_key(client, "Timestamp Agent")
    client.post("/api/tasks", headers=user_headers(), json={"title": "Timestamp task"})

    me = client.get("/api/me", headers=user_headers()).json()
    assert me["user"]["created_at"].endswith("Z")
    assert me["workspace"]["created_at"].endswith("Z")

    tasks = client.get("/api/tasks", headers=user_headers()).json()["tasks"]
    assert tasks[0]["created_at"].endswith("Z")
    assert tasks[0]["updated_at"].endswith("Z")

    overview = client.get("/api/overview", headers=user_headers()).json()
    assert overview["generated_at"].endswith("Z")
    assert overview["recent_activities"][0]["occurred_at"].endswith("Z")

    tokens = client.get("/api/agent-tokens", headers=user_headers()).json()["tokens"]
    assert tokens[0]["created_at"].endswith("Z")

    activities = client.get("/api/activity", headers=user_headers()).json()["activities"]
    assert activities[0]["occurred_at"].endswith("Z")
