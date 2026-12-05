from __future__ import annotations

import hashlib
import threading
from dataclasses import dataclass
from typing import Literal, Sequence

import numpy as np
from fastapi import status

from app.core.exceptions import AppError
from app.repositories.encrypted_biometric_repository import (
    EncryptedBiometricRepository,
    EnrollmentConsentRecord,
)
from app.security.auth import AuthenticatedUser
from app.services.consent_sync_service import BiometricConsentSyncService
from app.services.face_detection_service import DetectedFace, FaceDetectionService
from app.services.face_embedding_service import FaceEmbeddingService
from app.services.face_matching_service import cosine_similarity
from app.services.face_quality_service import FaceQualityReport, FaceQualityService
from app.services.identity_directory_service import (
    IdentityDirectoryProvider,
    TrustedStudentIdentity,
)

UpdateSampleMode = Literal["replace", "append"]


@dataclass(frozen=True, slots=True)
class SampleQualityOutcome:
    """Quality feedback metadata returned to operator per uploaded enrollment photo."""

    sample_index: int
    quality: FaceQualityReport
    detector_score: float


@dataclass(frozen=True, slots=True)
class EnrollmentActionResult:
    """Structured enrollment response combining trusted identity, consent, and quality summary."""

    identity: TrustedStudentIdentity
    record: EnrollmentConsentRecord
    samples: list[SampleQualityOutcome]


@dataclass(frozen=True, slots=True)
class SelfEnrollmentStatusResult:
    """Non-biometric self-enrollment status view for an authenticated student."""

    identity: TrustedStudentIdentity
    record: EnrollmentConsentRecord | None
    enrolled: bool
    ui_status: Literal["NOT_ENROLLED", "ENROLLED", "WITHDRAWN"]


def _landmark_pose_ratios(face: DetectedFace) -> tuple[float, float]:
    """
    Compute normalized nose offset ratios (yaw_proxy, pitch_proxy) from YuNet 5-point landmarks.
    Used conservatively to check whether multiple captures reflect genuinely varied head angles.
    """
    right_eye, left_eye, nose_tip, _, _ = face.landmarks
    eye_mid_x = (right_eye[0] + left_eye[0]) * 0.5
    eye_mid_y = (right_eye[1] + left_eye[1]) * 0.5
    eye_dist = float(np.hypot(left_eye[0] - right_eye[0], left_eye[1] - right_eye[1]))
    denom = max(eye_dist, 1.0)
    yaw_proxy = (nose_tip[0] - eye_mid_x) / denom
    pitch_proxy = (nose_tip[1] - eye_mid_y) / denom
    return yaw_proxy, pitch_proxy


class EnrollmentService:
    """Orchestrates consent-enforced, quality-checked, encrypted biometric student enrollment."""

    def __init__(
        self,
        *,
        identity_directory: IdentityDirectoryProvider,
        vault_repository: EncryptedBiometricRepository,
        detection_service: FaceDetectionService,
        quality_service: FaceQualityService,
        embedding_service: FaceEmbeddingService,
        consent_sync_service: BiometricConsentSyncService | None = None,
        default_policy_version: str = "v1.0-academiccore-biometric",
        approved_policy_versions: Sequence[str] = ("v1.0-academiccore-biometric",),
        min_self_samples: int = 3,
        max_samples_per_student: int = 5,
        min_pose_yaw_delta: float = 0.06,
        duplicate_similarity_threshold: float = 0.72,
    ) -> None:
        self._identities = identity_directory
        self._vault = vault_repository
        self._detection = detection_service
        self._quality = quality_service
        self._embedding = embedding_service
        self._consent_sync = consent_sync_service
        self._default_policy_version = default_policy_version.strip() or "v1.0-academiccore-biometric"
        approved_set = {v.strip() for v in approved_policy_versions if v and v.strip()}
        approved_set.add(self._default_policy_version)
        self._approved_policy_versions: frozenset[str] = frozenset(approved_set)
        self._min_self_samples = int(min_self_samples)
        self._max_samples = int(max_samples_per_student)
        self._min_pose_yaw_delta = float(min_pose_yaw_delta)
        self._duplicate_threshold = float(duplicate_similarity_threshold)
        self._mutation_lock = threading.RLock()

    def _resolve_and_validate_policy_version(self, consent_policy_version: str | None) -> str:
        """Require client-submitted policy versions to strictly match server-approved policies."""
        if consent_policy_version is None:
            return self._default_policy_version
        cleaned = consent_policy_version.strip()
        if not cleaned or cleaned not in self._approved_policy_versions:
            raise AppError(
                f"Consent policy version '{cleaned}' is not approved by the server.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INVALID_CONSENT_POLICY_VERSION",
            )
        return cleaned

    def resolve_identity(self, student_id: str) -> TrustedStudentIdentity:
        """Resolve a student record from the trusted identity directory."""
        return self._identities.get_identity(student_id)

    def resolve_verified_self_identity(self, user: AuthenticatedUser) -> TrustedStudentIdentity:
        """
        Resolve and bind the authenticated student strictly to their authoritative directory record.
        Rejects unassigned/incomplete accounts and prevents UID spoofing.
        """
        if user.role != "STUDENT":
            raise AppError(
                "Self-service biometric endpoints are restricted to student accounts.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="INSUFFICIENT_PERMISSIONS",
            )
        matched_via_verified_profile = False
        try:
            if hasattr(self._identities, "get_identity_by_uid"):
                identity = self._identities.get_identity_by_uid(user.user_id)
            else:
                identity = self._identities.get_identity(user.user_id)
        except AppError as exc:
            if exc.error_code != "STUDENT_IDENTITY_NOT_FOUND":
                raise
            identity = None
            for fallback_id in (user.profile_doc_id, user.student_doc_id, user.roll_number):
                if not fallback_id:
                    continue
                try:
                    identity = self._identities.get_identity(fallback_id)
                    matched_via_verified_profile = True
                    break
                except AppError as fb_exc:
                    if fb_exc.error_code != "STUDENT_IDENTITY_NOT_FOUND":
                        raise
            if identity is None:
                raise AppError(
                    "Complete your active academic profile and department/section onboarding before biometric enrollment.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="INCOMPLETE_STUDENT_PROFILE",
                ) from exc

        if not identity.is_synthetic:
            allowed_uids = {user.user_id}
            if matched_via_verified_profile and user.profile_doc_id:
                allowed_uids.add(user.profile_doc_id)
            if not identity.firebase_uid or not identity.firebase_uid.strip():
                if not matched_via_verified_profile:
                    raise AppError(
                        "Student directory record is not linked to a verified Firebase UID.",
                        status_code=status.HTTP_403_FORBIDDEN,
                        error_code="IDENTITY_UID_MISSING",
                    )
                authoritative_uid = user.user_id
            else:
                authoritative_uid = identity.firebase_uid.strip()
                if authoritative_uid not in allowed_uids:
                    raise AppError(
                        "Authenticated user UID does not match resolved student identity.",
                        status_code=status.HTTP_403_FORBIDDEN,
                        error_code="CROSS_STUDENT_ACCESS_DENIED",
                    )
        else:
            authoritative_uid = identity.firebase_uid or identity.student_id
            if authoritative_uid != user.user_id:
                raise AppError(
                    "Authenticated user UID does not match resolved student identity.",
                    status_code=status.HTTP_403_FORBIDDEN,
                    error_code="CROSS_STUDENT_ACCESS_DENIED",
                )
        if (
            not identity.enrollment_eligible
            or not identity.department_id
            or identity.department_id == "UNASSIGNED"
            or not identity.section_id
            or identity.section_id == "UNASSIGNED"
        ):
            raise AppError(
                "Student academic placement is incomplete or ineligible for biometric enrollment.",
                status_code=status.HTTP_403_FORBIDDEN,
                error_code="INCOMPLETE_STUDENT_PROFILE",
            )
        return identity

    def _extract_verified_sample_embeddings(
        self,
        images_bgr: Sequence[np.ndarray],
        *,
        min_samples: int = 1,
        require_diverse_samples: bool = False,
    ) -> tuple[list[np.ndarray], list[SampleQualityOutcome]]:
        if not images_bgr:
            raise AppError(
                "At least one enrollment photograph must be uploaded.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="NO_ENROLLMENT_SAMPLES",
            )
        if len(images_bgr) < min_samples:
            raise AppError(
                f"At least {min_samples} diverse face samples are required for self-enrollment.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="INSUFFICIENT_ENROLLMENT_SAMPLES",
            )
        if len(images_bgr) > self._max_samples:
            raise AppError(
                f"At most {self._max_samples} enrollment samples may be submitted per request.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="TOO_MANY_ENROLLMENT_SAMPLES",
            )

        vectors: list[np.ndarray] = []
        outcomes: list[SampleQualityOutcome] = []
        aligned_crops: list[np.ndarray] = []
        aligned_hashes: set[str] = set()
        yaw_values: list[float] = []
        pitch_values: list[float] = []

        for idx, image_bgr in enumerate(images_bgr):
            det = self._detection.detect_faces(image_bgr)
            if len(det.faces) == 0:
                raise AppError(
                    f"Enrollment sample #{idx + 1} contains no detectable face.",
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    error_code="NO_FACE_DETECTED",
                )
            if len(det.faces) > 1:
                raise AppError(
                    f"Enrollment sample #{idx + 1} contains {len(det.faces)} faces. Ensure only your face is visible.",
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    error_code="MULTIPLE_FACES_IN_ENROLLMENT_IMAGE",
                )

            face = det.faces[0]
            quality_report, aligned_crop = self._quality.assess_face(
                image_bgr, face.bbox, face.landmarks
            )
            if quality_report.category != "USABLE" or aligned_crop is None:
                joined = "; ".join(quality_report.reasons)
                raise AppError(
                    f"Enrollment sample #{idx + 1} rejected ({quality_report.category}): {joined}",
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    error_code="INSUFFICIENT_FACE_QUALITY",
                )

            if require_diverse_samples:
                crop_hash = hashlib.sha256(aligned_crop.tobytes()).hexdigest()
                if crop_hash in aligned_hashes:
                    raise AppError(
                        f"Enrollment sample #{idx + 1} is an exact duplicate of an earlier photo. Capture a fresh angle.",
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        error_code="DUPLICATE_ENROLLMENT_SAMPLE",
                    )
                for prev_idx, prev_crop in enumerate(aligned_crops):
                    mean_l1 = float(np.mean(np.abs(aligned_crop.astype(np.int16) - prev_crop.astype(np.int16))))
                    if mean_l1 < 2.5:
                        raise AppError(
                            f"Enrollment sample #{idx + 1} is nearly identical to sample #{prev_idx + 1}. Change your head angle slightly.",
                            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            error_code="DUPLICATE_ENROLLMENT_SAMPLE",
                        )
                aligned_hashes.add(crop_hash)
                aligned_crops.append(aligned_crop)
                yaw, pitch = _landmark_pose_ratios(face)
                yaw_values.append(yaw)
                pitch_values.append(pitch)

            vec = self._embedding.extract_embedding(aligned_crop)
            for existing_idx, existing_vec in enumerate(vectors):
                if cosine_similarity(existing_vec, vec) < 0.35:
                    raise AppError(
                        f"Uploaded sample #{idx + 1} does not match sample #{existing_idx + 1} consistency check.",
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        error_code="INCONSISTENT_ENROLLMENT_SAMPLES",
                    )

            vectors.append(vec)
            outcomes.append(
                SampleQualityOutcome(
                    sample_index=idx,
                    quality=quality_report,
                    detector_score=face.detector_score,
                )
            )

        if require_diverse_samples and len(vectors) >= 2:
            yaw_span = max(yaw_values) - min(yaw_values)
            pitch_span = max(pitch_values) - min(pitch_values)
            if yaw_span < self._min_pose_yaw_delta and pitch_span < self._min_pose_yaw_delta:
                raise AppError(
                    "Submitted samples do not show sufficient angle diversity. Include front-facing, slight left, and slight right captures.",
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    error_code="INSUFFICIENT_POSE_DIVERSITY",
                )

        return vectors, outcomes

    def _check_cross_student_duplicates(
        self,
        *,
        target_student_id: str,
        new_vectors: Sequence[np.ndarray],
    ) -> None:
        active_refs = self._vault.list_active_references()
        for ref in active_refs:
            if ref.student_id == target_student_id:
                continue
            for vec in new_vectors:
                sim = cosine_similarity(vec, ref.embedding)
                if sim >= self._duplicate_threshold:
                    raise AppError(
                        f"Duplicate biometric identity detected: uploaded face matches enrolled record '{ref.student_id}'.",
                        status_code=status.HTTP_409_CONFLICT,
                        error_code="DUPLICATE_BIOMETRIC_IDENTITY",
                    )

    def _sync_consent_or_rollback(
        self,
        *,
        identity: TrustedStudentIdentity,
        record: EnrollmentConsentRecord,
        snapshot: tuple[str, dict | None, dict | None] | None,
    ) -> None:
        if self._consent_sync is None:
            return
        try:
            self._consent_sync.sync_record(identity=identity, record=record)
        except Exception:
            if snapshot is not None:
                self._vault.restore_student_state(snapshot)
            raise

    def get_self_status(self, user: AuthenticatedUser) -> SelfEnrollmentStatusResult:
        """Return authenticated student's verified status metadata without decrypting embeddings."""
        identity = self.resolve_verified_self_identity(user)
        record = self._vault.get_metadata(identity.student_id)
        if record is None:
            return SelfEnrollmentStatusResult(
                identity=identity,
                record=None,
                enrolled=False,
                ui_status="NOT_ENROLLED",
            )
        if record.enrollment_status == "ACTIVE" and record.consent_status == "GRANTED":
            ui_status: Literal["NOT_ENROLLED", "ENROLLED", "WITHDRAWN"] = "ENROLLED"
            enrolled = True
        elif record.enrollment_status == "WITHDRAWN" or record.consent_status == "WITHDRAWN":
            ui_status = "WITHDRAWN"
            enrolled = False
        else:
            ui_status = "NOT_ENROLLED"
            enrolled = False

        if record.enrollment_status == "DELETED":
            ui_status = "NOT_ENROLLED"
            enrolled = False

        return SelfEnrollmentStatusResult(
            identity=identity,
            record=record,
            enrolled=enrolled,
            ui_status=ui_status,
        )

    def enroll_student(
        self,
        *,
        student_id: str,
        images_bgr: Sequence[np.ndarray],
        consent_granted: bool,
        consent_policy_version: str | None,
        actor_user_id: str,
        require_diverse_samples: bool = False,
        min_samples: int = 1,
        allow_reenroll: bool = False,
    ) -> EnrollmentActionResult:
        """Create (or optionally re-enroll) consent-backed encrypted enrollment with rollback on sync failure."""
        identity = self._identities.get_identity(student_id)
        if not consent_granted:
            raise AppError(
                "Explicit student biometric consent is required prior to enrollment.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="CONSENT_REQUIRED",
            )

        policy = self._resolve_and_validate_policy_version(consent_policy_version)

        if not self._vault.has_key_configured():
            self._vault._key_provider.get_active_key()

        vectors, outcomes = self._extract_verified_sample_embeddings(
            images_bgr,
            min_samples=min_samples,
            require_diverse_samples=require_diverse_samples,
        )

        with self._mutation_lock:
            existing = self._vault.get_metadata(identity.student_id)
            preserve_created = False
            if existing is not None and existing.enrollment_status == "ACTIVE":
                if not allow_reenroll:
                    raise AppError(
                        f"Student '{identity.student_id}' already has an active enrollment. Use update instead.",
                        status_code=status.HTTP_409_CONFLICT,
                        error_code="ENROLLMENT_ALREADY_EXISTS",
                    )
                preserve_created = True

            self._check_cross_student_duplicates(
                target_student_id=identity.student_id,
                new_vectors=vectors,
            )

            snapshot = self._vault.snapshot_student_state(identity.student_id)
            record = self._vault.save_enrollment(
                student_id=identity.student_id,
                department_id=identity.department_id,
                section_id=identity.section_id,
                embeddings=vectors,
                consent_policy_version=policy,
                granted_by=actor_user_id,
                preserve_created_timestamp=preserve_created,
            )
            self._sync_consent_or_rollback(identity=identity, record=record, snapshot=snapshot)
        return EnrollmentActionResult(identity=identity, record=record, samples=outcomes)

    def self_enroll(
        self,
        *,
        user: AuthenticatedUser,
        images_bgr: Sequence[np.ndarray],
        consent_granted: bool,
        consent_policy_version: str | None,
        reenroll: bool = False,
    ) -> EnrollmentActionResult:
        """Authenticated student self-enrollment enforcing pose diversity and Firestore consent sync."""
        identity = self.resolve_verified_self_identity(user)
        return self.enroll_student(
            student_id=identity.student_id,
            images_bgr=images_bgr,
            consent_granted=consent_granted,
            consent_policy_version=consent_policy_version,
            actor_user_id=user.user_id,
            require_diverse_samples=True,
            min_samples=self._min_self_samples,
            allow_reenroll=reenroll,
        )

    def update_enrollment(
        self,
        *,
        student_id: str,
        images_bgr: Sequence[np.ndarray],
        consent_granted: bool,
        consent_policy_version: str | None,
        actor_user_id: str,
        mode: UpdateSampleMode = "replace",
    ) -> EnrollmentActionResult:
        """Update an existing active enrollment (append or replace samples) with consent verified."""
        identity = self._identities.get_identity(student_id)
        if not consent_granted:
            raise AppError(
                "Explicit student biometric consent is required to update enrollment.",
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                error_code="CONSENT_REQUIRED",
            )

        policy = self._resolve_and_validate_policy_version(consent_policy_version)
        new_vectors, outcomes = self._extract_verified_sample_embeddings(images_bgr)

        with self._mutation_lock:
            existing = self._vault.get_metadata(identity.student_id)
            if existing is None or existing.enrollment_status != "ACTIVE" or existing.consent_status != "GRANTED":
                raise AppError(
                    f"No active consented enrollment exists for '{identity.student_id}'.",
                    status_code=status.HTTP_404_NOT_FOUND,
                    error_code="ENROLLMENT_NOT_FOUND",
                )

            self._check_cross_student_duplicates(
                target_student_id=identity.student_id,
                new_vectors=new_vectors,
            )

            final_vectors = list(new_vectors)
            if mode == "append":
                prior_vectors = self._vault.get_active_student_vectors(identity.student_id)
                combined = prior_vectors + list(new_vectors)
                if len(combined) > self._max_samples:
                    raise AppError(
                        f"Appending samples would exceed maximum {self._max_samples} stored samples per student.",
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        error_code="TOO_MANY_ENROLLMENT_SAMPLES",
                    )
                final_vectors = combined

            snapshot = self._vault.snapshot_student_state(identity.student_id)
            record = self._vault.save_enrollment(
                student_id=identity.student_id,
                department_id=identity.department_id,
                section_id=identity.section_id,
                embeddings=final_vectors,
                consent_policy_version=policy,
                granted_by=actor_user_id,
                preserve_created_timestamp=True,
            )
            self._sync_consent_or_rollback(identity=identity, record=record, snapshot=snapshot)
        return EnrollmentActionResult(identity=identity, record=record, samples=outcomes)

    def withdraw_consent(
        self,
        *,
        identity: TrustedStudentIdentity,
    ) -> EnrollmentConsentRecord:
        """Withdraw consent, immediately purge matching templates, and sync Firestore ledger."""
        with self._mutation_lock:
            snapshot = self._vault.snapshot_student_state(identity.student_id)
            record = self._vault.withdraw_consent(identity.student_id)
            self._sync_consent_or_rollback(identity=identity, record=record, snapshot=snapshot)
            return record

    def delete_enrollment_verified(
        self,
        *,
        identity: TrustedStudentIdentity,
        actor_user_id: str,
        idempotent: bool = False,
    ) -> EnrollmentConsentRecord:
        """Purge encrypted templates, verify deletion, and synchronize Firestore consent ledger."""
        with self._mutation_lock:
            if idempotent:
                record = self._vault.delete_enrollment_idempotent(
                    student_id=identity.student_id,
                    department_id=identity.department_id,
                    section_id=identity.section_id,
                    consent_policy_version=self._default_policy_version,
                    actor_user_id=actor_user_id,
                )
                if self._consent_sync is not None:
                    self._consent_sync.sync_record(identity=identity, record=record)
                return record

            snapshot = self._vault.snapshot_student_state(identity.student_id)
            record = self._vault.delete_enrollment(identity.student_id)
            self._sync_consent_or_rollback(identity=identity, record=record, snapshot=snapshot)
            return record
