from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Protocol

from fastapi import status

from app.core.exceptions import AppError
from app.security.auth import normalize_department_code, normalize_section_code
from app.security.firebase_admin_client import FirebaseAdminManager

SYNTHETIC_IDENTITY_PATTERN = re.compile(r"^SYNTH-[A-Z0-9_-]{2,40}$")
_INACTIVE_STUDENT_STATUSES = frozenset({"inactive", "disabled", "suspended", "deleted"})


@dataclass(frozen=True, slots=True)
class TrustedStudentIdentity:
    """Verified non-biometric student identity record resolved via trusted provider."""

    student_id: str
    display_label: str
    department_id: str
    section_id: str
    enrollment_eligible: bool = True
    is_synthetic: bool = False
    firebase_uid: str | None = None
    student_doc_id: str | None = None
    roll_number: str | None = None
    semester: int | None = None
    year: int | None = None


class IdentityDirectoryProvider(Protocol):
    """Pluggable trusted identity provider interface (synthetic or AcademicCore Firestore)."""

    def get_identity(self, student_id: str) -> TrustedStudentIdentity:
        """Resolve an authorized student identity or raise explicit AppError."""

    def list_identities(self) -> list[TrustedStudentIdentity]:
        """List registered identities."""


class SyntheticIdentityDirectory:
    """
    Isolated Phase 4B synthetic student identity provider.

    Restricts enrollment strictly to synthetic test IDs (SYNTH-*) while modeling
    department and section scoping for server-side RBAC enforcement.
    """

    def __init__(self) -> None:
        self._records: dict[str, TrustedStudentIdentity] = {
            "SYNTH-CSE-3A-01": TrustedStudentIdentity(
                student_id="SYNTH-CSE-3A-01",
                display_label="Synthetic Test Student 01 (CSE 3A)",
                department_id="CSE",
                section_id="CS-3A",
                is_synthetic=True,
            ),
            "SYNTH-CSE-3A-02": TrustedStudentIdentity(
                student_id="SYNTH-CSE-3A-02",
                display_label="Synthetic Test Student 02 (CSE 3A)",
                department_id="CSE",
                section_id="CS-3A",
                is_synthetic=True,
            ),
            "SYNTH-CSE-3A-03": TrustedStudentIdentity(
                student_id="SYNTH-CSE-3A-03",
                display_label="Synthetic Test Student 03 (CSE 3A)",
                department_id="CSE",
                section_id="CS-3A",
                is_synthetic=True,
            ),
            "SYNTH-CSE-3B-01": TrustedStudentIdentity(
                student_id="SYNTH-CSE-3B-01",
                display_label="Synthetic Test Student 04 (CSE 3B)",
                department_id="CSE",
                section_id="CS-3B",
                is_synthetic=True,
            ),
            "SYNTH-ECE-2A-01": TrustedStudentIdentity(
                student_id="SYNTH-ECE-2A-01",
                display_label="Synthetic Test Student 05 (ECE 2A)",
                department_id="ECE",
                section_id="EC-2A",
                is_synthetic=True,
            ),
        }

    def get_identity(self, student_id: str) -> TrustedStudentIdentity:
        cleaned = student_id.strip().upper()
        if not SYNTHETIC_IDENTITY_PATTERN.fullmatch(cleaned):
            raise AppError(
                "Invalid student identifier. Synthetic directory only permits IDs matching 'SYNTH-*'.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_STUDENT_IDENTITY",
            )
        record = self._records.get(cleaned)
        if record is None or not record.enrollment_eligible:
            raise AppError(
                f"Student identity '{cleaned}' was not found or is ineligible for enrollment.",
                status_code=status.HTTP_404_NOT_FOUND,
                error_code="STUDENT_IDENTITY_NOT_FOUND",
            )
        return record

    def list_identities(self) -> list[TrustedStudentIdentity]:
        return [self._records[key] for key in sorted(self._records)]


def _parse_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _clean_text(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _safe_display_label(name: str, roll: str | None, canonical_id: str) -> str:
    """Build non-PII operator label without exposing email, phone, or residential details."""
    clean_name = name.strip()
    suffix = roll or canonical_id
    if clean_name:
        return f"{clean_name} ({suffix})"
    return f"Student ({suffix})"


class FirestoreIdentityDirectory:
    """
    Production AcademicCore identity resolver backed by Firestore `students` and `users`.

    Implements the same unified merge rules as Main Website `getUnifiedStudents()` while
    omitting private PII fields (`email`, `phone`, `address`) and enforcing eligibility checks.
    """

    def __init__(
        self,
        firebase_manager: FirebaseAdminManager | None = None,
        *,
        firestore_client: Any = None,
    ) -> None:
        self._firebase = firebase_manager
        self._injected_db = firestore_client

    def _db(self) -> Any:
        if self._injected_db is not None:
            return self._injected_db
        if self._firebase is None:
            raise AppError(
                "Firestore identity directory is not configured.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="IDENTITY_DIRECTORY_UNAVAILABLE",
            )
        return self._firebase.get_firestore_client()

    def _load_records(
        self,
    ) -> tuple[
        dict[str, TrustedStudentIdentity],
        dict[str, TrustedStudentIdentity],
        dict[str, TrustedStudentIdentity],
    ]:
        db = self._db()
        try:
            user_docs = list(db.collection("users").stream())
            student_docs = list(db.collection("students").stream())
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Failed to query AcademicCore Firestore identity directory.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="IDENTITY_DIRECTORY_UNAVAILABLE",
            ) from exc

        staff_uids: set[str] = set()
        student_users_by_uid: dict[str, dict[str, Any]] = {}
        student_users_by_roll: dict[str, tuple[str, dict[str, Any]]] = {}
        student_users_by_email: dict[str, tuple[str, dict[str, Any]]] = {}
        for doc in user_docs:
            data = doc.to_dict() if callable(getattr(doc, "to_dict", None)) else {}
            if not isinstance(data, dict):
                continue
            doc_id = _clean_text(getattr(doc, "id", None))
            uid = _clean_text(data.get("uid")) or _clean_text(data.get("id")) or doc_id
            if not uid:
                continue
            role = _clean_text(data.get("role")).lower()
            if role and role != "student":
                staff_uids.add(uid)
                if doc_id:
                    staff_uids.add(doc_id)
            elif role == "student":
                student_users_by_uid[uid] = data
                if doc_id and doc_id not in student_users_by_uid:
                    student_users_by_uid[doc_id] = data
                u_roll = (
                    _clean_text(data.get("regId")).upper()
                    or _clean_text(data.get("rollNumber")).upper()
                    or _clean_text(data.get("registrationNumber")).upper()
                )
                if u_roll and u_roll not in student_users_by_roll:
                    student_users_by_roll[u_roll] = (uid, data)
                u_email = _clean_text(data.get("email")).lower()
                if u_email and u_email not in student_users_by_email:
                    student_users_by_email[u_email] = (uid, data)

        canonical: dict[str, TrustedStudentIdentity] = {}
        uid_index: dict[str, TrustedStudentIdentity] = {}
        secondary_lookup: dict[str, TrustedStudentIdentity] = {}
        seen_uids: set[str] = set()
        seen_rolls: set[str] = set()

        def _register(identity: TrustedStudentIdentity) -> None:
            canonical[identity.student_id] = identity
            if identity.firebase_uid:
                uid_index[identity.firebase_uid] = identity
            for key in (
                identity.student_id,
                identity.student_doc_id,
                identity.roll_number,
            ):
                if key:
                    secondary_lookup.setdefault(key, identity)
                    secondary_lookup.setdefault(key.upper(), identity)

        # 1. Primary pass: `students` collection enriched with linked `users/{userId}`
        for st_doc in student_docs:
            data = st_doc.to_dict() if callable(getattr(st_doc, "to_dict", None)) else {}
            if not isinstance(data, dict):
                continue
            st_doc_id = _clean_text(data.get("id")) or _clean_text(getattr(st_doc, "id", None))
            linked_uid = _clean_text(data.get("userId"))
            if linked_uid in staff_uids or st_doc_id in staff_uids:
                continue

            raw_roll = (
                _clean_text(data.get("rollNumber")).upper()
                or _clean_text(data.get("registrationNumber")).upper()
            )
            raw_email = _clean_text(data.get("email")).lower()
            linked_user = student_users_by_uid.get(linked_uid) or student_users_by_uid.get(st_doc_id)
            firebase_uid = (
                _clean_text(linked_user.get("uid")) or linked_uid
                if linked_user
                else linked_uid
            ) or (st_doc_id if st_doc_id in student_users_by_uid else None)
            if not firebase_uid and raw_roll and raw_roll in student_users_by_roll:
                matched_uid, matched_user = student_users_by_roll[raw_roll]
                firebase_uid = matched_uid
                linked_user = matched_user
            if not firebase_uid and raw_email and raw_email in student_users_by_email:
                matched_uid, matched_user = student_users_by_email[raw_email]
                firebase_uid = matched_uid
                linked_user = matched_user
            linked_user = linked_user or {}

            status_raw = (
                _clean_text(data.get("status"))
                or _clean_text(linked_user.get("status"))
                or "active"
            ).lower()
            if (
                status_raw in _INACTIVE_STUDENT_STATUSES
                or linked_user.get("disabled") is True
                or linked_user.get("isActive") is False
            ):
                continue

            roll = (
                _clean_text(data.get("rollNumber")).upper()
                or _clean_text(data.get("registrationNumber")).upper()
                or _clean_text(linked_user.get("regId")).upper()
                or None
            )
            department_id = normalize_department_code(
                data.get("departmentCode")
                or linked_user.get("departmentCode")
                or data.get("department")
                or data.get("departmentId")
                or linked_user.get("department")
            )
            section_id = normalize_section_code(
                data.get("section") or data.get("sectionId") or linked_user.get("section")
            )
            semester = _parse_int(data.get("semester") or linked_user.get("semester"))
            year = _parse_int(data.get("admissionYear") or data.get("year") or linked_user.get("year"))
            if year is None and semester is not None and semester >= 1:
                year = (semester + 1) // 2

            canonical_id = firebase_uid or st_doc_id or roll or ""
            if not canonical_id:
                continue

            eligible = bool(department_id and department_id != "UNASSIGNED" and section_id)
            identity = TrustedStudentIdentity(
                student_id=canonical_id,
                display_label=_safe_display_label(
                    _clean_text(data.get("name")) or _clean_text(linked_user.get("name")),
                    roll,
                    canonical_id,
                ),
                department_id=department_id or "UNASSIGNED",
                section_id=section_id or "UNASSIGNED",
                enrollment_eligible=eligible,
                is_synthetic=False,
                firebase_uid=firebase_uid,
                student_doc_id=st_doc_id or None,
                roll_number=roll,
                semester=semester,
                year=year,
            )
            if eligible:
                _register(identity)
            if firebase_uid:
                seen_uids.add(firebase_uid)
            if roll:
                seen_rolls.add(roll)

        # 2. Secondary pass: active student `users` profiles without a `students` doc
        for uid, udata in student_users_by_uid.items():
            if uid in seen_uids or uid in staff_uids:
                continue
            status_raw = _clean_text(udata.get("status") or "active").lower()
            if (
                status_raw in _INACTIVE_STUDENT_STATUSES
                or udata.get("disabled") is True
                or udata.get("isActive") is False
            ):
                continue
            roll = (
                _clean_text(udata.get("regId")).upper()
                or _clean_text(udata.get("rollNumber")).upper()
                or _clean_text(udata.get("registrationNumber")).upper()
                or None
            )
            if roll and roll in seen_rolls:
                continue
            department_id = normalize_department_code(
                udata.get("departmentCode") or udata.get("department") or udata.get("departmentId")
            )
            section_id = normalize_section_code(udata.get("section") or udata.get("sectionId"))
            if not department_id or department_id == "UNASSIGNED" or not section_id:
                continue
            semester = _parse_int(udata.get("semester"))
            year = _parse_int(udata.get("year") or udata.get("admissionYear"))
            if year is None and semester is not None and semester >= 1:
                year = (semester + 1) // 2

            identity = TrustedStudentIdentity(
                student_id=uid,
                display_label=_safe_display_label(_clean_text(udata.get("name")), roll, uid),
                department_id=department_id,
                section_id=section_id,
                enrollment_eligible=True,
                is_synthetic=False,
                firebase_uid=uid,
                student_doc_id=None,
                roll_number=roll,
                semester=semester,
                year=year,
            )
            _register(identity)

        return canonical, uid_index, secondary_lookup

    def get_identity_by_uid(self, firebase_uid: str) -> TrustedStudentIdentity:
        """Resolve an active, eligible student strictly from the dedicated Firebase UID index."""
        cleaned = firebase_uid.strip()
        if not cleaned or len(cleaned) > 128:
            raise AppError(
                "Invalid Firebase UID.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_STUDENT_IDENTITY",
            )
        _, uid_index, _ = self._load_records()
        record = uid_index.get(cleaned)
        if record is None or not record.enrollment_eligible:
            raise AppError(
                f"Student identity '{cleaned}' was not found or is ineligible for enrollment.",
                status_code=status.HTTP_404_NOT_FOUND,
                error_code="STUDENT_IDENTITY_NOT_FOUND",
            )
        return record

    def get_identity(self, student_id: str) -> TrustedStudentIdentity:
        cleaned = student_id.strip()
        if not cleaned or len(cleaned) > 128:
            raise AppError(
                "Invalid student identifier.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_STUDENT_IDENTITY",
            )
        _, uid_index, secondary_lookup = self._load_records()
        record = (
            uid_index.get(cleaned)
            or secondary_lookup.get(cleaned)
            or secondary_lookup.get(cleaned.upper())
        )
        if record is None or not record.enrollment_eligible:
            raise AppError(
                f"Student identity '{cleaned}' was not found or is ineligible for enrollment.",
                status_code=status.HTTP_404_NOT_FOUND,
                error_code="STUDENT_IDENTITY_NOT_FOUND",
            )
        return record

    def list_identities(self) -> list[TrustedStudentIdentity]:
        canonical, _, _ = self._load_records()
        return [canonical[key] for key in sorted(canonical)]


def filter_section_identities(
    identities: list[TrustedStudentIdentity],
    *,
    department_id: str,
    section_id: str,
    semester: int | None = None,
    allow_synthetic: bool = False,
) -> list[TrustedStudentIdentity]:
    """Filter active eligible student identities to a concrete department, section, and semester."""
    norm_dept = normalize_department_code(department_id)
    norm_sec = normalize_section_code(section_id)
    if not norm_dept or norm_dept == "UNASSIGNED" or not norm_sec or norm_sec == "ALL":
        return []

    filtered: list[TrustedStudentIdentity] = []
    for ident in identities:
        if not ident.enrollment_eligible:
            continue
        if not allow_synthetic:
            if ident.is_synthetic or not (ident.firebase_uid and ident.firebase_uid.strip()):
                continue
        if normalize_department_code(ident.department_id) != norm_dept:
            continue
        if normalize_section_code(ident.section_id) != norm_sec:
            continue
        if semester is not None:
            expected_year = (semester + 1) // 2
            academic_year = ident.year if (ident.year is not None and 1 <= ident.year <= 6) else None
            if academic_year is not None:
                if academic_year != expected_year and ident.semester != semester:
                    continue
            elif ident.semester is not None:
                if ident.semester != semester and ((ident.semester + 1) // 2) != expected_year:
                    continue
            else:
                continue
        filtered.append(ident)

    filtered.sort(key=lambda item: (item.roll_number or "", item.student_id))
    return filtered
