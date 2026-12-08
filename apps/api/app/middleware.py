"""Pure ASGI gateway verification, request-size limiting, and request logging middleware."""
import hmac
import json
import os
from hashlib import sha256
from time import perf_counter
from uuid import UUID, uuid4

from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .errors import logger

MAX_REST_REQUEST_BYTES = 64 * 1024
_BODY_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class GatewayMiddleware:
    """Enforce gateway secret, request ID, body size limit, and security headers."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def _send_early_json(
        self,
        *,
        status_code: int,
        detail: str,
        request_id: str,
        started: float,
        scope: Scope,
        send: Send,
    ) -> None:
        response = JSONResponse(
            {"detail": detail, "code": detail, "request_id": request_id},
            status_code=status_code,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Request-ID": request_id,
            },
        )
        await response(scope, _empty_receive, send)
        logger.info(json.dumps({
            "event": "request_complete",
            "request_id": request_id,
            "method": scope.get("method", ""),
            "route": "unmatched",
            "status": status_code,
            "duration_ms": round((perf_counter() - started) * 1000, 2),
        }, separators=(",", ":")))

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = perf_counter()
        path = scope.get("path", "")
        method = scope.get("method", "GET")
        headers = Headers(scope=scope)
        state = scope.setdefault("state", {})

        is_api = path.startswith("/api/")
        gateway_verified = False
        if is_api:
            # Fail closed when EDGE_GATEWAY_TOKEN is missing, placeholder, or too short.
            expected = os.getenv("EDGE_GATEWAY_TOKEN")
            if not expected or len(expected) < 32 or expected.startswith("REPLACE_WITH"):
                await self._send_early_json(
                    status_code=503,
                    detail="gateway_not_configured",
                    request_id=str(uuid4()),
                    started=started,
                    scope=scope,
                    send=send,
                )
                return
            supplied = headers.get("X-Tasklutein-Gateway", "")
            left = sha256(supplied.encode("utf-8")).digest()
            right = sha256(expected.encode("utf-8")).digest()
            if not supplied or not hmac.compare_digest(left, right):
                await self._send_early_json(
                    status_code=403,
                    detail="invalid_gateway",
                    request_id=str(uuid4()),
                    started=started,
                    scope=scope,
                    send=send,
                )
                return
            gateway_verified = True

        state["gateway_verified"] = gateway_verified
        supplied_request_id = headers.get("X-Request-ID", "")
        try:
            request_id = str(UUID(supplied_request_id)) if gateway_verified and supplied_request_id else str(uuid4())
        except ValueError:
            request_id = str(uuid4())
        state["request_id"] = request_id

        app_receive = receive
        if is_api:
            content_length = headers.get("content-length")
            if content_length and content_length.isdecimal() and int(content_length) > MAX_REST_REQUEST_BYTES:
                await self._send_early_json(
                    status_code=413,
                    detail="request_too_large",
                    request_id=request_id,
                    started=started,
                    scope=scope,
                    send=send,
                )
                return

            if method in _BODY_METHODS:
                chunks: list[bytes] = []
                total_bytes = 0
                disconnected = False
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        disconnected = True
                        break
                    if message["type"] != "http.request":
                        continue
                    chunk = message.get("body", b"")
                    total_bytes += len(chunk)
                    if total_bytes > MAX_REST_REQUEST_BYTES:
                        await self._send_early_json(
                            status_code=413,
                            detail="request_too_large",
                            request_id=request_id,
                            started=started,
                            scope=scope,
                            send=send,
                        )
                        return
                    if chunk:
                        chunks.append(chunk)
                    if not message.get("more_body", False):
                        break

                if disconnected:
                    return

                buffered = b"".join(chunks)
                sent_body = False

                async def replay_receive() -> Message:
                    nonlocal sent_body
                    if not sent_body:
                        sent_body = True
                        return {"type": "http.request", "body": buffered, "more_body": False}
                    return await receive()

                app_receive = replay_receive

        response_status = 500

        async def wrapped_send(message: Message) -> None:
            nonlocal response_status
            if message["type"] == "http.response.start":
                response_status = message["status"]
                mutable_headers = MutableHeaders(scope=message)
                if is_api:
                    mutable_headers["Cache-Control"] = "no-store"
                mutable_headers["X-Content-Type-Options"] = "nosniff"
                mutable_headers["X-Request-ID"] = request_id
            await send(message)

        await self.app(scope, app_receive, wrapped_send)

        if is_api:
            route = scope.get("route")
            route_path = getattr(route, "path", "unmatched")
            logger.info(json.dumps({
                "event": "request_complete",
                "request_id": request_id,
                "method": method,
                "route": route_path,
                "status": response_status,
                "duration_ms": round((perf_counter() - started) * 1000, 2),
            }, separators=(",", ":")))


async def _empty_receive() -> Message:
    return {"type": "http.disconnect"}
