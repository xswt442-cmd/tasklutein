"""Centralized exception handlers and structured API error logging."""
import json
import logging
import re
import traceback
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi import status as http_status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("tasklutein.api")
logger.setLevel(logging.INFO)
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.setLevel(logging.INFO)
    logger.addHandler(handler)
logger.propagate = False

_SAFE_ERROR_CODE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")


def request_id_for(request: Request) -> str:
    request_id = getattr(request.state, "request_id", None)
    return request_id if request_id else str(uuid4())


def error_code(detail: object, status_code: int | None = None) -> str:
    if isinstance(detail, str) and _SAFE_ERROR_CODE.fullmatch(detail):
        return detail
    if status_code == http_status.HTTP_404_NOT_FOUND:
        return "not_found"
    if status_code == http_status.HTTP_405_METHOD_NOT_ALLOWED:
        return "method_not_allowed"
    return "request_error"


def register_exception_handlers(app: FastAPI) -> None:
    async def handle_http_error(request: Request, exc: StarletteHTTPException):
        request_id = request_id_for(request)
        code = error_code(exc.detail, exc.status_code)
        payload: dict[str, object] = {"detail": exc.detail, "code": code, "request_id": request_id}
        if isinstance(exc.detail, dict) and exc.detail.get("code") == "task_version_conflict":
            payload["detail"] = "task_version_conflict"
            payload["code"] = "task_version_conflict"
            payload["latest_task"] = exc.detail.get("latest_task")
        return JSONResponse(
            payload,
            status_code=exc.status_code,
            headers=exc.headers,
        )

    app.add_exception_handler(StarletteHTTPException, handle_http_error)
    app.add_exception_handler(HTTPException, handle_http_error)

    @app.exception_handler(OperationalError)
    async def handle_database_unavailable(request: Request, _exc: OperationalError):
        request_id = request_id_for(request)
        return JSONResponse(
            {"detail": "database_unavailable", "code": "database_unavailable", "request_id": request_id},
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Request-ID": request_id,
            },
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError):
        request_id = request_id_for(request)
        details = [
            {
                "type": str(error.get("type", "value_error")),
                "loc": [str(part) for part in error.get("loc", ())],
                "msg": str(error.get("msg", "Invalid input")),
            }
            for error in exc.errors()
        ]
        return JSONResponse(
            {"detail": details, "code": "validation_error", "request_id": request_id},
            status_code=http_status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception):
        request_id = request_id_for(request)
        frames = "".join(traceback.format_tb(exc.__traceback__, limit=15))
        logger.error(json.dumps({
            "event": "request_failed",
            "request_id": request_id,
            "method": request.method,
            "status": http_status.HTTP_500_INTERNAL_SERVER_ERROR,
            "exc_type": type(exc).__name__,
            "traceback": frames,
        }, separators=(",", ":")))
        return JSONResponse(
            {"detail": "internal_error", "code": "internal_error", "request_id": request_id},
            status_code=http_status.HTTP_500_INTERNAL_SERVER_ERROR,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Request-ID": request_id,
            },
        )
