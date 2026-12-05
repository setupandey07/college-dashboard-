from __future__ import annotations

from collections.abc import Callable

from fastapi import Depends, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config.settings import Settings, get_settings
from app.core.exceptions import AppError
from app.security.audit import emit_security_audit_event
from app.security.auth import (
    AuthenticatedUser,
    HS256TokenVerifier,
    normalize_department_code,
    normalize_section_code,
)
from app.security.firebase_admin_client import FirebaseAdminManager
from app.security.firebase_auth import FirebaseTokenVerifier

_bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    """Authenticate incoming request via Bearer token; fail closed when missing or invalid."""
    endpoint = request.url.path
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials.strip():
        emit_security_audit_event(
            event_type="AUTH_FAILURE",
            outcome="FAILED",
            endpoint=endpoint,
            reason="Missing or non-Bearer Authorization header.",
        )
        raise AppError(
            "Authentication credentials are required.",
            status_code=status.HTTP_401_UNAUTHORIZED,
            error_code="AUTHENTICATION_REQUIRED",
        )

    services = getattr(getattr(request.app, "state", None), "engine_services", None)
    if settings.auth_mode == "firebase":
        firebase_manager = (
            getattr(services, "firebase_manager", None)
            or FirebaseAdminManager(settings)
        )
        verifier = FirebaseTokenVerifier(settings, firebase_manager)
    elif settings.auth_mode == "hs256_isolated":
        if settings.environment in ("staging", "production"):
            raise AppError(
                "Isolated HS256 authentication mode is forbidden outside development.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="AUTH_NOT_CONFIGURED",
            )
        verifier = HS256TokenVerifier(settings)
    else:
        raise AppError(
            "Unsupported authentication mode configured on the server.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="AUTH_NOT_CONFIGURED",
        )

    try:
        return verifier.verify(credentials.credentials)
    except AppError as exc:
        emit_security_audit_event(
            event_type="AUTH_FAILURE",
            outcome="FAILED",
            endpoint=endpoint,
            reason=exc.error_code,
        )
        raise


def require_permissions(*required_permissions: str) -> Callable[..., AuthenticatedUser]:
    """Build a FastAPI dependency requiring authentication plus all listed RBAC permissions."""
    required = frozenset(required_permissions)

    def _dependency(
        request: Request,
        user: AuthenticatedUser = Depends(get_current_user),
    ) -> AuthenticatedUser:
        if not required.issubset(user.permissions):
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=request.url.path,
                actor_user_id=user.user_id,
                actor_role=user.role,
                reason=f"Missing required permission(s): {sorted(required - user.permissions)}",
            )
            raise AppError(
                "You do not have permission to perform this action.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="INSUFFICIENT_PERMISSIONS",
            )
        return user

    return _dependency


def _section_allowed(clean_section: str, allowed_sections: set[str] | tuple[str, ...]) -> bool:
    normalized = {normalize_section_code(sec) for sec in allowed_sections if sec}
    return clean_section in normalized or "ALL" in normalized


def enforce_scope_access(
    *,
    user: AuthenticatedUser,
    endpoint: str,
    section_id: str | None = None,
    department_id: str | None = None,
    subject_id: str | None = None,
    target_student_id: str | None = None,
) -> None:
    """Enforce server-side department, subject, section, and student-self isolation rules."""
    if user.role == "ADMIN":
        return

    if user.role == "STUDENT":
        if target_student_id is not None:
            candidate = target_student_id.strip()
            allowed_exact = {user.user_id}
            if user.student_doc_id:
                allowed_exact.add(user.student_doc_id)
            allowed_upper = {user.user_id.upper()}
            if user.roll_number:
                allowed_upper.add(user.roll_number.strip().upper())
            if candidate not in allowed_exact and candidate.upper() not in allowed_upper:
                emit_security_audit_event(
                    event_type="AUTHZ_DENIED",
                    outcome="DENIED",
                    endpoint=endpoint,
                    actor_user_id=user.user_id,
                    actor_role=user.role,
                    reason="Student attempted cross-student access.",
                )
                raise AppError(
                    "Students may access only their own records.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="CROSS_STUDENT_ACCESS_DENIED",
                )
        return

    clean_dept = normalize_department_code(department_id)
    if clean_dept:
        user_dept = normalize_department_code(user.department_id)
        if not user_dept or user_dept != clean_dept:
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=endpoint,
                actor_user_id=user.user_id,
                actor_role=user.role,
                department_id=clean_dept,
                reason="Cross-department access attempt denied.",
            )
            raise AppError(
                "Access denied for the requested department.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="CROSS_DEPARTMENT_ACCESS_DENIED",
            )

    clean_section = normalize_section_code(section_id)
    clean_subject = subject_id.strip().upper() if subject_id and subject_id.strip() else ""

    if clean_subject and user.role in ("FACULTY", "LAB_ASSISTANT"):
        allowed_subjects = {s.strip().upper() for s in user.assigned_subject_ids if s}
        if clean_subject not in allowed_subjects:
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=endpoint,
                actor_user_id=user.user_id,
                actor_role=user.role,
                section_id=clean_section or None,
                department_id=clean_dept or None,
                reason=f"Cross-subject access denied for subject '{clean_subject}'.",
            )
            raise AppError(
                "Access denied for unassigned subject.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="CROSS_SUBJECT_ACCESS_DENIED",
            )
        if clean_section and user.subject_section_map:
            subj_sections = dict(user.subject_section_map).get(clean_subject, ())
            if subj_sections and not _section_allowed(clean_section, subj_sections):
                emit_security_audit_event(
                    event_type="AUTHZ_DENIED",
                    outcome="DENIED",
                    endpoint=endpoint,
                    actor_user_id=user.user_id,
                    actor_role=user.role,
                    section_id=clean_section,
                    department_id=clean_dept or None,
                    reason=f"Access denied for subject '{clean_subject}' in section '{clean_section}'.",
                )
                raise AppError(
                    "Access denied for unassigned subject section.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="CROSS_SECTION_ACCESS_DENIED",
                )

    if clean_section:
        if user.role in ("FACULTY", "LAB_ASSISTANT") and not _section_allowed(
            clean_section, user.assigned_section_ids
        ):
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=endpoint,
                actor_user_id=user.user_id,
                actor_role=user.role,
                section_id=clean_section,
                reason=f"{user.role} attempted cross-section access.",
            )
            raise AppError(
                "Access denied for unassigned class section.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="CROSS_SECTION_ACCESS_DENIED",
            )
        if user.role == "HOD":
            if user.assigned_section_ids and not _section_allowed(
                clean_section, user.assigned_section_ids
            ):
                emit_security_audit_event(
                    event_type="AUTHZ_DENIED",
                    outcome="DENIED",
                    endpoint=endpoint,
                    actor_user_id=user.user_id,
                    actor_role=user.role,
                    section_id=clean_section,
                    reason="HOD attempted access outside authorized department sections.",
                )
                raise AppError(
                    "Access denied for requested section outside authorized scope.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="CROSS_SECTION_ACCESS_DENIED",
                )
