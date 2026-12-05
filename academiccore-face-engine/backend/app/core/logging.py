import contextvars
import json
import logging
import sys
from datetime import datetime, timezone

correlation_id_ctx: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "correlation_id", default=None
)


class StructuredJsonFormatter(logging.Formatter):
    """Formats log records as single-line structured JSON with request correlation ID."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        correlation_id = correlation_id_ctx.get()
        if correlation_id:
            payload["correlation_id"] = correlation_id
        if hasattr(record, "security_event") and isinstance(record.security_event, dict):
            payload["security_event"] = record.security_event
        if record.exc_info and record.exc_info[0] is not None:
            payload["exception"] = record.exc_info[0].__name__
        return json.dumps(payload, ensure_ascii=True)


def configure_logging(log_level: str = "INFO") -> logging.Logger:
    """Configure root and application loggers with structured formatting."""
    level = getattr(logging, log_level.upper(), logging.INFO)

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(StructuredJsonFormatter())

    app_logger = logging.getLogger("academiccore.face_engine")
    app_logger.setLevel(level)
    app_logger.handlers.clear()
    app_logger.addHandler(handler)
    app_logger.propagate = False

    sec_logger = logging.getLogger("academiccore.face_engine.security")
    sec_logger.setLevel(level)
    sec_logger.handlers.clear()
    sec_logger.addHandler(handler)
    sec_logger.propagate = False

    for uvicorn_logger_name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uv_logger = logging.getLogger(uvicorn_logger_name)
        uv_logger.setLevel(level)

    return app_logger
