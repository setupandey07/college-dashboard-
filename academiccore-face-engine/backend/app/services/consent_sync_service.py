from __future__ import annotations

import logging
from typing import Any

from fastapi import status
from firebase_admin import firestore as fb_firestore

from app.core.exceptions import AppError
from app.repositories.encrypted_biometric_repository import EnrollmentConsentRecord
from app.security.firebase_admin_client import FirebaseAdminManager
from app.services.identity_directory_service import TrustedStudentIdentity

logger = logging.getLogger(__name__)

BIOMETRIC_CONSENT_COLLECTION = "biometricConsent"
_FORBIDDEN_METADATA_KEYS = frozenset(
    {"embedding", "embeddings", "vector", "vectors", "image", "photo", "raw_image", "ciphertext", "key", "nonce"}
)


def _server_timestamp_sentinel() -> Any:
    return getattr(fb_firestore, "SERVER_TIMESTAMP", None)


class BiometricConsentSyncService:
    """
    Synchronizes strictly non-biometric consent and enrollment status metadata to
    Firestore (`biometricConsent/{firebaseUid}`) using Firebase Admin SDK.

    Never stores raw face images, 128-D embeddings, ciphertexts, or encryption keys.
    """

    def __init__(
        self,
        *,
        firebase_manager: FirebaseAdminManager | None = None,
        firestore_client: Any = None,
        enabled: bool = True,
    ) -> None:
        self._firebase = firebase_manager
        self._injected_db = firestore_client
        self._enabled = enabled

    def is_active(self) -> bool:
        return bool(self._enabled)

    def _get_db(self) -> Any:
        if self._injected_db is not None:
            return self._injected_db
        if self._firebase is None:
            raise AppError(
                "Firestore consent synchronization service is unavailable.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="CONSENT_SYNC_FAILED",
            )
        return self._firebase.get_firestore_client()

    @staticmethod
    def build_firestore_payload(
        *,
        identity: TrustedStudentIdentity,
        record: EnrollmentConsentRecord,
    ) -> dict[str, Any]:
        if not identity.is_synthetic and not (identity.firebase_uid and identity.firebase_uid.strip()):
            raise AppError(
                "Biometric consent ledger synchronization requires a verified Firebase UID link.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="IDENTITY_UID_MISSING",
            )
        student_uid = (
            identity.firebase_uid if not identity.is_synthetic else (identity.firebase_uid or identity.student_id)
        )
        student_uid = (student_uid or "").strip()
        if not student_uid:
            raise ValueError("studentUid is required for biometricConsent synchronization.")
        if record.consent_status not in ("GRANTED", "WITHDRAWN"):
            raise ValueError("Invalid consentStatus for biometricConsent synchronization.")
        if record.enrollment_status not in ("ACTIVE", "WITHDRAWN", "DELETED"):
            raise ValueError("Invalid enrollmentStatus for biometricConsent synchronization.")
        if record.sample_count < 0:
            raise ValueError("sampleCount cannot be negative.")

        payload: dict[str, Any] = {
            "studentUid": student_uid,
            "studentDocumentId": identity.student_doc_id or identity.student_id,
            "departmentCode": identity.department_id,
            "section": identity.section_id,
            "consentStatus": record.consent_status,
            "consentPolicyVersion": record.consent_policy_version,
            "consentTimestamp": record.consent_timestamp,
            "withdrawalTimestamp": record.withdrawal_timestamp,
            "enrollmentStatus": record.enrollment_status,
            "deletionStatus": record.deletion_status,
            "templateVersion": record.template_version,
            "sampleCount": int(record.sample_count),
            "updatedAt": _server_timestamp_sentinel(),
            "deletedAt": record.deleted_at,
        }

        for key in payload:
            if key.lower() in _FORBIDDEN_METADATA_KEYS:
                raise ValueError(f"Forbidden key '{key}' in biometricConsent payload.")
        return payload

    def sync_record(
        self,
        *,
        identity: TrustedStudentIdentity,
        record: EnrollmentConsentRecord,
    ) -> bool:
        """Write or update `biometricConsent/{firebaseUid}` metadata document; fail closed if active & failing."""
        if not self._enabled:
            return False

        payload = self.build_firestore_payload(identity=identity, record=record)
        doc_id = payload["studentUid"]
        db = self._get_db()
        try:
            doc_ref = db.collection(BIOMETRIC_CONSENT_COLLECTION).document(doc_id)
            doc_ref.set(payload, merge=True)
            return True
        except AppError:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "Firestore biometricConsent sync failed for doc_id=%s: %s",
                doc_id,
                type(exc).__name__,
            )
            raise AppError(
                "Failed to synchronize biometric consent record with AcademicCore Firestore.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                error_code="CONSENT_SYNC_FAILED",
            ) from exc
