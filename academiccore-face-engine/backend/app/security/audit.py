from __future__ import annotations

import logging
from typing import Any

security_logger = logging.getLogger("academiccore.face_engine.security")


def emit_security_audit_event(
    *,
    event_type: str,
    outcome: str,
    endpoint: str,
    actor_user_id: str | None = None,
    actor_role: str | None = None,
    section_id: str | None = None,
    department_id: str | None = None,
    reason: str | None = None,
) -> None:
    """
    Log a structured security audit event strictly without biometric data, photos, or tokens.
    """
    event: dict[str, Any] = {
        "event_type": event_type,
        "outcome": outcome,
        "endpoint": endpoint,
        "actor_user_id": actor_user_id or "anonymous",
        "actor_role": actor_role or "none",
    }
    if section_id:
        event["section_id"] = section_id
    if department_id:
        event["department_id"] = department_id
    if reason:
        event["reason"] = reason[:160]

    level = logging.WARNING if outcome in ("DENIED", "RATE_LIMITED", "FAILED") else logging.INFO
    security_logger.log(
        level,
        "Security audit event: %s (%s) endpoint=%s",
        event_type,
        outcome,
        endpoint,
        extra={"security_event": event},
    )
