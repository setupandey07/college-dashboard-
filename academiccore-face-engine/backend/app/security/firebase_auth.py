from __future__ import annotations

import logging
import time
from typing import Any

from fastapi import status
from firebase_admin import auth as fb_auth

from app.config.settings import Settings
from app.core.exceptions import AppError
from app.security.auth import (
    AuthenticatedUser,
    RoleName,
    map_academiccore_role,
    normalize_department_code,
    normalize_section_code,
)
from app.security.firebase_admin_client import FirebaseAdminManager

logger = logging.getLogger(__name__)

_INACTIVE_STATUSES = frozenset({"inactive", "disabled", "suspended", "deleted", "revoked"})


def _clean_str(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _clean_upper(value: object) -> str:
    return value.strip().upper() if isinstance(value, str) and value.strip() else ""


def _add_subject_section(
    mapping: dict[str, set[str]],
    subject_key: str,
    section_code: str,
) -> None:
    if not subject_key:
        return
    clean_subj = subject_key.strip().upper()
    sections = mapping.setdefault(clean_subj, set())
    if section_code:
        sections.add(section_code)


def _extract_subject_ids_from_doc(doc_id: str, data: dict[str, Any]) -> tuple[str, ...]:
    keys: list[str] = []
    for candidate in (doc_id, data.get("id"), data.get("code"), data.get("subjectCode")):
        cleaned = _clean_upper(candidate)
        if cleaned and cleaned not in keys:
            keys.append(cleaned)
    return tuple(keys)


def _resolve_user_profile_doc(db: Any, *, uid: str, token_email: str | None) -> Any:
    """Resolve the user's Firestore `users` document by doc ID, `uid` field, or verified token email.

    Fails closed (403) if multiple conflicting profile documents match or if a matched
    document is bound to a different Firebase UID.
    """
    users_ref = db.collection("users")
    direct_doc = users_ref.document(uid).get()
    if getattr(direct_doc, "exists", False):
        return direct_doc

    if hasattr(users_ref, "where"):
        uid_matches = [
            d for d in users_ref.where("uid", "==", uid).stream()
            if getattr(d, "exists", True)
        ]
        if len(uid_matches) > 1:
            raise AppError(
                "Ambiguous AcademicCore profile records found for authenticated user.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="PROFILE_AMBIGUOUS",
            )
        if len(uid_matches) == 1:
            matched = uid_matches[0]
            data = matched.to_dict() if callable(getattr(matched, "to_dict", None)) else {}
            doc_email = _clean_str(data.get("email")).lower() if isinstance(data, dict) else ""
            norm_token_email = _clean_str(token_email).lower()
            if doc_email and norm_token_email and doc_email != norm_token_email:
                raise AppError(
                    "AcademicCore profile email does not match authenticated token.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="PROFILE_CONFLICT",
                )
            return matched

        norm_email = _clean_str(token_email).lower()
        if norm_email:
            email_matches = [
                d for d in users_ref.where("email", "==", norm_email).stream()
                if getattr(d, "exists", True)
            ]
            if not email_matches and token_email and token_email.strip() != norm_email:
                email_matches = [
                    d for d in users_ref.where("email", "==", token_email.strip()).stream()
                    if getattr(d, "exists", True)
                ]
            if len(email_matches) > 1:
                raise AppError(
                    "Ambiguous AcademicCore profile records found for authenticated email.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="PROFILE_AMBIGUOUS",
                )
            if len(email_matches) == 1:
                matched = email_matches[0]
                data = matched.to_dict() if callable(getattr(matched, "to_dict", None)) else {}
                doc_uid = _clean_str(data.get("uid")) if isinstance(data, dict) else ""
                if doc_uid and doc_uid != uid:
                    raise AppError(
                        "AcademicCore profile is bound to a different user identity.",
                        status_code=status.HTTP_403_FORBIDDEN,
                        error_code="PROFILE_CONFLICT",
                    )
                return matched

    raise AppError(
        "Authenticated user has no AcademicCore profile record.",
        status_code=status.HTTP_403_FORBIDDEN,
        error_code="PROFILE_NOT_FOUND",
    )


def _collect_firestore_assignments(
    db: Any,
    *,
    uid: str,
    user_doc_id: str | None = None,
    role: RoleName,
    department_id: str | None,
    profile: dict[str, Any],
) -> tuple[tuple[str, ...], tuple[str, ...], tuple[tuple[str, tuple[str, ...]], ...]]:
    candidate_ids = {uid}
    if user_doc_id:
        candidate_ids.add(user_doc_id)
    """
    Resolve authoritative sections and subjects from AcademicCore Firestore `users` and `subjects`.

    Mirrors Main Website's `src/lib/subjectSecurity.ts` assignment model while ignoring any
    client-supplied token claims.
    """
    section_set: set[str] = set()
    subject_set: set[str] = set()
    subject_sections: dict[str, set[str]] = {}

    # 1. Direct user profile fields (`assignedSection`, `assignedSections`, `assignedSubjectIds`)
    for single_sec in (profile.get("assignedSection"), profile.get("section")):
        norm = normalize_section_code(single_sec if isinstance(single_sec, str) else None)
        if norm:
            section_set.add(norm)

    for list_key in ("assignedSections", "assignedSectionIds", "sectionIds"):
        raw_secs = profile.get(list_key)
        if isinstance(raw_secs, (list, tuple, set)):
            for item in raw_secs:
                if isinstance(item, str):
                    norm = normalize_section_code(item)
                    if norm:
                        section_set.add(norm)

    for single_subj in (profile.get("assignedSubjectId"), profile.get("assignedSubjectCode")):
        subj = _clean_upper(single_subj)
        if subj:
            subject_set.add(subj)

    raw_subjects = profile.get("assignedSubjectIds")
    if isinstance(raw_subjects, (list, tuple, set)):
        for item in raw_subjects:
            subj = _clean_upper(item)
            if subj:
                subject_set.add(subj)

    raw_assignments = profile.get("teachingAssignments")
    if isinstance(raw_assignments, (list, tuple)):
        for entry in raw_assignments:
            if not isinstance(entry, dict):
                continue
            sec = normalize_section_code(
                entry.get("section") if isinstance(entry.get("section"), str) else entry.get("sectionId")
            )
            if sec:
                section_set.add(sec)
            for key_name in ("subjectId", "subjectCode", "code"):
                subj = _clean_upper(entry.get(key_name))
                if subj:
                    subject_set.add(subj)
                    _add_subject_section(subject_sections, subj, sec)

    # 2. Cross-reference AcademicCore `subjects` collection for faculty/lab_assistant assignments
    if role in ("FACULTY", "LAB_ASSISTANT"):
        try:
            subjects_ref = db.collection("subjects")
            if department_id and hasattr(subjects_ref, "where"):
                try:
                    docs = list(subjects_ref.where("departmentCode", "==", department_id).stream())
                except Exception:  # noqa: BLE001
                    docs = list(subjects_ref.stream())
            else:
                docs = list(subjects_ref.stream())
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Unable to verify subject assignments from AcademicCore directory.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="FIREBASE_AUTH_UNAVAILABLE",
            ) from exc

        for sub_doc in docs:
            if not getattr(sub_doc, "exists", True):
                continue
            sub_data = sub_doc.to_dict() if callable(getattr(sub_doc, "to_dict", None)) else {}
            if not isinstance(sub_data, dict):
                continue
            sub_dept = normalize_department_code(sub_data.get("departmentCode") or sub_data.get("department"))
            if department_id and sub_dept and sub_dept != department_id:
                continue

            sub_keys = _extract_subject_ids_from_doc(getattr(sub_doc, "id", ""), sub_data)
            sub_default_sec = normalize_section_code(
                sub_data.get("section") if isinstance(sub_data.get("section"), str) else None
            )

            matched_via_doc_faculty = _clean_str(sub_data.get("facultyId")) in candidate_ids
            section_faculty = sub_data.get("sectionFaculty")
            matched_sections: list[str] = []
            if isinstance(section_faculty, dict):
                for raw_sec_key, assignment in section_faculty.items():
                    if not isinstance(assignment, dict):
                        continue
                    if _clean_str(assignment.get("facultyId")) in candidate_ids:
                        norm_sec = normalize_section_code(str(raw_sec_key))
                        if norm_sec:
                            matched_sections.append(norm_sec)

            is_assigned = (
                matched_via_doc_faculty
                or bool(matched_sections)
                or any(k in subject_set for k in sub_keys)
            )
            if not is_assigned:
                continue

            for key in sub_keys:
                subject_set.add(key)
                if matched_sections:
                    for sec in matched_sections:
                        section_set.add(sec)
                        _add_subject_section(subject_sections, key, sec)
                elif matched_via_doc_faculty and sub_default_sec:
                    section_set.add(sub_default_sec)
                    _add_subject_section(subject_sections, key, sub_default_sec)
                else:
                    # Preserve profile-level sections for subjects matched via assignedSubjectIds
                    existing_secs = set(subject_sections.get(key, ()))
                    if not existing_secs and sub_default_sec:
                        _add_subject_section(subject_sections, key, sub_default_sec)

    frozen_map = tuple(
        (subj, tuple(sorted(secs)))
        for subj, secs in sorted(subject_sections.items())
    )
    return tuple(sorted(section_set)), tuple(sorted(subject_set)), frozen_map


class FirebaseTokenVerifier:
    """
    Fail-closed Firebase ID token verifier + Firestore AcademicCore profile & scope resolver.

    Never trusts client-supplied JWT custom claims for authorization; all roles, permissions,
    department codes, section assignments, and subject assignments are loaded server-side.
    """

    def __init__(self, settings: Settings, firebase_manager: FirebaseAdminManager) -> None:
        self._settings = settings
        self._firebase = firebase_manager
        self._role_permissions = settings.rbac_role_permissions

    def verify(self, token: str) -> AuthenticatedUser:
        cleaned = token.strip()
        if not cleaned or len(cleaned) < 20:
            raise AppError(
                "Malformed Firebase authentication token.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        try:
            decoded = self._firebase.verify_id_token(
                cleaned,
                check_revoked=self._settings.firebase_check_revoked,
            )
        except AppError:
            raise
        except fb_auth.ExpiredIdTokenError as exc:
            raise AppError(
                "Authentication token has expired.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="TOKEN_EXPIRED",
            ) from exc
        except fb_auth.RevokedIdTokenError as exc:
            raise AppError(
                "Authentication token has been revoked.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="TOKEN_REVOKED",
            ) from exc
        except fb_auth.UserDisabledError as exc:
            raise AppError(
                "User account has been disabled.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="ACCOUNT_INACTIVE",
            ) from exc
        except fb_auth.InvalidIdTokenError as exc:
            raise AppError(
                "Invalid Firebase authentication token.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            ) from exc
        except fb_auth.CertificateFetchError as exc:
            raise AppError(
                "Unable to verify Firebase token signing keys.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="FIREBASE_AUTH_UNAVAILABLE",
            ) from exc
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Firebase token verification failed.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            ) from exc

        if not isinstance(decoded, dict):
            raise AppError(
                "Invalid Firebase token payload.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        uid = _clean_str(decoded.get("uid") or decoded.get("sub"))
        if not uid:
            raise AppError(
                "Firebase token is missing user subject identifier.",
                status_code=status.HTTP_401_UNAUTHORIZED,
                error_code="INVALID_TOKEN",
            )

        token_email = _clean_str(decoded.get("email")) or None
        db = self._firebase.get_firestore_client()
        try:
            user_doc = _resolve_user_profile_doc(db, uid=uid, token_email=token_email)
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Failed to load user authorization profile from AcademicCore directory.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="FIREBASE_AUTH_UNAVAILABLE",
            ) from exc

        resolved_user_doc_id = _clean_str(getattr(user_doc, "id", None)) or uid

        profile = user_doc.to_dict() if callable(getattr(user_doc, "to_dict", None)) else {}
        if not isinstance(profile, dict):
            raise AppError(
                "AcademicCore user profile data is invalid.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="PROFILE_NOT_FOUND",
            )

        account_status = _clean_str(profile.get("status")).lower()
        if (
            profile.get("disabled") is True
            or profile.get("isActive") is False
            or account_status in _INACTIVE_STATUSES
        ):
            raise AppError(
                "AcademicCore user account is inactive or disabled.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="ACCOUNT_INACTIVE",
            )

        role = map_academiccore_role(profile.get("role"))
        if role is None:
            raise AppError(
                "AcademicCore user role is missing or unauthorized.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="ROLE_NOT_ASSIGNED",
            )

        permissions = frozenset(self._role_permissions.get(role, ()))
        if not permissions:
            raise AppError(
                "No RBAC permissions are configured for resolved role.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="ROLE_NOT_ASSIGNED",
            )

        department_id = normalize_department_code(
            profile.get("departmentCode") or profile.get("department") or profile.get("departmentId")
        ) or None

        assigned_sections, assigned_subjects, subject_section_map = _collect_firestore_assignments(
            db,
            uid=uid,
            user_doc_id=resolved_user_doc_id,
            role=role,
            department_id=department_id,
            profile=profile,
        )

        roll_number: str | None = None
        student_doc_id: str | None = None
        if role == "STUDENT":
            roll_number = (
                _clean_upper(profile.get("rollNumber"))
                or _clean_upper(profile.get("registrationNumber"))
                or _clean_upper(profile.get("regId"))
                or None
            )
            # Check linked students record by userId, students/{uid}, rollNumber, or verified email
            try:
                students_ref = db.collection("students")
                matched_students = (
                    list(students_ref.where("userId", "==", uid).stream())
                    if hasattr(students_ref, "where")
                    else []
                )
                if not matched_students and resolved_user_doc_id != uid and hasattr(students_ref, "where"):
                    matched_students = list(students_ref.where("userId", "==", resolved_user_doc_id).stream())
                if not matched_students:
                    direct_student = students_ref.document(uid).get()
                    if getattr(direct_student, "exists", False):
                        matched_students = [direct_student]
                if not matched_students and hasattr(students_ref, "where"):
                    if roll_number:
                        by_roll = [
                            d for d in students_ref.where("rollNumber", "==", roll_number).stream()
                            if getattr(d, "exists", True)
                        ]
                        by_roll = [
                            d for d in by_roll
                            if not _clean_str((d.to_dict() or {}).get("userId"))
                            or _clean_str((d.to_dict() or {}).get("userId")) in {uid, resolved_user_doc_id}
                        ]
                        if len(by_roll) == 1:
                            matched_students = by_roll
                    if not matched_students and token_email:
                        norm_tok_email = token_email.strip().lower()
                        by_email = [
                            d for d in students_ref.where("email", "==", norm_tok_email).stream()
                            if getattr(d, "exists", True)
                        ]
                        by_email = [
                            d for d in by_email
                            if not _clean_str((d.to_dict() or {}).get("userId"))
                            or _clean_str((d.to_dict() or {}).get("userId")) in {uid, resolved_user_doc_id}
                        ]
                        if len(by_email) == 1:
                            matched_students = by_email
                if matched_students:
                    st_doc = matched_students[0]
                    student_doc_id = _clean_str(getattr(st_doc, "id", None)) or None
                    st_data = st_doc.to_dict() if callable(getattr(st_doc, "to_dict", None)) else {}
                    if isinstance(st_data, dict):
                        st_status = _clean_str(st_data.get("status")).lower()
                        if st_status in _INACTIVE_STATUSES:
                            raise AppError(
                                "Student academic record is inactive.",
                                status_code=status.HTTP_403_FORBIDDEN,
                                error_code="ACCOUNT_INACTIVE",
                            )
                        roll_number = (
                            _clean_upper(st_data.get("rollNumber"))
                            or _clean_upper(st_data.get("registrationNumber"))
                            or roll_number
                        )
                        st_dept = normalize_department_code(
                            st_data.get("departmentCode") or st_data.get("department")
                        )
                        if st_dept and not department_id:
                            department_id = st_dept
                        st_sec = normalize_section_code(
                            st_data.get("section") if isinstance(st_data.get("section"), str) else None
                        )
                        if st_sec and st_sec not in assigned_sections:
                            assigned_sections = tuple(sorted((*assigned_sections, st_sec)))
            except AppError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to inspect linked students doc for uid=%s: %s", uid, type(exc).__name__)

        now_ts = int(time.time())
        iat_raw = decoded.get("iat")
        exp_raw = decoded.get("exp")
        issued_at = int(iat_raw) if isinstance(iat_raw, (int, float)) else now_ts
        expires_at = int(exp_raw) if isinstance(exp_raw, (int, float)) else now_ts + 3600
        jti_raw = decoded.get("jti")
        token_id = str(jti_raw) if isinstance(jti_raw, str) and jti_raw else None

        return AuthenticatedUser(
            user_id=uid,
            role=role,
            department_id=department_id,
            assigned_section_ids=assigned_sections,
            token_id=token_id,
            issued_at=issued_at,
            expires_at=expires_at,
            permissions=permissions,
            assigned_subject_ids=assigned_subjects,
            subject_section_map=subject_section_map,
            roll_number=roll_number,
            student_doc_id=student_doc_id,
            profile_doc_id=resolved_user_doc_id,
            auth_provider="firebase",
        )
