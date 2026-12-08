import io
import json

from app.main import logger
from conftest import GATEWAY_TOKEN, gateway_headers, user_headers
from fastapi.testclient import TestClient


def _capture_api_logs(callback):
    handler = logger.handlers[0]
    original_stream = handler.stream
    capture = io.StringIO()
    handler.setStream(capture)
    try:
        result = callback()
    finally:
        handler.setStream(original_stream)
    return result, capture.getvalue()


def test_origin_gateway_enforces_an_independent_secret(client: TestClient, monkeypatch):
    secret = "gateway-" + "g" * 56
    monkeypatch.setenv("EDGE_GATEWAY_TOKEN", secret)
    browser_headers = user_headers()

    missing_gateway, log_output = _capture_api_logs(lambda: client.get("/api/health"))
    assert missing_gateway.status_code == 403
    assert missing_gateway.json()["code"] == "invalid_gateway"
    assert missing_gateway.json()["request_id"] == missing_gateway.headers["X-Request-ID"]
    assert missing_gateway.headers["X-Content-Type-Options"] == "nosniff"
    assert '"event":"request_complete"' in log_output
    assert '"status":403' in log_output
    assert client.get("/api/tasks", headers=browser_headers).status_code == 403

    headers = {**browser_headers, "X-Tasklutein-Gateway": "incorrect"}
    assert client.get("/api/tasks", headers=headers).status_code == 403

    headers["X-Tasklutein-Gateway"] = secret
    assert client.get("/api/tasks", headers=headers).status_code == 200
    assert client.get("/api/health", headers={"X-Tasklutein-Gateway": secret}).status_code == 200

    request_id = "00000000-0000-4000-8000-000000000001"
    traced = client.get(
        "/api/health",
        headers={"X-Tasklutein-Gateway": secret, "X-Request-ID": request_id},
    )
    assert traced.status_code == 200
    assert traced.headers["X-Request-ID"] == request_id


def test_gateway_fails_closed_on_short_or_missing_secret(client: TestClient, monkeypatch):
    monkeypatch.setenv("EDGE_GATEWAY_TOKEN", "short")
    response, log_output = _capture_api_logs(lambda: client.get("/api/health", headers=gateway_headers()))
    assert response.status_code == 503
    assert response.json()["code"] == "gateway_not_configured"
    assert response.json()["request_id"] == response.headers["X-Request-ID"]
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert '"status":503' in log_output

    monkeypatch.delenv("EDGE_GATEWAY_TOKEN", raising=False)
    missing_env, missing_log = _capture_api_logs(lambda: client.get("/api/health", headers=gateway_headers()))
    assert missing_env.status_code == 503
    assert missing_env.json()["code"] == "gateway_not_configured"
    assert missing_env.headers["X-Content-Type-Options"] == "nosniff"
    assert '"status":503' in missing_log


def test_origin_gateway_rejects_large_rest_bodies(client: TestClient, monkeypatch):
    gateway = "gateway-" + "g" * 56
    monkeypatch.setenv("EDGE_GATEWAY_TOKEN", gateway)
    headers = {**user_headers(), "X-Tasklutein-Gateway": gateway}
    response, log_output = _capture_api_logs(
        lambda: client.post(
            "/api/tasks",
            headers=headers,
            content="x" * (64 * 1024 + 1),
        )
    )
    assert response.status_code == 413
    assert response.json()["code"] == "request_too_large"
    assert response.json()["request_id"] == response.headers["X-Request-ID"]
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert '"status":413' in log_output


def test_origin_gateway_rejects_large_chunked_rest_bodies(client: TestClient, monkeypatch):
    gateway = "gateway-" + "g" * 56
    monkeypatch.setenv("EDGE_GATEWAY_TOKEN", gateway)
    headers = {**user_headers(), "X-Tasklutein-Gateway": gateway, "Content-Type": "application/json"}

    def oversized_chunks():
        yield b'{"title":"'
        for _ in range(17):
            yield b"a" * 4096
        yield b'"}'

    response, log_output = _capture_api_logs(
        lambda: client.post("/api/tasks", headers=headers, content=oversized_chunks())
    )
    assert response.status_code == 413
    assert response.json()["code"] == "request_too_large"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert '"status":413' in log_output


def test_cors_preflight_allows_put_without_gateway_header(client: TestClient):
    preflight = client.options(
        "/api/reports/00000000-0000-4000-8000-000000000001/review",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "Content-Type,X-Tasklutein-Workspace-ID",
        },
    )
    assert preflight.status_code == 200, preflight.text
    allowed_methods = [m.strip() for m in preflight.headers["access-control-allow-methods"].split(",")]
    assert "PUT" in allowed_methods
    assert json.loads('{"ok": true}')["ok"] is True


def test_gateway_fixture_uses_a_long_secret():
    assert len(GATEWAY_TOKEN) >= 32


def test_body_disconnect_aborts_before_invoking_app(monkeypatch):
    import asyncio

    from app.middleware import GatewayMiddleware

    monkeypatch.setenv("EDGE_GATEWAY_TOKEN", GATEWAY_TOKEN)
    called = False
    consumed = 0

    async def dummy_app(scope, receive, send):
        nonlocal called
        called = True

    middleware = GatewayMiddleware(dummy_app)
    messages = iter([
        {"type": "http.request", "body": b'{"title":"partial', "more_body": True},
        {"type": "http.disconnect"},
    ])

    async def receive():
        nonlocal consumed
        consumed += 1
        return next(messages)

    async def send(message):
        pass

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/tasks",
        "headers": [(b"x-tasklutein-gateway", GATEWAY_TOKEN.encode("utf-8"))],
    }
    asyncio.run(middleware(scope, receive, send))
    assert consumed == 2
    assert called is False
