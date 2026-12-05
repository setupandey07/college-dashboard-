from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from fastapi import status

from app.core.exceptions import AppError
from app.repositories.encrypted_biometric_repository import (
    EncryptedBiometricRepository,
    EnrollmentConsentRecord,
)
from app.security.audit import emit_security_audit_event
from app.security.auth import (
    AuthenticatedUser,
    normalize_department_code,
    normalize_section_code,
)
from app.security.firebase_admin_client import FirebaseAdminManager
from app.security.rbac import enforce_scope_access
from app.services.consent_sync_service import BIOMETRIC_CONSENT_COLLECTION
from app.services.face_matching_service import EnrolledReference
from app.services.identity_directory_service import (
    IdentityDirectoryProvider,
    SyntheticIdentityDirectory,
    TrustedStudentIdentity,
    filter_section_identities,
)

_INACTIVE_SUBJECT_STATUSES = frozenset({"inactive", "disabled", "archived", "deleted"})
BiometricReadinessStatus = Literal["ENROLLED_CONSENTED", "NOT_ENROLLED", "WITHDRAWN"]
ConsentLedgerState = Literal["GRANTED", "WITHDRAWN", "NONE"]


def _clean_str(value: object) -> str:
    return value.strip() if isinstance(value, str) else ""


def _parse_positive_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str) and value.strip().isdigit():
        parsed = int(value.strip())
        return parsed if parsed > 0 else None
    return None


@dataclass(frozen=True, slots=True)
class AuthorizedSubjectScope:
    """Authoritative AcademicCore subject metadata verified from Firestore."""

    subject_id: str
    subject_code: str
    subject_name: str
    department_id: str
    section_id: str
    semester: int | None


@dataclass(frozen=True, slots=True)
class AttendanceRosterEntry:
    """Single authorized student roster row paired with non-biometric consent readiness."""

    identity: TrustedStudentIdentity
    biometric_status: BiometricReadinessStatus
    consent_status: ConsentLedgerState
    eligible_for_matching: bool


@dataclass(frozen=True, slots=True)
class AttendanceRosterSummary:
    """Aggregated non-biometric biometric consent counts for the authorized class roster."""

    total_students: int
    enrolled_consented_count: int
    not_enrolled_count: int
    withdrawn_count: int


@dataclass(frozen=True, slots=True)
class AuthorizedAttendanceRoster:
    """Authoritative class roster, consent states, and allowlist for selective vault decryption."""

    subject: AuthorizedSubjectScope
    entries: tuple[AttendanceRosterEntry, ...]
    summary: AttendanceRosterSummary
    consented_student_ids: frozenset[str]
    label_lookup: dict[str, str]
    roster_by_student_id: dict[str, TrustedStudentIdentity]


class AttendanceRosterService:
    """
    Resolves an authoritative, faculty-authorized, consent-verified student roster
    before any encrypted biometric templates are decrypted for group matching.
    """

    def __init__(
        self,
        *,
        identity_directory: IdentityDirectoryProvider,
        vault_repository: EncryptedBiometricRepository,
        firebase_manager: FirebaseAdminManager,
        auth_mode: str,
    ) -> None:
        self._identities = identity_directory
        self._vault = vault_repository
        self._firebase = firebase_manager
        self._auth_mode = auth_mode

    def _get_firestore(self) -> Any:
        try:
            return self._firebase.get_firestore_client()
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "AcademicCore Firestore service is unavailable for roster verification.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="FIREBASE_AUTH_UNAVAILABLE",
            ) from exc

    def _resolve_authoritative_subject(
        self,
        db: Any,
        requested_subject_id: str,
    ) -> tuple[str, dict[str, Any]]:
        clean_req = requested_subject_id.strip()
        clean_upper = clean_req.upper()
        try:
            subjects_ref = db.collection("subjects")
            direct_doc = subjects_ref.document(clean_req).get()
            if getattr(direct_doc, "exists", False):
                data = direct_doc.to_dict() if callable(getattr(direct_doc, "to_dict", None)) else {}
                if isinstance(data, dict):
                    doc_id = _clean_str(getattr(direct_doc, "id", None)) or clean_req
                    return doc_id, data

            matches: list[tuple[str, dict[str, Any]]] = []
            for doc in list(subjects_ref.stream()):
                if not getattr(doc, "exists", True):
                    continue
                data = doc.to_dict() if callable(getattr(doc, "to_dict", None)) else {}
                if not isinstance(data, dict):
                    continue
                doc_id = _clean_str(getattr(doc, "id", None))
                candidates = {
                    doc_id.upper(),
                    _clean_str(data.get("id")).upper(),
                    _clean_str(data.get("code")).upper(),
                    _clean_str(data.get("subjectCode")).upper(),
                }
                if clean_upper in candidates:
                    matches.append((doc_id or clean_req, data))
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise AppError(
                "Failed to verify subject metadata in AcademicCore directory.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="SUBJECT_DIRECTORY_UNAVAILABLE",
            ) from exc

        if not matches:
            raise AppError(
                f"Subject '{clean_req}' does not exist in AcademicCore curriculum.",
                status_code=status.HTTP_404_NOT_FOUND,
                error_code="SUBJECT_NOT_FOUND",
            )
        if len(matches) > 1:
            raise AppError(
                "Ambiguous subject identifier; specify the exact subject document ID.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="AMBIGUOUS_SUBJECT_ID",
            )
        return matches[0]

    @staticmethod
    def _extract_section_faculty_map(sub_data: dict[str, Any]) -> dict[str, str]:
        raw_sf = sub_data.get("sectionFaculty")
        if not isinstance(raw_sf, dict):
            return {}
        out: dict[str, str] = {}
        for sec_key, assignment in raw_sf.items():
            if not isinstance(assignment, dict):
                continue
            norm_sec = normalize_section_code(str(sec_key))
            fid = _clean_str(assignment.get("facultyId"))
            if norm_sec and fid:
                out[norm_sec] = fid
        return out

    def _read_firestore_consent_overrides(
        self,
        db: Any,
        student_uids: list[str],
    ) -> dict[str, dict[str, Any]]:
        """Read non-biometric `biometricConsent` docs if present for fail-closed revocation defense."""
        if not student_uids or not hasattr(db, "collection"):
            return {}
        try:
            col_ref = db.collection(BIOMETRIC_CONSENT_COLLECTION)
        except Exception:  # noqa: BLE001
            return {}

        overrides: dict[str, dict[str, Any]] = {}
        for uid in student_uids:
            try:
                snap = col_ref.document(uid).get()
                if getattr(snap, "exists", False):
                    data = snap.to_dict() if callable(getattr(snap, "to_dict", None)) else {}
                    if isinstance(data, dict):
                        overrides[uid] = data
            except Exception:  # noqa: BLE001
                continue
        return overrides

    @staticmethod
    def _classify_consent_eligibility(
        *,
        ident: TrustedStudentIdentity,
        vault_record: EnrollmentConsentRecord | None,
        firestore_consent: dict[str, Any] | None,
        norm_dept: str,
        norm_sec: str,
    ) -> tuple[BiometricReadinessStatus, ConsentLedgerState, bool]:
        if firestore_consent is not None:
            fs_consent = _clean_str(firestore_consent.get("consentStatus")).upper()
            fs_enroll = _clean_str(firestore_consent.get("enrollmentStatus")).upper()
            fs_del = _clean_str(firestore_consent.get("deletionStatus")).upper()
            fs_dept = normalize_department_code(firestore_consent.get("departmentCode"))
            fs_sec = normalize_section_code(
                firestore_consent.get("section") or firestore_consent.get("sectionId")
            )
            if fs_consent == "WITHDRAWN" or fs_enroll in ("WITHDRAWN", "DELETED") or fs_del == "DELETED":
                return ("WITHDRAWN", "WITHDRAWN", False)
            if fs_consent != "GRANTED" or fs_enroll != "ACTIVE":
                return ("NOT_ENROLLED", "NONE", False)
            if (fs_dept and fs_dept != norm_dept) or (fs_sec and fs_sec != norm_sec):
                return ("NOT_ENROLLED", "NONE", False)

        if vault_record is None:
            return ("NOT_ENROLLED", "NONE", False)

        if (
            vault_record.consent_status == "WITHDRAWN"
            or vault_record.enrollment_status in ("WITHDRAWN", "DELETED")
            or vault_record.deletion_status == "DELETED"
        ):
            return ("WITHDRAWN", "WITHDRAWN", False)

        rec_dept = normalize_department_code(vault_record.department_id)
        rec_sec = normalize_section_code(vault_record.section_id)
        if (
            vault_record.consent_status == "GRANTED"
            and vault_record.enrollment_status == "ACTIVE"
            and vault_record.deletion_status == "NOT_DELETED"
            and vault_record.vault_template_present
            and rec_dept == norm_dept
            and rec_sec == norm_sec
            and ident.enrollment_eligible
        ):
            return ("ENROLLED_CONSENTED", "GRANTED", True)

        return ("NOT_ENROLLED", "NONE", False)

    def resolve_authorized_roster(
        self,
        *,
        user: AuthenticatedUser,
        department_id: str | None,
        section_id: str | None,
        subject_id: str | None,
        semester: int | None = None,
        endpoint: str,
    ) -> AuthorizedAttendanceRoster:
        """
        Verify staff authorization against authoritative Firestore subject/section/semester
        metadata and return the eligible, consent-classified student roster.
        """
        if self._auth_mode == "firebase" and isinstance(self._identities, SyntheticIdentityDirectory):
            raise AppError(
                "Synthetic identity directory is forbidden in Firebase authentication mode.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                error_code="INVALID_SERVER_CONFIGURATION",
            )

        norm_dept = normalize_department_code(department_id)
        norm_sec = normalize_section_code(section_id)
        clean_subj = _clean_str(subject_id)

        if not norm_dept or norm_dept == "UNASSIGNED" or not norm_sec or norm_sec == "ALL" or not clean_subj:
            raise AppError(
                "Concrete department_id, section_id, and subject_id are required for attendance analysis.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_ATTENDANCE_SCOPE",
            )

        if semester is not None and semester <= 0:
            raise AppError(
                "semester must be a positive integer when provided.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_ATTENDANCE_SCOPE",
            )

        # Preliminary RBAC check before hitting Firestore subjects
        enforce_scope_access(
            user=user,
            endpoint=endpoint,
            section_id=norm_sec,
            department_id=norm_dept,
            subject_id=clean_subj,
        )

        db = self._get_firestore()
        doc_id, sub_data = self._resolve_authoritative_subject(db, clean_subj)

        sub_status = _clean_str(sub_data.get("status")).lower()
        if sub_status in _INACTIVE_SUBJECT_STATUSES:
            raise AppError(
                "Selected subject is inactive or archived.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="SUBJECT_INACTIVE",
            )

        sub_dept = normalize_department_code(
            sub_data.get("departmentCode") or sub_data.get("department") or sub_data.get("departmentId")
        )
        if not sub_dept or sub_dept == "UNASSIGNED" or sub_dept != norm_dept:
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=endpoint,
                actor_user_id=user.user_id,
                actor_role=user.role,
                department_id=norm_dept,
                section_id=norm_sec,
                reason="Requested department does not match authoritative subject department.",
            )
            raise AppError(
                "Requested department does not match the subject's authoritative department.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="SCOPE_MISMATCH",
            )

        sub_sec = normalize_section_code(
            sub_data.get("section") if isinstance(sub_data.get("section"), str) else None
        )
        section_faculty_map = self._extract_section_faculty_map(sub_data)

        if sub_sec and sub_sec != "ALL" and sub_sec != norm_sec and norm_sec not in section_faculty_map:
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=endpoint,
                actor_user_id=user.user_id,
                actor_role=user.role,
                department_id=norm_dept,
                section_id=norm_sec,
                reason="Requested section does not match authoritative subject section.",
            )
            raise AppError(
                "Requested section does not belong to the selected subject.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="SUBJECT_SECTION_MISMATCH",
            )

        if section_faculty_map and norm_sec not in section_faculty_map and (not sub_sec or sub_sec == "ALL"):
            emit_security_audit_event(
                event_type="AUTHZ_DENIED",
                outcome="DENIED",
                endpoint=endpoint,
                actor_user_id=user.user_id,
                actor_role=user.role,
                department_id=norm_dept,
                section_id=norm_sec,
                reason="Requested section is not configured in subject sectionFaculty.",
            )
            raise AppError(
                "Requested section is not assigned for this subject.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="SUBJECT_SECTION_MISMATCH",
            )

        # Verify canonical subject ID and code against caller scope (prevents doc_id/code alias bypass)
        canonical_sub_id = _clean_str(sub_data.get("id")) or doc_id
        canonical_sub_code = _clean_str(sub_data.get("code")) or _clean_str(sub_data.get("subjectCode")) or canonical_sub_id
        enforce_scope_access(
            user=user,
            endpoint=endpoint,
            section_id=norm_sec,
            department_id=norm_dept,
            subject_id=canonical_sub_code or canonical_sub_id,
        )

        # Section-level faculty assignment verification directly on the authoritative Firestore subject
        if user.role in ("FACULTY", "LAB_ASSISTANT"):
            candidate_faculty_ids = {user.user_id}
            if user.profile_doc_id:
                candidate_faculty_ids.add(user.profile_doc_id)

            if norm_sec in section_faculty_map and section_faculty_map[norm_sec] not in candidate_faculty_ids:
                emit_security_audit_event(
                    event_type="AUTHZ_DENIED",
                    outcome="DENIED",
                    endpoint=endpoint,
                    actor_user_id=user.user_id,
                    actor_role=user.role,
                    department_id=norm_dept,
                    section_id=norm_sec,
                    reason="Section assigned to a different faculty member in subject sectionFaculty.",
                )
                raise AppError(
                    "You are not assigned to mark attendance for this section of the subject.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="CROSS_SECTION_ACCESS_DENIED",
                )

            primary_faculty_id = _clean_str(sub_data.get("facultyId"))
            subj_keys = {k.upper() for k in (doc_id, canonical_sub_id, canonical_sub_code) if k}
            user_subjs = {s.upper() for s in user.assigned_subject_ids if s}
            if primary_faculty_id and primary_faculty_id not in candidate_faculty_ids and norm_sec not in section_faculty_map:
                if not (subj_keys & user_subjs):
                    raise AppError(
                        "You are not assigned to this subject.",
                        status_code=status.HTTP_403_FORBIDDEN,
                        error_code="CROSS_SUBJECT_ACCESS_DENIED",
                    )

        auth_semester = _parse_positive_int(sub_data.get("semester"))
        if semester is not None and auth_semester is not None and semester != auth_semester:
            raise AppError(
                f"Requested semester ({semester}) does not match authoritative subject semester ({auth_semester}).",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="SEMESTER_MISMATCH",
            )
        effective_semester = auth_semester if auth_semester is not None else semester

        all_identities = self._identities.list_identities()
        scoped_identities = filter_section_identities(
            all_identities,
            department_id=norm_dept,
            section_id=norm_sec,
            semester=effective_semester,
            allow_synthetic=False,
        )

        # Ensure unique, collision-free student mapping by Firebase UID, doc ID, and roll number
        roster_by_student_id: dict[str, TrustedStudentIdentity] = {}
        seen_doc_ids: set[str] = set()
        seen_rolls: set[str] = set()
        deduped_identities: list[TrustedStudentIdentity] = []
        for ident in scoped_identities:
            if ident.student_id in roster_by_student_id:
                continue
            if ident.student_doc_id and ident.student_doc_id in seen_doc_ids:
                continue
            roll_norm = ident.roll_number.strip().upper() if ident.roll_number else ""
            if roll_norm and roll_norm in seen_rolls:
                continue
            roster_by_student_id[ident.student_id] = ident
            if ident.student_doc_id:
                seen_doc_ids.add(ident.student_doc_id)
            if roll_norm:
                seen_rolls.add(roll_norm)
            deduped_identities.append(ident)

        student_ids = [ident.student_id for ident in deduped_identities]
        vault_meta_map = self._vault.get_consent_metadata_map(student_ids)
        firestore_consents = self._read_firestore_consent_overrides(db, student_ids)

        entries: list[AttendanceRosterEntry] = []
        consented_ids: set[str] = set()
        label_lookup: dict[str, str] = {}
        not_enrolled_count = 0
        withdrawn_count = 0

        for ident in deduped_identities:
            bio_status, consent_state, eligible = self._classify_consent_eligibility(
                ident=ident,
                vault_record=vault_meta_map.get(ident.student_id),
                firestore_consent=firestore_consents.get(ident.student_id),
                norm_dept=norm_dept,
                norm_sec=norm_sec,
            )
            if bio_status == "ENROLLED_CONSENTED" and eligible:
                consented_ids.add(ident.student_id)
                label_lookup[ident.student_id] = ident.display_label
            elif bio_status == "WITHDRAWN":
                withdrawn_count += 1
            else:
                not_enrolled_count += 1

            entries.append(
                AttendanceRosterEntry(
                    identity=ident,
                    biometric_status=bio_status,
                    consent_status=consent_state,
                    eligible_for_matching=eligible,
                )
            )

        summary = AttendanceRosterSummary(
            total_students=len(entries),
            enrolled_consented_count=len(consented_ids),
            not_enrolled_count=not_enrolled_count,
            withdrawn_count=withdrawn_count,
        )

        return AuthorizedAttendanceRoster(
            subject=AuthorizedSubjectScope(
                subject_id=canonical_sub_id,
                subject_code=canonical_sub_code,
                subject_name=_clean_str(sub_data.get("name")) or canonical_sub_code,
                department_id=norm_dept,
                section_id=norm_sec,
                semester=effective_semester,
            ),
            entries=tuple(entries),
            summary=summary,
            consented_student_ids=frozenset(consented_ids),
            label_lookup=label_lookup,
            roster_by_student_id=roster_by_student_id,
        )

    def load_consented_references(
        self,
        roster: AuthorizedAttendanceRoster,
    ) -> list[EnrolledReference]:
        """
        Selectively decrypt ONLY embeddings belonging to consented students inside `roster`.
        Unconsented, withdrawn, deleted, and out-of-section templates are never decrypted.
        """
        if not roster.consented_student_ids:
            return []
        return self._vault.list_active_references(
            label_lookup=roster.label_lookup,
            allowed_student_ids=roster.consented_student_ids,
            department_id=roster.subject.department_id,
            section_id=roster.subject.section_id,
        )
