"""Shared helpers and fixtures for disposable PostgreSQL integration tests."""
import os
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from app.database import get_session_factory
from app.main import app
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

GATEWAY_TOKEN = "gateway-postgres-test-token-" + "g" * 40
ACCESS_ISSUER = "https://access.example.test"
TEST_ORIGIN = "http://localhost:5173"
TEST_DATABASE_URL = os.getenv("TASKLUTEIN_TEST_DATABASE_URL")
REQUIRED = os.getenv("TASKLUTEIN_REQUIRE_POSTGRES") == "1"


def require_postgres_url():
    if not TEST_DATABASE_URL:
        if REQUIRED:
            raise RuntimeError("TASKLUTEIN_TEST_DATABASE_URL is required for PostgreSQL checks")
        pytest.skip("set TASKLUTEIN_TEST_DATABASE_URL to run PostgreSQL checks", allow_module_level=True)

    database_url = make_url(TEST_DATABASE_URL)
    if (
        database_url.get_backend_name() != "postgresql"
        or database_url.database != os.getenv("TASKLUTEIN_TEST_DATABASE_NAME")
        or not database_url.database
        or not database_url.database.endswith("_test")
        or database_url.host not in {"127.0.0.1", "localhost", "postgres"}
        or os.getenv("TASKLUTEIN_ALLOW_POSTGRES_TEST_RESET") != "1"
    ):
        raise RuntimeError("PostgreSQL checks require an explicitly resettable local database ending in _test")
    return database_url


def drop_test_schema(engine) -> None:
    with engine.begin() as connection:
        for table in (
            "activities", "report_comments", "report_reviews", "reports", "agent_tokens", "tasks",
            "workspace_invitations", "workspace_members", "workspaces", "users",
            "alembic_version",
        ):
            connection.execute(text(f"DROP TABLE IF EXISTS {table} CASCADE"))


def postgres_database_session(monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    require_postgres_url()
    engine = create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    drop_test_schema(engine)
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("EDGE_GATEWAY_TOKEN", GATEWAY_TOKEN)
    monkeypatch.setenv("WEB_ORIGINS", TEST_ORIGIN)
    for name in (
        "TASKLUTEIN_LEGACY_OWNER_ISSUER",
        "TASKLUTEIN_LEGACY_OWNER_SUBJECT",
        "TASKLUTEIN_LEGACY_OWNER_EMAIL",
        "TASKLUTEIN_LEGACY_TASKS_CONFIRM",
    ):
        monkeypatch.delenv(name, raising=False)
    get_session_factory.cache_clear()
    app.dependency_overrides.clear()
    try:
        yield TEST_DATABASE_URL
    finally:
        app.dependency_overrides.clear()
        get_session_factory.cache_clear()
        drop_test_schema(engine)
        engine.dispose()


def alembic_config() -> Config:
    return Config(str(Path(__file__).parents[1] / "alembic.ini"))


def user_headers(subject: str, email: str) -> dict[str, str]:
    return {
        "X-Tasklutein-Gateway": GATEWAY_TOKEN,
        "X-Tasklutein-Access-Issuer": ACCESS_ISSUER,
        "X-Tasklutein-Access-Subject": subject,
        "X-Tasklutein-Access-Email": email,
        "Origin": TEST_ORIGIN,
    }


def agent_headers(secret: str) -> dict[str, str]:
    return {"X-Tasklutein-Gateway": GATEWAY_TOKEN, "Authorization": f"Bearer {secret}"}


def bootstrap(client: TestClient, subject: str, email: str) -> dict:
    response = client.post("/api/session/bootstrap", headers=user_headers(subject, email))
    assert response.status_code == 200, response.text
    return response.json()


def issue_agent_key(client: TestClient, identity_headers: dict[str, str], name: str) -> tuple[str, str]:
    response = client.post("/api/agent-tokens", headers=identity_headers, json={"name": name})
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["secret"].startswith("tlu_")
    assert "secret" not in body["token"]
    return body["secret"], body["token"]["id"]


def new_identity(client: TestClient, label: str) -> tuple[dict[str, str], dict]:
    identity = uuid4().hex
    subject = f"{label}-{identity}"
    email = f"{label}-{identity}@example.test"
    return user_headers(subject, email), bootstrap(client, subject, email)


def create_task(client: TestClient, headers: dict[str, str]) -> dict:
    response = client.post(
        "/api/tasks",
        headers=headers,
        json={"title": f"Task {uuid4().hex}", "description": f"Description {uuid4().hex}"},
    )
    assert response.status_code == 201, response.text
    return response.json()["task"]


def create_report(client: TestClient, headers: dict[str, str], task_id: str) -> dict:
    content = f"Report {uuid4().hex}"
    response = client.post(f"/api/tasks/{task_id}/reports", headers=headers, json={"content": content})
    assert response.status_code == 201, response.text
    return response.json()["report"]


def activity_page(client: TestClient, headers: dict[str, str], task_id: str) -> dict:
    response = client.get("/api/activity", headers=headers, params={"task_id": task_id, "limit": 100})
    assert response.status_code == 200, response.text
    return response.json()


def task_counts(database_url: str, task_id: str) -> tuple[int, int, int]:
    with create_engine(database_url).connect() as connection:
        return connection.execute(
            text(
                "SELECT (SELECT count(*) FROM tasks WHERE id = :task_id), "
                "(SELECT count(*) FROM reports WHERE task_id = :task_id), "
                "(SELECT count(*) FROM activities WHERE task_id = :task_id)"
            ),
            {"task_id": task_id},
        ).one()
