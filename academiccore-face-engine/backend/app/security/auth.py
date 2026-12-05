from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
from dataclasses import dataclass
from typing import Literal, Protocol, Sequence

from fastapi import status

from app.config.settings import Settings
from app.core.exceptions import AppError

RoleName = Literal["ADMIN", "HOD", "FACULTY", "LAB_ASSISTANT", "STUDENT"]
VALID_ROLES: frozenset[str] = frozenset({"ADMIN", "HOD", "FACULTY", "LAB_ASSISTANT", "STUDENT"})

_SECTION_PREFIX_RE = re.compile(r"^Section\s+", re.IGNORECASE)
_DEPT_PREFIX_RE = re.compile(r"^dept[-_]", re.IGNORECASE)


def normalize_section_code(section: str | None) -> str:
    """Normalize AcademicCore section labels (e.g. 'Section A' -> 'A', 'CS-3A' -> 'CS-3A')."""
    if not section:
        return ""
    cleaned = _SECTION_PREFIX_RE.sub("", str(section).strip()).strip().upper()
    if cleaned in {"ALL", "ALL SECTIONS"}:
        return "ALL"
    return cleaned


def normalize_department_code(department: str | None) -> str:
    """Normalize AcademicCore department code or identifier (e.g. 'dept-eee' -> 'EEE')."""
    if not department:
        return ""
    cleaned = _DEPT_PREFIX_RE.sub("", str(department).strip()).strip().upper()
    return cleaned


def map_academiccore_role(raw_role: object) -> RoleName | None:
    """Map AcademicCore Firestore user role string strictly without implicit privilege elevation."""
    if not isinstance(raw_role, str):
        return None
    normalized = raw_role.strip().upper().replace(" ", "_").replace("-", "_")
    if normalized in VALID_ROLES:
        return normalized  # type: ignore[return-value]
    return None


@dataclass(frozen=True, slots=True)
class AuthenticatedUser:
    """Verified caller identity extracted from a validated authentication token."""

    user_id: str
    role: RoleName
    department_id: str | None
    assigned_section_ids: tuple[str, ...]
    token_id: str | None
    issued_at: int
    expires_at: int
    permissions: frozenset[str]
    assigned_subject_ids: tuple[str, ...] = ()
    subject_section_map: tuple[tuple[str, tuple[str, ...]], ...] = ()
    roll_number: str | None = None
    student_doc_id: str | None = None
    profile_doc_id: str | None = None
    auth_provider: str = "hs256"


class TokenVerifier(Protocol):
    """Pluggable token verifier interface for future AcademicCore IdP adapters."""

    def verify(self, token: str, *, now: int | None = None) -> AuthenticatedUser:
        """Validate a raw Bearer token and return an AuthenticatedUser."""


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padded = segment + "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def issue_hs256_jwt(
    *,
    secret: str,
    user_id: str,
    role: RoleName,
    issuer: str = "academiccore-auth",
    audience: str = "academiccore-face-engine",
    department_id: str | None = None,
    assigned_section_ids: Sequence[str] = (),
    token_id: str | None = None,
    ttl_seconds: int = 1800,
    now: int | None = None,
    expires_at: int | None = None,
) -> str:
    """Create a standard HS256 JWT payload (intended for local dev scripts and automated tests)."""
    if not secret or len(secret) < 16:
        raise ValueError("JWT signing secret must be at least 16 characters.")
    if role not in VALID_ROLES:
        raise ValueError(f"Unsupported role '{role}'.")
    if not user_id or not user_id.strip():
        raise ValueError("user_id must be non-empty.")

    issued = int(time.time()) if now is None else int(now)
    exp = issued + int(ttl_seconds) if expires_at is None else int(expires_at)

    header = {"alg": "HS256", "typ": "JWT"}
    payload: dict[str, object] = {
        "sub": user_id.strip(),
        "role": role,
        "iss": issuer,
        "aud": audience,
        "iat": issued,
        "exp": exp,
        "assigned_section_ids": [str(s).strip() for s in assigned_section_ids if str(s).strip()],
    }
    if department_id:
        payload["department_id"] = department_id.strip()
    if token_id:
        payload["jti"] = token_id.strip()

    signing_input = ".".join(
        [
            _b64url_encode(json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")),
            _b64url_encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")),
        ]
    )
    signature = hmac.new(
        secret.encode("utf-8"),
        signing_input.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{signing_input}.{_b64url_encode(signature)}"


class HS256TokenVerifier:
    """Fail-closed HS256 JWT token verifier with strict signature, issuer, audience, and expiry checks."""

    def __init__(self, settings: Settings) -> None:
        self._secret = settings.auth_jwt_secret
        self._issuer = settings.auth_jwt_issuer
        self._audience = settings.auth_jwt_audience
        self._leeway = int(settings.auth_jwt_leeway_seconds)
        self._role_permissions = settings.rbac_role_permissions

    def verify(self, token: str, *, now: int | None = None) -> AuthenticatedUser:
        if not self._secret or len(self._secret.strip()) < 16:
            raise AppError(
                "Authentication signing key is not configured on the server.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="AUTH_NOT_CONFIGURED",
            )

        cleaned = token.strip()
        parts = cleaned.split(".")
        if len(parts) != 3 or not all(parts):
            raise AppError(
                "Malformed authentication token.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        header_b64, payload_b64, signature_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")

        try:
            provided_sig = _b64url_decode(signature_b64)
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Malformed authentication token signature.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            ) from exc

        expected_sig = hmac.new(
            self._secret.encode("utf-8"),
            signing_input,
            hashlib.sha256,
        ).digest()
        if not hmac.compare_digest(provided_sig, expected_sig):
            raise AppError(
                "Authentication token signature verification failed.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        try:
            header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
            payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Authentication token payload could not be parsed.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            ) from exc

        if not isinstance(header, dict) or header.get("alg") != "HS256":
            raise AppError(
                "Unsupported token signing algorithm.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        if not isinstance(payload, dict):
            raise AppError(
                "Authentication token claims are invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        if payload.get("iss") != self._issuer or payload.get("aud") != self._audience:
            raise AppError(
                "Authentication token issuer or audience is invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        current_ts = int(time.time()) if now is None else int(now)
        exp = payload.get("exp")
        iat = payload.get("iat")
        nbf = payload.get("nbf")
        if not isinstance(exp, int) or not isinstance(iat, int):
            raise AppError(
                "Authentication token is missing required expiration claims.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        if current_ts >= exp + self._leeway:
            raise AppError(
                "Authentication token has expired.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="TOKEN_EXPIRED",
            )

        if iat > current_ts + self._leeway:
            raise AppError(
                "Authentication token issued-at time is invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        if nbf is not None and (not isinstance(nbf, int) or current_ts < nbf - self._leeway):
            raise AppError(
                "Authentication token is not active yet.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        sub = payload.get("sub")
        role = payload.get("role")
        if not isinstance(sub, str) or not sub.strip():
            raise AppError(
                "Authentication token subject claim is missing.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )
        if not isinstance(role, str) or role not in VALID_ROLES:
            raise AppError(
                "Authentication token role claim is invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        dept_raw = payload.get("department_id")
        department_id = dept_raw.strip() if isinstance(dept_raw, str) and dept_raw.strip() else None

        sections_raw = payload.get("assigned_section_ids", ())
        if not isinstance(sections_raw, list):
            raise AppError(
                "Authentication token section assignment claim is invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )
        assigned_sections = tuple(
            str(s).strip() for s in sections_raw if isinstance(s, str) and s.strip()
        )

        jti_raw = payload.get("jti")
        token_id = jti_raw.strip() if isinstance(jti_raw, str) and jti_raw.strip() else None
        perms = frozenset(self._role_permissions.get(role, ()))

        return AuthenticatedUser(
            user_id=sub.strip(),
            role=role,  # type: ignore[arg-type]
            department_id=department_id,
            assigned_section_ids=assigned_sections,
            token_id=token_id,
            issued_at=iat,
            expires_at=exp,
            permissions=perms,
        )
