from __future__ import annotations

import asyncio
from dataclasses import dataclass

from fastapi import Request

from app.config.settings import Settings
from app.repositories.encrypted_biometric_repository import EncryptedBiometricRepository
from app.repositories.test_enrollment_repository import TestEnrollmentRepository
from app.security.firebase_admin_client import FirebaseAdminManager
from app.security.key_manager import EnvBiometricKeyProvider
from app.security.rate_limit import SlidingWindowRateLimiter
from app.services.attendance_roster_service import AttendanceRosterService
from app.services.consent_sync_service import BiometricConsentSyncService
from app.services.duplicate_suppression_service import DuplicateSuppressionService
from app.services.enrollment_service import EnrollmentService
from app.services.face_alignment_service import FaceAlignmentService
from app.services.face_detection_service import FaceDetectionService
from app.services.face_embedding_service import FaceEmbeddingService
from app.services.face_matching_service import FaceMatchingService
from app.services.face_quality_service import FaceQualityService
from app.services.group_photo_service import GroupPhotoService
from app.services.identity_directory_service import (
    FirestoreIdentityDirectory,
    IdentityDirectoryProvider,
    SyntheticIdentityDirectory,
)
from app.services.image_tiling_service import ImageTilingService


@dataclass(slots=True)
class EngineServices:
    """Singleton service container scoped to a FastAPI application instance."""

    detection: FaceDetectionService
    alignment: FaceAlignmentService
    embedding: FaceEmbeddingService
    matching: FaceMatchingService
    test_enrollments: TestEnrollmentRepository
    tiling: ImageTilingService
    suppression: DuplicateSuppressionService
    quality: FaceQualityService
    group_photo: GroupPhotoService
    group_concurrency_semaphore: asyncio.Semaphore
    rate_limiter: SlidingWindowRateLimiter
    identity_directory: IdentityDirectoryProvider
    firebase_manager: FirebaseAdminManager
    consent_sync: BiometricConsentSyncService
    biometric_vault: EncryptedBiometricRepository
    enrollment: EnrollmentService
    attendance_roster: AttendanceRosterService


def build_engine_services(settings: Settings) -> EngineServices:
    """Construct engine service singletons from validated application settings."""
    detection = FaceDetectionService(
        model_path=settings.yunet_model_path,
        expected_sha256=settings.yunet_expected_sha256,
        verify_checksum=settings.verify_model_checksums,
        score_threshold=settings.detection_score_threshold,
        nms_threshold=settings.detection_nms_threshold,
        top_k=settings.detection_top_k,
    )
    alignment = FaceAlignmentService()
    embedding = FaceEmbeddingService(
        model_path=settings.sface_model_path,
        expected_sha256=settings.sface_expected_sha256,
        verify_checksum=settings.verify_model_checksums,
        execution_provider=settings.onnx_execution_provider,
    )
    matching = FaceMatchingService(
        threshold_high=settings.match_threshold_high,
        threshold_low=settings.match_threshold_low,
        margin_min=settings.match_margin_min,
    )
    test_enrollments = TestEnrollmentRepository(
        storage_dir=settings.test_enrollment_storage_dir,
        default_ttl_hours=settings.test_enrollment_ttl_hours,
    )
    firebase_manager = FirebaseAdminManager(settings)
    if settings.identity_directory_mode == "synthetic":
        if settings.environment != "development" or settings.auth_mode != "hs256_isolated":
            raise ValueError(
                "Synthetic identity directory is permitted only in development hs256_isolated mode."
            )
        identity_directory: IdentityDirectoryProvider = SyntheticIdentityDirectory()
    elif settings.identity_directory_mode == "firestore":
        identity_directory = FirestoreIdentityDirectory(firebase_manager)
    else:
        if (
            settings.environment == "development"
            and settings.auth_mode == "hs256_isolated"
            and not firebase_manager.has_credentials_configured()
        ):
            identity_directory = SyntheticIdentityDirectory()
        else:
            identity_directory = FirestoreIdentityDirectory(firebase_manager)
    key_provider = EnvBiometricKeyProvider(settings)
    biometric_vault = EncryptedBiometricRepository(
        storage_dir=settings.biometric_vault_storage_dir,
        key_provider=key_provider,
    )
    tiling = ImageTilingService(
        tile_width=settings.tile_width,
        tile_height=settings.tile_height,
        overlap_ratio=settings.tile_overlap_ratio,
        max_image_side=settings.tile_max_image_side,
    )
    suppression = DuplicateSuppressionService(
        iou_threshold=settings.tiled_dedup_iou_threshold,
    )
    quality = FaceQualityService(
        alignment_service=alignment,
        min_usable_face_px=settings.quality_min_usable_face_px,
        min_low_face_px=settings.quality_min_low_face_px,
        min_usable_blur=settings.quality_min_usable_blur,
        min_brightness=settings.quality_min_brightness,
        max_brightness=settings.quality_max_brightness,
    )
    consent_sync = BiometricConsentSyncService(
        firebase_manager=firebase_manager,
        enabled=bool(
            settings.consent_sync_enabled
            and (settings.auth_mode == "firebase" or firebase_manager.has_credentials_configured())
        ),
    )
    approved_policies = list(settings.approved_consent_policy_versions)
    if settings.environment == "development" and settings.auth_mode == "hs256_isolated":
        if "v1.0-synthetic-pilot" not in approved_policies:
            approved_policies.append("v1.0-synthetic-pilot")

    enrollment = EnrollmentService(
        identity_directory=identity_directory,
        vault_repository=biometric_vault,
        detection_service=detection,
        quality_service=quality,
        embedding_service=embedding,
        consent_sync_service=consent_sync,
        default_policy_version=settings.consent_policy_version,
        approved_policy_versions=approved_policies,
        min_self_samples=settings.enrollment_min_samples_self,
        max_samples_per_student=settings.enrollment_max_samples_per_student,
        min_pose_yaw_delta=settings.enrollment_pose_min_yaw_delta,
        duplicate_similarity_threshold=settings.enrollment_duplicate_similarity_threshold,
    )
    group_photo = GroupPhotoService(
        detection_service=detection,
        tiling_service=tiling,
        suppression_service=suppression,
        quality_service=quality,
        embedding_service=embedding,
        matching_service=matching,
        enrollment_repository=test_enrollments,
        biometric_vault=biometric_vault,
        identity_directory=identity_directory,
        max_faces_per_photo=settings.group_analysis_max_faces,
    )
    attendance_roster = AttendanceRosterService(
        identity_directory=identity_directory,
        vault_repository=biometric_vault,
        firebase_manager=firebase_manager,
        auth_mode=settings.auth_mode,
    )
    return EngineServices(
        detection=detection,
        alignment=alignment,
        embedding=embedding,
        matching=matching,
        test_enrollments=test_enrollments,
        tiling=tiling,
        suppression=suppression,
        quality=quality,
        group_photo=group_photo,
        group_concurrency_semaphore=asyncio.Semaphore(settings.max_concurrent_group_analyses),
        rate_limiter=SlidingWindowRateLimiter(window_seconds=60),
        identity_directory=identity_directory,
        firebase_manager=firebase_manager,
        consent_sync=consent_sync,
        biometric_vault=biometric_vault,
        enrollment=enrollment,
        attendance_roster=attendance_roster,
    )


def get_engine_services(request: Request) -> EngineServices:
    """FastAPI dependency returning the app-scoped engine service registry."""
    return request.app.state.engine_services
