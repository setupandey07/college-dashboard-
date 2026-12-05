from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict

from app.config.settings import Settings, get_settings
from app.security.audit import emit_security_audit_event
from app.security.auth import AuthenticatedUser, RoleName
from app.security.rbac import enforce_scope_access, get_current_user, require_permissions

router = APIRouter(prefix="/auth", tags=["Authentication & RBAC"])


class AuthenticatedIdentityResponse(BaseModel):
    """Safe authenticated caller identity and server-resolved RBAC permissions."""

    model_config = ConfigDict(extra="forbid")

    user_id: str
    role: RoleName
    department_id: str | None
    assigned_section_ids: list[str]
    assigned_subject_ids: list[str] = []
    auth_provider: str = "hs256"
    permissions: list[str]
    expires_at: int
    correlation_id: str | None = None


class StudentSelfStatusResponse(BaseModel):
    """Non-biometric student self-check response demonstrating self-only RBAC isolation."""

    model_config = ConfigDict(extra="forbid")

    student_id: str
    viewer_role: RoleName
    phase: str
    biometric_enrollment_active: bool = False
    attendance_records_connected: bool = False


class RbacPolicySummaryResponse(BaseModel):
    """Current server-side configured role permissions summary (non-secret metadata)."""

    model_config = ConfigDict(extra="forbid")

    role_permissions: dict[str, list[str]]
    rate_limit_enabled: bool
    rate_limit_requests_per_minute: int
    group_rate_limit_requests_per_minute: int


@router.get(
    "/me",
    response_model=AuthenticatedIdentityResponse,
    summary="Inspect Verified Identity & Permissions",
    description="Validates Bearer token and returns authenticated identity, scope claims, and server RBAC permissions.",
)
async def read_current_identity(
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
) -> AuthenticatedIdentityResponse:
    emit_security_audit_event(
        event_type="IDENTITY_INSPECTED",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
    )
    return AuthenticatedIdentityResponse(
        user_id=user.user_id,
        role=user.role,
        department_id=user.department_id,
        assigned_section_ids=list(user.assigned_section_ids),
        assigned_subject_ids=list(user.assigned_subject_ids),
        auth_provider=user.auth_provider,
        permissions=sorted(user.permissions),
        expires_at=user.expires_at,
        correlation_id=getattr(request.state, "correlation_id", None),
    )


@router.get(
    "/policy",
    response_model=RbacPolicySummaryResponse,
    summary="Inspect Server RBAC Policy (Admin Only)",
    description="Returns active server-configured role permission matrix (requires system:configure).",
)
async def read_rbac_policy(
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("system:configure")),
    settings: Settings = Depends(get_settings),
) -> RbacPolicySummaryResponse:
    emit_security_audit_event(
        event_type="RBAC_POLICY_READ",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
    )
    return RbacPolicySummaryResponse(
        role_permissions=settings.rbac_role_permissions,
        rate_limit_enabled=settings.rate_limit_enabled,
        rate_limit_requests_per_minute=settings.rate_limit_requests_per_minute,
        group_rate_limit_requests_per_minute=settings.group_rate_limit_requests_per_minute,
    )


@router.get(
    "/students/{student_id}/self-status",
    response_model=StudentSelfStatusResponse,
    summary="Student Self-Only Status Check",
    description="Verifies STUDENT self-only access scope without exposing biometric data or touching Firestore.",
)
async def read_student_self_status(
    student_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_permissions("attendance:self_read")),
) -> StudentSelfStatusResponse:
    enforce_scope_access(
        user=user,
        endpoint=request.url.path,
        target_student_id=student_id,
    )
    emit_security_audit_event(
        event_type="STUDENT_SELF_STATUS_READ",
        outcome="ALLOWED",
        endpoint=request.url.path,
        actor_user_id=user.user_id,
        actor_role=user.role,
    )
    return StudentSelfStatusResponse(
        student_id=student_id.strip(),
        viewer_role=user.role,
        phase="4A-security-foundation",
        biometric_enrollment_active=False,
        attendance_records_connected=False,
    )
